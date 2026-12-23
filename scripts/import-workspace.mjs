#!/usr/bin/env node
/**
 * Team-sharing baseline: merge entries and episodes from a Nobody-Memory
 * workspace export (Settings panel "导出备份" or the API export route) into
 * another local workspace. Stop/toggle the plugin off before running so the
 * live store cache cannot overwrite the file; re-enable afterwards.
 *
 * Usage:
 *   node scripts/import-workspace.mjs --file <export.json> --workspace-cwd <cwd> \
 *        [--data-dir <dir>] [--team <label>] [--dry-run]
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { WorkspaceMemoryStore } from '../src/store.js'
import { resolvePathInfo } from '../src/workspace.js'

export function importWorkspaceExport(options = {}) {
  const filePath = options.filePath
  const dataDir = options.dataDir
  const workspaceCwd = options.workspaceCwd
  if (!filePath || !dataDir || !workspaceCwd) throw new Error('importWorkspaceExport 需要 filePath、dataDir 与 workspaceCwd')
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  const exported = parsed && parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed
  if (!exported || exported.schema !== 2 || !Array.isArray(exported.entries) || !Array.isArray(exported.episodes)) {
    throw new Error('文件不是 Nobody-Memory 工作区导出（需要 schema 2、entries、episodes）')
  }
  const info = resolvePathInfo(workspaceCwd)
  const target = new WorkspaceMemoryStore({ dataDir, info })
  const label = typeof options.teamLabel === 'string' && options.teamLabel.trim() ? options.teamLabel.trim() : 'shared'
  const result = target.importShared({ data: exported, teamLabel: label, now: options.now })
  if (options.dryRun !== true && (result.entriesAdded || result.entriesMerged || result.episodesAdded)) target.save()
  return {
    ok: true,
    dryRun: options.dryRun === true,
    sourceFile: filePath,
    sourceWorkspace: { key: exported.key || null, title: exported.title || null },
    targetWorkspace: { key: info.key, title: info.title || target.data.title, cwd: workspaceCwd },
    ...result,
  }
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]
    if (key === '--dry-run') { args.dryRun = true; continue }
    if (['--file', '--workspace-cwd', '--data-dir', '--team'].includes(key)) {
      args[key.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = argv[++i]
    }
  }
  return args
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2))
  const dshHome = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
  try {
    if (!args.file) throw new Error('缺少 --file <export.json>')
    if (!args.workspaceCwd) throw new Error('缺少 --workspace-cwd <目标工作区目录>（为避免误导入，必须显式指定）')
    const report = importWorkspaceExport({
      filePath: path.resolve(args.file),
      workspaceCwd: path.resolve(args.workspaceCwd),
      dataDir: args.dataDir || path.join(dshHome, 'lingshu-workspace-memory'),
      teamLabel: args.team || 'shared',
      dryRun: args.dryRun === true,
    })
    console.log(JSON.stringify(report, null, 2))
  } catch (err) {
    console.error('Workspace import failed:', err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  }
}
