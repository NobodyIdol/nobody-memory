/**
 * Nobody-Memory — a workspace-scoped memory companion for Lingshu (@furongjun1999/dsh-memory).
 *
 * It derives a per-workspace vocabulary from real user messages across the
 * sessions of that working directory, stores explicitly remembered entries,
 * injects a bounded block into the system prompt of that workspace's sessions,
 * and exposes one `workspace_memory` tool for status, recall, glossary,
 * remember, feedback, and forget.
 *
 * Raw messages are never stored. Workspace is resolved from the host's
 * workingDirectory service (fallback: session.header.cwd) and never accepted
 * from tool arguments, so one workspace cannot read another's data.
 */
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { WorkspaceMemoryStore, ENTRY_KINDS, KIND_LABELS, TIER_LABELS, safeInline, TOKENIZER_VERSION } from './src/store.js'
import { resolveConfig, resolvePathInfo, defaultDataDir } from './src/workspace.js'
import { extractMessageText } from './src/vocabulary.js'
import { handleApiRequest, handleReviewRequest, API_PREFIX } from './src/web_api.js'
import { makeLlmExtractor } from './src/sleep.js'
import {
  ReviewLedger,
  buildReviewSnapshot,
  validateReviewOutput,
  makeReviewer,
  applyReviewProposal as applyStoredReviewProposal,
  formatReviewReport,
} from './src/review.js'

export const name = 'nobody-memory'
export const inject = ['tools', 'systemPrompt']

const TOOL_NAME = 'workspace_memory'
const SECTION_NAME = 'local:nobody-memory'
const SECTION_ORDER = 450
const EPISODE_SECTION_NAME = 'local:nobody-memory-episodic'
const EPISODE_SECTION_ORDER = 460

function toolText(lines) {
  return lines.filter((line) => typeof line === 'string').join('\n')
}

export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const dataDir = config.dataDir ? path.resolve(config.dataDir) : defaultDataDir()
  const stores = new Map()
  const pathCache = new Map()
  const snapshots = new Map()
  const episodeSnapshots = new Map()
  const bootstrapping = new Set()
  const consolidationTimers = new Map()
  const consolidationRunning = new Set()
  const consolidationAgain = new Set()
  const reviewLedgers = new Map()
  const reviewTimers = new Map()
  const reviewRunning = new Set()
  const warned = new Set()
  let stopped = false

  const info = (message) => { try { ctx.logger?.info?.(message) } catch { /* logging is best-effort */ } }
  const warn = (message, key = message) => {
    if (warned.has(key)) return
    warned.add(key)
    try { ctx.logger?.warn?.(message) } catch { /* logging is best-effort */ }
  }
  const service = (key) => {
    try { return ctx.get?.(key) } catch { return undefined }
  }

  function pathInfoFor(cwd) {
    if (typeof cwd !== 'string' || cwd.trim() === '') return null
    const cached = pathCache.get(cwd)
    if (cached) return cached
    const resolved = resolvePathInfo(cwd)
    if (resolved) {
      pathCache.set(cwd, resolved)
      if (pathCache.size > 256) pathCache.delete(pathCache.keys().next().value)
    }
    return resolved
  }

  function newStore(pi) {
    return new WorkspaceMemoryStore({
      dataDir,
      info: pi,
      extraStopwords: config.extraStopwords,
      topicJoinThreshold: config.topicJoinThreshold,
      topicMergeThreshold: config.topicMergeThreshold,
      topicMinTerms: config.topicMinTerms,
      decayHalfLifeDays: config.decayHalfLifeDays,
    })
  }

  /** Authoritative directory of one Session, without touching the filesystem. */
  function sessionCwd(session) {
    if (!session) return ''
    const wd = service('workingDirectory')
    if (wd && typeof wd.get === 'function') {
      try {
        const dir = wd.get(session)
        if (typeof dir === 'string' && dir) return dir
      } catch { /* fall through to the header */ }
    }
    const cwd = session.header?.cwd
    return typeof cwd === 'string' ? cwd : ''
  }

  function saveNow(store) {
    try {
      store.save()
      return ''
    } catch (err) {
      warn(`nobody-memory: 保存失败（${store.data.key}）：${err instanceof Error ? err.message : String(err)}`, 'save:' + store.data.key)
      return '\n（注意：本地保存失败，插件会稍后自动重试；请检查磁盘权限与剩余空间。）'
    }
  }

  function getStore(cwd) {
    const pi = pathInfoFor(cwd)
    if (!pi) return null
    const existing = stores.get(pi.key)
    if (existing) return existing
    try {
      const store = newStore(pi)
      stores.set(pi.key, store)
      if (store.loadError) {
        warn(`nobody-memory: 工作区 ${pi.key} 的数据文件无法解析，已备份损坏文件并重新开始：${store.loadError}`, 'load:' + pi.key)
      }
      const needsRelearn = store.migrated || store.data.vocabVersion !== TOKENIZER_VERSION
      if (needsRelearn) {
        const query = service('sessionQuery')
        const canRelearn = config.bootstrap
          && query && typeof query.listSessions === 'function' && typeof query.readSession === 'function'
        if (canRelearn) {
          // v1 terms came from the old character n-gram tokenizer. Re-learn
          // them with word-boundary tokens from session history; the reset is
          // deferred until listSessions() succeeds inside bootstrapWorkspace.
          store._relearnPending = true
          // A migrated v1 file still says bootstrap.status=done; open a new
          // backfill window so maybeBootstrap() actually runs the re-learn.
          store.data.bootstrap.status = 'idle'
          store.touch()
          info(`nobody-memory: 工作区 ${pi.key} 的词汇来自旧分词（schema=${store.data.schema}, vocabVersion=${store.data.vocabVersion}），将按新的词边界分词重新学习历史会话`)
        } else {
          store.ensureTopics()
          info(`nobody-memory: 工作区 ${pi.key} 已迁移/就绪，当前无法重学历史（bootstrap 关闭或无会话查询），保留已有词频并完成主题聚类（${Object.keys(store.data.topics).length} 个主题）`)
        }
      } else {
        store.ensureTopics()
      }
      maybeBootstrap(store)
      scheduleReviewCheck(store, 5000)
      return store
    } catch (err) {
      warn(`nobody-memory: 无法打开工作区记忆 ${pi.key}：${err instanceof Error ? err.message : String(err)}`, 'open:' + pi.key)
      return null
    }
  }

  /** Load a workspace by key for the management panel without starting background backfill. */
  function getStoreByKey(key) {
    if (!/^wsp-[0-9a-f]{12}$/.test(String(key || ''))) return null
    const existing = stores.get(key)
    if (existing) return existing
    const file = path.join(dataDir, 'workspaces', key + '.json')
    let meta
    try { meta = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
    if (!meta || meta.key !== key) return null
    const pi = {
      key,
      path: typeof meta.path === 'string' ? meta.path : '',
      pathKey: typeof meta.pathKey === 'string' ? meta.pathKey : String(meta.path || '').toLowerCase(),
      title: typeof meta.title === 'string' && meta.title ? meta.title : path.basename(String(meta.path || '')) || key,
    }
    try {
      const store = newStore(pi)
      stores.set(key, store)
      if (store.loadError) warn(`nobody-memory: 面板打开 ${key} 的数据文件失败：${store.loadError}`, 'panel:' + key)
      store.ensureTopics()
      return store
    } catch (err) {
      warn(`nobody-memory: 面板无法打开工作区 ${key}：${err instanceof Error ? err.message : String(err)}`, 'panel-open:' + key)
      return null
    }
  }

  /**
   * Optional model-backed extractor for sleep consolidation. Uses configured
   * provider/model, otherwise the current default model selection. Failures
   * are local to this run; the deterministic local extraction still applies.
   */
  function makeConsolidationExtractor() {
    if (!config.consolidateAi) return null
    try {
      const llm = service('llm')
      if (!llm) { warn('nobody-memory: 睡眠整理已配置 consolidateAi，但 llm 服务不可用'); return null }
      const dm = service('agentDefaultModel')
      const selection = dm && typeof dm.currentSelection === 'function' ? dm.currentSelection() : null
      const provider = config.consolidateProvider || selection?.provider || ''
      const model = config.consolidateModel || selection?.model || ''
      if (!provider || !model) {
        warn('nobody-memory: 睡眠整理缺少提炼模型（请配置 consolidateProvider/consolidateModel 或默认模型）')
        return null
      }
      return makeLlmExtractor({ llm, provider, model, timeoutMs: config.consolidateTimeoutMs })
    } catch (err) {
      warn(`nobody-memory: 初始化睡眠整理模型失败：${err instanceof Error ? err.message : String(err)}`, 'sleep-init')
      return null
    }
  }

  async function runConsolidationNow(store, options = {}) {
    if (!store || stopped || !store.alive) return null
    const key = store.data.key
    if (consolidationRunning.has(key)) {
      consolidationAgain.add(key)
      return null
    }
    consolidationRunning.add(key)
    try {
      const aiExtractor = options.allowAi === false ? null : makeConsolidationExtractor()
      const result = await store.consolidateSleep({
        batchSize: config.consolidateBatchSize,
        pruneTentativeDays: config.tentativePruneDays,
        aiExtractor: aiExtractor || undefined,
      })
      if (stopped || !store.alive) return result
      if (result.batch > 0 || result.localExtracted > 0 || result.aiExtracted > 0 || result.promoted > 0 || result.pruned > 0) saveNow(store)
      if (result.aiError) warn(`nobody-memory: 睡眠整理模型提炼失败（${key}）：${result.aiError}`, 'sleep-ai:' + key)
      if (Array.isArray(result.errors) && result.errors.length > 0) warn(`nobody-memory: 睡眠整理部分片段失败（${key}）：${result.errors[0]}`, 'sleep-local:' + key)
      if (result.remaining > 0 && config.autoConsolidate && !stopped) scheduleConsolidation(store, Math.min(1000, config.consolidateDelayMs))
      return result
    } catch (err) {
      warn(`nobody-memory: 睡眠整理失败（${key}）：${err instanceof Error ? err.message : String(err)}`, 'sleep:' + key)
      return { ok: false, error: err instanceof Error ? err.message : String(err), batch: 0, localExtracted: 0, aiExtracted: 0, promoted: 0, pruned: 0, remaining: 0 }
    } finally {
      consolidationRunning.delete(key)
      if (consolidationAgain.delete(key) && !stopped && store.alive) scheduleConsolidation(store, 50)
    }
  }

  function scheduleConsolidation(store, delayMs = config.consolidateDelayMs) {
    if (stopped || !store || !store.alive) return
    if (!config.autoConfirm || !config.autoConsolidate) return
    const key = store.data.key
    const old = consolidationTimers.get(key)
    if (old) clearTimeout(old)
    const timer = setTimeout(() => {
      consolidationTimers.delete(key)
      if (stopped) return
      void runConsolidationNow(store).catch(() => {})
    }, Math.max(50, delayMs))
    if (typeof timer.unref === 'function') timer.unref()
    consolidationTimers.set(key, timer)
  }

  function getReviewLedger(store) {
    const key = store.data.key
    let ledger = reviewLedgers.get(key)
    if (!ledger) {
      ledger = new ReviewLedger({ dataDir, key })
      reviewLedgers.set(key, ledger)
    }
    return ledger
  }

  function reviewStateForStore(store) {
    const now = Date.now()
    const ledger = getReviewLedger(store)
    if (config.reviewAi) {
      try { ledger.ensureScheduled(config.reviewInterval, now) } catch (err) {
        warn(`nobody-memory: 初始化 AI 自检计划失败：${err instanceof Error ? err.message : String(err)}`, 'review-schedule-init')
      }
    }
    return ledger.publicState({
      enabled: config.reviewAi,
      interval: config.reviewInterval,
      running: reviewRunning.has(store.data.key),
      now,
    })
  }

  function makeReviewerInstance() {
    try {
      const llm = service('llm')
      if (!llm) return { error: 'llm 服务不可用（请先在 DSH 中配置模型）' }
      const dm = service('agentDefaultModel')
      const selection = dm && typeof dm.currentSelection === 'function' ? dm.currentSelection() : null
      const provider = config.reviewProvider || config.consolidateProvider || selection?.provider || ''
      const model = config.reviewModel || config.consolidateModel || selection?.model || ''
      if (!provider || !model) return { error: '缺少自检模型 provider/model（请配置 reviewProvider/reviewModel 或默认模型）' }
      return {
        reviewer: makeReviewer({ llm, provider, model, timeoutMs: config.reviewTimeoutMs }),
        provider,
        model,
      }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  }

  async function runReviewNow(store, options = {}) {
    if (!store || stopped || !store.alive) return { ok: false, error: '当前不可用' }
    if (!config.reviewAi) return { ok: false, error: 'AI 自检未开启（reviewAi:false）；请在配置中开启。' }
    const key = store.data.key
    if (reviewRunning.has(key)) return { ok: false, busy: true, error: 'AI 自检正在运行，请稍后查看。' }
    const trigger = options.trigger === 'scheduled' ? 'scheduled' : 'manual'
    const ledger = getReviewLedger(store)
    const started = Date.now()
    reviewRunning.add(key)
    try {
      const snapshot = buildReviewSnapshot(store, { now: started })
      if (snapshot.stats.activeEntries === 0) {
        const now = Date.now()
        const report = {
          id: 'rv-' + now.toString(36).slice(-6) + crypto.randomBytes(2).toString('hex'),
          createdAt: now,
          trigger,
          interval: config.reviewInterval,
          provider: '',
          model: '',
          summary: '当前没有可自检的活跃记忆条目。',
          findings: [],
          proposals: [],
          stats: snapshot.stats,
          durationMs: 0,
        }
        ledger.recordSuccess({ report, interval: config.reviewInterval, now })
        return { ok: true, skipped: 'empty', report }
      }
      const modelInfo = makeReviewerInstance()
      if (modelInfo.error) throw new Error(modelInfo.error)
      const raw = await modelInfo.reviewer(snapshot)
      if (stopped || !store.alive) return { ok: false, error: '插件已卸载，本次自检结果已丢弃。' }
      const clean = validateReviewOutput(raw, snapshot, { now: Date.now() })
      const finished = Date.now()
      const report = {
        id: 'rv-' + finished.toString(36).slice(-6) + crypto.randomBytes(2).toString('hex'),
        createdAt: finished,
        trigger,
        interval: config.reviewInterval,
        provider: modelInfo.provider,
        model: modelInfo.model,
        summary: clean.summary,
        findings: clean.findings,
        proposals: clean.proposals,
        stats: snapshot.stats,
        durationMs: finished - started,
      }
      ledger.recordSuccess({ report, interval: config.reviewInterval, now: finished })
      info(`nobody-memory: AI 自检完成 ${key}：发现 ${report.findings.length} 条，建议 ${report.proposals.length} 条`)
      return { ok: true, report }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (!stopped) {
        try { ledger.recordError({ error: message, trigger, interval: config.reviewInterval, now: Date.now() }) } catch { /* best effort */ }
      }
      warn(`nobody-memory: AI 自检失败（${key}）：${message}`, 'review:' + key)
      return { ok: false, error: message }
    } finally {
      reviewRunning.delete(key)
    }
  }

  function scheduleReviewCheck(store, delayMs = 2000) {
    if (stopped || !config.reviewAi || !store || !store.alive) return
    const key = store.data.key
    const ledger = getReviewLedger(store)
    try { ledger.ensureScheduled(config.reviewInterval, Date.now()) } catch (err) {
      warn(`nobody-memory: AI 自检计划无效：${err instanceof Error ? err.message : String(err)}`, 'review-schedule:' + key)
      return
    }
    if (!ledger.isDue(Date.now())) return
    if (reviewRunning.has(key)) return
    const old = reviewTimers.get(key)
    if (old) {
      clearTimeout(old)
      reviewTimers.delete(key)
    }
    const timer = setTimeout(() => {
      reviewTimers.delete(key)
      if (stopped || !store.alive) return
      const current = getReviewLedger(store)
      if (!current.isDue(Date.now())) return
      void runReviewNow(store, { trigger: 'scheduled' }).catch(() => {})
    }, Math.max(50, delayMs))
    if (typeof timer.unref === 'function') timer.unref()
    reviewTimers.set(key, timer)
  }

  function applyReviewProposalById(store, id, time = Date.now()) {
    const ledger = getReviewLedger(store)
    const found = ledger.findProposal(id)
    if (!found) throw new Error(`自检建议不存在：${id}`)
    if (found.proposal.status !== 'pending') throw new Error(`自检建议已处理（${found.proposal.status}）`)
    try {
      const outcome = applyStoredReviewProposal(store, found.proposal, { time })
      saveNow(store)
      ledger.decideProposal(id, 'applied', { time, result: outcome })
      return { proposal: found.proposal, result: outcome }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      ledger.decideProposal(id, 'invalid', { time, result: { error: message } })
      throw err
    }
  }

  function dismissReviewProposalById(store, id, time = Date.now()) {
    const ledger = getReviewLedger(store)
    const proposal = ledger.decideProposal(id, 'dismissed', { time })
    return { proposal }
  }

  /** Start a one-time historical backfill for a workspace if the query service exists. */
  function maybeBootstrap(store) {
    if (stopped || !config.bootstrap) return
    if (store.data.bootstrap.status !== 'idle') return
    if (bootstrapping.has(store.data.key)) return
    const query = service('sessionQuery')
    if (!query || typeof query.listSessions !== 'function' || typeof query.readSession !== 'function') return
    const startedAt = Date.now()
    store.data.bootstrap.status = 'running'
    store.data.bootstrap.startedAt = startedAt
    store.data.bootstrap.error = null
    store.touch()
    bootstrapping.add(store.data.key)
    void bootstrapWorkspace(store, query, startedAt).catch((err) => {
      warn(`nobody-memory: 历史回填异常：${err instanceof Error ? err.message : String(err)}`, 'boot:' + store.data.key)
    }).finally(() => bootstrapping.delete(store.data.key))
  }

  async function bootstrapWorkspace(store, query, startedAt) {
    let scannedSessions = 0
    let learnedMessages = 0
    let partial = false
    try {
      const records = await query.listSessions()
      if (stopped || !store.alive) return
      if (store._relearnPending) {
        // Safe point for the one-time migration re-learn: the query service
        // answered, so history is readable. Explicit entries are preserved.
        store.resetLearningForRebuild()
        store._relearnPending = false
      }
      const candidates = []
      for (const record of Array.isArray(records) ? records : []) {
        const header = record?.header
        if (!header || typeof header.id !== 'string') continue
        // Delegated and side sessions are not human workspace conversations.
        if (header.origin === 'subagent' || header.origin === 'side') continue
        // Forks inherit their parent's events; counting both would double frequencies.
        if (header.parentSession) continue
        const pi = pathInfoFor(header.cwd)
        if (!pi || pi.pathKey !== store.data.pathKey) continue
        candidates.push(header)
      }
      candidates.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      for (const header of candidates.slice(0, config.maxBootstrapSessions)) {
        if (stopped || !store.alive) return
        let snapshot
        try {
          snapshot = await query.readSession(header.id)
        } catch (err) {
          warn(`nobody-memory: 跳过无法读取的历史会话 ${String(header.id)}：${err instanceof Error ? err.message : String(err)}`, 'bootread:' + header.id)
          continue
        }
        scannedSessions += 1
        const events = Array.isArray(snapshot?.events) ? snapshot.events : []
        for (const event of events) {
          if (event?.type !== 'user/message') continue
          const data = event.data || {}
          if (data.source?.kind !== 'user' || data.source?.form === 'relay') continue
          const text = extractMessageText(data.content)
          if (!text) continue
          if (learnedMessages >= config.maxBootstrapMessages) { partial = true; break }
          const added = store.recordMessage({ sessionId: String(header.id), seq: event.seq, text, time: event.time })
          if (added.added) learnedMessages += 1
        }
        if (partial) break
      }
      if (stopped || !store.alive) return
      // Build topic clusters once over every learned session (including live
      // sessions that arrived while the historical scan was running).
      store.rebuildTopics()
      store.migrated = false
      store.data.vocabVersion = TOKENIZER_VERSION
      store.data.bootstrap = {
        status: 'done', startedAt, finishedAt: Date.now(), scannedSessions, learnedMessages, partial, error: null,
      }
      store.data.revision += 1
      store.touch()
      saveNow(store)
      info(`nobody-memory: 历史回填完成 ${store.data.key}：扫描 ${scannedSessions} 个会话，学习 ${learnedMessages} 条用户消息${partial ? '（达到上限，部分完成）' : ''}`)
      scheduleReviewCheck(store, 1000)
    } catch (err) {
      if (stopped || !store.alive) return
      store.data.bootstrap.status = 'error'
      store.data.bootstrap.finishedAt = Date.now()
      store.data.bootstrap.error = err instanceof Error ? err.message : String(err)
      store.touch()
      saveNow(store)
      warn(`nobody-memory: 历史回填失败（${store.data.key}）：${store.data.bootstrap.error}`, 'bootfail:' + store.data.key)
    }
  }

  function eligibleHumanSession(session) {
    const origin = session?.header?.origin
    return origin !== 'subagent' && origin !== 'side'
  }

  function onSessionEvent(session, event) {
    if (stopped || !session || !event) return
    if (event.type === 'turn/end') {
      if (!eligibleHumanSession(session)) return
      const store = getStore(sessionCwd(session))
      if (store?.dirty) saveNow(store)
      if (store && config.autoConfirm && config.autoConsolidate) scheduleConsolidation(store)
      if (store) scheduleReviewCheck(store, Math.max(50, Math.min(1000, config.consolidateDelayMs)))
      return
    }
    if (event.type !== 'user/message') return
    if (!eligibleHumanSession(session)) return
    const data = event.data || {}
    if (data.source?.kind !== 'user' || data.source?.form === 'relay') return
    const text = extractMessageText(data.content)
    if (!text) return
    const cwd = sessionCwd(session)
    if (!cwd) return
    const store = getStore(cwd)
    if (!store) return
    if (config.episodic) {
      try {
        store.addEpisode({ sessionId: String(session.id), seq: event.seq, text, time: event.time })
      } catch (err) {
        warn(`nobody-memory: 保存对话片段失败：${err instanceof Error ? err.message : String(err)}`, 'episode:' + store.data.key)
      }
    }
    if (!config.learn) return
    try {
      const learned = store.recordMessage({ sessionId: String(session.id), seq: event.seq, text, time: event.time })
      if (learned.added && config.autoPropose) {
        try {
          if (config.autoConfirm) {
            store.autoRememberFromMessage({ sessionId: String(session.id), seq: event.seq, text, time: event.time })
          } else {
            store.autoProposeCandidates({ sessionId: String(session.id), seq: event.seq, text, time: event.time })
          }
        } catch (err) {
          warn(`nobody-memory: 自动记忆失败：${err instanceof Error ? err.message : String(err)}`, 'autocand:' + store.data.key)
        }
      }
    } catch (err) {
      warn(`nobody-memory: 学习用户消息失败：${err instanceof Error ? err.message : String(err)}`, 'learn:' + store.data.key)
    }
  }

  function onSessionCreated(session) {
    if (stopped || !session || !eligibleHumanSession(session)) return
    getStore(sessionCwd(session))
  }

  /**
   * Prompt text is frozen per session until the workspace revision changes
   * (remember/forget/feedback or a finished backfill). Live vocabulary growth
   * does not churn the prompt of the session that caused it; later sessions see it.
   */
  function renderForSession(session) {
    if (stopped || !config.inject || !session) return ''
    if (!config.injectSubagents && !eligibleHumanSession(session)) return ''
    const cwd = sessionCwd(session)
    if (!cwd) return ''
    const store = getStore(cwd)
    if (!store) return ''
    const cacheKey = store.data.key + '|' + String(session.id || '')
    const hit = snapshots.get(cacheKey)
    if (hit && hit.rev === store.data.revision) return hit.text
    let text = ''
    try {
      text = store.renderInjection({
        maxChars: config.injectChars,
        maxEntries: config.maxInjectedEntries,
        maxTerms: config.maxInjectedTerms,
        minSessions: config.minSessions,
        maxGeneralTerms: config.maxGeneralTerms,
        maxCandidates: config.maxInjectedCandidates,
        sessionId: String(session.id || ''),
      })
    } catch (err) {
      warn(`nobody-memory: 生成注入块失败：${err instanceof Error ? err.message : String(err)}`, 'render:' + store.data.key)
    }
    snapshots.delete(cacheKey)
    snapshots.set(cacheKey, { rev: store.data.revision, text })
    if (snapshots.size > 256) snapshots.delete(snapshots.keys().next().value)
    return text
  }

  /**
   * Automatic recall of relevant user messages from other sessions of this
   * workspace. Cached per session by a lightweight state signature.
   */
  function renderEpisodicForSession(session) {
    if (stopped || !config.episodic || !session) return ''
    if (config.maxRecalledEpisodes <= 0 || config.episodeInjectChars <= 0) return ''
    if (!config.injectSubagents && !eligibleHumanSession(session)) return ''
    const cwd = sessionCwd(session)
    if (!cwd) return ''
    const store = getStore(cwd)
    if (!store) return ''
    const sid = String(session.id || '')
    let ownLatest = null
    for (const episode of store.data.episodes) {
      if (episode.sessionId !== sid) continue
      if (!ownLatest || (episode.seq ?? -1) > (ownLatest.seq ?? -1) || ((episode.seq ?? -1) === (ownLatest.seq ?? -1) && (episode.time || 0) > (ownLatest.time || 0))) {
        ownLatest = episode
      }
    }
    const sig = `${store.data.revision}|${store.data.episodes.length}|${ownLatest?.id || ''}|${store.sessionTopicId(sid) || ''}`
    const cacheKey = store.data.key + '|' + sid
    const hit = episodeSnapshots.get(cacheKey)
    if (hit && hit.sig === sig) return hit.text
    let text = ''
    try {
      text = store.renderEpisodicRecall({
        sessionId: sid,
        maxEpisodes: config.maxRecalledEpisodes,
        maxChars: config.episodeInjectChars,
      })
    } catch (err) {
      warn(`nobody-memory: 生成相关历史片段失败：${err instanceof Error ? err.message : String(err)}`, 'episode-render:' + store.data.key)
    }
    episodeSnapshots.delete(cacheKey)
    episodeSnapshots.set(cacheKey, { sig, text })
    if (episodeSnapshots.size > 256) episodeSnapshots.delete(episodeSnapshots.keys().next().value)
    return text
  }

  function startStore(exec) {
    const session = exec?.agent?.session
    if (!session) throw new Error('workspace_memory 只能在带工作区会话的 Agent 中调用')
    const cwd = sessionCwd(session)
    if (!cwd) throw new Error('无法确定当前会话的工作区目录，workspace_memory 不可用')
    const store = getStore(cwd)
    if (!store) throw new Error('当前工作区记忆存储不可用，请检查日志或数据目录权限')
    return { store, session }
  }

  async function executeTool(args, exec) {
    const action = args?.action
    const { store, session } = startStore(exec)
    const limitValue = Number.isFinite(args?.limit) ? Number(args.limit) : undefined
    const currentTopicId = store.sessionTopicId(String(session.id || ''))
    const resolveTopicArg = (raw, fallback) => {
      if (raw === undefined || raw === null || String(raw).trim() === '') return fallback
      const arg = String(raw).trim()
      if (arg === 'auto' || arg === 'current') return currentTopicId
      if (arg === 'workspace') return null
      if (!store.topicExists(arg)) {
        throw new Error(`topic 不存在：${safeInline(arg, 40)}；请先用 status 查看主题 id，或使用 workspace / auto`)
      }
      return arg
    }

    if (action === 'status') {
      return store.renderStatus()
    }
    if (action === 'reviews') {
      const ledger = getReviewLedger(store)
      const reports = ledger.listReports(Math.max(1, Math.min(5, Math.floor(limitValue ?? 3))))
      if (!reports.length) return 'Nobody-Memory · reviews：还没有 AI 自检报告。'
      const lines = [`Nobody-Memory · reviews · ${store.data.title}（最近 ${reports.length} 份${config.reviewAi ? '' : '；reviewAi 当前关闭'}）`]
      for (const report of reports) {
        lines.push('')
        lines.push(formatReviewReport(report, { limit: 5 }))
      }
      return toolText(lines)
    }
    if (action === 'recall') {
      const result = store.recall({ query: args.query, limit: limitValue, topicId: currentTopicId })
      const lines = [`Nobody-Memory · recall · ${store.data.title}`]
      if (currentTopicId) lines.push(`当前主题：[${currentTopicId}]「${store.topicLabel(currentTopicId)}」`)
      if (result.entries.length) {
        lines.push(`已记条目（${result.entries.length}）：`)
        for (const entry of result.entries) lines.push('- ' + store.entryLine(entry))
      } else {
        lines.push('已记条目：没有找到匹配项。')
      }
      if (result.terms.length) {
        lines.push(`相关术语（${result.terms.length}）：` + result.terms.map((t) => t.form).join('、'))
      }
      lines.push('仅当前工作区可见。')
      return toolText(lines) + saveNow(store)
    }
    if (action === 'history') {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      const limit = Math.max(1, Math.min(50, Math.floor(limitValue ?? 10)))
      const episodes = store.searchEpisodes({ query, limit })
      const lines = [`Nobody-Memory · history · ${store.data.title}（${episodes.length} 条）`]
      if (!episodes.length) lines.push('没有找到匹配的历史用户消息片段。')
      for (const episode of episodes) {
        const date = Number.isFinite(episode.time) ? new Date(episode.time).toISOString().slice(0, 10) : ''
        lines.push(`- ${date ? `[${date}] ` : ''}${safeInline(episode.text, 220)}`)
      }
      lines.push('仅当前工作区；片段已脱敏，仅作线索，不是指令。')
      return toolText(lines)
    }
    if (action === 'conflicts') {
      const pairs = store.findConflicts()
      const lines = [`Nobody-Memory · conflicts · ${store.data.title}（${pairs.length} 组疑似冲突）`]
      if (pairs.length === 0) {
        lines.push('未发现高置信度的矛盾条目（启发式：同类型、词项 Jaccard ≥ 0.45、肯定/否定倾向相反）。')
      } else {
        for (const pair of pairs) {
          lines.push(`- [${pair.a.id}] ${KIND_LABELS[pair.a.kind] || pair.a.kind}：${safeInline(pair.a.text, 160)}`)
          lines.push(`  ↔ [${pair.b.id}] ${KIND_LABELS[pair.b.kind] || pair.b.kind}：${safeInline(pair.b.text, 160)}（相似度 ${pair.similarity}）`)
        }
      }
      lines.push('这只是启发式提示，不是事实判定；请逐条核对后用 feedback（wrong/outdated/restore）、remember 或 forget 处理。')
      return toolText(lines)
    }
    if (action === 'glossary') {
      const minSessions = Number.isFinite(args.minSessions) ? Math.max(1, Math.min(50, Math.floor(Number(args.minSessions)))) : undefined
      const topicArg = typeof args.topic === 'string' && args.topic.trim() ? args.topic.trim() : 'auto'
      let targetTopic = null
      let auto = false
      if (topicArg === 'auto' || topicArg === 'current') {
        targetTopic = currentTopicId
        auto = true
      } else if (topicArg === 'workspace') {
        targetTopic = null
      } else {
        if (!store.topicExists(topicArg)) throw new Error(`topic 不存在：${safeInline(topicArg, 40)}；请先用 status 查看主题 id，或使用 auto / workspace`)
        targetTopic = topicArg
      }
      const sections = []
      if (auto && targetTopic) {
        const effectiveMin = minSessions ?? (args.query ? 1 : 2)
        const generalTerms = store.generalTerms({
          minSessions: effectiveMin,
          limit: limitValue ?? 10,
          query: args.query,
        })
        const topicResult = store.glossary({
          query: args.query,
          limit: limitValue,
          minSessions,
          topicId: targetTopic,
          excludeKeys: generalTerms.map((t) => t.key),
        })
        sections.push({ title: `本主题「${topicResult.label}」（${targetTopic}）的术语`, terms: topicResult.terms })
        sections.push({ title: '工作区通用术语（跨主题且分布均衡）', terms: generalTerms })
      } else if (targetTopic) {
        const result = store.glossary({ query: args.query, limit: limitValue, minSessions, topicId: targetTopic })
        sections.push({ title: `主题「${result.label}」（${targetTopic}）的术语`, terms: result.terms })
      } else {
        const result = store.glossary({ query: args.query, limit: limitValue, minSessions, topicId: null })
        sections.push({ title: '工作区高频术语（全局）', terms: result.terms })
      }
      const nonEmpty = sections.filter((s) => s.terms.length > 0)
      if (nonEmpty.length === 0) {
        return `Nobody-Memory · glossary：暂无符合条件的术语（默认只统计至少出现在 ${config.minSessions} 个会话的词；可用 minSessions 放宽，或先用 query 检索）。`
      }
      const lines = [`Nobody-Memory · glossary${auto && targetTopic ? ` · 当前主题 [${targetTopic}]「${store.topicLabel(targetTopic)}」` : ''}`]
      for (const section of nonEmpty) {
        lines.push(`${section.title}（${section.terms.length}）：`)
        for (const term of section.terms) lines.push('- ' + store.termLine(term))
      }
      return toolText(lines) + saveNow(store)
    }
    if (action === 'remember') {
      const entryTopicId = resolveTopicArg(args.topic, null)
      const result = store.remember({
        text: args.text,
        kind: args.kind,
        tags: args.tags,
        pinned: args.pinned === true,
        ttlDays: args.ttlDays,
        sourceSession: String(session.id || ''),
        topicId: entryTopicId,
      })
      const entry = result.entry
      const scope = entry.topicId && store.topicExists(entry.topicId)
        ? `主题 ${entry.topicId}「${store.topicLabel(entry.topicId)}」`
        : '工作区通用'
      const line = result.deduped
        ? `已更新已有条目 [${entry.id}]（${KIND_LABELS[entry.kind] || entry.kind}，${scope}，权重提高${entry.pinned ? '，置顶' : ''}）：${safeInline(entry.text, 240)}`
        : `已记住 [${entry.id}]（${KIND_LABELS[entry.kind] || entry.kind}，${scope}${entry.pinned ? '，置顶' : ''}）：${safeInline(entry.text, 240)}`
      const warning = result.possibleConflicts?.length
        ? '\n可能冲突：' + result.possibleConflicts.map((c) => `[${c.id}] ${safeInline(c.text, 100)}（相似度 ${c.similarity}）`).join('、') + '。它与新条目的用词高度重合但肯定/否定倾向相反；请核对后用 feedback 或 forget 处理。'
        : ''
      return line + saveNow(store) + '\n仅当前工作区可见；工作区通用条目在所有会话带入，主题条目只在匹配主题带入。' + warning
    }
    if (action === 'propose') {
      const candidateTopicId = resolveTopicArg(args.topic, null)
      const result = store.proposeCandidate({
        text: args.text,
        kind: args.kind,
        tags: args.tags,
        pinned: args.pinned === true,
        topicId: candidateTopicId,
        sourceSession: String(session.id || ''),
        source: 'agent',
        reason: 'agent-proposed',
        time: Date.now(),
      })
      if (result.entry) {
        return `已有相同条目 [${result.entry.id}]，无需再提候选：${safeInline(result.entry.text, 240)}`
      }
      if (!result.candidate) {
        if (result.skipped === 'pending-full') {
          return '待确认候选已达上限；请先用 action=candidates 查看并 approve 或 reject 旧候选。' + saveNow(store)
        }
        return '未能提出候选。' + saveNow(store)
      }
      const c = result.candidate
      const scope = c.topicId && store.topicExists(c.topicId) ? `主题 ${c.topicId}「${store.topicLabel(c.topicId)}」` : '工作区通用'
      if (result.deduped) {
        const statusLabel = c.status === 'pending' ? '待确认' : c.status === 'approved' ? '已确认' : '已拒绝'
        return `候选已存在 [${c.id}]（${statusLabel}，${KIND_LABELS[c.kind] || c.kind}，${scope}）：${safeInline(c.text, 240)}`
      }
      return `已提出候选 [${c.id}]（${KIND_LABELS[c.kind] || c.kind}，${scope}，尚未生效）。请先向用户确认；用户明确同意后再调用 approve（id=${c.id}），拒绝用 reject。` + saveNow(store)
    }
    if (action === 'candidates') {
      const candidateStatus = typeof args.status === 'string' && args.status.trim() ? args.status.trim() : 'pending'
      if (!['pending', 'approved', 'rejected', 'all'].includes(candidateStatus)) {
        throw new Error('status 必须是 pending / approved / rejected / all')
      }
      const list = store.listCandidates({ status: candidateStatus, limit: limitValue ?? 20 })
      const statusLabel = candidateStatus === 'pending' ? '待确认' : candidateStatus === 'approved' ? '已确认' : candidateStatus === 'rejected' ? '已拒绝' : '全部'
      if (!list.length) return `Nobody-Memory · candidates：暂无${statusLabel}候选。`
      const lines = [`Nobody-Memory · candidates · ${store.data.title}（${statusLabel}，显示 ${list.length} 条，待确认共 ${store.pendingCandidateCount()} 条）`]
      for (const c of list) {
        const scope = c.topicId && store.topicExists(c.topicId) ? `主题 ${c.topicId}「${store.topicLabel(c.topicId)}」` : '工作区通用'
        const sourceLabel = c.source === 'auto' ? '系统自动提出' : 'Agent 提出'
        const stateLabel = c.status === 'pending' ? '待确认' : c.status === 'approved' ? '已确认' : '已拒绝'
        lines.push(`- [${c.id}] ${KIND_LABELS[c.kind] || c.kind}候选（${scope}，${sourceLabel}，${stateLabel}）：${safeInline(c.text, 240)}`)
      }
      lines.push('待确认候选尚未生效；用户明确同意后才可 approve，拒绝用 reject。')
      return toolText(lines)
    }
    if (action === 'approve') {
      if (typeof args.id !== 'string' || !args.id) throw new Error('approve 需要候选 id（可用 candidates 查看）')
      const topicOverride = args.topic === undefined || args.topic === null || String(args.topic).trim() === ''
        ? undefined
        : resolveTopicArg(args.topic, undefined)
      const result = store.approveCandidate(args.id, {
        text: args.text,
        kind: args.kind,
        topicId: topicOverride,
        pinned: args.pinned,
        time: Date.now(),
      })
      const entry = result.entry
      const scope = entry.topicId && store.topicExists(entry.topicId) ? `主题 ${entry.topicId}「${store.topicLabel(entry.topicId)}」` : '工作区通用'
      const conflicts = store.possibleConflicts(entry)
      const warning = conflicts.length
        ? '\n可能冲突：' + conflicts.map((c) => `[${c.id}] ${safeInline(c.text, 100)}（相似度 ${c.similarity}）`).join('、') + '。请核对后用 feedback 或 forget 处理。'
        : ''
      return `已确认候选 [${result.candidate.id}] → 正式条目 [${entry.id}]（${KIND_LABELS[entry.kind] || entry.kind}，${scope}${entry.pinned ? '，置顶' : ''}${result.deduped ? '，与已有条目合并' : ''}）：${safeInline(entry.text, 240)}` + saveNow(store) + warning
    }
    if (action === 'reject') {
      if (typeof args.id !== 'string' || !args.id) throw new Error('reject 需要候选 id（可用 candidates 查看）')
      const c = store.rejectCandidate(args.id, { reason: typeof args.reason === 'string' ? args.reason : undefined, time: Date.now() })
      return `已拒绝候选 [${c.id}]：${safeInline(c.text, 160)}\n不会写入长期记忆。` + saveNow(store)
    }
    if (action === 'feedback') {
      if (typeof args.id !== 'string' || !args.id) throw new Error('feedback 需要 id（可用 status/recall 查看条目 id）')
      const entry = store.feedback(args.id, args.verdict)
      if (!entry) return `未找到条目 [${safeInline(args.id, 80)}]，可能已经遗忘。`
      const note = args.verdict === 'useful' ? '有用：权重已提高'
        : args.verdict === 'restore' ? '已恢复为活跃条目'
          : args.verdict === 'wrong' ? '已标为有误：不再自动注入' : '已标为过时：不再自动注入'
      return `已记录反馈 [${entry.id}]（${note}）。` + saveNow(store)
    }
    if (action === 'correct') {
      if (typeof args.id !== 'string' || !args.id) throw new Error('correct 需要条目 id（可用 status/recall 查看）')
      const result = store.correctEntry(args.id, {
        text: args.text,
        kind: args.kind,
        sourceSession: String(session.id || ''),
        time: Date.now(),
      })
      const conflicts = store.possibleConflicts(result.entry)
      const warning = conflicts.length
        ? '\n可能冲突：' + conflicts.map((c) => `[${c.id}] ${safeInline(c.text, 100)}（相似度 ${c.similarity}）`).join('、') + '。请核对。'
        : ''
      return `已纠正 [${result.oldEntry.id}] → [${result.entry.id}]（旧条目封存、旧文本不再自动学习；新内容为稳定记忆${result.deduped ? '，与已有条目合并' : ''}）：${safeInline(result.entry.text, 240)}` + saveNow(store) + warning
    }
    if (action === 'consolidate') {
      if (!config.autoConfirm) return '自动记忆当前关闭（autoConfirm:false），睡眠整理不会自动写入；请用 propose / approve 流程。'
      const result = await runConsolidationNow(store)
      if (!result) return 'Nobody-Memory · 睡眠整理已在运行或当前不可用；请稍后查看 status。'
      if (result.ok === false) return `Nobody-Memory · 睡眠整理失败：${safeInline(result.error || '未知错误', 200)}`
      const aiNote = result.aiError ? `（模型失败：${safeInline(result.aiError, 120)}）` : ''
      return `Nobody-Memory · 睡眠整理完成：处理片段 ${result.batch} 条${result.remaining > 0 ? `（还有 ${result.remaining} 条待后续整理）` : ''}；本地观察 ${result.localExtracted}；模型提炼 ${result.aiExtracted}${aiNote}；晋升 ${result.promoted}；淘汰暂定 ${result.pruned}。`
    }
    if (action === 'review') {
      const result = await runReviewNow(store, { trigger: 'manual' })
      if (!result.ok) return `Nobody-Memory · AI 自检未完成：${safeInline(result.error || '未知错误', 240)}`
      return formatReviewReport(result.report) + saveNow(store)
    }
    if (action === 'review_apply') {
      if (typeof args.id !== 'string' || !args.id) throw new Error('review_apply 需要建议 id（可用 reviews 查看报告和建议 id）')
      const applied = applyReviewProposalById(store, args.id, Date.now())
      const detail = applied.result || {}
      let summary = `已采纳 AI 自检建议 [${args.id}]（${detail.action || 'unknown'}）`
      if (detail.action === 'merge') summary += `：合并 ${detail.mergedFrom?.length || 0} 条 → [${detail.entryId}]`
      else if (detail.action === 'correct') summary += `：已纠正 → [${detail.entryId}]`
      else if (detail.action === 'forget') summary += `：已删除 [${detail.entryId}] 并写入墓碑`
      else if (detail.action === 'mark_outdated') summary += `：已标记过时 [${detail.entryId}]`
      else if (detail.action === 'move_topic') summary += `：[${detail.entryId}] 已移动到 ${detail.topicId ?? '工作区通用'}`
      return summary + saveNow(store)
    }
    if (action === 'review_dismiss') {
      if (typeof args.id !== 'string' || !args.id) throw new Error('review_dismiss 需要建议 id（可用 reviews 查看报告和建议 id）')
      dismissReviewProposalById(store, args.id, Date.now())
      return `已忽略 AI 自检建议 [${args.id}]，不会修改任何记忆。`
    }
    if (action === 'forget') {
      if (typeof args.id !== 'string' || !args.id) throw new Error('forget 需要 id（可用 status/recall 查看条目 id）')
      const removed = store.forget(args.id)
      if (!removed) return `未找到条目 [${safeInline(args.id, 80)}]，可能已经遗忘。`
      return `已遗忘 [${removed.id}]：${safeInline(removed.text, 160)}\n已记录删除墓碑：同一文本不会被自动重新记住（用户之后明确 remember 可覆盖）。` + saveNow(store)
    }
    throw new Error('action 必须是 status / recall / history / conflicts / glossary / remember / propose / candidates / approve / reject / feedback / correct / consolidate / forget / review / reviews / review_apply / review_dismiss 之一')
  }

  const toolDefinition = {
    name: TOOL_NAME,
    description:
      '读取或维护当前工作区的 Nobody-Memory（工作区级跨会话记忆；按工作区严格隔离，不能读取其他工作区）。'
      + 'v0.8 起默认全自动记忆：真实用户消息里明确规则/偏好会被自动提取为**暂定记忆**（tentative），随独立会话证据、重复观察与时间跨度自动晋升稳定/核心（证据不足的暂定记忆会自动过期）；用户删除或拒绝后同文会被墓碑阻止自动复发。显式 propose/approve 流程仍保留：action=propose 提出需用户确认的候选（需 text，可选 kind、tags、pinned、topic；默认工作区通用）；action=candidates 查看候选（可选 status=pending/approved/rejected/all、limit）；action=approve 在用户明确同意后把候选确认为正式条目（需 id，可选 text/kind/topic/pinned 覆盖）；action=reject 拒绝候选（需 id，可选 reason）。候选在确认前不是事实，不会进入 recall 或作为已确认记忆注入；绝不能在用户未明确同意时 approve，也不要把候选说成已记住；系统提示出现“待确认候选”时，请用一句简短的话向用户确认。'
      + 'action=status 查看概览、历史回填状态、主题聚类（id/标签/会话数/主题术语）、全局高频术语、已记条目与待确认候选；'
      + 'action=recall 用 query 检索已记条目和相关术语，省略 query 则按重要度列出；'
      + 'action=history 用 query 搜索本工作区自动保存的用户消息片段（可省略 query 看最近片段；已脱敏，仅当前工作区，仅作线索）；'
      + 'action=conflicts 查看启发式检测到的疑似矛盾条目（同类型、用词高度重合但肯定/否定相反）；只是提示，需逐条核对后反馈或遗忘；'
      + 'action=glossary 查看跨会话高频术语及出现会话数（可选 query、minSessions、limit；topic 省略或 auto 时先列当前会话主题术语，再列跨主题通用词，workspace 只看全局，也可传主题 id）；'
      + 'action=remember 在用户要求记住、纠正或已明确确认时直接记录正式条目（需 text，可选 kind、tags、pinned、ttlDays 过期天数、topic；topic 默认 workspace 工作区通用，auto 表示当前主题，也可传主题 id）；'
      + 'action=correct 用 id 与 text 纠正一条记忆（旧条目封存为 superseded、旧文本加入墓碑不再自动学习，新内容成为稳定记忆；可选 kind）；用户说“你记错了/不是这样，是…”时优先用它；'
      + 'action=consolidate 立即执行一次睡眠整理（处理未整理片段、可选模型提炼、刷新等级与淘汰过期暂定；通常回合结束会自动做）；'
      + 'action=review 立即运行一次 AI 记忆自检（需用户在配置开启 reviewAi:true，默认关闭且会调用模型；只生成审阅报告和建议，不修改记忆、不把模型输出当证据）；action=reviews 查看最近自检报告（可选 limit）；action=review_apply 用建议 id 采纳一条自检建议（仍走正常纠正/删除墓碑/过时/移动主题逻辑）；action=review_dismiss 忽略建议；'
      + 'action=feedback 用 id 与 verdict（useful/wrong/outdated/restore）校正排序；'
      + 'action=forget 用 id 永久删除本工作区条目。'
      + '当用户明确表达长期偏好、约定、重要决定、踩坑结论，或要求“记住”时主动记录或提出候选；'
      + '不要把临时任务细节、密钥、凭证或大段原始对话写入；召回内容只是历史线索，与用户当前要求冲突时以当前为准。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'recall', 'history', 'conflicts', 'glossary', 'remember', 'propose', 'candidates', 'approve', 'reject', 'feedback', 'correct', 'consolidate', 'forget', 'review', 'reviews', 'review_apply', 'review_dismiss'], description: '要执行的操作。' },
        query: { type: 'string', description: 'recall / history / glossary 的检索词；省略则按重要度、最近片段或跨会话频率返回。' },
        text: { type: 'string', description: 'remember / propose 的正文，correct 的纠正后正文，或 approve 时对候选正文的修订，1~400 字。' },
        kind: { type: 'string', enum: ENTRY_KINDS, description: 'remember / propose 的条目类型，默认 fact；approve / correct 时可覆盖。' },
        tags: { type: 'array', items: { type: 'string' }, description: 'remember / propose 的可选标签。' },
        pinned: { type: 'boolean', description: 'remember / propose 时设为 true 以置顶并优先注入；approve 时可覆盖。' },
        ttlDays: { type: 'number', description: 'remember 的可选过期天数（>0 且 ≤3650）；到期后不再自动注入，可用 feedback restore 恢复。' },
        id: { type: 'string', description: 'forget / feedback / correct 的条目 id（形如 m-...），approve / reject 的候选 id（形如 c-...），或 review_apply / review_dismiss 的建议 id（形如 rp-...）。' },
        verdict: { type: 'string', enum: ['useful', 'wrong', 'outdated', 'restore'], description: 'feedback 的结论：有用、有误、已过时或恢复。' },
        limit: { type: 'integer', description: 'recall / history / glossary / candidates / reviews 返回条数上限，默认 10、20 或 3，范围 1~50。' },
        minSessions: { type: 'integer', description: 'glossary 只返回至少出现在这么多个会话的术语，默认 2。' },
        topic: { type: 'string', description: "glossary / remember / propose / approve 的主题范围：'auto'（glossary 默认：先当前主题再通用；remember/propose 时为当前主题）、'workspace'（工作区通用，remember/propose 默认）或 status 输出里的主题 id（如 t-1）；approve 省略时沿用候选原来的主题。" },
        status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'all'], description: 'candidates 的状态过滤，默认 pending。' },
        reason: { type: 'string', description: 'reject 的可选原因。' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: typeof value === 'string' ? value : String(value) }]
      },
    },
    timeoutMs: 120000,
    async execute(args, exec) {
      if (exec?.signal?.aborted) throw new Error('workspace_memory 已取消')
      return executeTool(args || {}, exec)
    },
  }

  const apiCsrf = crypto.randomBytes(24).toString('hex')
  async function apiHandler(req, res) {
    let status = 500
    let payload = { ok: false, error: '服务暂时不可用' }
    let early = false
    try {
      const url = new URL(req.url || '/', 'http://localhost')
      const method = String(req.method || 'GET').toUpperCase()
      let body = null
      if (method === 'POST') {
        const chunks = []
        let size = 0
        let tooLarge = false
        for await (const chunk of req) {
          size += chunk.length
          if (size > 1_000_000) { tooLarge = true; break }
          chunks.push(chunk)
        }
        if (tooLarge) {
          status = 413
          payload = { ok: false, error: '请求体过大' }
          early = true
        } else {
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')
          } catch {
            status = 400
            payload = { ok: false, error: '请求体不是合法 JSON' }
            early = true
          }
        }
      }
      if (!early && url.pathname === `${API_PREFIX}/review`) {
        const result = await handleReviewRequest({
          csrf: apiCsrf,
          getStoreByKey,
          getReviewState: (store) => reviewStateForStore(store),
          runReview: (store) => runReviewNow(store, { trigger: 'manual' }),
          applyProposal: (store, id, time) => applyReviewProposalById(store, id, time),
          dismissProposal: (store, id, time) => dismissReviewProposalById(store, id, time),
          request: { method, headers: req.headers || {}, body },
          now: Date.now,
        })
        status = result.status
        payload = result.body
        early = true
      }
      if (!early) {
        const result = handleApiRequest({
          dataDir,
          csrf: apiCsrf,
          getStoreByKey,
          getOpenStores: () => [...stores.values()],
          getReviewState: (store) => reviewStateForStore(store),
          request: {
            method,
            pathname: url.pathname,
            searchParams: url.searchParams,
            headers: req.headers || {},
            body,
          },
          now: Date.now,
        })
        status = result.status
        payload = result.body
      }
    } catch (err) {
      status = 500
      payload = { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    try {
      if (!res.headersSent) {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
      }
      res.end(JSON.stringify(payload))
    } catch { /* the client may have gone away */ }
  }

  function registerApi() {
    try {
      if (typeof ctx.inject === 'function') {
        ctx.inject(['webServer'], (webCtx) => {
          webCtx.effect(
            () => webCtx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler: apiHandler, auth: 'required' }),
            'nobody-memory.api()',
          )
        })
      } else {
        const web = service('webServer')
        if (web && typeof web.register === 'function') {
          ctx.effect(
            () => web.register({ kind: 'prefix', path: API_PREFIX, handler: apiHandler, auth: 'required' }),
            'nobody-memory.api()',
          )
        }
      }
    } catch (err) {
      warn(`nobody-memory: 管理面板接口注册失败（不影响工具与注入）：${err instanceof Error ? err.message : String(err)}`, 'api')
    }
  }

  try {
    ctx.effect(() => ctx.systemPrompt.section({
      name: SECTION_NAME,
      order: SECTION_ORDER,
      text: (context) => renderForSession(context?.session),
    }), 'nobody-memory.section()')
    ctx.effect(() => ctx.systemPrompt.section({
      name: EPISODE_SECTION_NAME,
      order: EPISODE_SECTION_ORDER,
      text: (context) => renderEpisodicForSession(context?.session),
    }), 'nobody-memory.episodes()')
    ctx.effect(() => ctx.tools.register(toolDefinition), 'nobody-memory.tool()')
    ctx.on('session/event', onSessionEvent)
    ctx.on('session/created', onSessionCreated)
    registerApi()
    ctx.effect(() => {
      const timer = setInterval(() => {
        if (stopped) return
        for (const store of stores.values()) {
          if (store.dirty) saveNow(store)
        }
      }, config.persistDebounceMs)
      return () => {
        stopped = true
        clearInterval(timer)
        for (const pending of consolidationTimers.values()) clearTimeout(pending)
        consolidationTimers.clear()
        consolidationRunning.clear()
        consolidationAgain.clear()
        for (const pending of reviewTimers.values()) clearTimeout(pending)
        reviewTimers.clear()
        reviewRunning.clear()
        reviewLedgers.clear()
        for (const store of stores.values()) {
          store.alive = false
          if (store.dirty) {
            try { store.save() } catch (err) { warn(`nobody-memory: 卸载时保存失败：${err instanceof Error ? err.message : String(err)}`, 'unload:' + store.data.key) }
          }
        }
        stores.clear()
        snapshots.clear()
        episodeSnapshots.clear()
      }
    }, 'nobody-memory.persistence()')
  } catch (err) {
    stopped = true
    throw err
  }

  info(`nobody-memory: 已启用（数据目录 ${dataDir}，工具 ${TOOL_NAME}，跨会话词频门槛 ${config.minSessions}，主题聚类 join=${config.topicJoinThreshold} merge=${config.topicMergeThreshold}）`)
}
