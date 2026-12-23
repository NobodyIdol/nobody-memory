#!/usr/bin/env node
/**
 * One-off importer: read Lingshu contextual user-message nodes and add them as
 * Nobody-Memory episodes in the matching workspace store. Source node files
 * are never modified. The importer is idempotent via episode.sourceId and
 * skips snippets already captured live by Nobody-Memory.
 *
 * Usage:
 *   node scripts/import-lingshu.mjs --source <backup-or-.dsh-memory> \
 *        --data-dir <nobody-memory-data-dir> --sessions-dir <dsh-sessions-dir> [--dry-run]
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { WorkspaceMemoryStore } from '../src/store.js'
import { resolvePathInfo } from '../src/workspace.js'
import { sanitizeForLearning } from '../src/vocabulary.js'

export function parseNodeFile(raw) {
  const text = String(raw).replace(/^\uFEFF/, '')
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return null
  const fields = {}
  for (const line of match[1].split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/)
    if (!m) continue
    let value = m[2].trim()
    if (value.startsWith('"')) {
      try { value = JSON.parse(value) } catch { /* keep raw */ }
    }
    fields[m[1]] = value
  }
  return { fields, body: match[2].trim() }
}

export function resolveLingshuDataRoot(source) {
  const value = String(source || '')
  if (fs.existsSync(path.join(value, 'data', 'mdcg', 'contextual'))) return value
  const nested = path.join(value, '.dsh-memory')
  if (fs.existsSync(path.join(nested, 'data', 'mdcg', 'contextual'))) return nested
  throw new Error(`找不到灵枢数据目录：${source}（需要 data/mdcg/contextual 或包含 .dsh-memory 的备份目录）`)
}

/** Locate each wanted session id under a DSH sessions root and read its cwd. */
export function indexSessionCwds(sessionsRoot, wantedIds) {
  const wanted = new Set(wantedIds)
  const result = {}
  if (!sessionsRoot || !fs.existsSync(sessionsRoot)) return result
  for (const group of fs.readdirSync(sessionsRoot, { withFileTypes: true })) {
    if (!group.isDirectory()) continue
    const groupPath = path.join(sessionsRoot, group.name)
    for (const entry of fs.readdirSync(groupPath, { withFileTypes: true })) {
      if (!entry.isDirectory() || !wanted.has(entry.name) || result[entry.name]) continue
      const file = path.join(groupPath, entry.name, 'session.v4.jsonl.zstd')
      if (!fs.existsSync(file)) continue
      try {
        const text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8')
        const firstLine = text.slice(0, text.indexOf('\n') >= 0 ? text.indexOf('\n') : undefined)
        const header = JSON.parse(firstLine)
        if (header.type === 'session' && typeof header.cwd === 'string' && header.cwd) result[entry.name] = header.cwd
      } catch { /* an unreadable session is reported as unmapped */ }
    }
  }
  return result
}

export function importLingshuData(options = {}) {
  const source = options.source
  const dataDir = options.dataDir
  if (!source || !dataDir) throw new Error('importLingshuData 需要 source 与 dataDir')
  const dryRun = options.dryRun === true
  const lingshuRoot = resolveLingshuDataRoot(source)
  const contextDir = path.join(lingshuRoot, 'data', 'mdcg', 'contextual')
  const files = fs.readdirSync(contextDir).filter((name) => name.endsWith('.md')).sort()
  const parsed = []
  let skippedInvalid = 0
  let skippedNonUser = 0
  for (const file of files) {
    const node = parseNodeFile(fs.readFileSync(path.join(contextDir, file), 'utf8'))
    if (!node || !node.fields.session || !node.body) { skippedInvalid += 1; continue }
    if (node.fields.role !== 'user') { skippedNonUser += 1; continue }
    parsed.push({ file, ...node })
  }
  const sessionIds = [...new Set(parsed.map((n) => String(n.fields.session)))]
  const cwdById = options.sessionCwdById || indexSessionCwds(options.sessionsDir, sessionIds)
  const byKey = new Map()
  const bySession = new Map()
  let imported = 0
  let skippedExisting = 0
  let skippedLiveDuplicate = 0
  const unmappedSessions = []

  function bucket(cwd) {
    const info = resolvePathInfo(cwd)
    if (byKey.has(info.key)) return byKey.get(info.key)
    const store = new WorkspaceMemoryStore({ dataDir, info })
    const item = {
      key: info.key, title: info.title || store.data.title, cwd, store,
      imported: 0, skippedExisting: 0, skippedLiveDuplicate: 0,
      _newFile: !fs.existsSync(store.file),
    }
    byKey.set(info.key, item)
    return item
  }

  for (const node of parsed) {
    const sessionId = String(node.fields.session)
    const cwd = cwdById[sessionId]
    if (!cwd) {
      if (!unmappedSessions.includes(sessionId)) unmappedSessions.push(sessionId)
      continue
    }
    const item = bucket(cwd)
    if (!bySession.has(sessionId)) bySession.set(sessionId, item)
    const sourceId = String(node.fields.id || node.file.replace(/\.md$/, ''))
    if (item.store.data.episodes.some((e) => e.sourceId === sourceId)) {
      item.skippedExisting += 1
      skippedExisting += 1
      continue
    }
    const seconds = Number(node.fields.created_at ?? node.fields.received_at ?? node.fields.time)
    const time = Number.isFinite(seconds) ? Math.round(seconds * 1000) : fs.statSync(path.join(contextDir, node.file)).mtimeMs
    const normalized = sanitizeForLearning(node.body).replace(/\s+/g, ' ').trim()
    if (!normalized) { skippedInvalid += 1; continue }
    if (item.store.data.episodes.some((e) => e.sessionId === sessionId && e.text === normalized && Math.abs((e.time || 0) - time) < 10_000)) {
      item.skippedLiveDuplicate += 1
      skippedLiveDuplicate += 1
      continue
    }
    const seqNumber = Number(node.fields.seq)
    const episode = item.store.addEpisode({
      sessionId,
      seq: Number.isInteger(seqNumber) ? seqNumber : null,
      text: node.body,
      time,
      sourceId,
      source: 'lingshu',
    })
    if (episode) {
      item.imported += 1
      imported += 1
    } else {
      skippedInvalid += 1
    }
  }

  if (!dryRun) {
    for (const item of byKey.values()) {
      if (item.imported > 0) item.store.save()
    }
  }
  const inboxFile = path.join(lingshuRoot, 'data', 'mdcg', 'hippocampus', 'inbox.jsonl')
  let inboxPending = 0
  if (fs.existsSync(inboxFile)) {
    inboxPending = fs.readFileSync(inboxFile, 'utf8').split(/\r?\n/).filter((line) => line.trim()).length
  }
  const byWorkspace = [...byKey.values()].map(({ store, _newFile, ...rest }) => ({ ...rest, newFile: _newFile }))
  return {
    ok: true,
    dryRun,
    sourceRoot: lingshuRoot,
    contextualNodes: files.length,
    parsedNodes: parsed.length,
    imported,
    skippedExisting,
    skippedLiveDuplicate,
    skippedInvalid,
    skippedNonUser,
    unmappedSessions,
    inboxPendingSkipped: inboxPending,
    byWorkspace,
  }
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]
    if (key === '--dry-run') { args.dryRun = true; continue }
    if (key === '--source' || key === '--data-dir' || key === '--sessions-dir') {
      args[key.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = argv[++i]
    }
  }
  return args
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2))
  const dshHome = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
  const source = args.source || path.join(dshHome, '.dsh-memory')
  const dataDir = args.dataDir || path.join(dshHome, 'lingshu-workspace-memory')
  const sessionsDir = args.sessionsDir || path.join(dshHome, 'sessions')
  try {
    const report = importLingshuData({ source, dataDir, sessionsDir, dryRun: args.dryRun === true })
    console.log(JSON.stringify(report, null, 2))
  } catch (err) {
    console.error('Lingshu import failed:', err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  }
}
