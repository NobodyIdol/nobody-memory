import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractTerms, extractMessageText, rankTerms, sanitizeForLearning } from '../src/vocabulary.js'

test('keeps domain words, identifiers and cased spellings', () => {
  const text = '给我们的灵枢插件增加一个能力，根据不同的工作区来记忆功能，一个工作区下多个会话出现的高频词汇，让灵枢自学习进化型的 agent。'
    + '用 dsh-memory 和 workspace_memory 管理 @furongjun1999/dsh-memory；模板 router_inline.js 与 camelCaseName。'
  const terms = extractTerms(text)
  for (const key of ['灵枢', '插件', '工作区', '记忆', '会话', '高频词汇', '自学习', 'dsh-memory', 'workspace_memory', '@furongjun1999/dsh-memory', 'router_inline.js', 'camelcasename']) {
    assert.ok(terms.has(key), `missing ${key}; got ${[...terms.keys()].slice(0, 40).join(' | ')}`)
  }
  assert.equal(terms.get('camelcasename').form, 'camelCaseName')
  for (const noise of ['我们', '功能', '可以', '一个', '现在', '自动', '出现', 'dsh']) {
    assert.equal(terms.has(noise), false, `${noise} should be filtered`)
  }
})

test('ignores fenced code, URLs and email addresses', () => {
  const text = '```ts\nconst shouldNotBeLearned = true\n```\n见 https://example.com/hidden-path 和 someone@example.com 。保留词叫作茶壶结构。'
  const terms = extractTerms(text)
  assert.equal(terms.has('shouldnotbelearned'), false)
  assert.equal(terms.has('example'), false)
  assert.equal(terms.has('茶壶结构'), true)
})

test('credentials and long mixed tokens never become vocabulary', () => {
  const passwordMessage = '路由器密码是jiang123/// 请帮我排查路由器'
  const terms = extractTerms(passwordMessage)
  assert.equal(terms.has('jiang123'), false)
  assert.equal([...terms.keys()].some((k) => k.includes('jiang')), false)
  assert.equal(terms.has('路由器'), true)

  const tokenMessage = 'api_key=sk-abcdef1234567890abcdef 与 token: ghp_abcdefghijklmnopqrstuvwxyz0123，还有 authorization: Bearer abc.def.ghi'
  const tokenTerms = extractTerms(tokenMessage)
  const all = [...tokenTerms.keys()].join(' ')
  for (const secret of ['sk-abcdef', 'ghp_', 'abcdef1234567890', 'bearer', 'abc.def']) {
    assert.equal(all.includes(secret), false, `leaked ${secret} in ${all}`)
  }
  assert.equal(sanitizeForLearning('密码：hunter2 next').includes('hunter2'), false)
})

test('term extraction handles message content blocks and strings', () => {
  assert.equal(extractMessageText('hello'), 'hello')
  assert.equal(extractMessageText([{ type: 'text', text: '一' }, { type: 'image', data: 'x' }, { type: 'text', text: '二' }]), '一\n二')
  assert.equal(extractMessageText(null), '')
})

test('ranking prefers cross-session terms and suppresses fragments of longer phrases', () => {
  const terms = {}
  for (const form of ['高频', '高频词', '高频词汇', '词汇', '会话', '灵枢']) {
    terms[form] = { form, count: 3, sessionCount: 2, sessions: {}, firstSeen: 1, lastSeen: 2 }
  }
  terms['灵枢'].count = 9
  terms['灵枢'].sessionCount = 4
  terms['单会话术语'] = { form: '单会话术语', count: 99, sessionCount: 1, sessions: {}, firstSeen: 1, lastSeen: 2 }
  const ranked = rankTerms(terms, { minSessions: 2, limit: 10 })
  const forms = ranked.map((t) => t.form)
  assert.equal(forms[0], '灵枢')
  assert.ok(forms.includes('高频词汇'))
  assert.ok(forms.includes('会话'))
  for (const fragment of ['高频', '高频词', '词汇', '单会话术语']) {
    assert.equal(forms.includes(fragment), false, `${fragment} should not be listed`)
  }
  assert.deepEqual(rankTerms(terms, { minSessions: 9, limit: 10 }), [])
})
