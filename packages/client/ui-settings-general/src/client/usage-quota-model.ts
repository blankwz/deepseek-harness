/**
 * Lody-inspired Usage Quota & 53x7 Contribution Calendar model.
 * Combines `quota-card.tsx` data structures and `usage-calendar-geometry.ts`
 * layout math into a pure, testable module for DSH Settings -> Usage & Quota.
 */

export const USAGE_CALENDAR_COLUMNS = 53
export const USAGE_CALENDAR_ROWS = 7
export const USAGE_CALENDAR_CELLS = USAGE_CALENDAR_COLUMNS * USAGE_CALENDAR_ROWS

export const CELL_MIN_SIZE_PX = 8
export const CELL_GAP_PX = 4

export const HEATMAP_COLUMN_TEMPLATE = `repeat(${String(USAGE_CALENDAR_COLUMNS)}, minmax(0, 1fr))`
export const HEATMAP_MIN_TRACK_WIDTH =
  USAGE_CALENDAR_COLUMNS * CELL_MIN_SIZE_PX + (USAGE_CALENDAR_COLUMNS - 1) * CELL_GAP_PX

export const USAGE_QUOTA_STORAGE_KEY = 'dsh:usage-quota-snapshot:v1'
export const USAGE_QUOTA_EVENT = 'dsh:usage-quota-update'

export type QuotaProviderKind =
  | 'deepseek'
  | 'claude'
  | 'codex'
  | 'kimi'
  | 'minimax-code'
  | 'grok'
  | 'acp'

export interface QuotaWindowItem {
  readonly label: string
  readonly usedPercent: number
  readonly resetLabel: string
}

export interface QuotaProviderCardData {
  readonly provider: QuotaProviderKind
  readonly name: string
  readonly windows: readonly QuotaWindowItem[]
}

export interface QuotaMachineCardData {
  readonly id: string
  readonly name: string
  readonly meta: string
  readonly ownerLabel?: string
  readonly online?: boolean
  readonly providers: readonly QuotaProviderCardData[]
}

export interface DailyUsagePoint {
  /** ISO calendar date `YYYY-MM-DD`. */
  readonly date: string
  /** Number of turns or weighted usage units on that date. */
  readonly count: number
  /** Optional token count for detailed tooltip display. */
  readonly tokens?: number
}

export interface UsageCalendarCell {
  readonly date: string
  readonly count: number
  readonly tokens: number
  /** Quantized heatmap level from 0 (empty) to 4 (peak). */
  readonly level: 0 | 1 | 2 | 3 | 4
}

export interface UsageCalendarSummary {
  readonly cells: readonly UsageCalendarCell[]
  readonly totalCount: number
  readonly totalTokens: number
  readonly activeDays: number
  readonly peakCount: number
}

export interface UsageQuotaSnapshot {
  readonly machines: readonly QuotaMachineCardData[]
  readonly daily: readonly DailyUsagePoint[]
  readonly updatedAt: number
}

export function clampQuotaPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0
  return Math.max(0, Math.min(100, Math.round(percent)))
}

export function quotaBarTone(percent: number): 'ok' | 'warn' | 'danger' {
  const clamped = clampQuotaPercent(percent)
  if (clamped >= 90) return 'danger'
  if (clamped >= 70) return 'warn'
  return 'ok'
}

function formatUtcDate(date: Date): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${String(y)}-${m}-${d}`
}

/**
 * Build a fixed-length calendar heatmap grid ending on `anchorDate` (default today),
 * with normalized intensity levels 0..4 and summary totals.
 */
export function buildUsageCalendarGrid(
  daily: readonly DailyUsagePoint[],
  totalCells = USAGE_CALENDAR_CELLS,
  anchorDate: Date = new Date(),
): UsageCalendarSummary {
  const byDate = new Map<string, { count: number; tokens: number }>()
  for (const point of daily) {
    const prev = byDate.get(point.date)
    byDate.set(point.date, {
      count: (prev?.count ?? 0) + Math.max(0, point.count),
      tokens: (prev?.tokens ?? 0) + Math.max(0, point.tokens ?? 0),
    })
  }

  const endUtc = Date.UTC(
    anchorDate.getUTCFullYear(),
    anchorDate.getUTCMonth(),
    anchorDate.getUTCDate(),
  )
  const dayMs = 86_400_000
  const count = Math.max(7, totalCells)

  const raw: { date: string; count: number; tokens: number }[] = []
  let peakCount = 0
  let totalCount = 0
  let totalTokens = 0
  let activeDays = 0

  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const date = formatUtcDate(new Date(endUtc - offset * dayMs))
    const hit = byDate.get(date)
    const c = hit?.count ?? 0
    const t = hit?.tokens ?? 0
    if (c > peakCount) peakCount = c
    totalCount += c
    totalTokens += t
    if (c > 0) activeDays += 1
    raw.push({ date, count: c, tokens: t })
  }

  const cells: UsageCalendarCell[] = raw.map((item) => {
    let level: 0 | 1 | 2 | 3 | 4 = 0
    if (item.count > 0 && peakCount > 0) {
      const ratio = item.count / peakCount
      if (ratio >= 0.75) level = 4
      else if (ratio >= 0.5) level = 3
      else if (ratio >= 0.25) level = 2
      else level = 1
    }
    return {
      date: item.date,
      count: item.count,
      tokens: item.tokens,
      level,
    }
  })

  return {
    cells,
    totalCount,
    totalTokens,
    activeDays,
    peakCount,
  }
}

export function createDefaultUsageQuotaSnapshot(): UsageQuotaSnapshot {
  return {
    machines: [
      {
        id: 'local-host',
        name: 'Local DSH Host',
        meta: 'macOS / ACP & Native Providers',
        online: true,
        providers: [
          {
            provider: 'deepseek',
            name: 'DeepSeek Native',
            windows: [
              { label: '5h Rolling Window', usedPercent: 18, resetLabel: 'Resets in 3h 40m' },
              { label: 'Daily Budget', usedPercent: 12, resetLabel: 'Resets 00:00' },
            ],
          },
          {
            provider: 'claude',
            name: 'Claude Code (ACP)',
            windows: [
              { label: '5h Session Quota', usedPercent: 42, resetLabel: 'Resets in 2h 15m' },
              { label: '7d Weekly Quota', usedPercent: 28, resetLabel: 'Resets Mon' },
            ],
          },
          {
            provider: 'codex',
            name: 'Codex (ACP)',
            windows: [
              { label: '5h Session Quota', usedPercent: 25, resetLabel: 'Resets in 4h 05m' },
            ],
          },
        ],
      },
    ],
    daily: [],
    updatedAt: Date.now(),
  }
}

export function readStoredUsageQuotaSnapshot(): UsageQuotaSnapshot {
  try {
    const raw = globalThis.localStorage?.getItem(USAGE_QUOTA_STORAGE_KEY)
    if (!raw) return createDefaultUsageQuotaSnapshot()
    const parsed = JSON.parse(raw) as Partial<UsageQuotaSnapshot>
    if (!Array.isArray(parsed.machines) || !Array.isArray(parsed.daily)) {
      return createDefaultUsageQuotaSnapshot()
    }
    return {
      machines: parsed.machines,
      daily: parsed.daily,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    }
  } catch {
    return createDefaultUsageQuotaSnapshot()
  }
}

export function saveStoredUsageQuotaSnapshot(snapshot: UsageQuotaSnapshot): void {
  try {
    globalThis.localStorage?.setItem(USAGE_QUOTA_STORAGE_KEY, JSON.stringify(snapshot))
  } catch {
    // Ignore storage quota errors in restricted environments.
  }
}
