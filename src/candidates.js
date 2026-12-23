/**
 * High-precision cues for candidate memories. Candidates are only proposals:
 * nothing here writes active memory; the store keeps them pending until the
 * user explicitly confirms. This module is pure and does not perform I/O.
 */

const SENTENCE = /[^。！？!?；;\n]+[。！？!?；;\n]?/g
const QUESTION = /[?？]\s*$/
const INTERROGATIVE = /(吗|呢|为什么|怎么|是否|能不能|可不可以|要不要|有没有|什么时候|哪里|哪个)/
const SECRET_HINT = /密码|口令|令牌|密钥|私钥|验证码|password|passwd|passcode|\bpwd\b|\bsecret\b|\btoken\b|api[\s_-]?key|authorization|bearer/i
const LONG_DIGITS = /\d{11,}/

const REMEMBER_CUE = /(?:请|麻烦)?(?:你)?(?:帮我)?(?:记住|记一下|记下来|记得|别忘了|不要忘记)/
const FUTURE_CUE = /(?:以后|今后|往后|从今以后|从现在起|从现在开始)/
const FUTURE_ACTION_CUE = /(?:都|统一|一律|默认|始终|一直|要|不|别|必须|得|用|走|按|优先|先|不要|不能)/
const FUTILITY_CUE = /(?:以后再说|以后再聊|以后有空|以后有时间|以后再看|以后再处理|改天|回头再说|看情况|以后慢慢)/
const PREFERENCE_CUE = /(?:比较|更|最)?(?:喜欢|习惯|偏好|倾向于|不喜欢|讨厌|受不了|更愿意|宁愿)/
const RULE_CUE = /(?:(?:我们|咱们)(?:的)?(?:约定|规则|规范|原则|偏好|习惯|要求|标准))|(?:默认|统一|一律|必须|禁止|不允许|约定|规则是|规范是|原则是|默认规则|默认用|默认按)/
const PROHIBIT_CUE = /(?:不要|别再|不要再|千万别|别用|别把|别在|禁止|不允许|不得|避免|^别)/
const DECISION_CUE = /(?:统一|一律|默认|必须|约定|规则|规范|原则|标准|采用|使用|改成|改为|走|按|default|always|never)/i
const EN_CUE = /\b(?:from now on|going forward|remember(?:\s+that)?|please\s+remember|don't\s+forget|do not forget|always|never|prefer|i\s+(?:like|hate|usually|always|never|would rather)|we\s+(?:always|never|should|must)|our\s+(?:rule|convention|policy|standard)\s+is|default\s+to|by\s+default|make\s+sure\s+to)\b/i
const EN_QUESTION_START = /^(?:is|are|do|does|can|could|would|should|what|why|how|who|where|when)\b/i

function stripLeadingRemember(text) {
  return text.replace(/^(?:请|麻烦)?(?:你)?(?:帮我)?(?:记住|记一下|记下来|记得|别忘了|不要忘记)(?:这件事|这一点)?[：:，,\s]*/u, '')
}

function stripTrailingRemember(text) {
  return text.replace(/[，,\s]*(?:记住(?:这件事|这一点)?|记下来|别忘了)[。.!！]?$/u, '')
}

/**
 * Extract candidate memories from one user message. Only clauses with an
 * explicit memory/rule/preference cue are returned; questions, futility
 * phrases, credential-like text, fenced code and overly long clauses are
 * skipped. The caller still has to obtain user confirmation before approval.
 * @param {string} raw
 * @returns {Array<{ text: string, kind: string, reason: string, confidence: number }>}
 */
export function extractCandidateTexts(raw) {
  if (typeof raw !== 'string') return []
  let text = raw.normalize('NFKC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g, ' ')
  text = text.replace(/```[\s\S]*?```/g, ' ').replace(/https?:\/\/[^\s<>'"`]+/gi, ' ')
  const out = []
  const seen = new Set()
  for (const match of text.matchAll(SENTENCE)) {
    const rawClause = match[0].trim()
    if (!rawClause) continue
    if (QUESTION.test(rawClause) || INTERROGATIVE.test(rawClause)) continue
    if (SECRET_HINT.test(rawClause) || LONG_DIGITS.test(rawClause)) continue
    let clause = rawClause.replace(/[。！!；;，,]+$/u, '').replace(/\s+/g, ' ').trim()
    if (clause.length < 4 || clause.length > 300) continue

    const explicit = REMEMBER_CUE.test(clause)
    const future = FUTURE_CUE.test(clause) && FUTURE_ACTION_CUE.test(clause) && !FUTILITY_CUE.test(clause)
    const preference = PREFERENCE_CUE.test(clause)
    const rule = RULE_CUE.test(clause) && !FUTILITY_CUE.test(clause)
    const prohibit = PROHIBIT_CUE.test(clause)
    const english = EN_CUE.test(clause) && !EN_QUESTION_START.test(clause) && !FUTILITY_CUE.test(clause)
    if (!explicit && !future && !preference && !rule && !prohibit && !english) continue

    // Keep only the rule text, not the conversational "remember this" wrapper.
    clause = stripTrailingRemember(stripLeadingRemember(clause)).replace(/\s+/g, ' ').trim()
    if (clause.length < 4) continue
    if (clause.length > 240) clause = clause.slice(0, 239) + '…'

    let kind = 'preference'
    if (prohibit) kind = 'pitfall'
    else if (DECISION_CUE.test(clause) || rule || future) kind = 'decision'
    else if (preference) kind = 'preference'
    else if (explicit || english) kind = 'fact'

    let reason = 'agent-cue'
    let confidence = 0.62
    if (explicit) { reason = 'explicit-remember'; confidence = 0.9 }
    else if (preference) { reason = 'preference-statement'; confidence = 0.78 }
    else if (future) { reason = 'future-rule'; confidence = 0.72 }
    else if (rule) { reason = 'convention'; confidence = 0.68 }
    else if (english) { reason = 'english-cue'; confidence = 0.7 }
    else if (prohibit) { reason = 'prohibition'; confidence = 0.72 }

    const key = clause.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ text: clause, kind, reason, confidence })
    if (out.length >= 3) break
  }
  return out
}
