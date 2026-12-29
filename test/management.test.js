import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WorkspaceMemoryStore } from '../src/store.js'
import { resolvePathInfo } from '../src/workspace.js'
import { API_PREFIX, handleApiRequest, listWorkspaceSummaries } from '../src/web_api.js'

function makeStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-mgmt-'))
  const dir = path.join(root, 'ws')
  fs.mkdirSync(dir, { recursive: true })
  const info = resolvePathInfo(dir)
  const store = new WorkspaceMemoryStore({ dataDir: path.join(root, 'data'), info })
  return { root, dir, info, store, dataDir: path.join(root, 'data') }
}

function seed(store) {
  let time = 1_700_000_000_000
  for (const [sid, text] of [
    ['e1', '报销发票的 Excel 模板公式和金额合计怎么自动计算'],
    ['e2', '报销发票的 Excel 模板公式和金额合计怎么自动计算'],
    ['r1', '小米路由器手机断流，检查 WiFi 信道和固件版本'],
    ['r2', '小米路由器手机断流，检查 WiFi 信道和固件版本'],
  ]) store.recordMessage({ sessionId: sid, seq: 0, text, time: time++ })
  const e = store.data.sessions.e1.topicId
  const r = store.data.sessions.r1.topicId
  assert.ok(e && r && e !== r)
  return { eTopic: e, rTopic: r }
}

test('manual topic rename, merge and split keep sessions, entries and candidates consistent', () => {
  const { store } = makeStore()
  const { eTopic, rTopic } = seed(store)
  const auto = store.topicLabel(eTopic)
  const renamed = store.renameTopic(eTopic, '财务报销模板')
  assert.equal(renamed.custom, true)
  assert.equal(store.topicLabel(eTopic), '财务报销模板')
  assert.equal(store.topicLabel(eTopic), renamed.label)
  const restored = store.renameTopic(eTopic, '  ')
  assert.equal(restored.custom, false)
  assert.equal(store.topicLabel(eTopic), auto)
  assert.throws(() => store.renameTopic('t-999', 'x'), /topic 不存在/)
  assert.throws(() => store.renameTopic(eTopic, 123), /label/)
  store.renameTopic(eTopic, '财务报销模板')

  const scoped = store.remember({ kind: 'decision', text: '报销模板统一核对公式', topicId: eTopic }).entry
  const candidate = store.proposeCandidate({ text: '报销模板先看这张表', topicId: eTopic }).candidate
  const routerEntry = store.remember({ kind: 'fact', text: '路由器固件日志位置', topicId: rTopic }).entry
  const merged = store.mergeTopics(eTopic, rTopic)
  assert.equal(merged.keepId, eTopic)
  assert.equal(merged.movedSessions, 2)
  assert.equal(merged.movedEntries, 1)
  assert.equal(store.topicExists(rTopic), false)
  assert.equal(store.data.sessions.e1.topicId, eTopic)
  assert.equal(store.data.sessions.e2.topicId, eTopic)
  assert.equal(store.data.sessions.r1.topicId, eTopic)
  assert.equal(store.data.entries.find((x) => x.id === scoped.id).topicId, eTopic)
  assert.equal(store.data.entries.find((x) => x.id === routerEntry.id).topicId, eTopic)
  assert.equal(store.data.candidates.find((x) => x.id === candidate.id).topicId, eTopic)
  assert.equal(store.topicLabel(eTopic), '财务报销模板')
  assert.throws(() => store.mergeTopics(eTopic, eTopic), /不能合并/)
  assert.throws(() => store.mergeTopics(eTopic, 't-999'), /不存在/)

  const split = store.splitSession('e1')
  assert.equal(split.from, eTopic)
  assert.equal(store.data.sessions.e1.topicId, split.topicId)
  assert.ok(store.topicExists(eTopic), 'source topic still has other sessions')
  const moved = store.moveSession('e2', split.topicId)
  assert.equal(moved.moved, true)
  assert.equal(store.data.sessions.e2.topicId, split.topicId)
  assert.equal(store.moveSession('r2', split.topicId).moved, true)
  assert.equal(store.topicExists(eTopic), true)
  assert.equal(store.data.sessions.r1.topicId, eTopic)
  assert.throws(() => store.moveSession('missing', split.topicId), /会话不存在/)
  assert.throws(() => store.moveSession('r1', 't-999'), /目标主题不存在/)

  // Splitting the only session of a topic removes the emptied topic and
  // promotes its scoped entries/candidates to workspace-wide rather than
  // leaving them attached to an invisible topic.
  const solo = store.splitSession('r1')
  assert.equal(store.topicExists(eTopic), false)
  assert.equal(store.data.entries.find((x) => x.id === scoped.id).topicId, null)
  assert.equal(store.data.candidates.find((x) => x.id === candidate.id).topicId, null)
  assert.equal(store.topicLabel(solo.topicId), store.topicLabel(solo.topicId))
  store.recordMessage({ sessionId: 'e1', seq: 1, text: '补充报销模板公式' })
  store.renameTopic(split.topicId, '保留的新名字')
  store.rebuildTopics()
  assert.ok(store.data.topicsReady)
  assert.equal(store.topicOverview().length >= 1, true)
  assert.ok(store.data.sessions.e1.topicId)
})

test('updateEntry corrects text/kind/scope/pin without creating duplicates', () => {
  const { store } = makeStore()
  const { eTopic } = seed(store)
  const a = store.remember({ kind: 'fact', text: '旧的说法', topicId: null }).entry
  const b = store.remember({ kind: 'fact', text: '另一条' }).entry
  const updated = store.updateEntry(a.id, { text: '新的说法（已纠正）', kind: 'decision', topicId: eTopic, pinned: true, tags: ['模板', '模板'] })
  assert.equal(updated.text, '新的说法（已纠正）')
  assert.equal(updated.kind, 'decision')
  assert.equal(updated.topicId, eTopic)
  assert.equal(updated.pinned, true)
  assert.deepEqual(updated.tags, ['模板'])
  assert.throws(() => store.updateEntry(a.id, { text: '另一条', kind: 'fact' }), /已存在相同类型和内容的条目/)
  assert.throws(() => store.updateEntry(a.id, { kind: 'bogus' }), /kind/)
  assert.throws(() => store.updateEntry(a.id, { text: ' ' }), /text 不能为空/)
  assert.throws(() => store.updateEntry(a.id, { topicId: 't-999' }), /topicId 不存在/)
  assert.throws(() => store.updateEntry('m-missing', { text: 'x' }), /条目不存在/)
  // Editing to another kind with the same text resolves the duplicate guard.
  const changedKind = store.updateEntry(a.id, { text: '另一条', kind: 'preference' })
  assert.equal(changedKind.text, '另一条')
  assert.equal(store.updateEntry(b.id, { pinned: false }).pinned, false)
})

function api(stack, method, pathname, { body, csrf = 'csrf-test', headers = {}, query } = {}) {
  return handleApiRequest({
    dataDir: stack.dataDir,
    csrf: 'csrf-test',
    getStoreByKey: (key) => (key === stack.store.data.key ? stack.store : null),
    getOpenStores: () => [stack.store],
    request: {
      method,
      pathname: API_PREFIX + pathname,
      searchParams: new URLSearchParams(query || {}),
      headers: { ...headers, ...(csrf === undefined ? {} : { 'x-nobody-memory-csrf': csrf }) },
      body,
    },
  })
}

test('HTTP API lists workspaces, returns panel state, enforces CSRF and performs actions', () => {
  const stack = makeStore()
  const { store } = stack
  const { eTopic, rTopic } = seed(store)
  const key = store.data.key
  store.proposeCandidate({ text: '待确认的报销约定', kind: 'decision', topicId: null })
  const entry = store.remember({ kind: 'fact', text: '报销模板说明', topicId: eTopic }).entry
  assert.equal(store.save(), true)

  const workspaces = api(stack, 'GET', '/workspaces')
  assert.equal(workspaces.status, 200)
  assert.equal(workspaces.body.ok, true)
  assert.equal(workspaces.body.csrf, 'csrf-test')
  assert.equal(workspaces.body.workspaces[0].key, key)
  assert.equal(workspaces.body.workspaces[0].pendingCandidates, 1)
  assert.equal(workspaces.body.workspaces[0].entries, 1)

  const state = api(stack, 'GET', '/state', { query: { workspace: key } })
  assert.equal(state.status, 200)
  assert.equal(state.body.state.workspace.key, key)
  assert.equal(state.body.state.topics.length, 2)
  assert.equal(state.body.state.entries[0].id, entry.id)
  assert.equal(state.body.state.candidates[0].status, 'pending')
  assert.equal(state.body.state.workspace.pendingCandidates, 1)
  assert.equal(state.body.state.topics.find((x) => x.id === eTopic).sessions.length, 2)
  assert.ok(state.body.state.globalTerms.length >= 1)

  // The same path without a valid key/traversal attempt is a 404.
  assert.equal(api(stack, 'GET', '/state', { query: { workspace: '../etc/passwd' } }).status, 404)
  assert.equal(api(stack, 'GET', '/nope').status, 404)
  assert.equal(api(stack, 'POST', '/state').status, 405)

  // CSRF is mandatory for state-changing calls.
  assert.equal(api(stack, 'POST', '/action', { body: { workspace: key, action: 'rebuild_topics' }, csrf: '' }).status, 403)
  assert.equal(api(stack, 'POST', '/action', { body: { workspace: key, action: 'rebuild_topics' }, csrf: 'wrong' }).status, 403)
  assert.equal(api(stack, 'POST', '/action', { body: { workspace: key, action: 'unknown' }, csrf: 'csrf-test' }).status, 400)

  const cid = state.body.state.candidates[0].id
  const approved = api(stack, 'POST', '/action', { body: { workspace: key, action: 'approve_candidate', id: cid } })
  assert.equal(approved.status, 200)
  assert.equal(approved.body.ok, true)
  assert.equal(approved.body.state.workspace.pendingCandidates, 0)
  assert.equal(approved.body.state.entries.length, 2)
  assert.ok(approved.body.state.entries.some((x) => x.text === '待确认的报销约定'))

  const proposed = store.proposeCandidate({ text: '会被拒绝的候选', kind: 'note' }).candidate
  const rejected = api(stack, 'POST', '/action', { body: { workspace: key, action: 'reject_candidate', id: proposed.id, reason: '不需要' } })
  assert.equal(rejected.status, 200)
  assert.equal(rejected.body.state.workspace.pendingCandidates, 0)
  assert.equal(rejected.body.state.candidates.find((x) => x.id === proposed.id).status, 'rejected')

  const renamed = api(stack, 'POST', '/action', { body: { workspace: key, action: 'rename_topic', topicId: eTopic, label: '财务票据' } })
  assert.equal(renamed.status, 200)
  assert.ok(renamed.body.state.topics.some((x) => x.id === eTopic && x.label === '财务票据' && x.customLabel === '财务票据'))
  const merged = api(stack, 'POST', '/action', { body: { workspace: key, action: 'merge_topics', keepId: eTopic, dropId: rTopic } })
  assert.equal(merged.status, 200)
  assert.equal(merged.body.state.topics.length, 1)
  assert.equal(merged.body.state.workspace.sessions, 4)

  const split = api(stack, 'POST', '/action', { body: { workspace: key, action: 'split_session', sessionId: 'r1' } })
  assert.equal(split.status, 200)
  assert.equal(split.body.state.topics.length, 2)
  const newTopicId = split.body.detail.topicId
  assert.ok(newTopicId)
  const moved = api(stack, 'POST', '/action', { body: { workspace: key, action: 'move_session', sessionId: 'r2', topicId: newTopicId } })
  assert.equal(moved.status, 200)
  assert.equal(moved.body.state.topics.find((x) => x.id === newTopicId).sessions.length, 2)

  const updated = api(stack, 'POST', '/action', { body: { workspace: key, action: 'update_entry', id: entry.id, text: '报销模板说明（已纠正）', pinned: true } })
  assert.equal(updated.status, 200)
  assert.equal(updated.body.state.entries.find((x) => x.id === entry.id).text, '报销模板说明（已纠正）')
  assert.equal(updated.body.state.entries.find((x) => x.id === entry.id).pinned, true)
  const fb = api(stack, 'POST', '/action', { body: { workspace: key, action: 'feedback_entry', id: entry.id, verdict: 'wrong' } })
  assert.equal(fb.status, 200)
  assert.equal(fb.body.state.entries.find((x) => x.id === entry.id).status, 'disputed')
  const deleted = api(stack, 'POST', '/action', { body: { workspace: key, action: 'delete_entry', id: entry.id } })
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.state.entries.some((x) => x.id === entry.id), false)

  const rebuilt = api(stack, 'POST', '/action', { body: { workspace: key, action: 'rebuild_topics' } })
  assert.equal(rebuilt.status, 200)
  assert.ok(rebuilt.body.state.topics.length >= 1)

  const exported = api(stack, 'GET', '/export', { query: { workspace: key } })
  assert.equal(exported.status, 200)
  assert.match(exported.body.filename, /^nobody-memory-wsp-[0-9a-f]{12}-\d{8}\.json$/)
  assert.equal(exported.body.data.key, key)
  assert.equal(exported.body.data.schema, 2)
  // Action responses were persisted to disk.
  const saved = JSON.parse(fs.readFileSync(store.file, 'utf8'))
  assert.equal(saved.entries.some((x) => x.id === entry.id), false)
  assert.equal(saved.candidates.some((x) => x.id === cid && x.status === 'approved'), true)
})

test('workspace summaries include open unsaved stores and tolerate no data directory', () => {
  const stack = makeStore()
  const list = listWorkspaceSummaries({ dataDir: stack.dataDir, openStores: [stack.store] })
  assert.equal(list.length, 1)
  assert.equal(list[0].key, stack.store.data.key)
  assert.equal(listWorkspaceSummaries({ dataDir: path.join(stack.root, 'missing'), openStores: [] }).length, 0)
})

test('bundle manifest exposes the client panel and keeps the expected module paths', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.name, 'dsh-nobody-memory')
  assert.equal(pkg.private, undefined)
  assert.equal(pkg.publishConfig.access, 'public')
  assert.equal(pkg.scripts.prepublishOnly, 'node --test test/*.test.js')
  assert.ok(!pkg.name.startsWith('@local/'))
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.repository.type, 'git')
  assert.equal(pkg.repository.url, 'git+https://github.com/NobodyIdol/nobody-memory.git')
  assert.equal(pkg.bugs.url, 'https://github.com/NobodyIdol/nobody-memory/issues')
  assert.equal(pkg.homepage, 'https://github.com/NobodyIdol/nobody-memory#readme')
  assert.equal(pkg.author.name, 'NobodyIdol')
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.version, '0.9.0')
  assert.equal(pkg.engines.dsh, '^0.3.0-rc.3 || ^0.4.0-rc.1')
  assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.includes('dsh-plugin'))
  assert.match(pkg.description, /^Zero-dependency, local-first automatic workspace memory/)
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  const patch = fs.readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patch, new RegExp(`name:\\s*'?${pkg.name}'?`))
  const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(client.includes(`id: '${pkg.name}'`))
  assert.ok(pkg.files.includes('client.js'))
  assert.ok(pkg.files.includes('src'))
  assert.ok(pkg.files.includes('README.zh.md'))
  assert.ok(fs.existsSync(new URL('../client.js', import.meta.url)))
  assert.ok(fs.existsSync(new URL('../src/web_api.js', import.meta.url)))
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const readmeZh = fs.readFileSync(new URL('../README.zh.md', import.meta.url), 'utf8')
  assert.match(readme, /Zero-service, evidence-based automatic memory for DeepSeek Harness/)
  assert.match(readme, /README\.zh\.md/)
  assert.match(readmeZh, /\[English\]\(README\.md\) \| 简体中文/)
})
