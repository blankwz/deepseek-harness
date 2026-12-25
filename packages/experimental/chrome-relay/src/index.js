/**
 * @deepseek-ai/dsh-chrome-relay
 * Cordis plugin bridging DSH to the user's running Chrome/Edge browser via local CDP.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  DEFAULT_CDP_PORT,
  activateChromeTab,
  listChromeTabs,
  openChromeTab,
  probeChromeRelay,
} from './relay.js'

export const name = 'chrome-relay'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx, config = {}) {
  const defaultPort = Number(config.port) || Number(process.env.DSH_CHROME_CDP_PORT) || DEFAULT_CDP_PORT

  const tools = [
    defineTool({
      name: 'chrome_relay_status',
      host: 'independent',
      description: 'Probe whether a local Chrome/Edge DevTools debugging port is reachable for attaching to logged-in tabs.',
      parameters: {
        port: { type: 'number', description: `Local CDP port (default ${defaultPort})` },
      },
      async execute(args) {
        return probeChromeRelay(args.port ?? defaultPort)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'chrome_relay_list_tabs',
      host: 'independent',
      description: 'List currently open page tabs in the connected local Chrome/Edge browser.',
      parameters: {
        filter: { type: 'string', description: 'Optional substring filter matched against tab title or URL' },
        port: { type: 'number', description: `Local CDP port (default ${defaultPort})` },
      },
      async execute(args) {
        return listChromeTabs(args.port ?? defaultPort, args.filter || '')
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'chrome_relay_open_tab',
      host: 'independent',
      description: 'Open a new HTTP/HTTPS tab in the connected local Chrome/Edge browser.',
      parameters: {
        url: { type: 'string', required: true, description: 'Target http:// or https:// URL' },
        port: { type: 'number', description: `Local CDP port (default ${defaultPort})` },
      },
      async execute(args) {
        return openChromeTab(args.url, args.port ?? defaultPort)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'chrome_relay_activate_tab',
      host: 'independent',
      description: 'Bring a specific Chrome/Edge tab to the foreground by tab id.',
      parameters: {
        tab_id: { type: 'string', required: true, description: 'Tab ID returned by chrome_relay_list_tabs' },
        port: { type: 'number', description: `Local CDP port (default ${defaultPort})` },
      },
      async execute(args) {
        return activateChromeTab(args.tab_id, args.port ?? defaultPort)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `chrome-relay: ${tool.name}`)
  }
}
