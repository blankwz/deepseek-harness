/**
 * @deepseek-ai/dsh-mobile-companion
 * Exposes PWA mobile companion discovery (LAN URLs, manifest status) on DSH Host.
 */
import { networkInterfaces } from 'node:os'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'mobile-companion'
export const inject = {
  tools: { required: true },
  webServer: { required: false },
}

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

export function discoverLanAddresses() {
  const interfaces = networkInterfaces()
  const addrs = []
  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!Array.isArray(entries)) continue
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addrs.push({ interface: ifaceName, address: entry.address })
      }
    }
  }
  return addrs
}

export function buildCompanionStatus(port = 3080) {
  const lan = discoverLanAddresses()
  return {
    pwaEnabled: true,
    provider: 'vite-plugin-pwa',
    manifestPath: '/manifest.webmanifest',
    port,
    localUrl: `http://127.0.0.1:${port}`,
    lanUrls: lan.map((item) => `http://${item.address}:${port}`),
  }
}

export function apply(ctx) {
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (serverCtx) => {
      serverCtx.effect(function* () {
        yield serverCtx.webServer.register({
          kind: 'exact',
          path: '/api/mobile-companion/status',
          async handler(req, res) {
            if (req.method !== 'GET') {
              sendJson(res, 405, { error: 'Method not allowed' })
              return
            }
            const port = ctx.get?.('webStartup')?.port ?? 3080
            sendJson(res, 200, buildCompanionStatus(port))
          },
        })
      }, 'mobile-companion: status route')
    })
  }

  const tool = defineTool({
    name: 'mobile_companion_status',
    host: 'independent',
    description: 'Return DSH Mobile PWA companion install URLs on local network interfaces and PWA readiness.',
    parameters: {},
    async execute() {
      const port = ctx.get?.('webStartup')?.port ?? 3080
      return buildCompanionStatus(port)
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
  })

  ctx.effect?.(() => ctx.tools.register(tool), 'mobile-companion: mobile_companion_status')
}
