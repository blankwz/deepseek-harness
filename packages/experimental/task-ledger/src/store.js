/**
 * Cross-session Markdown Task Store (T-NNN.md) + Permanent Conversation Requirement/Result Archiver.
 * Compatible with mcp-server-box's `.mcp-server-box/tasks/T-NNN.md` layout (auto-detected if present),
 * otherwise stores tasks in `<cwd>/.dsh/tasks/T-NNN.md`.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export const DEFAULT_ARCHIVE_PATH = join(homedir(), '.dsh', 'task-ledger', 'conversations.jsonl')

const VALID_STATUSES = new Set(['todo', 'in_progress', 'in_review', 'blocked', 'done'])
const VALID_PRIORITIES = new Set(['urgent', 'high', 'medium', 'low'])
const VALID_TYPES = new Set(['feature', 'bug', 'optimize', 'research', 'chore'])
const VALID_VERIFY = new Set(['passed', 'failed', 'unproven'])
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 }

/** Resolve the task directory for a workspace: reuse .mcp-server-box/tasks if present, else .dsh/tasks. */
export function resolveTasksDir(cwd) {
  const base = resolve(cwd || process.cwd())
  const mcpBoxDir = join(base, '.mcp-server-box', 'tasks')
  if (existsSync(mcpBoxDir)) return mcpBoxDir
  return join(base, '.dsh', 'tasks')
}

function nowIso() {
  return new Date().toISOString()
}

function parseFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return { meta: {}, body: raw }
  const meta = {}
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
  return { meta, body: match[2] }
}

function serializeTask(meta, body) {
  const keys = [
    'id',
    'title',
    'status',
    'priority',
    'task_type',
    'assignee',
    'created_at',
    'updated_at',
    'verification_status',
    'verification_command',
  ]
  const lines = ['---']
  for (const k of keys) {
    const v = meta[k]
    if (v === undefined || v === null || v === '') continue
    const str = String(v).replace(/\r?\n/g, ' ')
    const quoted = /[:#"'{}[\],&*!?|<>=%@`]/.test(str) ? JSON.stringify(str) : str
    lines.push(`${k}: ${quoted}`)
  }
  lines.push('---', '')
  return `${lines.join('\n')}${body.trimStart()}`
}

function nextTaskId(dir) {
  if (!existsSync(dir)) return 'T-001'
  let maxNum = 0
  for (const name of readdirSync(dir)) {
    const m = name.match(/^T-(\d+)\.md$/i)
    if (m) {
      const n = Number.parseInt(m[1], 10)
      if (n > maxNum) maxNum = n
    }
  }
  return `T-${String(maxNum + 1).padStart(3, '0')}`
}

function normalizeTaskId(taskId) {
  const cleaned = String(taskId ?? '').trim().toUpperCase()
  if (/^T-\d{1,6}$/.test(cleaned)) return cleaned
  if (/^\d{1,6}$/.test(cleaned)) return `T-${cleaned.padStart(3, '0')}`
  throw new Error(`Invalid task_id "${taskId}" (expected T-NNN)`)
}

/** List tasks in workspace, sorted by priority then ID. */
export function listTasks(cwd, { status, priority } = {}) {
  const dir = resolveTasksDir(cwd)
  if (!existsSync(dir)) return []
  const items = []
  for (const name of readdirSync(dir)) {
    if (!/^T-\d+\.md$/i.test(name)) continue
    const filePath = join(dir, name)
    let raw
    try {
      raw = readFileSync(filePath, 'utf8')
    } catch (_unreadableTaskFile) {
      // Skip unreadable or concurrently deleted task file.
      continue
    }
    const { meta } = parseFrontmatter(raw)
    const id = meta.id || name.replace(/\.md$/i, '')
    const item = {
      id,
      title: meta.title || id,
      status: VALID_STATUSES.has(meta.status) ? meta.status : 'todo',
      priority: VALID_PRIORITIES.has(meta.priority) ? meta.priority : 'medium',
      task_type: VALID_TYPES.has(meta.task_type) ? meta.task_type : 'feature',
      assignee: meta.assignee || '',
      created_at: meta.created_at || '',
      updated_at: meta.updated_at || '',
      verification_status: meta.verification_status || '',
      file: filePath,
    }
    if (status && status !== 'all' && item.status !== status) continue
    if (priority && priority !== 'all' && item.priority !== priority) continue
    items.push(item)
  }
  items.sort((a, b) => {
    const pa = PRIORITY_RANK[a.priority] ?? 2
    const pb = PRIORITY_RANK[b.priority] ?? 2
    if (pa !== pb) return pa - pb
    return a.id.localeCompare(b.id)
  })
  return items
}

/** Read full task metadata and Markdown body. */
export function getTask(cwd, taskId) {
  const id = normalizeTaskId(taskId)
  const dir = resolveTasksDir(cwd)
  const filePath = join(dir, `${id}.md`)
  if (!existsSync(filePath)) return null
  const raw = readFileSync(filePath, 'utf8')
  const { meta, body } = parseFrontmatter(raw)
  return {
    id: meta.id || id,
    title: meta.title || id,
    status: VALID_STATUSES.has(meta.status) ? meta.status : 'todo',
    priority: VALID_PRIORITIES.has(meta.priority) ? meta.priority : 'medium',
    task_type: VALID_TYPES.has(meta.task_type) ? meta.task_type : 'feature',
    assignee: meta.assignee || '',
    created_at: meta.created_at || '',
    updated_at: meta.updated_at || '',
    verification_status: meta.verification_status || '',
    verification_command: meta.verification_command || '',
    body: body.trim(),
    file: filePath,
  }
}

/** Create a new Markdown task file T-NNN.md. */
export function createTask(cwd, { title, body, priority = 'medium', taskType = 'feature', assignee = '' }) {
  const cleanTitle = String(title ?? '').trim()
  if (!cleanTitle) throw new Error('title is required')
  const dir = resolveTasksDir(cwd)
  mkdirSync(dir, { recursive: true })
  const id = nextTaskId(dir)
  const ts = nowIso()
  const meta = {
    id,
    title: cleanTitle,
    status: 'todo',
    priority: VALID_PRIORITIES.has(priority) ? priority : 'medium',
    task_type: VALID_TYPES.has(taskType) ? taskType : 'feature',
    assignee: String(assignee ?? '').trim(),
    created_at: ts,
    updated_at: ts,
  }
  const contentBody =
    typeof body === 'string' && body.trim()
      ? `${body.trim()}\n\n## 进展记录\n- [${ts.slice(0, 19).replace('T', ' ')}] 创建任务\n`
      : `## 需求说明\n${cleanTitle}\n\n## 验收标准\n- [ ] 完成需求并通过验证\n\n## 进展记录\n- [${ts.slice(0, 19).replace('T', ' ')}] 创建任务\n`
  const filePath = join(dir, `${id}.md`)
  writeFileSync(filePath, serializeTask(meta, contentBody), 'utf8')
  return getTask(cwd, id)
}

/** Update task metadata, append progress_note, or record verification evidence. */
export function updateTask(
  cwd,
  taskId,
  {
    status,
    priority,
    title,
    taskType,
    assignee,
    progressNote,
    verificationCommand,
    verificationStatus,
    verificationSummary,
    body,
  } = {},
) {
  const existing = getTask(cwd, taskId)
  if (!existing) throw new Error(`Task ${taskId} not found`)
  const ts = nowIso()
  const meta = {
    id: existing.id,
    title: typeof title === 'string' && title.trim() ? title.trim() : existing.title,
    status: status && VALID_STATUSES.has(status) ? status : existing.status,
    priority: priority && VALID_PRIORITIES.has(priority) ? priority : existing.priority,
    task_type: taskType && VALID_TYPES.has(taskType) ? taskType : existing.task_type,
    assignee: assignee !== undefined ? String(assignee).trim() : existing.assignee,
    created_at: existing.created_at || ts,
    updated_at: ts,
    verification_status:
      verificationStatus && VALID_VERIFY.has(verificationStatus) ? verificationStatus : existing.verification_status,
    verification_command:
      typeof verificationCommand === 'string' && verificationCommand.trim()
        ? verificationCommand.trim()
        : existing.verification_command,
  }

  let nextBody = typeof body === 'string' && body.trim() ? body.trim() : existing.body
  const stamp = ts.slice(0, 19).replace('T', ' ')

  if (typeof progressNote === 'string' && progressNote.trim()) {
    const line = `- [${stamp}] ${progressNote.trim()}`
    if (/^##\s+进展记录/m.test(nextBody)) {
      nextBody = `${nextBody}\n${line}`
    } else {
      nextBody = `${nextBody}\n\n## 进展记录\n${line}`
    }
  }

  if (verificationCommand || verificationStatus || verificationSummary) {
    const parts = [
      verificationStatus ? `状态: ${verificationStatus}` : '',
      verificationCommand ? `命令: \`${verificationCommand}\`` : '',
      verificationSummary ? `摘要: ${String(verificationSummary).trim()}` : '',
    ].filter(Boolean)
    const vLine = `- [${stamp}] ${parts.join(' | ')}`
    if (/^##\s+验证留痕/m.test(nextBody)) {
      nextBody = `${nextBody}\n${vLine}`
    } else {
      nextBody = `${nextBody}\n\n## 验证留痕\n${vLine}`
    }
  }

  const tmpFile = `${existing.file}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmpFile, serializeTask(meta, `${nextBody}\n`), 'utf8')
  renameSync(tmpFile, existing.file)
  return getTask(cwd, existing.id)
}

/** Claim the highest-priority pending `todo` task and mark it `in_progress`. */
export function claimNextTask(cwd, { assignee = 'dsh-bot', priority } = {}) {
  const todos = listTasks(cwd, { status: 'todo', priority })
  if (todos.length === 0) return null
  const target = todos[0]
  return updateTask(cwd, target.id, {
    status: 'in_progress',
    assignee,
    progressNote: `由 ${assignee} 领取并开始执行`,
  })
}

/** Append a permanent conversation requirement (`user_input`) or result (`agent_output`) record. */
export function appendArchive(record, archivePath = DEFAULT_ARCHIVE_PATH) {
  const text = String(record?.content ?? '').trim()
  if (!text) return null
  mkdirSync(dirname(archivePath), { recursive: true })
  const entry = {
    id: `L-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ts: nowIso(),
    sessionId: String(record.sessionId ?? ''),
    workspace: String(record.workspace ?? ''),
    direction: record.direction === 'agent_output' ? 'agent_output' : 'user_input',
    taskId: record.taskId ? String(record.taskId) : '',
    summary: String(record.summary || text.split(/\r?\n/)[0] || '').slice(0, 160),
    content: text.slice(0, 32000),
  }
  appendFileSync(archivePath, `${JSON.stringify(entry)}\n`, 'utf8')
  return entry
}

/** Search archived conversation requirements and results (newest first). */
export function searchArchive(
  { query = '', sessionId = '', workspace = '', direction = 'all', limit = 20 } = {},
  archivePath = DEFAULT_ARCHIVE_PATH,
) {
  if (!existsSync(archivePath)) return []
  const q = String(query ?? '').trim().toLowerCase()
  const max = Math.max(1, Math.min(100, Number(limit) || 20))
  const lines = readFileSync(archivePath, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
  const results = []
  for (let i = lines.length - 1; i >= 0 && results.length < max; i -= 1) {
    let rec
    try {
      rec = JSON.parse(lines[i])
    } catch (_corruptedJsonlLine) {
      // Skip malformed JSONL line without aborting archive search.
      continue
    }
    if (sessionId && rec.sessionId !== sessionId) continue
    if (workspace && !String(rec.workspace || '').toLowerCase().includes(workspace.toLowerCase())) continue
    if (direction && direction !== 'all' && rec.direction !== direction) continue
    if (q) {
      const hay = `${rec.summary || ''}\n${rec.content || ''}\n${rec.taskId || ''}`.toLowerCase()
      if (!hay.includes(q)) continue
    }
    results.push(rec)
  }
  return results
}
