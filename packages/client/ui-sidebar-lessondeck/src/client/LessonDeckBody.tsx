/**
 * Right-sidebar LessonDeck tab body for DSH ("Quiet Deck" console layout):
 * 1. Prompts: Featured cards + Giant quick dispatch + personal saved prompts
 * 2. Workflow: Step-by-step Playbook navigator + custom workflows
 * 3. Tech trees: Mature底座 browser & 1-click cartridge mount
 * 4. Console: Auto-learn runner, distilled stats, and 4 background autopilot switches
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  DeckTechTreeDetail,
  LessonDeckOverviewPayload,
  LessonDeckPrefs,
} from '../shared/contract.ts'
import { ConsoleTab } from './ConsoleTab.tsx'
import {
  IconConsole,
  IconPrompts,
  IconRefresh,
  IconTree,
  IconWorkflow,
} from './icons.tsx'
import type { LessonDeckController } from './lessondeck-controller.ts'
import type { NS } from './locales.ts'
import { PromptsTab } from './PromptsTab.tsx'
import { TechTreeTab } from './TechTreeTab.tsx'
import { WorkflowTab } from './WorkflowTab.tsx'
import css from './LessonDeckBody.module.css'

export interface LessonDeckBodyInjected {
  readonly sessionId: SessionId
  readonly controller: LessonDeckController
}

export type LessonDeckBodyProps = PropsRuntime<'sidebar.right.pane.tab'>
  & PropsLocale<typeof NS>
  & InjectFace<LessonDeckBodyInjected>

type DeckTab = 'prompts' | 'workflow' | 'tree' | 'console'

export function LessonDeckBody({ sessionId, controller, t }: LessonDeckBodyProps): ReactNode {
  const [activeTab, setActiveTab] = useState<DeckTab>('prompts')
  const [cwd, setCwd] = useState<string | undefined>(() => controller.getCwd(sessionId))
  const [overview, setOverview] = useState<LessonDeckOverviewPayload | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Tech Tree viewer state
  const [treeIndex, setTreeIndex] = useState(0)
  const [treeDetail, setTreeDetail] = useState<DeckTechTreeDetail | null>(null)

  // Console auto-learn state
  const [selectedModel, setSelectedModel] = useState('')
  const [duration, setDuration] = useState('2h')
  const [learnTarget, setLearnTarget] = useState('')

  useEffect(() => {
    const syncCwd = (): void => {
      const next = controller.getCwd(sessionId)
      setCwd(prev => (prev === next ? prev : next))
    }
    syncCwd()
    return controller.subscribeSessions(syncCwd)
  }, [controller, sessionId])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => { setNotice(null) }, 3200)
    return () => { clearTimeout(timer) }
  }, [notice])

  const loadOverview = useCallback(async () => {
    let data: LessonDeckOverviewPayload | null = null
    try {
      data = await controller.fetchOverview(cwd)
    }
    catch (_fetchErr) {
      // Keep previous snapshot visible across transient polling errors.
      return
    }
    setOverview(data)
    if (!selectedModel && data.learn.defaultModel) {
      setSelectedModel(data.learn.defaultModel)
    }
  }, [controller, cwd, selectedModel])

  useEffect(() => {
    void loadOverview()
    const timer = setInterval(() => {
      void loadOverview()
    }, 8000)
    return () => { clearInterval(timer) }
  }, [loadOverview])

  const trees = overview?.trees ?? []
  const currentTree = trees[treeIndex] ?? trees[0]

  useEffect(() => {
    if (activeTab !== 'tree' || !currentTree || !overview?.bridgeOnline) return
    let cancelled = false
    void controller.postAction('tech-tree-detail', { treeId: currentTree.treeId }).then((res) => {
      if (!cancelled && res.ok && res.detail) {
        setTreeDetail(res.detail)
      }
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [activeTab, controller, currentTree, overview?.bridgeOnline])

  const gateCmd = overview?.gateBinHint || 'lesson-gate'
  const online = Boolean(overview?.bridgeOnline)
  const port = String(overview?.bridgePort ?? 47391)
  const runText = !online
    ? t('status.offline')
    : overview?.learn.stopping
      ? t('status.stopping')
      : overview?.learn.running
        ? t('status.learning')
        : t('status.idle')

  const dispatchToChat = async (promptText: string): Promise<void> => {
    setBusy('send')
    try {
      await controller.sendPromptToSession(sessionId, promptText)
      setNotice(t('notice.sentToChat'))
    }
    finally {
      setBusy(null)
    }
  }

  const copyPlain = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
    }
    catch (_clipErr) {
      // Ignore clipboard write rejection in restricted contexts.
      return
    }
    setNotice(t('notice.copied'))
  }

  const handleProtectWorkspace = async (): Promise<void> => {
    if (!cwd) return
    setBusy('protect')
    try {
      const res = await controller.postAction('protect-project', { cwd })
      if (res.ok) {
        setNotice(t('notice.protectedOk', { count: String(res.rulesCount ?? 0) }))
        await loadOverview()
      }
    }
    finally {
      setBusy(null)
    }
  }

  const handleTogglePref = async (patch: Partial<LessonDeckPrefs>): Promise<void> => {
    const res = await controller.postAction('set-prefs', patch)
    if (res.ok) {
      await loadOverview()
    }
  }

  const handleStartLearn = async (): Promise<void> => {
    setBusy('learn-start')
    try {
      const res = await controller.postAction('learn-start', {
        model: selectedModel,
        duration,
        target: learnTarget.trim(),
      })
      if (res.ok) {
        setLearnTarget('')
        setNotice(t('notice.learnStarted'))
        await loadOverview()
      }
      else if (res.error) {
        setNotice(res.error)
      }
    }
    finally {
      setBusy(null)
    }
  }

  const handleStopLearn = async (): Promise<void> => {
    setBusy('learn-stop')
    try {
      await controller.postAction('learn-stop')
      setNotice(t('notice.learnStopped'))
      await loadOverview()
    }
    finally {
      setBusy(null)
    }
  }

  const tabs: ReadonlyArray<{
    readonly id: DeckTab
    readonly label: string
    readonly icon: ReactNode
  }> = [
    { id: 'prompts', label: t('tab.prompts'), icon: <IconPrompts /> },
    { id: 'workflow', label: t('tab.workflow'), icon: <IconWorkflow /> },
    { id: 'tree', label: t('tab.tree'), icon: <IconTree /> },
    { id: 'console', label: t('tab.console'), icon: <IconConsole /> },
  ]

  return (
    <div className={css.root}>
      {/* Compact single-line status header */}
      <header className={css.statusBar}>
        <div className={css.statusGroup}>
          <span className={`${css.statusChip} ${online ? css.statusOk : css.statusBad}`}>
            <span className={css.dot} />
            {online ? t('status.online', { port }) : t('status.offline')}
          </span>
          <span className={`${css.statusMeta} ${overview?.learn.running ? css.statusWarnText : ''}`}>
            {runText}
          </span>
          {overview?.gateVersion && (
            <span className={`${css.statusMeta} ${css.mono}`}>
              {t('status.gateVer', { ver: overview.gateVersion })}
            </span>
          )}
        </div>

        <div className={css.btnRow}>
          {cwd && (
            <button
              type="button"
              disabled={busy === 'protect'}
              onClick={() => { void handleProtectWorkspace() }}
              className={`${css.guardBtn} ${overview?.projectProtected ? css.guardBtnOk : css.guardBtnWarn}`}
            >
              {overview?.projectProtected ? t('status.protected') : t('status.unprotected')}
            </button>
          )}
          {!online ? (
            <button
              type="button"
              disabled={busy === 'engine'}
              onClick={() => {
                setBusy('engine')
                void controller.postAction('ensure-engine').then(() => loadOverview()).finally(() => { setBusy(null) })
              }}
              className={`${css.btn} ${css.btnPrimary}`}
            >
              {t('status.startEngine')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => { void loadOverview() }}
              className={css.iconBtn}
              title={t('status.refresh')}
            >
              <IconRefresh />
            </button>
          )}
        </div>
      </header>

      {/* Quiet Deck underline navigation: Prompts | Workflow | Tech trees | Console */}
      <nav className={css.tabNav} role="tablist">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => { setActiveTab(tab.id) }}
              className={`${css.tabBtn} ${isActive ? css.tabBtnActive : ''}`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {isActive && <span aria-hidden="true" className={css.tabIndicator} />}
            </button>
          )
        })}
      </nav>

      {notice && <div className={css.notice}>{notice}</div>}

      <main className={css.body}>
        {activeTab === 'prompts' && (
          <PromptsTab
            t={t}
            cwd={cwd ?? '.'}
            gateCmd={gateCmd}
            projectStacks={overview?.projectStacks ?? []}
            cards={overview?.cards ?? []}
            busy={busy}
            onSendToChat={dispatchToChat}
            onCopy={copyPlain}
          />
        )}

        {activeTab === 'workflow' && (
          <WorkflowTab
            t={t}
            cwd={cwd ?? '.'}
            gateCmd={gateCmd}
            busy={busy}
            onSendToChat={dispatchToChat}
            onCopy={copyPlain}
          />
        )}

        {activeTab === 'tree' && (
          <TechTreeTab
            t={t}
            online={online}
            cwd={cwd ?? '.'}
            gateCmd={gateCmd}
            trees={trees}
            treeIndex={treeIndex}
            treeDetail={treeDetail}
            busy={busy}
            onSelectTree={setTreeIndex}
            onSendToChat={dispatchToChat}
          />
        )}

        {activeTab === 'console' && (
          <ConsoleTab
            t={t}
            online={online}
            overview={overview}
            busy={busy}
            selectedModel={selectedModel}
            duration={duration}
            learnTarget={learnTarget}
            onSelectModel={setSelectedModel}
            onSelectDuration={setDuration}
            onChangeLearnTarget={setLearnTarget}
            onStartLearn={handleStartLearn}
            onStopLearn={handleStopLearn}
            onTogglePref={handleTogglePref}
            onOpenGhLogin={() => controller.openGhLoginTerminal(sessionId)}
            onRecheck={loadOverview}
            onRunRadar={async () => {
              setBusy('radar')
              try {
                const r = await controller.postAction('radar-scan')
                if (r.ok) setNotice(t('notice.radarOk', { count: String(r.learned ?? 0) }))
              }
              finally {
                setBusy(null)
              }
            }}
            onSyncNow={async () => {
              setBusy('sync')
              try {
                const r = await controller.postAction('sync-now')
                if (r.ok) {
                  setNotice(t('notice.syncOk', {
                    pulled: String(r.pulled ?? 0),
                    pushed: String(r.pushed ?? 0),
                  }))
                }
              }
              finally {
                setBusy(null)
              }
            }}
            onExportPairing={async () => {
              const r = await controller.postAction('export-pairing')
              if (r.ok && r.code) await copyPlain(r.code)
            }}
            onImportPairing={async (code: string) => {
              const r = await controller.postAction('import-pairing', { code })
              if (r.ok) {
                setNotice(t('notice.syncOk', {
                  pulled: String(r.pulled ?? 0),
                  pushed: String(r.pushed ?? 0),
                }))
                return true
              }
              return false
            }}
          />
        )}
      </main>
    </div>
  )
}
