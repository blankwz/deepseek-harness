import { describe, expect, it } from 'vitest'
import { ReviewCommentStore, TurnDiffStore } from '../src/client/model/turn-diff-review.ts'

describe('turn-diff-review', () => {
  it('tracks per-turn diffs, summarizes deltas, and builds selective rollback plans', () => {
    const store = new TurnDiffStore()
    store.recordTurnDiff({
      turnIndex: 2,
      recordedAt: 1000,
      files: [
        { path: 'src/a.ts', kind: 'modified', additions: 12, deletions: 4, beforeHash: 'h1', afterHash: 'h2' },
        { path: 'src/new.ts', kind: 'added', additions: 30, deletions: 0, afterHash: 'h3' },
        { path: 'src/old.ts', kind: 'deleted', additions: 0, deletions: 18, beforeHash: 'h0' },
      ],
    })

    expect(store.summarizeTurn(2)).toEqual({
      turnIndex: 2,
      fileCount: 3,
      totalAdditions: 42,
      totalDeletions: 22,
    })

    expect(store.buildRollbackPlan(2)).toEqual([
      { path: 'src/a.ts', action: 'restore', targetHash: 'h1' },
      { path: 'src/new.ts', action: 'delete' },
      { path: 'src/old.ts', action: 'recreate', targetHash: 'h0' },
    ])

    expect(store.buildRollbackPlan(2, ['src/new.ts'])).toEqual([
      { path: 'src/new.ts', action: 'delete' },
    ])
  })

  it('serializes open line-level review comment chips into an agent prompt', () => {
    const comments = new ReviewCommentStore()
    const c1 = comments.addComment({
      path: 'src/auth.ts',
      startLine: 42,
      endLine: 48,
      body: 'Validate token expiration before trusting claims.',
      severity: 'blocker',
    })
    const c2 = comments.addComment({
      path: 'src/auth.ts',
      startLine: 90,
      body: 'Rename helper for clarity.',
      severity: 'suggestion',
    })
    comments.resolveComment(c2.id, true)

    expect(comments.listOpenComments()).toHaveLength(1)
    const prompt = comments.formatPromptReference()
    expect(prompt).toContain('[BLOCKER] src/auth.ts:L42-L48')
    expect(prompt).toContain('Validate token expiration')
    expect(prompt).not.toContain('Rename helper')
    expect(comments.removeComment(c1.id)).toBe(true)
    expect(comments.formatPromptReference()).toBe('')
  })
})
