/**
 * Client entry for @deepseek-ai/dsh-client-ui-a2ui.
 * Registers:
 * 1. Turn-scoped A2UI surface accumulator (`a2uiTurnDefinition`) + persistent
 *    `conversation.chat.turnTail` renderer (`A2uiTurnTail`) so A2UI cards remain
 *    visible and interactive after DSH folds the completed Turn's tool process.
 * 2. Keyed `tool.call.toolview` renderer for live streaming feedback.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { A2uiSurfaceView, A2uiTurnTail } from './A2uiSurfaceView.tsx'
import { en, zh, type A2uiLocaleKey } from './locales.ts'
import { a2uiTurnDefinition } from './turn-a2ui.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    a2ui: A2uiLocaleKey
  }
}

export const NS = 'a2ui'
export const TOOL_NAME = 'render_a2ui'

export const inject = ['slots', 'locale', 'sessions', 'uiConversation']

export function apply(ctx: ClientContext): void {
  ctx.uiConversation.events.register(a2uiTurnDefinition)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-a2ui: dictionaries')

  const makeActionSender = (sessionId: SessionId) => ({
    sendAction: async (text: string) => {
      const binding = ctx.sessions.binding(sessionId)
      if (!binding) throw new Error('Active session is not available')
      const result = await binding.session.prompt([{ type: 'text', text }], 'queue')
      if (!result.ok) {
        throw new Error(`Failed to send A2UI action: ${result.error.message}`)
      }
    },
  })

  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail',
    id: '@deepseek-ai/dsh-client-ui-a2ui',
    locale: NS,
    inject: makeActionSender,
  }, A2uiTurnTail))

  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: TOOL_NAME,
    locale: NS,
    inject: makeActionSender,
  }, A2uiSurfaceView))
}
