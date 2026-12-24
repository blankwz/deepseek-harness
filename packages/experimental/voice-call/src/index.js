/**
 * @deepseek-ai/dsh-voice-call
 * Real-time voice call agent backed by @openai/agents-realtime with Host ephemeral session minting.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { RealtimeAgent } from '@openai/agents-realtime'

export const name = 'voice-call'
export const inject = {
  tools: { required: true },
  webServer: { required: false },
}

const MAX_BODY_BYTES = 8192

function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function isLoopbackAddress(remoteAddress) {
  const addr = String(remoteAddress || '').trim()
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

async function readJsonBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) {
      throw new Error('Request body too large')
    }
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  return JSON.parse(raw)
}

export function createVoiceAgentProfile({ agentName = 'DSH Voice Assistant', instructions = 'You are a concise, helpful voice assistant for DeepSeek Harness.' } = {}) {
  const agent = new RealtimeAgent({
    name: agentName,
    instructions,
  })
  return {
    agent,
    summary: {
      name: agent.name,
      instructions: agent.instructions,
      sdk: '@openai/agents-realtime',
    },
  }
}

export async function mintRealtimeClientSecret({
  apiKey = process.env.OPENAI_API_KEY,
  baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  model = process.env.DSH_REALTIME_MODEL || 'gpt-4o-realtime-preview',
  voice = process.env.DSH_REALTIME_VOICE || 'alloy',
} = {}) {
  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      error: 'OPENAI_API_KEY is not set in environment; configure it before starting a live realtime voice session.',
    }
  }
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/realtime/sessions`
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model, voice }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '')
    return { ok: false, configured: true, status: resp.status, error: errText || resp.statusText }
  }
  const data = await resp.json()
  return { ok: true, configured: true, session: data }
}

export function apply(ctx) {
  const defaultProfile = createVoiceAgentProfile()

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (serverCtx) => {
      serverCtx.effect(function* () {
        yield serverCtx.webServer.register({
          kind: 'exact',
          path: '/api/voice-call/session',
          async handler(req, res) {
            if (req.method !== 'POST') {
              sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
              return
            }
            const allowLan = process.env.DSH_VOICE_ALLOW_LAN === 'true'
            if (!allowLan && !isLoopbackAddress(req.socket?.remoteAddress)) {
              sendJson(res, 403, { ok: false, error: 'Voice session minting is restricted to loopback unless DSH_VOICE_ALLOW_LAN=true.' })
              return
            }
            let body = {}
            try {
              body = await readJsonBody(req)
            } catch (err) {
              sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON body' })
              return
            }
            try {
              const result = await mintRealtimeClientSecret({
                model: typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined,
                voice: typeof body.voice === 'string' && body.voice.trim() ? body.voice.trim() : undefined,
              })
              sendJson(res, result.ok ? 200 : 400, result)
            }
            catch (mintErr) {
              sendJson(res, 502, {
                ok: false,
                error: mintErr instanceof Error ? mintErr.message : 'Failed to mint realtime voice session',
              })
            }
          },
        })
      }, 'voice-call: session route')
    })
  }

  const tools = [
    defineTool({
      name: 'voice_call_status',
      host: 'independent',
      description: 'Inspect real-time voice call agent readiness, active RealtimeAgent profile, and API key configuration status.',
      parameters: {},
      async execute() {
        return {
          sdk: '@openai/agents-realtime',
          profile: defaultProfile.summary,
          apiKeyConfigured: Boolean(process.env.OPENAI_API_KEY),
          model: process.env.DSH_REALTIME_MODEL || 'gpt-4o-realtime-preview',
          voice: process.env.DSH_REALTIME_VOICE || 'alloy',
          sessionEndpoint: '/api/voice-call/session',
          loopbackOnly: process.env.DSH_VOICE_ALLOW_LAN !== 'true',
        }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'voice_call_create_session',
      host: 'independent',
      description: 'Mint an ephemeral client token for starting a browser WebRTC voice session via @openai/agents-realtime.',
      parameters: {
        model: { type: 'string', description: 'Optional realtime model override' },
        voice: { type: 'string', description: 'Optional voice name override (e.g. alloy, verse)' },
      },
      async execute(args) {
        return mintRealtimeClientSecret({ model: args.model, voice: args.voice })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `voice-call: ${tool.name}`)
  }
}
