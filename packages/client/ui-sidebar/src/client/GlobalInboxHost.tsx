/**
 * Live host wrapper mounting `GlobalInboxBar` at the top of the expanded sidebar.
 * Subscribes to `dsh:inbox-update` window events and renders nothing when empty
 * so idle sidebars and existing layout snapshots stay untouched.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { resolveInboxItems, type InboxItem, type InboxSourceRegistration } from './global-inbox.ts'
import { GlobalInboxBar } from './GlobalInboxBar.tsx'

export const GLOBAL_INBOX_UPDATE_EVENT = 'dsh:inbox-update'
export const GLOBAL_INBOX_SELECT_EVENT = 'dsh:inbox-select'

export interface GlobalInboxHostProps {
  readonly wide: boolean
  readonly locale?: 'zh' | 'en'
  readonly initialSources?: readonly InboxSourceRegistration[]
}

export function GlobalInboxHost({
  wide,
  locale = 'zh',
  initialSources = [],
}: GlobalInboxHostProps): ReactNode {
  const [sources, setSources] = useState<readonly InboxSourceRegistration[]>(initialSources)
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    const onUpdate = (event: Event): void => {
      const detail = (event as CustomEvent<{ sources?: readonly InboxSourceRegistration[] }>).detail
      if (detail && Array.isArray(detail.sources)) {
        setSources(detail.sources)
      }
    }
    window.addEventListener(GLOBAL_INBOX_UPDATE_EVENT, onUpdate)
    return () => { window.removeEventListener(GLOBAL_INBOX_UPDATE_EVENT, onUpdate) }
  }, [])

  const filteredSources = useMemo<readonly InboxSourceRegistration[]>(() => {
    if (dismissedIds.size === 0) return sources
    return sources.map(src => ({
      ...src,
      items: src.items.filter(item => !dismissedIds.has(item.id)),
    }))
  }, [sources, dismissedIds])

  const resolved = useMemo(() => resolveInboxItems(filteredSources), [filteredSources])
  if (!wide || resolved.length === 0) return null

  const handleSelect = (item: InboxItem): void => {
    window.dispatchEvent(new CustomEvent<InboxItem>(GLOBAL_INBOX_SELECT_EVENT, { detail: item }))
  }

  const handleDismiss = (itemId: string): void => {
    setDismissedIds(prev => {
      const next = new Set(prev)
      next.add(itemId)
      return next
    })
  }

  return (
    <div style={{ padding: '0 8px 8px' }} data-sidebar-inbox-host>
      <GlobalInboxBar
        sources={filteredSources}
        locale={locale}
        onSelectItem={handleSelect}
        onDismissItem={handleDismiss}
      />
    </div>
  )
}
