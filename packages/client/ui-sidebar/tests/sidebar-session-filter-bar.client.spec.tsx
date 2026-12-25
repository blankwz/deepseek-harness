// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SessionHoverCard, SidebarSessionFilterBar } from '../src/client/SidebarSessionFilterBar.tsx'

describe('SidebarSessionFilterBar & SessionHoverCard', () => {
  it('emits filter updates and renders localized hover summary metadata', () => {
    const onChange = vi.fn()
    render(
      <>
        <SidebarSessionFilterBar value={{ query: '' }} onChange={onChange} locale="zh" />
        <SessionHoverCard
          locale="zh"
          session={{
            id: 's-1',
            title: 'Refactor Auth',
            status: 'running',
            modelId: 'gpt-5.4',
            branch: 'feat/auth',
            additions: 18,
            deletions: 5,
            updatedAt: 1000,
          }}
        />
      </>,
    )

    fireEvent.click(screen.getByRole('button', { name: '仅置顶' }))
    expect(onChange).toHaveBeenCalledWith({ query: '', pinnedOnly: true })

    expect(screen.getByText('Refactor Auth')).toBeTruthy()
    expect(screen.getByText('gpt-5.4')).toBeTruthy()
    expect(screen.getByText('feat/auth')).toBeTruthy()
    expect(screen.getByText('+18 / -5')).toBeTruthy()
  })
})
