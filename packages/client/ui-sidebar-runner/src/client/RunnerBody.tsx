/** Right-sidebar Runner tab body: QuickBash-compatible .quickbash loader, AI side-pane scanner/updater, and DSH terminal launcher. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  TASK_STAGES,
  type QuickBashTask,
  type RunnerConfigPayload,
  type TaskStage,
} from '../shared/quickbash.ts'
import type { RunnerController } from './runner-controller.ts'
import type { NS } from './locales.ts'
import {
  IconExternal,
  IconImport,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconRunner,
  IconScan,
  IconStop,
  IconTerminal,
  IconTrash,
} from './icons.tsx'
import css from './RunnerBody.module.css'

export interface RunnerBodyInjected {
  readonly sessionId: SessionId
  readonly controller: RunnerController
}

export type RunnerBodyProps = PropsRuntime<'sidebar.right.pane.tab'>
  & PropsLocale<typeof NS>
  & InjectFace<RunnerBodyInjected>

type StageFilter = 'all' | TaskStage

export function RunnerBody({ sessionId, controller, t }: RunnerBodyProps): ReactNode {
  const [cwd, setCwd] = useState<string | undefined>(() => controller.getCwd(sessionId))
  const [config, setConfig] = useState<RunnerConfigPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [stageFilter, setStageFilter] = useState<StageFilter>('all')
  const [showImport, setShowImport] = useState(false)
  const [importText, setImportText] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [newName, setNewName] = useState('')
  const [newCommand, setNewCommand] = useState('')
  const [newStage, setNewStage] = useState<TaskStage>('run')
  const [newWorkingDir, setNewWorkingDir] = useState('')
  const [newOpenUrl, setNewOpenUrl] = useState('')
  const [busyScan, setBusyScan] = useState(false)
  const [, setTick] = useState(0)

  // Subscribe to controller broadcasts and session directory changes
  useEffect(() => controller.subscribe(() => setTick(v => v + 1)), [controller])

  useEffect(() => {
    const sync = (): void => {
      const next = controller.getCwd(sessionId)
      setCwd(prev => (prev === next ? prev : next))
    }
    sync()
    const unsub = controller.subscribeSessions(sync)
    return () => { unsub() }
  }, [controller, sessionId])

  const stableTaskKey = useCallback((task: QuickBashTask): string => {
    const identity = task.id?.trim() || `${task.name}::${task.command}::${task.workingDir ?? ''}`
    return `${cwd ?? sessionId}::${identity}`
  }, [cwd, sessionId])

  const loadConfig = useCallback(async (targetCwd: string, silent = false) => {
    if (!silent) setLoading(true)
    if (!silent) setError(null)
    try {
      const payload = await controller.fetchConfig(targetCwd)
      // Do not clobber existing task list on transient mid-write parse errors during background polling
      if (silent && !payload.ok) return
      setConfig(payload)
      if (!payload.ok && payload.error) {
        setError(payload.error)
      }
      // If an active AI scan was running and revision increased or file mtime advanced, clear scan state
      const activeScan = controller.getActiveScan(targetCwd)
      const mtimeAdvanced = Boolean(activeScan && typeof payload.mtimeMs === 'number' && payload.mtimeMs >= activeScan.startedAt)
      if (activeScan && payload.exists && (payload.revision > activeScan.baseRevision || mtimeAdvanced)) {
        controller.clearActiveScan(targetCwd)
        setNotice(t('scan.done'))
      }
    }
    catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : t('error.loadFailed'))
      }
    }
    finally {
      if (!silent) setLoading(false)
    }
  }, [controller, t])

  const storeVersion = cwd ? controller.getVersion(cwd) : 0

  useEffect(() => {
    if (!cwd) return
    void loadConfig(cwd)
  }, [cwd, storeVersion, loadConfig])

  // Poll `.quickbash` while an AI scan/update session is active so updates appear automatically
  const activeScan = cwd ? controller.getActiveScan(cwd) : undefined
  useEffect(() => {
    if (!cwd || !activeScan) return
    const timer = setInterval(() => {
      void loadConfig(cwd, true)
    }, 2500)
    return () => clearInterval(timer)
  }, [cwd, activeScan, loadConfig])

  const tasks = config?.document.tasks ?? []
  const visibleTasks = useMemo(() => {
    const nonHidden = tasks.filter(task => !task.hidden)
    if (stageFilter === 'all') return nonHidden
    return nonHidden.filter(task => (task.stage ?? 'run') === stageFilter)
  }, [tasks, stageFilter])

  const handleScanOrUpdate = useCallback(async (mode: 'scan' | 'update') => {
    if (!cwd) return
    setBusyScan(true)
    setError(null)
    setNotice(null)
    try {
      await controller.startAiScan(
        sessionId,
        cwd,
        config?.platform ?? 'win32',
        mode,
        t(mode === 'update' ? 'scan.sessionTitleUpdate' : 'scan.sessionTitleScan'),
        mode === 'update' ? config?.document : undefined,
      )
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    finally {
      setBusyScan(false)
    }
  }, [cwd, controller, sessionId, config])

  const handleImportSubmit = useCallback(async () => {
    if (!cwd || !importText.trim()) return
    setError(null)
    try {
      const saved = await controller.saveRawJson(cwd, importText)
      setConfig(saved)
      setImportText('')
      setShowImport(false)
      setNotice(t('scan.done'))
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [cwd, importText, controller, t])

  const handleAddSubmit = useCallback(async () => {
    if (!cwd || !newCommand.trim()) return
    setError(null)
    try {
      const saved = await controller.addTask(cwd, {
        ...(newName.trim() ? { name: newName.trim() } : {}),
        command: newCommand.trim(),
        stage: newStage,
        ...(newWorkingDir.trim() ? { workingDir: newWorkingDir.trim() } : {}),
        ...(newOpenUrl.trim() ? { openUrl: newOpenUrl.trim() } : {}),
      })
      setConfig(saved)
      setNewName('')
      setNewCommand('')
      setNewWorkingDir('')
      setNewOpenUrl('')
      setShowAdd(false)
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [cwd, newName, newCommand, newStage, newWorkingDir, newOpenUrl, controller])

  const handleRunTask = useCallback(async (task: QuickBashTask) => {
    setError(null)
    const key = stableTaskKey(task)
    try {
      await controller.runTaskInTerminal(sessionId, task, key)
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [controller, sessionId, stableTaskKey])

  const handleRunAll = useCallback(async () => {
    const runnable = tasks.filter(task => !task.hidden && !task.disabled && (task.auto === true || (task.auto !== false && (task.stage === 'run' || task.stage === 'dev'))))
    if (runnable.length === 0) {
      setError(t('error.noRunnable'))
      return
    }
    for (const task of runnable) {
      await handleRunTask(task)
    }
  }, [tasks, handleRunTask, t])

  const handleDeleteTask = useCallback(async (task: QuickBashTask) => {
    if (!cwd) return
    setError(null)
    try {
      const saved = await controller.deleteTask(cwd, task)
      setConfig(saved)
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [cwd, controller])

  const stageLabel = (stage: StageFilter): string => {
    switch (stage) {
      case 'all': return t('stage.all')
      case 'run': return t('stage.run')
      case 'dev': return t('stage.dev')
      case 'build': return t('stage.build')
      case 'install': return t('stage.install')
      case 'test': return t('stage.test')
      case 'tool': return t('stage.tool')
    }
  }

  return (
    <div className={css.root}>
      <div className={css.header}>
        <div className={css.titleGroup}>
          <div className={css.titleRow}>
            <span className={css.title}>{config?.projectName || t('header.title')}</span>
            {config?.exists
              ? (
                <span className={`${css.badge} ${css.badgeActive}`}>
                  {t('header.importedFrom', { source: config.source })} ({t('header.rev', { rev: String(config.revision) })})
                </span>
              )
              : (
                <span className={css.badge}>{t('header.noQuickbash')}</span>
              )}
          </div>
          {cwd && <span className={css.cwdLine} title={cwd}>{cwd}</span>}
        </div>
        <div className={css.actions}>
          {config?.exists
            ? (
              <button
                type="button"
                className={`${css.btn} ${css.btnPrimary}`}
                disabled={!cwd || busyScan}
                onClick={() => { void handleScanOrUpdate('update') }}
              >
                <IconScan size={13} />
                {t('action.update')}
              </button>
            )
            : (
              <button
                type="button"
                className={`${css.btn} ${css.btnPrimary}`}
                disabled={!cwd || busyScan}
                onClick={() => { void handleScanOrUpdate('scan') }}
              >
                <IconScan size={13} />
                {t('action.scan')}
              </button>
            )}
          <button
            type="button"
            className={`${css.btn} ${css.btnIcon}`}
            title={t('action.addTask')}
            aria-label={t('action.addTask')}
            disabled={!cwd}
            onClick={() => { setShowAdd(v => !v); setShowImport(false) }}
          >
            <IconPlus size={14} />
          </button>
          <button
            type="button"
            className={`${css.btn} ${css.btnIcon}`}
            title={t('action.importJson')}
            aria-label={t('action.importJson')}
            disabled={!cwd}
            onClick={() => { setShowImport(v => !v); setShowAdd(false) }}
          >
            <IconImport size={14} />
          </button>
          <button
            type="button"
            className={`${css.btn} ${css.btnIcon}`}
            title={t('action.refresh')}
            aria-label={t('action.refresh')}
            disabled={!cwd || loading}
            onClick={() => { if (cwd) void loadConfig(cwd) }}
          >
            <IconRefresh size={14} />
          </button>
        </div>
      </div>

      {activeScan && cwd && (
        <div className={css.banner}>
          <span>{activeScan.mode === 'update' ? t('scan.updateRunning') : t('scan.running')}</span>
          <div className={css.actions}>
            <button
              type="button"
              className={css.btn}
              onClick={() => controller.focusScanPane(sessionId, activeScan.scanSessionId)}
            >
              {t('action.focusScan')}
            </button>
            <button
              type="button"
              className={css.btn}
              onClick={() => controller.clearActiveScan(cwd)}
            >
              {t('action.cancel')}
            </button>
          </div>
        </div>
      )}

      {notice && !activeScan && (
        <div className={`${css.banner} ${css.bannerSuccess}`}>
          <span>{notice}</span>
          <button type="button" className={css.btn} onClick={() => setNotice(null)}>
            {t('action.cancel')}
          </button>
        </div>
      )}

      {error && (
        <div className={`${css.banner} ${css.bannerError}`}>
          <span>{error}</span>
          <button type="button" className={css.btn} onClick={() => setError(null)}>
            {t('action.cancel')}
          </button>
        </div>
      )}

      {showImport && (
        <div className={css.drawer}>
          <textarea
            className={css.textarea}
            value={importText}
            onChange={e => setImportText(e.target.value)}
            placeholder={t('import.placeholder')}
            spellCheck={false}
          />
          <div className={css.drawerActions}>
            <button type="button" className={css.btn} onClick={() => setShowImport(false)}>
              {t('action.cancel')}
            </button>
            <button
              type="button"
              className={`${css.btn} ${css.btnPrimary}`}
              disabled={!importText.trim()}
              onClick={() => { void handleImportSubmit() }}
            >
              {t('action.applyFromPaste')}
            </button>
          </div>
        </div>
      )}

      {showAdd && (
        <div className={css.drawer}>
          <div className={css.formGrid}>
            <label className={css.formField}>
              <span className={css.label}>{t('form.name')}</span>
              <input
                className={css.input}
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder={t('form.namePlaceholder')}
              />
            </label>
            <label className={css.formField}>
              <span className={css.label}>{t('form.stage')}</span>
              <select
                className={css.select}
                value={newStage}
                onChange={e => setNewStage(e.target.value as TaskStage)}
              >
                {TASK_STAGES.map(s => (
                  <option key={s} value={s}>{stageLabel(s)}</option>
                ))}
              </select>
            </label>
            <label className={`${css.formField} ${css.formFieldFull}`}>
              <span className={css.label}>{t('form.command')}</span>
              <input
                className={css.input}
                value={newCommand}
                onChange={e => setNewCommand(e.target.value)}
                placeholder={t('form.commandPlaceholder')}
              />
            </label>
            <label className={css.formField}>
              <span className={css.label}>{t('form.workingDir')}</span>
              <input
                className={css.input}
                value={newWorkingDir}
                onChange={e => setNewWorkingDir(e.target.value)}
                placeholder={t('form.workingDirPlaceholder')}
              />
            </label>
            <label className={css.formField}>
              <span className={css.label}>{t('form.openUrl')}</span>
              <input
                className={css.input}
                value={newOpenUrl}
                onChange={e => setNewOpenUrl(e.target.value)}
                placeholder={t('form.openUrlPlaceholder')}
              />
            </label>
          </div>
          <div className={css.drawerActions}>
            <button type="button" className={css.btn} onClick={() => setShowAdd(false)}>
              {t('action.cancel')}
            </button>
            <button
              type="button"
              className={`${css.btn} ${css.btnPrimary}`}
              disabled={!newCommand.trim()}
              onClick={() => { void handleAddSubmit() }}
            >
              {t('action.save')}
            </button>
          </div>
        </div>
      )}

      {tasks.length > 0 && (
        <div className={css.toolbar}>
          <div className={css.pills}>
            {(['all', ...TASK_STAGES] as const).map(stage => (
              <button
                key={stage}
                type="button"
                className={`${css.pill} ${stageFilter === stage ? css.pillActive : ''}`}
                onClick={() => setStageFilter(stage)}
              >
                {stageLabel(stage)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={css.btn}
            onClick={() => { void handleRunAll() }}
          >
            <IconPlay size={12} />
            {t('action.runAll')}
          </button>
        </div>
      )}

      <div className={css.body}>
        {!cwd && (
          <div className={css.empty}>
            <IconRunner size={28} />
            <div className={css.emptyTitle}>{t('empty.noCwd')}</div>
          </div>
        )}

        {cwd && tasks.length === 0 && !loading && (
          <div className={css.empty}>
            <IconRunner size={28} />
            <div className={css.emptyTitle}>{t('empty.title')}</div>
            <div className={css.emptyHint}>{t('empty.hint')}</div>
            <div className={css.emptyActions}>
              <button
                type="button"
                className={`${css.btn} ${css.btnPrimary}`}
                disabled={busyScan}
                onClick={() => { void handleScanOrUpdate('scan') }}
              >
                <IconScan size={13} />
                {t('action.scan')}
              </button>
              <button
                type="button"
                className={css.btn}
                onClick={() => setShowImport(true)}
              >
                <IconImport size={13} />
                {t('action.importJson')}
              </button>
            </div>
          </div>
        )}

        {visibleTasks.map((task, idx) => {
          const taskKey = stableTaskKey(task)
          const runningHandle = controller.getRunningTask(taskKey)
          const previewUrl = task.openUrl ?? (task.openResult?.kind === 'url' ? task.openResult.target : undefined)
          return (
            <div key={task.id ?? `${task.name}-${idx}`} className={css.card}>
              <div className={css.cardTop}>
                <div className={css.cardInfo}>
                  <div className={css.cardTitleRow}>
                    <span className={css.cardName}>{task.name}</span>
                    <span className={css.stageTag}>{stageLabel(task.stage ?? 'run')}</span>
                    {runningHandle && (
                      <span className={`${css.badge} ${css.badgeActive}`}>{t('status.running')}</span>
                    )}
                  </div>
                  {task.description && <div className={css.cardDesc}>{task.description}</div>}
                </div>
                <div className={css.cardActions}>
                  {runningHandle
                    ? (
                      <>
                        <button
                          type="button"
                          className={css.btn}
                          title={t('action.viewTerminal')}
                          onClick={() => controller.focusTaskTerminal(taskKey)}
                        >
                          <IconTerminal size={13} />
                          {t('action.viewTerminal')}
                        </button>
                        <button
                          type="button"
                          className={`${css.btn} ${css.btnDanger} ${css.btnIcon}`}
                          title={t('action.stop')}
                          aria-label={t('action.stop')}
                          onClick={() => controller.stopTaskTerminal(taskKey)}
                        >
                          <IconStop size={12} />
                        </button>
                      </>
                    )
                    : (
                      <button
                        type="button"
                        className={`${css.btn} ${css.btnPrimary}`}
                        disabled={task.disabled}
                        onClick={() => { void handleRunTask(task) }}
                      >
                        <IconPlay size={12} />
                        {t('action.run')}
                      </button>
                    )}
                  {previewUrl && (
                    <button
                      type="button"
                      className={`${css.btn} ${css.btnIcon}`}
                      title={t('action.openUrl')}
                      aria-label={t('action.openUrl')}
                      onClick={() => { window.open(previewUrl, '_blank', 'noopener,noreferrer') }}
                    >
                      <IconExternal size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    className={`${css.btn} ${css.btnIcon}`}
                    title={t('action.delete')}
                    aria-label={t('action.delete')}
                    onClick={() => { void handleDeleteTask(task) }}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
              <div className={css.cmdBox}>
                {task.command}
                {task.args && task.args.length > 0 ? ` ${task.args.join(' ')}` : ''}
              </div>
              {(task.workingDir || task.port) && (
                <div className={css.cardMeta}>
                  {task.workingDir && <span>{t('meta.dir', { dir: task.workingDir })}</span>}
                  {task.port && <span>{t('meta.port', { port: String(task.port) })}</span>}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
