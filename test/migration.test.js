import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { WorkspaceMemoryStore } from '../src/store.js'
import { resolvePathInfo } from '../src/workspace.js'
import { parseNodeFile, indexSessionCwds, importLingshuData } from '../scripts/import-lingshu.mjs'

function nodeText(id, session, body, { role = 'user', createdAt = 1700000000.5 } = {}) {
  return [
    '---',
    `id: "${id}"`,
    `session: "${session}"`,
    `role: "${role}"`,
    `created_at: ${createdAt}`,
    `received_at: ${createdAt}`,
    `tags: ["dsh", "user"]`,
    '---',
    body,
    '',
  ].join('\n')
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-mig-'))
  const game = path.join(root, 'game')
  const fps = path.join(root, 'fps')
  fs.mkdirSync(game, { recursive: true })
  fs.mkdirSync(fps, { recursive: true })
  const source = path.join(root, 'source')
  const context = path.join(source, 'data', 'mdcg', 'contextual')
  const hippocampus = path.join(source, 'data', 'mdcg', 'hippocampus')
  fs.mkdirSync(context, { recursive: true })
  fs.mkdirSync(hippocampus, { recursive: true })
  fs.writeFileSync(path.join(context, 'mem_1.md'), nodeText('mem_1', 's-game', '检查游戏挖矿奖励和技能配置。'))
  fs.writeFileSync(path.join(context, 'mem_2.md'), nodeText('mem_2', 's-game', '密码是hunter2，记得检查技能配置。', { createdAt: 1700000010.25 }))
  fs.writeFileSync(path.join(context, 'mem_3.md'), nodeText('mem_3', 's-fps', '配置修改后需要同步到Unity项目。', { createdAt: 1700000020 }))
  fs.writeFileSync(path.join(context, 'mem_4.md'), nodeText('mem_4', 's-unknown', '找不到会话的配置说明。'))
  fs.writeFileSync(path.join(context, 'mem_5.md'), nodeText('mem_5', 's-game', '助手回复不应导入。', { role: 'assistant' }))
  fs.writeFileSync(path.join(hippocampus, 'inbox.jsonl'), '{"pid":"prop_1","id":"mem_1","content":"pending"}\n')
  const dataDir = path.join(root, 'nm-data')
  const sessionsDir = path.join(root, 'sessions')
  fs.mkdirSync(path.join(sessionsDir, '--F-Game--', 's-game'), { recursive: true })
  fs.writeFileSync(
    path.join(sessionsDir, '--F-Game--', 's-game', 'session.v4.jsonl.zstd'),
    zlib.zstdCompressSync(Buffer.from(JSON.stringify({ type: 'session', cwd: game }) + '\n' + '{"type":"other"}\n')),
  )
  return { root, game, fps, source, context, dataDir, sessionsDir }
}

test('parseNodeFile reads quoted frontmatter and body; indexSessionCwds reads session cwd', () => {
  const f = fixture()
  const parsed = parseNodeFile(fs.readFileSync(path.join(f.context, 'mem_1.md'), 'utf8'))
  assert.equal(parsed.fields.id, 'mem_1')
  assert.equal(parsed.fields.session, 's-game')
  assert.equal(parsed.fields.role, 'user')
  assert.equal(parsed.body, '检查游戏挖矿奖励和技能配置。')
  assert.equal(parseNodeFile('not a node'), null)
  const map = indexSessionCwds(f.sessionsDir, ['s-game', 's-missing'])
  assert.equal(map['s-game'], f.game)
  assert.equal(map['s-missing'], undefined)
})

test('importLingshuData imports only contextual user nodes, maps sessions to workspaces, redacts and skips inbox', () => {
  const f = fixture()
  const before = fs.readFileSync(path.join(f.context, 'mem_1.md'), 'utf8')
  const mapping = { 's-game': f.game, 's-fps': f.fps }
  const dry = importLingshuData({ source: f.source, dataDir: f.dataDir, sessionCwdById: mapping, dryRun: true })
  assert.equal(dry.dryRun, true)
  assert.equal(dry.imported, 3)
  assert.equal(dry.byWorkspace.length, 2)
  assert.equal(fs.existsSync(f.dataDir) && fs.readdirSync(f.dataDir).some((n) => n.endsWith('.json')), false)
  assert.equal(fs.readFileSync(path.join(f.context, 'mem_1.md'), 'utf8'), before)

  const report = importLingshuData({ source: f.source, dataDir: f.dataDir, sessionCwdById: mapping })
  assert.equal(report.ok, true)
  assert.equal(report.contextualNodes, 5)
  assert.equal(report.imported, 3)
  assert.equal(report.skippedNonUser, 1)
  assert.equal(report.skippedExisting, 0)
  assert.equal(report.skippedInvalid, 0)
  assert.deepEqual(report.unmappedSessions, ['s-unknown'])
  assert.equal(report.inboxPendingSkipped, 1)
  const gameInfo = resolvePathInfo(f.game)
  const fpsInfo = resolvePathInfo(f.fps)
  const gameStore = new WorkspaceMemoryStore({ dataDir: f.dataDir, info: gameInfo })
  const fpsStore = new WorkspaceMemoryStore({ dataDir: f.dataDir, info: fpsInfo })
  assert.equal(gameStore.data.episodes.length, 2)
  assert.equal(fpsStore.data.episodes.length, 1)
  assert.ok(gameStore.data.episodes.every((e) => e.source === 'lingshu' && e.sourceId.startsWith('mem_') && e.role === 'user'))
  assert.equal(gameStore.data.episodes[1].text.includes('hunter2'), false)
  assert.ok(gameStore.data.episodes[1].text.includes('检查技能配置'))
  assert.equal(gameStore.data.episodes[0].time, 1700000000500)
  assert.equal(gameStore.data.episodes[1].time, 1700000010250)
  assert.equal(fs.readFileSync(path.join(f.context, 'mem_1.md'), 'utf8'), before)
  // Idempotent: a second pass imports nothing new.
  const again = importLingshuData({ source: f.source, dataDir: f.dataDir, sessionCwdById: mapping })
  assert.equal(again.imported, 0)
  assert.equal(again.skippedExisting, 3)
  assert.equal(again.skippedLiveDuplicate, 0)
})

test('importLingshuData skips messages already captured live and uses session headers when no map is given', () => {
  const f = fixture()
  const gameInfo = resolvePathInfo(f.game)
  const store = new WorkspaceMemoryStore({ dataDir: f.dataDir, info: gameInfo })
  store.addEpisode({ sessionId: 's-game', seq: 7, text: '检查游戏挖矿奖励和技能配置。', time: 1700000000500 })
  store.save()
  const report = importLingshuData({ source: f.source, dataDir: f.dataDir, sessionsDir: f.sessionsDir })
  // s-fps has no DSH session header in this fixture, so only the game nodes can be mapped.
  assert.deepEqual(report.unmappedSessions.sort(), ['s-fps', 's-unknown'])
  assert.equal(report.skippedLiveDuplicate, 1)
  assert.equal(report.imported, 1)
  const reloaded = new WorkspaceMemoryStore({ dataDir: f.dataDir, info: gameInfo })
  assert.equal(reloaded.data.episodes.length, 2)
  assert.equal(reloaded.data.episodes[0].seq, 7)
  assert.equal(reloaded.data.episodes[1].sourceId, 'mem_2')
})
