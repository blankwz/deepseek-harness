/**
 * Lody-inspired compact Sidebar Session Filter Bar & Hover Summary Card.
 */
import type { ReactNode } from 'react'
import {
  buildSessionHoverSummary,
  type SidebarSessionFilter,
  type SidebarSessionMeta,
  type SidebarSessionStatus,
} from './session-filter.ts'
import css from './SidebarSessionFilterBar.module.css'

export interface SidebarSessionFilterBarProps {
  readonly value: SidebarSessionFilter
  readonly onChange: (next: SidebarSessionFilter) => void
  readonly locale?: 'zh' | 'en'
}

const STATUS_OPTIONS: readonly { readonly id: SidebarSessionStatus; readonly zh: string; readonly en: string }[] = [
  { id: 'running', zh: '运行中', en: 'Running' },
  { id: 'idle', zh: '空闲', en: 'Idle' },
  { id: 'error', zh: '异常', en: 'Error' },
]

export function SidebarSessionFilterBar({
  value,
  onChange,
  locale = 'zh',
}: SidebarSessionFilterBarProps): ReactNode {
  const activeStatus = value.statuses?.[0]

  return (
    <div className={css.bar} data-sidebar-session-filter>
      <input
        type="search"
        className={css.search}
        value={value.query ?? ''}
        placeholder={locale === 'zh' ? '筛选会话、模型或分支...' : 'Filter sessions, model, branch...'}
        onChange={(e) => { onChange({ ...value, query: e.target.value }) }}
      />
      <div className={css.chips}>
        <button
          type="button"
          className={`${css.chip} ${activeStatus === undefined ? css.chipActive : ''}`.trim()}
          onClick={() => { onChange({ ...value, statuses: [] }) }}
        >
          {locale === 'zh' ? '全部' : 'All'}
        </button>
        {STATUS_OPTIONS.map(option => (
          <button
            key={option.id}
            type="button"
            className={`${css.chip} ${activeStatus === option.id ? css.chipActive : ''}`.trim()}
            onClick={() => { onChange({ ...value, statuses: [option.id] }) }}
          >
            {option[locale]}
          </button>
        ))}
        <button
          type="button"
          className={`${css.chip} ${value.pinnedOnly ? css.chipActive : ''}`.trim()}
          onClick={() => { onChange({ ...value, pinnedOnly: !value.pinnedOnly }) }}
        >
          {locale === 'zh' ? '仅置顶' : 'Pinned'}
        </button>
      </div>
    </div>
  )
}

export interface SessionHoverCardProps {
  readonly session: SidebarSessionMeta
  readonly locale?: 'zh' | 'en'
}

export function SessionHoverCard({ session, locale = 'zh' }: SessionHoverCardProps): ReactNode {
  const summary = buildSessionHoverSummary(session, locale)
  return (
    <div className={css.hoverCard} data-session-hover-card={session.id}>
      <div className={css.hoverTitle}>{summary.title}</div>
      <div className={css.hoverMeta}>
        <span>{summary.statusLabel}</span>
        <span>{summary.modelLabel}</span>
        {summary.branchLabel && <span>{summary.branchLabel}</span>}
        {summary.diffLabel && <span>{summary.diffLabel}</span>}
      </div>
    </div>
  )
}
