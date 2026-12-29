import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import { WorkspaceMemoryStore } from '../src/store.js'
import { resolvePathInfo } from '../src/workspace.js'
import { ReviewLedger } from '../src/review.js'

function setup(dirA, dirB) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-wm-plugin-'))
  const a = path.join(root, 'alpha')
  const b = path.join(root, 'beta')
  fs.mkdirSync(a, { recursive: true })
  fs.mkdirSync(b, { recursive: true })
  return { root, a, b, dataDir: path.join(root, 'data') }
}

function session(id, cwd, origin) {
  return { id, header: { id, cwd, origin } }
}

function fakeCtx(services = {}) {
  const handlers = new Map()
  const effects = []
  const logs = []
  const sections = new Map()
  let tool
  return {
    logger: { info: (m) => logs.push(m), warn: (m) => logs.push('WARN ' + m) },
    get: (key) => services[key],
    effect: (fn) => { const d = fn(); if (typeof d === 'function') effects.push(d); return d },
    on: (name, fn) => {
      if (!handlers.has(name)) handlers.set(name, [])
      handlers.get(name).push(fn)
      return () => {}
    },
    tools: { register: (def) => { tool = def; return () => {} } },
    systemPrompt: { section: (def) => { sections.set(def.name, def); return () => {} } },
    emit: (name, ...args) => { for (const fn of handlers.get(name) || []) fn(...args) },
    dispose: () => { for (const d of effects.reverse()) d() },
    get tool() { return tool },
    get section() { return sections.get('local:nobody-memory') || [...sections.values()][0] },
    get sections() { return sections },
    logs,
  }
}

function userEvent(seq, text, source = { kind: 'user' }) {
  return { type: 'user/message', seq, time: 1000 + seq, data: { source, content: [{ type: 'text', text }] } }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('registers one tool and two prompt sections; rejects bad config', () => {
  const env = setup()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false })
  try {
    assert.equal(ctx.tool.name, 'workspace_memory')
    assert.equal(ctx.section.name, 'local:nobody-memory')
    assert.equal(ctx.sections.size, 2)
    assert.ok(ctx.sections.has('local:nobody-memory-episodic'))
    assert.equal(typeof ctx.section.text, 'function')
    assert.ok(ctx.logs.some((l) => l.includes('已启用')))
    assert.throws(() => apply(fakeCtx(), { learn: 'yes' }), /learn/)
    assert.throws(() => apply(fakeCtx(), { injectChars: 0 }), /injectChars/)
    assert.throws(() => apply(fakeCtx(), { dataDir: 5 }), /dataDir/)
    assert.throws(() => apply(fakeCtx(), { extraStopwords: '公式' }), /extraStopwords/)
    assert.throws(() => apply(fakeCtx(), { extraStopwords: ['x'.repeat(41)] }), /extraStopwords/)
    assert.throws(() => apply(fakeCtx(), { topicJoinThreshold: 0 }), /topicJoinThreshold/)
    assert.throws(() => apply(fakeCtx(), { topicJoinThreshold: 0.5, topicMergeThreshold: 0.4 }), /topicMergeThreshold/)
    assert.throws(() => apply(fakeCtx(), { topicMinTerms: 1 }), /topicMinTerms/)
    assert.throws(() => apply(fakeCtx(), { maxGeneralTerms: 0 }), /maxGeneralTerms/)
    assert.throws(() => apply(fakeCtx(), { autoPropose: 'yes' }), /autoPropose/)
    assert.throws(() => apply(fakeCtx(), { maxInjectedCandidates: -1 }), /maxInjectedCandidates/)
    assert.throws(() => apply(fakeCtx(), { episodic: 'yes' }), /episodic/)
    assert.throws(() => apply(fakeCtx(), { maxRecalledEpisodes: -1 }), /maxRecalledEpisodes/)
    assert.throws(() => apply(fakeCtx(), { episodeInjectChars: -1 }), /episodeInjectChars/)
    assert.throws(() => apply(fakeCtx(), { decayHalfLifeDays: -1 }), /decayHalfLifeDays/)
    assert.throws(() => apply(fakeCtx(), { autoConfirm: 'yes' }), /autoConfirm/)
    assert.throws(() => apply(fakeCtx(), { autoConsolidate: 'yes' }), /autoConsolidate/)
    assert.throws(() => apply(fakeCtx(), { consolidateAi: 'yes' }), /consolidateAi/)
    assert.throws(() => apply(fakeCtx(), { consolidateBatchSize: 0 }), /consolidateBatchSize/)
    assert.throws(() => apply(fakeCtx(), { consolidateDelayMs: -1 }), /consolidateDelayMs/)
    assert.throws(() => apply(fakeCtx(), { consolidateProvider: 5 }), /consolidateProvider/)
    assert.throws(() => apply(fakeCtx(), { reviewAi: 'yes' }), /reviewAi/)
    assert.throws(() => apply(fakeCtx(), { reviewInterval: 'daily' }), /reviewInterval/)
    assert.throws(() => apply(fakeCtx(), { reviewTimeoutMs: -1 }), /reviewTimeoutMs/)
    assert.throws(() => apply(fakeCtx(), { reviewProvider: 5 }), /reviewProvider/)
  } finally {
    ctx.dispose()
    ctx.dispose() // idempotent cleanup
  }
})

test('learns only from real user messages, isolated per workspace, with a per-session prompt snapshot', async () => {
  const env = setup()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false, injectChars: 1000 })
  try {
    const a1 = session('a1', env.a)
    const a2 = session('a2', env.a)
    const a3 = session('a3', env.a)
    const a4 = session('a4', env.a)
    const b1 = session('b1', env.b)
    const b2 = session('b2', env.b)
    const s0 = ctx.section.text({ session: a1 })
    assert.match(s0, /暂无跨会话沉淀/)
    assert.equal(s0.includes('高频词汇'), false)

    ctx.emit('session/event', a1, userEvent(0, '灵枢工作区记忆要学习高频词汇和会话摘要'))
    ctx.emit('session/event', a2, userEvent(0, '灵枢工作区记忆要学习高频词汇和会话摘要'))
    // The first message assigns a topic (a revision change refreshes the prompt
    // once); after that, further vocabulary growth keeps the snapshot stable.
    const sA1 = ctx.section.text({ session: a1 })
    assert.match(sA1, /当前主题/)
    assert.match(sA1, /本主题高频术语/)
    ctx.emit('session/event', a1, userEvent(1, '再补充一个蓝图校验的细节'))
    assert.equal(ctx.section.text({ session: a1 }), sA1)
    const sA3 = ctx.section.text({ session: a3 })
    assert.match(sA3, /高频词汇/)
    assert.match(sA3, /已学习 2 个会话/)

    // Injected/system content and relayed messages must not be learned.
    ctx.emit('session/event', a3, userEvent(1, '系统注入专用术语', { kind: 'system' }))
    ctx.emit('session/event', a3, userEvent(2, '转发专用术语', { kind: 'user', form: 'relay' }))
    ctx.emit('session/event', a3, { type: 'assistant/message', seq: 3, time: 1, data: { message: { content: [{ type: 'text', text: '助手专用术语' }] } } })
    const sA4 = ctx.section.text({ session: a4 })
    for (const noise of ['系统注入专用术语', '转发专用术语', '助手专用术语']) assert.equal(sA4.includes(noise), false)
    assert.match(sA4, /已学习 2 个会话/)

    // Subagent sessions neither learn nor receive the block.
    const sub = session('sub', env.a, 'subagent')
    ctx.emit('session/event', sub, userEvent(0, '副代理专用术语'))
    assert.equal(ctx.section.text({ session: sub }), '')
    const sB1 = ctx.section.text({ session: b1 })
    assert.equal(sB1.includes('高频词汇'), false)
    assert.match(sB1, /暂无跨会话沉淀/)
    ctx.emit('session/event', b1, userEvent(0, '另一个工作区专属词表'))
    assert.equal(ctx.section.text({ session: b2 }).includes('高频词汇'), false)
    assert.equal(ctx.section.text({ session: a4 }).includes('另一个工作区专属词表'), false)

    // Remember in A: visible to new A sessions, never to B.
    const remembered = await ctx.tool.execute({ action: 'remember', kind: 'preference', text: '以后都用 pnpm 跑测试', pinned: true }, { agent: { session: a1 } })
    const id = remembered.match(/\[(m-[^\]]+)\]/)?.[1]
    assert.ok(id)
    const sA5 = ctx.section.text({ session: session('a5', env.a) })
    assert.match(sA5, /以后都用 pnpm 跑测试/)
    assert.match(sA5, /置顶/)
    const sB3 = ctx.section.text({ session: session('b3', env.b) })
    assert.equal(sB3.includes('pnpm'), false)

    const recall = await ctx.tool.execute({ action: 'recall', query: 'pnpm' }, { agent: { session: a1 } })
    assert.match(recall, new RegExp(id))
    const glossary = await ctx.tool.execute({ action: 'glossary' }, { agent: { session: a1 } })
    assert.match(glossary, /高频词汇/)
    const widened = await ctx.tool.execute({ action: 'glossary', query: '工作区', minSessions: 1 }, { agent: { session: a1 } })
    assert.match(widened, /工作区/)

    const outdated = await ctx.tool.execute({ action: 'feedback', id, verdict: 'outdated' }, { agent: { session: a1 } })
    assert.match(outdated, /过时/)
    const sA6 = ctx.section.text({ session: session('a6', env.a) })
    assert.equal(sA6.includes('以后都用 pnpm 跑测试'), false, 'outdated entries are not injected')
    await ctx.tool.execute({ action: 'feedback', id, verdict: 'restore' }, { agent: { session: a1 } })
    assert.match(ctx.section.text({ session: session('a7', env.a) }), /pnpm/)
    await ctx.tool.execute({ action: 'forget', id }, { agent: { session: a1 } })
    const sA8 = ctx.section.text({ session: session('a8', env.a) })
    assert.equal(sA8.includes('以后都用 pnpm 跑测试'), false)
    const forgetAgain = await ctx.tool.execute({ action: 'forget', id }, { agent: { session: a1 } })
    assert.match(forgetAgain, /未找到/)

    const status = await ctx.tool.execute({ action: 'status' }, { agent: { session: a1 } })
    assert.match(status, /工作区键：wsp-/)
    assert.match(status, /只读写当前工作区/)
    const bStatus = await ctx.tool.execute({ action: 'status' }, { agent: { session: b1 } })
    assert.equal(bStatus.includes('高频词汇'), false)
    assert.match(bStatus, /暂无/)

    await assert.rejects(ctx.tool.execute({ action: 'remember', text: '无会话' }, {}), /只能在带工作区会话的 Agent/)
    await assert.rejects(ctx.tool.execute({ action: 'recall' }, { agent: { session: session('nocwd', undefined) } }), /工作区目录/)
    await assert.rejects(ctx.tool.execute({ action: 'remember', text: 'x', kind: 'bad' }, { agent: { session: a1 } }), /kind/)
    await assert.rejects(ctx.tool.execute({ action: 'feedback', id: 'm-missing', verdict: 'bad' }, { agent: { session: a1 } }), /verdict/)
    assert.equal(ctx.logs.some((l) => l.startsWith('WARN')), false, ctx.logs.join('\n'))
  } finally {
    ctx.dispose()
  }
})

test('backfills existing workspace history once, skipping subagents, forks, other workspaces and relays', async () => {
  const env = setup()
  const headers = {
    h1: { id: 'h1', cwd: env.a, createdAt: 1, version: 4, isSeeded: false },
    h2: { id: 'h2', cwd: env.a, createdAt: 2, version: 4, isSeeded: false },
    h3: { id: 'h3', cwd: env.a, createdAt: 3, version: 4, isSeeded: false, origin: 'subagent' },
    h4: { id: 'h4', cwd: env.a, createdAt: 4, version: 4, isSeeded: true, parentSession: 'h1' },
    h5: { id: 'h5', cwd: env.b, createdAt: 5, version: 4, isSeeded: false },
    h6: { id: 'h6', cwd: env.a, createdAt: 6, version: 4, isSeeded: false },
  }
  const events = {
    h1: [userEvent(0, '灵枢工作区记忆要学习高频词汇')],
    h2: [userEvent(0, '灵枢工作区记忆要学习高频词汇')],
    h3: [userEvent(0, '副代理专用术语')],
    h4: [userEvent(0, '分叉专用术语')],
    h5: [userEvent(0, '其他工作区专用术语')],
    h6: [userEvent(0, '转发专用术语', { kind: 'user', form: 'relay' }), userEvent(1, '回填有效词汇')],
  }
  const calls = { list: 0, read: [] }
  const query = {
    async listSessions() { calls.list += 1; return Object.values(headers).map((header) => ({ header, live: false, persisted: true })) },
    async readSession(id) { calls.read.push(id); return { session: headers[id], inheritedEventCount: 0, events: events[id] || [] } },
  }
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd }, sessionQuery: query })
  apply(ctx, { dataDir: env.dataDir, bootstrap: true, injectChars: 1000 })
  try {
    const agent = { agent: { session: session('probe0', env.a) } }
    let status = ''
    for (let i = 0; i < 100; i++) {
      status = await ctx.tool.execute({ action: 'status' }, agent)
      if (status.includes('历史回填：done')) break
      await sleep(10)
    }
    assert.match(status, /历史回填：done/)
    assert.match(status, /扫描 3 个会话 \/ 学习 3 条消息/)
    assert.deepEqual(calls.read.sort(), ['h1', 'h2', 'h6'])
    assert.match(status, /高频词汇\(2会话\//)
    for (const skipped of ['副代理专用术语', '分叉专用术语', '其他工作区专用术语', '转发专用术语']) {
      assert.equal(status.includes(skipped), false, `${skipped} must be skipped`)
    }
    const fresh = ctx.section.text({ session: session('probe1', env.a) })
    assert.match(fresh, /高频词汇/)
    assert.match(fresh, /已学习 3 个会话 \/ 3 条用户消息/)
    // A second call for another new session must not list/scan history again.
    await ctx.section.text({ session: session('probe2', env.a) })
    await sleep(20)
    assert.equal(calls.list, 1)

    const workspacesDir = path.join(env.dataDir, 'workspaces')
    assert.equal(fs.existsSync(workspacesDir), true)
    const files = fs.readdirSync(workspacesDir).filter((name) => name.endsWith('.json'))
    assert.equal(files.length, 1)
    const saved = JSON.parse(fs.readFileSync(path.join(workspacesDir, files[0]), 'utf8'))
    assert.equal(saved.bootstrap.status, 'done')
    assert.equal(saved.stats.userMessages, 3)
    assert.equal(saved.sessions.h1.seqs['0'], 1)
    assert.equal(saved.sessions.h4, undefined)
  } finally {
    ctx.dispose()
  }
})

test('follows a session whose working directory changes', async () => {
  const env = setup()
  const directories = new Map()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => directories.get(s.id) ?? s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false, injectChars: 1000 })
  try {
    const s = session('mover', env.a)
    directories.set(s.id, env.a)
    ctx.emit('session/event', s, userEvent(0, '甲区专属记忆名词'))
    directories.set(s.id, env.b)
    ctx.emit('session/event', s, userEvent(1, '乙区专属记忆名词'))
    const statusA = await ctx.tool.execute({ action: 'status' }, { agent: { session: session('check-a', env.a) } })
    const statusB = await ctx.tool.execute({ action: 'status' }, { agent: { session: session('check-b', env.b) } })
    assert.match(statusA, /1 条用户消息/)
    assert.match(statusB, /1 条用户消息/)
    assert.notEqual(statusA.split('\n')[0], statusB.split('\n')[0])
  } finally {
    ctx.dispose()
  }
})

test('workspace_memory exposes topic-scoped glossary and remember actions', async () => {
  const env = setup()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false, injectChars: 1200 })
  try {
    const e1 = session('e1', env.a)
    const e2 = session('e2', env.a)
    const e3 = session('e3', env.a)
    const r1 = session('r1', env.a)
    const r2 = session('r2', env.a)
    const r3 = session('r3', env.a)
    const excelMessage = '报销发票的 Excel 模板公式和金额合计怎么自动计算'
    const routerMessage = '小米路由器手机断流，检查 WiFi 信道和固件版本'
    for (const s of [e1, e2, e3]) ctx.emit('session/event', s, userEvent(0, excelMessage))
    for (const s of [r1, r2, r3]) ctx.emit('session/event', s, userEvent(0, routerMessage))

    const status = await ctx.tool.execute({ action: 'status' }, { agent: { session: e1 } })
    assert.match(status, /主题聚类：2 个主题/)
    assert.match(status, /\[\t-?\d+\]|\[t-\d+\]「/)
    const autoExcel = await ctx.tool.execute({ action: 'glossary' }, { agent: { session: e1 } })
    assert.match(autoExcel, /本主题「/)
    assert.match(autoExcel, /公式|报销/)
    assert.equal(autoExcel.includes('路由器'), false)
    const topicId = autoExcel.match(/（(t-\d+)）/)?.[1]
    assert.ok(topicId)
    const workspaceGlossary = await ctx.tool.execute({ action: 'glossary', topic: 'workspace' }, { agent: { session: e1 } })
    assert.match(workspaceGlossary, /工作区高频术语（全局）/)
    assert.match(workspaceGlossary, /公式|报销/)
    assert.match(workspaceGlossary, /路由器|断流/)
    const explicitTopic = await ctx.tool.execute({ action: 'glossary', topic: topicId }, { agent: { session: r1 } })
    assert.match(explicitTopic, /主题「/)
    assert.match(explicitTopic, /公式|报销/)
    assert.equal(explicitTopic.includes('路由器'), false)
    await assert.rejects(ctx.tool.execute({ action: 'glossary', topic: 't-999' }, { agent: { session: e1 } }), /topic 不存在/)

    const scoped = await ctx.tool.execute({ action: 'remember', kind: 'decision', text: '报销模板统一核对公式', topic: 'auto' }, { agent: { session: e1 } })
    assert.match(scoped, /主题 t-\d+「/)
    const global = await ctx.tool.execute({ action: 'remember', kind: 'preference', text: '所有主题都先写测试' }, { agent: { session: e1 } })
    assert.match(global, /工作区通用/)
    const injE = ctx.section.text({ session: e2 })
    assert.match(injE, /报销模板统一核对公式/)
    assert.match(injE, /所有主题都先写测试/)
    const injR = ctx.section.text({ session: r2 })
    assert.equal(injR.includes('报销模板统一核对公式'), false)
    assert.match(injR, /所有主题都先写测试/)
    const recallE = await ctx.tool.execute({ action: 'recall' }, { agent: { session: e1 } })
    assert.match(recallE, /报销模板统一核对公式/)
    const recallR = await ctx.tool.execute({ action: 'recall' }, { agent: { session: r1 } })
    assert.equal(recallR.includes('报销模板统一核对公式'), false)
    assert.match(recallR, /所有主题都先写测试/)
    await assert.rejects(ctx.tool.execute({ action: 'remember', text: '坏主题', topic: 't-999' }, { agent: { session: e1 } }), /topic 不存在/)
    assert.equal(ctx.logs.some((l) => l.startsWith('WARN')), false, ctx.logs.join('\n'))
  } finally {
    ctx.dispose()
  }
})

test('a migrated v1 workspace re-learns history with the new tokenizer and keeps explicit entries', async () => {
  const env = setup()
  const info = resolvePathInfo(env.a)
  const seed = new WorkspaceMemoryStore({ dataDir: env.dataDir, info })
  const excelMessages = ['报销发票的 Excel 模板公式和金额合计怎么自动计算', '报销表格的单元格公式要重新检查金额合计']
  const routerMessages = ['小米路由器手机断流，检查 WiFi 信道和固件版本', '路由器固件升级后手机还是断流，检查信道日志']
  for (let i = 0; i < 2; i++) {
    seed.recordMessage({ sessionId: 'old-e', seq: i, text: excelMessages[i] })
    seed.recordMessage({ sessionId: 'old-r', seq: i, text: routerMessages[i] })
  }
  // Simulate an old noisy term that the new tokenizer would not produce.
  seed.data.terms['惠对比官网挺'] = { form: '惠对比官网挺', count: 9, sessionCount: 2, sessions: { 'old-e': 5, 'old-r': 4 }, firstSeen: 1, lastSeen: 2 }
  const kept = seed.remember({ kind: 'fact', text: '迁移回填仍保留的条目' }).entry
  const v1 = JSON.parse(JSON.stringify(seed.data))
  v1.schema = 1
  v1.vocabVersion = 1
  v1.bootstrap = { status: 'done', startedAt: 1, finishedAt: 2, scannedSessions: 2, learnedMessages: 4, partial: false, error: null }
  delete v1.topics; delete v1.topicSeq; delete v1.topicsReady; delete v1.topicsBuiltAt
  for (const s of Object.values(v1.sessions)) delete s.topicId
  for (const e of v1.entries) delete e.topicId
  fs.mkdirSync(path.dirname(seed.file), { recursive: true })
  fs.writeFileSync(seed.file, JSON.stringify(v1), 'utf8')

  const headers = {
    'old-e': { id: 'old-e', cwd: env.a, createdAt: 1, version: 4, isSeeded: false },
    'old-r': { id: 'old-r', cwd: env.a, createdAt: 2, version: 4, isSeeded: false },
  }
  const events = {
    'old-e': excelMessages.map((text, seq) => userEvent(seq, text)),
    'old-r': routerMessages.map((text, seq) => userEvent(seq, text)),
  }
  const query = {
    async listSessions() { return Object.values(headers).map((header) => ({ header, live: false, persisted: true })) },
    async readSession(id) { return { session: headers[id], inheritedEventCount: 0, events: events[id] || [] } },
  }
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd }, sessionQuery: query })
  apply(ctx, { dataDir: env.dataDir, bootstrap: true, injectChars: 1200 })
  try {
    const agent = { agent: { session: session('probe', env.a) } }
    let status = ''
    for (let i = 0; i < 150; i++) {
      status = await ctx.tool.execute({ action: 'status' }, agent)
      if (status.includes('历史回填：done')) break
      await sleep(10)
    }
    assert.match(status, /历史回填：done/)
    assert.match(status, /扫描 2 个会话 \/ 学习 4 条消息/)
    assert.match(status, /主题聚类：2 个主题/)
    assert.equal(status.includes('惠对比官网挺'), false, 'old n-gram term must be dropped by re-learning')
    assert.match(status, /迁移回填仍保留的条目/)
    assert.match(status, /公式|报销/)
    assert.match(status, /路由器|断流/)
    const rerun = await ctx.tool.execute({ action: 'status' }, agent)
    assert.match(rerun, /迁移回填仍保留的条目/)
    const saved = JSON.parse(fs.readFileSync(seed.file, 'utf8'))
    assert.equal(saved.schema, 2)
    assert.equal(saved.entries.find((e) => e.id === kept.id)?.text, '迁移回填仍保留的条目')
    assert.equal(Object.keys(saved.terms).includes('惠对比官网挺'), false)
    assert.equal(ctx.logs.some((l) => l.startsWith('WARN')), false, ctx.logs.join('\n'))
  } finally {
    ctx.dispose()
  }
})

test('strict mode (autoConfirm:false) keeps candidate proposal, prompt, explicit approval and rejection', async () => {
  const env = setup()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false, injectChars: 1600, autoConfirm: false })
  try {
    const s1 = session('s1', env.a)
    const s2 = session('s2', env.a)
    const s3 = session('s3', env.a)
    const s4 = session('s4', env.a)
    const sub = session('sub', env.a, 'subagent')

    // A cue in a real user message creates a pending, workspace-wide candidate.
    ctx.emit('session/event', s1, userEvent(0, '记住：以后在这个工作区统一用 pnpm 跑测试。'))
    const view1 = ctx.section.text({ session: s1 })
    assert.match(view1, /待确认候选（尚未生效/)
    assert.match(view1, /系统自动提出/)
    assert.ok(view1.includes('以后在这个工作区统一用 pnpm 跑测试'))
    assert.match(view1, /<\/nobody-memory>/)
    const status1 = await ctx.tool.execute({ action: 'status' }, { agent: { session: s1 } })
    assert.match(status1, /待确认候选：1 条待确认/)
    assert.match(status1, /已记忆条目：暂无/)
    const candidates1 = await ctx.tool.execute({ action: 'candidates' }, { agent: { session: s1 } })
    const cid = candidates1.match(/\[(c-[^\]]+)\]/)?.[1]
    assert.ok(cid, candidates1)
    assert.match(candidates1, /待确认候选尚未生效|用户明确同意后才可 approve/)

    // Subagent messages never generate heuristic candidates.
    ctx.emit('session/event', sub, userEvent(0, '记住：副代理不应该产生候选。'))
    assert.match(await ctx.tool.execute({ action: 'candidates' }, { agent: { session: s1 } }), /待确认共 1 条/)

    // Explicit user confirmation is represented by approve; only then is it memory.
    const approved = await ctx.tool.execute({ action: 'approve', id: cid }, { agent: { session: s1 } })
    assert.match(approved, /已确认候选 \[c-/)
    assert.match(approved, /正式条目 \[m-/)
    assert.ok(ctx.section.text({ session: s2 }).includes('以后在这个工作区统一用 pnpm 跑测试'))
    assert.equal(ctx.section.text({ session: s2 }).includes('待确认候选'), false)
    const status2 = await ctx.tool.execute({ action: 'status' }, { agent: { session: s1 } })
    assert.match(status2, /待确认候选：暂无/)
    assert.match(status2, /已记忆条目：/)
    assert.match(await ctx.tool.execute({ action: 'recall' }, { agent: { session: s1 } }), /以后在这个工作区统一用 pnpm 跑测试/)

    // Another cue becomes a candidate that the user rejects; no memory is written.
    ctx.emit('session/event', s2, userEvent(0, '以后都先看 AGENTS.md 再改代码。'))
    const candidates2 = await ctx.tool.execute({ action: 'candidates' }, { agent: { session: s2 } })
    const rejectId = candidates2.match(/\[(c-[^\]]+)\]/)?.[1]
    assert.ok(rejectId)
    const rejected = await ctx.tool.execute({ action: 'reject', id: rejectId, reason: '这次不需要长期保留' }, { agent: { session: s1 } })
    assert.match(rejected, /已拒绝候选 \[c-/)
    assert.match(rejected, /不会写入长期记忆/)
    assert.match(await ctx.tool.execute({ action: 'candidates' }, { agent: { session: s1 } }), /暂无待确认候选/)
    const recallAfterReject = await ctx.tool.execute({ action: 'recall' }, { agent: { session: s1 } })
    assert.equal(recallAfterReject.includes('AGENTS.md'), false)
    // The same rejected sentence is not re-proposed automatically.
    ctx.emit('session/event', s3, userEvent(0, '以后都先看 AGENTS.md 再改代码。'))
    assert.match(await ctx.tool.execute({ action: 'candidates' }, { agent: { session: s1 } }), /暂无待确认候选/)

    // Agent-proposed candidate, then approval with text edit and pinned override.
    const proposed = await ctx.tool.execute({ action: 'propose', text: '我偏好用 TypeScript 严格模式', kind: 'preference' }, { agent: { session: s1 } })
    assert.match(proposed, /已提出候选 \[c-/)
    assert.match(proposed, /尚未生效/)
    const agentCid = proposed.match(/\[(c-[^\]]+)\]/)?.[1]
    assert.ok(agentCid)
    const list = await ctx.tool.execute({ action: 'candidates' }, { agent: { session: s1 } })
    assert.match(list, /Agent 提出/)
    const refined = await ctx.tool.execute({ action: 'approve', id: agentCid, text: '我偏好启用 TypeScript 严格模式', pinned: true }, { agent: { session: s1 } })
    assert.match(refined, /已确认候选/)
    assert.match(refined, /置顶/)
    const view4 = ctx.section.text({ session: s4 })
    assert.match(view4, /我偏好启用 TypeScript 严格模式/)
    assert.match(await ctx.tool.execute({ action: 'propose', text: '我偏好启用 TypeScript 严格模式', kind: 'preference' }, { agent: { session: s1 } }), /候选已存在.*已确认/)
    assert.match(await ctx.tool.execute({ action: 'candidates', status: 'all' }, { agent: { session: s1 } }), /已确认/)
    assert.equal(ctx.logs.some((l) => l.startsWith('WARN')), false, ctx.logs.join('\n'))
  } finally {
    ctx.dispose()
  }
})

test('autoPropose:false disables heuristic candidates but explicit propose still works', async () => {
  const env = setup()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false, autoPropose: false })
  try {
    const s = session('s', env.a)
    ctx.emit('session/event', s, userEvent(0, '记住：以后都在这里用 pnpm 跑测试。'))
    const status = await ctx.tool.execute({ action: 'status' }, { agent: { session: s } })
    assert.match(status, /待确认候选：暂无/)
    const proposed = await ctx.tool.execute({ action: 'propose', text: '这里是手动提出的候选' }, { agent: { session: s } })
    assert.match(proposed, /已提出候选 \[c-/)
  } finally {
    ctx.dispose()
  }
})

test('episodic auto-write and auto-recall work across sessions of one workspace', async () => {
  const env = setup()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false, episodic: true, maxRecalledEpisodes: 2, episodeInjectChars: 800, injectChars: 1200 })
  try {
    const a = session('a', env.a)
    const b = session('b', env.a)
    ctx.emit('session/event', a, userEvent(0, '报销发票模板的单元格公式和金额合计采用这个格式，以后记住这个业务规则。'))
    ctx.emit('session/event', b, userEvent(0, '报销发票模板的单元格公式应该怎么汇总金额？'))

    const episodeSection = ctx.sections.get('local:nobody-memory-episodic')
    assert.ok(episodeSection)
    const recall = episodeSection.text({ session: b })
    assert.match(recall, /^## Nobody-Memory · 相关历史片段/)
    assert.ok(recall.includes('报销发票模板的单元格公式'))
    assert.equal(recall.includes('应该怎么汇总金额'), false, 'current session episode is excluded from recall')
    assert.match(recall, /<nobody-memory-episodes /)
    assert.match(recall, /<\/nobody-memory-episodes>$/)
    assert.ok(recall.length <= 800)

    // The main memory block remains registered and still carries its own content.
    assert.match(ctx.section.text({ session: b }), /^## Nobody-Memory/)

    const history = await ctx.tool.execute({ action: 'history', query: '报销发票模板' }, { agent: { session: b } })
    assert.match(history, /Nobody-Memory · history/)
    assert.ok(history.includes('报销发票模板'))
    assert.match(history, /仅当前工作区；片段已脱敏，仅作线索/)
    const recentHistory = await ctx.tool.execute({ action: 'history' }, { agent: { session: b } })
    assert.match(recentHistory, /（2 条）/)
    const status = await ctx.tool.execute({ action: 'status' }, { agent: { session: b } })
    assert.match(status, /对话片段：2 条/)

    // Subagents, system messages and relayed messages are not episodic memory.
    const sub = session('sub', env.a, 'subagent')
    ctx.emit('session/event', sub, userEvent(0, '副代理专属片段不应保存'))
    ctx.emit('session/event', a, userEvent(1, '系统注入的专属片段不应保存', { kind: 'system' }))
    ctx.emit('session/event', a, userEvent(2, '转发专属片段不应保存', { kind: 'user', form: 'relay' }))
    const rejects = await ctx.tool.execute({ action: 'history', query: '专属片段' }, { agent: { session: b } })
    assert.equal(rejects.includes('副代理专属片段'), false)
    assert.equal(rejects.includes('系统注入的专属片段'), false)
    assert.equal(rejects.includes('转发专属片段'), false)

    // Another workspace sees none of A's episodes.
    const other = session('other', env.b)
    ctx.emit('session/event', other, userEvent(0, '报销发票模板的单元格公式应该怎么汇总金额？'))
    const otherSection = ctx.sections.get('local:nobody-memory-episodic')
    assert.equal(otherSection.text({ session: other }).includes('报销发票模板的单元格公式和金额合计采用这个格式'), false)
    const otherHistory = await ctx.tool.execute({ action: 'history', query: '报销发票模板' }, { agent: { session: other } })
    assert.equal(otherHistory.includes('采用这个格式'), false)
    assert.equal(ctx.logs.some((l) => l.startsWith('WARN')), false, ctx.logs.join('\n'))
  } finally {
    ctx.dispose()
  }
})

test('episodic:false stops auto-saving and recall while keeping other memory features', async () => {
  const env = setup()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false, episodic: false })
  try {
    const s = session('s', env.a)
    ctx.emit('session/event', s, userEvent(0, '这是一条不应被当作对话片段保存的消息，顺便记住用 pnpm。'))
    const status = await ctx.tool.execute({ action: 'status' }, { agent: { session: s } })
    assert.match(status, /对话片段：0 条/)
    const history = await ctx.tool.execute({ action: 'history' }, { agent: { session: s } })
    assert.match(history, /（0 条）/)
    assert.equal(ctx.sections.get('local:nobody-memory-episodic').text({ session: s }), '')
  } finally {
    ctx.dispose()
  }
})

test('conflicts action and ttlDays work through the workspace_memory tool', async () => {
  const env = setup()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false, decayHalfLifeDays: 30 })
  try {
    const s = session('s', env.a)
    const exec = { agent: { session: s } }
    await ctx.tool.execute({ action: 'remember', kind: 'preference', text: '以后统一使用 pnpm 作为包管理器' }, exec)
    const second = await ctx.tool.execute({ action: 'remember', kind: 'preference', text: '以后不要使用 pnpm 作为包管理器' }, exec)
    assert.match(second, /可能冲突/)
    assert.match(second, /以后统一使用 pnpm/)
    const conflicts = await ctx.tool.execute({ action: 'conflicts' }, exec)
    assert.match(conflicts, /疑似冲突/)
    assert.ok(conflicts.includes('以后统一使用 pnpm 作为包管理器'))
    assert.ok(conflicts.includes('以后不要使用 pnpm 作为包管理器'))
    assert.match(conflicts, /这只是启发式提示/)

    const ttl = await ctx.tool.execute({ action: 'remember', kind: 'decision', text: '仅今晚有效的临时发布规则', ttlDays: 1 }, exec)
    assert.match(ttl, /已记住/)
    const status = await ctx.tool.execute({ action: 'status' }, exec)
    assert.match(status, /已记忆条目/)
    await assert.rejects(ctx.tool.execute({ action: 'remember', text: '坏的 TTL', ttlDays: 0 }, exec), /ttlDays/)
    const statusWithConflicts = await ctx.tool.execute({ action: 'status' }, exec)
    assert.match(statusWithConflicts, /疑似冲突：1 组/)
  } finally {
    ctx.dispose()
  }
})

test('default automatic memory creates tentative entries without confirmation and correct supersedes', async () => {
  const env = setup()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false, injectChars: 1600, autoConsolidate: false })
  try {
    const s1 = session('s1', env.a)
    const s2 = session('s2', env.a)
    const exec = { agent: { session: s1 } }
    ctx.emit('session/event', s1, userEvent(0, '记住：以后在这个工作区统一用 pnpm 跑测试。'))
    const status1 = await ctx.tool.execute({ action: 'status' }, exec)
    assert.match(status1, /记忆等级：暂定 1 \/ 稳定 0 \/ 核心 0/)
    assert.match(status1, /自动记入 1/)
    assert.match(status1, /暂定记忆/)
    assert.match(status1, /待确认候选：暂无/)
    assert.match(ctx.section.text({ session: s2 }), /暂定记忆/)
    assert.match(await ctx.tool.execute({ action: 'candidates' }, exec), /暂无待确认候选/)
    const recall = await ctx.tool.execute({ action: 'recall' }, exec)
    const id = recall.match(/\[(m-[^\]]+)\]/)?.[1]
    assert.ok(id, recall)

    const corrected = await ctx.tool.execute({ action: 'correct', id, text: '以后在这个工作区统一用 bun 跑测试。' }, exec)
    assert.match(corrected, /已纠正 \[m-/)
    assert.match(corrected, /旧文本不再自动学习/)
    assert.match(corrected, /bun 跑测试/)
    const status2 = await ctx.tool.execute({ action: 'status' }, exec)
    assert.match(status2, /记忆等级：暂定 0 \/ 稳定 1 \/ 核心 0/)
    assert.match(status2, /人工纠正 1/)
    assert.ok(status2.includes('bun 跑测试'))
    assert.equal(status2.includes('pnpm 跑测试'), false, 'superseded entry is not listed as active')
    const oldQuery = await ctx.tool.execute({ action: 'recall', query: 'pnpm 跑测试' }, exec)
    assert.match(oldQuery, /已被纠正 →/)

    // Repeating the old sentence in another session is tombstoned; the corrected sentence reinforces.
    ctx.emit('session/event', s2, userEvent(0, '记住：以后在这个工作区统一用 pnpm 跑测试。'))
    assert.equal(ctx.section.text({ session: s2 }).includes('pnpm 跑测试'), false)
    ctx.emit('session/event', s2, userEvent(1, '记住：以后在这个工作区统一用 bun 跑测试。'))
    const after = await ctx.tool.execute({ action: 'recall', query: 'bun 跑测试' }, exec)
    const activeLines = after.split('\n').filter((line) => line.startsWith('- [m-') && line.includes('bun 跑测试') && !line.includes('已被纠正'))
    assert.equal(activeLines.length, 1)
    assert.equal(/暂定记忆|核心记忆|已被纠正/.test(activeLines[0]), false)
  } finally {
    ctx.dispose()
  }
})

test('consolidate action and turn-end auto consolidation backfill episodes locally', async () => {
  const env = setup()
  const ctx = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx, { dataDir: env.dataDir, bootstrap: false, autoPropose: false, autoConsolidate: false, episodic: true, tentativePruneDays: 0 })
  try {
    const s = session('s', env.a)
    ctx.emit('session/event', s, userEvent(0, '记住：以后在这个工作区统一用 pnpm 跑测试。'))
    const before = await ctx.tool.execute({ action: 'status' }, { agent: { session: s } })
    assert.match(before, /记忆等级：暂定 0 \/ 稳定 0 \/ 核心 0/)
    assert.match(before, /待整理片段 1 条/)
    const result = await ctx.tool.execute({ action: 'consolidate' }, { agent: { session: s } })
    assert.match(result, /睡眠整理完成：处理片段 1 条/)
    assert.match(result, /本地观察 [1-9]\d*/)
    const after = await ctx.tool.execute({ action: 'status' }, { agent: { session: s } })
    assert.match(after, /记忆等级：暂定 1 \/ 稳定 0 \/ 核心 0/)
    assert.match(after, /自动巩固：上次运行/)
    assert.match(after, /待整理片段 0 条/)
    const again = await ctx.tool.execute({ action: 'consolidate' }, { agent: { session: s } })
    assert.match(again, /处理片段 0 条/)
  } finally {
    ctx.dispose()
  }

  const env2 = setup()
  const ctx2 = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd } })
  apply(ctx2, { dataDir: env2.dataDir, bootstrap: false, autoPropose: false, autoConsolidate: true, consolidateDelayMs: 50, episodic: true, tentativePruneDays: 0 })
  try {
    const s = session('s', env2.a)
    ctx2.emit('session/event', s, userEvent(0, '记住：以后先看 AGENTS.md 再改代码。'))
    const before = await ctx2.tool.execute({ action: 'status' }, { agent: { session: s } })
    assert.match(before, /记忆等级：暂定 0 \/ 稳定 0 \/ 核心 0/)
    ctx2.emit('session/event', s, { type: 'turn/end', seq: 1, time: 1000 })
    await sleep(250)
    const after = await ctx2.tool.execute({ action: 'status' }, { agent: { session: s } })
    assert.match(after, /记忆等级：暂定 1 \/ 稳定 0 \/ 核心 0/)
    assert.match(after, /自动巩固：上次运行/)
    assert.match(after, /AGENTS\.md/)
  } finally {
    ctx2.dispose()
  }
})

function fakeReviewLlm(outputRef) {
  let calls = 0
  return {
    get calls() { return calls },
    async prepareCall(config) {
      return {
        config,
        stream() {
          calls += 1
          return (async function* () {
            yield { type: 'text-delta', index: 0, text: '```json\n' + JSON.stringify(outputRef.current) + '\n```' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
    },
    stream() { throw new Error('should use prepared stream') },
  }
}

test('review tool actions create reports, apply/dismiss suggestions, and never inject model output', async () => {
  const env = setup()
  const output = { current: null }
  const llm = fakeReviewLlm(output)
  const ctx = fakeCtx({
    workingDirectory: { get: (s) => s.header.cwd },
    llm,
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  })
  apply(ctx, {
    dataDir: env.dataDir, bootstrap: false, autoConfirm: true, autoConsolidate: false,
    episodic: false, autoPropose: false, reviewAi: true, reviewInterval: 'weekly', reviewTimeoutMs: 1000,
  })
  try {
    const s = session('s', env.a)
    const exec = { agent: { session: s } }
    const first = await ctx.tool.execute({ action: 'remember', text: 'Always run pnpm test before release.', kind: 'decision' }, exec)
    const second = await ctx.tool.execute({ action: 'remember', text: 'Never run pnpm test before release.', kind: 'decision' }, exec)
    const firstId = first.match(/\[(m-[a-z0-9]+)\]/)[1]
    const secondId = second.match(/\[(m-[a-z0-9]+)\]/)[1]
    output.current = {
      summary: 'Two release-test rules conflict.',
      findings: [{ type: 'conflict', entryIds: [firstId, secondId], severity: 'high', reason: 'Opposite pnpm-test rules.' }],
      proposals: [
        { action: 'forget', entryIds: [firstId], reason: 'Conflicting release rule.', confidence: 0.9 },
        { action: 'mark_outdated', entryIds: [secondId], reason: 'Superseded release rule.', confidence: 0.8 },
      ],
    }

    const reviewed = await ctx.tool.execute({ action: 'review' }, exec)
    assert.equal(llm.calls, 1)
    assert.match(reviewed, /Two release-test rules conflict\./)
    assert.match(reviewed, /发现（1）/)
    assert.match(reviewed, /建议（2 待处理/)
    const injected = ctx.section.text({ session: s })
    assert.equal(injected.includes('Two release-test rules conflict.'), false)
    assert.equal(injected.includes('Opposite pnpm-test rules.'), false)
    assert.equal(injected.includes('rp-'), false)

    const listed = await ctx.tool.execute({ action: 'reviews', limit: 5 }, exec)
    assert.match(listed, /Two release-test rules conflict\./)
    const proposalIds = [...listed.matchAll(/\[(rp-[a-z0-9]+)\]\s+(forget|mark_outdated)/g)].map((match) => match[1])
    assert.equal(proposalIds.length, 2)
    const applied = await ctx.tool.execute({ action: 'review_apply', id: proposalIds[0] }, exec)
    assert.match(applied, /已采纳 AI 自检建议/)
    const dismissed = await ctx.tool.execute({ action: 'review_dismiss', id: proposalIds[1] }, exec)
    assert.match(dismissed, /已忽略 AI 自检建议/)

    const key = resolvePathInfo(env.a).key
    const saved = JSON.parse(fs.readFileSync(path.join(env.dataDir, 'workspaces', key + '.json'), 'utf8'))
    assert.equal(saved.entries.some((entry) => entry.id === firstId), false)
    const ledger = JSON.parse(fs.readFileSync(path.join(env.dataDir, 'reviews', key + '.json'), 'utf8'))
    assert.equal(ledger.reports.length, 1)
    assert.deepEqual(ledger.reports[0].proposals.map((proposal) => proposal.status), ['applied', 'dismissed'])
    assert.equal(ledger.reports[0].findings.length, 1)
    assert.equal(ledger.lastReportId, ledger.reports[0].id)
  } finally {
    ctx.dispose()
  }

  const envOff = setup()
  const ctxOff = fakeCtx({ workingDirectory: { get: (s) => s.header.cwd }, llm: fakeReviewLlm({ current: {} }) })
  apply(ctxOff, { dataDir: envOff.dataDir, bootstrap: false, reviewAi: false, autoConsolidate: false })
  try {
    const s = session('off', envOff.a)
    const exec = { agent: { session: s } }
    const out = await ctxOff.tool.execute({ action: 'review' }, exec)
    assert.match(out, /未开启/)
    assert.match(await ctxOff.tool.execute({ action: 'reviews' }, exec), /还没有 AI 自检报告/)
  } finally {
    ctxOff.dispose()
  }
})

test('a due self-review runs automatically after turn/end and is persisted per workspace', async () => {
  const env = setup()
  const info = resolvePathInfo(env.a)
  const store = new WorkspaceMemoryStore({ dataDir: env.dataDir, info })
  const entry = store.remember({ kind: 'fact', text: 'Scheduled review target' }).entry
  store.save()
  const ledger = new ReviewLedger({ dataDir: env.dataDir, key: info.key })
  ledger.data.interval = 'weekly'
  ledger.data.nextDueAt = 0
  ledger.save()

  const output = {
    current: {
      summary: 'Scheduled review ran.',
      findings: [{ type: 'stale', entryIds: [entry.id], severity: 'low', reason: 'Review can check this entry.' }],
      proposals: [],
    },
  }
  const llm = fakeReviewLlm(output)
  const ctx = fakeCtx({
    workingDirectory: { get: (s) => s.header.cwd },
    llm,
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  })
  apply(ctx, {
    dataDir: env.dataDir, bootstrap: false, autoConfirm: true, autoConsolidate: false, episodic: false,
    autoPropose: false, reviewAi: true, reviewInterval: 'weekly', reviewTimeoutMs: 1000, consolidateDelayMs: 50,
  })
  try {
    const s = session('s', env.a)
    ctx.emit('session/event', s, { type: 'turn/end', seq: 1, time: 1000 })
    await sleep(350)
    assert.equal(llm.calls, 1)
    const saved = JSON.parse(fs.readFileSync(path.join(env.dataDir, 'reviews', info.key + '.json'), 'utf8'))
    assert.equal(saved.reports.length, 1)
    assert.equal(saved.reports[0].trigger, 'scheduled')
    assert.equal(saved.reports[0].summary, 'Scheduled review ran.')
    assert.ok(saved.nextDueAt > Date.now())
  } finally {
    ctx.dispose()
  }
})
