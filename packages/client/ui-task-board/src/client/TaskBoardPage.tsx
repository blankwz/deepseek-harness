/**
 * Model-first React Task Board for @deepseek-ai/dsh-client-ui-task-board.
 * - Zero manual bloat: chat messages auto-create & auto-advance tasks via Host session/event.
 * - One-line quick capture bar with inline Model/Bot AssigneePicker.
 * - Clickable AssigneePicker pill on every card to assign a DSH Model or Bot and auto-run.
 * - Optional collapsed Advanced Orchestration modal for DAG / Review Gate / Task Chaining.
 */

import { useCallback, useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react'
import type { ActionCardRecord, AssigneeCatalog, AssigneeType, BoardSnapshot, ProjectRecord, TaskPriority, TaskStatus, TaskType, TaskView } from '../types.ts'
import { ActionInboxView } from './ActionInboxView.tsx'
import { AssigneePicker, type AssigneeSelection } from './AssigneePicker.tsx'
import { DagFlowView } from './DagFlowView.tsx'
import { en, zh, type TaskBoardLocaleKey } from './locales.ts'
import { ProjectPicker } from './ProjectPicker.tsx'
import { SettingsDrawer } from './SettingsDrawer.tsx'
import styles from './TaskBoardPage.module.css'
import { TaskDrawer } from './TaskDrawer.tsx'
import { WorkflowGuideModal } from './WorkflowGuideModal.tsx'

export interface TaskBoardPageProps {
  returnToDsh: () => void
  onDispatchTask: (task: TaskView, workspaceId: string | undefined, isZh: boolean) => void
  onContinueWithDecision?: (
    card: ActionCardRecord,
    selectedLabels: string[],
    customNote: string,
    workspaceId: string | undefined,
    isZh: boolean,
  ) => void
  getLocaleLanguage: () => string
}

type ViewMode = 'board' | 'dag' | 'review'

const PRIORITY_COLOR: Record<TaskPriority, string> = {
  urgent: '#ef4444',
  high: '#f59e0b',
  medium: '#3b82f6',
  low: '#64748b',
}

function CloseIcon(): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3 3L11 11M11 3L3 11" />
    </svg>
  )
}

function HelpIcon(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M6.2 6.3a1.9 1.9 0 0 1 3.6.6c0 1.2-1.8 1.6-1.8 2.6" />
      <circle cx="8" cy="11.8" r="0.5" fill="currentColor" />
    </svg>
  )
}

function PlugIcon(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 2.5V5.5M10 2.5V5.5M4.5 5.5H11.5V8C11.5 9.9 9.9 11.5 8 11.5C6.1 11.5 4.5 9.9 4.5 8V5.5ZM8 11.5V14" />
    </svg>
  )
}

function sourceDisplayLabel(source: string, isZh: boolean): string {
  const map: Record<string, [string, string]> = {
    dsh_chat: ['对话', 'Chat'],
    kanban_ui: ['看板', 'Board'],
    mcp: ['MCP', 'MCP'],
    github_issue: ['GitHub', 'GitHub'],
    im_feishu: ['飞书', 'Feishu'],
    im_dingtalk: ['钉钉', 'DingTalk'],
    im_telegram: ['Telegram', 'Telegram'],
    im_wecom: ['企微', 'WeCom'],
    im_slack: ['Slack', 'Slack'],
    im_discord: ['Discord', 'Discord'],
    linear: ['Linear', 'Linear'],
    jira: ['Jira', 'Jira'],
    sentry: ['Sentry', 'Sentry'],
    email: ['邮件', 'Email'],
    webhook: ['Webhook', 'Webhook'],
    legacy_md: ['旧版迁移', 'Legacy'],
  }
  const hit = map[source]
  return hit ? (isZh ? hit[0] : hit[1]) : source
}

function TaskCardAssignee({
  task,
  catalog,
  t,
  onAssign,
}: {
  task: TaskView
  catalog: AssigneeCatalog
  t: Record<TaskBoardLocaleKey, string>
  onAssign: (task: TaskView, sel: AssigneeSelection) => Promise<void>
}): ReactNode {
  const handleSelect = useCallback((sel: AssigneeSelection) => onAssign(task, sel), [onAssign, task])
  return (
    <AssigneePicker
      assigneeType={task.assigneeType}
      assigneeId={task.assigneeId}
      assigneeLabel={task.assigneeLabel || task.assignee}
      catalog={catalog}
      t={t}
      defaultAutoDispatch={task.isReady}
      onSelect={handleSelect}
    />
  )
}

export function TaskBoardPage({
  returnToDsh,
  onDispatchTask,
  onContinueWithDecision,
  getLocaleLanguage,
}: TaskBoardPageProps): ReactNode {
  const isZh = getLocaleLanguage().toLowerCase().startsWith('zh')
  const t = isZh ? zh : en

  const [snapshot, setSnapshot] = useState<BoardSnapshot | null>(null)
  const [actionCards, setActionCards] = useState<ActionCardRecord[]>([])
  const [pendingActionCount, setPendingActionCount] = useState<number>(0)
  const [catalog, setCatalog] = useState<AssigneeCatalog>({ models: [], bots: [] })
  const [filterProjectId, setFilterProjectId] = useState<string>('all')
  const [filterSource, setFilterSource] = useState<string>('all')
  const [quickProjectId, setQuickProjectId] = useState<string>('proj-global')
  const [modalProjectId, setModalProjectId] = useState<string>('proj-global')
  const [viewMode, setViewMode] = useState<ViewMode>('board')
  const [readyOnly, setReadyOnly] = useState(false)
  const [showFailedCol, setShowFailedCol] = useState(false)
  const [showDoneCol, setShowDoneCol] = useState(false)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [showGuide, setShowGuide] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null)
  const [notice, setNotice] = useState<string>('')
  const [error, setError] = useState<string>('')

  // One-line quick capture bar state
  const [quickText, setQuickText] = useState('')
  const [quickAssignee, setQuickAssignee] = useState<{ type: AssigneeType; id: string; label: string }>({
    type: 'unassigned',
    id: '',
    label: '',
  })
  const [quickBusy, setQuickBusy] = useState(false)

  // Optional advanced orchestration modal state
  const [showCreate, setShowCreate] = useState(false)
  const [creating, setCreating] = useState(false)
  const [modalError, setModalError] = useState<string>('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const [verifyCmd, setVerifyCmd] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [taskType, setTaskType] = useState<TaskType>('feature')
  const [requiresReview, setRequiresReview] = useState(false)
  const [maxRetries, setMaxRetries] = useState(2)
  const [dependsOn, setDependsOn] = useState<string[]>([])
  const [chainTitle, setChainTitle] = useState('')
  const [chainDesc, setChainDesc] = useState('')

  const loadSnapshot = useCallback(async (projectFilterOverride?: string) => {
    try {
      setError('')
      const targetFilter = projectFilterOverride ?? filterProjectId
      const query = targetFilter && targetFilter !== 'all'
        ? `?projectId=${encodeURIComponent(targetFilter)}`
        : '?projectId=all'
      const res = await fetch(`/api/task-board/snapshot${query}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to load task board')
      setSnapshot(data as BoardSnapshot)
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [filterProjectId])

  const loadActions = useCallback(async (projectFilterOverride?: string) => {
    const targetFilter = projectFilterOverride ?? filterProjectId
    const query = targetFilter && targetFilter !== 'all'
      ? `?projectId=${encodeURIComponent(targetFilter)}`
      : ''
    let res: Response
    try {
      res = await fetch(`/api/task-board/actions${query}`)
    }
    catch (_fetchErr) {
      // Keep previous action cards cleanly on transient poll errors.
      return
    }
    if (!res.ok) return
    let data: { items?: ActionCardRecord[]; pendingCount?: number }
    try {
      data = (await res.json()) as { items?: ActionCardRecord[]; pendingCount?: number }
    }
    catch (_jsonErr) {
      // Ignore malformed poll response cleanly.
      return
    }
    const items = Array.isArray(data.items) ? data.items : []
    setActionCards(items)
    setPendingActionCount(
      typeof data.pendingCount === 'number'
        ? data.pendingCount
        : items.filter(c => c.status === 'pending').length,
    )
  }, [filterProjectId])

  const loadAssignees = useCallback(async () => {
    let res: Response
    try {
      res = await fetch('/api/task-board/assignees')
    }
    catch (_fetchErr) {
      // Keep empty fallback catalog cleanly.
      return
    }
    if (!res.ok) return
    let data: AssigneeCatalog
    try {
      data = (await res.json()) as AssigneeCatalog
    }
    catch (_jsonErr) {
      // Keep empty fallback catalog cleanly.
      return
    }
    setCatalog({
      models: Array.isArray(data.models) ? data.models : [],
      bots: Array.isArray(data.bots) ? data.bots : [],
    })
  }, [])

  useEffect(() => {
    void loadSnapshot()
    void loadActions()
    void loadAssignees()
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void loadSnapshot()
      void loadActions()
    }, 5000)
    return () => clearInterval(timer)
  }, [loadSnapshot, loadActions, loadAssignees])

  useEffect(() => {
    if (!showCreate) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowCreate(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showCreate])

  const allTasks = snapshot?.tasks ?? []
  const filteredTasks = useMemo(() => {
    let list = allTasks
    if (readyOnly) list = list.filter(item => item.isReady)
    if (filterSource !== 'all') list = list.filter(item => item.source === filterSource)
    return list
  }, [allTasks, readyOnly, filterSource])

  const visibleColumns = useMemo(() => {
    const base: Array<{ status: TaskStatus; label: string }> = [
      { status: 'todo', label: t.colTodo },
      { status: 'doing', label: t.colDoing },
      { status: 'review', label: t.colReview },
    ]
    if (showFailedCol) base.push({ status: 'failed', label: t.colFailed })
    if (showDoneCol) base.push({ status: 'done', label: t.colDone })
    return base
  }, [showFailedCol, showDoneCol, t])

  const statusLabel = (status: TaskStatus): string => {
    if (status === 'todo') return t.colTodo
    if (status === 'doing') return t.colDoing
    if (status === 'review') return t.colReview
    if (status === 'failed') return t.colFailed
    return t.colDone
  }

  const statusBadgeClass = (status: TaskStatus): string => {
    if (status === 'todo') return styles.statusTodo ?? ''
    if (status === 'doing') return styles.statusDoing ?? ''
    if (status === 'review') return styles.statusReview ?? ''
    if (status === 'failed') return styles.statusFailed ?? ''
    return styles.statusDone ?? ''
  }

  const reviewInboxTasks = useMemo(
    () => allTasks.filter(item => item.status === 'review' || item.status === 'failed'),
    [allTasks],
  )

  const handleQuickDispatch = useCallback((task: TaskView) => {
    const wsId = task.projectWorkspaceId
      || snapshot?.projects.find(p => p.id === task.projectId)?.workspaceId
      || undefined
    onDispatchTask(task, wsId, isZh)
  }, [onDispatchTask, isZh, snapshot])

  const handleAddProject = useCallback(async (path: string, name?: string): Promise<ProjectRecord | null> => {
    try {
      setError('')
      const res = await fetch('/api/task-board/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path, name }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Failed to add project')
      await loadSnapshot()
      return body.project as ProjectRecord
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return null
    }
  }, [loadSnapshot])

  const handleSelectQuickAssignee = useCallback((sel: AssigneeSelection) => {
    setQuickAssignee({ type: sel.assigneeType, id: sel.assigneeId, label: sel.assigneeLabel })
  }, [])

  const handleRefreshAll = useCallback(async () => {
    await Promise.all([loadSnapshot(), loadActions()])
  }, [loadSnapshot, loadActions])

  const handleContinueDecision = useCallback((
    card: ActionCardRecord,
    selectedLabels: string[],
    customNote: string,
    workspaceId: string | undefined,
  ) => {
    if (onContinueWithDecision) {
      onContinueWithDecision(card, selectedLabels, customNote, workspaceId, isZh)
    }
  }, [onContinueWithDecision, isZh])

  const handleCloseDrawer = useCallback(() => setSelectedTaskId(null), [])
  const handleOpenActionInbox = useCallback(() => setViewMode('review'), [])
  const handleCloseGuide = useCallback(() => setShowGuide(false), [])
  const handleCloseSettings = useCallback(() => setShowSettings(false), [])

  const handleQuickSubmit = async () => {
    const clean = quickText.trim()
    if (!clean || quickBusy) return
    const targetProjectId = quickProjectId || 'proj-global'
    setQuickBusy(true)
    setError('')
    try {
      const res = await fetch('/api/task-board/tasks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          projectId: targetProjectId,
          title: clean.length <= 72 ? clean : `${clean.slice(0, 69)}...`,
          description: clean,
          assigneeType: quickAssignee.type,
          assigneeId: quickAssignee.id,
          assigneeLabel: quickAssignee.label,
        }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Failed to create task')
      const created = body.task as TaskView
      setQuickText('')
      await loadSnapshot()
      handleQuickDispatch(created)
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    finally {
      setQuickBusy(false)
    }
  }

  const handleAssignTask = useCallback(async (task: TaskView, sel: AssigneeSelection) => {
    try {
      setError('')
      const res = await fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          assigneeType: sel.assigneeType,
          assigneeId: sel.assigneeId,
          assigneeLabel: sel.assigneeLabel,
        }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Failed to assign task')
      const updated = body.task as TaskView
      await loadSnapshot()
      if (sel.autoDispatch && sel.assigneeType !== 'unassigned' && updated.isReady) {
        handleQuickDispatch(updated)
      }
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [handleQuickDispatch, loadSnapshot])

  const handleAdvancedCreate = async () => {
    if (!title.trim() || creating) return
    const targetProjectId = modalProjectId || quickProjectId || 'proj-global'
    setCreating(true)
    setModalError('')
    try {
      const res = await fetch('/api/task-board/tasks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          projectId: targetProjectId,
          title: title.trim(),
          description,
          acceptanceCriteria: acceptance,
          verificationCommand: verifyCmd.trim(),
          priority,
          taskType,
          assigneeType: quickAssignee.type,
          assigneeId: quickAssignee.id,
          assigneeLabel: quickAssignee.label,
          requiresReview,
          maxRetries: Number.isFinite(maxRetries) ? Math.max(0, maxRetries) : 2,
          dependsOn,
          nextTaskTemplate: chainTitle.trim()
            ? { title: chainTitle.trim(), description: chainDesc.trim() }
            : null,
        }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Failed to create task')
      setTitle('')
      setDescription('')
      setAcceptance('')
      setVerifyCmd('')
      setRequiresReview(false)
      setMaxRetries(2)
      setDependsOn([])
      setChainTitle('')
      setChainDesc('')
      setShowCreate(false)
      await loadSnapshot()
    }
    catch (err) {
      setModalError(err instanceof Error ? err.message : String(err))
    }
    finally {
      setCreating(false)
    }
  }

  const handleImportLegacy = async () => {
    try {
      setError('')
      const res = await fetch('/api/task-board/migrate-legacy', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cwd: snapshot?.project?.cwd }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Import failed')
      setNotice(`${t.migratedNotice}: +${body.importedCount} (skipped ${body.skippedCount})`)
      await loadSnapshot()
      setTimeout(() => setNotice(''), 4000)
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDragStart = (e: DragEvent<HTMLDivElement>, task: TaskView) => {
    e.dataTransfer.setData('text/plain', task.id)
    e.dataTransfer.effectAllowed = 'move'
  }

  const handleDropOnColumn = async (e: DragEvent<HTMLDivElement>, targetStatus: TaskStatus) => {
    e.preventDefault()
    setDragOverCol(null)
    const draggedId = e.dataTransfer.getData('text/plain')
    if (!draggedId) return
    const task = allTasks.find(x => x.id === draggedId)
    if (!task || task.status === targetStatus) return

    let action: string | null = null
    if (task.status === 'todo' && targetStatus === 'doing') action = 'start'
    else if ((task.status === 'doing' || task.status === 'todo') && (targetStatus === 'done' || targetStatus === 'review')) action = 'complete'
    else if (task.status === 'review' && targetStatus === 'done') action = 'approve'
    else if (task.status === 'failed' && targetStatus === 'todo') action = 'reset'

    if (!action) {
      setError(t.dragDropUnsupported)
      return
    }

    try {
      setError('')
      const res = await fetch(`/api/task-board/tasks/${encodeURIComponent(task.id)}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Transition blocked')
      await loadSnapshot()
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className={styles.page}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>{t.title}</h1>
            <select
              className={styles.projectSelect}
              value={filterProjectId}
              onChange={(e) => {
                const nextId = e.target.value
                setFilterProjectId(nextId)
                void loadSnapshot(nextId)
                void loadActions(nextId)
              }}
            >
              <option value="all">{t.allProjects}</option>
              {(snapshot?.projects ?? []).map(p => (
                <option key={p.id} value={p.id}>
                  {p.id === 'proj-global' ? t.globalProject : `${p.name} (${p.cwd})`}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.subtitle}>{t.subtitle}</div>
        </div>

        <div className={styles.actions}>
          <button type="button" className={styles.btn} onClick={() => setShowSettings(true)}>
            <PlugIcon />
            <span>{t.settingsBtn}</span>
          </button>
          <button type="button" className={styles.btn} onClick={() => setShowGuide(true)}>
            <HelpIcon />
            <span>{t.guideBtn}</span>
          </button>
          <button type="button" className={styles.btn} onClick={returnToDsh}>
            {t.backToChat}
          </button>
          <button type="button" className={styles.btn} onClick={() => void handleImportLegacy()}>
            {t.importLegacy}
          </button>
          <button type="button" className={styles.btn} onClick={() => { void loadSnapshot(); void loadActions(); void loadAssignees() }}>
            {t.refresh}
          </button>
          <button
            type="button"
            className={styles.btn}
            onClick={() => {
              setModalError('')
              setShowCreate(true)
            }}
          >
            {t.advancedToggle}
          </button>
        </div>
      </div>

      {/* One-line Autonomous Capture Bar */}
      <div className={styles.quickBar}>
        <input
          type="text"
          className={styles.quickInput}
          placeholder={t.quickInputPlaceholder}
          value={quickText}
          onChange={e => setQuickText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void handleQuickSubmit()
            }
          }}
        />
        <ProjectPicker
          selectedProjectId={quickProjectId}
          projects={snapshot?.projects ?? []}
          t={t}
          onSelectProject={setQuickProjectId}
          onAddProject={handleAddProject}
        />
        <AssigneePicker
          assigneeType={quickAssignee.type}
          assigneeId={quickAssignee.id}
          assigneeLabel={quickAssignee.label}
          catalog={catalog}
          t={t}
          showAutoDispatchToggle={false}
          onSelect={handleSelectQuickAssignee}
        />
        <button
          type="button"
          disabled={quickBusy || !quickText.trim()}
          className={`${styles.btn} ${styles.btnPrimary}`}
          onClick={() => void handleQuickSubmit()}
        >
          {t.quickSend}
        </button>
      </div>

      {/* View Switcher & Stats Strip */}
      <div className={styles.toolbar}>
        <div className={styles.tabs}>
          {(['board', 'dag', 'review'] as ViewMode[]).map(mode => (
            <button
              key={mode}
              type="button"
              className={`${styles.tabBtn} ${viewMode === mode ? styles.tabBtnActive : ''}`}
              onClick={() => setViewMode(mode)}
            >
              {mode === 'board'
                ? t.viewBoard
                : mode === 'dag'
                  ? t.viewDag
                  : `${t.viewReview} (${pendingActionCount > 0 ? pendingActionCount : reviewInboxTasks.length})`}
            </button>
          ))}

          {viewMode === 'board' && (
            <>
              <label className={styles.checkboxLabel} style={{ marginLeft: 8 }}>
                <input type="checkbox" checked={readyOnly} onChange={e => setReadyOnly(e.target.checked)} />
                {t.filterReadyOnly}
              </label>
              <select
                className={styles.projectSelect}
                value={filterSource}
                onChange={e => setFilterSource(e.target.value)}
              >
                <option value="all">{t.allSources}</option>
                <option value="dsh_chat">{sourceDisplayLabel('dsh_chat', isZh)}</option>
                <option value="kanban_ui">{sourceDisplayLabel('kanban_ui', isZh)}</option>
                <option value="mcp">MCP</option>
                <option value="github_issue">GitHub Issue</option>
                <option value="im_feishu">{sourceDisplayLabel('im_feishu', isZh)}</option>
                <option value="im_dingtalk">{sourceDisplayLabel('im_dingtalk', isZh)}</option>
                <option value="im_telegram">Telegram</option>
                <option value="im_slack">Slack</option>
                <option value="im_discord">Discord</option>
                <option value="linear">Linear</option>
                <option value="jira">Jira</option>
                <option value="sentry">Sentry</option>
                <option value="webhook">Webhook</option>
              </select>
              <button
                type="button"
                className={`${styles.toggleColBtn} ${showFailedCol ? styles.toggleColBtnActive : ''}`}
                onClick={() => setShowFailedCol(v => !v)}
              >
                {`${showFailedCol ? t.hideFailed : t.showFailed} (${snapshot?.counts.failed ?? 0})`}
              </button>
              <button
                type="button"
                className={`${styles.toggleColBtn} ${showDoneCol ? styles.toggleColBtnActive : ''}`}
                onClick={() => setShowDoneCol(v => !v)}
              >
                {`${showDoneCol ? t.hideDone : t.showDone} (${snapshot?.counts.done ?? 0})`}
              </button>
            </>
          )}
        </div>

        {snapshot && (
          <div className={styles.stats}>
            <span className={styles.statItem}>{`${t.statTotal}: ${snapshot.counts.total}`}</span>
            <span className={`${styles.statItem} ${styles.statReady}`}>{`${t.statReady}: ${snapshot.counts.ready}`}</span>
            <span className={`${styles.statItem} ${styles.statReview}`}>{`${t.statReview}: ${snapshot.counts.review}`}</span>
            <span className={`${styles.statItem} ${styles.statFailed}`}>{`${t.statFailed}: ${snapshot.counts.failed}`}</span>
          </div>
        )}
      </div>

      {notice && (
        <div className={`${styles.banner} ${styles.bannerSuccess}`}>
          <span>{notice}</span>
          <button type="button" className={styles.iconCloseBtn} onClick={() => setNotice('')} aria-label="Dismiss">
            <CloseIcon />
          </button>
        </div>
      )}
      {error && (
        <div className={`${styles.banner} ${styles.bannerError}`}>
          <span>{error}</span>
          <button type="button" className={styles.iconCloseBtn} onClick={() => setError('')} aria-label="Dismiss">
            <CloseIcon />
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className={styles.content}>
        {viewMode === 'board' && (
          <div
            className={styles.boardGrid}
            style={{ gridTemplateColumns: `repeat(${visibleColumns.length}, minmax(250px, 1fr))` }}
          >
            {visibleColumns.map((col) => {
              const items = filteredTasks.filter(item => item.status === col.status)
              const isOver = dragOverCol === col.status
              return (
                <div
                  key={col.status}
                  className={`${styles.column} ${isOver ? styles.columnDragOver : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (dragOverCol !== col.status) setDragOverCol(col.status)
                  }}
                  onDragLeave={() => {
                    if (dragOverCol === col.status) setDragOverCol(null)
                  }}
                  onDrop={e => void handleDropOnColumn(e, col.status)}
                >
                  <div className={styles.columnHeader}>
                    <span>{col.label}</span>
                    <span className={styles.columnCount}>{items.length}</span>
                  </div>

                  {items.length === 0 && <div className={styles.emptyColumn}>{t.emptyColumn}</div>}

                  <div className={styles.cardList}>
                    {items.map(task => (
                      <div
                        key={task.id}
                        draggable
                        onDragStart={e => handleDragStart(e, task)}
                        onClick={() => setSelectedTaskId(task.id)}
                        className={styles.card}
                        style={{ borderLeftColor: PRIORITY_COLOR[task.priority] }}
                      >
                        <div className={styles.cardMeta}>
                          <span className={styles.cardId}>{task.id}</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <span className={styles.projectBadge} title={task.projectName}>
                              {task.projectName}
                            </span>
                            <span className={`${styles.statusBadge} ${statusBadgeClass(task.status)}`}>
                              {statusLabel(task.status)}
                            </span>
                          </div>
                        </div>
                        <div className={styles.cardTitle}>{task.title}</div>

                        <div className={styles.badgeRow}>
                          {task.sourceUrl ? (
                            <a
                              href={task.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              onClick={e => e.stopPropagation()}
                              className={`${styles.badge} ${styles.badgeChain}`}
                              style={{ textDecoration: 'none' }}
                            >
                              {sourceDisplayLabel(task.source, isZh)}
                            </a>
                          ) : (
                            <span className={`${styles.badge} ${styles.badgeAssignee}`}>
                              {sourceDisplayLabel(task.source, isZh)}
                            </span>
                          )}
                          {task.unresolvedBlockers.length > 0 && (
                            <span className={`${styles.badge} ${styles.badgeBlocked}`}>
                              {`${t.blockedBy}: ${task.unresolvedBlockers.join(', ')}`}
                            </span>
                          )}
                          {task.requiresReview && <span className={`${styles.badge} ${styles.badgeReview}`}>{t.reviewBadge}</span>}
                          {task.retryCount > 0 && (
                            <span className={`${styles.badge} ${styles.badgeRetry}`}>
                              {`${t.retryBadge} ${task.retryCount}/${task.maxRetries}`}
                            </span>
                          )}
                          {task.nextTaskTemplate && <span className={`${styles.badge} ${styles.badgeChain}`}>{t.chainBadge}</span>}
                        </div>

                        <div className={styles.cardFooter}>
                          <TaskCardAssignee
                            task={task}
                            catalog={catalog}
                            t={t}
                            onAssign={handleAssignTask}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {viewMode === 'dag' && (
          <DagFlowView
            tasks={allTasks}
            t={t}
            onSelectTask={setSelectedTaskId}
            onDispatchTask={handleQuickDispatch}
          />
        )}

        {viewMode === 'review' && (
          <ActionInboxView
            cards={actionCards}
            projects={snapshot?.projects ?? []}
            fallbackTasks={reviewInboxTasks}
            isZh={isZh}
            t={t}
            onRefresh={handleRefreshAll}
            onSelectTask={setSelectedTaskId}
            onContinueWithDecision={handleContinueDecision}
          />
        )}
      </div>

      {/* Optional Advanced Orchestration Modal (hidden by default) */}
      {showCreate && (
        <div
          className={styles.backdrop}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCreate(false)
          }}
        >
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h2 className={styles.modalTitle}>{t.createModalTitle}</h2>
              <button type="button" className={styles.iconCloseBtn} onClick={() => setShowCreate(false)} aria-label="Close">
                <CloseIcon />
              </button>
            </div>

            <div className={styles.modalBody}>
              {modalError && <div className={`${styles.banner} ${styles.bannerError}`} style={{ marginBottom: 0 }}>{modalError}</div>}

              <div className={styles.field}>
                <label className={styles.fieldLabel}>{t.fieldProject}</label>
                <select
                  className={styles.select}
                  value={modalProjectId || 'proj-global'}
                  onChange={e => setModalProjectId(e.target.value)}
                >
                  {(snapshot?.projects ?? []).map(p => (
                    <option key={p.id} value={p.id}>
                      {p.id === 'proj-global' ? t.globalProject : `${p.name} — ${p.cwd}`}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel}>{t.fieldTitle}</label>
                <input
                  type="text"
                  autoFocus
                  className={styles.input}
                  placeholder={t.fieldTitlePlaceholder}
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel}>{t.fieldDescription}</label>
                <textarea
                  className={styles.textarea}
                  placeholder={t.fieldDescriptionPlaceholder}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  rows={3}
                />
              </div>

              <div className={styles.fieldGrid2}>
                <div className={styles.field}>
                  <label className={styles.fieldLabel}>{t.fieldAcceptance}</label>
                  <textarea
                    className={styles.textarea}
                    placeholder={t.fieldAcceptancePlaceholder}
                    value={acceptance}
                    onChange={e => setAcceptance(e.target.value)}
                    rows={2}
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.fieldLabel}>{t.fieldVerifyCmd}</label>
                  <input
                    type="text"
                    className={styles.input}
                    placeholder={t.fieldVerifyCmdPlaceholder}
                    value={verifyCmd}
                    onChange={e => setVerifyCmd(e.target.value)}
                  />
                </div>
              </div>

              <div className={styles.fieldGrid2}>
                <div className={styles.field}>
                  <label className={styles.fieldLabel}>{t.fieldPriority}</label>
                  <select className={styles.select} value={priority} onChange={e => setPriority(e.target.value as TaskPriority)}>
                    <option value="urgent">{t.priorityUrgent}</option>
                    <option value="high">{t.priorityHigh}</option>
                    <option value="medium">{t.priorityMedium}</option>
                    <option value="low">{t.priorityLow}</option>
                  </select>
                </div>
                <div className={styles.field}>
                  <label className={styles.fieldLabel}>{t.fieldType}</label>
                  <select className={styles.select} value={taskType} onChange={e => setTaskType(e.target.value as TaskType)}>
                    <option value="feature">{t.typeFeature}</option>
                    <option value="bug">{t.typeBug}</option>
                    <option value="optimize">{t.typeOptimize}</option>
                    <option value="research">{t.typeResearch}</option>
                    <option value="chore">{t.typeChore}</option>
                  </select>
                </div>
              </div>

              <div className={styles.optionsRow}>
                <label className={styles.checkboxLabel}>
                  <input type="checkbox" checked={requiresReview} onChange={e => setRequiresReview(e.target.checked)} />
                  {t.fieldRequiresReview}
                </label>
                <label className={styles.checkboxLabel}>
                  <span>{t.fieldMaxRetries}</span>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    className={styles.retryInput}
                    value={maxRetries}
                    onChange={e => setMaxRetries(Number(e.target.value))}
                  />
                </label>
              </div>

              {allTasks.length > 0 && (
                <div className={styles.field}>
                  <label className={styles.fieldLabel}>{t.fieldDependsOn}</label>
                  <div className={styles.depChipGrid}>
                    {allTasks.map((item) => {
                      const checked = dependsOn.includes(item.id)
                      return (
                        <label key={item.id} className={styles.depChip}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setDependsOn(prev => checked ? prev.filter(x => x !== item.id) : [...prev, item.id])
                            }}
                          />
                          {`${item.id} · ${item.title.slice(0, 18)}`}
                        </label>
                      )
                    })}
                  </div>
                </div>
              )}

              <div className={styles.field}>
                <label className={styles.fieldLabel}>{t.fieldChainTitle}</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder={t.fieldChainTitlePlaceholder}
                  value={chainTitle}
                  onChange={e => setChainTitle(e.target.value)}
                />
              </div>
              {chainTitle.trim() && (
                <div className={styles.field}>
                  <label className={styles.fieldLabel}>{t.fieldChainDesc}</label>
                  <input
                    type="text"
                    className={styles.input}
                    value={chainDesc}
                    onChange={e => setChainDesc(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className={styles.modalFooter}>
              <button type="button" className={styles.btn} onClick={() => setShowCreate(false)}>
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={creating || !title.trim()}
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={() => void handleAdvancedCreate()}
              >
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}

      <TaskDrawer
        taskId={selectedTaskId}
        allTasks={allTasks}
        pendingActions={actionCards.filter(c => c.status === 'pending' && c.taskId === selectedTaskId)}
        catalog={catalog}
        t={t}
        onClose={handleCloseDrawer}
        onMutated={handleRefreshAll}
        onDispatchTask={handleQuickDispatch}
        onOpenActionInbox={handleOpenActionInbox}
      />

      <WorkflowGuideModal
        open={showGuide}
        isZh={isZh}
        t={t}
        onClose={handleCloseGuide}
      />

      <SettingsDrawer
        open={showSettings}
        isZh={isZh}
        t={t}
        onClose={handleCloseSettings}
        onSynced={handleRefreshAll}
      />
    </div>
  )
}
