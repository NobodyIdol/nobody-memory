import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WorkspaceMemoryStore } from '../src/store.js'
import { resolvePathInfo } from '../src/workspace.js'
import { importWorkspaceExport } from '../scripts/import-workspace.mjs'

const NOW = 1_800_000_000_000
const DAY = 86_400_000

function makeStore({ cwdName = 'ws', decay = 30 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-sem-'))
  const dir = path.join(root, cwdName)
  fs.mkdirSync(dir, { recursive: true })
  const info = resolvePathInfo(dir)
  const dataDir = path.join(root, 'data')
  const store = new WorkspaceMemoryStore({ dataDir, info, now: () => NOW, decayHalfLifeDays: decay })
  return { root, dir, info, dataDir, store }
}

test('episode search uses BM25 relevance and recency decay; disabling decay favors the most relevant episode', () => {
  const withDecay = makeStore({ decay: 30 })
  const noDecay = makeStore({ decay: 0 })
  for (const { store } of [withDecay, noDecay]) {
    store.addEpisode({ sessionId: 'old', seq: 0, text: '报销发票模板的单元格公式和金额合计设置', time: NOW - 180 * DAY })
    store.addEpisode({ sessionId: 'recent', seq: 0, text: '报销发票模板的公式说明', time: NOW - 1 * DAY })
  }
  const query = '报销发票模板的单元格公式金额合计'
  assert.equal(withDecay.store.searchEpisodes({ query, limit: 5 })[0].sessionId, 'recent')
  assert.equal(noDecay.store.searchEpisodes({ query, limit: 5 })[0].sessionId, 'old')
  assert.equal(withDecay.store.decayFactor(NOW - 30 * DAY, NOW), 0.5)
  assert.equal(withDecay.store.decayFactor(NOW, NOW), 1)
  assert.equal(noDecay.store.decayFactor(NOW - 999 * DAY, NOW), 1)
  const recentOnly = withDecay.store.searchEpisodes({ query: '发票', limit: 5, excludeSession: 'old' })
  assert.deepEqual(recentOnly.map((e) => e.sessionId), ['recent'])
})

test('entry ranking applies exponential decay unless pinned; TTL expiry hides entries from active recall/injection', () => {
  const { store } = makeStore({ decay: 30 })
  const old = store.remember({ kind: 'fact', text: '旧的普通条目', time: NOW - 180 * DAY }).entry
  old.weight = 5
  const newEntry = store.remember({ kind: 'fact', text: '新的普通条目', time: NOW - 1 * DAY }).entry
  // The old entry has higher weight; with decay disabled it wins, with 30-day decay the recent one wins.
  const decayed = store.recall({ limit: 10 }).entries.map((e) => e.text)
  assert.ok(decayed.indexOf('新的普通条目') < decayed.indexOf('旧的普通条目'))
  const noDecay = makeStore({ decay: 0 }).store
  const oldNoDecay = noDecay.remember({ kind: 'fact', text: '旧的普通条目', time: NOW - 180 * DAY }).entry
  oldNoDecay.weight = 5
  noDecay.remember({ kind: 'fact', text: '新的普通条目', time: NOW - 1 * DAY })
  assert.deepEqual(noDecay.recall({ limit: 10 }).entries.map((e) => e.text), ['旧的普通条目', '新的普通条目'])

  const pinnedOld = store.remember({ kind: 'fact', text: '新的普通条目', pinned: true, time: NOW - 365 * DAY }).entry
  assert.ok(pinnedOld.pinned)
  assert.equal(store.recall({ limit: 10 }).entries[0].id, pinnedOld.id, 'pinned old entries are not decayed below regular ones')

  const ttl = store.remember({ kind: 'decision', text: '临时发布窗口仅在今晚有效', ttlDays: 1, time: NOW - 2 * DAY }).entry
  assert.equal(ttl.expiresAt, NOW - DAY)
  assert.equal(store.isExpired(ttl), true)
  assert.equal(store.activeEntries().some((e) => e.id === ttl.id), false)
  assert.equal(store.recall({ limit: 50 }).entries.some((e) => e.id === ttl.id), false)
  assert.equal(store.renderInjection({ sessionId: 'x' }).includes('临时发布窗口'), false)
  const withQuery = store.recall({ query: '临时发布窗口', limit: 10 })
  assert.ok(withQuery.entries.some((e) => e.id === ttl.id))
  assert.match(store.entryLine(ttl), /已过期/)
  assert.match(store.renderStatus(), /已过期条目：1 条/)
  // An expired entry no longer blocks remembering the same text again.
  const fresh = store.remember({ kind: 'decision', text: '临时发布窗口仅在今晚有效', time: NOW }).entry
  assert.notEqual(fresh.id, ttl.id)
  assert.equal(fresh.status, 'active')
  // restore clears expiry.
  const expired2 = store.remember({ kind: 'decision', text: '另一条会过期的规则', ttlDays: 1, time: NOW - 2 * DAY }).entry
  store.feedback(expired2.id, 'restore')
  assert.equal(store.isExpired(expired2), false)
  assert.equal(store.activeEntries().some((e) => e.id === expired2.id), true)
  assert.throws(() => store.remember({ text: '坏的 ttl', ttlDays: 0 }), /ttlDays/)
  assert.throws(() => store.remember({ text: '坏的 ttl', ttlDays: 1e9 }), /ttlDays/)
  assert.throws(() => store.remember({ text: '坏的 ttl', ttlDays: -2 }), /ttlDays/)
})

test('possible conflicts detect opposite polarity with high lexical overlap', () => {
  const { store } = makeStore()
  const a = store.remember({ kind: 'preference', text: '以后统一使用 pnpm 作为包管理器', time: NOW }).entry
  const bResult = store.remember({ kind: 'preference', text: '以后不要使用 pnpm 作为包管理器', time: NOW })
  assert.equal(bResult.entry.id !== a.id, true)
  assert.ok(bResult.possibleConflicts.some((c) => c.id === a.id))
  assert.equal(store.findConflicts().length, 1)
  const samePolarity = store.remember({ kind: 'preference', text: '以后使用 pnpm 作为包管理器', time: NOW }).entry
  assert.equal(samePolarity.kind, 'preference')
  assert.equal(store.findConflicts().length, 2, 'both positive variants conflict with the negative variant')
  assert.equal(store.findConflicts().some((p) => (p.a.id === a.id && p.b.id === samePolarity.id) || (p.a.id === samePolarity.id && p.b.id === a.id)), false, 'same polarity does not create a conflict pair')
  const c = store.remember({ kind: 'pitfall', text: '不要使用 pnpm 作为包管理器', time: NOW }).entry
  const pairs = store.findConflicts()
  assert.equal(pairs.some((p) => (p.a.id === c.id || p.b.id === c.id)), false, 'different kinds are not flagged')
  assert.equal(a.id !== bResult.entry.id, true)
})

test('importShared merges entries and episodes idempotently; CLI import writes the target workspace', () => {
  const source = makeStore({ cwdName: 'source' })
  const target = makeStore({ cwdName: 'target' })
  const s1 = source.store.remember({ kind: 'decision', text: '团队决定统一用 pnpm', tags: ['流程'], pinned: true, time: NOW - DAY }).entry
  source.store.addEpisode({ sessionId: 's-from-a', seq: 0, text: '我们团队决定统一用 pnpm 跑测试。', time: NOW - DAY })
  target.store.remember({ kind: 'decision', text: '团队决定统一用 pnpm', tags: ['本地'], time: NOW - DAY })
  const result = target.store.importShared({ data: source.store.data, teamLabel: 'alice', now: NOW })
  assert.equal(result.entriesAdded, 0)
  assert.equal(result.entriesMerged, 1)
  assert.equal(result.episodesAdded, 1)
  const merged = target.store.data.entries.find((e) => e.kind === 'decision' && e.text === '团队决定统一用 pnpm')
  assert.ok(merged.tags.includes('shared'))
  assert.ok(merged.tags.includes('本地'))
  assert.equal(merged.pinned, true)
  assert.deepEqual(merged.sharedSources, ['alice'])
  const importedEpisode = target.store.data.episodes.find((e) => e.source === 'team')
  assert.ok(importedEpisode.sessionId.startsWith('shared:alice:'))
  assert.equal(importedEpisode.sourceId, `team:alice:${source.store.data.episodes[0].id}`)
  assert.equal(s1.id.length > 0, true)
  // A brand-new entry comes in as workspace-wide with shared tag and origin.
  source.store.remember({ kind: 'fact', text: '团队共享的新事实：周五发版', tags: ['发布'], time: NOW - DAY })
  const second = target.store.importShared({ data: source.store.data, teamLabel: 'alice', now: NOW })
  assert.equal(second.entriesAdded, 1)
  assert.equal(second.entriesMerged, 1)
  assert.equal(second.episodesAdded, 0)
  assert.equal(second.episodesSkipped, 1)
  const added = target.store.data.entries.find((e) => e.text.includes('周五发版'))
  assert.equal(added.topicId, null)
  assert.equal(added.importedFrom, 'alice')
  assert.ok(added.tags.includes('shared'))
  assert.throws(() => target.store.importShared({ data: { schema: 1, entries: [], episodes: [] } }), /schema 2/)

  const exportFile = path.join(target.root, 'export.json')
  const source2 = makeStore({ cwdName: 'source2' })
  source2.store.remember({ kind: 'fact', text: '通过 CLI 导入的事实', time: NOW - DAY })
  fs.writeFileSync(exportFile, JSON.stringify({ ok: true, data: source2.store.data }))
  const cliTargetDir = path.join(target.root, 'cli-target')
  fs.mkdirSync(cliTargetDir, { recursive: true })
  const report = importWorkspaceExport({ filePath: exportFile, workspaceCwd: cliTargetDir, dataDir: target.dataDir, teamLabel: 'bob', now: NOW })
  assert.equal(report.ok, true)
  assert.equal(report.entriesAdded, 1)
  const cliStore = new WorkspaceMemoryStore({ dataDir: target.dataDir, info: resolvePathInfo(cliTargetDir), now: () => NOW })
  assert.ok(cliStore.data.entries.some((e) => e.text === '通过 CLI 导入的事实' && e.importedFrom === 'bob'))
  assert.throws(() => importWorkspaceExport({ filePath: exportFile, dataDir: target.dataDir }), /workspaceCwd/)
  const badFile = path.join(target.root, 'bad.json')
  fs.writeFileSync(badFile, JSON.stringify({ ok: true, data: { schema: 1, entries: [], episodes: [] } }))
  assert.throws(() => importWorkspaceExport({ filePath: badFile, workspaceCwd: cliTargetDir, dataDir: target.dataDir }), /schema 2/)
})
