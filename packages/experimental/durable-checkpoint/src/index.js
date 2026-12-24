/**
 * @deepseek-ai/dsh-durable-checkpoint
 * Cordis plugin exposing durable XState workflow checkpointing and time-travel replay.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { DEFAULT_CHECKPOINT_DB, DurableCheckpointStore } from './store.js'

export const name = 'durable-checkpoint'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

function parseOptionalJson(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  return JSON.parse(raw)
}

export function apply(ctx, config = {}) {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim()
    ? config.dbPath.trim()
    : DEFAULT_CHECKPOINT_DB
  const store = new DurableCheckpointStore(dbPath)
  ctx.on?.('dispose', () => store.close())

  const tools = [
    defineTool({
      name: 'checkpoint_create',
      host: 'independent',
      description: 'Create a durable XState workflow checkpoint persisted in local SQLite for crash-resilient multi-step execution.',
      parameters: {
        title: { type: 'string', required: true, description: 'Human-readable workflow title' },
        workflow_id: { type: 'string', description: 'Optional explicit workflow ID' },
        initial_step: { type: 'string', description: 'Initial step name (default: init)' },
        data_json: { type: 'string', description: 'Optional initial JSON state object' },
      },
      async execute(args) {
        return store.createWorkflow({
          workflowId: args.workflow_id,
          title: args.title,
          initialStep: args.initial_step || 'init',
          data: parseOptionalJson(args.data_json) ?? {},
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'checkpoint_step',
      host: 'independent',
      description: 'Advance, pause for HITL approval, resume, complete, or fail a durable workflow and persist a new XState snapshot revision.',
      parameters: {
        workflow_id: { type: 'string', required: true, description: 'Workflow ID' },
        action: { type: 'string', required: true, description: 'One of: ADVANCE, PAUSE_HITL, RESUME, COMPLETE, FAIL' },
        step: { type: 'string', description: 'Next step name (for ADVANCE or RESUME)' },
        completed_step: { type: 'string', description: 'Step name just completed (for ADVANCE)' },
        reason: { type: 'string', description: 'Pause reason or error description' },
        patch_json: { type: 'string', description: 'Optional JSON state patch merged into workflow context' },
        note: { type: 'string', description: 'Optional revision audit note' },
      },
      async execute(args) {
        const type = String(args.action || '').toUpperCase()
        const patch = parseOptionalJson(args.patch_json)
        return store.transitionWorkflow(
          args.workflow_id,
          {
            type,
            step: args.step,
            completedStep: args.completed_step,
            reason: args.reason,
            error: args.reason,
            patch,
          },
          args.note || '',
        )
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'checkpoint_history',
      host: 'independent',
      description: 'Inspect the full revision history of a durable workflow for time-travel debugging.',
      parameters: {
        workflow_id: { type: 'string', required: true, description: 'Workflow ID' },
      },
      async execute(args) {
        return { workflowId: args.workflow_id, revisions: store.getHistory(args.workflow_id) }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'checkpoint_timetravel',
      host: 'independent',
      description: 'Roll back and rehydrate a durable workflow to an earlier checkpoint revision (time-travel replay).',
      parameters: {
        workflow_id: { type: 'string', required: true, description: 'Workflow ID' },
        target_revision: { type: 'number', required: true, description: 'Historical revision number to restore' },
        note: { type: 'string', description: 'Optional reason for time-travel rollback' },
      },
      async execute(args) {
        return store.timeTravelToRevision(args.workflow_id, Number(args.target_revision), args.note || '')
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'checkpoint_list',
      host: 'independent',
      description: 'List durable workflows persisted in SQLite, optionally filtered by status (running, paused_hitl, completed, failed, all).',
      parameters: {
        status: { type: 'string', description: 'Status filter (default: all)' },
      },
      async execute(args) {
        const workflows = store.listWorkflows(args.status || 'all')
        return { count: workflows.length, workflows }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `durable-checkpoint: ${tool.name}`)
  }
}
