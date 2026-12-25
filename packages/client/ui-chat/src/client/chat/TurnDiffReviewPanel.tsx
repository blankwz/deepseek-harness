/**
 * Interactive Turn-Level Diff & Line-Level Review Comment panel.
 * Displays per-turn changed files, selective rollback action, and line-level
 * review comment chips exportable directly into an Agent fix prompt.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  ReviewCommentStore,
  TurnDiffStore,
  type ReviewCommentChip,
  type ReviewCommentSeverity,
  type TurnDiffRecord,
  type TurnRollbackStep,
} from '../model/turn-diff-review.ts'
import css from './TurnDiffReviewPanel.module.css'

export interface TurnDiffReviewPanelProps {
  readonly record: TurnDiffRecord
  readonly onRollback?: (steps: readonly TurnRollbackStep[]) => void
  readonly onSendReviewPrompt?: (prompt: string) => void
}

export function TurnDiffReviewPanel({
  record,
  onRollback,
  onSendReviewPrompt,
}: TurnDiffReviewPanelProps): ReactNode {
  const diffStore = useMemo(() => {
    const store = new TurnDiffStore()
    store.recordTurnDiff(record)
    return store
  }, [record])
  const commentStore = useMemo(() => new ReviewCommentStore(), [record.turnIndex])

  const summary = diffStore.summarizeTurn(record.turnIndex)
  const [selectedPath, setSelectedPath] = useState(record.files[0]?.path ?? '')
  const [startLine, setStartLine] = useState('1')
  const [endLine, setEndLine] = useState('1')
  const [severity, setSeverity] = useState<ReviewCommentSeverity>('suggestion')
  const [body, setBody] = useState('')
  const [comments, setComments] = useState<readonly ReviewCommentChip[]>([])
  const [copied, setCopied] = useState(false)

  const refreshComments = useCallback(() => {
    setComments(commentStore.listOpenComments())
  }, [commentStore])

  const handleAddComment = useCallback(() => {
    if (selectedPath.trim().length === 0 || body.trim().length === 0) return
    commentStore.addComment({
      path: selectedPath,
      startLine: Number(startLine) || 1,
      endLine: Number(endLine) || Number(startLine) || 1,
      severity,
      body,
      turnIndex: record.turnIndex,
    })
    setBody('')
    refreshComments()
  }, [commentStore, selectedPath, startLine, endLine, severity, body, record.turnIndex, refreshComments])

  const handleRemoveComment = useCallback((id: string) => {
    commentStore.removeComment(id)
    refreshComments()
  }, [commentStore, refreshComments])

  const handleExportReview = useCallback(async () => {
    const prompt = commentStore.formatPromptReference()
    if (prompt.length === 0) return
    if (onSendReviewPrompt !== undefined) {
      onSendReviewPrompt(prompt)
      return
    }
    try {
      await writeClipboard(prompt)
      setCopied(true)
      window.setTimeout(() => { setCopied(false) }, 1800)
    } catch {
      // Ignore clipboard error.
    }
  }, [commentStore, onSendReviewPrompt])

  return (
    <section className={css.panel} data-turn-diff-review={String(record.turnIndex)}>
      <div className={css.header}>
        <div className={css.title}>Turn #{record.turnIndex} Diff Review</div>
        <div className={css.meta}>
          {summary ? `${String(summary.fileCount)} files (+${String(summary.totalAdditions)} / -${String(summary.totalDeletions)})` : '0 files'}
        </div>
      </div>

      <div className={css.fileList}>
        {record.files.map(file => (
          <div key={file.path} className={css.fileRow}>
            <span className={css.filePath}>{file.path}</span>
            <span className={css.stats}>
              <span>{file.kind}</span>
              <span className={css.add}>+{file.additions}</span>
              <span className={css.del}>-{file.deletions}</span>
              {onRollback !== undefined && (
                <button
                  type="button"
                  className={css.btn}
                  onClick={() => { onRollback(diffStore.buildRollbackPlan(record.turnIndex, [file.path])) }}
                >
                  Revert
                </button>
              )}
            </span>
          </div>
        ))}
      </div>

      <div className={css.form}>
        <div className={css.formRow}>
          <input
            className={css.input}
            value={selectedPath}
            placeholder="File path"
            aria-label="Review file path"
            onChange={(e) => { setSelectedPath(e.target.value) }}
          />
          <input
            className={css.lineInput}
            type="number"
            min={1}
            value={startLine}
            aria-label="Start line"
            onChange={(e) => { setStartLine(e.target.value) }}
          />
          <input
            className={css.lineInput}
            type="number"
            min={1}
            value={endLine}
            aria-label="End line"
            onChange={(e) => { setEndLine(e.target.value) }}
          />
          <select
            className={css.select}
            value={severity}
            aria-label="Comment severity"
            onChange={(e) => { setSeverity(e.target.value as ReviewCommentSeverity) }}
          >
            <option value="blocker">blocker</option>
            <option value="warning">warning</option>
            <option value="suggestion">suggestion</option>
          </select>
        </div>
        <textarea
          className={css.textarea}
          value={body}
          placeholder="Add a line-level review comment..."
          onChange={(e) => { setBody(e.target.value) }}
        />
        <div className={css.actions}>
          <button type="button" className={css.btn} onClick={handleAddComment}>
            Add Review Chip
          </button>
          {comments.length > 0 && (
            <button type="button" className={css.btn} onClick={() => { void handleExportReview() }}>
              {copied ? 'Copied' : `Send ${String(comments.length)} Comments`}
            </button>
          )}
        </div>
      </div>

      {comments.length > 0 && (
        <div className={css.commentList}>
          {comments.map(chip => (
            <div key={chip.id} className={css.commentChip}>
              <span>
                [{chip.severity.toUpperCase()}] {chip.path}:L{chip.startLine}
                {chip.endLine > chip.startLine ? `-L${String(chip.endLine)}` : ''} - {chip.body}
              </span>
              <button type="button" className={css.btn} onClick={() => { handleRemoveComment(chip.id) }}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
