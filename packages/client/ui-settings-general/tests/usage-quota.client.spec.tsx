// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import {
  buildUsageCalendarGrid,
  quotaBarTone,
  USAGE_CALENDAR_CELLS,
  USAGE_QUOTA_EVENT,
  USAGE_QUOTA_STORAGE_KEY,
  type UsageQuotaSnapshot,
} from '../src/client/usage-quota-model.ts'
import { UsageQuotaSection } from '../src/client/UsageQuotaSection.tsx'

afterEach(() => {
  cleanup()
  localStorage.removeItem(USAGE_QUOTA_STORAGE_KEY)
})

describe('Lody-inspired UsageQuotaSection & 53x7 calendar', () => {
  it('computes 371-cell calendar grid, intensity levels, and quota bar tones', () => {
    const anchor = new Date(Date.UTC(2026, 11, 25))
    const grid = buildUsageCalendarGrid(
      [
        { date: '2026-12-25', count: 20, tokens: 40000 },
        { date: '2026-12-24', count: 10, tokens: 20000 },
        { date: '2026-12-23', count: 2, tokens: 4000 },
      ],
      USAGE_CALENDAR_CELLS,
      anchor,
    )

    expect(grid.cells).toHaveLength(371)
    expect(grid.totalCount).toBe(32)
    expect(grid.activeDays).toBe(3)
    expect(grid.peakCount).toBe(20)
    expect(grid.cells[grid.cells.length - 1]!.level).toBe(4)
    expect(grid.cells[grid.cells.length - 2]!.level).toBe(3)
    expect(grid.cells[grid.cells.length - 3]!.level).toBe(1)

    expect(quotaBarTone(40)).toBe('ok')
    expect(quotaBarTone(75)).toBe('warn')
    expect(quotaBarTone(95)).toBe('danger')
  })

  it('renders default quota cards and updates live on dsh:usage-quota-update event', () => {
    const t = ((key: string) => (key === 'title' ? '设置' : key)) as never
    const { container } = render(<UsageQuotaSection {...({ t } as never)} />)

    expect(screen.getByText('用量与配额')).toBeTruthy()
    expect(screen.getByText('Local DSH Host')).toBeTruthy()
    expect(screen.getByText('Claude Code (ACP)')).toBeTruthy()
    expect(container.querySelectorAll('[data-usage-level]').length).toBe(371)

    const liveSnapshot: UsageQuotaSnapshot = {
      machines: [
        {
          id: 'studio-mac',
          name: 'Mac Studio M4',
          meta: 'Remote ACP Hub',
          online: true,
          providers: [
            {
              provider: 'codex',
              name: 'Codex Pro',
              windows: [{ label: '5h Window', usedPercent: 82, resetLabel: 'Resets in 1h' }],
            },
          ],
        },
      ],
      daily: [{ date: new Date().toISOString().slice(0, 10), count: 14 }],
      updatedAt: Date.now(),
    }

    act(() => {
      window.dispatchEvent(new CustomEvent(USAGE_QUOTA_EVENT, { detail: liveSnapshot }))
    })

    expect(screen.getByText('Mac Studio M4')).toBeTruthy()
    expect(screen.getByText('82%')).toBeTruthy()
    expect(container.querySelector('[data-usage-total-turns]')?.textContent).toBe('14')
  })
})
