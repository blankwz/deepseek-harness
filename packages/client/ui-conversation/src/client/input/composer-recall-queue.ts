/**
 * Lody-inspired composer interaction primitives:
 * 1. Terminal-style Up/Down prompt history recall with live draft preservation.
 * 2. Queued-message / steer runtime controller honoring `dsh:lody-preferences:v1`
 *    (`queue` | `merge` | `interrupt` + `steerForceInterrupt`).
 * 3. Session fork draft builder for branching a conversation from any turn.
 */

export type QueuedMessagePolicy = 'queue' | 'merge' | 'interrupt'

export interface QueuedMessageEntry {
  readonly id: string
  readonly text: string
  readonly createdAt: number
}

export interface QueuedDispatchDecision {
  readonly action: 'enqueue' | 'merged' | 'interrupt_and_send' | 'send_now'
  readonly payload?: string
  readonly forceInterrupt: boolean
  readonly queueLength: number
}

export interface ConversationForkPlan {
  readonly sourceSessionId: string
  readonly branchFromTurn: number
  readonly title: string
  readonly overrideModelId?: string
  readonly seedPrompt?: string
  readonly createdAt: number
}

const LODY_PREFS_KEY = 'dsh:lody-preferences:v1'

/**
 * Terminal-style Up/Down prompt recall buffer for a session composer.
 * Preserves the user's unsent draft when browsing history and restores it
 * when stepping back down past the newest item.
 */
export class ComposerMessageRecall {
  private readonly entries: string[] = []
  private readonly maxEntries: number
  private cursor = -1
  private savedDraft = ''

  constructor(maxEntries = 100) {
    this.maxEntries = Math.max(1, maxEntries)
  }

  /** Record a submitted prompt (deduplicating consecutive identical prompts). */
  record(prompt: string): void {
    const trimmed = prompt.trim()
    if (trimmed.length === 0) return
    if (this.entries[this.entries.length - 1] !== trimmed) {
      this.entries.push(trimmed)
      if (this.entries.length > this.maxEntries) {
        this.entries.splice(0, this.entries.length - this.maxEntries)
      }
    }
    this.cursor = -1
    this.savedDraft = ''
  }

  /** Step backward (ArrowUp) into older submitted prompts. */
  recallPrevious(currentDraft: string): string | undefined {
    if (this.entries.length === 0) return undefined
    if (this.cursor === -1) {
      this.savedDraft = currentDraft
      this.cursor = this.entries.length - 1
    } else if (this.cursor > 0) {
      this.cursor -= 1
    }
    return this.entries[this.cursor]
  }

  /** Step forward (ArrowDown) toward newer prompts or restore the unsent draft. */
  recallNext(): string | undefined {
    if (this.cursor === -1) return undefined
    if (this.cursor < this.entries.length - 1) {
      this.cursor += 1
      return this.entries[this.cursor]
    }
    this.cursor = -1
    const draft = this.savedDraft
    this.savedDraft = ''
    return draft
  }

  /** Reset browsing cursor when the user manually edits text. */
  resetCursor(): void {
    this.cursor = -1
    this.savedDraft = ''
  }

  /** Snapshot of recorded prompts in chronological order. */
  history(): readonly string[] {
    return [...this.entries]
  }
}

/** Read queued-message preferences persisted by Settings -> General -> Interaction. */
export function readQueuedMessageSettings(): {
  readonly policy: QueuedMessagePolicy
  readonly steerForceInterrupt: boolean
} {
  try {
    const raw = globalThis.localStorage?.getItem(LODY_PREFS_KEY)
    if (raw === null || raw === undefined) return { policy: 'queue', steerForceInterrupt: false }
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const behavior = parsed.queuedMessageBehavior
    const policy: QueuedMessagePolicy = behavior === 'merge' || behavior === 'interrupt' ? behavior : 'queue'
    return {
      policy,
      steerForceInterrupt: parsed.steerForceInterrupt === true,
    }
  } catch {
    return { policy: 'queue', steerForceInterrupt: false }
  }
}

/**
 * Coordinates follow-up messages submitted while an agent turn is still running.
 * Supports `queue` (FIFO), `merge` (coalesce into one combined follow-up),
 * and `interrupt` (abort active turn and dispatch immediately).
 */
export class QueuedMessageController {
  private queue: QueuedMessageEntry[] = []
  private seq = 0

  /**
   * Decide how to handle a newly submitted message based on whether a turn is active
   * and the user's configured policy.
   */
  submit(
    text: string,
    turnActive: boolean,
    settings: { readonly policy: QueuedMessagePolicy; readonly steerForceInterrupt: boolean } = readQueuedMessageSettings(),
  ): QueuedDispatchDecision {
    const cleaned = text.trim()
    if (cleaned.length === 0) {
      return { action: 'enqueue', forceInterrupt: false, queueLength: this.queue.length }
    }
    if (!turnActive) {
      return { action: 'send_now', payload: cleaned, forceInterrupt: false, queueLength: this.queue.length }
    }
    if (settings.policy === 'interrupt' || settings.steerForceInterrupt) {
      this.queue = []
      return {
        action: 'interrupt_and_send',
        payload: cleaned,
        forceInterrupt: true,
        queueLength: 0,
      }
    }
    if (settings.policy === 'merge' && this.queue.length > 0) {
      const last = this.queue[this.queue.length - 1]!
      this.queue[this.queue.length - 1] = {
        ...last,
        text: `${last.text}\n\n${cleaned}`,
      }
      return {
        action: 'merged',
        payload: this.queue[this.queue.length - 1]!.text,
        forceInterrupt: false,
        queueLength: this.queue.length,
      }
    }
    this.seq += 1
    this.queue.push({
      id: `q-${String(this.seq)}`,
      text: cleaned,
      createdAt: Date.now(),
    })
    return {
      action: 'enqueue',
      payload: cleaned,
      forceInterrupt: false,
      queueLength: this.queue.length,
    }
  }

  /** Pop the next queued message when a running turn finishes. */
  shiftNext(): QueuedMessageEntry | undefined {
    return this.queue.shift()
  }

  /** Snapshot of all pending queued messages. */
  list(): readonly QueuedMessageEntry[] {
    return [...this.queue]
  }

  /** Remove one queued message by id. */
  remove(id: string): boolean {
    const before = this.queue.length
    this.queue = this.queue.filter(item => item.id !== id)
    return this.queue.length !== before
  }

  /** Clear all queued messages. */
  clear(): void {
    this.queue = []
  }
}

/**
 * Create a structured fork plan to branch a conversation from a specific turn index.
 */
export function buildForkedConversationPlan(input: {
  readonly sourceSessionId: string
  readonly branchFromTurn: number
  readonly sourceTitle?: string
  readonly overrideModelId?: string
  readonly seedPrompt?: string
}): ConversationForkPlan {
  const baseTitle = input.sourceTitle?.trim() || input.sourceSessionId
  return {
    sourceSessionId: input.sourceSessionId,
    branchFromTurn: Math.max(0, Math.floor(input.branchFromTurn)),
    title: `${baseTitle} (Fork #${String(Math.max(0, Math.floor(input.branchFromTurn)))})`,
    ...(input.overrideModelId ? { overrideModelId: input.overrideModelId } : {}),
    ...(input.seedPrompt ? { seedPrompt: input.seedPrompt } : {}),
    createdAt: Date.now(),
  }
}
