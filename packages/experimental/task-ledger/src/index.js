/**
 * @deepseek-ai/dsh-task-ledger — Cross-session Markdown Task Board & Conversation Archiver for DSH.
 *
 * Capabilities:
 *  1. Registers model-facing task tools (`task_list`, `task_get`, `task_claim_next`,
 *     `task_create`, `task_update`, `conversation_archive_search`) so any DSH Bot can
 *     pull tasks, execute them, record progress & verification, and recall past requirements/results.
 *  2. Automatically observes DSH `session/event` to permanently archive every user requirement
 *     (`user_input`) and assistant final delivery (`agent_output`) into `~/.dsh/task-ledger/conversations.jsonl`.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  appendArchive,
  claimNextTask,
  createTask,
  DEFAULT_ARCHIVE_PATH,
  getTask,
  listTasks,
  searchArchive,
  updateTask,
} from './store.js'

export const name = 'task-ledger'
export const inject = ['tools']

function extractContentParts(content) {
  if (typeof content === 'string') return content.trim()
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object' && typeof part.text === 'string') return part.text
        return ''
      })
      .filter(Boolean)
      .join('\n')
      .trim()
  }
  return ''
}

function extractMessageText(event) {
  if (!event || typeof event !== 'object') return ''
  const data = event.data && typeof event.data === 'object' ? event.data : null
  let nestedMsg = null
  if (data?.message && typeof data.message === 'object') {
    nestedMsg = data.message
  }
  else if (event.message && typeof event.message === 'object') {
    nestedMsg = event.message
  }

  for (const candidate of [nestedMsg, data, event]) {
    if (!candidate || typeof candidate !== 'object') continue
    const fromContent = extractContentParts(candidate.content)
    if (fromContent) return fromContent
    if (typeof candidate.text === 'string' && candidate.text.trim()) return candidate.text.trim()
  }
  return ''
}

function extractSourceKind(event) {
  const data = event?.data && typeof event.data === 'object' ? event.data : null
  return data?.source?.kind ?? data?.message?.source?.kind ?? event?.message?.source?.kind ?? event?.source?.kind ?? ''
}

async function resolveCwd(ctx, exec, explicitCwd) {
  if (typeof explicitCwd === 'string' && explicitCwd.trim()) return explicitCwd.trim()
  const wd = ctx.get?.('workingDirectory') ?? ctx.workingDirectory
  if (wd && exec?.agent && typeof wd.ensure === 'function') {
    let dir
    try {
      dir = await wd.ensure(exec.agent, exec.signal)
    } catch (_wdUnavailable) {
      // Fall back to process.cwd() when session workingDirectory cannot resolve.
    }
    if (dir) return dir
  }
  return process.cwd()
}

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

function archiveSessionEvent(session, event, rememberKey, archivePath) {
  if (!event || typeof event !== 'object') return
  const sessionId = String(session?.id ?? event.sessionId ?? '')
  const workspace = String(session?.cwd ?? '')
  const seq = event.seq ?? event.id ?? ''
  const evType = String(event.type ?? '')
  const role = event.data?.message?.role ?? event.message?.role ?? ''

  if (evType === 'user/message' || (evType === 'message' && role === 'user')) {
    const sourceKind = extractSourceKind(event)
    if (sourceKind === 'skill-catalog' || sourceKind === 'todo-reminder') return
    const text = extractMessageText(event)
    if (!text) return
    if (!rememberKey(`u:${sessionId}:${seq}:${text.slice(0, 64)}`)) return
    appendArchive({ sessionId, workspace, direction: 'user_input', content: text }, archivePath)
    return
  }

  if (evType === 'assistant/message' || (evType === 'message' && role === 'assistant')) {
    const text = extractMessageText(event)
    if (!text) return
    if (!rememberKey(`a:${sessionId}:${seq}:${text.slice(0, 64)}`)) return
    appendArchive({ sessionId, workspace, direction: 'agent_output', content: text }, archivePath)
  }
}

export function apply(ctx, config = {}) {
  const archivePath = typeof config.archivePath === 'string' && config.archivePath.trim()
    ? config.archivePath.trim()
    : DEFAULT_ARCHIVE_PATH

  // 1. Automatic conversation requirement & result archiver
  const seenKeys = new Set()
  const rememberKey = (k) => {
    if (seenKeys.has(k)) return false
    seenKeys.add(k)
    if (seenKeys.size > 2000) {
      const first = seenKeys.values().next().value
      if (first) seenKeys.delete(first)
    }
    return true
  }

  ctx.on?.('session/event', (session, event) => {
    try {
      archiveSessionEvent(session, event, rememberKey, archivePath)
    } catch (_archiveErr) {
      // Never disrupt main session loop if local disk archive write fails.
    }
  })

  // 2. Concise system prompt guidance for Bots
  const sp = ctx.get?.('systemPrompt') ?? ctx.systemPrompt
  if (sp && typeof sp.section === 'function') {
    ctx.effect?.(
      () =>
        sp.section({
          name: 'dsh-task-ledger',
          order: 45,
          interpolate: false,
          text: () =>
            [
              '[Project Task Ledger & Conversation Archive]',
              '- Use `task_list` or `task_claim_next` to pick up pending project tasks (`T-NNN.md`), execute them, and call `task_update` with `progress_note` and verification evidence before setting `in_review` or `done`.',
              '- All conversation requirements and final outputs are archived automatically; call `conversation_archive_search` to recall prior requirements or results across sessions.',
            ].join('\n'),
        }),
      'task-ledger: system prompt',
    )
  }

  // 3. Register model-facing tools
  const tools = [
    defineTool({
      name: 'task_list',
      host: 'independent',
      description: 'List persistent project tasks (T-NNN.md) in the current workspace, sorted by priority.',
      parameters: {
        status: { type: 'string', description: 'Filter by status: todo, in_progress, in_review, blocked, done, or all' },
        priority: { type: 'string', description: 'Filter by priority: urgent, high, medium, low, or all' },
        cwd: { type: 'string', description: 'Optional workspace directory path override' },
      },
      async execute(args, exec) {
        const cwd = await resolveCwd(ctx, exec, args.cwd)
        const items = listTasks(cwd, { status: args.status, priority: args.priority })
        return { cwd, count: items.length, tasks: items }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'task_get',
      host: 'independent',
      description: 'Read full metadata, requirements, acceptance criteria, and progress log of a task by task_id (e.g. T-001).',
      parameters: {
        task_id: { type: 'string', required: true, description: 'Task ID such as T-001' },
        cwd: { type: 'string', description: 'Optional workspace directory path override' },
      },
      async execute(args, exec) {
        const cwd = await resolveCwd(ctx, exec, args.cwd)
        const task = getTask(cwd, args.task_id)
        if (!task) return { found: false, task_id: args.task_id }
        return { found: true, task }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'task_claim_next',
      host: 'independent',
      description: 'Claim the highest-priority pending `todo` task in the workspace, mark it `in_progress`, and return its full specification.',
      parameters: {
        assignee: { type: 'string', description: 'Optional bot or agent name claiming the task (default: dsh-bot)' },
        priority: { type: 'string', description: 'Optional priority filter: urgent, high, medium, low' },
        cwd: { type: 'string', description: 'Optional workspace directory path override' },
      },
      async execute(args, exec) {
        const cwd = await resolveCwd(ctx, exec, args.cwd)
        const claimed = claimNextTask(cwd, { assignee: args.assignee || 'dsh-bot', priority: args.priority })
        if (!claimed) return { claimed: false, message: 'No pending todo tasks found.' }
        return { claimed: true, task: claimed }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'task_create',
      host: 'independent',
      description: 'Create a new persistent Markdown project task (T-NNN.md) in the workspace.',
      parameters: {
        title: { type: 'string', required: true, description: 'Concise task title' },
        body: { type: 'string', description: 'Optional Markdown requirements and acceptance criteria' },
        priority: { type: 'string', description: 'urgent, high, medium (default), or low' },
        task_type: { type: 'string', description: 'feature (default), bug, optimize, research, or chore' },
        assignee: { type: 'string', description: 'Optional assignee name' },
        cwd: { type: 'string', description: 'Optional workspace directory path override' },
      },
      async execute(args, exec) {
        const cwd = await resolveCwd(ctx, exec, args.cwd)
        return createTask(cwd, {
          title: args.title,
          body: args.body,
          priority: args.priority,
          taskType: args.task_type,
          assignee: args.assignee,
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'task_update',
      host: 'independent',
      description: 'Update task status/metadata, append a progress note, or record verification evidence.',
      parameters: {
        task_id: { type: 'string', required: true, description: 'Task ID such as T-001' },
        status: { type: 'string', description: 'todo, in_progress, in_review, blocked, or done' },
        priority: { type: 'string', description: 'urgent, high, medium, or low' },
        title: { type: 'string', description: 'Updated title' },
        assignee: { type: 'string', description: 'Updated assignee' },
        progress_note: { type: 'string', description: 'Timestamped note appended to progress log' },
        verification_command: { type: 'string', description: 'Command run to verify the task' },
        verification_status: { type: 'string', description: 'passed, failed, or unproven' },
        verification_summary: { type: 'string', description: 'Short summary of verification output' },
        cwd: { type: 'string', description: 'Optional workspace directory path override' },
      },
      async execute(args, exec) {
        const cwd = await resolveCwd(ctx, exec, args.cwd)
        return updateTask(cwd, args.task_id, {
          status: args.status,
          priority: args.priority,
          title: args.title,
          assignee: args.assignee,
          progressNote: args.progress_note,
          verificationCommand: args.verification_command,
          verificationStatus: args.verification_status,
          verificationSummary: args.verification_summary,
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'conversation_archive_search',
      host: 'independent',
      description: 'Search permanently archived conversation requirements (user_input) and deliverables (agent_output) across sessions.',
      parameters: {
        query: { type: 'string', description: 'Keyword to match in archived prompts, outputs, or task IDs' },
        direction: { type: 'string', description: 'user_input, agent_output, or all (default)' },
        session_id: { type: 'string', description: 'Optional session ID filter' },
        workspace: { type: 'string', description: 'Optional workspace substring filter' },
        limit: { type: 'number', description: 'Max records to return (1-100, default 20)' },
      },
      async execute(args) {
        const records = searchArchive(
          {
            query: args.query,
            direction: args.direction,
            sessionId: args.session_id,
            workspace: args.workspace,
            limit: args.limit,
          },
          archivePath,
        )
        return { count: records.length, records }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => {
        const dispose = ctx.tools.register(tool)
        return typeof dispose === 'function' ? dispose : () => {}
      }, `task-ledger: ${tool.name}`)
    } else {
      ctx.tools.register(tool)
    }
  }
}
