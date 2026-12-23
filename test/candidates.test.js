import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WorkspaceMemoryStore } from '../src/store.js'
import { resolvePathInfo } from '../src/workspace.js'
import { extractCandidateTexts } from '../src/candidates.js'

function makeStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-cand-'))
  const dir = path.join(root, 'ws')
  fs.mkdirSync(dir, { recursive: true })
  const info = resolvePathInfo(dir)
  let now = 1_700_000_000_000
  const store = new WorkspaceMemoryStore({ dataDir: path.join(root, 'data'), info, now: () => now++ })
  return { store, info, dataDir: path.join(root, 'data'), root }
}

test('extracts only strong candidate statements, strips remember wrappers, skips noise', () => {
  const explicit = extractCandidateTexts('记住：这个项目里“归档”特指导出会话，不删除原文件。')
  assert.equal(explicit.length, 1)
  assert.match(explicit[0].text, /归档/)
  assert.match(explicit[0].text, /特指导出会话/)
  assert.equal(explicit[0].reason, 'explicit-remember')
  assert.equal(explicit[0].kind, 'fact')

  const future = extractCandidateTexts('以后在这个工作区统一用 pnpm 跑测试，记住这件事。')
  assert.equal(future.length, 1)
  assert.equal(future[0].text, '以后在这个工作区统一用 pnpm 跑测试')
  assert.equal(future[0].kind, 'decision')
  assert.equal(future[0].confidence, 0.9)

  assert.equal(extractCandidateTexts('我不喜欢在回复里用 emoji。')[0].kind, 'preference')
  const prohibit = extractCandidateTexts('不要在这个项目里执行 git push --force。')
  assert.equal(prohibit[0].kind, 'pitfall')
  assert.match(prohibit[0].text, /git push --force/)
  assert.match(extractCandidateTexts('我们的约定是：每周五发版。')[0].text, /每周五发版/)
  assert.equal(extractCandidateTexts('from now on, always run tests with pnpm.')[0].kind, 'decision')
  assert.equal(extractCandidateTexts('以后都先看 AGENTS.md 再改代码。')[0].kind, 'decision')

  for (const noise of [
    '以后再说吧。',
    '你以后想做什么？',
    '为什么不能统一用 pnpm？',
    '能不能以后都用 pnpm 跑测试？',
    '这个报错可以忽略，别担心。',
    '请记住 api_key=sk-abcdef1234567890abcdef 不要外传。',
    '密码是hunter2，请记住。',
    '请记住这段话。',
    '```\n记住：代码块里的不算。\n```',
    '我觉得这个方案不错。',
    '我们之前说过的“以后”那个词没有上下文。',
  ]) {
    assert.deepEqual(extractCandidateTexts(noise), [], `should skip: ${noise}`)
  }
  const many = extractCandidateTexts('记住一：先备份。记住二：再迁移。记住三：最后验证。记住四：不要跳过测试。')
  assert.ok(many.length <= 3)
})

test('proposed candidates stay pending and invisible as memory until approved', () => {
  const { store } = makeStore()
  const proposed = store.proposeCandidate({ text: '以后在这个工作区统一用 pnpm 跑测试', kind: 'preference' })
  assert.equal(proposed.deduped, false)
  const c = proposed.candidate
  assert.match(c.id, /^c-/)
  assert.equal(c.status, 'pending')
  assert.equal(store.pendingCandidateCount(), 1)
  assert.equal(store.activeEntries().length, 0)
  assert.equal(store.recall({}).entries.length, 0)

  const pendingView = store.renderInjection({ maxChars: 1200 })
  assert.match(pendingView, /待确认候选（尚未生效/)
  assert.ok(pendingView.includes(c.id))
  assert.ok(pendingView.includes('以后在这个工作区统一用 pnpm 跑测试'))
  assert.match(pendingView, /<\/nobody-memory>/)
  assert.equal(store.renderStatus().includes('待确认候选：1 条待确认'), true)

  // Same text proposed again dedupes to the same pending candidate.
  const again = store.proposeCandidate({ text: '  以后在这个工作区统一用 pnpm 跑测试  ' })
  assert.equal(again.deduped, true)
  assert.equal(again.candidate.id, c.id)
  assert.equal(store.data.candidates.length, 1)
  // An active entry with the same kind/text already exists after approval.
  const approved = store.approveCandidate(c.id)
  assert.equal(approved.candidate.status, 'approved')
  assert.equal(approved.candidate.entryId, approved.entry.id)
  assert.equal(approved.entry.status, 'active')
  assert.equal(approved.entry.topicId, null)
  assert.equal(store.pendingCandidateCount(), 0)
  assert.equal(store.activeEntries().length, 1)
  assert.equal(store.recall({}).entries[0].id, approved.entry.id)
  const approvedView = store.renderInjection({ maxChars: 1200 })
  assert.equal(approvedView.includes('待确认候选'), false)
  assert.ok(approvedView.includes(approved.entry.id))
  assert.equal(store.renderStatus().includes('待确认候选：暂无'), true)
  assert.throws(() => store.approveCandidate(c.id), /已处理/)
  assert.throws(() => store.rejectCandidate(c.id), /已处理/)

  const dedupe = store.proposeCandidate({ text: '以后在这个工作区统一用 pnpm 跑测试', kind: 'preference' })
  assert.equal(dedupe.deduped, true)
  assert.equal(dedupe.candidate.status, 'approved')
  assert.equal(dedupe.candidate.entryId, approved.entry.id)
})

test('rejecting a candidate never writes memory and blocks re-proposal of the same text', () => {
  const { store } = makeStore()
  const c = store.proposeCandidate({ text: '我不喜欢在回复里用 emoji', kind: 'preference' }).candidate
  const rejected = store.rejectCandidate(c.id, { reason: '只是随口一说' })
  assert.equal(rejected.status, 'rejected')
  assert.equal(rejected.rejectionReason, '只是随口一说')
  assert.equal(store.activeEntries().length, 0)
  assert.equal(store.pendingCandidateCount(), 0)
  assert.equal(store.renderInjection({ maxChars: 1200 }).includes('待确认候选'), false)

  const same = store.proposeCandidate({ text: '我不喜欢在回复里用 emoji。', kind: 'preference' })
  assert.equal(same.deduped, true)
  assert.equal(same.candidate.status, 'rejected')
  assert.equal(store.autoProposeCandidates({ sessionId: 's1', seq: 1, text: '我不喜欢在回复里用 emoji。' }).length, 0)
  assert.equal(store.data.candidates.length, 1)
  assert.equal(store.listCandidates({ status: 'rejected' }).length, 1)
  assert.equal(store.listCandidates({ status: 'pending' }).length, 0)
})

test('auto proposals are workspace-wide pending candidates, deduped and limited per message', () => {
  const { store } = makeStore()
  const created = store.autoProposeCandidates({ sessionId: 's1', seq: 0, text: '记住：以后在这个工作区统一用 pnpm 跑测试。记得每周五发版。以后都先看 AGENTS.md。不要跳过测试。' })
  assert.equal(created.length, 3)
  assert.ok(created.every((c) => c.status === 'pending' && c.topicId === null && c.source === 'auto'))
  assert.ok(created.every((c) => c.sourceSession === 's1' && c.sourceSeq === 0 && c.reason))
  const second = store.autoProposeCandidates({ sessionId: 's1', seq: 1, text: '记住：以后在这个工作区统一用 pnpm 跑测试。' })
  assert.equal(second.length, 0)
  const view = store.renderInjection({ maxChars: 1400 })
  assert.match(view, /待确认候选/)
  assert.match(view, /系统自动提出/)
  assert.match(view, /每个|记住|pnpm|AGENTS\.md/)
  // maxCandidates 0 hides candidates from the prompt while keeping them stored.
  assert.equal(store.renderInjection({ maxChars: 1400, maxCandidates: 0 }).includes('待确认候选'), false)
  assert.equal(store.pendingCandidateCount(), created.length)
})

test('candidate scope follows topic, can be promoted to workspace on approval, and persists', () => {
  const { store, info, dataDir } = makeStore()
  // Two clearly separated topics.
  for (const [sid, text] of [
    ['e1', '报销发票的 Excel 模板公式和金额合计怎么自动计算'],
    ['e2', '报销发票的 Excel 模板公式和金额合计怎么自动计算'],
    ['r1', '小米路由器手机断流，检查 WiFi 信道和固件版本'],
    ['r2', '小米路由器手机断流，检查 WiFi 信道和固件版本'],
  ]) store.recordMessage({ sessionId: sid, seq: 0, text, time: 1000 + sid.charCodeAt(0) })
  const eTopic = store.data.sessions.e1.topicId
  const rTopic = store.data.sessions.r1.topicId
  assert.ok(eTopic && rTopic && eTopic !== rTopic)

  const topicCandidate = store.proposeCandidate({ text: '报销模板统一核对公式', kind: 'decision', topicId: eTopic }).candidate
  const workspaceCandidate = store.proposeCandidate({ text: '所有主题都先写测试', kind: 'preference' }).candidate
  const eView = store.renderInjection({ sessionId: 'e1', maxChars: 1600 })
  const rView = store.renderInjection({ sessionId: 'r1', maxChars: 1600 })
  assert.ok(eView.includes(topicCandidate.id))
  assert.ok(eView.includes(workspaceCandidate.id))
  assert.equal(rView.includes(topicCandidate.id), false)
  assert.ok(rView.includes(workspaceCandidate.id))

  const approved = store.approveCandidate(topicCandidate.id, { topicId: null })
  assert.equal(approved.entry.topicId, null, 'approval can promote a topic candidate to workspace-wide')
  assert.match(store.renderInjection({ sessionId: 'r1', maxChars: 1600 }), /报销模板统一核对公式/)

  // Pending candidates and decisions survive a save/load roundtrip.
  assert.equal(store.save(), true)
  const reloaded = new WorkspaceMemoryStore({ dataDir, info })
  assert.equal(reloaded.loadError, null)
  assert.equal(reloaded.pendingCandidateCount(), 1)
  assert.equal(reloaded.listCandidates({ status: 'approved' }).length, 1)
  assert.equal(reloaded.activeEntries().length, 1)
  const loaded = reloaded.approveCandidate(workspaceCandidate.id)
  assert.equal(loaded.entry.status, 'active')
  assert.equal(reloaded.pendingCandidateCount(), 0)
})

test('approval validates overrides and leaves the candidate pending on failure', () => {
  const { store } = makeStore()
  const c = store.proposeCandidate({ text: '默认先写测试再改实现', kind: 'decision' }).candidate
  assert.throws(() => store.approveCandidate(c.id, { topicId: 't-999' }), /topicId 不存在/)
  assert.equal(store.data.candidates.find((x) => x.id === c.id).status, 'pending')
  assert.throws(() => store.approveCandidate(c.id, { kind: 'bogus' }), /kind/)
  assert.throws(() => store.approveCandidate('c-missing'), /候选不存在/)
  assert.throws(() => store.rejectCandidate('c-missing'), /候选不存在/)
  const approved = store.approveCandidate(c.id, { text: '默认先写测试再改实现（含回归测试）', pinned: true })
  assert.match(approved.entry.text, /含回归测试/)
  assert.equal(approved.entry.pinned, true)
  assert.equal(store.data.candidates[0].text, approved.entry.text)
})
