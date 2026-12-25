/**
 * Right-sidebar LessonDeck tab body for DSH:
 * 1. Navigator (workflow playbooks, sanitized cards, and 1-click Standing-on-Giants dispatch to active chat)
 * 2. Tech trees (narrow stacked cards or fullscreen multi-column matrix with 1-click cartridge mount)
 * 3. Auto-learn (model + duration 1-click start, on-demand gh terminal login, and 4 background autopilot switches)
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  BUILTIN_DSH_PLAYBOOKS,
  buildGiantConsultPrompt,
  buildMountTechNodePrompt,
  buildPlaybookStagePrompt,
  DEFAULT_LESSONDECK_PREFS,
  type DeckTechTreeDetail,
  type LessonDeckOverviewPayload,
  type LessonDeckPrefs,
} from '../shared/contract.ts'
import { IconRefresh, IconSend, IconTerminal } from './icons.tsx'
import type { LessonDeckController } from './lessondeck-controller.ts'
import type { NS } from './locales.ts'
import css from './LessonDeckBody.module.css'

export interface LessonDeckBodyInjected {
  readonly sessionId: SessionId
  readonly controller: LessonDeckController
}

export type LessonDeckBodyProps = PropsRuntime<'sidebar.right.pane.tab'>
  & PropsLocale<typeof NS>
  & InjectFace<LessonDeckBodyInjected>

type SubTab = 'guide' | 'tree' | 'learn'

export function LessonDeckBody({ sessionId, controller, t }: LessonDeckBodyProps): ReactNode {
  const [subTab, setSubTab] = useState<SubTab>('guide')
  const [cwd, setCwd] = useState<string | undefined>(() => controller.getCwd(sessionId))
  const [overview, setOverview] = useState<LessonDeckOverviewPayload | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Capsule 1: Giant quick dispatch & Playbook runner
  const [giantGoal, setGiantGoal] = useState('')
  const [playbookId, setPlaybookId] = useState<string>(BUILTIN_DSH_PLAYBOOKS[0]?.id ?? 'giant-new-feature')
  const [stageIdx, setStageIdx] = useState(0)
  const [cardQuery, setCardQuery] = useState('')

  // Capsule 2: Tech Tree viewer
  const [treeIndex, setTreeIndex] = useState(0)
  const [treeDetail, setTreeDetail] = useState<DeckTechTreeDetail | null>(null)

  // Capsule 3: Minimal Auto-Learn & Pairing drawer
  const [selectedModel, setSelectedModel] = useState('')
  const [duration, setDuration] = useState('2h')
  const [learnTarget, setLearnTarget] = useState('')
  const [pairingOpen, setPairingOpen] = useState(false)
  const [pairingCodeInput, setPairingCodeInput] = useState('')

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

  const formatElapsed = useCallback((sec: number): string => {
    const s = Math.max(0, Math.floor(sec))
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    if (h > 0) return t('learn.fmtHm', { h: String(h), m: String(m) })
    if (m > 0) return t('learn.fmtMs', { m: String(m), s: String(s % 60) })
    return t('learn.fmtS', { s: String(s) })
  }, [t])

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
    if (subTab !== 'tree' || !currentTree || !overview?.bridgeOnline) return
    let cancelled = false
    void controller.postAction('tech-tree-detail', { treeId: currentTree.treeId }).then((res) => {
      if (!cancelled && res.ok && res.detail) {
        setTreeDetail(res.detail)
      }
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [controller, currentTree, overview?.bridgeOnline, subTab])

  const gateCmd = overview?.gateBinHint || 'lesson-gate'
  const prefs: LessonDeckPrefs = overview?.prefs ?? DEFAULT_LESSONDECK_PREFS

  const activePlaybook = useMemo(
    () => BUILTIN_DSH_PLAYBOOKS.find(p => p.id === playbookId) ?? BUILTIN_DSH_PLAYBOOKS[0]!,
    [playbookId],
  )
  const clampedStageIdx = Math.min(stageIdx, Math.max(0, activePlaybook.stages.length - 1))
  const currentStage = activePlaybook.stages[clampedStageIdx]
  const prevStage = clampedStageIdx > 0 ? activePlaybook.stages[clampedStageIdx - 1] : undefined

  const filteredCards = useMemo(() => {
    const list = overview?.cards ?? []
    const q = cardQuery.trim().toLowerCase()
    if (!q) return list.slice(0, 8)
    return list
      .filter(c => `${c.title} ${c.summary} ${c.copyText}`.toLowerCase().includes(q))
      .slice(0, 10)
  }, [cardQuery, overview?.cards])

  const dispatchToChat = async (promptText: string) => {
    setBusy('send')
    try {
      await controller.sendPromptToSession(sessionId, promptText)
      setNotice(t('notice.sentToChat'))
    }
    finally {
      setBusy(null)
    }
  }

  const copyPlain = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
    }
    catch (_clipErr) {
      // Ignore clipboard write rejection in restricted contexts.
      return
    }
    setNotice(t('notice.copied'))
  }

  const handleProtectWorkspace = async () => {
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

  const handleTogglePref = async (patch: Partial<LessonDeckPrefs>) => {
    const res = await controller.postAction('set-prefs', patch)
    if (res.ok) {
      await loadOverview()
    }
  }

  const handleStartLearn = async () => {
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

  const handleStopLearn = async () => {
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

  const online = Boolean(overview?.bridgeOnline)
  const port = String(overview?.bridgePort ?? 47391)
  const runText = !online
    ? t('status.offline')
    : overview?.learn.stopping
      ? t('status.stopping')
      : overview?.learn.running
        ? t('status.learning')
        : t('status.idle')

  return (
    <div className={css.root}>
      {/* Top Gate Version / Connection / Runtime Status Strip */}
      <header className={css.statusBar}>
        <div className={css.statusGroup}>
          <span className={`${css.pill} ${css.mono}`}>
            {t('status.gateVer', { ver: overview?.gateVersion || '-' })}
          </span>
          <span className={`${css.pill} ${online ? css.pillOk : css.pillBad}`}>
            <span className={css.dot} />
            {online ? t('status.online', { port }) : t('status.offline')}
          </span>
          <span className={`${css.pill} ${overview?.learn.running ? css.pillWarn : ''}`}>
            {runText}
          </span>
        </div>

        <div className={css.btnRow}>
          {cwd && (
            <button
              type="button"
              disabled={busy === 'protect'}
              onClick={() => { void handleProtectWorkspace() }}
              className={`${css.pill} ${overview?.projectProtected ? css.pillOk : css.pillWarn}`}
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
              className={css.btn}
              title={t('status.refresh')}
            >
              <IconRefresh />
            </button>
          )}
        </div>
      </header>

      {/* 3 Core Capsules */}
      <div className={css.navRow}>
        <div className={css.segmented} role="tablist">
          {(['guide', 'tree', 'learn'] as const).map(id => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={subTab === id}
              onClick={() => { setSubTab(id) }}
              className={`${css.segBtn} ${subTab === id ? css.segBtnActive : ''}`}
            >
              {id === 'guide' ? t('tab.guide') : id === 'tree' ? t('tab.tree') : t('tab.learn')}
            </button>
          ))}
        </div>
      </div>

      {notice && <div className={css.notice}>{notice}</div>}

      <div className={css.body}>
        {/* Capsule 1: Workflow & Giant Navigator */}
        {subTab === 'guide' && (
          <>
            <section className={css.card}>
              <p className={css.sectionTitle}>{t('giant.title')}</p>
              <textarea
                className={css.textarea}
                value={giantGoal}
                onChange={(e) => { setGiantGoal(e.target.value) }}
                placeholder={t('giant.placeholder')}
              />
              <div className={css.rowBetween}>
                <span className={`${css.muted} ${css.mono}`}>
                  {overview?.projectStacks.length ? overview.projectStacks.join(', ') : (cwd ?? '')}
                </span>
                <div className={css.btnRow}>
                  <button
                    type="button"
                    className={css.btn}
                    onClick={() => { void copyPlain(buildGiantConsultPrompt(giantGoal, cwd ?? '.', gateCmd)) }}
                  >
                    {t('giant.copy')}
                  </button>
                  <button
                    type="button"
                    disabled={busy === 'send'}
                    className={`${css.btn} ${css.btnPrimary}`}
                    onClick={() => {
                      const prompt = buildGiantConsultPrompt(giantGoal, cwd ?? '.', gateCmd)
                      void dispatchToChat(prompt)
                      setGiantGoal('')
                    }}
                  >
                    <IconSend />
                    {t('giant.send')}
                  </button>
                </div>
              </div>
            </section>

            <section className={css.card}>
              <div className={css.rowBetween}>
                <p className={css.sectionTitle}>{t('playbook.title')}</p>
                <button
                  type="button"
                  className={css.btn}
                  onClick={() => { setStageIdx(0) }}
                >
                  {t('playbook.reset')}
                </button>
              </div>
              <select
                className={css.select}
                value={activePlaybook.id}
                onChange={(e) => {
                  setPlaybookId(e.target.value)
                  setStageIdx(0)
                }}
              >
                {BUILTIN_DSH_PLAYBOOKS.map(pb => (
                  <option key={pb.id} value={pb.id}>{pb.title}</option>
                ))}
              </select>
              <p className={css.muted}>{activePlaybook.summary}</p>

              <div className={css.stageStrip}>
                {activePlaybook.stages.map((st, idx) => (
                  <button
                    key={st.name}
                    type="button"
                    onClick={() => { setStageIdx(idx) }}
                    className={`${css.stageChip} ${idx === clampedStageIdx ? css.stageChipActive : ''}`}
                  >
                    {st.name}
                  </button>
                ))}
              </div>

              {currentStage && (
                <div className={css.card}>
                  <p className={css.sectionTitle}>{currentStage.name}</p>
                  <p className={css.muted}>{currentStage.goal}</p>
                  <div className={css.btnRow}>
                    <button
                      type="button"
                      disabled={busy === 'send'}
                      className={`${css.btn} ${css.btnPrimary}`}
                      onClick={() => {
                        const text = buildPlaybookStagePrompt(currentStage, prevStage, cwd ?? '.', gateCmd)
                        void dispatchToChat(text)
                        if (clampedStageIdx < activePlaybook.stages.length - 1) {
                          setStageIdx(clampedStageIdx + 1)
                        }
                      }}
                    >
                      <IconSend />
                      {clampedStageIdx < activePlaybook.stages.length - 1
                        ? t('playbook.sendAdvance')
                        : t('playbook.send')}
                    </button>
                    <button
                      type="button"
                      className={css.btn}
                      onClick={() => {
                        void copyPlain(buildPlaybookStagePrompt(currentStage, prevStage, cwd ?? '.', gateCmd))
                      }}
                    >
                      {t('giant.copy')}
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className={css.card}>
              <p className={css.sectionTitle}>{t('cards.title')}</p>
              <input
                className={css.input}
                value={cardQuery}
                onChange={(e) => { setCardQuery(e.target.value) }}
                placeholder={t('cards.searchPlaceholder')}
              />
              {filteredCards.length === 0 ? (
                <p className={css.muted}>{t('cards.empty')}</p>
              ) : (
                filteredCards.map(c => (
                  <div key={c.id} className={css.card}>
                    <div className={css.rowBetween}>
                      <span className={css.sectionTitle}>{c.title}</span>
                      <span className={`${css.pill} ${c.trustBadge === 'pure_knowledge' ? css.pillOk : css.pillWarn}`}>
                        {c.trustBadge === 'pure_knowledge'
                          ? t('trust.pure')
                          : c.trustBadge === 'external_links'
                            ? t('trust.links')
                            : t('trust.scripts')}
                      </span>
                    </div>
                    <p className={css.muted}>{c.summary}</p>
                    <div className={css.btnRow}>
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => { void dispatchToChat(c.copyText || `${c.title}\n${c.summary}`) }}
                      >
                        <IconSend />
                        {t('playbook.send')}
                      </button>
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => { void copyPlain(c.copyText || c.summary) }}
                      >
                        {t('giant.copy')}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>
          </>
        )}

        {/* Capsule 2: Tech-Tree Mature Cartridges (Narrow & Fullscreen Responsive) */}
        {subTab === 'tree' && (
          !online || trees.length === 0 ? (
            <section className={css.card}>
              <p className={css.muted}>{t('tree.empty')}</p>
            </section>
          ) : (
            <>
              <section className={css.card}>
                <div className={css.rowBetween}>
                  <button
                    type="button"
                    className={css.btn}
                    onClick={() => { setTreeIndex(i => (i - 1 + trees.length) % trees.length) }}
                  >
                    {t('tree.prev')}
                  </button>
                  <select
                    className={css.select}
                    style={{ flex: 1, minWidth: 120 }}
                    value={treeIndex}
                    onChange={(e) => { setTreeIndex(Number(e.target.value)) }}
                  >
                    {trees.map((tr, idx) => (
                      <option key={tr.treeId} value={idx}>
                        {tr.name} ({tr.litNodes}/{tr.totalNodes})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={css.btn}
                    onClick={() => { setTreeIndex(i => (i + 1) % trees.length) }}
                  >
                    {t('tree.next')}
                  </button>
                </div>

                {currentTree && (
                  <div className={css.rowBetween}>
                    <span className={css.muted}>
                      {t('tree.litStats', {
                        lit: String(currentTree.litNodes),
                        total: String(currentTree.totalNodes),
                        carts: String(currentTree.cartridgeCount),
                      })}
                    </span>
                    <span className={`${css.muted} ${css.mono}`}>{currentTree.treeId}</span>
                  </div>
                )}
              </section>

              {treeDetail && (
                <div className={css.nodeGrid}>
                  {treeDetail.nodes.map(node => (
                    <div key={node.nodeId} className={css.card}>
                      <div className={css.rowBetween}>
                        <span className={css.sectionTitle}>{node.title}</span>
                        <span className={`${css.pill} ${node.lit ? css.pillOk : ''}`}>
                          {node.lit ? t('tree.litBadge') : t('tree.pendingBadge')}
                        </span>
                      </div>
                      <p className={css.muted}>{node.summary}</p>
                      <div className={css.rowBetween}>
                        <span className={`${css.muted} ${css.mono}`}>
                          {node.languages.length > 0 ? node.languages.join(' / ') : node.nodeId}
                        </span>
                        <button
                          type="button"
                          className={`${css.btn} ${css.btnPrimary}`}
                          onClick={() => {
                            const prompt = buildMountTechNodePrompt(
                              treeDetail.treeId,
                              node.nodeId,
                              node.title,
                              node.languages[0] ?? '',
                              cwd ?? '.',
                              gateCmd,
                            )
                            void dispatchToChat(prompt)
                          }}
                        >
                          <IconSend />
                          {t('tree.mountToChat')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )
        )}

        {/* Capsule 3: Minimal Auto-Learn & 4 Autopilot Switches */}
        {subTab === 'learn' && (
          <>
            {online && overview && !overview.ghAuthenticated && (
              <section className={`${css.card} ${css.cardWarn}`}>
                <p className={css.sectionTitle}>{t('learn.ghTitle')}</p>
                {overview.ghMessage && <p className={css.muted}>{overview.ghMessage}</p>}
                <div className={css.btnRow}>
                  <button
                    type="button"
                    className={`${css.btn} ${css.btnPrimary}`}
                    onClick={() => { void controller.openGhLoginTerminal(sessionId) }}
                  >
                    <IconTerminal />
                    {t('learn.ghOpenTerm')}
                  </button>
                  <button
                    type="button"
                    className={css.btn}
                    onClick={() => { void loadOverview() }}
                  >
                    {t('learn.ghRecheck')}
                  </button>
                </div>
              </section>
            )}

            <section className={css.card}>
              {overview?.learn.running ? (
                <>
                  <p className={css.sectionTitle}>{t('learn.runningTitle')}</p>
                  <div className={css.rowBetween}>
                    <span className={css.mono}>
                      {t('learn.elapsed', { elapsed: formatElapsed(overview.learn.elapsedSec) })}
                      {overview.learn.stageLabel ? ` · ${overview.learn.stageLabel}` : ''}
                    </span>
                    <button
                      type="button"
                      disabled={busy === 'learn-stop'}
                      onClick={() => { void handleStopLearn() }}
                      className={css.btn}
                    >
                      {t('learn.stopBtn')}
                    </button>
                  </div>
                  {overview.learn.latestLine && (
                    <p className={`${css.muted} ${css.mono}`}>{overview.learn.latestLine}</p>
                  )}
                </>
              ) : (
                <>
                  <label className={css.sectionTitle}>{t('learn.modelLabel')}</label>
                  <select
                    className={css.select}
                    value={selectedModel}
                    onChange={(e) => { setSelectedModel(e.target.value) }}
                  >
                    {(overview?.learn.models.length ?? 0) === 0 && (
                      <option value="">{t('learn.modelDefault')}</option>
                    )}
                    {(overview?.learn.models ?? []).map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>

                  <label className={css.sectionTitle}>{t('learn.durationLabel')}</label>
                  <div className={css.durGrid}>
                    {([
                      ['1h', t('learn.dur1h')],
                      ['2h', t('learn.dur2h')],
                      ['4h', t('learn.dur4h')],
                      ['8h', t('learn.dur8h')],
                    ] as const).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => { setDuration(val) }}
                        className={`${css.stageChip} ${duration === val ? css.stageChipActive : ''}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <input
                    className={css.input}
                    value={learnTarget}
                    onChange={(e) => { setLearnTarget(e.target.value) }}
                    placeholder={t('learn.targetPlaceholder')}
                  />

                  <div className={css.rowBetween}>
                    <span className={css.muted}>
                      {t('learn.statsLine', {
                        lessons: String(overview?.counts.lessons ?? 0),
                        rules: String(overview?.counts.rules ?? 0),
                        specs: String(overview?.counts.refinedSpecs ?? 0),
                      })}
                    </span>
                    <button
                      type="button"
                      disabled={!online || busy === 'learn-start'}
                      onClick={() => { void handleStartLearn() }}
                      className={`${css.btn} ${css.btnPrimary}`}
                    >
                      {t('learn.startBtn')}
                    </button>
                  </div>
                </>
              )}
            </section>

            {/* 4 Default-ON Background Autopilot Switches */}
            <section className={css.card}>
              <p className={css.sectionTitle}>{t('auto.sectionTitle')}</p>

              <div className={css.switchRow}>
                <div>
                  <p className={css.sectionTitle}>{t('auto.giantTitle')}</p>
                  <p className={css.muted}>{t('auto.giantDesc')}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.autoGiantMode}
                  onClick={() => { void handleTogglePref({ autoGiantMode: !prefs.autoGiantMode }) }}
                  className={`${css.toggle} ${prefs.autoGiantMode ? css.toggleOn : ''}`}
                >
                  <span className={`${css.toggleThumb} ${prefs.autoGiantMode ? css.toggleThumbOn : ''}`} />
                </button>
              </div>

              <div className={css.switchRow}>
                <div>
                  <p className={css.sectionTitle}>{t('auto.radarTitle')}</p>
                  <p className={css.muted}>{t('auto.radarDesc')}</p>
                  {online && (
                    <button
                      type="button"
                      disabled={busy === 'radar'}
                      onClick={() => {
                        setBusy('radar')
                        void controller.postAction('radar-scan').then((r) => {
                          if (r.ok) setNotice(t('notice.radarOk', { count: String(r.learned ?? 0) }))
                        }).finally(() => { setBusy(null) })
                      }}
                      className={css.btn}
                      style={{ marginTop: 5 }}
                    >
                      {t('auto.radarNow')}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.autoPersonalRadar}
                  onClick={() => { void handleTogglePref({ autoPersonalRadar: !prefs.autoPersonalRadar }) }}
                  className={`${css.toggle} ${prefs.autoPersonalRadar ? css.toggleOn : ''}`}
                >
                  <span className={`${css.toggleThumb} ${prefs.autoPersonalRadar ? css.toggleThumbOn : ''}`} />
                </button>
              </div>

              <div className={css.switchRow}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p className={css.sectionTitle}>{t('auto.syncTitle')}</p>
                  <p className={css.muted}>{t('auto.syncDesc')}</p>
                  {online && (
                    <div className={css.btnRow} style={{ marginTop: 5 }}>
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => { setPairingOpen(v => !v) }}
                      >
                        {t('auto.pairingToggle')}
                      </button>
                      <button
                        type="button"
                        disabled={busy === 'sync'}
                        className={css.btn}
                        onClick={() => {
                          setBusy('sync')
                          void controller.postAction('sync-now').then((r) => {
                            if (r.ok) {
                              setNotice(t('notice.syncOk', {
                                pulled: String(r.pulled ?? 0),
                                pushed: String(r.pushed ?? 0),
                              }))
                            }
                          }).finally(() => { setBusy(null) })
                        }}
                      >
                        {t('auto.syncNow')}
                      </button>
                    </div>
                  )}
                  {pairingOpen && online && (
                    <div className={css.card} style={{ marginTop: 6 }}>
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => {
                          void controller.postAction('export-pairing').then((r) => {
                            if (r.ok && r.code) void copyPlain(r.code)
                          })
                        }}
                      >
                        {t('auto.copyCode')}
                      </button>
                      <div className={css.btnRow}>
                        <input
                          className={`${css.input} ${css.mono}`}
                          style={{ flex: 1 }}
                          value={pairingCodeInput}
                          onChange={(e) => { setPairingCodeInput(e.target.value) }}
                          placeholder={t('auto.pastePlaceholder')}
                        />
                        <button
                          type="button"
                          disabled={!pairingCodeInput.trim()}
                          className={`${css.btn} ${css.btnPrimary}`}
                          onClick={() => {
                            void controller.postAction('import-pairing', { code: pairingCodeInput.trim() }).then((r) => {
                              if (r.ok) {
                                setPairingCodeInput('')
                                setNotice(t('notice.syncOk', {
                                  pulled: String(r.pulled ?? 0),
                                  pushed: String(r.pushed ?? 0),
                                }))
                              }
                            })
                          }}
                        >
                          {t('auto.importBtn')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.autoCloudSync}
                  onClick={() => { void handleTogglePref({ autoCloudSync: !prefs.autoCloudSync }) }}
                  className={`${css.toggle} ${prefs.autoCloudSync ? css.toggleOn : ''}`}
                >
                  <span className={`${css.toggleThumb} ${prefs.autoCloudSync ? css.toggleThumbOn : ''}`} />
                </button>
              </div>

              <div className={css.switchRow}>
                <div>
                  <p className={css.sectionTitle}>{t('auto.treeTitle')}</p>
                  <p className={css.muted}>{t('auto.treeDesc')}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.autoDistillAndTree}
                  onClick={() => { void handleTogglePref({ autoDistillAndTree: !prefs.autoDistillAndTree }) }}
                  className={`${css.toggle} ${prefs.autoDistillAndTree ? css.toggleOn : ''}`}
                >
                  <span className={`${css.toggleThumb} ${prefs.autoDistillAndTree ? css.toggleThumbOn : ''}`} />
                </button>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
