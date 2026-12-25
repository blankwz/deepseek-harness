/**
 * Lody-inspired Turn-Level Diff Store and Line-Level Review Comment Chips.
 * Tracks per-turn file changes (instead of only a single dirty git worktree)
 * and lets users attach line-level review comments that serialize into
 * structured reference prompts for targeted Agent fixes.
 */

export type FileChangeKind = 'added' | 'modified' | 'deleted' | 'renamed'

export interface TurnFileDiffEntry {
  readonly path: string
  readonly kind: FileChangeKind
  readonly additions: number
  readonly deletions: number
  readonly beforeHash?: string
  readonly afterHash?: string
  readonly patch?: string
}

export interface TurnDiffRecord {
  readonly turnIndex: number
  readonly recordedAt: number
  readonly summary?: string
  readonly files: readonly TurnFileDiffEntry[]
}

export interface TurnDiffSummary {
  readonly turnIndex: number
  readonly fileCount: number
  readonly totalAdditions: number
  readonly totalDeletions: number
}

export interface TurnRollbackStep {
  readonly path: string
  readonly action: 'restore' | 'delete' | 'recreate'
  readonly targetHash?: string
}

export type ReviewCommentSeverity = 'blocker' | 'warning' | 'suggestion'

export interface ReviewCommentChip {
  readonly id: string
  readonly path: string
  readonly startLine: number
  readonly endLine: number
  readonly body: string
  readonly severity: ReviewCommentSeverity
  readonly turnIndex?: number
  readonly resolved: boolean
  readonly createdAt: number
}

/** Stores per-turn file diff records and computes selective rollback plans. */
export class TurnDiffStore {
  private readonly byTurn = new Map<number, TurnDiffRecord>()

  /** Record or replace the diff snapshot for one agent turn. */
  recordTurnDiff(record: TurnDiffRecord): void {
    this.byTurn.set(record.turnIndex, {
      ...record,
      files: [...record.files],
    })
  }

  /** Retrieve the diff snapshot for a specific turn. */
  getTurnDiff(turnIndex: number): TurnDiffRecord | undefined {
    return this.byTurn.get(turnIndex)
  }

  /** Return all recorded turn diffs ordered by ascending turn index. */
  listTurns(): readonly TurnDiffRecord[] {
    return Array.from(this.byTurn.values()).sort((a, b) => a.turnIndex - b.turnIndex)
  }

  /** Summarize file count and line delta for one turn. */
  summarizeTurn(turnIndex: number): TurnDiffSummary | undefined {
    const record = this.byTurn.get(turnIndex)
    if (record === undefined) return undefined
    let totalAdditions = 0
    let totalDeletions = 0
    for (const file of record.files) {
      totalAdditions += Math.max(0, file.additions)
      totalDeletions += Math.max(0, file.deletions)
    }
    return {
      turnIndex,
      fileCount: record.files.length,
      totalAdditions,
      totalDeletions,
    }
  }

  /**
   * Produce a deterministic rollback plan for undoing a single turn's file changes.
   * Optionally restrict to a subset of file paths.
   */
  buildRollbackPlan(turnIndex: number, paths?: readonly string[]): readonly TurnRollbackStep[] {
    const record = this.byTurn.get(turnIndex)
    if (record === undefined) return []
    const filterSet = paths === undefined ? undefined : new Set(paths)
    const steps: TurnRollbackStep[] = []
    for (const file of record.files) {
      if (filterSet !== undefined && !filterSet.has(file.path)) continue
      if (file.kind === 'added') {
        steps.push({ path: file.path, action: 'delete' })
      } else if (file.kind === 'deleted') {
        steps.push({
          path: file.path,
          action: 'recreate',
          ...(file.beforeHash === undefined ? {} : { targetHash: file.beforeHash }),
        })
      } else {
        steps.push({
          path: file.path,
          action: 'restore',
          ...(file.beforeHash === undefined ? {} : { targetHash: file.beforeHash }),
        })
      }
    }
    return steps
  }
}

/** Manages line-level code review comment chips and serializes them for Agent prompts. */
export class ReviewCommentStore {
  private comments: ReviewCommentChip[] = []
  private seq = 0

  addComment(input: {
    readonly path: string
    readonly startLine: number
    readonly endLine?: number
    readonly body: string
    readonly severity?: ReviewCommentSeverity
    readonly turnIndex?: number
  }): ReviewCommentChip {
    this.seq += 1
    const start = Math.max(1, Math.floor(input.startLine))
    const end = Math.max(start, Math.floor(input.endLine ?? start))
    const chip: ReviewCommentChip = {
      id: `rc-${String(this.seq)}`,
      path: input.path.trim(),
      startLine: start,
      endLine: end,
      body: input.body.trim(),
      severity: input.severity ?? 'suggestion',
      ...(input.turnIndex === undefined ? {} : { turnIndex: input.turnIndex }),
      resolved: false,
      createdAt: Date.now(),
    }
    this.comments.push(chip)
    return chip
  }

  resolveComment(id: string, resolved = true): boolean {
    const idx = this.comments.findIndex(item => item.id === id)
    if (idx === -1) return false
    this.comments[idx] = { ...this.comments[idx]!, resolved }
    return true
  }

  removeComment(id: string): boolean {
    const before = this.comments.length
    this.comments = this.comments.filter(item => item.id !== id)
    return this.comments.length !== before
  }

  listOpenComments(path?: string): readonly ReviewCommentChip[] {
    return this.comments.filter(item => !item.resolved && (path === undefined || item.path === path))
  }

  /** Format open review comments into a structured prompt block for the Agent. */
  formatPromptReference(path?: string): string {
    const open = this.listOpenComments(path)
    if (open.length === 0) return ''
    const lines = ['Please address the following line-level code review comments:']
    for (const item of open) {
      const range = item.startLine === item.endLine
        ? `L${String(item.startLine)}`
        : `L${String(item.startLine)}-L${String(item.endLine)}`
      lines.push(`- [${item.severity.toUpperCase()}] ${item.path}:${range} - ${item.body}`)
    }
    return lines.join('\n')
  }
}
