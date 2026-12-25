/**
 * Client entry for @deepseek-ai/dsh-client-ui-a2ui.
 * Registers:
 * 1. Effect-owned `a2uiSurfaceDefinition` and `a2uiActionReplyDefinition` on `ctx.uiConversation.events`.
 * 2. Shared `A2uiSurfaceStore` so live `tool.call.toolview` and completed `conversation.chat.turnTail`
 *    share one continuous interactive dataModel without duplicate forms or state resets.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ChatNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  A2uiSurfaceView,
  A2uiTurnTail,
  type A2uiSharedInjected,
  type A2uiToolViewInjected,
  type A2uiTurnTailInjected,
} from './A2uiSurfaceView.tsx'
import { en, zh, type A2uiLocaleKey } from './locales.ts'
import { A2uiSurfaceStore } from './surface-store.ts'
import {
  a2uiActionReplyDefinition,
  a2uiSurfaceDefinition,
  type A2uiRecordedReply,
  type A2uiRecordedSurface,
} from './turn-a2ui.ts'

const EMPTY_SURFACES: readonly A2uiRecordedSurface[] = []
const EMPTY_SURFACE_SOURCE: ObservableSnapshot<readonly A2uiRecordedSurface[]> = {
  getSnapshot: () => EMPTY_SURFACES,
  subscribe: () => () => {},
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Localized copy for native A2UI chat surfaces. */
    a2ui: A2uiLocaleKey
  }
}

/** Locale namespace identifier for `@deepseek-ai/dsh-client-ui-a2ui`. */
export const NS = 'a2ui'
/** Registered wire tool name for A2UI surfaces. */
export const TOOL_NAME = 'render_a2ui'

export {
  extractGenUiSegments,
  GENUI_ALLOWED_COMPONENTS,
  parsePartialGenUiJsx,
} from './partial-jsx-genui.ts'
export { GenUiSurface } from './GenUiSurface.tsx'
export type { GenUiSurfaceProps } from './GenUiSurface.tsx'
export type {
  ExtractedGenUiSegment,
  GenUiComponentName,
  GenUiElementNode,
  GenUiNode,
  GenUiPropValue,
  GenUiTextNode,
  PartialGenUiParseResult,
} from './partial-jsx-genui.ts'

/** Required Client services. */
export const inject = ['slots', 'locale', 'sessions', 'uiConversation']

/**
 * Mount A2UI conversation definitions, shared surface store, and chat/toolview slots.
 * @param ctx - Client plugin context.
 */
export function apply(ctx: ClientContext): void {
  const store = new A2uiSurfaceStore()
  ctx.effect(() => () => { store.clear() }, 'ui-a2ui: surface store')
  ctx.effect(() => ctx.uiConversation.events.register(a2uiSurfaceDefinition), 'ui-a2ui: surface definition')
  ctx.effect(() => ctx.uiConversation.events.register(a2uiActionReplyDefinition), 'ui-a2ui: reply definition')
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-a2ui: dictionaries')

  const makeSharedInjected = (sessionId: SessionId): A2uiSharedInjected => ({
    sessionId,
    store,
    sendAction: async (text: string) => {
      const binding = ctx.sessions.binding(sessionId)
      if (!binding) throw new Error('Active session is not available')
      const result = await binding.session.prompt([{ type: 'text', text }], 'queue')
      if (!result.ok) {
        throw new Error(`Failed to send A2UI action: ${result.error.message}`)
      }
    },
    findDurableReply: (surfaceId: string, afterSeq?: number): A2uiRecordedReply | undefined => {
      const binding = ctx.sessions.binding(sessionId)
      if (!binding) return undefined
      const snapshot = ctx.uiConversation.binding(binding).target('chat').getSnapshot()
      if (!snapshot) return undefined
      let latest: A2uiRecordedReply | undefined
      for (const turn of snapshot.timeline.turnOrder) {
        for (const reply of snapshot.nodes.turnDataSource(turn, 'a2ui-action-reply').getSnapshot()) {
          if (reply.surfaceId !== surfaceId) continue
          if (afterSeq !== undefined && reply.seq <= afterSeq) continue
          if (!latest || reply.seq > latest.seq) latest = reply
        }
      }
      return latest
    },
  })

  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail',
    id: '@deepseek-ai/dsh-client-ui-a2ui',
    locale: NS,
    inject: (sessionId: SessionId): A2uiTurnTailInjected => {
      const binding = ctx.sessions.binding(sessionId)
      const chat = binding === undefined ? undefined : ctx.uiConversation.binding(binding).target('chat')
      return {
        ...makeSharedInjected(sessionId),
        keyedHooks: {
          a2uiSurfaces: (turn: string) => {
            const snapshot = chat?.getSnapshot()
            return snapshot === undefined
              ? EMPTY_SURFACE_SOURCE
              : snapshot.nodes.turnDataSource(Number(turn), 'a2ui-surface')
          },
        },
      }
    },
  }, A2uiTurnTail))

  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: TOOL_NAME,
    locale: NS,
    inject: (sessionId: SessionId): A2uiToolViewInjected => {
      const binding = ctx.sessions.binding(sessionId)
      const chat = binding === undefined ? undefined : ctx.uiConversation.binding(binding).target('chat')
      return {
        ...makeSharedInjected(sessionId),
        subscribeChat: listener => chat === undefined ? () => {} : chat.subscribe(listener),
        isCallTurnCompleted: (callId: string): boolean => {
          const snapshot = chat?.getSnapshot()
          if (!snapshot) return false
          const surfaceNode = snapshot.nodes.get(`a2ui-surface:${callId}`) as ChatNode<'a2ui-surface'> | undefined
          const loc = surfaceNode?.location
          const turnNum = loc?.kind === 'turn' || loc?.kind === 'step' ? loc.turn.turn : undefined
          if (turnNum === undefined) return false
          const turnLoc = snapshot.timeline.turns.get(turnNum)
          return turnLoc?.status === 'closed'
        },
      }
    },
  }, A2uiSurfaceView))
}
