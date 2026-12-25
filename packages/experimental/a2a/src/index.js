/**
 * @deepseek-ai/dsh-a2a
 * Cordis plugin implementing Agent-to-Agent (A2A) discovery, Agent Card generation,
 * and remote JSON-RPC task delegation.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { A2APeerStore, DEFAULT_A2A_DB, buildLocalAgentCard } from './client.js'

export const name = 'a2a'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx, config = {}) {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim() ? config.dbPath.trim() : DEFAULT_A2A_DB
  const store = new A2APeerStore(dbPath)
  ctx.on?.('dispose', () => store.close())

  // Expose standard /.well-known/agent.json when DSH webserver is mounted
  const webserver = ctx.get?.('webserver')
  if (webserver && typeof webserver.get === 'function') {
    ctx.effect?.(
      () =>
        webserver.get('/.well-known/agent.json', (_req, res) => {
          const card = buildLocalAgentCard({ url: process.env.DSH_WEB_URL || 'http://127.0.0.1:8787' })
          res.statusCode = 200
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.end(JSON.stringify(card, null, 2))
        }),
      'a2a: well-known agent card route',
    )
  }

  const tools = [
    defineTool({
      name: 'a2a_agent_card',
      host: 'independent',
      description: 'Return this DSH instance standard /.well-known/agent.json Agent Card descriptor.',
      parameters: {
        url: { type: 'string', description: 'Optional advertised base URL for this DSH node' },
      },
      async execute(args) {
        return buildLocalAgentCard({ url: args.url || process.env.DSH_WEB_URL || 'http://127.0.0.1:8787' })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'a2a_discover',
      host: 'independent',
      description: 'Discover and register a remote A2A peer by fetching its /.well-known/agent.json Agent Card.',
      parameters: {
        base_url: { type: 'string', required: true, description: 'Remote A2A agent base URL (http:// or https://)' },
      },
      async execute(args) {
        return store.discoverPeer(args.base_url)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'a2a_list_peers',
      host: 'independent',
      description: 'List all discovered remote A2A peer agents stored in the local peer directory.',
      parameters: {},
      async execute() {
        return store.listPeers()
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'a2a_delegate_task',
      host: 'independent',
      description: 'Delegate a task to a registered remote A2A peer via JSON-RPC tasks/send (defaults to dry_run=true).',
      parameters: {
        peer_id: { type: 'string', required: true, description: 'Peer ID returned by a2a_discover or a2a_list_peers' },
        prompt: { type: 'string', required: true, description: 'Task instruction for the remote agent' },
        auth_env: { type: 'string', description: 'Optional environment variable name holding a Bearer token' },
        dry_run: { type: 'boolean', description: 'If true (default), return JSON-RPC payload preview without sending' },
      },
      async execute(args) {
        return store.delegateTask({
          peerId: args.peer_id,
          prompt: args.prompt,
          authEnv: args.auth_env || '',
          dryRun: args.dry_run !== false,
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `a2a: ${tool.name}`)
  }
}
