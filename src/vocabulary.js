/**
 * Pure text-to-term extraction for workspace vocabulary learning.
 *
 * Latin identifiers are kept whole (scoped packages, snake_case, hyphenated
 * names, camelCase); Chinese runs are split at function words and light verbs,
 * then segmented into word units (Intl.Segmenter with a character n-gram
 * fallback) and contiguous token sequences up to 12 characters are counted.
 * Token boundaries avoid splintered candidates such as 灵枢工作区记 / 枢工作区记忆.
 * Ranking later prefers terms that appear in more distinct sessions/topics and
 * suppresses fragments of longer ones.
 * Nothing here performs I/O or keeps raw messages.
 */

const HAN_RUN = /\p{Script=Han}+/gu

/** Single characters that separate Chinese candidate fragments. */
const BREAK_CHARS = new Set([...'的了是在和与及或就也都而但把被给这那哪个些吗呢吧啊呀哦嗯哈着过之其于很最更太还又再才只已嘛呗请帮我你他她它们让向从到跟却用来去做要'])

/**
 * Function words and light verbs that always separate fragments. Splitting on
 * these keeps phrases such as "灵枢插件增加一个能力" from producing a candidate
 * that glues the subject to the verb.
 */
const BREAK_WORDS = [
  '为什么', '怎么样', '怎么办', '是不是', '能不能', '要不要', '会不会', '有没有', '对不对', '好不好', '行不行', '可不可以',
  '也就是说', '总而言之', '换句话说', '比如说', '也就是说', '换句话说',
  '我们', '你们', '他们', '她们', '它们', '咱们', '大家', '自己', '本身', '这个', '那个', '这些', '那些', '这里', '那里', '这种', '那种', '这样', '那样', '这么', '那么',
  '怎样', '怎么', '什么', '哪里', '哪个', '哪些', '多少', '是否', '能否', '可否', '为何',
  '一个', '一些', '一下', '一直', '一定', '一起', '一种', '一样', '一般', '一边', '一面', '一点', '有点', '有些', '有的', '所有', '每个', '各种', '各个', '不同', '相同',
  '其他', '其它', '另外', '其中', '之间', '之后', '之前', '以后', '以前', '现在', '目前', '今天', '明天', '昨天', '最近', '然后', '后来', '同时', '时候', '时间', '多个', '多种', '多次',
  '可以', '可能', '应该', '应当', '必须', '需要', '能够', '已经', '曾经', '正在', '将要', '马上', '立刻', '终于', '还是', '就是', '只是', '不过', '但是', '可是', '然而',
  '而且', '并且', '或者', '以及', '还有', '因为', '所以', '如果', '假如', '虽然', '尽管', '无论', '不管', '除了', '关于', '对于', '由于', '为了', '按照', '根据', '通过', '基于', '针对', '围绕',
  '作为', '成为', '属于', '包括', '例如', '比如', '等等', '之类', '罢了', '而已', '似乎', '好像', '简直', '其实', '确实', '当然', '非常', '特别', '比较', '十分', '更加', '越来越', '看来',
  '帮我', '帮忙', '请问', '麻烦', '谢谢', '感谢', '好的', '好吧', '收到', '明白', '知道', '了解一下', '不知道', '告诉我', '看一下', '看看', '试试', '找一下', '查一下', '说一下', '做一下', '搞一下', '弄一下',
  '进行', '增加', '提供', '实现', '支持', '告诉', '希望', '想要', '打算', '准备', '尝试', '觉得', '认为', '开始', '结束', '继续', '停止', '完成', '确认', '优化', '提升', '改善',
  '自动', '出现', '当前', '直接', '固定', '实际', '实测', '先看', '要能', '会不会', '有没有', '能不能', '可以吗', '可以了', '是不是', '能不能够', '一下下', '的话', '这种情况', '哪种',
  '没有', '不能', '不对', '不是', '不要', '不用', '不会', '不用了', '没有了', '不太', '不够', '不清楚', '不知道', '不行',
]

/** Generic nouns/verbs that are not useful as standalone workspace terms. */
const STOP_ZH = new Set([
  '功能', '问题', '内容', '东西', '事情', '工作', '方法', '方式', '地方', '情况', '方面', '部分', '结果', '原因', '意思', '想法', '能力', '东西', '时候', '时间', '今天', '明天', '昨天',
  '一样', '一般', '其实', '然后', '因为', '所以', '但是', '如果', '或者', '以及', '还有', '为什么', '怎么样', '怎么办', '怎么', '什么', '这个', '那个', '这些', '那些', '这里', '那里',
  '我们', '你们', '他们', '它们', '我的', '你的', '好的', '谢谢', '麻烦', '请问', '一下', '一个', '一些', '一直', '一定', '一起', '一种', '同时', '另外', '总之', '也就是说', '是不是', '能不能',
  '要不要', '会不会', '有没有', '对不对', '好不好', '行不行', '可不可以', '不知道', '不是', '就是', '还是', '只是', '不过', '而且', '并且', '虽然', '尽管', '无论', '不管', '除了', '关于',
  '对于', '根据', '通过', '按照', '作为', '成了', '而已', '罢了', '之类', '等等', '可能', '可以', '需要', '应该', '能够', '已经', '正在', '如果', '因为', '所以', '所有', '每个', '各种',
  '比较', '非常', '特别', '真的', '确实', '使用', '利用', '采用', '处理', '管理', '查看', '检查', '修改', '生成', '创建', '删除', '更新', '保存', '记录', '读取', '写入', '执行', '运行',
  '安装', '配置', '设置', '添加', '移除', '获取', '显示', '输出', '返回', '减少', '解决', '分析', '设计', '编写', '考虑', '注意', '小心', '避免', '防止', '保证', '确保', '发现', '找到',
  '看到', '听到', '愿意', '努力', '的话', '一般', '一下', '有点', '有些', '这种', '那种', '这样', '那样', '这么', '那么', '是不是', '怎么样', '怎么办', '哪里', '哪个', '哪些', '多少',
  // Only closed-class words and topical-noise verbs are hard-filtered here.
  // Topical nouns such as 公式 / 数据 / 接口 are left for topic scoring to rank.
  '自动', '出现', '当前', '直接', '固定', '实际', '实测', '学习',
  '密码', '口令', '密钥', '令牌', '私钥', '验证码', '凭证',
])

const STOP_EN = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'will', 'you', 'are', 'was', 'were', 'not', 'but', 'can', 'could', 'would', 'should',
  'about', 'into', 'your', 'our', 'what', 'when', 'where', 'which', 'how', 'why', 'than', 'then', 'them', 'they', 'there', 'here', 'just', 'like',
  'need', 'want', 'please', 'help', 'make', 'use', 'using', 'used', 'get', 'got', 'let', 'lets', 'also', 'more', 'most', 'some', 'any', 'all', 'one',
  'two', 'it', 'its', 'is', 'be', 'to', 'of', 'in', 'on', 'or', 'as', 'at', 'by', 'do', 'does', 'did', 'done', 'an', 'a', 'i', 'we', 'me', 'my', 'he',
  'she', 'his', 'her', 'if', 'so', 'no', 'yes', 'up', 'out', 'off', 'over', 'per', 'via', 'etc', 'but', 'has', 'had', 'been', 'being', 'am', 'were',
  'these', 'those', 'their', 'ours', 'yours', 'mine', 'only', 'very', 'too', 'such', 'same', 'other', 'others', 'after', 'before', 'while', 'because', 'then',
  'ok', 'okay', 'hey', 'hi', 'hello', 'thanks', 'thank', 'sure', 'really', 'maybe', 'well', 'now', 'new', 'old', 'one', 'first', 'last', 'next', 'still',
  'file', 'files', 'folder', 'code', 'data', 'error', 'errors', 'true', 'false', 'null', 'undefined', 'function', 'return', 'const', 'let', 'var',
  'test', 'tests', 'case', 'default', 'value', 'values', 'name', 'names', 'type', 'types', 'string', 'number', 'object', 'array', 'class',
  'import', 'export', 'async', 'await', 'promise', 'console', 'log', 'info', 'debug', 'warning', 'issue', 'issues', 'task', 'tasks',
  'example', 'examples', 'option', 'options', 'result', 'results', 'reason', 'version', 'config', 'setup', 'install', 'run', 'running',
])

const IDENT_RE = /@[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9._-]+|(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9]*(?:[._-][A-Za-z0-9]+)+|(?<![A-Za-z0-9])[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*(?![A-Za-z0-9])/g
const ASCII_RE = /[A-Za-z][A-Za-z0-9]*/g
const URL_RE = /https?:\/\/[^\s<>'"`]+/gi
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const FENCE_RE = /```[\s\S]*?```/g

const NGRAM_MIN = 2
const NGRAM_MAX = 6
const MAX_PHRASE_CHARS = 12
const wordSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
  : null

const breakWordsByLength = [...new Set(BREAK_WORDS)].sort((a, b) => b.length - a.length)
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const BREAK_WORD_RE = new RegExp(breakWordsByLength.map(escapeRegExp).join('|'), 'g')
const BREAK_CHAR_RE = new RegExp('[' + [...BREAK_CHARS].map(escapeRegExp).join('') + ']', 'g')
// A segmented token that is a function word, generic light verb/noun, or a
// single break character separates candidate sequences. 工作 is the one
// component-like word kept: it must not break 工作区 / 工作区记忆.
const BOUNDARY_TOKENS = new Set([...BREAK_WORDS, ...STOP_ZH].filter((word) => word !== '工作'))

const SECRET_CONTEXT_RE = /(密码|口令|密钥|令牌|私钥|验证码|password|passwd|passcode|pwd|secret|token|api[\s_-]?key|access[\s_-]?key|authorization)(\s*(?:是|为|is|are|:|：|=)\s*)([^\s，,。.;；!！?？]+)/gi
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi
const LONG_MIXED_RE = /(?<![A-Za-z0-9_-])(?=[A-Za-z_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/g
const LONG_DIGITS_RE = /(?<!\d)\d{11,}(?!\d)/g

/**
 * Remove likely credentials and long identifiers before learning. A password
 * typed after "密码是" / "password:" / "token=" must never become a vocabulary
 * term (and, with it, get counted or displayed later).
 */
export function sanitizeForLearning(raw) {
  if (typeof raw !== 'string') return ''
  let text = raw.normalize('NFKC')
  text = text.replace(BEARER_RE, ' ')
  text = text.replace(SECRET_CONTEXT_RE, '$1 ')
  text = text.replace(LONG_MIXED_RE, ' ')
  text = text.replace(LONG_DIGITS_RE, ' ')
  return text
}

function bump(counts, key, form) {
  const hit = counts.get(key)
  if (hit) hit.count += 1
  else counts.set(key, { form, count: 1 })
}

function keepKey(key, extraStopwords) {
  if (key.length < 2) return false
  if (/^\d+$/.test(key)) return false
  if (STOP_ZH.has(key) || STOP_EN.has(key)) return false
  if (extraStopwords && extraStopwords.has(key)) return false
  return true
}

/**
 * Extract weighted terms from one real user message.
 * @param {string} raw
 * @param {{ extraStopwords?: Iterable<string> }} [options]
 * @returns {Map<string, { form: string, count: number }>}
 */
export function extractTerms(raw, options = {}) {
  const counts = new Map()
  if (typeof raw !== 'string' || raw.length === 0) return counts
  const extraStopwords = new Set()
  for (const word of options.extraStopwords || []) {
    if (typeof word !== 'string') continue
    const normalized = word.trim().toLowerCase()
    if (normalized) extraStopwords.add(normalized)
  }
  let text = sanitizeForLearning(raw)
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g, ' ')
  // Fenced code is noisy for vocabulary and is dropped on purpose. Inline
  // identifiers such as `workspace_memory` remain in the prose and count.
  text = text.replace(FENCE_RE, ' ')
  text = text.replace(URL_RE, ' ').replace(EMAIL_RE, ' ')

  // Whole identifiers first, then remove them so their parts do not count twice.
  text = text.replace(IDENT_RE, (match) => {
    const key = match.toLowerCase()
    if (keepKey(key, extraStopwords)) {
      const form = match.replace(/^[@]/, '')
      bump(counts, key, form)
    }
    return ' '
  })

  for (const m of text.matchAll(ASCII_RE)) {
    const word = m[0]
    if (word.length < 2) continue
    const key = word.toLowerCase()
    if (!keepKey(key, extraStopwords)) continue
    bump(counts, key, word)
  }

  for (const m of text.matchAll(HAN_RUN)) {
    const run = m[0]
    if (run.length < NGRAM_MIN) continue
    if (wordSegmenter) {
      // Segment first, then treat function-word tokens as separators. This
      // keeps 摘要, 使用, 来源, 主要 etc. whole (unlike splitting raw characters)
      // while still cutting 记忆|要|学习|高频词汇 into meaningful groups.
      const rawTokens = []
      for (const seg of wordSegmenter.segment(run)) if (seg.isWordLike) rawTokens.push(seg.segment)
      // Preserve the nominalized 自学习 despite 学习 being a separator token.
      const tokens = []
      for (let i = 0; i < rawTokens.length; i++) {
        if (rawTokens[i] === '自' && rawTokens[i + 1] === '学习') { tokens.push('自学习'); i += 1 }
        else tokens.push(rawTokens[i])
      }
      const groups = []
      let group = []
      for (const token of tokens) {
        const boundary = BOUNDARY_TOKENS.has(token) || (token.length === 1 && BREAK_CHARS.has(token))
        if (boundary) {
          if (group.length) groups.push(group)
          group = []
        } else {
          group.push(token)
        }
      }
      if (group.length) groups.push(group)
      for (const parts of groups) {
        // Only whole-token start/end positions are candidates; this drops
        // arbitrary fragments such as 灵枢工作区记 / 枢工作区记忆.
        for (let start = 0; start < parts.length; start++) {
          let key = ''
          for (let end = start; end < parts.length; end++) {
            key += parts[end]
            if (key.length > MAX_PHRASE_CHARS) break
            if (key.length < NGRAM_MIN) continue
            if (!keepKey(key, extraStopwords)) continue
            bump(counts, key, key)
          }
        }
      }
    } else {
      const pieces = run.replace(BREAK_WORD_RE, ' ').replace(BREAK_CHAR_RE, ' ').split(/\s+/)
      for (const piece of pieces) {
        if (piece.length < NGRAM_MIN) continue
        for (let start = 0; start < piece.length; start++) {
          const maxLen = Math.min(NGRAM_MAX, piece.length - start)
          for (let len = NGRAM_MIN; len <= maxLen; len++) {
            const key = piece.slice(start, start + len)
            if (!keepKey(key, extraStopwords)) continue
            bump(counts, key, key)
          }
        }
      }
    }
  }
  return counts
}

/**
 * Pull plain text out of a DSH message content value.
 * @param {unknown} content
 * @returns {string}
 */
export function extractMessageText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/** Whether one stored term counts as a cross-session glossary term. */
export function qualifies(term, minSessions = 2) {
  return term.sessionCount >= minSessions && term.count >= 2 && typeof term.form === 'string' && term.form.length >= 2
}

/**
 * Rank terms: more distinct sessions first, then more mentions, then the longer
 * and more recent phrase. Eligible fragments contained in a longer term with at
 * least the same session support and comparable mentions are suppressed, so a
 * four-character phrase is not listed alongside three of its own slices.
 * @param {Record<string, any>} terms
 * @param {{ minSessions?: number, limit?: number, suppressFragments?: boolean, exclude?: Set<string>|Iterable<string> }} options
 */
export function rankTerms(terms, options = {}) {
  const minSessions = options.minSessions ?? 2
  const limit = options.limit ?? 20
  const eligible = []
  const excluded = options.exclude ? new Set(options.exclude) : null
  for (const [key, term] of Object.entries(terms)) {
    if (excluded && excluded.has(key)) continue
    if (qualifies(term, minSessions)) eligible.push({ key, ...term })
  }
  eligible.sort((a, b) => b.key.length - a.key.length || b.sessionCount - a.sessionCount || b.count - a.count)
  const kept = []
  for (const term of eligible) {
    const fragment = options.suppressFragments !== false && kept.some((longer) =>
      longer.key.length > term.key.length
      && longer.key.includes(term.key)
      && longer.sessionCount >= term.sessionCount
      && longer.count >= term.count * 0.8)
    if (!fragment) kept.push(term)
  }
  kept.sort((a, b) => b.sessionCount - a.sessionCount || b.count - a.count || b.key.length - a.key.length || a.key.localeCompare(b.key))
  return kept.slice(0, limit).map((t) => ({ key: t.key, form: t.form, sessions: t.sessionCount, count: t.count, firstSeen: t.firstSeen, lastSeen: t.lastSeen }))
}

/** True when the normalized query text contains a ranked term's form. */
export function termMatchesQuery(term, query) {
  if (!query) return true
  return term.key.includes(query) || query.includes(term.key)
}
