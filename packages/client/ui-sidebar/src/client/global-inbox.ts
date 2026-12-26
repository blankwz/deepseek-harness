/**
 * Lody-inspired Global Attention Inbox projection model.
 *
 * Unifies cross-session attention items (permission approvals, user questions,
 * completed turns, runtime errors) with rich-source deduplication, priority
 * ordering, and deterministic action-first sorting.
 */

export type InboxUrgency = 'action' | 'notice'

export type InboxCategory = 'permission' | 'question' | 'completed' | 'error' | 'system'

export type InboxFilter = 'all' | 'action' | InboxCategory

export interface InboxItem {
  readonly id: string
  readonly dedupeKey?: string
  readonly urgency: InboxUrgency
  readonly category: InboxCategory
  readonly title: string
  readonly subtitle?: string
  readonly sessionId?: string
  readonly timestamp: number
  readonly priority?: number
  readonly isCurrentContext?: boolean
}

export interface InboxSourceRegistration {
  readonly sourceId: string
  readonly items: readonly InboxItem[]
  readonly replacesDedupeKeys?: readonly string[]
}

export interface InboxSummary {
  readonly actionItems: readonly InboxItem[]
  readonly noticeItems: readonly InboxItem[]
  readonly actionCount: number
  readonly noticeCount: number
  readonly totalCount: number
  readonly countsByCategory: Readonly<Record<string, number>>
}

/** How long a newly arrived urgent Inbox item stays expanded in the Peek pill. */
export const INBOX_PEEK_DURATION_MS = 7000

/**
 * Compare two Inbox items:
 * 1. `'action'` before `'notice'`
 * 2. Within `'action'`, current-context items float first
 * 3. Newest timestamp first
 * 4. Stable `id` tie-breaking
 */
export function compareInboxItems(a: InboxItem, b: InboxItem): number {
  if (a.urgency !== b.urgency) {
    return a.urgency === 'action' ? -1 : 1
  }
  if (a.urgency === 'action') {
    const aCtx = a.isCurrentContext ? 1 : 0
    const bCtx = b.isCurrentContext ? 1 : 0
    if (aCtx !== bCtx) return bCtx - aCtx
  }
  if (a.timestamp !== b.timestamp) {
    return b.timestamp - a.timestamp
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * Pure projection over registered Inbox sources:
 * 1. Filters out coarse items whose `dedupeKey` is superseded by a mounted rich source.
 * 2. Deduplicates items sharing an `id` or `dedupeKey`, preferring higher `priority`.
 * 3. Sorts deterministically with `compareInboxItems`.
 */
export function resolveInboxItems(
  registrations: readonly InboxSourceRegistration[],
): InboxItem[] {
  const replacedKeys = new Set<string>()
  for (const reg of registrations) {
    if (!reg.replacesDedupeKeys) continue
    for (const key of reg.replacesDedupeKeys) {
      replacedKeys.add(key)
    }
  }

  const byId = new Map<string, InboxItem>()
  const byDedupeKey = new Map<string, InboxItem>()

  for (const reg of registrations) {
    const ownReplaced = reg.replacesDedupeKeys ? new Set(reg.replacesDedupeKeys) : null
    for (const item of reg.items) {
      if (item.dedupeKey && replacedKeys.has(item.dedupeKey) && !ownReplaced?.has(item.dedupeKey)) {
        continue
      }

      const priority = item.priority ?? 0
      const existingById = byId.get(item.id)
      if (existingById && (existingById.priority ?? 0) > priority) {
        continue
      }

      if (item.dedupeKey) {
        const existingByKey = byDedupeKey.get(item.dedupeKey)
        if (existingByKey) {
          const existingPriority = existingByKey.priority ?? 0
          if (existingPriority > priority) continue
          if (existingPriority === priority && existingByKey.timestamp >= item.timestamp) continue
          byId.delete(existingByKey.id)
        }
        byDedupeKey.set(item.dedupeKey, item)
      }

      byId.set(item.id, item)
    }
  }

  const resolved = Array.from(byId.values())
  resolved.sort(compareInboxItems)
  return resolved
}

export function summarizeInboxItems(items: readonly InboxItem[]): InboxSummary {
  const actionItems: InboxItem[] = []
  const noticeItems: InboxItem[] = []
  const countsByCategory: Record<string, number> = {}

  for (const item of items) {
    if (item.urgency === 'action') actionItems.push(item)
    else noticeItems.push(item)
    countsByCategory[item.category] = (countsByCategory[item.category] ?? 0) + 1
  }

  return {
    actionItems,
    noticeItems,
    actionCount: actionItems.length,
    noticeCount: noticeItems.length,
    totalCount: items.length,
    countsByCategory,
  }
}

export function filterInboxItems(
  items: readonly InboxItem[],
  filter: InboxFilter,
): readonly InboxItem[] {
  if (filter === 'all') return items
  if (filter === 'action') return items.filter(item => item.urgency === 'action')
  return items.filter(item => item.category === filter)
}
