/** Streamlined slide-over detail drawer with clickable Model/Bot AssigneePicker (zero emojis). */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { ActionCardRecord, AssigneeCatalog, TaskAuditEntry, TaskComment, TaskView } from '../types.ts'
import { AssigneePicker, type AssigneeSelection } from './AssigneePicker.tsx'
import type { TaskBoardLocaleKey } from './locales.ts'
import styles from './TaskBoardPage.module.css'

export interface TaskDrawerProps {
  taskId: string | null
  allTasks: readonly TaskView[]
  pendingActions?: readonly ActionCardRecord[]
  catalog: AssigneeCatalog
  t: Record<TaskBoardLocaleKey, string>
  onClose: () => void
  onMutated: () => Promise<void>
  onDispatchTask: (task: TaskView) => void
  onOpenActionInbox?: () => void
}

interface TaskDetailPayload {
  task: TaskView
  comments: TaskComment[]
  audit: TaskAuditEntry[]
}

function CloseIcon(): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3 3L11 11M11 3L3 11" />
    </svg>
  )
}

export function TaskDrawer({
  taskId,
  allTasks,
  pendingActions = [],
  catalog,
  t,
  onClose,
  onMutated,
  onDispatchTask,
  onOpenActionInbox,
}: TaskDrawerProps): ReactNode {
  const [detail, setDetail] = useState<TaskDetailPayload | null>(null)
  const [error, setError] = useState<string>('')
  const [reviewNote, setReviewNote] = useState<string>('')
  const [commentText, setCommentText] = useState<string>('')
  const [selectedDep, setSelectedDep] = useState<string>('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)

  const loadDetail = useCallback(async (id: string) => {
    try {
      setError('')
      const res = await fetch(`/api/task-board/tasks/${encodeURIComponent(id)}/details`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to load task details')
      setDetail(data as TaskDetailPayload)
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    if (!taskId) {
      setDetail(null)
      setConfirmDelete(false)
      return
    }
    setConfirmDelete(false)
    void loadDetail(taskId)
  }, [taskId, loadDetail])

  useEffect(() => {
    if (!taskId) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [taskId, onClose])

  const handleAssign = useCallback(async (sel: AssigneeSelection) => {
    if (!detail) return
    const currentTask = detail.task
    setBusy(true)
    setError('')
    try {
      const res = await fetch(`/api/task-board/tasks/${encodeURIComponent(currentTask.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          assigneeType: sel.assigneeType,
          assigneeId: sel.assigneeId,
          assigneeLabel: sel.assigneeLabel,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Failed to update assignee')
      const updated = body.task as TaskView
      await onMutated()
      await loadDetail(currentTask.id)
      if (sel.autoDispatch && sel.assigneeType !== 'unassigned' && updated.isReady) {
        onDispatchTask(updated)
      }
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    finally {
      setBusy(false)
    }
  }, [detail, loadDetail, onDispatchTask, onMutated])

  if (!taskId || !detail) return null

  const { task, comments, audit } = detail
  const candidateDeps = allTasks.filter(c => c.id !== task.id && !task.blockedBy.includes(c.id))

  const runAction = async (fn: () => Promise<Response>) => {
    setBusy(true)
    setError('')
    try {
      const res = await fn()
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Action failed')
      await onMutated()
      await loadDetail(task.id)
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}`, { method: 'DELETE' })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || 'Failed to delete task')
      }
      await onMutated()
      onClose()
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    finally {
      setBusy(false)
    }
  }

  return (
    <div
      className={styles.drawerBackdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className={styles.drawer}>
        <div className={styles.modalHeader}>
          <div>
            <div className={styles.cardMeta} style={{ marginBottom: 2 }}>
              <span className={styles.cardId}>{`${task.id} · ${task.status.toUpperCase()}`}</span>
            </div>
            <h3 className={styles.modalTitle}>{task.title}</h3>
          </div>
          <button type="button" className={styles.iconCloseBtn} onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <div className={styles.drawerBody}>
          {error && <div className={`${styles.banner} ${styles.bannerError}`}>{error}</div>}

          {pendingActions.length > 0 && (
            <div
              className={styles.sectionBox}
              style={{
                borderLeft: '3px solid #f59e0b',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <div style={{ minWidth: 0, fontSize: 12 }}>
                <div style={{ fontWeight: 600 }}>
                  {`${t.viewReview} (${pendingActions.length})`}
                </div>
                <div style={{ color: 'var(--dsw-alias-label-caption)', marginTop: 2 }}>
                  {pendingActions.map(a => `${a.id}: ${a.title}`).join(' / ')}
                </div>
              </div>
              {onOpenActionInbox && (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSmall} ${styles.btnPrimary}`}
                  onClick={() => {
                    onClose()
                    onOpenActionInbox()
                  }}
                >
                  {t.viewReview}
                </button>
              )}
            </div>
          )}

          {/* Assignee & Minimal Action Bar */}
          <div className={styles.actions}>
            <AssigneePicker
              assigneeType={task.assigneeType}
              assigneeId={task.assigneeId}
              assigneeLabel={task.assigneeLabel || task.assignee}
              catalog={catalog}
              t={t}
              defaultAutoDispatch={task.isReady}
              onSelect={handleAssign}
            />
            {task.isReady && (
              <button
                type="button"
                disabled={busy}
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={() => onDispatchTask(task)}
              >
                {t.dispatchToAgent}
              </button>
            )}
            {task.status === 'failed' && (
              <button
                type="button"
                disabled={busy}
                className={`${styles.btn} ${styles.btnWarn}`}
                onClick={() => void runAction(() => fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}/transition`, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ action: 'reset' }),
                }))}
              >
                {t.resetRetry}
              </button>
            )}
            {task.status !== 'done' && (
              <button
                type="button"
                disabled={busy}
                className={styles.btn}
                onClick={() => void runAction(() => fetch('/api/task-board/actions', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    projectId: task.projectId,
                    taskId: task.id,
                    kind: 'approval',
                    title: `${task.id} · ${task.title}`,
                    prompt: task.resultSummary || task.description || task.title,
                    urgency: task.priority === 'urgent' ? 'critical' : task.priority === 'high' ? 'high' : 'normal',
                  }),
                }))}
              >
                {`+ ${t.viewReview}`}
              </button>
            )}
            {task.source === 'github_issue' && task.sourceRef && (
              <button
                type="button"
                disabled={busy}
                className={styles.btn}
                onClick={() => void runAction(() => fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}/sync-github-close`, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ close: true }),
                }))}
              >
                {t.writebackGithub}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              className={`${styles.btn} ${styles.btnDanger}`}
              style={{ marginLeft: 'auto' }}
              onClick={() => void handleDelete()}
            >
              {confirmDelete ? t.confirmDelete : t.deleteTask}
            </button>
          </div>

          {/* Review Gate Panel (shown only when awaiting human decision) */}
          {task.status === 'review' && (
            <div className={styles.reviewBox}>
              <div className={styles.sectionTitle}>{t.drawerReviewGate}</div>
              <textarea
                className={styles.textarea}
                value={reviewNote}
                onChange={e => setReviewNote(e.target.value)}
                placeholder={t.drawerReviewPlaceholder}
                rows={2}
                style={{ marginBottom: 8 }}
              />
              <div className={styles.actions}>
                <button
                  type="button"
                  disabled={busy}
                  className={`${styles.btn} ${styles.btnSuccess}`}
                  onClick={() => void runAction(async () => {
                    const res = await fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}/transition`, {
                      method: 'POST',
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({ action: 'approve', note: reviewNote }),
                    })
                    if (res.ok) setReviewNote('')
                    return res
                  })}
                >
                  {t.approve}
                </button>
                <button
                  type="button"
                  disabled={busy || !reviewNote.trim()}
                  className={`${styles.btn} ${styles.btnDanger}`}
                  onClick={() => void runAction(async () => {
                    const res = await fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}/transition`, {
                      method: 'POST',
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({ action: 'reject', note: reviewNote }),
                    })
                    if (res.ok) setReviewNote('')
                    return res
                  })}
                >
                  {t.reject}
                </button>
              </div>
            </div>
          )}

          {/* Details */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className={styles.badgeRow}>
              <span className={styles.projectBadge}>{task.projectName}</span>
              {task.sourceUrl ? (
                <a
                  href={task.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={`${styles.badge} ${styles.badgeChain}`}
                  style={{ textDecoration: 'none' }}
                >
                  {`${task.source}${task.sourceRef ? ` · ${task.sourceRef}` : ''}`}
                </a>
              ) : (
                <span className={`${styles.badge} ${styles.badgeAssignee}`}>{task.source}</span>
              )}
              <span className={`${styles.badge} ${styles.badgeAssignee}`}>{`${t.fieldPriority}: ${task.priority}`}</span>
              <span className={`${styles.badge} ${styles.badgeAssignee}`}>{`${t.fieldType}: ${task.taskType}`}</span>
              <span className={`${styles.badge} ${styles.badgeAssignee}`}>{`${t.retryBadge}: ${task.retryCount}/${task.maxRetries}`}</span>
              {task.requiresReview && <span className={`${styles.badge} ${styles.badgeReview}`}>{t.reviewBadge}</span>}
              {task.nextTaskTemplate && <span className={`${styles.badge} ${styles.badgeChain}`}>{`${t.chainBadge}: ${task.nextTaskTemplate.title}`}</span>}
            </div>

            {task.description && (
              <div className={styles.sectionBox} style={{ whiteSpace: 'pre-wrap' }}>
                {task.description}
              </div>
            )}
            {task.acceptanceCriteria && (
              <div className={styles.sectionBox} style={{ whiteSpace: 'pre-wrap' }}>
                <div className={styles.sectionTitle}>{t.fieldAcceptance}</div>
                {task.acceptanceCriteria}
              </div>
            )}
            {task.resultSummary && (
              <div className={`${styles.banner} ${styles.bannerSuccess}`} style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                {task.resultSummary}
              </div>
            )}
            {task.lastError && (
              <div className={`${styles.banner} ${styles.bannerError}`} style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                {task.lastError}
              </div>
            )}
          </div>

          {/* DAG Dependencies */}
          <div>
            <div className={styles.sectionTitle}>{t.drawerDeps}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
              {task.blockedBy.length === 0 && <span className={styles.subtitle}>{t.drawerNoDeps}</span>}
              {task.blockedBy.map(depId => (
                <span key={depId} className={styles.depChip}>
                  {depId}
                  <button
                    type="button"
                    disabled={busy}
                    className={styles.iconCloseBtn}
                    style={{ width: 16, height: 16 }}
                    onClick={() => void runAction(() => fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}/dependencies/${encodeURIComponent(depId)}`, { method: 'DELETE' }))}
                    aria-label="Remove dependency"
                  >
                    <CloseIcon />
                  </button>
                </span>
              ))}
            </div>
            {candidateDeps.length > 0 && (
              <div style={{ display: 'flex', gap: 6 }}>
                <select className={styles.select} value={selectedDep} onChange={e => setSelectedDep(e.target.value)}>
                  <option value="">{t.drawerAddDep}</option>
                  {candidateDeps.map(c => (
                    <option key={c.id} value={c.id}>{`${c.id} - ${c.title}`}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy || !selectedDep}
                  className={styles.btn}
                  onClick={() => void runAction(async () => {
                    const res = await fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}/dependencies`, {
                      method: 'POST',
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({ dependsOnId: selectedDep }),
                    })
                    if (res.ok) setSelectedDep('')
                    return res
                  })}
                >
                  +
                </button>
              </div>
            )}
          </div>

          {/* Comments */}
          <div>
            <div className={styles.sectionTitle}>{t.drawerComments}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
              {comments.map(c => (
                <div key={c.id} className={styles.commentCard}>
                  <div className={styles.commentMeta}>{`${c.authorName} (${c.authorType}) · ${c.createdAt.slice(0, 19).replace('T', ' ')}`}</div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{c.content}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                className={styles.input}
                value={commentText}
                onChange={e => setCommentText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && commentText.trim() && !busy) {
                    void runAction(async () => {
                      const res = await fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}/comments`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ content: commentText, authorType: 'human', authorName: 'human' }),
                      })
                      if (res.ok) setCommentText('')
                      return res
                    })
                  }
                }}
                placeholder={t.drawerCommentPlaceholder}
              />
              <button
                type="button"
                disabled={busy || !commentText.trim()}
                className={styles.btn}
                onClick={() => void runAction(async () => {
                  const res = await fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}/comments`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ content: commentText, authorType: 'human', authorName: 'human' }),
                  })
                  if (res.ok) setCommentText('')
                  return res
                })}
              >
                {t.drawerSendComment}
              </button>
            </div>
          </div>

          {/* Audit Trail */}
          <div>
            <div className={styles.sectionTitle}>{t.drawerAudit}</div>
            <div className={styles.auditList}>
              {audit.map(a => (
                <div key={a.id}>
                  {`${a.createdAt.slice(11, 19)} [${a.actor}] ${a.action}${a.fromStatus || a.toStatus ? ` (${a.fromStatus ?? '-'} -> ${a.toStatus ?? '-'})` : ''}`}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
