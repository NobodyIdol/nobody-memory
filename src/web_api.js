/**
 * HTTP API used by the Nobody-Memory settings panel. Pure request/response
 * handling lives here so it can be tested without a browser or an HTTP server;
 * index.js adapts IncomingMessage/ServerResponse and owns the CSRF token.
 */
import fs from 'node:fs'
import path from 'node:path'

export const API_PREFIX = '/plugins/nobody-memory/api'
const KEY_RE = /^wsp-[0-9a-f]{12}$/

function headerOf(headers, name) {
  if (!headers) return ''
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return Array.isArray(value) ? String(value[0] || '') : String(value ?? '')
  }
  return ''
}

function summaryOf(data) {
  const entries = Array.isArray(data.entries) ? data.entries : []
  const candidates = Array.isArray(data.candidates) ? data.candidates : []
  return {
    key: data.key,
    title: data.title || path.basename(data.path || '') || data.key,
    path: data.path || '',
    updatedAt: data.updatedAt || 0,
    sessions: Object.keys(data.sessions || {}).length,
    terms: Object.keys(data.terms || {}).length,
    topics: Object.keys(data.topics || {}).length,
    entries: entries.length,
    pendingCandidates: candidates.filter((c) => c.status === 'pending').length,
  }
}

/** Every stored workspace plus any open store not yet materialized on disk. */
export function listWorkspaceSummaries({ dataDir, openStores = [] }) {
  const map = new Map()
  for (const store of openStores) {
    if (!store?.data?.key) continue
    map.set(store.data.key, summaryOf(store.data))
  }
  const dir = path.join(dataDir, 'workspaces')
  let names = []
  try { names = fs.readdirSync(dir).filter((name) => /^wsp-[0-9a-f]{12}\.json$/.test(name)) } catch { /* no data yet */ }
  for (const name of names) {
    const key = name.slice(0, -5)
    if (map.has(key)) continue
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
      if (parsed && parsed.key === key) map.set(key, summaryOf(parsed))
    } catch { /* unreadable files are hidden from the list; the store backs them up when opened */ }
  }
  return [...map.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.title.localeCompare(b.title))
}

/** Full read model for one workspace panel. Text is plain data for React to escape. */
export function buildWorkspaceState(store) {
  const data = store.data
  const topics = store.topicOverview().map((topic) => ({
    ...topic,
    label: store.topicLabel(topic.id),
    customLabel: typeof data.topics[topic.id]?.customLabel === 'string' ? data.topics[topic.id].customLabel : null,
    terms: store.rankTopicTerms(topic.id, { minSessions: 1, limit: 8 }).map((t) => ({ form: t.form, sessions: t.sessions, count: t.count })),
    sessions: store.topicMembers(topic.id).map((sid) => {
      const session = data.sessions[sid] || {}
      return { id: sid, userMessages: session.userMessages || 0, firstSeen: session.firstSeen || 0, lastSeen: session.lastSeen || 0 }
    }),
  }))
  const candidates = (data.candidates || []).slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || a.id.localeCompare(b.id))
    .slice(0, 200)
    .map((c) => ({
      id: c.id, kind: c.kind, text: c.text, topicId: c.topicId ?? null, status: c.status,
      source: c.source || 'agent', reason: c.reason || '', createdAt: c.createdAt || 0, decidedAt: c.decidedAt || null,
      entryId: c.entryId || null, rejectionReason: c.rejectionReason || null, tags: c.tags || [], pinned: c.pinned === true,
    }))
  const entries = (data.entries || []).slice()
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.id.localeCompare(b.id))
    .map((e) => ({
      id: e.id, kind: e.kind, text: e.text, tags: e.tags || [], pinned: e.pinned === true, topicId: e.topicId ?? null,
      status: e.status, weight: e.weight ?? 1, uses: e.uses || 0, mentions: e.mentions || 1,
      createdAt: e.createdAt || 0, updatedAt: e.updatedAt || 0, sourceSession: e.sourceSession || null,
      tier: typeof e.tier === 'string' ? e.tier : 'stable', evidenceCount: e.evidenceCount ?? 1,
      independentSessions: Array.isArray(e.independentSessions) ? e.independentSessions.length : 0,
      firstSeenAt: e.firstSeenAt || e.createdAt || 0, lastReinforcedAt: e.lastReinforcedAt || e.updatedAt || 0,
      origin: e.origin || 'legacy', supersedes: e.supersedes || null, supersededBy: e.supersededBy || null,
      correctionCount: e.correctionCount || 0, lastCorrectionAt: e.lastCorrectionAt || null,
      expiresAt: e.expiresAt || null, importedFrom: e.importedFrom || null,
    }))
  const topicsById = Object.fromEntries(topics.map((t) => [t.id, { id: t.id, label: t.label }]))
  const unassigned = Object.entries(data.sessions || {})
    .filter(([, session]) => !store.topicExists(session.topicId))
    .map(([sid, session]) => ({ id: sid, userMessages: session.userMessages || 0 }))
  return {
    workspace: {
      key: data.key, title: data.title || path.basename(data.path || ''), path: data.path || '', file: store.file,
      updatedAt: data.updatedAt || 0, createdAt: data.createdAt || 0, revision: data.revision || 0,
      stats: data.stats || {}, bootstrap: data.bootstrap || {}, sessions: Object.keys(data.sessions || {}).length,
      terms: Object.keys(data.terms || {}).length, topics: topics.length, entries: entries.length,
      episodes: Array.isArray(data.episodes) ? data.episodes.length : 0,
      tombstones: Array.isArray(data.tombstones) ? data.tombstones.length : 0,
      consolidation: data.consolidation || null,
      pendingCandidates: candidates.filter((c) => c.status === 'pending').length,
      thresholds: { join: store.options.joinThreshold, merge: store.options.mergeThreshold, minTerms: store.options.minTerms },
    },
    topics,
    topicsById,
    unassignedSessions: unassigned,
    candidates,
    entries,
    generalTerms: store.generalTerms({ minSessions: 2, limit: 12 }).map((t) => ({ form: t.form, sessions: t.sessions, topics: t.topics })),
    globalTerms: store.rankedTerms({ minSessions: 2, limit: 20 }).map((t) => ({ form: t.form, sessions: t.sessions, count: t.count })),
  }
}

function cleanString(value) {
  return typeof value === 'string' ? value : ''
}

/**
 * Handle one API request already admitted by the Host web server.
 * @param {{ dataDir: string, csrf: string, getStoreByKey: (key: string) => any, getOpenStores: () => any[],
 *   request: { method: string, pathname: string, searchParams?: URLSearchParams|Record<string,string>, headers?: Record<string, unknown>, body?: unknown } }} options
 */
export function handleApiRequest(options) {
  const { dataDir, csrf, getStoreByKey, getOpenStores, request } = options
  const method = String(request.method || 'GET').toUpperCase()
  const pathname = String(request.pathname || '')
  const params = request.searchParams instanceof URLSearchParams
    ? request.searchParams
    : new URLSearchParams(request.searchParams || {})
  const headers = request.headers || {}
  const ok = (body, status = 200) => ({ status, body: { ok: true, ...body } })
  const fail = (status, error) => ({ status, body: { ok: false, error } })
  const storeForKey = (key) => {
    if (!KEY_RE.test(key || '')) return null
    try { return getStoreByKey(key) || null } catch { return null }
  }
  const stateFor = (store) => {
    const state = buildWorkspaceState(store)
    if (typeof options.getReviewState === 'function') {
      try {
        const review = options.getReviewState(store)
        if (review) state.review = review
      } catch { /* review state is optional for panel rendering */ }
    }
    return state
  }

  try {
    if (pathname === `${API_PREFIX}/workspaces`) {
      if (method !== 'GET') return fail(405, '不支持的请求')
      return ok({ csrf, workspaces: listWorkspaceSummaries({ dataDir, openStores: getOpenStores() }) })
    }
    if (pathname === `${API_PREFIX}/state`) {
      if (method !== 'GET') return fail(405, '不支持的请求')
      const store = storeForKey(params.get('workspace') || '')
      if (!store) return fail(404, '工作区记忆不存在')
      return ok({ csrf, state: stateFor(store) })
    }
    if (pathname === `${API_PREFIX}/export`) {
      if (method !== 'GET') return fail(405, '不支持的请求')
      const store = storeForKey(params.get('workspace') || '')
      if (!store) return fail(404, '工作区记忆不存在')
      const stamp = new Date(options.now ? options.now() : Date.now()).toISOString().slice(0, 10).replace(/-/g, '')
      return ok({ filename: `nobody-memory-${store.data.key}-${stamp}.json`, data: store.data })
    }
    if (pathname === `${API_PREFIX}/action`) {
      if (method !== 'POST') return fail(405, '不支持的请求')
      if (!csrf || headerOf(headers, 'x-nobody-memory-csrf') !== csrf) {
        return fail(403, 'CSRF 校验失败，请刷新 Nobody-Memory 面板后重试')
      }
      const body = request.body
      if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, '请求体必须是 JSON 对象')
      const store = storeForKey(cleanString(body.workspace))
      if (!store) return fail(404, '工作区记忆不存在')
      const action = cleanString(body.action)
      const time = typeof options.now === 'function' ? options.now() : Date.now()
      let message = ''
      let detail = null
      switch (action) {
        case 'approve_candidate': {
          if (!cleanString(body.id)) return fail(400, '缺少候选 id')
          const input = { time }
          if (body.text !== undefined) input.text = body.text
          if (body.kind !== undefined) input.kind = body.kind
          if (body.topicId !== undefined) input.topicId = body.topicId === '' ? null : body.topicId
          if (body.pinned !== undefined) input.pinned = body.pinned === true
          const result = store.approveCandidate(body.id, input)
          message = `已确认候选，生成条目 [${result.entry.id}]`
          detail = { candidateId: result.candidate.id, entryId: result.entry.id }
          break
        }
        case 'reject_candidate': {
          if (!cleanString(body.id)) return fail(400, '缺少候选 id')
          const candidate = store.rejectCandidate(body.id, { reason: cleanString(body.reason) || undefined, time })
          message = `已拒绝候选 [${candidate.id}]`
          detail = { candidateId: candidate.id }
          break
        }
        case 'rename_topic': {
          if (!cleanString(body.topicId)) return fail(400, '缺少主题 id')
          const result = store.renameTopic(body.topicId, cleanString(body.label))
          message = result.custom ? `主题已重命名为「${result.label}」` : `主题已恢复自动标签「${result.label}」`
          break
        }
        case 'merge_topics': {
          if (!cleanString(body.keepId) || !cleanString(body.dropId)) return fail(400, '需要选择要保留和并入的主题')
          const result = store.mergeTopics(body.keepId, body.dropId)
          message = `已合并主题，${result.movedSessions} 个会话、${result.movedEntries} 个条目并入「${result.label}」`
          break
        }
        case 'rebuild_topics': {
          store.rebuildTopics()
          message = `已重建主题，共 ${store.topicOverview().length} 个主题`
          break
        }
        case 'move_session': {
          if (!cleanString(body.sessionId)) return fail(400, '缺少会话 id')
          const target = body.topicId === null || body.topicId === '' || body.topicId === undefined ? null : body.topicId
          const result = store.moveSession(body.sessionId, target)
          message = result.moved ? (target ? `会话已移入「${result.label}」` : '会话已移出主题') : '会话没有变化'
          break
        }
        case 'split_session': {
          if (!cleanString(body.sessionId)) return fail(400, '缺少会话 id')
          const result = store.splitSession(body.sessionId)
          message = `已为该会话新建主题「${result.label}」`
          detail = { topicId: result.topicId }
          break
        }
        case 'update_entry': {
          if (!cleanString(body.id)) return fail(400, '缺少条目 id')
          const patch = {}
          for (const key of ['text', 'kind', 'tags', 'pinned', 'topicId']) {
            if (body[key] !== undefined) patch[key] = body[key] === '' && key === 'topicId' ? null : body[key]
          }
          const entry = store.updateEntry(body.id, patch)
          message = `已更新条目 [${entry.id}]`
          break
        }
        case 'delete_entry': {
          if (!cleanString(body.id)) return fail(400, '缺少条目 id')
          const removed = store.forget(body.id)
          if (!removed) return fail(404, '条目不存在；请刷新后重试')
          message = `已删除条目 [${removed.id}]`
          break
        }
        case 'feedback_entry': {
          if (!cleanString(body.id)) return fail(400, '缺少条目 id')
          const entry = store.feedback(body.id, body.verdict)
          if (!entry) return fail(404, '条目不存在；请刷新后重试')
          message = `已更新条目反馈 [${entry.id}]（${body.verdict}）`
          break
        }
        default:
          return fail(400, `未知操作：${action || '(空)'}`)
      }
      store.save()
      return ok({ message, detail, state: stateFor(store) })
    }
    return fail(404, '接口不存在')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return fail(400, message)
  }
}

/**
 * Async self-review API. Kept separate from the synchronous store actions
 * because a review may call the host LLM. The index.js API adapter awaits
 * this for POST /plugins/nobody-memory/api/review.
 */
export async function handleReviewRequest(options) {
  const { csrf, getStoreByKey, getReviewState, runReview, applyProposal, dismissProposal, request } = options
  const method = String(request.method || 'GET').toUpperCase()
  const headers = request.headers || {}
  const ok = (body, status = 200) => ({ status, body: { ok: true, ...body } })
  const fail = (status, error) => ({ status, body: { ok: false, error } })
  const stateFor = (store) => {
    const state = buildWorkspaceState(store)
    if (typeof getReviewState === 'function') {
      try {
        const review = getReviewState(store)
        if (review) state.review = review
      } catch { /* review state is optional */ }
    }
    return state
  }
  if (method !== 'POST') return fail(405, '不支持的请求')
  if (!csrf || headerOf(headers, 'x-nobody-memory-csrf') !== csrf) {
    return fail(403, 'CSRF 校验失败，请刷新 Nobody-Memory 面板后重试')
  }
  const body = request.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, '请求体必须是 JSON 对象')
  const store = (() => {
    const key = cleanString(body.workspace)
    if (!KEY_RE.test(key)) return null
    try { return getStoreByKey(key) || null } catch { return null }
  })()
  if (!store) return fail(404, '工作区记忆不存在')
  const action = cleanString(body.action)
  const time = typeof options.now === 'function' ? options.now() : Date.now()
  try {
    if (action === 'run') {
      if (typeof runReview !== 'function') return fail(500, 'AI 自检不可用')
      const result = await runReview(store)
      if (!result || result.ok !== true) return fail(result?.busy ? 409 : 400, result?.error || 'AI 自检失败')
      if (result.skipped === 'empty') return ok({ message: '当前没有可自检的活跃记忆条目。', report: result.report || null, state: stateFor(store) })
      const report = result.report || null
      const findings = Array.isArray(report?.findings) ? report.findings.length : 0
      const proposals = Array.isArray(report?.proposals) ? report.proposals.length : 0
      return ok({ message: `AI 自检完成：发现 ${findings} 条，建议 ${proposals} 条。`, report, state: stateFor(store) })
    }
    if (action === 'apply_proposal') {
      const id = cleanString(body.id)
      if (!id) return fail(400, '缺少自检建议 id')
      if (typeof applyProposal !== 'function') return fail(500, 'AI 自检不可用')
      const result = await applyProposal(store, id, time)
      return ok({ message: `已采纳自检建议 [${id}]。`, detail: result || null, state: stateFor(store) })
    }
    if (action === 'dismiss_proposal') {
      const id = cleanString(body.id)
      if (!id) return fail(400, '缺少自检建议 id')
      if (typeof dismissProposal !== 'function') return fail(500, 'AI 自检不可用')
      const result = await dismissProposal(store, id, time)
      return ok({ message: `已忽略自检建议 [${id}]。`, detail: result || null, state: stateFor(store) })
    }
    return fail(400, `未知操作：${action || '(空)'}`)
  } catch (err) {
    return fail(400, err instanceof Error ? err.message : String(err))
  }
}
