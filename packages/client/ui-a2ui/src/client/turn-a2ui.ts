/**
 * Turn-scoped A2UI surface accumulator.
 * Extracts every `render_a2ui` tool call in a Turn into `turn.data.get('a2ui')`
 * so `conversation.chat.turnTail` keeps interactive A2UI surfaces permanently
 * visible after DSH folds the completed Turn's tool-execution process.
 */

import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'

export interface A2uiRecordedSurface {
  readonly callId: string
  readonly argsRaw: string
}

export interface A2uiTurnData {
  readonly surfaces: readonly A2uiRecordedSurface[]
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationTurnDataMap {
    /** A2UI surfaces rendered by `render_a2ui` calls in this Turn. */
    a2ui: A2uiTurnData
  }
}

interface A2uiTurnState {
  readonly turn: number
  readonly surfaces: readonly A2uiRecordedSurface[]
}

export const a2uiTurnDefinition: ConversationNodeDefinition<A2uiTurnState> = {
  kind: 'a2ui',
  match: (event) => {
    if (event.type === 'turn/start') return { id: String(event.data.turn), role: 'start' }
    if (event.type === 'tool/call' && event.data.name === 'render_a2ui') {
      return { id: String(event.data.turn), role: 'update' }
    }
    return null
  },
  start: (_context, match) => {
    if (match.event.type !== 'turn/start') throw new Error('a2ui start requires turn/start')
    return { turn: match.event.data.turn, surfaces: [] }
  },
  update: (context, match) => {
    if (match.event.type !== 'tool/call' || match.event.data.name !== 'render_a2ui') {
      return context.state
    }
    const callId = String(match.event.data.callId)
    const argsRaw = match.event.data.arguments
    const existingIndex = context.state.surfaces.findIndex(item => item.callId === callId)
    if (existingIndex >= 0) {
      const next = [...context.state.surfaces]
      next[existingIndex] = { callId, argsRaw }
      return { ...context.state, surfaces: next }
    }
    return {
      ...context.state,
      surfaces: [...context.state.surfaces, { callId, argsRaw }],
    }
  },
  buildLocationData: (context, scope, previous) => {
    if (scope !== 'turn' || context.state === undefined) return null
    if (context.state.surfaces.length === 0) return null
    if (previous?.kind === 'turn'
      && previous.turn === context.state.turn
      && previous.key === 'a2ui'
      && previous.value.surfaces === context.state.surfaces) {
      return previous
    }
    return {
      kind: 'turn',
      turn: context.state.turn,
      key: 'a2ui',
      value: {
        surfaces: context.state.surfaces,
      },
    }
  },
}
