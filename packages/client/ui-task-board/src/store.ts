/**
 * Native node:sqlite Task Board store for @deepseek-ai/dsh-client-ui-task-board.
 *
 * Enforces four orchestration primitives atomically inside SQLite transactions:
 * 1. DAG dependencies (DFS cycle detection + todo->doing readiness guard + topological depth).
 * 2. Review Gate (requiresReview routes completeTask -> review; approveTask -> done; rejectTask -> todo/doing).
 * 3. Auto-Retry (failTask increments retryCount and returns to todo until maxRetries is exhausted).
 * 4. Task Chaining (reaching done auto-spawns nextTaskTemplate with upstream summary and dependency link).
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { classifyAutoUserInput, extractExplicitTaskId, extractTaskTitle, inferTaskType } from './auto-intake.ts'
import {
  TaskBoardError,
  type ActionCardKind,
  type ActionCardOption,
  type ActionCardRecord,
  type ActionCardStatus,
  type ActionCardUrgency,
  type ArchiveDirection,
  type AssigneeType,
  type BoardSettings,
  type BoardSnapshot,
  type CommentAuthorType,
  type ConversationArchiveRecord,
  type CreateActionCardInput,
  type CreateTaskInput,
  type ImDeliveryRecord,
  type ImOutboundTarget,
  type NextTaskTemplate,
  type ProjectRecord,
  type RespondActionCardInput,
  type ReviewStatus,
  type TaskAuditEntry,
  type TaskComment,
  type TaskPriority,
  type TaskRecord,
  type TaskSource,
  type TaskStatus,
  type TaskType,
  type TaskView,
  type TransitionOutcome,
  type UpdateTaskInput,
  type VerificationStatus,
} from './types.ts'

export const DEFAULT_TASK_BOARD_DB = join(homedir(), '.dsh', 'task-board', 'board.db')
export const GLOBAL_PROJECT_ID = 'proj-global'
export const GLOBAL_PROJECT_CWD = '__global__'

const VALID_STATUSES = new Set<TaskStatus>(['todo', 'doing', 'review', 'failed', 'done'])
const VALID_PRIORITIES = new Set<TaskPriority>(['urgent', 'high', 'medium', 'low'])
const VALID_TYPES = new Set<TaskType>(['feature', 'bug', 'optimize', 'research', 'chore'])
const VALID_VERIFY = new Set<VerificationStatus>(['unproven', 'passed', 'failed'])
const PRIORITY_RANK: Record<TaskPriority, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
}

interface ProjectRow {
  id: string
  name: string
  cwd: string
  workspace_id: string
  git_remote: string
  github_repo: string
  created_at: string
}

interface TaskRow {
  id: string
  project_id: string
  title: string
  description: string
  acceptance_criteria: string
  status: string
  priority: string
  task_type: string
  assignee: string
  assignee_type: string
  assignee_id: string
  assignee_label: string
  session_id: string
  requires_review: number
  review_status: string
  review_note: string
  retry_count: number
  max_retries: number
  last_error: string
  next_task_template_json: string | null
  chained_task_id: string
  verification_command: string
  verification_status: string
  result_summary: string
  source: string
  source_ref: string
  source_url: string
  created_at: string
  updated_at: string
}

interface DepRow {
  task_id: string
  depends_on_id: string
}

interface CommentRow {
  id: number
  task_id: string
  author_type: string
  author_name: string
  content: string
  created_at: string
}

interface AuditRow {
  id: number
  task_id: string
  actor: string
  action: string
  from_status: string | null
  to_status: string | null
  detail_json: string | null
  created_at: string
}

interface ArchiveRow {
  id: number
  session_id: string
  workspace: string
  direction: string
  content: string
  created_at: string
}

interface ActionCardRow {
  id: string
  task_id: string
  project_id: string
  session_id: string
  kind: string
  title: string
  prompt: string
  urgency: string
  options_json: string
  allow_custom_input: number
  min_select: number
  max_select: number
  status: string
  selected_options_json: string
  custom_note: string
  answered_by: string
  answered_at: string
  expires_at: string
  im_deliveries_json: string
  created_at: string
  updated_at: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function normalizeTaskId(raw: string): string {
  const cleaned = String(raw ?? '').trim().toUpperCase()
  if (/^T-\d{1,6}$/.test(cleaned)) return cleaned
  if (/^\d{1,6}$/.test(cleaned)) return `T-${cleaned.padStart(3, '0')}`
  throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Invalid task id "${raw}" (expected T-NNN)`)
}

function castRows<T>(rows: unknown): T[] {
  return rows as T[]
}

function castRow<T>(row: unknown): T {
  return row as T
}

function parseTemplate(raw: string | null): NextTaskTemplate | null {
  if (!raw) return null
  let parsed: NextTaskTemplate | null = null
  try {
    parsed = JSON.parse(raw) as NextTaskTemplate
  }
  catch (_malformedJson) {
    // Ignore malformed JSON template.
    return null
  }
  if (parsed && typeof parsed === 'object' && typeof parsed.title === 'string' && parsed.title.trim()) {
    return parsed
  }
  return null
}

function mapProject(row: ProjectRow): ProjectRecord {
  return {
    id: row.id,
    name: row.name,
    cwd: row.cwd,
    workspaceId: row.workspace_id || '',
    gitRemote: row.git_remote || '',
    githubRepo: row.github_repo || '',
    createdAt: row.created_at,
  }
}

function mapTask(row: TaskRow): TaskRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    description: row.description,
    acceptanceCriteria: row.acceptance_criteria,
    status: row.status as TaskStatus,
    priority: row.priority as TaskPriority,
    taskType: row.task_type as TaskType,
    assignee: row.assignee_label || row.assignee,
    assigneeType: (row.assignee_type === 'model' || row.assignee_type === 'bot' ? row.assignee_type : 'unassigned') as AssigneeType,
    assigneeId: row.assignee_id || '',
    assigneeLabel: row.assignee_label || row.assignee || '',
    sessionId: row.session_id,
    requiresReview: row.requires_review === 1,
    reviewStatus: row.review_status as ReviewStatus,
    reviewNote: row.review_note,
    retryCount: row.retry_count,
    maxRetries: row.max_retries,
    lastError: row.last_error,
    nextTaskTemplate: parseTemplate(row.next_task_template_json),
    chainedTaskId: row.chained_task_id,
    verificationCommand: row.verification_command,
    verificationStatus: row.verification_status as VerificationStatus,
    resultSummary: row.result_summary,
    source: (row.source || 'kanban_ui') as TaskSource,
    sourceRef: row.source_ref || '',
    sourceUrl: row.source_url || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function sanitizeFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map(t => t.replace(/"/g, '""'))
    .filter(Boolean)
  if (tokens.length === 0) return ''
  return tokens.map(t => `"${t}"`).join(' AND ')
}

export class TaskBoardStore {
  private readonly db: DatabaseSync
  private txDepth = 0

  constructor(dbPath: string = DEFAULT_TASK_BOARD_DB) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;')
    }
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.initSchema()
  }

  close(): void {
    this.db.close()
  }

  private withTransaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      return fn()
    }
    this.db.exec('BEGIN IMMEDIATE')
    this.txDepth++
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    }
    catch (err) {
      try {
        this.db.exec('ROLLBACK')
      }
      catch (_rollbackErr) {
        // Ignore rollback failure after an aborted transaction.
      }
      throw err
    }
    finally {
      this.txDepth--
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        cwd TEXT NOT NULL UNIQUE,
        workspace_id TEXT NOT NULL DEFAULT '',
        git_remote TEXT NOT NULL DEFAULT '',
        github_repo TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS board_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        acceptance_criteria TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'todo',
        priority TEXT NOT NULL DEFAULT 'medium',
        task_type TEXT NOT NULL DEFAULT 'feature',
        assignee TEXT NOT NULL DEFAULT '',
        assignee_type TEXT NOT NULL DEFAULT 'unassigned',
        assignee_id TEXT NOT NULL DEFAULT '',
        assignee_label TEXT NOT NULL DEFAULT '',
        session_id TEXT NOT NULL DEFAULT '',
        requires_review INTEGER NOT NULL DEFAULT 0,
        review_status TEXT NOT NULL DEFAULT 'none',
        review_note TEXT NOT NULL DEFAULT '',
        retry_count INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 2,
        last_error TEXT NOT NULL DEFAULT '',
        next_task_template_json TEXT,
        chained_task_id TEXT NOT NULL DEFAULT '',
        verification_command TEXT NOT NULL DEFAULT '',
        verification_status TEXT NOT NULL DEFAULT 'unproven',
        result_summary TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'kanban_ui',
        source_ref TEXT NOT NULL DEFAULT '',
        source_url TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_project_status ON tasks(project_id, status);

      CREATE TABLE IF NOT EXISTS task_dependencies (
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        depends_on_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (task_id, depends_on_id),
        CHECK (task_id != depends_on_id)
      );

      CREATE INDEX IF NOT EXISTS idx_task_deps_depends_on ON task_dependencies(depends_on_id);

      CREATE TABLE IF NOT EXISTS task_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        author_type TEXT NOT NULL,
        author_name TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id, id);

      CREATE TABLE IF NOT EXISTS task_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT,
        detail_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_task_audit_task ON task_audit_log(task_id, id);

      CREATE TABLE IF NOT EXISTS conversation_archives (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        workspace TEXT NOT NULL,
        direction TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS conversation_archives_fts USING fts5(
        content,
        workspace,
        session_id,
        content='conversation_archives',
        content_rowid='id'
      );

      CREATE TRIGGER IF NOT EXISTS trg_conv_archives_ai AFTER INSERT ON conversation_archives BEGIN
        INSERT INTO conversation_archives_fts(rowid, content, workspace, session_id)
        VALUES (new.id, new.content, new.workspace, new.session_id);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_conv_archives_ad AFTER DELETE ON conversation_archives BEGIN
        INSERT INTO conversation_archives_fts(conversation_archives_fts, rowid, content, workspace, session_id)
        VALUES ('delete', old.id, old.content, old.workspace, old.session_id);
      END;

      CREATE TABLE IF NOT EXISTS action_cards (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL DEFAULT '',
        project_id TEXT NOT NULL DEFAULT 'proj-global',
        session_id TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'approval',
        title TEXT NOT NULL,
        prompt TEXT NOT NULL DEFAULT '',
        urgency TEXT NOT NULL DEFAULT 'normal',
        options_json TEXT NOT NULL DEFAULT '[]',
        allow_custom_input INTEGER NOT NULL DEFAULT 1,
        min_select INTEGER NOT NULL DEFAULT 1,
        max_select INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'pending',
        selected_options_json TEXT NOT NULL DEFAULT '[]',
        custom_note TEXT NOT NULL DEFAULT '',
        answered_by TEXT NOT NULL DEFAULT '',
        answered_at TEXT NOT NULL DEFAULT '',
        expires_at TEXT NOT NULL DEFAULT '',
        im_deliveries_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_action_cards_status ON action_cards(status, updated_at);
      CREATE INDEX IF NOT EXISTS idx_action_cards_task ON action_cards(task_id, status);
    `)

    // Idempotent column migration for existing board.db files
    const projCols = new Set(
      castRows<{ name: string }>(this.db.prepare('PRAGMA table_info(projects)').all()).map(c => c.name),
    )
    if (!projCols.has('workspace_id')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN workspace_id TEXT NOT NULL DEFAULT \'\';')
    }
    if (!projCols.has('git_remote')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN git_remote TEXT NOT NULL DEFAULT \'\';')
    }
    if (!projCols.has('github_repo')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN github_repo TEXT NOT NULL DEFAULT \'\';')
    }
    const colNames = new Set(
      castRows<{ name: string }>(this.db.prepare('PRAGMA table_info(tasks)').all()).map(c => c.name),
    )
    if (!colNames.has('assignee_type')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN assignee_type TEXT NOT NULL DEFAULT \'unassigned\';')
    }
    if (!colNames.has('assignee_id')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN assignee_id TEXT NOT NULL DEFAULT \'\';')
    }
    if (!colNames.has('assignee_label')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN assignee_label TEXT NOT NULL DEFAULT \'\';')
    }
    if (!colNames.has('source')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN source TEXT NOT NULL DEFAULT \'kanban_ui\';')
    }
    if (!colNames.has('source_ref')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN source_ref TEXT NOT NULL DEFAULT \'\';')
    }
    if (!colNames.has('source_url')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN source_url TEXT NOT NULL DEFAULT \'\';')
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_source_ref ON tasks(source_ref);')
  }

  // ── Settings (MCP token, Webhook secret, GitHub writeback) ─────────────────

  private getSettingRaw(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM board_settings WHERE key = ?').get(key) as { value: string } | undefined
    return row ? row.value : null
  }

  private setSettingRaw(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO board_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }

  getSettings(): BoardSettings {
    let mcpToken = this.getSettingRaw('mcp_token')
    if (!mcpToken) {
      mcpToken = `dsh_tb_${randomBytes(20).toString('hex')}`
      this.setSettingRaw('mcp_token', mcpToken)
    }
    let webhookSecret = this.getSettingRaw('webhook_secret')
    if (!webhookSecret) {
      webhookSecret = `dsh_wh_${randomBytes(16).toString('hex')}`
      this.setSettingRaw('webhook_secret', webhookSecret)
    }
    const mcpEnabled = (this.getSettingRaw('mcp_enabled') ?? 'true') === 'true'
    const githubAutoWriteback = (this.getSettingRaw('github_auto_writeback') ?? 'false') === 'true'
    const defaultIngestProjectId = this.getSettingRaw('default_ingest_project_id') || GLOBAL_PROJECT_ID
    const notifyOtherChannelsOnResolve = (this.getSettingRaw('notify_other_channels_on_resolve') ?? 'true') === 'true'
    const rawTtl = Number(this.getSettingRaw('default_action_ttl_minutes') ?? '0')
    const defaultActionTtlMinutes = Number.isFinite(rawTtl) && rawTtl > 0 ? Math.floor(rawTtl) : 0
    let imOutboundTargets: ImOutboundTarget[] = []
    try {
      const parsed = JSON.parse(this.getSettingRaw('im_outbound_targets_json') ?? '[]')
      if (Array.isArray(parsed)) imOutboundTargets = parsed as ImOutboundTarget[]
    }
    catch (_err) {
      imOutboundTargets = []
    }
    return {
      mcpEnabled,
      mcpToken,
      webhookSecret,
      githubAutoWriteback,
      defaultIngestProjectId,
      notifyOtherChannelsOnResolve,
      defaultActionTtlMinutes,
      imOutboundTargets,
    }
  }

  updateSettings(patch: {
    mcpEnabled?: boolean | undefined
    mcpToken?: string | undefined
    webhookSecret?: string | undefined
    githubAutoWriteback?: boolean | undefined
    defaultIngestProjectId?: string | undefined
    notifyOtherChannelsOnResolve?: boolean | undefined
    defaultActionTtlMinutes?: number | undefined
    imOutboundTargets?: readonly ImOutboundTarget[] | undefined
  }): BoardSettings {
    if (typeof patch.mcpEnabled === 'boolean') {
      this.setSettingRaw('mcp_enabled', patch.mcpEnabled ? 'true' : 'false')
    }
    if (typeof patch.mcpToken === 'string' && patch.mcpToken.trim()) {
      this.setSettingRaw('mcp_token', patch.mcpToken.trim())
    }
    if (typeof patch.webhookSecret === 'string' && patch.webhookSecret.trim()) {
      this.setSettingRaw('webhook_secret', patch.webhookSecret.trim())
    }
    if (typeof patch.githubAutoWriteback === 'boolean') {
      this.setSettingRaw('github_auto_writeback', patch.githubAutoWriteback ? 'true' : 'false')
    }
    if (typeof patch.defaultIngestProjectId === 'string' && patch.defaultIngestProjectId.trim()) {
      this.setSettingRaw('default_ingest_project_id', patch.defaultIngestProjectId.trim())
    }
    if (typeof patch.notifyOtherChannelsOnResolve === 'boolean') {
      this.setSettingRaw('notify_other_channels_on_resolve', patch.notifyOtherChannelsOnResolve ? 'true' : 'false')
    }
    if (typeof patch.defaultActionTtlMinutes === 'number' && Number.isFinite(patch.defaultActionTtlMinutes)) {
      this.setSettingRaw('default_action_ttl_minutes', String(Math.max(0, Math.floor(patch.defaultActionTtlMinutes))))
    }
    if (Array.isArray(patch.imOutboundTargets)) {
      this.setSettingRaw('im_outbound_targets_json', JSON.stringify(patch.imOutboundTargets))
    }
    return this.getSettings()
  }

  rotateToken(kind: 'mcp' | 'webhook'): BoardSettings {
    if (kind === 'mcp') {
      this.setSettingRaw('mcp_token', `dsh_tb_${randomBytes(20).toString('hex')}`)
    }
    else {
      this.setSettingRaw('webhook_secret', `dsh_wh_${randomBytes(16).toString('hex')}`)
    }
    return this.getSettings()
  }

  // ── Projects ───────────────────────────────────────────────────────────────

  ensureGlobalProject(): ProjectRecord {
    const existing = this.db
      .prepare('SELECT id, name, cwd, workspace_id, git_remote, github_repo, created_at FROM projects WHERE id = ?')
      .get(GLOBAL_PROJECT_ID) as ProjectRow | undefined
    if (existing) return mapProject(existing)
    const ts = nowIso()
    this.db
      .prepare('INSERT INTO projects (id, name, cwd, workspace_id, git_remote, github_repo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(GLOBAL_PROJECT_ID, '全局', GLOBAL_PROJECT_CWD, '', '', '', ts)
    return { id: GLOBAL_PROJECT_ID, name: '全局', cwd: GLOBAL_PROJECT_CWD, workspaceId: '', gitRemote: '', githubRepo: '', createdAt: ts }
  }

  ensureProject(cwd: string, name?: string, workspaceId?: string): ProjectRecord {
    if (!cwd || cwd.trim() === GLOBAL_PROJECT_CWD) {
      return this.ensureGlobalProject()
    }
    const normalizedCwd = resolve(cwd)
    const existing = this.db
      .prepare('SELECT id, name, cwd, workspace_id, git_remote, github_repo, created_at FROM projects WHERE cwd = ?')
      .get(normalizedCwd) as ProjectRow | undefined
    if (existing) {
      const nextName = name && name.trim() ? name.trim() : existing.name
      const nextWsId = workspaceId && workspaceId.trim() ? workspaceId.trim() : existing.workspace_id
      if (nextName !== existing.name || nextWsId !== existing.workspace_id) {
        this.db
          .prepare('UPDATE projects SET name = ?, workspace_id = ? WHERE id = ?')
          .run(nextName, nextWsId, existing.id)
        return { ...mapProject(existing), name: nextName, workspaceId: nextWsId }
      }
      return mapProject(existing)
    }

    const id = `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const displayName = (name && name.trim()) || basename(normalizedCwd) || 'workspace'
    const wsId = (workspaceId && workspaceId.trim()) || ''
    const ts = nowIso()
    this.db
      .prepare('INSERT INTO projects (id, name, cwd, workspace_id, git_remote, github_repo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, displayName, normalizedCwd, wsId, '', '', ts)
    return { id, name: displayName, cwd: normalizedCwd, workspaceId: wsId, gitRemote: '', githubRepo: '', createdAt: ts }
  }

  updateProjectGitInfo(projectId: string, gitRemote: string, githubRepo: string): ProjectRecord {
    const proj = this.getProject(projectId)
    this.db
      .prepare('UPDATE projects SET git_remote = ?, github_repo = ? WHERE id = ?')
      .run(gitRemote, githubRepo, proj.id)
    return { ...proj, gitRemote, githubRepo }
  }

  syncWorkspaces(workspaces: ReadonlyArray<{ id: string; path: string; title: string }>): ProjectRecord[] {
    return this.withTransaction(() => {
      const synced: ProjectRecord[] = []
      for (const ws of workspaces) {
        if (!ws.path || !ws.path.trim()) continue
        synced.push(this.ensureProject(ws.path, ws.title, ws.id))
      }
      return synced
    })
  }

  listProjects(): ProjectRecord[] {
    const rows = castRows<ProjectRow>(this.db
      .prepare('SELECT id, name, cwd, workspace_id, git_remote, github_repo, created_at FROM projects ORDER BY created_at ASC')
      .all())
    return rows.map(mapProject)
  }

  getProject(projectId: string): ProjectRecord {
    const row = this.db
      .prepare('SELECT id, name, cwd, workspace_id, git_remote, github_repo, created_at FROM projects WHERE id = ?')
      .get(projectId) as ProjectRow | undefined
    if (!row) {
      throw new TaskBoardError('PROJECT_NOT_FOUND', `Project "${projectId}" not found`)
    }
    return mapProject(row)
  }

  // ── Internal helpers ───────────────────────────────────────────────────────

  private allocateTaskId(explicitId?: string): string {
    if (explicitId) {
      const normalized = normalizeTaskId(explicitId)
      const exists = this.db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(normalized)
      if (!exists) return normalized
    }
    const rows = castRows<{ id: string }>(this.db.prepare('SELECT id FROM tasks').all())
    let maxNum = 0
    for (const row of rows) {
      const m = /^T-(\d+)$/i.exec(row.id)
      if (m && m[1]) {
        const n = Number.parseInt(m[1], 10)
        if (n > maxNum) maxNum = n
      }
    }
    return `T-${String(maxNum + 1).padStart(3, '0')}`
  }

  private getTaskRowOrThrow(taskId: string): TaskRow {
    const id = normalizeTaskId(taskId)
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined
    if (!row) {
      throw new TaskBoardError('TASK_NOT_FOUND', `Task "${id}" not found`)
    }
    return row
  }

  private writeAudit(
    taskId: string,
    actor: string,
    action: string,
    fromStatus: TaskStatus | null,
    toStatus: TaskStatus | null,
    detail?: Record<string, unknown>,
  ): void {
    this.db
      .prepare(
        'INSERT INTO task_audit_log (task_id, actor, action, from_status, to_status, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        taskId,
        actor || 'system',
        action,
        fromStatus,
        toStatus,
        detail ? JSON.stringify(detail) : null,
        nowIso(),
      )
  }

  private insertComment(
    taskId: string,
    authorType: CommentAuthorType,
    authorName: string,
    content: string,
  ): TaskComment {
    const trimmed = content.trim()
    if (!trimmed) {
      throw new TaskBoardError('TASK_INVALID_ARGUMENT', 'Comment content cannot be empty')
    }
    const ts = nowIso()
    const info = this.db
      .prepare(
        'INSERT INTO task_comments (task_id, author_type, author_name, content, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(taskId, authorType, authorName || authorType, trimmed, ts)
    return {
      id: Number(info.lastInsertRowid),
      taskId,
      authorType,
      authorName: authorName || authorType,
      content: trimmed,
      createdAt: ts,
    }
  }

  private wouldCreateCycle(taskId: string, dependsOnId: string): boolean {
    if (taskId === dependsOnId) return true
    // Follow existing dependency edges starting from dependsOnId.
    // If taskId is reachable, adding taskId -> dependsOnId creates a cycle.
    const visited = new Set<string>()
    const stack: string[] = [dependsOnId]
    const stmt = this.db.prepare('SELECT depends_on_id FROM task_dependencies WHERE task_id = ?')
    while (stack.length > 0) {
      const current = stack.pop()
      if (!current) continue
      if (current === taskId) return true
      if (visited.has(current)) continue
      visited.add(current)
      const rows = castRows<{ depends_on_id: string }>(stmt.all(current))
      for (const r of rows) {
        if (!visited.has(r.depends_on_id)) {
          stack.push(r.depends_on_id)
        }
      }
    }
    return false
  }

  private getUnresolvedBlockers(taskId: string): string[] {
    const rows = castRows<{ depends_on_id: string }>(this.db
      .prepare(
        `SELECT d.depends_on_id
         FROM task_dependencies d
         JOIN tasks t ON t.id = d.depends_on_id
         WHERE d.task_id = ? AND t.status != 'done'
         ORDER BY d.depends_on_id ASC`,
      )
      .all(taskId))
    return rows.map(r => r.depends_on_id)
  }

  private buildTaskViewsForRows(rows: readonly TaskRow[]): TaskView[] {
    const records = rows.map(mapTask)
    const statusMap = new Map<string, TaskStatus>(records.map(t => [t.id, t.status]))
    const projectMap = new Map<string, ProjectRecord>(this.listProjects().map(p => [p.id, p]))

    const depRows = castRows<DepRow>(this.db
      .prepare('SELECT task_id, depends_on_id FROM task_dependencies')
      .all())

    const taskIdSet = new Set(records.map(r => r.id))
    const blockedByMap = new Map<string, string[]>()
    const unblocksMap = new Map<string, string[]>()
    for (const r of depRows) {
      if (!taskIdSet.has(r.task_id) && !taskIdSet.has(r.depends_on_id)) continue
      const list = blockedByMap.get(r.task_id) ?? []
      list.push(r.depends_on_id)
      blockedByMap.set(r.task_id, list)

      const rev = unblocksMap.get(r.depends_on_id) ?? []
      rev.push(r.task_id)
      unblocksMap.set(r.depends_on_id, rev)
    }

    const depthMemo = new Map<string, number>()
    const computeDepth = (id: string, visiting = new Set<string>()): number => {
      const cached = depthMemo.get(id)
      if (cached !== undefined) return cached
      if (visiting.has(id)) return 0
      visiting.add(id)
      const deps = blockedByMap.get(id) ?? []
      let maxParent = -1
      for (const depId of deps) {
        const d = computeDepth(depId, visiting)
        if (d > maxParent) maxParent = d
      }
      visiting.delete(id)
      const depth = maxParent + 1
      depthMemo.set(id, depth)
      return depth
    }

    const views: TaskView[] = records.map((rec) => {
      const proj = projectMap.get(rec.projectId)
      const blockedBy = (blockedByMap.get(rec.id) ?? []).slice().sort()
      const unresolvedBlockers = blockedBy.filter(depId => statusMap.get(depId) !== 'done')
      const unblocks = (unblocksMap.get(rec.id) ?? []).slice().sort()
      const isReady = rec.status === 'todo' && unresolvedBlockers.length === 0
      return {
        ...rec,
        projectName: proj?.name ?? '全局',
        projectWorkspaceId: proj?.workspaceId ?? '',
        blockedBy,
        unresolvedBlockers,
        unblocks,
        isReady,
        dagDepth: computeDepth(rec.id),
      }
    })

    views.sort((a, b) => {
      const pa = PRIORITY_RANK[a.priority] ?? 9
      const pb = PRIORITY_RANK[b.priority] ?? 9
      if (pa !== pb) return pa - pb
      return a.id.localeCompare(b.id, undefined, { numeric: true })
    })
    return views
  }

  private buildProjectTaskViews(projectId: string): TaskView[] {
    const rows = castRows<TaskRow>(this.db
      .prepare('SELECT * FROM tasks WHERE project_id = ?')
      .all(projectId))
    return this.buildTaskViewsForRows(rows)
  }

  private buildAllTaskViews(): TaskView[] {
    const rows = castRows<TaskRow>(this.db
      .prepare('SELECT * FROM tasks')
      .all())
    return this.buildTaskViewsForRows(rows)
  }

  private spawnChainedTaskIfConfigured(parentRow: TaskRow, actor: string): TaskView | null {
    if (parentRow.chained_task_id) return null
    const template = parseTemplate(parentRow.next_task_template_json)
    if (!template) return null

    const upstreamBlock = parentRow.result_summary.trim()
      ? `\n\n[Upstream ${parentRow.id} Result]\n${parentRow.result_summary.trim()}`
      : `\n\n[Upstream ${parentRow.id} Completed]`
    const description = `${(template.description ?? '').trim()}${upstreamBlock}`.trim()

    const child = this.createTask({
      projectId: parentRow.project_id,
      title: template.title,
      description,
      acceptanceCriteria: template.acceptanceCriteria ?? '',
      priority: template.priority ?? (parentRow.priority as TaskPriority),
      taskType: template.taskType ?? (parentRow.task_type as TaskType),
      assignee: template.assignee ?? '',
      requiresReview: template.requiresReview ?? false,
      maxRetries: template.maxRetries ?? 2,
      verificationCommand: template.verificationCommand ?? '',
      nextTaskTemplate: template.nextTaskTemplate ?? null,
      dependsOn: [parentRow.id],
      actor: 'system:chaining',
    })

    this.db
      .prepare('UPDATE tasks SET chained_task_id = ?, updated_at = ? WHERE id = ?')
      .run(child.id, nowIso(), parentRow.id)

    this.insertComment(
      parentRow.id,
      'system',
      'task-board',
      `Auto-chained downstream task ${child.id}: ${child.title}`,
    )
    this.writeAudit(parentRow.id, actor, 'chain_spawn', 'done', 'done', {
      chainedTaskId: child.id,
    })
    return child
  }

  // ── CRUD & Queries ─────────────────────────────────────────────────────────

  createTask(input: CreateTaskInput): TaskView {
    return this.withTransaction(() => {
      this.getProject(input.projectId)
      const title = String(input.title ?? '').trim()
      if (!title) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', 'Task title is required')
      }
      const priority: TaskPriority = input.priority ?? 'medium'
      if (!VALID_PRIORITIES.has(priority)) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Invalid priority "${priority}"`)
      }
      const taskType: TaskType = input.taskType ?? inferTaskType(title, String(input.description ?? ''))
      if (!VALID_TYPES.has(taskType)) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Invalid taskType "${taskType}"`)
      }
      const initialStatus: TaskStatus = input.initialStatus ?? 'todo'
      if (!VALID_STATUSES.has(initialStatus)) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Invalid status "${initialStatus}"`)
      }
      const maxRetries = typeof input.maxRetries === 'number' && Number.isFinite(input.maxRetries)
        ? Math.max(0, Math.floor(input.maxRetries))
        : 2

      const assigneeType: AssigneeType = input.assigneeType ?? 'unassigned'
      const assigneeId = String(input.assigneeId ?? '').trim()
      const assigneeLabel = String(input.assigneeLabel ?? input.assignee ?? '').trim()
      const sessionId = String(input.sessionId ?? '').trim()

      const source: TaskSource = input.source ?? 'kanban_ui'
      const sourceRef = String(input.sourceRef ?? '').trim()
      const sourceUrl = String(input.sourceUrl ?? '').trim()

      const id = this.allocateTaskId(input.explicitId)
      const ts = nowIso()
      const actor = input.actor ?? 'human'

      this.db
        .prepare(
          `INSERT INTO tasks (
            id, project_id, title, description, acceptance_criteria,
            status, priority, task_type, assignee, assignee_type, assignee_id, assignee_label, session_id,
            requires_review, review_status, review_note,
            retry_count, max_retries, last_error,
            next_task_template_json, chained_task_id,
            verification_command, verification_status, result_summary,
            source, source_ref, source_url,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none', '', 0, ?, '', ?, '', ?, 'unproven', '', ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          title,
          String(input.description ?? ''),
          String(input.acceptanceCriteria ?? ''),
          initialStatus,
          priority,
          taskType,
          assigneeLabel,
          assigneeType,
          assigneeId,
          assigneeLabel,
          sessionId,
          input.requiresReview ? 1 : 0,
          maxRetries,
          input.nextTaskTemplate ? JSON.stringify(input.nextTaskTemplate) : null,
          String(input.verificationCommand ?? ''),
          source,
          sourceRef,
          sourceUrl,
          ts,
          ts,
        )

      for (const rawDep of input.dependsOn ?? []) {
        this.addDependency(id, rawDep, actor)
      }

      this.writeAudit(id, actor, 'create', null, initialStatus, {
        title,
        priority,
        requiresReview: Boolean(input.requiresReview),
      })

      return this.getTask(id)
    })
  }

  getTask(taskId: string): TaskView {
    const row = this.getTaskRowOrThrow(taskId)
    const views = this.buildProjectTaskViews(row.project_id)
    const found = views.find(v => v.id === row.id)
    if (!found) {
      throw new TaskBoardError('TASK_NOT_FOUND', `Task "${row.id}" not found`)
    }
    return found
  }

  findTaskBySourceRef(sourceRef: string): TaskView | null {
    const clean = String(sourceRef ?? '').trim()
    if (!clean) return null
    const row = this.db
      .prepare('SELECT id FROM tasks WHERE source_ref = ? LIMIT 1')
      .get(clean) as { id: string } | undefined
    return row ? this.getTask(row.id) : null
  }

  listTasks(
    projectId: string,
    filters?: {
      status?: TaskStatus | undefined
      priority?: TaskPriority | undefined
      readyOnly?: boolean | undefined
      assignee?: string | undefined
    },
  ): TaskView[] {
    this.getProject(projectId)
    let views = this.buildProjectTaskViews(projectId)
    if (filters?.status) views = views.filter(t => t.status === filters.status)
    if (filters?.priority) views = views.filter(t => t.priority === filters.priority)
    if (filters?.readyOnly) views = views.filter(t => t.isReady)
    if (filters?.assignee) views = views.filter(t => t.assignee === filters.assignee)
    return views
  }

  getReadyTasks(projectId: string): TaskView[] {
    return this.listTasks(projectId, { readyOnly: true })
  }

  updateTask(taskId: string, patch: UpdateTaskInput): TaskView {
    return this.withTransaction(() => {
      const row = this.getTaskRowOrThrow(taskId)
      const nextTitle = patch.title !== undefined ? patch.title.trim() : row.title
      if (!nextTitle) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', 'Task title cannot be empty')
      }
      const nextPriority = patch.priority ?? (row.priority as TaskPriority)
      if (!VALID_PRIORITIES.has(nextPriority)) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Invalid priority "${nextPriority}"`)
      }
      const nextType = patch.taskType ?? (row.task_type as TaskType)
      if (!VALID_TYPES.has(nextType)) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Invalid taskType "${nextType}"`)
      }
      const nextVerify = patch.verificationStatus ?? (row.verification_status as VerificationStatus)
      if (!VALID_VERIFY.has(nextVerify)) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Invalid verificationStatus "${nextVerify}"`)
      }
      const nextMaxRetries = patch.maxRetries !== undefined
        ? Math.max(0, Math.floor(patch.maxRetries))
        : row.max_retries

      const nextTemplateJson = patch.nextTaskTemplate === undefined
        ? row.next_task_template_json
        : patch.nextTaskTemplate === null
          ? null
          : JSON.stringify(patch.nextTaskTemplate)

      const nextAssigneeType: AssigneeType = patch.assigneeType ?? (row.assignee_type as AssigneeType)
      const nextAssigneeId = patch.assigneeId !== undefined ? patch.assigneeId.trim() : row.assignee_id
      const nextAssigneeLabel = patch.assigneeLabel !== undefined
        ? patch.assigneeLabel.trim()
        : patch.assignee !== undefined
          ? patch.assignee.trim()
          : (row.assignee_label || row.assignee)

      const ts = nowIso()
      this.db
        .prepare(
          `UPDATE tasks SET
            title = ?,
            description = ?,
            acceptance_criteria = ?,
            priority = ?,
            task_type = ?,
            assignee = ?,
            assignee_type = ?,
            assignee_id = ?,
            assignee_label = ?,
            session_id = ?,
            requires_review = ?,
            max_retries = ?,
            verification_command = ?,
            verification_status = ?,
            next_task_template_json = ?,
            updated_at = ?
          WHERE id = ?`,
        )
        .run(
          nextTitle,
          patch.description !== undefined ? patch.description : row.description,
          patch.acceptanceCriteria !== undefined ? patch.acceptanceCriteria : row.acceptance_criteria,
          nextPriority,
          nextType,
          nextAssigneeLabel,
          nextAssigneeType,
          nextAssigneeId,
          nextAssigneeLabel,
          patch.sessionId !== undefined ? patch.sessionId : row.session_id,
          patch.requiresReview !== undefined ? (patch.requiresReview ? 1 : 0) : row.requires_review,
          nextMaxRetries,
          patch.verificationCommand !== undefined ? patch.verificationCommand : row.verification_command,
          nextVerify,
          nextTemplateJson,
          ts,
          row.id,
        )

      this.writeAudit(row.id, patch.actor ?? 'human', 'update', row.status as TaskStatus, row.status as TaskStatus)
      return this.getTask(row.id)
    })
  }

  deleteTask(taskId: string, actor = 'human'): void {
    this.withTransaction(() => {
      const row = this.getTaskRowOrThrow(taskId)
      this.db.prepare('DELETE FROM tasks WHERE id = ?').run(row.id)
      this.writeAudit(row.id, actor, 'delete', row.status as TaskStatus, null)
    })
  }

  // ── DAG Dependencies ───────────────────────────────────────────────────────

  addDependency(taskId: string, dependsOnId: string, actor = 'human'): TaskView {
    return this.withTransaction(() => {
      const task = this.getTaskRowOrThrow(taskId)
      const dep = this.getTaskRowOrThrow(dependsOnId)
      if (task.project_id !== dep.project_id) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', 'Dependencies must belong to the same project')
      }
      if (this.wouldCreateCycle(task.id, dep.id)) {
        throw new TaskBoardError(
          'TASK_DEPENDENCY_CYCLE',
          `Adding dependency ${task.id} -> ${dep.id} would create a cycle`,
          { taskId: task.id, dependsOnId: dep.id },
        )
      }
      this.db
        .prepare('INSERT OR IGNORE INTO task_dependencies (task_id, depends_on_id, created_at) VALUES (?, ?, ?)')
        .run(task.id, dep.id, nowIso())
      this.writeAudit(task.id, actor, 'dep_add', task.status as TaskStatus, task.status as TaskStatus, {
        dependsOnId: dep.id,
      })
      return this.getTask(task.id)
    })
  }

  removeDependency(taskId: string, dependsOnId: string, actor = 'human'): TaskView {
    return this.withTransaction(() => {
      const task = this.getTaskRowOrThrow(taskId)
      const depId = normalizeTaskId(dependsOnId)
      this.db
        .prepare('DELETE FROM task_dependencies WHERE task_id = ? AND depends_on_id = ?')
        .run(task.id, depId)
      this.writeAudit(task.id, actor, 'dep_remove', task.status as TaskStatus, task.status as TaskStatus, {
        dependsOnId: depId,
      })
      return this.getTask(task.id)
    })
  }

  // ── Orchestration State Machine ────────────────────────────────────────────

  startTask(
    taskId: string,
    opts?: { assignee?: string | undefined; sessionId?: string | undefined; actor?: string | undefined },
  ): TaskView {
    return this.withTransaction(() => {
      const row = this.getTaskRowOrThrow(taskId)
      if (row.status !== 'todo') {
        throw new TaskBoardError(
          'TASK_INVALID_TRANSITION',
          `Cannot start task ${row.id} from status "${row.status}" (must be "todo")`,
        )
      }
      const blockers = this.getUnresolvedBlockers(row.id)
      if (blockers.length > 0) {
        throw new TaskBoardError(
          'TASK_BLOCKED_BY_DEPENDENCIES',
          `Task ${row.id} is blocked by incomplete dependencies: ${blockers.join(', ')}`,
          { blockers },
        )
      }
      const ts = nowIso()
      this.db
        .prepare(
          'UPDATE tasks SET status = \'doing\', assignee = ?, session_id = ?, updated_at = ? WHERE id = ?',
        )
        .run(
          opts?.assignee !== undefined ? opts.assignee : row.assignee,
          opts?.sessionId !== undefined ? opts.sessionId : row.session_id,
          ts,
          row.id,
        )
      this.writeAudit(row.id, opts?.actor ?? opts?.assignee ?? 'agent', 'start', 'todo', 'doing')
      return this.getTask(row.id)
    })
  }

  claimNextTask(projectId: string, opts?: { assignee?: string | undefined; sessionId?: string | undefined }): TaskView | null {
    return this.withTransaction(() => {
      const ready = this.getReadyTasks(projectId)
      const target = ready[0]
      if (!target) return null
      return this.startTask(target.id, {
        assignee: opts?.assignee || 'agent',
        sessionId: opts?.sessionId,
        actor: opts?.assignee || 'agent',
      })
    })
  }

  completeTask(
    taskId: string,
    opts?: { summary?: string | undefined; verificationStatus?: VerificationStatus | undefined; actor?: string | undefined },
  ): TransitionOutcome {
    return this.withTransaction(() => {
      const row = this.getTaskRowOrThrow(taskId)
      if (row.status !== 'doing' && row.status !== 'todo') {
        throw new TaskBoardError(
          'TASK_INVALID_TRANSITION',
          `Cannot complete task ${row.id} from status "${row.status}"`,
        )
      }
      if (row.status === 'todo') {
        const blockers = this.getUnresolvedBlockers(row.id)
        if (blockers.length > 0) {
          throw new TaskBoardError(
            'TASK_BLOCKED_BY_DEPENDENCIES',
            `Task ${row.id} is blocked by incomplete dependencies: ${blockers.join(', ')}`,
            { blockers },
          )
        }
      }

      const actor = opts?.actor ?? row.assignee ?? 'agent'
      const summary = opts?.summary !== undefined ? opts.summary.trim() : row.result_summary
      const verify: VerificationStatus = opts?.verificationStatus ?? (row.verification_status as VerificationStatus)
      const ts = nowIso()

      // Review Gate enforcement
      if (row.requires_review === 1) {
        this.db
          .prepare(
            `UPDATE tasks SET
              status = 'review',
              review_status = 'pending',
              result_summary = ?,
              verification_status = ?,
              updated_at = ?
            WHERE id = ?`,
          )
          .run(summary, verify, ts, row.id)
        this.insertComment(
          row.id,
          'system',
          'task-board',
          `Submitted for human review${summary ? `: ${summary}` : '.'}`,
        )
        this.writeAudit(row.id, actor, 'submit_review', row.status as TaskStatus, 'review')
        return { task: this.getTask(row.id), chainedTask: null }
      }

      // Direct completion -> done + Task Chaining
      this.db
        .prepare(
          `UPDATE tasks SET
            status = 'done',
            result_summary = ?,
            verification_status = ?,
            updated_at = ?
          WHERE id = ?`,
        )
        .run(summary, verify, ts, row.id)
      this.writeAudit(row.id, actor, 'complete', row.status as TaskStatus, 'done')

      const updatedRow = this.getTaskRowOrThrow(row.id)
      const chainedTask = this.spawnChainedTaskIfConfigured(updatedRow, actor)
      return { task: this.getTask(row.id), chainedTask }
    })
  }

  approveTask(taskId: string, opts?: { note?: string | undefined; actor?: string | undefined }): TransitionOutcome {
    return this.withTransaction(() => {
      const row = this.getTaskRowOrThrow(taskId)
      if (row.status !== 'review') {
        throw new TaskBoardError(
          'TASK_REVIEW_NOT_PENDING',
          `Task ${row.id} is in status "${row.status}", not awaiting review`,
        )
      }
      const actor = opts?.actor ?? 'human'
      const note = (opts?.note ?? '').trim()
      const ts = nowIso()

      this.db
        .prepare(
          `UPDATE tasks SET
            status = 'done',
            review_status = 'approved',
            review_note = ?,
            updated_at = ?
          WHERE id = ?`,
        )
        .run(note, ts, row.id)

      this.insertComment(
        row.id,
        'human',
        actor,
        note ? `Approved: ${note}` : 'Approved review gate.',
      )
      this.writeAudit(row.id, actor, 'review_approve', 'review', 'done', note ? { note } : undefined)

      const updatedRow = this.getTaskRowOrThrow(row.id)
      const chainedTask = this.spawnChainedTaskIfConfigured(updatedRow, actor)
      return { task: this.getTask(row.id), chainedTask }
    })
  }

  rejectTask(
    taskId: string,
    opts: { note: string; actor?: string; resetToStatus?: 'todo' | 'doing' },
  ): TaskView {
    return this.withTransaction(() => {
      const row = this.getTaskRowOrThrow(taskId)
      if (row.status !== 'review') {
        throw new TaskBoardError(
          'TASK_REVIEW_NOT_PENDING',
          `Task ${row.id} is in status "${row.status}", not awaiting review`,
        )
      }
      const note = String(opts?.note ?? '').trim()
      if (!note) {
        throw new TaskBoardError('TASK_REVIEW_NOTE_REQUIRED', 'A rejection note is required')
      }
      const actor = opts.actor ?? 'human'
      const nextStatus: 'todo' | 'doing' = opts.resetToStatus === 'doing' ? 'doing' : 'todo'
      const ts = nowIso()

      this.db
        .prepare(
          `UPDATE tasks SET
            status = ?,
            review_status = 'rejected',
            review_note = ?,
            updated_at = ?
          WHERE id = ?`,
        )
        .run(nextStatus, note, ts, row.id)

      this.insertComment(row.id, 'human', actor, `Rejected: ${note}`)
      this.writeAudit(row.id, actor, 'review_reject', 'review', nextStatus, { note })
      return this.getTask(row.id)
    })
  }

  failTask(taskId: string, opts: { error: string; actor?: string }): TransitionOutcome {
    return this.withTransaction(() => {
      const row = this.getTaskRowOrThrow(taskId)
      if (row.status === 'done') {
        throw new TaskBoardError('TASK_INVALID_TRANSITION', `Cannot fail completed task ${row.id}`)
      }
      const errorMsg = String(opts?.error ?? '').trim() || 'Execution failed'
      const actor = opts?.actor ?? row.assignee ?? 'agent'
      const ts = nowIso()

      if (row.retry_count < row.max_retries) {
        const nextRetry = row.retry_count + 1
        this.db
          .prepare(
            `UPDATE tasks SET
              status = 'todo',
              retry_count = ?,
              last_error = ?,
              verification_status = 'failed',
              updated_at = ?
            WHERE id = ?`,
          )
          .run(nextRetry, errorMsg, ts, row.id)
        this.insertComment(
          row.id,
          'system',
          'task-board',
          `Attempt ${nextRetry}/${row.max_retries} failed: ${errorMsg}. Automatically returned to todo for retry.`,
        )
        this.writeAudit(row.id, actor, 'auto_retry', row.status as TaskStatus, 'todo', {
          retryCount: nextRetry,
          maxRetries: row.max_retries,
          error: errorMsg,
        })
        return { task: this.getTask(row.id), retried: true }
      }

      this.db
        .prepare(
          `UPDATE tasks SET
            status = 'failed',
            last_error = ?,
            verification_status = 'failed',
            updated_at = ?
          WHERE id = ?`,
        )
        .run(errorMsg, ts, row.id)
      this.insertComment(
        row.id,
        'system',
        'task-board',
        `Max retries (${row.max_retries}) exhausted: ${errorMsg}. Marked failed for human intervention.`,
      )
      this.writeAudit(row.id, actor, 'fail_exhausted', row.status as TaskStatus, 'failed', {
        retryCount: row.retry_count,
        maxRetries: row.max_retries,
        error: errorMsg,
      })
      return { task: this.getTask(row.id), retried: false }
    })
  }

  resetFailedTask(taskId: string, actor = 'human'): TaskView {
    return this.withTransaction(() => {
      const row = this.getTaskRowOrThrow(taskId)
      if (row.status !== 'failed') {
        throw new TaskBoardError(
          'TASK_INVALID_TRANSITION',
          `Task ${row.id} is in status "${row.status}", not "failed"`,
        )
      }
      const ts = nowIso()
      this.db
        .prepare(
          'UPDATE tasks SET status = \'todo\', retry_count = 0, last_error = \'\', updated_at = ? WHERE id = ?',
        )
        .run(ts, row.id)
      this.insertComment(row.id, 'human', actor, 'Manually reset failed task to todo (retry counter cleared).')
      this.writeAudit(row.id, actor, 'manual_reset', 'failed', 'todo')
      return this.getTask(row.id)
    })
  }

  // ── Comments & Audit ───────────────────────────────────────────────────────

  addComment(taskId: string, authorType: CommentAuthorType, authorName: string, content: string): TaskComment {
    return this.withTransaction(() => {
      const row = this.getTaskRowOrThrow(taskId)
      return this.insertComment(row.id, authorType, authorName, content)
    })
  }

  listComments(taskId: string): TaskComment[] {
    const row = this.getTaskRowOrThrow(taskId)
    const rows = castRows<CommentRow>(this.db
      .prepare('SELECT id, task_id, author_type, author_name, content, created_at FROM task_comments WHERE task_id = ? ORDER BY id ASC')
      .all(row.id))
    return rows.map(r => ({
      id: r.id,
      taskId: r.task_id,
      authorType: r.author_type as CommentAuthorType,
      authorName: r.author_name,
      content: r.content,
      createdAt: r.created_at,
    }))
  }

  listAuditLog(taskId: string): TaskAuditEntry[] {
    const row = this.getTaskRowOrThrow(taskId)
    const rows = castRows<AuditRow>(this.db
      .prepare('SELECT id, task_id, actor, action, from_status, to_status, detail_json, created_at FROM task_audit_log WHERE task_id = ? ORDER BY id ASC')
      .all(row.id))
    return rows.map(r => ({
      id: r.id,
      taskId: r.task_id,
      actor: r.actor,
      action: r.action,
      fromStatus: r.from_status as TaskStatus | null,
      toStatus: r.to_status as TaskStatus | null,
      detail: r.detail_json ? (JSON.parse(r.detail_json) as Record<string, unknown>) : null,
      createdAt: r.created_at,
    }))
  }

  // ── Autonomous Conversation Intake & Lifecycle (ported from mcp-server-box) ─

  upsertFromConversationEvent(input: {
    cwd: string
    sessionId: string
    direction: ArchiveDirection
    content: string
    assigneeType?: AssigneeType | undefined
    assigneeId?: string | undefined
    assigneeLabel?: string | undefined
  }): { appliedMode: 'log_only' | 'continue_task' | 'new_task' | 'auto_complete'; task: TaskView | null } {
    return this.withTransaction(() => {
      const cleanContent = String(input.content ?? '').trim()
      if (!cleanContent) return { appliedMode: 'log_only', task: null }

      const project = this.ensureProject(input.cwd || process.cwd())
      const cleanSession = String(input.sessionId ?? '').trim()

      const findSessionTask = (): TaskRow | undefined => {
        if (!cleanSession) return undefined
        return this.db
          .prepare(
            `SELECT * FROM tasks
             WHERE project_id = ? AND session_id = ? AND status != 'done'
             ORDER BY updated_at DESC LIMIT 1`,
          )
          .get(project.id, cleanSession) as TaskRow | undefined
      }

      const findRecentActiveTask = (maxAgeHours: number, doingOnly: boolean): TaskRow | undefined => {
        const cutoff = new Date(Date.now() - maxAgeHours * 3600 * 1000).toISOString()
        const statusClause = doingOnly ? 'status = \'doing\'' : 'status IN (\'doing\', \'review\', \'todo\')'
        return this.db
          .prepare(
            `SELECT * FROM tasks
             WHERE project_id = ? AND ${statusClause} AND updated_at >= ?
             ORDER BY updated_at DESC LIMIT 1`,
          )
          .get(project.id, cutoff) as TaskRow | undefined
      }

      if (input.direction === 'user_input') {
        // 1. Explicit task ID reference (e.g. dispatched from Kanban board "T-001") -> bind session & reuse, never duplicate
        const explicitId = extractExplicitTaskId(cleanContent)
        if (explicitId) {
          const referenced = this.db
            .prepare('SELECT * FROM tasks WHERE id = ? AND project_id = ?')
            .get(explicitId, project.id) as TaskRow | undefined
          if (referenced) {
            const ts = nowIso()
            const canStart = referenced.status === 'todo' && this.getUnresolvedBlockers(referenced.id).length === 0
            const nextStatus: TaskStatus = referenced.status === 'review' || canStart
              ? 'doing'
              : (referenced.status as TaskStatus)
            this.db
              .prepare('UPDATE tasks SET status = ?, session_id = ?, updated_at = ? WHERE id = ?')
              .run(nextStatus, cleanSession || referenced.session_id, ts, referenced.id)
            if (nextStatus !== referenced.status) {
              this.writeAudit(referenced.id, 'auto-intake', 'dispatch_bind', referenced.status as TaskStatus, nextStatus, {
                sessionId: cleanSession,
              })
            }
            return { appliedMode: 'continue_task', task: this.getTask(referenced.id) }
          }
        }

        const kind = classifyAutoUserInput(cleanContent)
        if (kind === 'log_only') {
          return { appliedMode: 'log_only', task: null }
        }

        const existing = findSessionTask()
          ?? (kind === 'short_continuation' ? findRecentActiveTask(4, false) : undefined)

        if (existing) {
          const ts = nowIso()
          const nextStatus: TaskStatus = existing.status === 'review' ? 'doing' : (existing.status as TaskStatus)
          this.db
            .prepare('UPDATE tasks SET status = ?, session_id = ?, updated_at = ? WHERE id = ?')
            .run(nextStatus, cleanSession || existing.session_id, ts, existing.id)
          this.insertComment(existing.id, 'human', 'user', cleanContent)
          if (nextStatus !== existing.status) {
            this.writeAudit(existing.id, 'auto-intake', 'continue_task', existing.status as TaskStatus, nextStatus)
          }
          return { appliedMode: 'continue_task', task: this.getTask(existing.id) }
        }

        if (kind === 'short_continuation') {
          return { appliedMode: 'log_only', task: null }
        }

        const title = extractTaskTitle(cleanContent)
        const task = this.createTask({
          projectId: project.id,
          title,
          description: cleanContent,
          taskType: inferTaskType(title, cleanContent),
          initialStatus: 'doing',
          sessionId: cleanSession,
          assigneeType: input.assigneeType ?? 'unassigned',
          assigneeId: input.assigneeId ?? '',
          assigneeLabel: input.assigneeLabel ?? '',
          source: 'dsh_chat',
          actor: 'auto-intake',
        })
        return { appliedMode: 'new_task', task }
      }

      // direction === 'agent_output'
      // Match mcp-server-box behavior: advance active `doing` task to `review` (never prematurely mark `done` on intermediate replies).
      const target = findSessionTask() ?? findRecentActiveTask(24, true)
      if (!target || target.status === 'done') {
        return { appliedMode: 'log_only', task: target ? this.getTask(target.id) : null }
      }

      const summary = cleanContent.length > 600 ? `${cleanContent.slice(0, 597).trimEnd()}...` : cleanContent
      if (target.result_summary && target.result_summary.trim() === summary.trim() && target.status === 'review') {
        return { appliedMode: 'auto_complete', task: this.getTask(target.id) }
      }

      const ts = nowIso()
      const actor = target.assignee_label || 'agent'
      this.db
        .prepare(
          `UPDATE tasks SET
            status = 'review',
            review_status = 'pending',
            result_summary = ?,
            updated_at = ?
          WHERE id = ?`,
        )
        .run(summary, ts, target.id)
      this.insertComment(target.id, 'agent', actor, summary)
      this.writeAudit(target.id, actor, 'auto_review', target.status as TaskStatus, 'review')
      return { appliedMode: 'auto_complete', task: this.getTask(target.id) }
    })
  }

  // ── Action Cards (《待你处理》 Human Decision Inbox with Atomic First-Win) ──

  private allocateActionCardId(): string {
    const rows = castRows<{ id: string }>(this.db.prepare('SELECT id FROM action_cards').all())
    let maxNum = 0
    for (const r of rows) {
      const m = /^A-(\d+)$/i.exec(r.id)
      if (m && m[1]) {
        const n = Number.parseInt(m[1], 10)
        if (n > maxNum) maxNum = n
      }
    }
    return `A-${String(maxNum + 1).padStart(3, '0')}`
  }

  private mapActionCard(row: ActionCardRow, projectMap?: Map<string, ProjectRecord>): ActionCardRecord {
    const pMap = projectMap ?? new Map(this.listProjects().map(p => [p.id, p]))
    const safeJson = <T>(raw: string, fallback: T): T => {
      try {
        return JSON.parse(raw) as T
      }
      catch (_err) {
        return fallback
      }
    }
    return {
      id: row.id,
      taskId: row.task_id || '',
      projectId: row.project_id || GLOBAL_PROJECT_ID,
      projectName: pMap.get(row.project_id)?.name ?? '全局',
      sessionId: row.session_id || '',
      kind: row.kind as ActionCardKind,
      title: row.title,
      prompt: row.prompt || '',
      urgency: (row.urgency || 'normal') as ActionCardUrgency,
      options: safeJson<ActionCardOption[]>(row.options_json, []),
      allowCustomInput: row.allow_custom_input === 1,
      minSelect: row.min_select,
      maxSelect: row.max_select,
      status: row.status as ActionCardStatus,
      selectedOptions: safeJson<string[]>(row.selected_options_json, []),
      customNote: row.custom_note || '',
      answeredBy: row.answered_by || '',
      answeredAt: row.answered_at || '',
      expiresAt: row.expires_at || '',
      imDeliveries: safeJson<ImDeliveryRecord[]>(row.im_deliveries_json, []),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  createActionCard(input: CreateActionCardInput): ActionCardRecord {
    return this.withTransaction(() => {
      const title = String(input.title ?? '').trim()
      if (!title) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', 'Action card title is required')
      }
      const kind: ActionCardKind = input.kind ?? 'approval'
      let projectId = input.projectId?.trim() || ''
      let sessionId = input.sessionId?.trim() || ''
      const taskId = input.taskId?.trim() ? normalizeTaskId(input.taskId) : ''
      if (taskId) {
        const t = this.getTaskRowOrThrow(taskId)
        if (!projectId) projectId = t.project_id
        if (!sessionId) sessionId = t.session_id
      }
      if (!projectId) {
        projectId = this.ensureGlobalProject().id
      }

      const defaultOptions: ActionCardOption[] = kind === 'approval'
        ? [
          { id: 'approve', label: '同意继续', style: 'primary', recommended: true },
          { id: 'reject', label: '驳回修改', style: 'danger' },
        ]
        : []
      const options = (input.options && input.options.length > 0) ? input.options : defaultOptions
      const minSelect = input.minSelect !== undefined
        ? Math.max(0, Math.floor(input.minSelect))
        : (kind === 'confirm_input' ? 0 : 1)
      const maxSelect = input.maxSelect !== undefined
        ? Math.max(1, Math.floor(input.maxSelect))
        : (kind === 'multi_select' ? Math.max(1, options.length) : 1)

      const id = this.allocateActionCardId()
      const ts = nowIso()
      let expiresAt = String(input.expiresAt ?? '').trim()
      if (!expiresAt) {
        const ttlMin = this.getSettings().defaultActionTtlMinutes
        if (ttlMin > 0) {
          expiresAt = new Date(Date.now() + ttlMin * 60_000).toISOString()
        }
      }

      this.db
        .prepare(
          `INSERT INTO action_cards (
            id, task_id, project_id, session_id, kind, title, prompt, urgency,
            options_json, allow_custom_input, min_select, max_select,
            status, selected_options_json, custom_note, answered_by, answered_at,
            expires_at, im_deliveries_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '[]', '', '', '', ?, '[]', ?, ?)`,
        )
        .run(
          id,
          taskId,
          projectId,
          sessionId,
          kind,
          title,
          String(input.prompt ?? ''),
          input.urgency ?? 'normal',
          JSON.stringify(options),
          input.allowCustomInput === false ? 0 : 1,
          minSelect,
          maxSelect,
          expiresAt,
          ts,
          ts,
        )

      if (taskId) {
        this.writeAudit(taskId, input.actor ?? 'system', 'action_card_created', null, null, { actionId: id, kind })
      }
      return this.getActionCard(id)
    })
  }

  getActionCard(actionId: string): ActionCardRecord {
    const clean = String(actionId ?? '').trim().toUpperCase()
    const row = this.db.prepare('SELECT * FROM action_cards WHERE id = ?').get(clean) as ActionCardRow | undefined
    if (!row) {
      throw new TaskBoardError('ACTION_NOT_FOUND', `Action card "${clean}" not found`)
    }
    return this.mapActionCard(row)
  }

  listActionCards(filters?: { status?: ActionCardStatus | 'all' | undefined; taskId?: string | undefined; projectId?: string | undefined }): ActionCardRecord[] {
    const clauses: string[] = []
    const params: string[] = []
    if (filters?.status && filters.status !== 'all') {
      clauses.push('status = ?')
      params.push(filters.status)
    }
    if (filters?.taskId) {
      clauses.push('task_id = ?')
      params.push(normalizeTaskId(filters.taskId))
    }
    if (filters?.projectId && filters.projectId !== 'all') {
      clauses.push('project_id = ?')
      params.push(filters.projectId)
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = castRows<ActionCardRow>(this.db
      .prepare(`SELECT * FROM action_cards ${where} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, updated_at DESC`)
      .all(...params))
    const pMap = new Map(this.listProjects().map(p => [p.id, p]))
    return rows.map(r => this.mapActionCard(r, pMap))
  }

  recordActionImDeliveries(actionId: string, deliveries: readonly ImDeliveryRecord[]): ActionCardRecord {
    const card = this.getActionCard(actionId)
    this.db
      .prepare('UPDATE action_cards SET im_deliveries_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(deliveries), nowIso(), card.id)
    return this.getActionCard(card.id)
  }

  expireOverdueActionCards(referenceIso?: string): ActionCardRecord[] {
    return this.withTransaction(() => {
      const now = referenceIso?.trim() || nowIso()
      const overdueRows = castRows<ActionCardRow>(this.db
        .prepare(
          `SELECT * FROM action_cards
           WHERE status = 'pending' AND expires_at != '' AND expires_at <= ?`,
        )
        .all(now))
      if (overdueRows.length === 0) return []

      const expiredCards: ActionCardRecord[] = []
      const pMap = new Map(this.listProjects().map(p => [p.id, p]))
      for (const row of overdueRows) {
        const info = this.db
          .prepare(
            `UPDATE action_cards
             SET status = 'expired', updated_at = ?
             WHERE id = ? AND status = 'pending'`,
          )
          .run(now, row.id)
        if (Number(info.changes) > 0) {
          if (row.task_id) {
            this.insertComment(row.task_id, 'system', 'action-expiry', `[${row.id}] 决策卡已超时过期 (${row.expires_at})。`)
            this.writeAudit(row.task_id, 'system', 'action_card_expired', null, null, { actionId: row.id, expiresAt: row.expires_at })
          }
          const updatedRow = castRow<ActionCardRow>(this.db.prepare('SELECT * FROM action_cards WHERE id = ?').get(row.id))
          expiredCards.push(this.mapActionCard(updatedRow, pMap))
        }
      }
      return expiredCards
    })
  }

  respondActionCard(
    actionId: string,
    input: RespondActionCardInput,
  ): { card: ActionCardRecord; task: TaskView | null; chainedTask: TaskView | null } {
    // Check and persist overdue expiration outside the throwing transaction so the status update commits cleanly
    const preCheck = this.getActionCard(actionId)
    const tsCheck = nowIso()
    if (preCheck.status === 'pending' && preCheck.expiresAt && preCheck.expiresAt <= tsCheck) {
      this.withTransaction(() => {
        const info = this.db
          .prepare('UPDATE action_cards SET status = \'expired\', updated_at = ? WHERE id = ? AND status = \'pending\'')
          .run(tsCheck, preCheck.id)
        if (Number(info.changes) > 0 && preCheck.taskId) {
          this.insertComment(preCheck.taskId, 'system', 'action-expiry', `[${preCheck.id}] 决策卡已超时过期 (${preCheck.expiresAt})。`)
          this.writeAudit(preCheck.taskId, 'system', 'action_card_expired', null, null, { actionId: preCheck.id, expiresAt: preCheck.expiresAt })
        }
      })
      throw new TaskBoardError(
        'ACTION_ALREADY_RESOLVED',
        `Action card ${preCheck.id} has already expired at ${preCheck.expiresAt}`,
        {
          alreadyResolved: true,
          status: 'expired',
          resolvedBy: 'expired',
          selectedOptions: [],
          answeredAt: '',
        },
      )
    }

    return this.withTransaction(() => {
      const existing = this.getActionCard(actionId)
      const selected = [...new Set((input.selectedOptions ?? []).map(s => String(s).trim()).filter(Boolean))]
      const note = String(input.customNote ?? '').trim()
      const answeredBy = String(input.answeredBy ?? 'web_ui').trim() || 'web_ui'

      if (existing.status !== 'pending') {
        throw new TaskBoardError(
          'ACTION_ALREADY_RESOLVED',
          `Action card ${existing.id} was already resolved by ${existing.answeredBy || 'another channel'}`,
          {
            alreadyResolved: true,
            status: existing.status,
            resolvedBy: existing.answeredBy,
            selectedOptions: existing.selectedOptions,
            answeredAt: existing.answeredAt,
          },
        )
      }

      // Validate selections against option definitions & bounds
      if (existing.options.length > 0 && selected.length > 0) {
        const validIds = new Set(existing.options.map(o => o.id))
        for (const s of selected) {
          if (!validIds.has(s)) {
            throw new TaskBoardError('ACTION_INVALID_SELECTION', `Unknown option "${s}" for action card ${existing.id}`)
          }
        }
      }
      if (existing.kind === 'confirm_input') {
        if (selected.length === 0 && !note) {
          throw new TaskBoardError('ACTION_INVALID_SELECTION', 'Please select an option or provide custom input')
        }
      }
      else {
        if (selected.length < existing.minSelect) {
          throw new TaskBoardError('ACTION_INVALID_SELECTION', `Select at least ${existing.minSelect} option(s)`)
        }
        if (selected.length > existing.maxSelect) {
          throw new TaskBoardError('ACTION_INVALID_SELECTION', `Select at most ${existing.maxSelect} option(s)`)
        }
      }

      // Atomic First-Win UPDATE guarded by `WHERE id = ? AND status = 'pending'`
      const ts = nowIso()
      const info = this.db
        .prepare(
          `UPDATE action_cards
           SET status = 'answered',
               selected_options_json = ?,
               custom_note = ?,
               answered_by = ?,
               answered_at = ?,
               updated_at = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(JSON.stringify(selected), note, answeredBy, ts, ts, existing.id)

      if (Number(info.changes) === 0) {
        const latest = this.getActionCard(existing.id)
        throw new TaskBoardError(
          'ACTION_ALREADY_RESOLVED',
          `Action card ${latest.id} was already resolved by ${latest.answeredBy || 'another channel'}`,
          {
            alreadyResolved: true,
            status: latest.status,
            resolvedBy: latest.answeredBy,
            selectedOptions: latest.selectedOptions,
            answeredAt: latest.answeredAt,
          },
        )
      }

      const updatedCard = this.getActionCard(existing.id)
      let updatedTask: TaskView | null = null
      let chainedTask: TaskView | null = null

      if (updatedCard.taskId) {
        const selectedLabels = selected.map(id => updatedCard.options.find(o => o.id === id)?.label ?? id)
        const commentLine = [
          `[${updatedCard.id} via ${answeredBy}]`,
          selectedLabels.length > 0 ? `选择: ${selectedLabels.join(', ')}` : '',
          note ? `备注: ${note}` : '',
        ].filter(Boolean).join(' ')
        this.insertComment(updatedCard.taskId, 'human', answeredBy, commentLine)

        const taskRow = this.getTaskRowOrThrow(updatedCard.taskId)
        if (taskRow.status === 'review' && selected.includes('approve')) {
          const res = this.approveTask(taskRow.id, { note, actor: answeredBy })
          updatedTask = res.task
          chainedTask = res.chainedTask ?? null
        }
        else if (taskRow.status === 'review' && selected.includes('reject')) {
          updatedTask = this.rejectTask(taskRow.id, { note: note || `Rejected via ${updatedCard.id}`, actor: answeredBy })
        }
        else if (taskRow.status === 'failed' && selected.includes('retry')) {
          updatedTask = this.resetFailedTask(taskRow.id, answeredBy)
        }
        else {
          updatedTask = this.getTask(taskRow.id)
        }
      }

      return { card: updatedCard, task: updatedTask, chainedTask }
    })
  }

  // ── Snapshot ───────────────────────────────────────────────────────────────

  getSnapshot(cwdOrProjectId?: string): BoardSnapshot {
    this.ensureGlobalProject()
    const projects = this.listProjects()
    const rawFilter = (cwdOrProjectId ?? '').trim()

    let project: ProjectRecord | null = null
    let tasks: TaskView[]

    if (!rawFilter || rawFilter === 'all') {
      tasks = this.buildAllTaskViews()
    }
    else {
      const byId = projects.find(p => p.id === rawFilter || p.workspaceId === rawFilter)
      project = byId ?? this.ensureProject(rawFilter)
      tasks = this.buildProjectTaskViews(project.id)
    }

    const allProjects = this.listProjects()
    const counts = {
      total: tasks.length,
      ready: tasks.filter(t => t.isReady).length,
      todo: tasks.filter(t => t.status === 'todo').length,
      doing: tasks.filter(t => t.status === 'doing').length,
      review: tasks.filter(t => t.status === 'review').length,
      failed: tasks.filter(t => t.status === 'failed').length,
      done: tasks.filter(t => t.status === 'done').length,
    }
    return { project, projects: allProjects, tasks, counts }
  }

  // ── Conversation Archive (replaces task-ledger conversations.jsonl) ────────

  appendConversationArchive(entry: {
    sessionId: string
    workspace: string
    direction: ArchiveDirection
    content: string
  }): ConversationArchiveRecord {
    const ts = nowIso()
    const info = this.db
      .prepare(
        'INSERT INTO conversation_archives (session_id, workspace, direction, content, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(
        String(entry.sessionId ?? ''),
        String(entry.workspace ?? ''),
        entry.direction,
        String(entry.content ?? ''),
        ts,
      )
    return {
      id: Number(info.lastInsertRowid),
      sessionId: String(entry.sessionId ?? ''),
      workspace: String(entry.workspace ?? ''),
      direction: entry.direction,
      content: String(entry.content ?? ''),
      createdAt: ts,
    }
  }

  searchConversationArchives(opts: {
    query?: string | undefined
    workspace?: string | undefined
    direction?: ArchiveDirection | undefined
    limit?: number | undefined
  }): ConversationArchiveRecord[] {
    const limit = Math.max(1, Math.min(200, Math.floor(opts.limit ?? 30)))
    const ftsQuery = opts.query ? sanitizeFtsQuery(opts.query) : ''

    if (ftsQuery) {
      const clauses = ['conversation_archives_fts MATCH ?']
      const params: Array<string | number> = [ftsQuery]
      if (opts.workspace) {
        clauses.push('a.workspace = ?')
        params.push(opts.workspace)
      }
      if (opts.direction) {
        clauses.push('a.direction = ?')
        params.push(opts.direction)
      }
      params.push(limit)
      const rows = castRows<ArchiveRow>(this.db
        .prepare(
          `SELECT a.id, a.session_id, a.workspace, a.direction, a.content, a.created_at
           FROM conversation_archives a
           JOIN conversation_archives_fts f ON f.rowid = a.id
           WHERE ${clauses.join(' AND ')}
           ORDER BY a.id DESC
           LIMIT ?`,
        )
        .all(...params))
      return rows.map(r => ({
        id: r.id,
        sessionId: r.session_id,
        workspace: r.workspace,
        direction: r.direction as ArchiveDirection,
        content: r.content,
        createdAt: r.created_at,
      }))
    }

    const clauses: string[] = []
    const params: Array<string | number> = []
    if (opts.workspace) {
      clauses.push('workspace = ?')
      params.push(opts.workspace)
    }
    if (opts.direction) {
      clauses.push('direction = ?')
      params.push(opts.direction)
    }
    params.push(limit)
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = castRows<ArchiveRow>(this.db
      .prepare(
        `SELECT id, session_id, workspace, direction, content, created_at
         FROM conversation_archives ${where}
         ORDER BY id DESC LIMIT ?`,
      )
      .all(...params))
    return rows.map(r => ({
      id: r.id,
      sessionId: r.session_id,
      workspace: r.workspace,
      direction: r.direction as ArchiveDirection,
      content: r.content,
      createdAt: r.created_at,
    }))
  }
}
