/**
 * Lody-inspired Usage & Quota settings page:
 * - Machine & Provider rolling quota cards with color-coded progress bars
 * - 53x7 contribution-style Usage Calendar heatmap with KPI summary
 * - Live updates via `dsh:usage-quota-update` window events
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  buildUsageCalendarGrid,
  clampQuotaPercent,
  HEATMAP_COLUMN_TEMPLATE,
  HEATMAP_MIN_TRACK_WIDTH,
  quotaBarTone,
  readStoredUsageQuotaSnapshot,
  saveStoredUsageQuotaSnapshot,
  USAGE_QUOTA_EVENT,
  type QuotaMachineCardData,
  type UsageQuotaSnapshot,
} from './usage-quota-model.ts'
import css from './UsageQuotaSection.module.css'

export interface QuotaCardProps {
  readonly machine: QuotaMachineCardData
}

export function QuotaCard({ machine }: QuotaCardProps): ReactNode {
  return (
    <section className={css.machineCard} data-quota-machine={machine.id}>
      <div className={css.machineHeader}>
        <div className={css.machineTitleRow}>
          <span
            className={`${css.dot} ${machine.online === false ? css.dotOffline : ''}`.trim()}
            aria-hidden="true"
          />
          <span className={css.machineName}>{machine.name}</span>
          {machine.ownerLabel && <span className={css.providerTag}>{machine.ownerLabel}</span>}
        </div>
        <span className={css.machineMeta}>{machine.meta}</span>
      </div>

      <div className={css.providersGrid}>
        {machine.providers.map((provider) => (
          <div key={`${machine.id}-${provider.provider}-${provider.name}`} className={css.providerBox}>
            <div className={css.providerHead}>
              <span>{provider.name}</span>
              <span className={css.providerTag}>{provider.provider}</span>
            </div>
            {provider.windows.map((win) => {
              const pct = clampQuotaPercent(win.usedPercent)
              const tone = quotaBarTone(pct)
              const fillClass = tone === 'danger'
                ? css.barFillDanger
                : tone === 'warn'
                  ? css.barFillWarn
                  : css.barFillOk
              return (
                <div key={win.label} className={css.windowRow}>
                  <div className={css.windowTop}>
                    <span>{win.label}</span>
                    <span>{pct}%</span>
                  </div>
                  <div className={css.barTrack}>
                    <div className={fillClass} style={{ width: `${String(pct)}%` }} />
                  </div>
                  <span className={css.windowReset}>{win.resetLabel}</span>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </section>
  )
}

export type UsageQuotaSectionProps =
  PropsRuntime<'settings.section'> &
  PropsLocale<'settings'>

export function UsageQuotaSection({ t }: UsageQuotaSectionProps): ReactNode {
  const isZh = t('title') === '设置'
  const [snapshot, setSnapshot] = useState<UsageQuotaSnapshot>(() => readStoredUsageQuotaSnapshot())

  useEffect(() => {
    const onUpdate = (event: Event): void => {
      const detail = (event as CustomEvent<UsageQuotaSnapshot>).detail
      if (detail && Array.isArray(detail.machines) && Array.isArray(detail.daily)) {
        setSnapshot(detail)
        saveStoredUsageQuotaSnapshot(detail)
      }
    }
    window.addEventListener(USAGE_QUOTA_EVENT, onUpdate)
    return () => { window.removeEventListener(USAGE_QUOTA_EVENT, onUpdate) }
  }, [])

  const calendar = useMemo(() => buildUsageCalendarGrid(snapshot.daily), [snapshot.daily])

  return (
    <div className={css.sectionPage} data-usage-quota-section>
      <div className={css.header}>
        <div className={css.heading}>
          <h2 className={css.title}>{isZh ? '用量与配额' : 'Usage & Quota'}</h2>
          <p className={css.lead}>
            {isZh
              ? '查看各模型供应商滚动窗口配额余量，以及 53 周交互式用量日历热力图。'
              : 'Monitor rolling provider quota windows and a 53-week activity heatmap calendar.'}
          </p>
        </div>
      </div>

      {snapshot.machines.map(machine => (
        <QuotaCard key={machine.id} machine={machine} />
      ))}

      <section className={css.calendarCard} data-usage-calendar>
        <div className={css.machineHeader}>
          <span className={css.machineName}>{isZh ? '用量日历视图（近 53 周）' : 'Usage Calendar (53 Weeks)'}</span>
          <span className={css.machineMeta}>
            {isZh ? `共 ${String(calendar.cells.length)} 天` : `${String(calendar.cells.length)} days`}
          </span>
        </div>

        <div className={css.kpiRow}>
          <div className={css.kpiItem}>
            <span className={css.kpiLabel}>{isZh ? '总轮次' : 'Total Turns'}</span>
            <span className={css.kpiValue} data-usage-total-turns>{calendar.totalCount}</span>
          </div>
          <div className={css.kpiItem}>
            <span className={css.kpiLabel}>{isZh ? '活跃天数' : 'Active Days'}</span>
            <span className={css.kpiValue} data-usage-active-days>{calendar.activeDays}</span>
          </div>
          <div className={css.kpiItem}>
            <span className={css.kpiLabel}>{isZh ? '单日峰值' : 'Peak Day'}</span>
            <span className={css.kpiValue} data-usage-peak-day>{calendar.peakCount}</span>
          </div>
        </div>

        <div className={css.heatmapScroller}>
          <div
            className={css.heatmapGrid}
            style={{
              gridTemplateColumns: HEATMAP_COLUMN_TEMPLATE,
              minWidth: `${String(HEATMAP_MIN_TRACK_WIDTH)}px`,
            }}
          >
            {calendar.cells.map(cell => {
              const levelClass = cell.level === 4
                ? css.level4
                : cell.level === 3
                  ? css.level3
                  : cell.level === 2
                    ? css.level2
                    : cell.level === 1
                      ? css.level1
                      : ''
              return (
                <div
                  key={cell.date}
                  className={`${css.cell} ${levelClass}`.trim()}
                  data-usage-level={cell.level}
                  title={`${cell.date}: ${String(cell.count)}`}
                />
              )
            })}
          </div>
        </div>
      </section>
    </div>
  )
}
