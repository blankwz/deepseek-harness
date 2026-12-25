import { describe, expect, it } from 'vitest'
import {
  buildSessionHoverSummary,
  filterAndSortSidebarSessions,
  type SidebarSessionMeta,
} from '../src/client/session-filter.ts'

describe('session-filter', () => {
  const sessions: readonly SidebarSessionMeta[] = [
    { id: 's1', title: 'Old Pinned', status: 'idle', pinned: true, modelId: 'gpt-5.4', updatedAt: 100 },
    { id: 's2', title: 'Active Fix', status: 'running', modelId: 'claude-sonnet-4-6', branch: 'fix/auth', additions: 24, deletions: 6, updatedAt: 300 },
    { id: 's3', title: 'Broken Build', status: 'error', modelId: 'deepseek-reasoner', updatedAt: 200 },
  ]

  it('sorts pinned sessions first and filters by status and query', () => {
    const all = filterAndSortSidebarSessions(sessions)
    expect(all.map(item => item.id)).toEqual(['s1', 's2', 's3'])

    const runningAuth = filterAndSortSidebarSessions(sessions, {
      statuses: ['running'],
      query: 'auth',
    })
    expect(runningAuth.map(item => item.id)).toEqual(['s2'])
  })

  it('builds localized hover summaries with branch and diff delta', () => {
    const summary = buildSessionHoverSummary(sessions[1]!, 'zh')
    expect(summary.statusLabel).toBe('运行中')
    expect(summary.modelLabel).toBe('claude-sonnet-4-6')
    expect(summary.branchLabel).toBe('fix/auth')
    expect(summary.diffLabel).toBe('+24 / -6')
  })
})
