/**
 * Legacy Markdown task importer for migrating existing `.dsh/tasks/T-NNN.md`
 * or `.mcp-server-box/tasks/T-NNN.md` files into TaskBoardStore (node:sqlite).
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { TaskBoardStore } from './store.ts'
import type { TaskPriority, TaskStatus, TaskType } from './types.ts'

export interface LegacyImportResult {
  readonly sourceDir: string | null
  readonly importedCount: number
  readonly skippedCount: number
  readonly importedIds: readonly string[]
}

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match || !match[1]) return { meta: {}, body: raw }
  const meta: Record<string, string> = {}
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    let val = line.slice(idx + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    meta[key] = val
  }
  return { meta, body: (match[2] ?? '').trim() }
}

function mapLegacyStatus(raw?: string): TaskStatus {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'in_progress':
    case 'doing':
      return 'doing'
    case 'in_review':
    case 'review':
      return 'review'
    case 'blocked':
    case 'failed':
      return 'failed'
    case 'done':
      return 'done'
    default:
      return 'todo'
  }
}

function mapLegacyPriority(raw?: string): TaskPriority {
  const v = (raw ?? '').trim().toLowerCase()
  if (v === 'urgent' || v === 'high' || v === 'medium' || v === 'low') return v
  return 'medium'
}

function mapLegacyType(raw?: string): TaskType {
  const v = (raw ?? '').trim().toLowerCase()
  if (v === 'feature' || v === 'bug' || v === 'optimize' || v === 'research' || v === 'chore') return v
  return 'feature'
}

export function resolveLegacyTasksDir(cwd: string): string | null {
  const base = resolve(cwd || process.cwd())
  const candidates = [
    join(base, '.dsh', 'tasks'),
    join(base, '.mcp-server-box', 'tasks'),
  ]
  for (const dir of candidates) {
    if (existsSync(dir)) return dir
  }
  return null
}

export function importLegacyMarkdownTasks(store: TaskBoardStore, cwd: string): LegacyImportResult {
  const sourceDir = resolveLegacyTasksDir(cwd)
  if (!sourceDir) {
    return { sourceDir: null, importedCount: 0, skippedCount: 0, importedIds: [] }
  }

  const project = store.ensureProject(cwd)
  const existingTitles = new Set(store.listTasks(project.id).map(t => t.title.trim().toLowerCase()))
  const files = readdirSync(sourceDir)
    .filter(name => /^T-\d+\.md$/i.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

  const importedIds: string[] = []
  let skippedCount = 0

  for (const file of files) {
    const raw = readFileSync(join(sourceDir, file), 'utf8')
    const { meta, body } = parseFrontmatter(raw)
    const title = (meta.title || file.replace(/\.md$/i, '')).trim()
    if (existingTitles.has(title.toLowerCase())) {
      skippedCount++
      continue
    }

    const legacyId = meta.id || file.replace(/\.md$/i, '').toUpperCase()
    const created = store.createTask({
      projectId: project.id,
      explicitId: legacyId,
      title,
      description: body,
      priority: mapLegacyPriority(meta.priority),
      taskType: mapLegacyType(meta.task_type),
      assignee: meta.assignee || '',
      verificationCommand: meta.verification_command || '',
      initialStatus: mapLegacyStatus(meta.status),
      source: 'legacy_md',
      actor: 'system:migrator',
    })
    existingTitles.add(title.toLowerCase())
    importedIds.push(created.id)
  }

  return {
    sourceDir,
    importedCount: importedIds.length,
    skippedCount,
    importedIds,
  }
}
