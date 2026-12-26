/**
 * Lody-inspired Global Attention Inbox bar for cross-session notifications,
 * permission prompts, user questions, and completed turns.
 */
import { useState, type ReactNode } from 'react'
import {
  filterInboxItems,
  resolveInboxItems,
  summarizeInboxItems,
  type InboxFilter,
  type InboxItem,
  type InboxSourceRegistration,
} from './global-inbox.ts'
import css from './GlobalInboxBar.module.css'

export interface GlobalInboxBarProps {
  readonly sources: readonly InboxSourceRegistration[]
  readonly locale?: 'zh' | 'en'
  readonly onSelectItem?: (item: InboxItem) => void
  readonly onDismissItem?: (itemId: string) => void
}

const FILTER_TABS: readonly { readonly id: InboxFilter; readonly zh: string; readonly en: string }[] = [
  { id: 'all', zh: '全部', en: 'All' },
  { id: 'action', zh: '待处理', en: 'Action' },
  { id: 'permission', zh: '权限', en: 'Permissions' },
  { id: 'question', zh: '提问', en: 'Questions' },
  { id: 'completed', zh: '已完成', en: 'Done' },
]

export function GlobalInboxBar({
  sources,
  locale = 'zh',
  onSelectItem,
  onDismissItem,
}: GlobalInboxBarProps): ReactNode {
  const [filter, setFilter] = useState<InboxFilter>('all')
  const resolved = resolveInboxItems(sources)
  const summary = summarizeInboxItems(resolved)
  const visible = filterInboxItems(resolved, filter)

  return (
    <section className={css.root} data-global-inbox>
      <div className={css.header}>
        <div className={css.titleRow}>
          <span>{locale === 'zh' ? '全局收件箱' : 'Global Inbox'}</span>
          {summary.actionCount > 0 && (
            <span className={css.countBadge} data-inbox-action-count>
              {summary.actionCount}
            </span>
          )}
        </div>
        <div className={css.filters}>
          {FILTER_TABS.map(tab => (
            <button
              key={tab.id}
              type="button"
              className={`${css.filterBtn} ${filter === tab.id ? css.filterBtnActive : ''}`.trim()}
              onClick={() => { setFilter(tab.id) }}
            >
              {tab[locale]}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className={css.empty}>
          {locale === 'zh' ? '当前没有待处理事项' : 'No pending items'}
        </div>
      ) : (
        <ul className={css.list}>
          {visible.map(item => (
            <li key={item.id} className={css.item} data-inbox-item={item.id}>
              <div className={css.itemBody}>
                <span className={css.itemTitle}>{item.title}</span>
                {item.subtitle && <span className={css.itemSubtitle}>{item.subtitle}</span>}
              </div>
              <div className={css.itemActions}>
                {onSelectItem !== undefined && (
                  <button
                    type="button"
                    className={css.actionBtn}
                    onClick={() => { onSelectItem(item) }}
                  >
                    {locale === 'zh' ? '定位' : 'Open'}
                  </button>
                )}
                {onDismissItem !== undefined && (
                  <button
                    type="button"
                    className={css.actionBtn}
                    onClick={() => { onDismissItem(item.id) }}
                  >
                    {locale === 'zh' ? '忽略' : 'Dismiss'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
