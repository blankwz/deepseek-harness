// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { resolveInboxItems, summarizeInboxItems, type InboxSourceRegistration } from '../src/client/global-inbox.ts'
import { GlobalInboxBar } from '../src/client/GlobalInboxBar.tsx'

afterEach(() => { cleanup() })

describe('Global Attention Inbox model & bar', () => {
  it('supersedes coarse sources, deduplicates by priority, and sorts actions before notices', () => {
    const sources: InboxSourceRegistration[] = [
      {
        sourceId: 'coarse',
        items: [
          {
            id: 'coarse-1',
            dedupeKey: 'perm:s1',
            urgency: 'action',
            category: 'permission',
            title: 'Coarse permission',
            timestamp: 100,
          },
          {
            id: 'notice-1',
            urgency: 'notice',
            category: 'completed',
            title: 'Build finished',
            timestamp: 300,
          },
        ],
      },
      {
        sourceId: 'rich',
        replacesDedupeKeys: ['perm:s1'],
        items: [
          {
            id: 'rich-1',
            dedupeKey: 'perm:s1',
            urgency: 'action',
            category: 'permission',
            title: 'Approve git push in s1',
            timestamp: 200,
            isCurrentContext: true,
          },
        ],
      },
    ]

    const resolved = resolveInboxItems(sources)
    expect(resolved.map(i => i.id)).toEqual(['rich-1', 'notice-1'])
    const summary = summarizeInboxItems(resolved)
    expect(summary.actionCount).toBe(1)
    expect(summary.noticeCount).toBe(1)
  })

  it('renders action count badge, filters by category, and invokes open/dismiss callbacks', () => {
    const onSelect = vi.fn()
    const onDismiss = vi.fn()
    const sources: InboxSourceRegistration[] = [
      {
        sourceId: 'main',
        items: [
          {
            id: 'a1',
            urgency: 'action',
            category: 'permission',
            title: 'Run shell command',
            subtitle: 'session-alpha',
            timestamp: 500,
          },
          {
            id: 'n1',
            urgency: 'notice',
            category: 'completed',
            title: 'Tests passed',
            timestamp: 400,
          },
        ],
      },
    ]

    render(
      <GlobalInboxBar
        sources={sources}
        locale="en"
        onSelectItem={onSelect}
        onDismissItem={onDismiss}
      />,
    )

    expect(screen.getByText('1')).toBeTruthy()
    expect(screen.getByText('Run shell command')).toBeTruthy()
    expect(screen.getByText('Tests passed')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Permissions' }))
    expect(screen.getByText('Run shell command')).toBeTruthy()
    expect(screen.queryByText('Tests passed')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(onSelect).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onDismiss).toHaveBeenCalledWith('a1')
  })
})
