/**
 * Streamable HTTP JSON-RPC 2.0 MCP Server endpoint for @deepseek-ai/dsh-client-ui-task-board.
 * Allows external AI clients (Claude Code, Cursor, Codex CLI, mcp-server-box, etc.)
 * to list, create, claim, transition, and comment on DSH Task Board items via Bearer Token auth.
 */

import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dispatchActionCardToIm } from './im-outbound.ts'
import { GLOBAL_PROJECT_ID, type TaskBoardStore } from './store.ts'
import type {
  ActionCardKind,
  ActionCardOption,
  ActionCardStatus,
  ActionCardUrgency,
  TaskPriority,
  TaskStatus,
  TaskType,
  VerificationStatus,
} from './types.ts'

interface JsonRpcRequest {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

const MCP_TOOLS = [
  {
    name: 'task_board_list',
    description: 'List tasks across all projects or a specific project in DSH Task Board.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional projectId, workspaceId, cwd, or "all" (default "all")' },
        status: { type: 'string', enum: ['todo', 'doing', 'review', 'failed', 'done'] },
        ready_only: { type: 'boolean' },
      },
    },
  },
  {
    name: 'task_board_create',
    description: 'Create a new task in DSH Task Board (tagged source="mcp"). Defaults to Global if project_id/cwd omitted.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        project_id: { type: 'string' },
        cwd: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        priority: { type: 'string', enum: ['urgent', 'high', 'medium', 'low'] },
        task_type: { type: 'string', enum: ['feature', 'bug', 'optimize', 'research', 'chore'] },
        requires_review: { type: 'boolean' },
        depends_on: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'task_board_claim_next',
    description: 'Atomically claim the highest-priority Ready task in a project and move it to doing.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string' },
        cwd: { type: 'string' },
        assignee: { type: 'string' },
      },
    },
  },
  {
    name: 'task_board_complete',
    description: 'Complete a task (routes to review if requiresReview is enabled, otherwise done + Task Chaining).',
    inputSchema: {
      type: 'object',
      required: ['task_id'],
      properties: {
        task_id: { type: 'string' },
        summary: { type: 'string' },
        verification_status: { type: 'string', enum: ['unproven', 'passed', 'failed'] },
      },
    },
  },
  {
    name: 'task_board_fail',
    description: 'Report task failure (triggers Auto-Retry until maxRetries is exhausted).',
    inputSchema: {
      type: 'object',
      required: ['task_id', 'error'],
      properties: {
        task_id: { type: 'string' },
        error: { type: 'string' },
      },
    },
  },
  {
    name: 'task_board_comment',
    description: 'Append a progress comment to a task.',
    inputSchema: {
      type: 'object',
      required: ['task_id', 'content'],
      properties: {
        task_id: { type: 'string' },
        content: { type: 'string' },
        author_name: { type: 'string' },
      },
    },
  },
  {
    name: 'task_board_ask_human',
    description: 'Create an interactive Action Card in the "待你处理" Decision Inbox (approval, single_select, multi_select, or confirm_input) and dispatch notifications to configured IM channels.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        project_id: { type: 'string' },
        cwd: { type: 'string' },
        task_id: { type: 'string', description: 'Optional linked task ID (e.g. T-001)' },
        kind: { type: 'string', enum: ['approval', 'single_select', 'multi_select', 'confirm_input'] },
        title: { type: 'string' },
        prompt: { type: 'string' },
        options: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              description: { type: 'string' },
              style: { type: 'string', enum: ['primary', 'danger', 'default'] },
              recommended: { type: 'boolean' },
            },
          },
        },
        allow_custom_input: { type: 'boolean' },
        min_select: { type: 'number' },
        max_select: { type: 'number' },
        ttl_minutes: { type: 'number', description: 'Optional expiration TTL in minutes' },
        expires_at: { type: 'string', description: 'Optional ISO-8601 expiration timestamp' },
        urgency: { type: 'string', enum: ['low', 'normal', 'high', 'critical'] },
        requested_by: { type: 'string' },
      },
    },
  },
  {
    name: 'task_board_action_status',
    description: 'Check the current status and human decision of an Action Card (e.g. A-001).',
    inputSchema: {
      type: 'object',
      required: ['action_id'],
      properties: {
        action_id: { type: 'string' },
      },
    },
  },
  {
    name: 'task_board_action_list',
    description: 'List Action Cards in the "待你处理" Decision Inbox filtered by status, project_id, or task_id.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['pending', 'answered', 'expired', 'cancelled'] },
        project_id: { type: 'string' },
        task_id: { type: 'string' },
      },
    },
  },
] as const

function sendRpc(res: ServerResponse, httpStatus: number, payload: unknown): void {
  if (res.writableEnded || res.destroyed) return
  res.statusCode = httpStatus
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer)
    total += buf.length
    if (total > 1024 * 1024) throw new Error('MCP payload exceeds 1MB')
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8').trim()
}

async function executeMcpTool(store: TaskBoardStore, name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === 'task_board_list') {
    const snap = store.getSnapshot(typeof args.project_id === 'string' ? args.project_id : 'all')
    let tasks = snap.tasks
    if (typeof args.status === 'string') tasks = tasks.filter(t => t.status === (args.status as TaskStatus))
    if (args.ready_only === true) tasks = tasks.filter(t => t.isReady)
    return { count: tasks.length, tasks }
  }

  if (name === 'task_board_create') {
    const rawProj = typeof args.project_id === 'string' ? args.project_id.trim() : ''
    const rawCwd = typeof args.cwd === 'string' ? args.cwd.trim() : ''
    const projectId = rawProj && rawProj !== 'all'
      ? (rawProj === GLOBAL_PROJECT_ID ? store.ensureGlobalProject().id : rawProj)
      : rawCwd
        ? store.ensureProject(rawCwd).id
        : store.ensureGlobalProject().id
    return store.createTask({
      projectId,
      title: String(args.title ?? ''),
      description: typeof args.description === 'string' ? args.description : '',
      priority: args.priority as TaskPriority | undefined,
      taskType: args.task_type as TaskType | undefined,
      requiresReview: Boolean(args.requires_review),
      dependsOn: Array.isArray(args.depends_on) ? args.depends_on.map(String) : undefined,
      source: 'mcp',
      actor: 'external-mcp',
    })
  }

  if (name === 'task_board_claim_next') {
    const rawProj = typeof args.project_id === 'string' ? args.project_id.trim() : ''
    const rawCwd = typeof args.cwd === 'string' ? args.cwd.trim() : ''
    const projectId = rawProj && rawProj !== 'all'
      ? rawProj
      : rawCwd
        ? store.ensureProject(rawCwd).id
        : store.ensureGlobalProject().id
    const claimed = store.claimNextTask(projectId, {
      assignee: typeof args.assignee === 'string' ? args.assignee : 'external-mcp',
    })
    return claimed ?? { claimed: null, message: 'No ready unblocked tasks available.' }
  }

  if (name === 'task_board_complete') {
    const outcome = store.completeTask(String(args.task_id ?? ''), {
      summary: typeof args.summary === 'string' ? args.summary : undefined,
      verificationStatus: args.verification_status as VerificationStatus | undefined,
      actor: 'external-mcp',
    })
    if (outcome.task.status === 'review' && store.listActionCards({ taskId: outcome.task.id, status: 'pending' }).length === 0) {
      let card = store.createActionCard({
        projectId: outcome.task.projectId,
        taskId: outcome.task.id,
        kind: 'approval',
        title: `审核交付: ${outcome.task.id} ${outcome.task.title}`,
        prompt: outcome.task.resultSummary || '外部 MCP Agent 已提交交付，请确认是否通过验收。',
        allowCustomInput: true,
        urgency: 'normal',
        actor: 'external-mcp',
      })
      const deliveries = await dispatchActionCardToIm(store.getSettings(), card)
      if (deliveries.length > 0) card = store.recordActionImDeliveries(card.id, deliveries)
    }
    return outcome
  }

  if (name === 'task_board_fail') {
    const outcome = store.failTask(String(args.task_id ?? ''), {
      error: String(args.error ?? 'Execution failed'),
      actor: 'external-mcp',
    })
    if (outcome.task.status === 'failed' && store.listActionCards({ taskId: outcome.task.id, status: 'pending' }).length === 0) {
      let card = store.createActionCard({
        projectId: outcome.task.projectId,
        taskId: outcome.task.id,
        kind: 'single_select',
        title: `失败任务处理: ${outcome.task.id} ${outcome.task.title}`,
        prompt: outcome.task.lastError ? `最近错误: ${outcome.task.lastError}` : '任务已耗尽自动重试次数，请选择后续处理方式。',
        options: [
          { id: 'retry', label: '重置并重新尝试', description: '清空重试计数并将任务退回待办队列', style: 'primary', recommended: true },
          { id: 'keep_failed', label: '暂不处理（保持失败）', description: '仅记录人工确认，保持当前失败状态', style: 'default' },
        ],
        allowCustomInput: true,
        urgency: 'high',
        actor: 'external-mcp',
      })
      const deliveries = await dispatchActionCardToIm(store.getSettings(), card)
      if (deliveries.length > 0) card = store.recordActionImDeliveries(card.id, deliveries)
    }
    return outcome
  }

  if (name === 'task_board_comment') {
    return store.addComment(
      String(args.task_id ?? ''),
      'agent',
      typeof args.author_name === 'string' ? args.author_name : 'external-mcp',
      String(args.content ?? ''),
    )
  }

  if (name === 'task_board_ask_human') {
    const rawProj = typeof args.project_id === 'string' ? args.project_id.trim() : ''
    const rawCwd = typeof args.cwd === 'string' ? args.cwd.trim() : ''
    const projectId = rawProj && rawProj !== 'all'
      ? (rawProj === GLOBAL_PROJECT_ID ? store.ensureGlobalProject().id : rawProj)
      : rawCwd
        ? store.ensureProject(rawCwd).id
        : store.ensureGlobalProject().id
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
    let card = store.createActionCard({
      projectId,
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
      actor: typeof args.requested_by === 'string' ? args.requested_by : 'external-mcp',
    })
    const deliveries = await dispatchActionCardToIm(store.getSettings(), card)
    if (deliveries.length > 0) {
      card = store.recordActionImDeliveries(card.id, deliveries)
    }
    return card
  }

  if (name === 'task_board_action_status') {
    return store.getActionCard(String(args.action_id ?? ''))
  }

  if (name === 'task_board_action_list') {
    const items = store.listActionCards({
      status: typeof args.status === 'string' ? (args.status as ActionCardStatus) : undefined,
      projectId: typeof args.project_id === 'string' ? args.project_id : undefined,
      taskId: typeof args.task_id === 'string' ? args.task_id : undefined,
    })
    return { count: items.length, items }
  }

  throw new Error(`Unknown MCP tool: ${name}`)
}

export async function handleTaskBoardMcpRequest(
  store: TaskBoardStore,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if ((req.method || 'GET').toUpperCase() !== 'POST') {
    sendRpc(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Method not allowed; use POST' } })
    return
  }

  const settings = store.getSettings()
  if (!settings.mcpEnabled) {
    sendRpc(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Task Board MCP server is disabled in settings' } })
    return
  }

  const authHeader = String(req.headers.authorization ?? '').trim()
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
  const expectedToken = settings.mcpToken.trim()
  const bearerBuf = Buffer.from(bearer, 'utf8')
  const expectedBuf = Buffer.from(expectedToken, 'utf8')
  const tokenValid = bearer.length > 0
    && expectedToken.length > 0
    && bearerBuf.length === expectedBuf.length
    && timingSafeEqual(bearerBuf, expectedBuf)
  if (!tokenValid) {
    sendRpc(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32002, message: 'Unauthorized: invalid or missing Bearer token' } })
    return
  }

  let body: JsonRpcRequest
  try {
    const raw = await readRawBody(req)
    body = JSON.parse(raw || '{}') as JsonRpcRequest
  }
  catch (_err) {
    sendRpc(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } })
    return
  }

  const id = body.id ?? null
  const method = String(body.method ?? '')

  if (method === 'initialize') {
    sendRpc(res, 200, {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'dsh-task-board', version: '0.1.0' },
      },
    })
    return
  }

  if (method === 'notifications/initialized' || method === 'ping') {
    sendRpc(res, 200, { jsonrpc: '2.0', id, result: {} })
    return
  }

  if (method === 'tools/list') {
    sendRpc(res, 200, {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    })
    return
  }

  if (method === 'tools/call') {
    const params = body.params ?? {}
    const toolName = String(params.name ?? '')
    const toolArgs = (params.arguments && typeof params.arguments === 'object'
      ? params.arguments
      : {}) as Record<string, unknown>
    try {
      const output = await executeMcpTool(store, toolName, toolArgs)
      sendRpc(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
          isError: false,
        },
      })
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      sendRpc(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: msg }],
          isError: true,
        },
      })
    }
    return
  }

  sendRpc(res, 200, {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  })
}
