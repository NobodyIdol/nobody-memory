import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WorkspaceMemoryStore } from '../src/store.js'
import { resolvePathInfo } from '../src/workspace.js'
import { extractTerms } from '../src/vocabulary.js'

const SYNTHETIC = {
  e1: ['报销发票的 Excel 模板公式不对，单元格里的金额怎么改成自动计算？发布流程要统一', '把报销表格的单元格公式统一一下，发票金额和合计列要能自动汇总。', '这个报销模板里的公式引用错了，单元格金额没有自动汇总。'],
  e2: ['这张发票 Excel 表格的合计栏公式有问题，单元格引用错了。', '报销表格模板的单元格公式要重新检查，金额合计不对。'],
  e3: ['帮我优化报销 Excel 模板，发票金额合计用公式自动计算。', '单元格里的公式引用错了，报销表格合计不正确。'],
  r1: ['小米路由器手机断流，过一会儿又恢复，帮我排查网络。发布流程要统一', '路由器可能固件有问题，手机 WiFi 断流的时候其他设备正常吗？', '先重启路由器看看，固件要不要升级？手机断流还是存在。'],
  r2: ['路由器后台打不开，手机连 WiFi 总是断流，网络很不稳定。', 'WiFi 断流可能是固件版本或者信道问题，先检查路由器日志。'],
  r3: ['小米路由器固件升级后手机还是断流，网络偶发中断。', '检查一下路由器 WiFi 信道和固件，手机断流的日志有没有。'],
  l1: ['给灵枢插件增加工作区记忆，自动学习多个会话的高频词汇。发布流程要统一', '灵枢的工作区记忆要支持跨会话高频词汇和反馈。', '工作区记忆插件要按不同工作区隔离，高频词汇从多个会话学习。'],
  l2: ['灵枢插件的工作区记忆怎么写插件说明和配置？', '工作区记忆插件要接入高频词汇统计和工具。', '灵枢的工作区记忆和高频词汇要在插件里配置。'],
  l3: ['插件的高频词汇学习要过滤噪声，灵枢工作区记忆需要反馈。', '灵枢插件增加工作区记忆后，多个会话的高频词汇怎么统计？'],
  x1: ['随机一注双色球，再来一注大乐透。发布流程要统一', '双色球号码随机推荐，大乐透也随机一注。'],
  x2: ['再随机一注双色球，号码别重复。', '随机双色球和大乐透各来一注。'],
}

function makeEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-wm-topics-'))
  const dir = path.join(root, 'ws')
  fs.mkdirSync(dir, { recursive: true })
  return { root, dir, dataDir: path.join(root, 'data'), info: resolvePathInfo(dir) }
}

function fill(store, sessions) {
  let time = 1_700_000_000_000
  for (const [sid, messages] of Object.entries(sessions)) {
    for (let seq = 0; seq < messages.length; seq++) {
      store.recordMessage({ sessionId: sid, seq, text: messages[seq], time: time++ })
    }
  }
}

test('clusters synthetic sessions into four topics with meaningful labels', () => {
  const env = makeEnv()
  const store = new WorkspaceMemoryStore({ dataDir: env.dataDir, info: env.info })
  fill(store, SYNTHETIC)
  const topicOf = (sid) => store.data.sessions[sid].topicId
  assert.equal(topicOf('e1'), topicOf('e2'))
  assert.equal(topicOf('e2'), topicOf('e3'))
  assert.equal(topicOf('r1'), topicOf('r2'))
  assert.equal(topicOf('r2'), topicOf('r3'))
  assert.equal(topicOf('l1'), topicOf('l2'))
  assert.equal(topicOf('l2'), topicOf('l3'))
  assert.equal(topicOf('x1'), topicOf('x2'))
  const ids = new Set(['e1', 'r1', 'l1', 'x1'].map(topicOf))
  assert.equal(ids.size, 4, 'four unrelated topics must stay separate')
  const overview = store.topicOverview()
  assert.equal(overview.length, 4)
  const label = (sid) => store.topicLabel(topicOf(sid))
  assert.match(label('e1'), /公式|报销|金额/)
  assert.match(label('r1'), /路由器|断流|固件|手机/)
  assert.match(label('l1'), /工作区记忆|插件|高频词汇|灵枢/)
  assert.match(label('x1'), /双色球|大乐透|随机|一注/)
  for (const kind of ['e1', 'r1', 'l1', 'x1']) assert.ok(overview.find((t) => t.id === topicOf(kind)).sessionCount >= 2)
})

test('topic term quality: lift over generic words, no foreign-topic terms, general terms are truly cross-topic', () => {
  const env = makeEnv()
  const store = new WorkspaceMemoryStore({ dataDir: env.dataDir, info: env.info })
  fill(store, SYNTHETIC)
  const eTopic = store.data.sessions.e1.topicId
  const rTopic = store.data.sessions.r1.topicId
  const lTopic = store.data.sessions.l1.topicId

  const eTerms = store.rankTopicTerms(eTopic, { minSessions: 2, limit: 30 })
  const eForms = eTerms.map((t) => t.form)
  for (const expected of ['公式', '报销', '金额']) assert.ok(eForms.includes(expected), `missing ${expected} in ${eForms.join(',')}`)
  for (const foreign of ['路由器', '断流', '双色球', '大乐透']) assert.equal(eForms.includes(foreign), false)
  const topFive = store.rankTopicTerms(eTopic, { minSessions: 2, limit: 5 }).map((t) => t.form)
  assert.equal(topFive.includes('发布流程'), false, 'cross-topic general term must not crowd topic-specific top terms')
  const formula = eTerms.find((t) => t.form === '公式')
  assert.ok(formula.lift > 1.5, `lift ${formula.lift}`)
  assert.equal(formula.sessions, 3)
  assert.equal(formula.count, 7)

  const general = store.generalTerms({ minSessions: 2 })
  assert.ok(general.some((t) => t.form === '发布流程'), `got ${general.map((t) => t.form).join(',')}`)
  const generalForms = general.map((t) => t.form)
  for (const foreign of ['公式', '报销', '路由器', '断流', '双色球', '工作区记忆']) assert.equal(generalForms.includes(foreign), false)
  assert.ok(general.find((t) => t.form === '发布流程').topics >= 2)

  const injE = store.renderInjection({ sessionId: 'e1', maxChars: 1600 })
  assert.match(injE, /当前主题：/)
  assert.match(injE, /本主题高频术语：/)
  assert.match(injE, /公式|报销/)
  assert.match(injE, /工作区通用术语（跨主题且分布均衡）：/)
  assert.ok(injE.includes('发布流程'))
  for (const foreign of ['路由器', '断流', '双色球', '大乐透']) assert.equal(injE.includes(foreign), false, `e1 injection leaked ${foreign}`)
  assert.equal(injE.includes('以下通用'), false)

  const injR = store.renderInjection({ sessionId: 'r1', maxChars: 1600 })
  assert.match(injR, /路由器|断流/)
  assert.ok(injR.includes('发布流程'))
  for (const foreign of ['公式', '报销', '双色球', '高频词汇']) assert.equal(injR.includes(foreign), false, `r1 injection leaked ${foreign}`)

  const injL = store.renderInjection({ sessionId: 'l1', maxChars: 1600 })
  assert.match(injL, /工作区记忆|高频词汇/)
  for (const foreign of ['路由器', '公式', '双色球']) assert.equal(injL.includes(foreign), false)

  const gl = store.glossary({ topicId: eTopic, minSessions: 2, limit: 5 })
  assert.equal(gl.scope, 'topic')
  assert.equal(gl.label, store.topicLabel(eTopic))
  assert.ok(gl.terms.some((t) => t.form === '公式'))
  const glOther = store.glossary({ topicId: rTopic, minSessions: 2, limit: 20 }).terms.map((t) => t.form)
  assert.ok(glOther.includes('路由器'))
  assert.equal(glOther.includes('公式'), false)
  const glWorkspace = store.glossary({ topicId: null, minSessions: 2, limit: 100 })
  assert.equal(glWorkspace.scope, 'workspace')
  assert.ok(glWorkspace.terms.some((t) => t.form === '路由器'))
  assert.ok(glWorkspace.terms.some((t) => t.form === '公式'))
  assert.ok(glWorkspace.terms.some((t) => t.form === '双色球'))

  const status = store.renderStatus()
  assert.match(status, /主题聚类：4 个主题/)
  assert.match(status, /跨主题通用术语/)
  assert.match(status, /发布流程/)
  assert.ok(store.topicExists(lTopic))
})

test('topic-scoped entries appear only in their topic; workspace entries appear in every topic', () => {
  const env = makeEnv()
  const store = new WorkspaceMemoryStore({ dataDir: env.dataDir, info: env.info })
  fill(store, SYNTHETIC)
  const eTopic = store.data.sessions.e1.topicId
  const scoped = store.remember({ kind: 'decision', text: '报销发票模板统一按这个格式', topicId: eTopic }).entry
  const global = store.remember({ kind: 'preference', text: '所有主题都要先写测试' }).entry
  assert.equal(scoped.topicId, eTopic)
  assert.equal(global.topicId, null)

  assert.match(store.renderInjection({ sessionId: 'e2', maxChars: 1600 }), /报销发票模板统一按这个格式/)
  assert.match(store.renderInjection({ sessionId: 'r2', maxChars: 1600 }), /所有主题都要先写测试/)
  assert.equal(store.renderInjection({ sessionId: 'r2', maxChars: 1600 }).includes('报销发票模板统一按这个格式'), false)

  // An unassigned/unknown session only sees workspace-wide entries.
  const fresh = store.renderInjection({ sessionId: 'brand-new', maxChars: 1600 })
  assert.match(fresh, /所有主题都要先写测试/)
  assert.equal(fresh.includes('报销发票模板统一按这个格式'), false)

  const eRecall = store.recall({ topicId: eTopic, limit: 10 })
  assert.deepEqual(eRecall.entries.map((e) => e.id).sort(), [scoped.id, global.id].sort())
  const rRecall = store.recall({ topicId: store.data.sessions.r1.topicId, limit: 10 })
  assert.deepEqual(rRecall.entries.map((e) => e.id), [global.id])
  // Explicit query still searches the whole workspace (with status flags).
  assert.equal(store.recall({ query: '报销发票' }).entries[0].id, scoped.id)

  // Repeating a topic entry as workspace-wide promotes it (never narrows).
  const promoted = store.remember({ kind: 'decision', text: '报销发票模板统一按这个格式' })
  assert.equal(promoted.deduped, true)
  assert.equal(promoted.entry.topicId, null)
  assert.match(store.renderInjection({ sessionId: 'r2', maxChars: 1600 }), /报销发票模板统一按这个格式/)

  // A new topic-scoped entry cannot reference a missing topic.
  assert.throws(() => store.remember({ text: '不存在的主题', topicId: 't-999' }), /topicId 不存在/)
  assert.throws(() => store.glossary({ topicId: 't-999' }), /topic 不存在/)
})

test('word-boundary tokenizer removes splintered Chinese terms and keeps compounds', () => {
  const terms = extractTerms('灵枢工作区记忆要学习高频词汇和会话摘要')
  for (const good of ['灵枢工作区记忆', '高频词汇', '会话摘要', '摘要', '工作区', '记忆']) {
    assert.ok(terms.has(good), `missing ${good}; got ${[...terms.keys()].join(' | ')}`)
  }
  for (const bad of ['灵枢工作区记', '会话摘', '学习高频词汇']) {
    assert.equal(terms.has(bad), false, `${bad} should not be a candidate`)
  }
  // Token-boundary sub-sequences such as 枢工作区记忆 can exist as raw
  // candidates, but ranking/labels must drop them in favour of the longer term.
  assert.ok(extractTerms('让灵枢自学习进化型').has('自学习'))
  assert.ok(extractTerms('主要目的和用户来源').has('主要'))
  assert.ok(extractTerms('主要目的和用户来源').has('摘要') === false)
  const stopped = extractTerms('发票和报销的计算公式', { extraStopwords: ['发票', '公式'] })
  assert.equal(stopped.has('发票'), false)
  assert.equal(stopped.has('公式'), false)
  assert.ok(stopped.has('报销'))

  const env = makeEnv()
  const store = new WorkspaceMemoryStore({ dataDir: env.dataDir, info: env.info })
  fill(store, { s1: ['灵枢工作区记忆要学习高频词汇和会话摘要'], s2: ['灵枢工作区记忆要学习高频词汇和会话摘要'] })
  const topic = store.data.sessions.s1.topicId
  const label = store.topicLabel(topic)
  const labelParts = label.split('·')
  assert.ok(labelParts.some((p) => ['灵枢工作区记忆', '高频词汇', '工作区', '记忆', '会话摘要'].includes(p)), `label=${label}`)
  assert.equal(labelParts.includes('枢工作区记忆'), false, label)
  assert.equal(labelParts.includes('灵枢工作区记'), false, label)
  const top = store.rankTopicTerms(topic, { minSessions: 2, limit: 3 }).map((t) => t.form)
  assert.ok(top.includes('灵枢工作区记忆') || top.includes('高频词汇'), top.join(','))
  assert.equal(top.includes('枢工作区记忆'), false)
})

test('schema v1 data migrates to v2 with entries kept and topics built; extra stopwords purge stored terms', () => {
  const env = makeEnv()
  const store = new WorkspaceMemoryStore({ dataDir: env.dataDir, info: env.info })
  fill(store, { e1: SYNTHETIC.e1, e2: SYNTHETIC.e2 })
  const kept = store.remember({ kind: 'fact', text: '迁移后仍保留的条目' }).entry
  const before = JSON.parse(JSON.stringify(store.data))
  const v1 = { ...before, schema: 1 }
  delete v1.topics
  delete v1.topicSeq
  delete v1.topicsReady
  delete v1.topicsBuiltAt
  for (const session of Object.values(v1.sessions)) delete session.topicId
  for (const entry of v1.entries) delete entry.topicId
  fs.mkdirSync(path.dirname(store.file), { recursive: true })
  fs.writeFileSync(store.file, JSON.stringify(v1), 'utf8')

  const migrated = new WorkspaceMemoryStore({ dataDir: env.dataDir, info: env.info })
  assert.equal(migrated.loadError, null)
  assert.equal(migrated.migrated, true)
  assert.equal(migrated.data.schema, 2)
  assert.equal(migrated.data.entries.length, 1)
  assert.equal(migrated.data.entries[0].id, kept.id)
  assert.equal(migrated.data.entries[0].text, '迁移后仍保留的条目')
  assert.equal(migrated.data.entries[0].topicId, null)
  assert.ok(Object.keys(migrated.data.topics).length >= 1)
  assert.ok(Object.values(migrated.data.sessions).every((s) => migrated.topicExists(s.topicId)))
  assert.equal(migrated.data.topicsReady, true)
  assert.equal(migrated.dirty, true)
  assert.ok(migrated.data.terms['公式'])
  assert.equal(migrated.save(), true)

  const reloaded = new WorkspaceMemoryStore({ dataDir: env.dataDir, info: env.info })
  assert.equal(reloaded.migrated, false)
  assert.equal(reloaded.loadError, null)
  assert.equal(reloaded.data.schema, 2)
  assert.equal(reloaded.data.entries.length, 1)
  assert.ok(Object.keys(reloaded.data.topics).length >= 1)
  assert.equal(reloaded.data.topicsReady, true)

  const purged = new WorkspaceMemoryStore({ dataDir: env.dataDir, info: env.info, extraStopwords: ['公式'] })
  assert.equal(purged.data.terms['公式'], undefined)
  assert.equal(purged.data.entries.length, 1)
  assert.ok(purged.dirty)
})

test('resetLearningForRebuild drops derived data but preserves explicit entries', () => {
  const env = makeEnv()
  const store = new WorkspaceMemoryStore({ dataDir: env.dataDir, info: env.info })
  fill(store, { e1: SYNTHETIC.e1, e2: SYNTHETIC.e2 })
  const entryId = store.remember({ kind: 'fact', text: '跨分词器保留的事实' }).entry.id
  assert.ok(Object.keys(store.data.terms).length > 0)
  assert.ok(Object.keys(store.data.topics).length > 0)
  store.data.bootstrap.status = 'done'
  store.resetLearningForRebuild()
  assert.deepEqual(store.data.terms, {})
  assert.deepEqual(store.data.sessions, {})
  assert.deepEqual(store.data.topics, {})
  assert.equal(store.data.bootstrap.status, 'idle')
  assert.equal(store.data.topicsReady, true)
  assert.equal(store.data.stats.userMessages, 0)
  assert.equal(store.data.entries.length, 1)
  assert.equal(store.data.entries[0].id, entryId)
  assert.equal(store.data.entries[0].topicId, null)
  // Learning again starts with fresh topics and keeps the entry.
  fill(store, { n1: SYNTHETIC.r1, n2: SYNTHETIC.r2 })
  assert.ok(Object.keys(store.data.topics).length >= 1)
  assert.match(store.renderInjection({ sessionId: 'n1', maxChars: 1200 }), /跨分词器保留的事实/)
})
