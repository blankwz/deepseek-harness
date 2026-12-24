/**
 * Host Loader entry for @deepseek-ai/dsh-client-ui-task-board.
 *
 * Capabilities:
 *  1. Backed by native node:sqlite (`TaskBoardStore`) with DAG dependencies, Review Gate,
 *     Auto-Retry, Task Chaining, audit logging, and FTS5 conversation archiving.
 *  2. Mounts REST API under `/api/task-board/*` on `@deepseek-ai/dsh-host-webserver`.
 *  3. Registers model-facing task orchestration tools (`task_board_*` + legacy `task_*` aliases).
 *  4. Observes DSH `session/event` to archive user requirements and assistant deliveries into FTS5.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { buildImCallbackSuccessBody, verifyAndParseImCallback } from './im-callbacks.ts'
import { dispatchActionCardToIm, notifyChannelsExpired, notifyOtherChannelsResolved } from './im-outbound.ts'
import {
  checkGhCliStatus,
  detectProjectGitInfo,
  normalizeWebhookPayload,
  syncGitHubIssuesForProject,
  writeBackGitHubIssue,
} from './integrations.ts'
import { handleTaskBoardMcpRequest } from './mcp-server.ts'
import { importLegacyMarkdownTasks } from './migrator.ts'
import { DEFAULT_TASK_BOARD_DB, GLOBAL_PROJECT_ID, TaskBoardStore } from './store.ts'
import {
  TaskBoardError,
  type ActionCardKind,
  type ActionCardOption,
  type ActionCardRecord,
  type ActionCardStatus,
  type ActionCardUrgency,
  type ArchiveDirection,
  type AssigneeCatalog,
  type AssigneeOption,
  type AssigneeType,
  type ImOutboundTarget,
  type NextTaskTemplate,
  type TaskPriority,
  type TaskSource,
  type TaskStatus,
  type TaskType,
  type VerificationStatus,
} from './types.ts'

export * from './auto-intake.ts'
export * from './im-callbacks.ts'
export * from './im-outbound.ts'
export * from './integrations.ts'
export { handleTaskBoardMcpRequest } from './mcp-server.ts'
export { importLegacyMarkdownTasks } from './migrator.ts'
export { DEFAULT_TASK_BOARD_DB, TaskBoardStore } from './store.ts'
export * from './types.ts'

export const name = 'ui-task-board'
export const inject = {
  webServer: { required: false },
  tools: { required: false },
  llm: { required: false },
  agentPresets: { required: false },
  workspaceRegistry: { required: false },
}

export interface TaskBoardPluginConfig {
  dbPath?: string
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded || res.destroyed) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

async function readRawAndJsonBody(req: IncomingMessage): Promise<{ raw: string; body: Record<string, unknown> }> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer)
    total += buf.length
    if (total > 1024 * 1024) {
      throw new TaskBoardError('TASK_INVALID_ARGUMENT', 'Request payload exceeds 1MB limit')
    }
    chunks.push(buf)
  }
  if (chunks.length === 0) return { raw: '', body: {} }
  const raw = Buffer.concat(chunks).toString('utf8')
  const trimmed = raw.trim()
  if (!trimmed) return { raw, body: {} }
  try {
    const parsed = JSON.parse(trimmed)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { raw, body: parsed as Record<string, unknown> }
    }
    throw new TaskBoardError('TASK_INVALID_ARGUMENT', 'JSON body must be an object')
  }
  catch (err) {
    if (err instanceof TaskBoardError) throw err
    throw new TaskBoardError('TASK_INVALID_ARGUMENT', 'Malformed JSON body')
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const { body } = await readRawAndJsonBody(req)
  return body
}

function httpStatusForError(err: unknown): { status: number; body: Record<string, unknown> } {
  if (err instanceof TaskBoardError) {
    const status = err.code === 'TASK_NOT_FOUND' || err.code === 'PROJECT_NOT_FOUND' || err.code === 'ACTION_NOT_FOUND'
      ? 404
      : err.code === 'TASK_DEPENDENCY_CYCLE'
        || err.code === 'TASK_BLOCKED_BY_DEPENDENCIES'
        || err.code === 'TASK_INVALID_TRANSITION'
        || err.code === 'ACTION_ALREADY_RESOLVED'
        ? 409
        : 400
    return {
      status,
      body: { error: err.message, code: err.code, details: err.details },
    }
  }
  const message = err instanceof Error ? err.message : String(err)
  return { status: 500, body: { error: message } }
}

function textResult(data: unknown): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

function extractContentParts(content: unknown): string {
  if (typeof content === 'string') return content.trim()
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
      .trim()
  }
  return ''
}

function extractMessageText(event: Record<string, unknown>): string {
  const data = event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : null
  const nestedMsg = data?.message && typeof data.message === 'object'
    ? (data.message as Record<string, unknown>)
    : event.message && typeof event.message === 'object'
      ? (event.message as Record<string, unknown>)
      : null

  for (const candidate of [nestedMsg, data, event]) {
    if (!candidate) continue
    const fromContent = extractContentParts(candidate.content)
    if (fromContent) return fromContent
    if (typeof candidate.text === 'string' && candidate.text.trim()) return candidate.text.trim()
  }
  return ''
}

function extractSourceKind(event: Record<string, unknown>): string {
  const data = event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : null
  const dataMsg = data?.message && typeof data.message === 'object' ? (data.message as Record<string, unknown>) : null
  const evMsg = event.message && typeof event.message === 'object' ? (event.message as Record<string, unknown>) : null
  const src = (data?.source ?? dataMsg?.source ?? evMsg?.source ?? event.source) as { kind?: unknown } | undefined
  return typeof src?.kind === 'string' ? src.kind : ''
}

function readRuntimeService<T>(ctx: Context | undefined, key: string): T | undefined {
  if (!ctx) return undefined
  const getter = (ctx as { get?: (k: string) => unknown }).get
  return typeof getter === 'function' ? (getter.call(ctx, key) as T | undefined) : undefined
}

export async function collectAssigneeCatalog(ctx?: Context): Promise<AssigneeCatalog> {
  const models: AssigneeOption[] = []
  const bots: AssigneeOption[] = []
  const seenModels = new Set<string>()
  const seenBots = new Set<string>()

  // 1. Live DSH LLM providers & models
  const llm = readRuntimeService<{
    listProviders?: () => Array<{ id: string; name?: string }>
    listModels?: (provider: string) => Promise<Array<{ id: string; name?: string; description?: string }>>
  }>(ctx, 'llm')

  if (llm && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function') {
    let providers: Array<{ id: string; name?: string }> = []
    try {
      providers = llm.listProviders() ?? []
    }
    catch (_llmErr) {
      // Ignore LLM runtime probe failure.
    }
    for (const provider of providers) {
      let list: Array<{ id: string; name?: string; description?: string }> = []
      try {
        list = (await llm.listModels(provider.id)) ?? []
      }
      catch (_providerErr) {
        // Skip unavailable provider catalog cleanly.
        continue
      }
      for (const m of list) {
        const fullId = `${provider.id}/${m.id}`
        if (seenModels.has(fullId)) continue
        seenModels.add(fullId)
        models.push({
          type: 'model',
          id: fullId,
          label: m.name || m.id,
          provider: provider.name || provider.id,
          description: m.description,
        })
      }
    }
  }

  // 2. Live DSH Agent Presets / Bots
  const presets = readRuntimeService<{
    list?: () => Promise<Array<{ id: string; name?: string; description?: string; broken?: string }>>
  }>(ctx, 'agentPresets')

  if (presets && typeof presets.list === 'function') {
    let list: Array<{ id: string; name?: string; description?: string; broken?: string }> = []
    try {
      list = (await presets.list()) ?? []
    }
    catch (_presetErr) {
      // Ignore preset probe failure.
    }
    for (const p of list) {
      if (p.broken) continue
      const botId = `preset:${p.id}`
      if (seenBots.has(botId)) continue
      seenBots.add(botId)
      bots.push({
        type: 'bot',
        id: botId,
        label: p.name || p.id,
        description: p.description,
        badge: 'Preset',
      })
    }
  }

  return { models, bots }
}

function syncDshWorkspaces(store: TaskBoardStore, ctx?: Context): void {
  const reg = readRuntimeService<{
    list?: () => Array<{ id: string; path: string; title: string }>
  }>(ctx, 'workspaceRegistry')
  if (!reg || typeof reg.list !== 'function') return
  let list: Array<{ id: string; path: string; title: string }> = []
  try {
    list = reg.list() ?? []
  }
  catch (_regErr) {
    // Ignore workspace registry sync error cleanly.
    return
  }
  if (!Array.isArray(list) || list.length === 0) return
  let synced: ReturnType<TaskBoardStore['syncWorkspaces']> = []
  try {
    synced = store.syncWorkspaces(list)
  }
  catch (_syncErr) {
    // Ignore workspace sync DB error cleanly.
    return
  }
  for (const proj of synced) {
    if (!proj.gitRemote && proj.cwd && proj.cwd !== '__global__') {
      const gitInfo = detectProjectGitInfo(proj.cwd)
      if (gitInfo.gitRemote) {
        store.updateProjectGitInfo(proj.id, gitInfo.gitRemote, gitInfo.githubRepo)
      }
    }
  }
}

function maybeAutoWriteBackGitHub(
  store: TaskBoardStore,
  task: { id: string; projectId: string; status: string; source: string; sourceRef: string; resultSummary: string },
): void {
  if (task.status !== 'done' || task.source !== 'github_issue' || !task.sourceRef) return
  const settings = store.getSettings()
  if (!settings.githubAutoWriteback) return
  try {
    const proj = store.getProject(task.projectId)
    const fullTask = store.getTask(task.id)
    const wb = writeBackGitHubIssue(proj, fullTask, { close: true })
    store.addComment(
      task.id,
      'system',
      'github-sync',
      `Auto-synced completion back to GitHub ${wb.repo}#${wb.issueNumber} (commented=${wb.commented}, closed=${wb.closed}).`,
    )
  }
  catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    try {
      store.addComment(task.id, 'system', 'github-sync', `Auto GitHub writeback failed: ${msg}`)
    }
    catch (_ignore) {
      // Never break task completion on writeback comment failure.
    }
  }
}

async function createAndDispatchActionCard(
  store: TaskBoardStore,
  input: Parameters<TaskBoardStore['createActionCard']>[0],
): Promise<ActionCardRecord> {
  let card = store.createActionCard(input)
  const deliveries = await dispatchActionCardToIm(store.getSettings(), card)
  if (deliveries.length > 0) {
    card = store.recordActionImDeliveries(card.id, deliveries)
  }
  return card
}

async function resolveActionCardAndFanOut(
  store: TaskBoardStore,
  actionId: string,
  input: Parameters<TaskBoardStore['respondActionCard']>[1],
): Promise<ReturnType<TaskBoardStore['respondActionCard']>> {
  const result = store.respondActionCard(actionId, input)
  if (result.task) {
    maybeAutoWriteBackGitHub(store, result.task)
  }
  const updatedDeliveries = await notifyOtherChannelsResolved(
    store.getSettings(),
    result.card,
    result.card.answeredBy || input.answeredBy || 'kanban_ui',
  )
  if (updatedDeliveries.length > 0) {
    result.card = store.recordActionImDeliveries(result.card.id, updatedDeliveries)
  }
  return result
}

export async function sweepExpiredActionCards(
  store: TaskBoardStore,
  referenceIso?: string,
): Promise<ActionCardRecord[]> {
  const expired = store.expireOverdueActionCards(referenceIso)
  if (expired.length === 0) return []
  const settings = store.getSettings()
  const updated: ActionCardRecord[] = []
  for (const card of expired) {
    const deliveries = await notifyChannelsExpired(settings, card)
    if (deliveries.length > 0) {
      updated.push(store.recordActionImDeliveries(card.id, deliveries))
    }
    else {
      updated.push(card)
    }
  }
  return updated
}

async function maybeSpawnAutoActionForTask(
  store: TaskBoardStore,
  task: { id: string; projectId: string; title: string; status: string; resultSummary: string; lastError: string },
): Promise<ActionCardRecord | null> {
  const existingPending = store.listActionCards({ taskId: task.id, status: 'pending' })
  if (existingPending.length > 0) return existingPending[0] ?? null

  if (task.status === 'review') {
    return createAndDispatchActionCard(store, {
      projectId: task.projectId,
      taskId: task.id,
      kind: 'approval',
      title: `审核交付: ${task.id} ${task.title}`,
      prompt: task.resultSummary || '任务已提交交付，请确认是否通过验收或退回修改。',
      allowCustomInput: true,
      urgency: 'normal',
      actor: 'task-board',
    })
  }

  if (task.status === 'failed') {
    return createAndDispatchActionCard(store, {
      projectId: task.projectId,
      taskId: task.id,
      kind: 'single_select',
      title: `失败任务处理: ${task.id} ${task.title}`,
      prompt: task.lastError ? `最近错误: ${task.lastError}` : '任务已耗尽自动重试次数，请选择后续处理方式。',
      options: [
        { id: 'retry', label: '重置并重新尝试', description: '清空重试计数并将任务退回待办队列', style: 'primary', recommended: true },
        { id: 'keep_failed', label: '暂不处理（保持失败）', description: '仅记录人工确认，保持当前失败状态', style: 'default' },
      ],
      allowCustomInput: true,
      urgency: 'high',
      actor: 'task-board',
    })
  }

  return null
}

export async function handleTaskBoardHttpRequest(
  store: TaskBoardStore,
  req: IncomingMessage,
  res: ServerResponse,
  ctx?: Context,
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase()
  const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1')
  const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/'
  const rel = pathname.startsWith('/api/task-board')
    ? pathname.slice('/api/task-board'.length) || '/'
    : pathname

  try {
    // External Streamable HTTP JSON-RPC 2.0 MCP Server endpoint
    if (rel === '/mcp') {
      await handleTaskBoardMcpRequest(store, req, res)
      return
    }

    if (method === 'GET' && rel === '/settings') {
      syncDshWorkspaces(store, ctx)
      sendJson(res, 200, { settings: store.getSettings(), projects: store.listProjects() })
      return
    }

    if (method === 'PATCH' && rel === '/settings') {
      const body = await readJsonBody(req)
      const settings = store.updateSettings({
        mcpEnabled: typeof body.mcpEnabled === 'boolean' ? body.mcpEnabled : undefined,
        githubAutoWriteback: typeof body.githubAutoWriteback === 'boolean' ? body.githubAutoWriteback : undefined,
        defaultIngestProjectId: typeof body.defaultIngestProjectId === 'string' ? body.defaultIngestProjectId : undefined,
        notifyOtherChannelsOnResolve: typeof body.notifyOtherChannelsOnResolve === 'boolean' ? body.notifyOtherChannelsOnResolve : undefined,
        defaultActionTtlMinutes: typeof body.defaultActionTtlMinutes === 'number' ? body.defaultActionTtlMinutes : undefined,
        imOutboundTargets: Array.isArray(body.imOutboundTargets) ? (body.imOutboundTargets as ImOutboundTarget[]) : undefined,
      })
      sendJson(res, 200, { settings })
      return
    }

    // ── Action Required / Decision Inbox REST & IM Callback API ──────────────
    if (method === 'POST' && rel === '/actions/sweep-expired') {
      const body = await readJsonBody(req)
      const nowIsoArg = typeof body.nowIso === 'string' && body.nowIso.trim() ? body.nowIso.trim() : undefined
      const expired = await sweepExpiredActionCards(store, nowIsoArg)
      sendJson(res, 200, { expiredCount: expired.length, expired })
      return
    }

    if (method === 'GET' && rel === '/actions') {
      const status = (parsedUrl.searchParams.get('status') || undefined) as ActionCardStatus | undefined
      const projectId = parsedUrl.searchParams.get('projectId') || undefined
      const taskId = parsedUrl.searchParams.get('taskId') || undefined
      const items = store.listActionCards({ status, projectId, taskId })
      const pendingCount = store.listActionCards({ status: 'pending', projectId }).length
      sendJson(res, 200, { items, pendingCount })
      return
    }

    if (method === 'POST' && rel === '/actions') {
      const body = await readJsonBody(req)
      const explicitProjectId = typeof body.projectId === 'string' ? body.projectId.trim() : ''
      const projectId = explicitProjectId && explicitProjectId !== 'all'
        ? (explicitProjectId === GLOBAL_PROJECT_ID ? store.ensureGlobalProject().id : explicitProjectId)
        : store.ensureGlobalProject().id
      const expiresAt = typeof body.expiresAt === 'string' && body.expiresAt.trim()
        ? body.expiresAt.trim()
        : typeof body.ttlMinutes === 'number' && Number.isFinite(body.ttlMinutes) && body.ttlMinutes > 0
          ? new Date(Date.now() + body.ttlMinutes * 60_000).toISOString()
          : undefined
      const card = await createAndDispatchActionCard(store, {
        projectId,
        taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        kind: (body.kind as ActionCardKind | undefined) ?? 'approval',
        title: String(body.title ?? ''),
        prompt: typeof body.prompt === 'string' ? body.prompt : '',
        options: Array.isArray(body.options) ? (body.options as ActionCardOption[]) : undefined,
        allowCustomInput: body.allowCustomInput === undefined ? true : Boolean(body.allowCustomInput),
        minSelect: typeof body.minSelect === 'number' ? body.minSelect : undefined,
        maxSelect: typeof body.maxSelect === 'number' ? body.maxSelect : undefined,
        expiresAt,
        urgency: (body.urgency as ActionCardUrgency | undefined) ?? 'normal',
        actor: typeof body.actor === 'string' ? body.actor : (typeof body.requestedBy === 'string' ? body.requestedBy : 'human'),
      })
      sendJson(res, 201, { card })
      return
    }

    const actionRespondMatch = /^\/actions\/([^/]+)\/respond$/.exec(rel)
    if (method === 'POST' && actionRespondMatch && actionRespondMatch[1]) {
      const actionId = decodeURIComponent(actionRespondMatch[1])
      const body = await readJsonBody(req)
      const selectedOptions = Array.isArray(body.selectedOptions)
        ? body.selectedOptions.map(String)
        : typeof body.optionId === 'string' && body.optionId.trim()
          ? [body.optionId.trim()]
          : []
      const outcome = await resolveActionCardAndFanOut(store, actionId, {
        selectedOptions,
        customNote: typeof body.customNote === 'string' ? body.customNote : undefined,
        answeredBy: typeof body.answeredBy === 'string' ? body.answeredBy : 'kanban_ui',
      })
      sendJson(res, 200, outcome)
      return
    }

    const imCallbackMatch = /^\/im-callback\/([^/]+)$/.exec(rel)
    if (method === 'POST' && imCallbackMatch && imCallbackMatch[1]) {
      const channel = decodeURIComponent(imCallbackMatch[1])
      const settings = store.getSettings()
      const { raw, body } = await readRawAndJsonBody(req)
      const querySecret = parsedUrl.searchParams.get('secret') ?? ''
      const parsed = verifyAndParseImCallback(channel, req.headers, querySecret, raw, body, settings)
      if (parsed.kind === 'unauthorized') {
        sendJson(res, 401, { error: parsed.reason })
        return
      }
      if (parsed.kind === 'challenge') {
        sendJson(res, 200, parsed.response)
        return
      }
      if (!parsed.actionId) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', 'actionId is required for IM callback')
      }
      const outcome = await resolveActionCardAndFanOut(store, parsed.actionId, {
        selectedOptions: parsed.selectedOptions,
        customNote: parsed.customNote,
        answeredBy: parsed.answeredBy,
      })
      sendJson(res, 200, buildImCallbackSuccessBody(channel, { ...outcome }))
      return
    }

    if (method === 'POST' && rel === '/settings/rotate-token') {
      const body = await readJsonBody(req)
      const kind = body.kind === 'webhook' ? 'webhook' : 'mcp'
      const settings = store.rotateToken(kind)
      sendJson(res, 200, { settings })
      return
    }

    if (method === 'GET' && rel === '/github/status') {
      syncDshWorkspaces(store, ctx)
      const projects = store.listProjects().map((p) => {
        if (!p.gitRemote && p.cwd && p.cwd !== '__global__') {
          const info = detectProjectGitInfo(p.cwd)
          if (info.gitRemote) {
            return store.updateProjectGitInfo(p.id, info.gitRemote, info.githubRepo)
          }
        }
        return p
      })
      sendJson(res, 200, {
        gh: checkGhCliStatus(),
        projects: projects.filter(p => p.id !== GLOBAL_PROJECT_ID),
      })
      return
    }

    const ghSyncMatch = /^\/projects\/([^/]+)\/sync-github$/.exec(rel)
    if (method === 'POST' && ghSyncMatch && ghSyncMatch[1]) {
      const proj = store.getProject(decodeURIComponent(ghSyncMatch[1]))
      const result = syncGitHubIssuesForProject(store, proj)
      sendJson(res, 200, result)
      return
    }

    const ghWritebackMatch = /^\/tasks\/([^/]+)\/sync-github-close$/.exec(rel)
    if (method === 'POST' && ghWritebackMatch && ghWritebackMatch[1]) {
      const task = store.getTask(decodeURIComponent(ghWritebackMatch[1]))
      const proj = store.getProject(task.projectId)
      const body = await readJsonBody(req)
      const result = writeBackGitHubIssue(proj, task, {
        comment: typeof body.comment === 'string' ? body.comment : undefined,
        close: body.close !== false,
      })
      sendJson(res, 200, result)
      return
    }

    const ingestMatch = /^\/ingest\/([^/]+)$/.exec(rel)
    if (method === 'POST' && ingestMatch && ingestMatch[1]) {
      const channel = decodeURIComponent(ingestMatch[1])
      const settings = store.getSettings()
      const providedSecret = String(
        req.headers['x-task-board-secret']
        ?? parsedUrl.searchParams.get('secret')
        ?? '',
      ).trim()
      if (!providedSecret || providedSecret !== settings.webhookSecret) {
        sendJson(res, 401, { error: 'Unauthorized: invalid or missing webhook secret' })
        return
      }
      const body = await readJsonBody(req)
      const normalized = normalizeWebhookPayload(channel, body)
      if (normalized.sourceRef) {
        const existing = store.findTaskBySourceRef(normalized.sourceRef)
        if (existing) {
          sendJson(res, 200, { deduplicated: true, task: existing })
          return
        }
      }
      const explicitProjectId = typeof body.projectId === 'string' && body.projectId.trim()
        ? body.projectId.trim()
        : (parsedUrl.searchParams.get('projectId') || settings.defaultIngestProjectId || GLOBAL_PROJECT_ID)
      const projectId = explicitProjectId === GLOBAL_PROJECT_ID
        ? store.ensureGlobalProject().id
        : explicitProjectId
      const created = store.createTask({
        projectId,
        title: normalized.title,
        description: normalized.description,
        priority: normalized.priority,
        source: normalized.source,
        sourceRef: normalized.sourceRef,
        sourceUrl: normalized.sourceUrl,
        actor: `ingest:${channel}`,
      })
      sendJson(res, 201, { deduplicated: false, task: created })
      return
    }

    if (method === 'GET' && (rel === '/snapshot' || rel === '/')) {
      syncDshWorkspaces(store, ctx)
      const target = parsedUrl.searchParams.get('projectId') || parsedUrl.searchParams.get('cwd') || 'all'
      sendJson(res, 200, store.getSnapshot(target))
      return
    }

    if (method === 'POST' && rel === '/projects') {
      const body = await readJsonBody(req)
      const rawPath = typeof body.path === 'string' ? body.path.trim() : (typeof body.cwd === 'string' ? body.cwd.trim() : '')
      if (!rawPath) {
        throw new TaskBoardError('TASK_INVALID_ARGUMENT', 'Project path is required')
      }
      const name = typeof body.name === 'string' ? body.name.trim() : undefined
      let project = store.ensureProject(rawPath, name)
      const gitInfo = detectProjectGitInfo(project.cwd)
      if (gitInfo.gitRemote) {
        project = store.updateProjectGitInfo(project.id, gitInfo.gitRemote, gitInfo.githubRepo)
      }
      sendJson(res, 201, { project })
      return
    }

    if (method === 'GET' && rel === '/assignees') {
      const catalog = await collectAssigneeCatalog(ctx)
      sendJson(res, 200, catalog)
      return
    }

    if (method === 'GET' && rel === '/archives') {
      const query = parsedUrl.searchParams.get('query') || undefined
      const workspace = parsedUrl.searchParams.get('workspace') || undefined
      const direction = (parsedUrl.searchParams.get('direction') || undefined) as ArchiveDirection | undefined
      const limit = Number(parsedUrl.searchParams.get('limit') || 30)
      sendJson(res, 200, { items: store.searchConversationArchives({ query, workspace, direction, limit }) })
      return
    }

    if (method === 'POST' && rel === '/migrate-legacy') {
      const body = await readJsonBody(req)
      const cwd = typeof body.cwd === 'string' && body.cwd.trim() ? body.cwd.trim() : process.cwd()
      const result = importLegacyMarkdownTasks(store, cwd)
      sendJson(res, 200, result)
      return
    }

    if (method === 'POST' && rel === '/tasks') {
      syncDshWorkspaces(store, ctx)
      const body = await readJsonBody(req)
      const explicitProjectId = typeof body.projectId === 'string' ? body.projectId.trim() : ''
      const explicitCwd = typeof body.cwd === 'string' ? body.cwd.trim() : ''
      const projectId = explicitProjectId && explicitProjectId !== 'all'
        ? (explicitProjectId === GLOBAL_PROJECT_ID ? store.ensureGlobalProject().id : explicitProjectId)
        : explicitCwd
          ? store.ensureProject(explicitCwd).id
          : store.ensureGlobalProject().id
      const task = store.createTask({
        projectId,
        title: String(body.title ?? ''),
        description: typeof body.description === 'string' ? body.description : '',
        acceptanceCriteria: typeof body.acceptanceCriteria === 'string' ? body.acceptanceCriteria : '',
        priority: body.priority as TaskPriority | undefined,
        taskType: body.taskType as TaskType | undefined,
        assignee: typeof body.assignee === 'string' ? body.assignee : '',
        assigneeType: (body.assigneeType === 'model' || body.assigneeType === 'bot' ? body.assigneeType : 'unassigned') as AssigneeType,
        assigneeId: typeof body.assigneeId === 'string' ? body.assigneeId : '',
        assigneeLabel: typeof body.assigneeLabel === 'string' ? body.assigneeLabel : (typeof body.assignee === 'string' ? body.assignee : ''),
        requiresReview: Boolean(body.requiresReview),
        maxRetries: typeof body.maxRetries === 'number' ? body.maxRetries : undefined,
        verificationCommand: typeof body.verificationCommand === 'string' ? body.verificationCommand : '',
        nextTaskTemplate: (body.nextTaskTemplate as NextTaskTemplate | null | undefined) ?? null,
        dependsOn: Array.isArray(body.dependsOn) ? body.dependsOn.map(String) : undefined,
        source: (typeof body.source === 'string' ? body.source : 'kanban_ui') as TaskSource,
        sourceRef: typeof body.sourceRef === 'string' ? body.sourceRef : '',
        sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : '',
        actor: typeof body.actor === 'string' ? body.actor : 'human',
      })
      sendJson(res, 201, { task })
      return
    }

    const detailMatch = /^\/tasks\/([^/]+)\/details$/.exec(rel)
    if (method === 'GET' && detailMatch && detailMatch[1]) {
      const id = decodeURIComponent(detailMatch[1])
      sendJson(res, 200, {
        task: store.getTask(id),
        comments: store.listComments(id),
        audit: store.listAuditLog(id),
      })
      return
    }

    const transitionMatch = /^\/tasks\/([^/]+)\/transition$/.exec(rel)
    if (method === 'POST' && transitionMatch && transitionMatch[1]) {
      const id = decodeURIComponent(transitionMatch[1])
      const body = await readJsonBody(req)
      const action = String(body.action ?? '').trim()
      const actor = typeof body.actor === 'string' ? body.actor : 'human'

      if (action === 'start') {
        const task = store.startTask(id, {
          assignee: typeof body.assignee === 'string' ? body.assignee : undefined,
          sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
          actor,
        })
        sendJson(res, 200, { task })
        return
      }
      if (action === 'complete') {
        const outcome = store.completeTask(id, {
          summary: typeof body.summary === 'string' ? body.summary : undefined,
          verificationStatus: body.verificationStatus as VerificationStatus | undefined,
          actor,
        })
        maybeAutoWriteBackGitHub(store, outcome.task)
        if (outcome.task.status === 'review') {
          await maybeSpawnAutoActionForTask(store, outcome.task)
        }
        sendJson(res, 200, outcome)
        return
      }
      if (action === 'approve') {
        const outcome = store.approveTask(id, {
          note: typeof body.note === 'string' ? body.note : undefined,
          actor,
        })
        maybeAutoWriteBackGitHub(store, outcome.task)
        sendJson(res, 200, outcome)
        return
      }
      if (action === 'reject') {
        const task = store.rejectTask(id, {
          note: String(body.note ?? ''),
          actor,
          resetToStatus: body.resetToStatus === 'doing' ? 'doing' : 'todo',
        })
        sendJson(res, 200, { task })
        return
      }
      if (action === 'fail') {
        const outcome = store.failTask(id, {
          error: String(body.error ?? 'Execution failed'),
          actor,
        })
        if (outcome.task.status === 'failed') {
          await maybeSpawnAutoActionForTask(store, outcome.task)
        }
        sendJson(res, 200, outcome)
        return
      }
      if (action === 'reset') {
        const task = store.resetFailedTask(id, actor)
        sendJson(res, 200, { task })
        return
      }
      throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Unknown transition action "${action}"`)
    }

    const depAddMatch = /^\/tasks\/([^/]+)\/dependencies$/.exec(rel)
    if (method === 'POST' && depAddMatch && depAddMatch[1]) {
      const id = decodeURIComponent(depAddMatch[1])
      const body = await readJsonBody(req)
      const task = store.addDependency(id, String(body.dependsOnId ?? ''), typeof body.actor === 'string' ? body.actor : 'human')
      sendJson(res, 200, { task })
      return
    }

    const depDelMatch = /^\/tasks\/([^/]+)\/dependencies\/([^/]+)$/.exec(rel)
    if (method === 'DELETE' && depDelMatch && depDelMatch[1] && depDelMatch[2]) {
      const id = decodeURIComponent(depDelMatch[1])
      const depId = decodeURIComponent(depDelMatch[2])
      const task = store.removeDependency(id, depId, 'human')
      sendJson(res, 200, { task })
      return
    }

    const commentMatch = /^\/tasks\/([^/]+)\/comments$/.exec(rel)
    if (method === 'POST' && commentMatch && commentMatch[1]) {
      const id = decodeURIComponent(commentMatch[1])
      const body = await readJsonBody(req)
      const authorType = body.authorType === 'agent' || body.authorType === 'system' ? body.authorType : 'human'
      const comment = store.addComment(
        id,
        authorType,
        typeof body.authorName === 'string' ? body.authorName : authorType,
        String(body.content ?? ''),
      )
      sendJson(res, 201, { comment })
      return
    }

    const taskMatch = /^\/tasks\/([^/]+)$/.exec(rel)
    if (taskMatch && taskMatch[1]) {
      const id = decodeURIComponent(taskMatch[1])
      if (method === 'GET') {
        sendJson(res, 200, { task: store.getTask(id) })
        return
      }
      if (method === 'PATCH') {
        const body = await readJsonBody(req)
        const task = store.updateTask(id, {
          title: typeof body.title === 'string' ? body.title : undefined,
          description: typeof body.description === 'string' ? body.description : undefined,
          acceptanceCriteria: typeof body.acceptanceCriteria === 'string' ? body.acceptanceCriteria : undefined,
          priority: body.priority as TaskPriority | undefined,
          taskType: body.taskType as TaskType | undefined,
          assignee: typeof body.assignee === 'string' ? body.assignee : undefined,
          assigneeType: (body.assigneeType === 'model' || body.assigneeType === 'bot' || body.assigneeType === 'unassigned')
            ? (body.assigneeType as AssigneeType)
            : undefined,
          assigneeId: typeof body.assigneeId === 'string' ? body.assigneeId : undefined,
          assigneeLabel: typeof body.assigneeLabel === 'string' ? body.assigneeLabel : undefined,
          sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
          requiresReview: typeof body.requiresReview === 'boolean' ? body.requiresReview : undefined,
          maxRetries: typeof body.maxRetries === 'number' ? body.maxRetries : undefined,
          verificationCommand: typeof body.verificationCommand === 'string' ? body.verificationCommand : undefined,
          verificationStatus: body.verificationStatus as VerificationStatus | undefined,
          nextTaskTemplate: body.nextTaskTemplate === undefined
            ? undefined
            : (body.nextTaskTemplate as NextTaskTemplate | null),
          actor: typeof body.actor === 'string' ? body.actor : 'human',
        })
        sendJson(res, 200, { task })
        return
      }
      if (method === 'DELETE') {
        store.deleteTask(id, 'human')
        sendJson(res, 200, { deleted: true, id })
        return
      }
    }

    sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` })
  }
  catch (err) {
    const mapped = httpStatusForError(err)
    sendJson(res, mapped.status, mapped.body)
  }
}

async function resolveCwd(
  ctx: Context,
  exec: { agent?: unknown; signal?: AbortSignal } | undefined,
  explicitCwd?: string,
): Promise<string> {
  if (typeof explicitCwd === 'string' && explicitCwd.trim()) return explicitCwd.trim()
  const wd = readRuntimeService<{
    ensure?: (agent: unknown, signal?: AbortSignal) => Promise<string | undefined>
  }>(ctx, 'workingDirectory')
  if (wd && exec?.agent && typeof wd.ensure === 'function') {
    let dir: string | undefined
    try {
      dir = await wd.ensure(exec.agent, exec.signal)
    }
    catch (_wdErr) {
      // Fall back to process.cwd().
    }
    if (dir) return dir
  }
  return process.cwd()
}

export function apply(ctx: Context, config: TaskBoardPluginConfig = {}): void {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim()
    ? config.dbPath.trim()
    : DEFAULT_TASK_BOARD_DB
  const store = new TaskBoardStore(dbPath)

  ctx.effect(() => {
    const expiryTimer = setInterval(() => {
      void sweepExpiredActionCards(store).catch(() => {
        // Ignore transient expiry sweep errors cleanly.
      })
    }, 30_000)
    return () => {
      clearInterval(expiryTimer)
      store.close()
    }
  }, 'ui-task-board: sqlite lifecycle & expiry sweep')

  // 1. Automatic conversation requirement & result archiver (SQLite FTS5)
  const seenKeys = new Set<string>()
  const rememberKey = (k: string): boolean => {
    if (seenKeys.has(k)) return false
    seenKeys.add(k)
    if (seenKeys.size > 2000) {
      const first = seenKeys.values().next().value
      if (first) seenKeys.delete(first)
    }
    return true
  }

  ctx.on('session/event' as never, ((session: { id?: string; cwd?: string }, event: Record<string, unknown>) => {
    if (!event || typeof event !== 'object') return
    const sessionId = String(session?.id ?? event.sessionId ?? '')
    const workspace = String(session?.cwd ?? '')
    const seq = String(event.seq ?? event.id ?? '')
    const evType = String(event.type ?? '')
    const data = event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : null
    const role = String(
      (data?.message as { role?: string } | undefined)?.role
      ?? (event.message as { role?: string } | undefined)?.role
      ?? '',
    )

    if (evType === 'user/message' || (evType === 'message' && role === 'user')) {
      const sourceKind = extractSourceKind(event)
      if (sourceKind === 'skill-catalog' || sourceKind === 'todo-reminder') return
      const text = extractMessageText(event)
      if (!text || !rememberKey(`u:${sessionId}:${seq}:${text.slice(0, 64)}`)) return
      try {
        store.appendConversationArchive({ sessionId, workspace, direction: 'user_input', content: text })
      }
      catch (_archiveErr) {
        // Never disrupt session runtime on archive errors.
      }
      try {
        store.upsertFromConversationEvent({
          cwd: workspace || process.cwd(),
          sessionId,
          direction: 'user_input',
          content: text,
        })
      }
      catch (_intakeErr) {
        // Never disrupt session runtime on auto-intake errors.
      }
      return
    }

    if (evType === 'assistant/message' || (evType === 'message' && role === 'assistant')) {
      const text = extractMessageText(event)
      if (!text || !rememberKey(`a:${sessionId}:${seq}:${text.slice(0, 64)}`)) return
      try {
        store.appendConversationArchive({ sessionId, workspace, direction: 'agent_output', content: text })
      }
      catch (_archiveErr) {
        // Never disrupt session runtime on archive errors.
      }
      try {
        store.upsertFromConversationEvent({
          cwd: workspace || process.cwd(),
          sessionId,
          direction: 'agent_output',
          content: text,
        })
      }
      catch (_intakeErr) {
        // Never disrupt session runtime on auto-intake errors.
      }
    }
  }) as never)

  // 2. Host HTTP API routes under /api/task-board/*
  // External MCP and Webhook ingest routes use `auth: 'anonymous'` at the DSH webserver layer
  // because they enforce their own Bearer Token / Webhook Secret authentication inside the handlers.
  ctx.inject(['webServer'], (serverCtx) => {
    serverCtx.effect(function* () {
      yield serverCtx.webServer.register({
        kind: 'exact',
        path: '/api/task-board/mcp',
        auth: 'anonymous',
        handler(req: IncomingMessage, res: ServerResponse) {
          return handleTaskBoardMcpRequest(store, req, res)
        },
      })
      yield serverCtx.webServer.register({
        kind: 'prefix',
        path: '/api/task-board/ingest',
        auth: 'anonymous',
        handler(req: IncomingMessage, res: ServerResponse) {
          return handleTaskBoardHttpRequest(store, req, res, ctx)
        },
      })
      yield serverCtx.webServer.register({
        kind: 'prefix',
        path: '/api/task-board/im-callback',
        auth: 'anonymous',
        handler(req: IncomingMessage, res: ServerResponse) {
          return handleTaskBoardHttpRequest(store, req, res, ctx)
        },
      })
      yield serverCtx.webServer.register({
        kind: 'prefix',
        path: '/api/task-board',
        handler(req: IncomingMessage, res: ServerResponse) {
          return handleTaskBoardHttpRequest(store, req, res, ctx)
        },
      })
    }, 'ui-task-board: http routes')
  })

  // 3. Model-facing orchestration tools
  ctx.inject(['tools'], (toolCtx) => {
    const toolsService = readRuntimeService<{ register: (tool: unknown) => () => void }>(toolCtx, 'tools')
    if (!toolsService) return

    const register = (tool: unknown) => {
      toolCtx.effect(() => toolsService.register(tool), 'ui-task-board: register tool')
    }

    const outputSpec = {
      schema: { type: 'object' as const, additionalProperties: true },
      render: (_a: unknown, v: unknown) => textResult(v),
    }

    const listToolHandler = async (
      args: { cwd?: string; status?: TaskStatus; priority?: TaskPriority; ready_only?: boolean },
      exec?: { agent?: unknown; signal?: AbortSignal },
    ) => {
      const cwd = await resolveCwd(ctx, exec, args?.cwd)
      const project = store.ensureProject(cwd)
      const tasks = store.listTasks(project.id, {
        status: args?.status,
        priority: args?.priority,
        readyOnly: args?.ready_only,
      })
      return { project, count: tasks.length, tasks }
    }

    register(defineTool({
      name: 'task_board_list',
      host: 'independent',
      description: 'List cross-session tasks in the SQLite Task Board with DAG readiness, blockers, review status, and retry counters.',
      parameters: {
        cwd: { type: 'string', description: 'Optional workspace directory path' },
        status: { type: 'string', description: 'Filter by status: todo, doing, review, failed, or done' },
        priority: { type: 'string', description: 'Filter by priority: urgent, high, medium, or low' },
        ready_only: { type: 'boolean', description: 'Return only unblocked todo tasks ready to execute' },
      },
      execute: listToolHandler as never,
      output: outputSpec,
    }))

    register(defineTool({
      name: 'task_board_create',
      host: 'independent',
      description: 'Create a task in the DSH Task Board with optional DAG dependencies, Review Gate, Auto-Retry limit, and Task Chaining template.',
      parameters: {
        cwd: { type: 'string', description: 'Optional workspace directory path' },
        title: { type: 'string', required: true, description: 'Task title' },
        description: { type: 'string', description: 'Task description' },
        acceptance_criteria: { type: 'string', description: 'Acceptance criteria checklist' },
        priority: { type: 'string', description: 'urgent, high, medium, or low' },
        task_type: { type: 'string', description: 'feature, bug, optimize, research, or chore' },
        assignee: { type: 'string', description: 'Assignee or agent role' },
        requires_review: { type: 'boolean', description: 'When true, completing routes to human review gate before done' },
        max_retries: { type: 'number', description: 'Max automatic retries on failure before marking failed (default 2)' },
        depends_on: { type: 'array', items: { type: 'string' }, description: 'Upstream task IDs that must finish first' },
        verification_command: { type: 'string', description: 'Optional verification command' },
        next_task_template: { type: 'object', additionalProperties: true, description: 'Optional downstream task template auto-spawned when this task reaches done' },
      },
      execute: (async (args: Record<string, unknown>, exec?: { agent?: unknown; signal?: AbortSignal }) => {
        const cwd = await resolveCwd(ctx, exec, args.cwd as string | undefined)
        const project = store.ensureProject(cwd)
        return store.createTask({
          projectId: project.id,
          title: String(args.title ?? ''),
          description: typeof args.description === 'string' ? args.description : '',
          acceptanceCriteria: typeof args.acceptance_criteria === 'string' ? args.acceptance_criteria : '',
          priority: args.priority as TaskPriority | undefined,
          taskType: args.task_type as TaskType | undefined,
          assignee: typeof args.assignee === 'string' ? args.assignee : '',
          requiresReview: Boolean(args.requires_review),
          maxRetries: typeof args.max_retries === 'number' ? args.max_retries : undefined,
          dependsOn: Array.isArray(args.depends_on) ? args.depends_on.map(String) : undefined,
          verificationCommand: typeof args.verification_command === 'string' ? args.verification_command : '',
          nextTaskTemplate: (args.next_task_template as NextTaskTemplate | undefined) ?? null,
          actor: 'agent',
        })
      }) as never,
      output: outputSpec,
    }))

    register(defineTool({
      name: 'task_board_claim_next',
      host: 'independent',
      description: 'Atomically claim the highest-priority unblocked Ready task from the Task Board and move it to doing.',
      parameters: {
        cwd: { type: 'string', description: 'Optional workspace directory path' },
        assignee: { type: 'string', description: 'Agent name or role claiming the task' },
      },
      execute: (async (args: { cwd?: string; assignee?: string }, exec?: { agent?: unknown; signal?: AbortSignal }) => {
        const cwd = await resolveCwd(ctx, exec, args?.cwd)
        const project = store.ensureProject(cwd)
        const claimed = store.claimNextTask(project.id, { assignee: args?.assignee || 'agent' })
        return claimed ?? { claimed: null, message: 'No ready unblocked tasks available.' }
      }) as never,
      output: outputSpec,
    }))

    register(defineTool({
      name: 'task_board_complete',
      host: 'independent',
      description: 'Mark a task complete. If requires_review is enabled, routes to the Review Gate; otherwise marks done and triggers Task Chaining.',
      parameters: {
        task_id: { type: 'string', required: true, description: 'Task ID such as T-001' },
        summary: { type: 'string', description: 'Concise result summary passed to reviewers and chained downstream tasks' },
        verification_status: { type: 'string', description: 'unproven, passed, or failed' },
      },
      execute: (async (args: { task_id: string; summary?: string; verification_status?: VerificationStatus }) => {
        const outcome = store.completeTask(args.task_id, {
          summary: args.summary,
          verificationStatus: args.verification_status,
          actor: 'agent',
        })
        maybeAutoWriteBackGitHub(store, outcome.task)
        if (outcome.task.status === 'review') {
          await maybeSpawnAutoActionForTask(store, outcome.task)
        }
        return outcome
      }) as never,
      output: outputSpec,
    }))

    register(defineTool({
      name: 'task_board_fail',
      host: 'independent',
      description: 'Report task execution failure. Automatically retries back to todo until max_retries is exhausted, then moves to failed.',
      parameters: {
        task_id: { type: 'string', required: true, description: 'Task ID such as T-001' },
        error: { type: 'string', required: true, description: 'Failure reason recorded for the next retry or human operator' },
      },
      execute: (async (args: { task_id: string; error: string }) => {
        const outcome = store.failTask(args.task_id, { error: args.error, actor: 'agent' })
        if (outcome.task.status === 'failed') {
          await maybeSpawnAutoActionForTask(store, outcome.task)
        }
        return outcome
      }) as never,
      output: outputSpec,
    }))

    register(defineTool({
      name: 'task_board_comment',
      host: 'independent',
      description: 'Append a progress note or clarification comment to a Task Board item.',
      parameters: {
        task_id: { type: 'string', required: true, description: 'Task ID such as T-001' },
        content: { type: 'string', required: true, description: 'Comment text' },
        author_name: { type: 'string', description: 'Optional author display name' },
      },
      execute: (async (args: { task_id: string; content: string; author_name?: string }) => {
        return store.addComment(args.task_id, 'agent', args.author_name || 'agent', args.content)
      }) as never,
      output: outputSpec,
    }))

    register(defineTool({
      name: 'task_board_dep_add',
      host: 'independent',
      description: 'Add a DAG dependency edge (task_id depends on depends_on_id) with cycle detection.',
      parameters: {
        task_id: { type: 'string', required: true, description: 'Downstream task ID' },
        depends_on_id: { type: 'string', required: true, description: 'Upstream blocker task ID' },
      },
      execute: (async (args: { task_id: string; depends_on_id: string }) => {
        return store.addDependency(args.task_id, args.depends_on_id, 'agent')
      }) as never,
      output: outputSpec,
    }))

    register(defineTool({
      name: 'conversation_archive_search',
      host: 'independent',
      description: 'Full-text search (FTS5) across permanently archived DSH user requirements and assistant deliveries.',
      parameters: {
        query: { type: 'string', description: 'FTS5 search keywords' },
        workspace: { type: 'string', description: 'Optional workspace filter' },
        direction: { type: 'string', description: 'user_input or agent_output' },
        limit: { type: 'number', description: 'Max rows to return (default 30)' },
      },
      execute: (async (args: { query?: string; workspace?: string; direction?: ArchiveDirection; limit?: number }) => {
        const items = store.searchConversationArchives(args ?? {})
        return { count: items.length, items }
      }) as never,
      output: outputSpec,
    }))

    register(defineTool({
      name: 'task_board_ask_human',
      host: 'independent',
      description: 'Create an interactive Action Card in the "待你处理" Decision Inbox (approval, single_select, multi_select, or confirm_input) and push notifications to configured IM channels.',
      parameters: {
        cwd: { type: 'string', description: 'Optional workspace directory path' },
        task_id: { type: 'string', description: 'Optional linked task ID (e.g. T-001)' },
        kind: { type: 'string', description: 'approval, single_select, multi_select, or confirm_input' },
        title: { type: 'string', required: true, description: 'Short headline for the decision card' },
        prompt: { type: 'string', description: 'Context, trade-offs, or details for the user to decide' },
        options: {
          type: 'array',
          items: { type: 'object', additionalProperties: true },
          description: 'Interactive choices: [{ id, label, description?, style?, recommended? }]',
        },
        allow_custom_input: { type: 'boolean', description: 'Allow user to attach a custom note (default true)' },
        min_select: { type: 'number', description: 'Minimum options for multi_select' },
        max_select: { type: 'number', description: 'Maximum options for multi_select' },
        ttl_minutes: { type: 'number', description: 'Optional expiration TTL in minutes' },
        expires_at: { type: 'string', description: 'Optional ISO-8601 expiration timestamp' },
        urgency: { type: 'string', description: 'low, normal, high, or critical' },
      },
      execute: (async (args: Record<string, unknown>, exec?: { agent?: unknown; signal?: AbortSignal }) => {
        const cwd = await resolveCwd(ctx, exec, args.cwd as string | undefined)
        const project = store.ensureProject(cwd)
        const rawOptions = Array.isArray(args.options)
          ? (args.options as Array<Record<string, unknown>>).map((o, idx): ActionCardOption => ({
            id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : `opt_${idx + 1}`,
            label: String(o.label ?? o.id ?? `Option ${idx + 1}`),
            description: typeof o.description === 'string' ? o.description : undefined,
            style: o.style === 'primary' || o.style === 'danger' || o.style === 'default' ? o.style : undefined,
            recommended: Boolean(o.recommended),
          }))
          : undefined
        const expiresAt = typeof args.expires_at === 'string' && args.expires_at.trim()
          ? args.expires_at.trim()
          : typeof args.ttl_minutes === 'number' && Number.isFinite(args.ttl_minutes) && args.ttl_minutes > 0
            ? new Date(Date.now() + args.ttl_minutes * 60_000).toISOString()
            : undefined
        return createAndDispatchActionCard(store, {
          projectId: project.id,
          taskId: typeof args.task_id === 'string' ? args.task_id : undefined,
          kind: (args.kind as ActionCardKind | undefined) ?? 'approval',
          title: String(args.title ?? ''),
          prompt: typeof args.prompt === 'string' ? args.prompt : '',
          options: rawOptions,
          allowCustomInput: args.allow_custom_input === undefined ? true : Boolean(args.allow_custom_input),
          minSelect: typeof args.min_select === 'number' ? args.min_select : undefined,
          maxSelect: typeof args.max_select === 'number' ? args.max_select : undefined,
          expiresAt,
          urgency: (args.urgency as ActionCardUrgency | undefined) ?? 'normal',
          actor: 'agent',
        })
      }) as never,
      output: outputSpec,
    }))

    register(defineTool({
      name: 'task_board_action_status',
      host: 'independent',
      description: 'Inspect the status and user selection of an Action Card (e.g. A-001).',
      parameters: {
        action_id: { type: 'string', required: true, description: 'Action Card ID such as A-001' },
      },
      execute: (async (args: { action_id: string }) => {
        return store.getActionCard(args.action_id)
      }) as never,
      output: outputSpec,
    }))

    register(defineTool({
      name: 'task_board_action_list',
      host: 'independent',
      description: 'List Action Cards in the "待你处理" Decision Inbox.',
      parameters: {
        status: { type: 'string', description: 'pending, answered, expired, or cancelled' },
        task_id: { type: 'string', description: 'Optional linked task ID' },
      },
      execute: (async (args: { status?: ActionCardStatus; task_id?: string }) => {
        const items = store.listActionCards({
          status: args?.status,
          taskId: args?.task_id,
        })
        return { count: items.length, items }
      }) as never,
      output: outputSpec,
    }))

    // Legacy task-ledger compatibility alias for existing prompts
    register(defineTool({
      name: 'task_list',
      host: 'independent',
      description: 'Compatibility alias for task_board_list.',
      parameters: {
        cwd: { type: 'string', description: 'Optional workspace directory path' },
        status: { type: 'string', description: 'Filter by status' },
      },
      execute: listToolHandler as never,
      output: outputSpec,
    }))
  })
}
