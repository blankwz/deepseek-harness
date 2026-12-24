/**
 * @deepseek-ai/dsh-episodic-memory
 * Cordis plugin exposing long-term episodic and user-profile memory via @langchain/langgraph Store + SQLite.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { DEFAULT_MEMORY_DB, PersistentEpisodicMemoryStore } from './store.js'

export const name = 'episodic-memory'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx, config = {}) {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim()
    ? config.dbPath.trim()
    : DEFAULT_MEMORY_DB
  const memoryStore = new PersistentEpisodicMemoryStore(dbPath)
  ctx.on?.('dispose', () => memoryStore.close())

  const sp = ctx.get?.('systemPrompt') ?? ctx.systemPrompt
  if (sp && typeof sp.section === 'function') {
    ctx.effect?.(
      () =>
        sp.section({
          name: 'dsh-episodic-memory',
          order: 48,
          interpolate: false,
          text: () =>
            [
              '[Long-Term Episodic Memory]',
              '- Use `memory_put` to save durable user preferences, architecture decisions, and project facts outside the chat window.',
              '- Use `memory_search` to recall relevant episodic facts across sessions before making assumptions.',
            ].join('\n'),
        }),
      'episodic-memory: system prompt',
    )
  }

  const tools = [
    defineTool({
      name: 'memory_put',
      host: 'independent',
      description: 'Persist a long-term episodic fact or user preference into the LangGraph SQLite-backed memory store.',
      parameters: {
        namespace: { type: 'string', required: true, description: 'Slash-separated namespace such as profile/preferences or project/dsh' },
        key: { type: 'string', required: true, description: 'Unique memory key within the namespace' },
        content: { type: 'string', required: true, description: 'Fact, preference, or JSON string to remember' },
        tags: { type: 'string', description: 'Optional comma-separated tags for recall' },
      },
      async execute(args) {
        const tags = typeof args.tags === 'string'
          ? args.tags.split(',').map((t) => t.trim()).filter(Boolean)
          : []
        let parsed = args.content
        try {
          if (typeof args.content === 'string' && (args.content.trim().startsWith('{') || args.content.trim().startsWith('['))) {
            parsed = JSON.parse(args.content)
          }
        } catch (_err) {
          parsed = args.content
        }
        return memoryStore.put(args.namespace, args.key, parsed, tags)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'memory_search',
      host: 'independent',
      description: 'Recall stored long-term episodic memories by namespace prefix and keyword query.',
      parameters: {
        namespace: { type: 'string', description: 'Optional namespace prefix (empty searches all namespaces)' },
        query: { type: 'string', description: 'Space-separated recall keywords' },
        limit: { type: 'number', description: 'Maximum results to return (default 10)' },
      },
      async execute(args) {
        const results = await memoryStore.search(args.namespace || '', args.query || '', args.limit ?? 10)
        return { count: results.length, results }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'memory_delete',
      host: 'independent',
      description: 'Delete an outdated or refuted long-term memory entry.',
      parameters: {
        namespace: { type: 'string', required: true, description: 'Memory namespace' },
        key: { type: 'string', required: true, description: 'Memory key to remove' },
      },
      async execute(args) {
        return memoryStore.delete(args.namespace, args.key)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'memory_list_namespaces',
      host: 'independent',
      description: 'List all namespaces and entry counts in the persistent episodic memory store.',
      parameters: {},
      async execute() {
        const namespaces = await memoryStore.listNamespaces()
        return { count: namespaces.length, namespaces }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `episodic-memory: ${tool.name}`)
  }
}
