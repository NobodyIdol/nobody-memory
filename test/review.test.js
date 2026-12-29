import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WorkspaceMemoryStore } from '../src/store.js'
import { resolvePathInfo } from '../src/workspace.js'
import {
  ReviewLedger, REVIEW_LIMITS, REVIEW_INTERVALS, buildReviewSnapshot, buildReviewRequest,
  parseReviewResponse, validateReviewOutput, makeReviewer, applyReviewProposal, formatReviewReport,
} from '../src/review.js'
import { API_PREFIX, handleApiRequest, handleReviewRequest } from '../src/web_api.js'

function makeStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-review-'))
  const dir = path.join(root, 'ws-a')
  fs.mkdirSync(dir, { recursive: true })
  const info = resolvePathInfo(dir)
  const dataDir = path.join(root, 'data')
  const store = new WorkspaceMemoryStore({ dataDir, info })
  return { root, dir, info, dataDir, store }
}

test('review ledger schedules weekly/monthly reviews, persists reports and proposal decisions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-review-ledger-'))
  const dataDir = path.join(root, 'data')
  const key = resolvePathInfo(root).key
  const T0 = 1_800_000_000_000
  const ledger = new ReviewLedger({ dataDir, key, now: () => T0 })
  assert.equal(ledger.ensureScheduled('weekly', T0), T0 + REVIEW_INTERVALS.weekly)
  assert.equal(ledger.ensureScheduled('monthly', T0 + 1000), T0 + 1000 + REVIEW_INTERVALS.monthly)
  assert.equal(ledger.ensureScheduled('weekly', T0 + 2000), T0 + 2000 + REVIEW_INTERVALS.weekly)
  assert.equal(ledger.isDue(T0), false)
  assert.equal(ledger.isDue(T0 + 2000 + REVIEW_INTERVALS.weekly), true)

  const report = {
    id: 'rv-test1', createdAt: T0 + 1000, trigger: 'manual', interval: 'weekly', provider: 'p', model: 'm',
    summary: 'summary', findings: [], proposals: [{ id: 'rp-test1', action: 'forget', entryIds: ['m-1'], reason: 'r', confidence: 0.8, status: 'pending', decidedAt: null, result: null }],
    stats: { activeEntries: 1 }, durationMs: 12,
  }
  ledger.recordSuccess({ report, interval: 'weekly', now: T0 + 1000 })
  assert.equal(ledger.data.lastReportId, 'rv-test1')
  assert.equal(ledger.data.nextDueAt, T0 + 1000 + REVIEW_INTERVALS.weekly)
  const reloaded = new ReviewLedger({ dataDir, key })
  assert.equal(reloaded.listReports(5).length, 1)
  assert.equal(reloaded.latestReport().summary, 'summary')

  const decided = reloaded.decideProposal('rp-test1', 'dismissed', { time: T0 + 2000 })
  assert.equal(decided.status, 'dismissed')
  assert.equal(decided.decidedAt, T0 + 2000)
  assert.throws(() => reloaded.decideProposal('rp-test1', 'dismissed'), /已处理/)
  assert.throws(() => reloaded.decideProposal('rp-missing', 'dismissed'), /不存在/)

  reloaded.ensureScheduled('monthly', T0 + 3000)
  assert.equal(reloaded.data.nextDueAt, T0 + 1000 + REVIEW_INTERVALS.monthly)

  reloaded.data.nextDueAt = T0 + 4000
  reloaded.recordError({ error: 'boom', trigger: 'scheduled', interval: 'monthly', now: T0 + 5000 })
  assert.equal(reloaded.data.lastError, 'boom')
  assert.equal(reloaded.data.nextDueAt, T0 + 5000 + 6 * 3_600_000)

  for (let i = 0; i < REVIEW_LIMITS.maxReports + 2; i++) {
    reloaded.recordSuccess({
      report: { ...report, id: 'rv-loop-' + i, findings: [], proposals: [] },
      interval: 'weekly',
      now: T0 + 10_000 + i,
    })
  }
  assert.equal(reloaded.data.reports.length, REVIEW_LIMITS.maxReports)
  assert.equal(reloaded.listReports(100).length, REVIEW_LIMITS.maxReports)
})

test('review snapshot contains active memories and deterministic conflicts, never raw episodes', () => {
  const { store } = makeStore()
  store.remember({ kind: 'preference', text: '以后统一使用 pnpm 跑测试' })
  store.remember({ kind: 'preference', text: '以后不要使用 pnpm 跑测试' })
  const old = store.remember({ kind: 'fact', text: 'Old fact to supersede' }).entry
  store.correctEntry(old.id, { text: 'New corrected fact' })
  store.remember({ kind: 'fact', text: 'Third active entry' })
  store.addEpisode({ sessionId: 's1', seq: 0, text: 'SECRET EPISODE BODY do not send', time: 1000 })

  const snapshot = buildReviewSnapshot(store, { maxEntries: 2, now: 2_000_000_000_000 })
  assert.equal(snapshot.entries.length, 2)
  assert.equal(snapshot.stats.activeEntries, 4)
  assert.equal(snapshot.stats.totalEntries, 5)
  assert.equal(snapshot.stats.reviewedEntries, 2)
  assert.equal(snapshot.stats.entriesTruncated, true)
  assert.equal(snapshot.stats.episodes, 1)
  assert.ok(snapshot.stats.conflicts >= 1)
  assert.ok(snapshot.entries.some((entry) => entry.text.includes('pnpm')))
  assert.ok(snapshot.entries.every((entry) => entry.status === 'active'))
  assert.ok(snapshot.entries.some((entry) => typeof entry.ageDays === 'number'))
  assert.equal(JSON.stringify(snapshot).includes('SECRET EPISODE BODY'), false)
  assert.ok(Array.isArray(snapshot.topics))
})

test('review prompt, parser and validation require the cited entries and supported actions', () => {
  const snapshot = {
    workspace: { title: 'demo', key: 'wsp-0123456789ab' },
    stats: { activeEntries: 3 },
    topics: [{ id: 't-1', label: 'tools', sessions: 2 }],
    conflicts: [],
    entries: [
      { id: 'm-1', kind: 'fact', text: 'A', topicId: null },
      { id: 'm-2', kind: 'fact', text: 'B', topicId: 't-1' },
      { id: 'm-3', kind: 'preference', text: 'C', topicId: null },
    ],
  }
  const request = buildReviewRequest(snapshot)
  assert.match(request.system, /Nobody-Memory/)
  assert.match(request.system, /不可信数据/)
  const userText = request.messages[0].content[0].text
  assert.match(userText, /m-1/)
  assert.match(userText, /t-1/)

  assert.deepEqual(parseReviewResponse('```json\n{"summary":"ok","findings":[],"proposals":[]}\n```'), { summary: 'ok', findings: [], proposals: [] })
  assert.throws(() => parseReviewResponse('not json'), /合法 JSON/)
  assert.throws(() => parseReviewResponse('[]'), /JSON 对象/)

  const raw = {
    summary: 'x'.repeat(1000),
    findings: [
      { type: 'duplicate', entryIds: ['m-1', 'm-999'], severity: 'high', reason: 'same' },
      { type: 'bad', entryIds: ['m-999'], reason: 'unknown entry' },
      { type: 'other', entryIds: ['m-2'], severity: 'weird', reason: 'fallback severity' },
    ],
    proposals: [
      { action: 'merge', entryIds: ['m-1', 'm-2'], text: 'Merged', reason: 'dup', confidence: 2 },
      { action: 'merge', entryIds: ['m-1'], text: 'x', reason: 'too few' },
      { action: 'correct', entryIds: ['m-1'], text: 'Corrected', kind: 'decision', reason: 'fix' },
      { action: 'move_topic', entryIds: ['m-1'], topicId: 't-1', reason: 'belongs' },
      { action: 'move_topic', entryIds: ['m-2'], topicId: 't-1', reason: 'no-op' },
      { action: 'forget', entryIds: ['m-999'], reason: 'bad' },
      { action: 'forget', entryIds: ['m-1'], reason: 'dup', confidence: 'x' },
      { action: 'forget', entryIds: ['m-1'], reason: 'dup again' },
      { action: 'unknown', entryIds: ['m-1'], reason: 'unsupported' },
    ],
  }
  for (let i = 0; i < 20; i++) raw.findings.push({ type: 'stale', entryIds: ['m-3'], reason: 'repeat ' + i })
  const clean = validateReviewOutput(raw, snapshot, { now: 123_456 })
  assert.equal(clean.summary.length <= REVIEW_LIMITS.maxSummaryChars, true)
  assert.equal(clean.findings.length, REVIEW_LIMITS.maxFindings)
  assert.deepEqual(clean.findings[0].entryIds, ['m-1'])
  assert.equal(clean.findings[0].severity, 'high')
  assert.equal(clean.findings[2].severity, 'medium')
  assert.equal(clean.proposals.length, 4)
  assert.deepEqual(clean.proposals.map((p) => p.action), ['merge', 'correct', 'move_topic', 'forget'])
  assert.equal(clean.proposals[0].topicId, null)
  assert.equal(clean.proposals[0].confidence, 1)
  assert.equal(clean.proposals[1].kind, 'decision')
  assert.equal(clean.proposals[1].topicId, null)
  assert.equal(clean.proposals[2].topicId, 't-1')
  assert.equal(clean.proposals[3].confidence, 0.5)
  assert.ok(clean.proposals.every((p) => p.status === 'pending' && /^rp-/.test(p.id)))
  assert.match(formatReviewReport({ ...clean, id: 'rv-1', createdAt: 123_456, trigger: 'manual', interval: 'weekly' }), /不会自动修改记忆/)
})

test('review model client streams JSON and rejects malformed or incomplete responses', async () => {
  let captured = null
  const fakeLlm = {
    async prepareCall(config, signal) {
      assert.equal(config.provider, 'p')
      assert.equal(config.model, 'm')
      assert.ok(signal)
      return {
        config: { ...config, maxTokens: 1800 },
        stream(options) {
          captured = options
          return (async function* () {
            yield { type: 'text-delta', index: 0, text: '```json\n{"summary":"ok","findings":[],"proposals":[]}\n```' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
    },
    stream() { throw new Error('should use prepared stream') },
  }
  const reviewer = makeReviewer({ llm: fakeLlm, provider: 'p', model: 'm', timeoutMs: 1000 })
  assert.deepEqual(await reviewer({ entries: [], topics: [] }), { summary: 'ok', findings: [], proposals: [] })
  assert.equal(captured.provider, 'p')
  assert.match(captured.system, /Nobody-Memory/)
  assert.match(captured.messages[0].content[0].text, /entries/)

  const failLlm = {
    stream() { throw new Error('should use prepared stream') },
    async prepareCall(config) {
      return {
        config,
        stream() {
          return (async function* () { yield { type: 'finish', reason: { kind: 'max-tokens' } } })()
        },
      }
    },
  }
  await assert.rejects(makeReviewer({ llm: failLlm, provider: 'p', model: 'm', timeoutMs: 1000 })({ entries: [] }), /未正常结束/)

  const badJsonLlm = {
    stream() { throw new Error('should use prepared stream') },
    async prepareCall(config) {
      return {
        config,
        stream() {
          return (async function* () {
            yield { type: 'text-delta', text: 'not json' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
    },
  }
  await assert.rejects(makeReviewer({ llm: badJsonLlm, provider: 'p', model: 'm', timeoutMs: 1000 })({ entries: [] }), /合法 JSON/)
  assert.throws(() => makeReviewer({ llm: null, provider: 'p', model: 'm' }), /llm 服务不可用/)
})

test('review proposals apply through normal store corrections, tombstones and topic updates', () => {
  const { store } = makeStore()
  store.recordMessage({ sessionId: 's1', seq: 0, text: 'pnpm test migration guide release notes', time: 1000 })
  store.recordMessage({ sessionId: 's2', seq: 0, text: 'pnpm test migration guide release notes checklist', time: 1001 })
  const topicId = store.data.sessions.s1.topicId
  assert.ok(topicId)

  const a = store.remember({ kind: 'fact', text: 'Use pnpm for tests' }).entry
  const b = store.remember({ kind: 'fact', text: 'Use pnpm for running tests' }).entry
  const tombstonesBefore = store.data.tombstones.length
  const merged = applyReviewProposal(store, { action: 'merge', entryIds: [a.id, b.id], text: 'Use pnpm for tests and scripts.', kind: 'fact', status: 'pending' }, { time: 2000 })
  assert.equal(merged.action, 'merge')
  assert.equal(merged.removed.includes(b.id), true)
  const mergedEntry = store.data.entries.find((e) => e.id === merged.entryId)
  assert.equal(mergedEntry.text, 'Use pnpm for tests and scripts.')
  assert.equal(store.data.entries.find((e) => e.id === a.id).status, 'superseded')
  assert.equal(store.data.entries.some((e) => e.id === b.id), false)
  assert.equal(store.data.tombstones.length, tombstonesBefore + 2)

  const c = store.remember({ kind: 'fact', text: 'Old wording to correct' }).entry
  const corrected = applyReviewProposal(store, { action: 'correct', entryIds: [c.id], text: 'Better wording', kind: 'decision', status: 'pending' }, { time: 3000 })
  assert.equal(corrected.action, 'correct')
  assert.equal(store.data.entries.find((e) => e.id === c.id).status, 'superseded')
  assert.equal(store.data.entries.find((e) => e.id === corrected.entryId).text, 'Better wording')
  assert.equal(store.data.entries.find((e) => e.id === corrected.entryId).origin, 'correction')

  const d = store.remember({ kind: 'note', text: 'Temporary observation' }).entry
  const forgotten = applyReviewProposal(store, { action: 'forget', entryIds: [d.id], status: 'pending' }, { time: 4000 })
  assert.equal(forgotten.action, 'forget')
  assert.equal(store.data.entries.some((e) => e.id === d.id), false)

  const e = store.remember({ kind: 'decision', text: 'A rule that is now outdated' }).entry
  const outdated = applyReviewProposal(store, { action: 'mark_outdated', entryIds: [e.id], status: 'pending' }, { time: 5000 })
  assert.equal(outdated.action, 'mark_outdated')
  assert.equal(store.data.entries.find((x) => x.id === e.id).status, 'outdated')

  const f = store.remember({ kind: 'preference', text: 'Move this to the tools topic' }).entry
  const moved = applyReviewProposal(store, { action: 'move_topic', entryIds: [f.id], topicId, status: 'pending' }, { time: 6000 })
  assert.equal(moved.action, 'move_topic')
  assert.equal(store.data.entries.find((x) => x.id === f.id).topicId, topicId)

  assert.throws(() => applyReviewProposal(store, { action: 'forget', entryIds: ['m-missing'], status: 'pending' }), /不存在/)
  assert.throws(() => applyReviewProposal(store, { action: 'forget', entryIds: [f.id], status: 'applied' }), /已处理/)
})

test('review API runs through CSRF-checked handlers and state includes review data', async () => {
  const { store, dataDir, info } = makeStore()
  store.remember({ kind: 'fact', text: 'Reviewed fact' })
  const report = { id: 'rv-api', createdAt: 100, trigger: 'manual', interval: 'weekly', provider: 'p', model: 'm', summary: 'ok', findings: [], proposals: [], stats: {}, durationMs: 1 }
  const reviewState = { enabled: true, interval: 'weekly', running: false, runs: 1, reports: [report] }
  let runCalls = 0
  let appliedId = ''
  let dismissedId = ''
  const base = {
    csrf: 'tok',
    getStoreByKey: (key) => (key === store.data.key ? store : null),
    getReviewState: () => reviewState,
    runReview: async () => { runCalls += 1; return { ok: true, report } },
    applyProposal: async (_store, id) => { appliedId = id; return { result: { action: 'forget' } } },
    dismissProposal: async (_store, id) => { dismissedId = id; return { proposal: { status: 'dismissed' } } },
    now: () => 1234,
  }
  const req = (body, csrf = 'tok', method = 'POST') => ({ method, headers: { 'x-nobody-memory-csrf': csrf }, body })
  let res = await handleReviewRequest({ ...base, request: req({ workspace: store.data.key, action: 'run' }) })
  assert.equal(res.status, 200)
  assert.equal(res.body.ok, true)
  assert.equal(runCalls, 1)
  assert.equal(res.body.state.review.reports[0].id, 'rv-api')

  res = await handleReviewRequest({ ...base, request: req({ workspace: store.data.key, action: 'apply_proposal', id: 'rp-1' }) })
  assert.equal(res.status, 200)
  assert.equal(appliedId, 'rp-1')
  res = await handleReviewRequest({ ...base, request: req({ workspace: store.data.key, action: 'dismiss_proposal', id: 'rp-2' }) })
  assert.equal(res.status, 200)
  assert.equal(dismissedId, 'rp-2')
  res = await handleReviewRequest({ ...base, request: req({ workspace: store.data.key, action: 'run' }, 'bad') })
  assert.equal(res.status, 403)
  res = await handleReviewRequest({ ...base, request: req({ workspace: store.data.key, action: 'run' }, 'tok', 'GET') })
  assert.equal(res.status, 405)

  const stateRes = handleApiRequest({
    dataDir,
    csrf: 'tok',
    getStoreByKey: () => store,
    getOpenStores: () => [store],
    getReviewState: () => reviewState,
    request: { method: 'GET', pathname: `${API_PREFIX}/state`, searchParams: { workspace: store.data.key } },
  })
  assert.equal(stateRes.status, 200)
  assert.equal(stateRes.body.state.review.enabled, true)
  assert.equal(info.key, store.data.key)
})
