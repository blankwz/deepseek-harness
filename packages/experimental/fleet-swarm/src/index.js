/**
 * @deepseek-ai/dsh-fleet-swarm
 * Cordis plugin providing Multi-CLI Fleet needsYou Digest (Lead), Swarm Shared Board,
 * and Personal IM Channel Bridge (Telegram / Discord / WeChat).
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { DEFAULT_FLEET_DB, FleetSwarmStore } from './coordinator.js'

export const name = 'fleet-swarm'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx, config = {}) {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim() ? config.dbPath.trim() : DEFAULT_FLEET_DB
  const store = new FleetSwarmStore(dbPath)
  ctx.on?.('dispose', () => store.close())

  const tools = [
    defineTool({
      name: 'fleet_register_agent',
      host: 'independent',
      description: 'Register or update a coding agent session (claude-code, codex, dsh, pi, gemini) in the multi-CLI fleet roster.',
      parameters: {
        agent_ref: { type: 'string', required: true, description: 'Unique reference such as claude:w1 or dsh:session-42' },
        engine: { type: 'string', description: 'Agent engine: dsh, claude, codex, pi, gemini' },
        role: { type: 'string', description: 'Squad role: commander, engineer, reviewer, scout' },
        workspace: { type: 'string', description: 'Workspace or repo name' },
        title: { type: 'string', description: 'Short task title' },
        state: { type: 'string', description: 'starting | working | needs_you | done | idle | error | stopped' },
        ask_detail: { type: 'string', description: 'What the agent is waiting on when state=needs_you' },
        last_reply: { type: 'string', description: 'Latest summary or reply' },
      },
      async execute(args) {
        return store.upsertAgent({
          agentRef: args.agent_ref,
          engine: args.engine || 'dsh',
          role: args.role || 'engineer',
          workspace: args.workspace || '',
          title: args.title || '',
          state: args.state || 'working',
          askDetail: args.ask_detail || '',
          lastReply: args.last_reply || '',
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'fleet_digest',
      host: 'independent',
      description: 'Return a Lead-style digest of all registered multi-CLI fleet agents grouped by needs_you, working, and finished.',
      parameters: {},
      async execute() {
        return store.getFleetDigest()
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'swarm_create',
      host: 'independent',
      description: 'Create a shared Swarm coordination board for multi-agent collaborative tasks with formation preset.',
      parameters: {
        title: { type: 'string', required: true, description: 'Swarm title' },
        goal: { type: 'string', description: 'Shared objective and acceptance criteria' },
        formation: { type: 'string', description: 'Formation: relay, pincer, race, or cover (default pincer)' },
      },
      async execute(args) {
        return store.createSwarm({
          title: args.title,
          goal: args.goal || '',
          formation: args.formation || 'pincer',
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'swarm_post',
      host: 'independent',
      description: 'Post a status update, @mention handoff, or [done] completion marker to a Swarm shared board.',
      parameters: {
        swarm_id: { type: 'string', required: true, description: 'Swarm ID returned by swarm_create' },
        author: { type: 'string', required: true, description: 'Posting agent or coordinator name' },
        text: { type: 'string', required: true, description: 'Post text (supports @member mentions and [done] markers)' },
        channel: { type: 'string', description: 'Board channel name (default: main)' },
      },
      async execute(args) {
        return store.postToSwarm({
          swarmId: args.swarm_id,
          author: args.author,
          text: args.text,
          channel: args.channel || 'main',
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'swarm_read_board',
      host: 'independent',
      description: 'Read recent Swarm board posts and check stall status (idle >= 180s).',
      parameters: {
        swarm_id: { type: 'string', required: true, description: 'Swarm ID' },
        limit: { type: 'number', description: 'Maximum posts to return (default 50)' },
        channel: { type: 'string', description: 'Optional channel filter' },
      },
      async execute(args) {
        return store.readSwarmBoard(args.swarm_id, args.limit ?? 50, args.channel || '')
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'im_channel_configure',
      host: 'independent',
      description: 'Configure a personal IM bridge channel (telegram, discord, wechat, or custom_webhook) using an env var for credentials.',
      parameters: {
        id: { type: 'string', description: 'Channel profile ID' },
        platform: { type: 'string', required: true, description: 'telegram | discord | wechat | custom_webhook' },
        target: { type: 'string', description: 'Chat ID or room label' },
        webhook_or_token_env: { type: 'string', required: true, description: 'Environment variable name holding bot token or webhook URL' },
        enabled: { type: 'boolean', description: 'Whether channel is enabled (default true)' },
      },
      async execute(args) {
        return store.configureImChannel({
          id: args.id || '',
          platform: args.platform,
          target: args.target || '',
          webhookOrTokenEnv: args.webhook_or_token_env,
          enabled: args.enabled !== false,
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'im_channel_send',
      host: 'independent',
      description: 'Send a message to a configured Telegram/Discord/WeChat channel (defaults to dry_run=true for safety).',
      parameters: {
        channel_id: { type: 'string', required: true, description: 'Configured IM channel ID' },
        message: { type: 'string', required: true, description: 'Message content to send' },
        dry_run: { type: 'boolean', description: 'If true (default), preview payload without sending network request' },
      },
      async execute(args) {
        return store.sendImMessage({
          channelId: args.channel_id,
          message: args.message,
          dryRun: args.dry_run !== false,
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `fleet-swarm: ${tool.name}`)
  }
}
