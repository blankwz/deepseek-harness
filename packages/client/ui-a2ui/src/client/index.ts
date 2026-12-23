/**
 * Client entry for @deepseek-ai/dsh-client-ui-a2ui.
 * Registers the keyed `tool.call.toolview` renderer for `render_a2ui` and wires
 * button actions back into the owning DSH Session.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { A2uiSurfaceView } from './A2uiSurfaceView.tsx'
import { en, zh, type A2uiLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    a2ui: A2uiLocaleKey
  }
}

export const NS = 'a2ui'
export const TOOL_NAME = 'render_a2ui'

export const inject = ['slots', 'locale', 'sessions']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-a2ui: dictionaries')

  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: TOOL_NAME,
    locale: NS,
    inject: (sessionId: SessionId) => ({
      sendAction: async (text: string) => {
        const binding = ctx.sessions.binding(sessionId)
        if (!binding) throw new Error('Active session is not available')
        const result = await binding.session.prompt([{ type: 'text', text }], 'queue')
        if (!result.ok) {
          throw new Error(`Failed to send A2UI action: ${result.error.message}`)
        }
      },
    }),
  }, A2uiSurfaceView))
}
