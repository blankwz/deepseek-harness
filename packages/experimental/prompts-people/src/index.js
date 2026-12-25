/**
 * @deepseek-ai/dsh-prompts-people
 * Cordis plugin providing reusable Prompt Apps/templates, People contact entity graph,
 * and Rearview closed-vocabulary privacy footprint ledger.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { DEFAULT_PROMPTS_PEOPLE_DB, PromptsPeopleStore } from './store.js'

export const name = 'prompts-people'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx, config = {}) {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim() ? config.dbPath.trim() : DEFAULT_PROMPTS_PEOPLE_DB
  const store = new PromptsPeopleStore(dbPath)
  ctx.on?.('dispose', () => store.close())

  const tools = [
    defineTool({
      name: 'prompt_save',
      host: 'independent',
      description: 'Save or update a reusable Prompt App template supporting {{variable}} placeholders.',
      parameters: {
        slug: { type: 'string', required: true, description: 'Unique template slug (e.g. pr-review)' },
        title: { type: 'string', required: true, description: 'Display title' },
        category: { type: 'string', description: 'Category label (default: general)' },
        body: { type: 'string', required: true, description: 'Prompt body with optional {{var}} placeholders' },
      },
      async execute(args) {
        return store.savePrompt({ slug: args.slug, title: args.title, category: args.category || 'general', body: args.body })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'prompt_list',
      host: 'independent',
      description: 'List saved Prompt App templates and their required variables.',
      parameters: {
        category: { type: 'string', description: 'Optional category filter' },
      },
      async execute(args) {
        return store.listPrompts(args.category || '')
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'prompt_render',
      host: 'independent',
      description: 'Render a saved Prompt App template with JSON-encoded variable values.',
      parameters: {
        slug: { type: 'string', required: true, description: 'Prompt slug' },
        values_json: { type: 'string', description: 'Optional JSON object of variable values' },
      },
      async execute(args) {
        let vals = {}
        try {
          if (args.values_json) vals = JSON.parse(args.values_json)
        } catch (_err) {
          vals = {}
        }
        return store.renderPrompt(args.slug, vals)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'people_upsert',
      host: 'independent',
      description: 'Create or update a person/contact entity in the local People graph.',
      parameters: {
        name: { type: 'string', required: true, description: 'Person name' },
        role: { type: 'string', description: 'Role or title' },
        org: { type: 'string', description: 'Team or organization' },
        channel_handle: { type: 'string', description: 'IM handle or email identifier' },
        notes: { type: 'string', description: 'Working context or collaboration notes' },
      },
      async execute(args) {
        return store.upsertPerson({
          name: args.name,
          role: args.role || '',
          org: args.org || '',
          channelHandle: args.channel_handle || '',
          notes: args.notes || '',
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'people_search',
      host: 'independent',
      description: 'Search stored People contact entities by name, role, organization, or notes.',
      parameters: {
        query: { type: 'string', description: 'Optional search keyword (empty lists all)' },
      },
      async execute(args) {
        return store.searchPeople(args.query || '')
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'rearview_record',
      host: 'independent',
      description: 'Record a zero-PII closed-vocabulary execution footprint in the local Rearview ledger.',
      parameters: {
        chain: { type: 'string', required: true, description: '">" separated closed-vocabulary waypoints (e.g. turn>rag>provider)' },
        receipt: { type: 'string', description: 'Honest receipt: ok | fail | unknown (default unknown)' },
      },
      async execute(args) {
        return store.recordRearview(args.chain, args.receipt || 'unknown')
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'rearview_show',
      host: 'independent',
      description: 'Show recent closed-vocabulary execution footprints from the Rearview ledger.',
      parameters: {
        limit: { type: 'number', description: 'Maximum footprints to return (default 30)' },
      },
      async execute(args) {
        return store.showRearview(args.limit ?? 30)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `prompts-people: ${tool.name}`)
  }
}
