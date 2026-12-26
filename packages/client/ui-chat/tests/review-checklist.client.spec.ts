import { describe, expect, it } from 'vitest'
import {
  buildReviewFileTree,
  collectChecklistFiles,
  collectTreeSnippetIds,
  computeReviewProgress,
  getSnippetsCheckState,
  toggleSnippetsReviewed,
} from '../src/client/model/review-checklist.ts'

describe('Lody-inspired derived Code Review Checklist tree', () => {
  it('merges files across groups, collapses single-child dirs, and derives tri-state checkboxes', () => {
    const files = collectChecklistFiles([
      {
        blocks: [
          { id: 'b1', path: 'packages/client/ui-chat/src/a.ts' },
          { id: 'b2', path: 'packages/client/ui-chat/src/b.ts' },
        ],
      },
      {
        blocks: [
          { id: 'b3', path: 'packages/client/ui-chat/src/a.ts' },
          { id: 'b1', path: 'packages/client/ui-chat/src/a.ts' },
        ],
      },
    ])

    expect(files).toHaveLength(2)
    expect(files[0]!.snippetIds).toEqual(['b1', 'b3'])

    const tree = buildReviewFileTree(files)
    expect(tree).toHaveLength(1)
    expect(tree[0]!.type).toBe('dir')
    expect(tree[0]!.name).toBe('packages/client/ui-chat/src')

    const allDirIds = collectTreeSnippetIds(tree[0]!)
    expect(allDirIds).toEqual(['b1', 'b3', 'b2'])

    let reviewed = new Set<string>()
    expect(getSnippetsCheckState(allDirIds, reviewed)).toBe('unchecked')

    reviewed = toggleSnippetsReviewed(reviewed, ['b1'])
    expect(getSnippetsCheckState(files[0]!.snippetIds, reviewed)).toBe('indeterminate')
    expect(getSnippetsCheckState(allDirIds, reviewed)).toBe('indeterminate')
    expect(computeReviewProgress(files, reviewed)).toEqual({
      reviewedCount: 1,
      totalCount: 3,
      percent: 33,
    })

    reviewed = toggleSnippetsReviewed(reviewed, allDirIds)
    expect(getSnippetsCheckState(allDirIds, reviewed)).toBe('checked')
    expect(computeReviewProgress(files, reviewed).percent).toBe(100)

    // Toggling an all-checked folder unchecks all its snippets
    reviewed = toggleSnippetsReviewed(reviewed, allDirIds)
    expect(getSnippetsCheckState(allDirIds, reviewed)).toBe('unchecked')
  })
})
