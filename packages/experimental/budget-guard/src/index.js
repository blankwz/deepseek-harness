/**
 * @deepseek-ai/dsh-budget-guard
 * Cordis plugin providing token budget caps, cost attribution, circuit breakers,
 * and RTK-style CLI output compression.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { BudgetGuardStore, DEFAULT_BUDGET_DB, compressCliOutput } from './engine.js'

export const name = 'budget-guard'
export const inject = { tools: true, systemPrompt: { required: false } }

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx, config = {}) {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim()
    ? config.dbPath.trim()
    : DEFAULT_BUDGET_DB
  const store = new BudgetGuardStore(dbPath)
  ctx.on?.('dispose', () => store.close())

  const sp = ctx.get?.('systemPrompt')
  if (sp && typeof sp.section === 'function') {
    ctx.effect?.(
      () =>
        sp.section({
          name: 'dsh-budget-guard',
          order: 49,
          interpolate: false,
          text: () =>
            [
              '[Budget Guard & RTK Token Savings]',
              '- Use `budget_compress_output` on verbose build/test logs to reduce context bloat and log saved tokens.',
              '- Use `budget_status` to check active token/USD caps and tripped circuit breakers.',
            ].join('\n'),
        }),
      'budget-guard: system prompt',
    )
  }

  const tools = [
    defineTool({
      name: 'budget_status',
      host: 'independent',
      description: 'Inspect token usage, USD cost attribution, RTK token savings, and circuit breaker state across scopes.',
      parameters: {
        scope: { type: 'string', description: 'Optional scope (e.g. session id, bot name, or global). Omit to list all scopes.' },
      },
      async execute(args) {
        return store.getStatus(args.scope || '')
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'budget_set_policy',
      host: 'independent',
      description: 'Configure hard token and USD cost caps for a session, project, or bot scope.',
      parameters: {
        scope: { type: 'string', required: true, description: 'Target budget scope (e.g. global, session:123, bot:sre)' },
        max_tokens: { type: 'number', description: 'Hard token limit (0 disables token cap)' },
        max_usd: { type: 'number', description: 'Hard USD cost limit (0 disables USD cap)' },
      },
      async execute(args) {
        return store.setPolicy(args.scope, args.max_tokens ?? 0, args.max_usd ?? 0)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'budget_record_usage',
      host: 'independent',
      description: 'Record token and USD usage for a turn and evaluate whether the budget circuit breaker trips.',
      parameters: {
        scope: { type: 'string', required: true, description: 'Budget scope name' },
        model: { type: 'string', description: 'Model identifier' },
        input_tokens: { type: 'number', description: 'Prompt/input token count' },
        output_tokens: { type: 'number', description: 'Completion/output token count' },
        cached_tokens: { type: 'number', description: 'Prompt-cache hit token count' },
        cost_usd: { type: 'number', description: 'Estimated USD cost' },
      },
      async execute(args) {
        return store.recordUsage({
          scope: args.scope,
          model: args.model || '',
          inputTokens: args.input_tokens ?? 0,
          outputTokens: args.output_tokens ?? 0,
          cachedTokens: args.cached_tokens ?? 0,
          costUsd: args.cost_usd ?? 0,
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'budget_compress_output',
      host: 'independent',
      description: 'Compress verbose CLI, build, or test output (RTK-style) and log saved tokens into the budget ledger.',
      parameters: {
        text: { type: 'string', required: true, description: 'Raw CLI or log output to compress' },
        max_lines: { type: 'number', description: 'Maximum retained lines (default 120)' },
        scope: { type: 'string', description: 'Optional budget scope to credit saved tokens (default global)' },
      },
      async execute(args) {
        const res = compressCliOutput(args.text, args.max_lines ?? 120)
        if (res.savedTokens > 0) {
          store.recordUsage({ scope: args.scope || 'global', model: 'rtk-compressor', savedTokens: res.savedTokens })
        }
        return res
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'budget_reset_breaker',
      host: 'independent',
      description: 'Reset a tripped budget circuit breaker after user review.',
      parameters: {
        scope: { type: 'string', required: true, description: 'Budget scope to reset' },
      },
      async execute(args) {
        return store.resetBreaker(args.scope)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `budget-guard: ${tool.name}`)
  }
}
