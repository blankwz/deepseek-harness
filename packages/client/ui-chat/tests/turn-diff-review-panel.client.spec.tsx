// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TurnDiffReviewPanel } from '../src/client/chat/TurnDiffReviewPanel.tsx'

describe('TurnDiffReviewPanel', () => {
  it('renders per-turn file deltas, triggers selective rollback, and sends line-level review comments', () => {
    const onRollback = vi.fn()
    const onSendReviewPrompt = vi.fn()

    render(
      <TurnDiffReviewPanel
        record={{
          turnIndex: 3,
          recordedAt: 1000,
          files: [
            { path: 'src/router.ts', kind: 'modified', additions: 14, deletions: 3, beforeHash: 'abc' },
          ],
        }}
        onRollback={onRollback}
        onSendReviewPrompt={onSendReviewPrompt}
      />,
    )

    expect(screen.getByText('Turn #3 Diff Review')).toBeTruthy()
    expect(screen.getByText('1 files (+14 / -3)')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Revert' }))
    expect(onRollback).toHaveBeenCalledWith([{ path: 'src/router.ts', action: 'restore', targetHash: 'abc' }])

    fireEvent.change(screen.getByPlaceholderText('Add a line-level review comment...'), {
      target: { value: 'Guard against missing route params.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add Review Chip' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 Comments' }))

    expect(onSendReviewPrompt).toHaveBeenCalledWith(expect.stringContaining('src/router.ts:L1 - Guard against missing route params.'))
  })
})
