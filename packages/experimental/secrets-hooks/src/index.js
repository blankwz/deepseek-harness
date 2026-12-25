/**
 * @deepseek-ai/dsh-secrets-hooks
 * Cordis plugin exposing AES-256-GCM encrypted Secrets Vault and Lifecycle Hooks tools.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { DEFAULT_VAULT_DB, DEFAULT_VAULT_KEY, SecretsHooksStore, VALID_HOOK_EVENTS } from './vault.js'

export const name = 'secrets-hooks'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx, config = {}) {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim() ? config.dbPath.trim() : DEFAULT_VAULT_DB
  const keyPath = typeof config.keyPath === 'string' && config.keyPath.trim() ? config.keyPath.trim() : DEFAULT_VAULT_KEY
  const store = new SecretsHooksStore(dbPath, keyPath)
  ctx.on?.('dispose', () => store.close())

  const tools = [
    defineTool({
      name: 'secrets_set',
      host: 'independent',
      description: 'Store or rotate an encrypted API key, token, or environment credential in the local AES-256-GCM Secrets Vault.',
      parameters: {
        name: { type: 'string', required: true, description: 'Secret key name (e.g. GITHUB_TOKEN, OPENAI_API_KEY)' },
        value: { type: 'string', required: true, description: 'Secret value to encrypt at rest' },
        scope: { type: 'string', description: 'Optional scope (global or workspace name)' },
        description: { type: 'string', description: 'Short note describing what this secret is used for' },
      },
      async execute(args) {
        return store.setSecret({
          name: args.name,
          value: args.value,
          scope: args.scope || 'global',
          description: args.description || '',
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'secrets_list',
      host: 'independent',
      description: 'List stored secret names, scopes, and masked previews without exposing plaintext values.',
      parameters: {
        scope: { type: 'string', description: 'Optional scope filter' },
      },
      async execute(args) {
        return store.listSecrets(args.scope || '')
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'secrets_delete',
      host: 'independent',
      description: 'Remove a secret from the encrypted Secrets Vault.',
      parameters: {
        name: { type: 'string', required: true, description: 'Secret key name to delete' },
      },
      async execute(args) {
        return store.deleteSecret(args.name)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'hooks_register',
      host: 'independent',
      description: `Register a lifecycle automation hook (${VALID_HOOK_EVENTS.join(', ')}).`,
      parameters: {
        id: { type: 'string', description: 'Optional existing hook ID to update' },
        event: { type: 'string', required: true, description: `Lifecycle event: ${VALID_HOOK_EVENTS.join(' | ')}` },
        matcher: { type: 'string', description: 'Substring or wildcard "*" matched against tool/subject name' },
        action_type: { type: 'string', description: 'Action type: log, webhook, notify, or shell_template' },
        action_target: { type: 'string', required: true, description: 'Target URL, message template, or command label' },
        enabled: { type: 'boolean', description: 'Whether the hook is enabled (default true)' },
      },
      async execute(args) {
        return store.registerHook({
          id: args.id || '',
          event: args.event,
          matcher: args.matcher || '*',
          actionType: args.action_type || 'log',
          actionTarget: args.action_target,
          enabled: args.enabled !== false,
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'hooks_list',
      host: 'independent',
      description: 'List registered lifecycle hooks, optionally filtered by event name.',
      parameters: {
        event: { type: 'string', description: 'Optional event name filter' },
      },
      async execute(args) {
        return store.listHooks(args.event || '')
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'hooks_trigger_dry_run',
      host: 'independent',
      description: 'Simulate which enabled lifecycle hooks would fire for a given event and subject without side effects.',
      parameters: {
        event: { type: 'string', required: true, description: 'Lifecycle event name' },
        subject: { type: 'string', description: 'Tool name or event subject to test against hook matchers' },
      },
      async execute(args) {
        return store.dryRunHooks(args.event, args.subject || '')
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `secrets-hooks: ${tool.name}`)
  }
}
