/**
 * Lody-inspired multi-session sidebar filtering, pinned-first sorting,
 * and hover summary card projection.
 */

export type SidebarSessionStatus = 'running' | 'idle' | 'error' | 'archived'

export interface SidebarSessionMeta {
  readonly id: string
  readonly title: string
  readonly status: SidebarSessionStatus
  readonly pinned?: boolean
  readonly modelId?: string
  readonly branch?: string
  readonly additions?: number
  readonly deletions?: number
  readonly updatedAt: number
}

export interface SidebarSessionFilter {
  readonly query?: string
  readonly statuses?: readonly SidebarSessionStatus[]
  readonly pinnedOnly?: boolean
}

export interface SessionHoverSummary {
  readonly id: string
  readonly title: string
  readonly statusLabel: string
  readonly modelLabel: string
  readonly branchLabel?: string
  readonly diffLabel?: string
}

/**
 * Filter and sort sidebar sessions: pinned sessions stay on top, followed by
 * most recently updated sessions matching query and status filters.
 */
export function filterAndSortSidebarSessions(
  sessions: readonly SidebarSessionMeta[],
  filter: SidebarSessionFilter = {},
): readonly SidebarSessionMeta[] {
  const query = filter.query?.trim().toLowerCase() ?? ''
  const allowedStatuses = filter.statuses && filter.statuses.length > 0
    ? new Set(filter.statuses)
    : undefined

  return sessions
    .filter((item) => {
      if (filter.pinnedOnly && !item.pinned) return false
      if (allowedStatuses !== undefined && !allowedStatuses.has(item.status)) return false
      if (query.length === 0) return true
      return (
        item.title.toLowerCase().includes(query)
        || (item.modelId?.toLowerCase().includes(query) ?? false)
        || (item.branch?.toLowerCase().includes(query) ?? false)
      )
    })
    .sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      if (pinDiff !== 0) return pinDiff
      return b.updatedAt - a.updatedAt
    })
}

/** Project one sidebar session into concise metadata for a hover summary card. */
export function buildSessionHoverSummary(session: SidebarSessionMeta, locale: 'zh' | 'en' = 'zh'): SessionHoverSummary {
  const statusMap: Record<SidebarSessionStatus, { readonly zh: string; readonly en: string }> = {
    running: { zh: '运行中', en: 'Running' },
    idle: { zh: '空闲', en: 'Idle' },
    error: { zh: '异常', en: 'Error' },
    archived: { zh: '已归档', en: 'Archived' },
  }
  const hasDiff = (session.additions ?? 0) > 0 || (session.deletions ?? 0) > 0
  return {
    id: session.id,
    title: session.title,
    statusLabel: statusMap[session.status][locale],
    modelLabel: session.modelId ?? (locale === 'zh' ? '默认模型' : 'Default model'),
    ...(session.branch ? { branchLabel: session.branch } : {}),
    ...(hasDiff ? { diffLabel: `+${String(session.additions ?? 0)} / -${String(session.deletions ?? 0)}` } : {}),
  }
}
