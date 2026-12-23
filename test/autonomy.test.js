import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WorkspaceMemoryStore, PROMOTION } from '../src/store.js'
import { resolvePathInfo } from '../src/workspace.js'
import { buildSleepRequest, parseSleepResponse, makeLlmExtractor } from '../src/sleep.js'

const T0 = 1_800_000_000_000
const HOUR = 3_600_000
const DAY = 86_400_000

function makeStore({ decay = 0 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-auto-'))
  const dir = path.join(root, 'ws')
  fs.mkdirSync(dir, { recursive: true })
  const info = resolvePathInfo(dir)
  const dataDir = path.join(root, 'data')
  const store = new WorkspaceMemoryStore({ dataDir, info, now: () => T0, decayHalfLifeDays: decay })
  return { store, root, dir, info, dataDir }
}

test('auto memory starts tentative, counts independent sessions and promotes stable then core on spacing', () => {
  const { store } = makeStore()
  const text = '以后统一用 pnpm 跑测试'
  const first = store.rememberAuto({ text, kind: 'decision', sourceSession: 's1', time: T0 })
  assert.equal(first.created, true)
  assert.equal(first.entry.tier, 'tentative')
  assert.equal(first.entry.evidenceCount, 1)
  assert.deepEqual(first.entry.independentSessions, ['s1'])
  assert.equal(first.entry.origin, 'auto')
  assert.match(store.renderInjection({ sessionId: 's1' }), /暂定记忆/)
  assert.equal(store.data.stats.autoRemembered, 1)

  // Same session repeated: evidence grows, independent sessions do not.
  const same = store.rememberAuto({ text, kind: 'decision', sourceSession: 's1', time: T0 + HOUR })
  assert.equal(same.created, false)
  assert.equal(same.entry.evidenceCount, 2)
  assert.deepEqual(same.entry.independentSessions, ['s1'])
  assert.equal(same.entry.tier, 'tentative')

  // Second independent session after 3 days: thresholds for stable met.
  const stable = store.rememberAuto({ text, kind: 'decision', sourceSession: 's2', time: T0 + 3 * DAY })
  assert.equal(stable.promoted, true)
  assert.equal(stable.entry.tier, 'stable')
  assert.equal(stable.entry.evidenceCount, 3)
  assert.deepEqual(stable.entry.independentSessions, ['s1', 's2'])
  assert.equal(stable.entry.firstSeenAt, T0)
  assert.equal(stable.entry.lastReinforcedAt, T0 + 3 * DAY)

  // Build toward core: 8 evidence units, 4 sessions, span >= 14 days.
  for (const [sid, offset, expectedTier] of [
    ['s3', 7, 'stable'], ['s4', 14, 'stable'], ['s3', 14, 'stable'],
    ['s4', 14, 'stable'], ['s2', 14, 'core'],
  ]) {
    const r = store.rememberAuto({ text, kind: 'decision', sourceSession: sid, time: T0 + offset * DAY })
    assert.equal(r.entry.tier, expectedTier)
  }
  const entry = store.data.entries[0]
  assert.equal(entry.tier, 'core')
  assert.equal(entry.evidenceCount, 8)
  assert.equal(entry.independentSessions.length, 4)
  assert.equal(store.data.stats.promotions, 2)
  assert.match(store.renderInjection({ sessionId: 's9' }), /核心记忆/)
  assert.match(store.entryLine(entry), /核心记忆/)
  assert.match(store.renderStatus(), /记忆等级：暂定 0 \/ 稳定 0 \/ 核心 1/)
  assert.equal(PROMOTION.core.minEvidence, 8)

  // Another session reinforces; no duplicate entries.
  store.rememberAuto({ text, kind: 'fact', sourceSession: 's5', time: T0 + 15 * DAY })
  assert.equal(store.data.entries.length, 1)
  assert.equal(store.data.entries[0].kind, 'decision')
  assert.equal(store.data.entries[0].evidenceCount, 9)
})

test('forget and reject create hashed tombstones; auto memory cannot revive them; explicit remember overrides', () => {
  const { store } = makeStore()
  const auto = store.rememberAuto({ text: '以后都用 pnpm', kind: 'preference', sourceSession: 's1', time: T0 }).entry
  const removed = store.forget(auto.id)
  assert.equal(removed.id, auto.id)
  assert.equal(store.data.tombstones.length, 1)
  const tombstone = store.data.tombstones[0]
  assert.match(tombstone.hash, /^[0-9a-f]{64}$/)
  assert.equal('text' in tombstone, false, 'tombstone must not retain the deleted text')
  assert.equal(JSON.stringify(tombstone).includes('pnpm'), false)
  assert.equal(store.rememberAuto({ text: '以后都用 pnpm', kind: 'preference', sourceSession: 's2', time: T0 + 1 }).skipped, 'tombstoned')
  assert.equal(store.data.entries.length, 0)
  assert.ok(store.autoRememberFromMessage({ sessionId: 's2', seq: 0, text: '以后都用 pnpm，记住。', time: T0 }).every((r) => !r.entry))
  assert.equal(store.data.entries.length, 0)

  // Explicit user re-remember overrides the tombstone.
  const explicit = store.remember({ text: '以后都用 pnpm', kind: 'preference', sourceSession: 's2', time: T0 + 2 }).entry
  assert.equal(explicit.tier, 'stable')
  assert.equal(store.data.tombstones.length, 0)
  const reinforced = store.rememberAuto({ text: '以后都用 pnpm', kind: 'preference', sourceSession: 's3', time: T0 + 3 })
  assert.equal(reinforced.entry.id, explicit.id)
  assert.equal(reinforced.entry.evidenceCount, 2)

  // Rejecting a strict-mode candidate tombstones it too.
  const proposed = store.autoProposeCandidates({ sessionId: 's4', seq: 0, text: '以后都先看 AGENTS.md，记住。', time: T0 + 4 })
  assert.equal(proposed.length, 1)
  store.rejectCandidate(proposed[0].id, { time: T0 + 5 })
  assert.equal(store.rememberAuto({ text: proposed[0].text, kind: proposed[0].kind, sourceSession: 's5', time: T0 + 6 }).skipped, 'tombstoned')
  assert.equal(store.autoProposeCandidates({ sessionId: 's6', seq: 0, text: '以后都先看 AGENTS.md，记住。', time: T0 + 7 }).length, 0)
})

test('human correction supersedes old memory, tombstones old text and reinforces corrected text', () => {
  const { store } = makeStore()
  const old = store.remember({ text: '以后都用 yarn 安装依赖', kind: 'decision', sourceSession: 's1', time: T0 }).entry
  assert.equal(old.tier, 'stable')
  assert.equal(store.feedback(old.id, 'useful').uses, 1)

  const corrected = store.correctEntry(old.id, { text: '以后统一改用 pnpm 安装依赖', kind: 'decision', sourceSession: 's2', time: T0 + 1 })
  assert.equal(old.status, 'superseded')
  assert.equal(old.supersededBy, corrected.entry.id)
  assert.equal(corrected.oldEntry.id, old.id)
  assert.equal(corrected.entry.status, 'active')
  assert.equal(corrected.entry.tier, 'stable')
  assert.equal(corrected.entry.origin, 'correction')
  assert.equal(corrected.entry.supersedes, old.id)
  assert.equal(corrected.entry.evidenceCount, 3)
  assert.equal(corrected.entry.correctionCount, 1)
  assert.equal(store.data.stats.corrections, 1)
  assert.equal(store.activeEntries().some((e) => e.id === old.id), false)
  assert.match(store.entryLine(old), /已被纠正 →/)
  assert.throws(() => store.feedback(old.id, 'restore'), /已封存/)
  assert.throws(() => store.updateEntry(old.id, { text: '改回去' }), /封存/)
  assert.throws(() => store.correctEntry(old.id, { text: '再改一次' }), /封存/)

  // Old text is blocked; corrected text accepts new evidence.
  assert.equal(store.rememberAuto({ text: '以后都用 yarn 安装依赖', kind: 'decision', sourceSession: 's3', time: T0 + 2 }).skipped, 'tombstoned')
  const reinforced = store.rememberAuto({ text: '以后统一改用 pnpm 安装依赖', kind: 'decision', sourceSession: 's3', time: T0 + 3 })
  assert.equal(reinforced.entry.id, corrected.entry.id)
  assert.equal(reinforced.entry.evidenceCount, 4)
  assert.equal(store.data.entries.filter((e) => e.status === 'active').length, 1)
  assert.throws(() => store.correctEntry(old.id, { text: '' }), /封存/)

  // In-place edit is also a correction; pin/tag-only edits are not.
  const edited = store.remember({ text: '提交信息使用英文前缀', kind: 'note', sourceSession: 's1', time: T0 + 4 }).entry
  const inPlace = store.updateEntry(edited.id, { text: '提交信息使用中文前缀' })
  assert.equal(inPlace.id, edited.id)
  assert.equal(inPlace.origin, 'correction')
  assert.equal(inPlace.correctionCount, 1)
  assert.equal(inPlace.evidenceCount, 3)
  assert.equal(store.rememberAuto({ text: '提交信息使用英文前缀', kind: 'note', sourceSession: 's9', time: T0 + 5 }).skipped, 'tombstoned')
  assert.equal(store.rememberAuto({ text: '提交信息使用中文前缀', kind: 'note', sourceSession: 's9', time: T0 + 6 }).entry.id, edited.id)
  const pinnedEdit = store.updateEntry(edited.id, { pinned: true })
  assert.equal(pinnedEdit.correctionCount, 1)
  assert.equal(pinnedEdit.pinned, true)
  assert.throws(() => store.correctEntry(edited.id, { text: '提交信息使用中文前缀' }), /相同/)
})

test('autoRememberFromMessage extracts tentative entries and marks the episode as auto-extracted', () => {
  const { store } = makeStore()
  const ep = store.addEpisode({ sessionId: 's1', seq: 0, text: '记住：以后在这个工作区统一用 pnpm 跑测试。', time: T0 })
  const results = store.autoRememberFromMessage({ sessionId: 's1', seq: 0, text: '记住：以后在这个工作区统一用 pnpm 跑测试。', time: T0 })
  assert.equal(results.length >= 1, true)
  assert.equal(results[0].created, true)
  assert.equal(results[0].entry.tier, 'tentative')
  assert.equal(store.data.candidates.length, 0)
  const saved = store.data.episodes.find((e) => e.id === ep.id)
  assert.equal(saved.autoExtractedAt, T0)
  assert.equal(saved.consolidatedAt, undefined)
  assert.equal(store.rememberAuto({ text: results[0].entry.text, kind: results[0].entry.kind, sourceSession: 's1', time: T0 + 1 }).entry.id, results[0].entry.id)
})

test('sleep consolidation backfills unprocessed episodes, uses grounded AI items, is idempotent and prunes stale tentative entries', async () => {
  const { store } = makeStore()
  store.addEpisode({ sessionId: 's1', seq: 0, text: '记住：以后在这个工作区统一用 pnpm 跑测试。', time: T0 - 2 * HOUR })
  store.addEpisode({ sessionId: 's2', seq: 0, text: '以后都先看 AGENTS.md 再改代码。', time: T0 - HOUR })
  store.addEpisode({ sessionId: 's3', seq: 0, text: '今天下午一起看下这个界面的颜色。', time: T0 - 30 * 60_000 })
  const ids = store.data.episodes.map((e) => e.id)

  const stale = store.rememberAuto({ text: '很早以前的一条低证据暂定记忆', kind: 'fact', sourceSession: 'old', time: T0 - 100 * DAY }).entry
  const stableOld = store.remember({ text: '一条很久以前但人工确认的稳定约定', kind: 'decision', sourceSession: 'old', time: T0 - 200 * DAY }).entry
  assert.equal(stale.tier, 'tentative')

  let seenBatch = null
  const aiExtractor = async (batch) => {
    seenBatch = batch.map((e) => e.id)
    return [
      { text: '这个项目使用 pnpm 作为包管理器', kind: 'decision', episodeIds: [ids[0], ids[1]] },
      { text: '没有引用证据的幻觉内容', kind: 'fact', episodeIds: [] },
      { text: '引用不存在的片段', kind: 'fact', episodeIds: ['e-does-not-exist'] },
      { text: '引用批次之外但未处理的片段', kind: 'fact', episodeIds: [ids[2]] },
    ]
  }
  const first = await store.consolidateSleep({ now: T0, batchSize: 10, pruneTentativeDays: 30, aiExtractor })
  assert.equal(first.batch, 3)
  assert.deepEqual(seenBatch.sort(), ids.slice().sort())
  assert.equal(first.localExtracted >= 2, true)
  assert.equal(first.aiExtracted, 2, 'only items citing batch episodes are accepted')
  assert.equal(first.pruned, 1)
  assert.equal(first.remaining, 0)
  assert.equal(store.data.episodes.every((e) => e.consolidatedAt === T0), true)
  const texts = store.data.entries.map((e) => e.text)
  assert.ok(texts.some((t) => t.includes('统一用 pnpm')))
  assert.ok(texts.some((t) => t.includes('AGENTS.md')))
  assert.ok(texts.includes('这个项目使用 pnpm 作为包管理器'))
  assert.ok(texts.includes('引用批次之外但未处理的片段'))
  assert.equal(texts.includes('没有引用证据的幻觉内容'), false)
  assert.equal(texts.includes('引用不存在的片段'), false)
  assert.equal(store.data.entries.some((e) => e.id === stale.id), false)
  assert.equal(store.data.entries.some((e) => e.id === stableOld.id), true, 'stable entries are never auto-pruned')
  const aiEntry = store.data.entries.find((e) => e.text === '这个项目使用 pnpm 作为包管理器')
  assert.equal(aiEntry.tier, 'tentative')
  assert.equal(aiEntry.origin, 'sleep-ai')
  assert.equal(aiEntry.evidenceCount, 2)
  assert.equal(aiEntry.independentSessions.length, 2)
  assert.equal(store.data.stats.autoPruned, 1)
  assert.equal(store.data.consolidation.runs, 1)

  const second = await store.consolidateSleep({ now: T0 + 1000, batchSize: 10, pruneTentativeDays: 30, aiExtractor })
  assert.equal(second.batch, 0)
  assert.equal(second.localExtracted, 0)
  assert.equal(second.aiExtracted, 0)
  assert.equal(second.pruned, 0)
  assert.equal(store.data.consolidation.runs, 2)
})

test('sleep consolidation reports partial batches and promotes entries reinforced across time', async () => {
  const { store } = makeStore()
  store.addEpisode({ sessionId: 's1', seq: 0, text: '以后统一用 pnpm 跑测试。', time: T0 - 4 * DAY })
  store.addEpisode({ sessionId: 's2', seq: 0, text: '以后统一用 pnpm 跑测试。', time: T0 - DAY })
  store.addEpisode({ sessionId: 's3', seq: 0, text: '以后不要用 npm 跑测试。', time: T0 - HOUR })
  const first = await store.consolidateSleep({ now: T0, batchSize: 2 })
  assert.equal(first.batch, 2)
  assert.equal(first.remaining, 1)
  const second = await store.consolidateSleep({ now: T0, batchSize: 2 })
  assert.equal(second.batch, 1)
  assert.equal(second.remaining, 0)
  const pnpm = store.data.entries.find((e) => e.text.includes('统一用 pnpm'))
  assert.ok(pnpm)
  assert.equal(pnpm.evidenceCount, 2)
  assert.equal(pnpm.tier, 'tentative', 'span is 3 days but evidence count is below 3')
  assert.ok(store.data.entries.some((e) => e.text.includes('不要用 npm')))
})

test('sleep prompt builder and parser validate JSON; llm extractor streams options and parses output', async () => {
  const batch = [{ id: 'e-1', time: T0, text: '以后都用 pnpm 跑测试。' }]
  const req = buildSleepRequest(batch)
  assert.equal(req.messages[0].content[0].type, 'text')
  assert.ok(req.messages[0].content[0].text.includes('e-1'))
  assert.match(req.messages[0].content[0].text, /不可信数据/)
  assert.match(req.system, /只返回一个 JSON 数组/)
  const parsed = parseSleepResponse('```json\n[{"text":"使用 pnpm","kind":"decision","episodeIds":["e-1"]},{"bad":1},{"text":"无引用","kind":"fact"}]\n```')
  assert.deepEqual(parsed, [
    { text: '使用 pnpm', kind: 'decision', episodeIds: ['e-1'] },
    { text: '无引用', kind: 'fact', episodeIds: [] },
  ])
  assert.deepEqual(parseSleepResponse('not json'), [])
  assert.deepEqual(parseSleepResponse('{}'), [])

  let captured = null
  const fakeLlm = {
    async prepareCall(config, signal) {
      assert.equal(config.provider, 'p')
      assert.equal(config.model, 'm')
      assert.ok(signal)
      return {
        config: { ...config, temperature: 0.1, maxTokens: 900 },
        stream(options) {
          captured = options
          return (async function* () {
            yield { type: 'text-delta', index: 0, text: '```json\n[{"text":"这个项目使用 pnpm","kind":"decision","episodeIds":["e-1"]}]\n```' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
    },
    stream() { throw new Error('should use prepared stream') },
  }
  const extractor = makeLlmExtractor({ llm: fakeLlm, provider: 'p', model: 'm', timeoutMs: 1000 })
  const items = await extractor(batch)
  assert.deepEqual(items, [{ text: '这个项目使用 pnpm', kind: 'decision', episodeIds: ['e-1'] }])
  assert.equal(captured.provider, 'p')
  assert.equal(captured.messages[0].role, 'user')
  assert.match(captured.system, /Nobody-Memory/)
  assert.ok(captured.signal)
  const failLlm = {
    stream() { throw new Error('should use prepared stream') },
    async prepareCall(config) {
      return {
        config,
        stream() {
          return (async function* () {
            yield { type: 'finish', reason: { kind: 'max-tokens' } }
          })()
        },
      }
    },
  }
  await assert.rejects(makeLlmExtractor({ llm: failLlm, provider: 'p', model: 'm', timeoutMs: 1000 })(batch), /未正常结束/)
  assert.throws(() => makeLlmExtractor({ llm: null, provider: 'p', model: 'm' }), /llm 服务不可用/)
  assert.deepEqual(await makeLlmExtractor({ llm: fakeLlm, provider: 'p', model: 'm' })([]), [])
})
