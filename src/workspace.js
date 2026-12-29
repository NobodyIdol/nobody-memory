/** Workspace path identity and plugin configuration helpers. */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'

/**
 * Resolve a directory to an absolute path when possible. The key folds case on
 * Windows, because DSH and users may spell the same drive letter differently.
 */
export function resolvePathInfo(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null
  let abs = path.resolve(raw.trim())
  try { abs = fs.realpathSync.native(abs) } catch { /* missing paths still key by their resolved spelling */ }
  if (abs.length > 1) abs = abs.replace(/[\\/]+$/, '')
  const keySource = process.platform === 'win32' ? abs.toLowerCase() : abs
  return {
    path: abs,
    pathKey: keySource,
    title: path.basename(abs) || abs,
    key: 'wsp-' + crypto.createHash('sha256').update(keySource).digest('hex').slice(0, 12),
  }
}

export function defaultDataDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  // Deliberately keep the pre-rename directory name: existing memories, topics
  // and entries continue to load after the plugin was renamed to Nobody-Memory.
  return path.join(home, 'lingshu-workspace-memory')
}

export const DEFAULTS = Object.freeze({
  learn: true,
  inject: true,
  bootstrap: true,
  minSessions: 2,
  injectChars: 1200,
  maxInjectedEntries: 8,
  maxInjectedTerms: 18,
  injectSubagents: false,
  dataDir: '',
  persistDebounceMs: 2000,
  maxBootstrapSessions: 40,
  maxBootstrapMessages: 5000,
  // Topic clustering & term quality (v0.2).
  extraStopwords: [],
  topicJoinThreshold: 0.10,
  topicMergeThreshold: 0.40,
  topicMinTerms: 4,
  maxGeneralTerms: 6,
  autoPropose: true,
  maxInjectedCandidates: 3,
  episodic: true,
  maxRecalledEpisodes: 2,
  episodeInjectChars: 900,
  decayHalfLifeDays: 30,
  // Autonomous memory (v0.8): evidence tiers, corrections, tombstones, sleep.
  autoConfirm: true,
  autoConsolidate: true,
  consolidateDelayMs: 1500,
  consolidateBatchSize: 20,
  consolidateAi: false,
  consolidateProvider: '',
  consolidateModel: '',
  consolidateTimeoutMs: 20000,
  tentativePruneDays: 45,
  // Periodic AI self-review (v0.9.0): off by default, weekly or monthly.
  reviewAi: false,
  reviewInterval: 'weekly',
  reviewProvider: '',
  reviewModel: '',
  reviewTimeoutMs: 30000,
})

export function resolveConfig(raw) {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    throw new Error('nobody-memory: config 必须是映射对象')
  }
  const config = { ...DEFAULTS, ...(raw || {}) }
  for (const key of ['learn', 'inject', 'bootstrap', 'injectSubagents', 'autoPropose', 'episodic', 'autoConfirm', 'autoConsolidate', 'consolidateAi', 'reviewAi']) {
    if (typeof config[key] !== 'boolean') throw new Error(`nobody-memory: ${key} 必须是布尔值`)
  }
  for (const key of ['minSessions', 'maxInjectedEntries', 'maxInjectedTerms', 'injectChars', 'persistDebounceMs', 'maxBootstrapSessions', 'maxBootstrapMessages']) {
    if (!Number.isInteger(config[key]) || config[key] < 1) throw new Error(`nobody-memory: ${key} 必须是正整数`)
  }
  config.minSessions = Math.min(50, config.minSessions)
  config.maxInjectedEntries = Math.min(40, config.maxInjectedEntries)
  config.maxInjectedTerms = Math.min(60, config.maxInjectedTerms)
  config.injectChars = Math.max(600, Math.min(6000, config.injectChars))
  config.persistDebounceMs = Math.max(200, Math.min(60000, config.persistDebounceMs))
  config.maxBootstrapSessions = Math.min(500, config.maxBootstrapSessions)
  config.maxBootstrapMessages = Math.min(50000, config.maxBootstrapMessages)
  if (typeof config.dataDir !== 'string') throw new Error('nobody-memory: dataDir 必须是字符串')
  if (!Array.isArray(config.extraStopwords) || config.extraStopwords.some((word) => typeof word !== 'string')) {
    throw new Error('nobody-memory: extraStopwords 必须是字符串数组')
  }
  const stopwords = []
  const seen = new Set()
  for (const raw of config.extraStopwords) {
    const word = raw.trim().toLowerCase()
    if (!word) continue
    if (word.length > 40) throw new Error('nobody-memory: extraStopwords 的单项不能超过 40 字符')
    if (!seen.has(word)) { seen.add(word); stopwords.push(word) }
    if (stopwords.length > 200) throw new Error('nobody-memory: extraStopwords 最多 200 项')
  }
  config.extraStopwords = stopwords
  for (const key of ['topicJoinThreshold', 'topicMergeThreshold']) {
    if (typeof config[key] !== 'number' || !Number.isFinite(config[key]) || config[key] <= 0 || config[key] >= 1) {
      throw new Error(`nobody-memory: ${key} 必须是 0 到 1 之间的小数`)
    }
  }
  if (config.topicJoinThreshold < 0.01 || config.topicMergeThreshold > 0.99) {
    throw new Error('nobody-memory: topicJoinThreshold 至少 0.01，topicMergeThreshold 至多 0.99')
  }
  if (config.topicMergeThreshold < config.topicJoinThreshold) {
    throw new Error('nobody-memory: topicMergeThreshold 不能小于 topicJoinThreshold')
  }
  for (const key of ['topicMinTerms', 'maxGeneralTerms']) {
    if (!Number.isInteger(config[key]) || config[key] < 1) throw new Error(`nobody-memory: ${key} 必须是正整数`)
  }
  if (config.topicMinTerms < 2) throw new Error('nobody-memory: topicMinTerms 至少为 2')
  config.topicMinTerms = Math.max(2, Math.min(50, config.topicMinTerms))
  config.maxGeneralTerms = Math.max(1, Math.min(30, config.maxGeneralTerms))
  if (!Number.isInteger(config.maxInjectedCandidates) || config.maxInjectedCandidates < 0) {
    throw new Error('nobody-memory: maxInjectedCandidates 必须是非负整数')
  }
  config.maxInjectedCandidates = Math.min(10, config.maxInjectedCandidates)
  if (!Number.isInteger(config.maxRecalledEpisodes) || config.maxRecalledEpisodes < 0) {
    throw new Error('nobody-memory: maxRecalledEpisodes 必须是非负整数')
  }
  config.maxRecalledEpisodes = Math.min(10, config.maxRecalledEpisodes)
  if (!Number.isInteger(config.episodeInjectChars) || config.episodeInjectChars < 0) {
    throw new Error('nobody-memory: episodeInjectChars 必须是非负整数')
  }
  config.episodeInjectChars = Math.min(3000, config.episodeInjectChars)
  if (!Number.isInteger(config.decayHalfLifeDays) || config.decayHalfLifeDays < 0) {
    throw new Error('nobody-memory: decayHalfLifeDays 必须是非负整数（0 表示关闭时间衰减）')
  }
  config.decayHalfLifeDays = Math.min(3650, config.decayHalfLifeDays)
  for (const key of ['consolidateDelayMs', 'consolidateBatchSize', 'consolidateTimeoutMs', 'tentativePruneDays', 'reviewTimeoutMs']) {
    if (!Number.isInteger(config[key]) || config[key] < 0) throw new Error(`nobody-memory: ${key} 必须是非负整数`)
  }
  config.consolidateDelayMs = Math.max(50, Math.min(60000, config.consolidateDelayMs))
  if (config.consolidateBatchSize < 1) throw new Error('nobody-memory: consolidateBatchSize 必须是正整数')
  config.consolidateBatchSize = Math.min(50, config.consolidateBatchSize)
  config.consolidateTimeoutMs = Math.max(1000, Math.min(120000, config.consolidateTimeoutMs))
  config.tentativePruneDays = Math.min(3650, config.tentativePruneDays)
  config.reviewTimeoutMs = Math.max(1000, Math.min(120000, config.reviewTimeoutMs))
  if (typeof config.reviewInterval !== 'string' || !['weekly', 'monthly'].includes(config.reviewInterval)) {
    throw new Error('nobody-memory: reviewInterval 必须是 weekly 或 monthly')
  }
  for (const key of ['consolidateProvider', 'consolidateModel', 'reviewProvider', 'reviewModel']) {
    if (typeof config[key] !== 'string') throw new Error(`nobody-memory: ${key} 必须是字符串`)
    config[key] = config[key].trim().slice(0, 200)
  }
  return config
}
