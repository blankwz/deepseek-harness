/**
 * Conversation Definitions for A2UI surfaces and durable `[A2UI Action]` replies.
 *
 * - `a2uiSurfaceDefinition` keys each `render_a2ui` invocation by its `callId` (supporting both
 *   native `tool/call` and PTC `tool/ptc-dispatch-start` / `tool/ptc-dispatch`) and emits a
 *   hidden `ChatNode<'a2ui-surface'>` so `ChatNodeStore.turnDataSource(turn, 'a2ui-surface')`
 *   remains intact even when `turn/start` lies outside a paginated history window.
 * - `a2uiActionReplyDefinition` extracts durable `[A2UI Action]` user messages so submitted
 *   surfaces retain their submitted badge and values after browser reloads.
 */

import type {} from '@deepseek-ai/dsh-tool-registry-ptc/client'
import type { ChatNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { isRecord, parseA2uiActionReply, type A2uiParsedActionReply } from '../shared/a2ui-engine.ts'

/** Recorded `render_a2ui` invocation projected onto its owning Turn. */
export interface A2uiRecordedSurface {
  readonly callId: string
  readonly argsRaw: string
  readonly surfaceId: string
}

/** Durable `[A2UI Action]` user submission projected into the Chat snapshot. */
export interface A2uiRecordedReply extends A2uiParsedActionReply {
  readonly seq: number
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Hidden per-invocation A2UI surface artifact read via `turnDataSource`. */
    'a2ui-surface': A2uiRecordedSurface
    /** Hidden durable user reply record matching an `[A2UI Action]` message. */
    'a2ui-action-reply': A2uiRecordedReply
  }
}

/**
 * Extract a normalized `A2uiRecordedSurface` from a native `tool/call` or PTC dispatch event.
 * @param event - Conversation event from Session history.
 * @returns recorded surface descriptor, or undefined for unrelated events.
 */
export function extractRecordedA2uiSurface(
  event: { readonly type: string; readonly data: unknown },
): A2uiRecordedSurface | undefined {
  if (event.type !== 'tool/call' && event.type !== 'tool/ptc-dispatch-start' && event.type !== 'tool/ptc-dispatch') {
    return undefined
  }
  const data = event.data
  if (!isRecord(data) || data.name !== 'render_a2ui') return undefined
  const rawCallId = event.type === 'tool/call' ? data.callId : data.subCallId
  const callId = typeof rawCallId === 'string' && rawCallId.trim() ? rawCallId.trim() : ''
  if (!callId) return undefined

  let argsRaw = ''
  let surfaceId = 'surface'
  if (typeof data.arguments === 'string') {
    argsRaw = data.arguments
    let parsed: unknown
    try {
      parsed = JSON.parse(argsRaw)
    }
    catch (_malformedArgs) {
      // Malformed JSON keeps its raw string so the surface card can show an actionable parse diagnostic.
    }
    if (isRecord(parsed) && typeof parsed.surfaceId === 'string' && parsed.surfaceId.trim()) {
      surfaceId = parsed.surfaceId.trim()
    }
  }
  else if (isRecord(data.arguments)) {
    if (typeof data.arguments.surfaceId === 'string' && data.arguments.surfaceId.trim()) {
      surfaceId = data.arguments.surfaceId.trim()
    }
    argsRaw = JSON.stringify(data.arguments, null, 2)
  }

  if (!argsRaw) return undefined
  return { callId, argsRaw, surfaceId }
}

function extractUserPromptText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block === 'string') parts.push(block)
    else if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/**
 * Extract a durable `[A2UI Action]` reply from a `user/message` event.
 * @param event - Session event candidate.
 * @returns recorded reply, or undefined when the event is not an A2UI action submission.
 */
export function extractRecordedA2uiReply(
  event: { readonly type: string; readonly seq: number; readonly data: unknown },
): A2uiRecordedReply | undefined {
  if (event.type !== 'user/message' || !isRecord(event.data)) return undefined
  const text = extractUserPromptText(event.data.content)
  if (!text) return undefined
  const parsed = parseA2uiActionReply(text)
  if (!parsed) return undefined
  return { ...parsed, seq: event.seq }
}

/** Per-invocation hidden ChatNode Definition for `render_a2ui`. */
export const a2uiSurfaceDefinition: ConversationNodeDefinition<A2uiRecordedSurface> = {
  kind: 'a2ui-surface',
  target: 'chat',
  match: (event) => {
    const recorded = extractRecordedA2uiSurface(event)
    if (!recorded) return null
    return {
      id: recorded.callId,
      role: event.type === 'tool/ptc-dispatch' ? 'update' : 'start',
    }
  },
  start: (_context, match) => {
    const recorded = extractRecordedA2uiSurface(match.event)
    if (!recorded) throw new Error('a2ui-surface start requires a render_a2ui call event')
    return recorded
  },
  update: (context, match) => extractRecordedA2uiSurface(match.event) ?? context.state,
  buildViewNode: (context) => {
    const anchor = context.start ?? context.matches[0]
    const data = context.state ?? (anchor === undefined ? undefined : extractRecordedA2uiSurface(anchor.event))
    if (data === undefined || anchor === undefined) return null
    return {
      key: context.key,
      kind: 'a2ui-surface',
      id: context.id,
      target: 'chat',
      anchorSeq: anchor.event.seq,
      location: anchor.location,
      visibility: 'hidden',
      data,
    } satisfies ChatNode<'a2ui-surface'>
  },
}

/** Hidden ChatNode Definition tracking durable `[A2UI Action]` replies in session history. */
export const a2uiActionReplyDefinition: ConversationNodeDefinition<A2uiRecordedReply> = {
  kind: 'a2ui-action-reply',
  target: 'chat',
  match: (event) => {
    const reply = extractRecordedA2uiReply(event)
    return reply === undefined ? null : { id: String(event.seq), role: 'start' }
  },
  start: (_context, match) => {
    const reply = extractRecordedA2uiReply(match.event)
    if (!reply) throw new Error('a2ui-action-reply start requires an [A2UI Action] user/message')
    return reply
  },
  update: context => context.state,
  buildViewNode: (context) => {
    const anchor = context.start ?? context.matches[0]
    const data = context.state ?? (anchor === undefined ? undefined : extractRecordedA2uiReply(anchor.event))
    if (data === undefined || anchor === undefined) return null
    return {
      key: context.key,
      kind: 'a2ui-action-reply',
      id: context.id,
      target: 'chat',
      anchorSeq: anchor.event.seq,
      location: anchor.location,
      visibility: 'hidden',
      data,
    } satisfies ChatNode<'a2ui-action-reply'>
  },
}
