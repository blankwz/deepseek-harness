/**
 * Workflow (Playbook) tab for LessonDeck:
 * - Built-in Standing-on-Giants workflows + user-created custom workflows
 * - Numbered stage stepper with completed/active indicators
 * - Clean current-stage card: goal, handoff, collapsible prompt preview, and 1-click send & advance
 */

import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import {
  BUILTIN_DSH_PLAYBOOKS,
  buildPlaybookStagePrompt,
  type DeckPlaybook,
} from '../shared/contract.ts'
import {
  IconCheck,
  IconCopy,
  IconPlus,
  IconRefresh,
  IconSend,
  IconTrash,
} from './icons.tsx'
import {
  loadCustomPlaybooks,
  saveCustomPlaybooks,
} from './local-deck-store.ts'
import type { SidebarLessonDeckKey } from './locales.ts'
import css from './LessonDeckBody.module.css'

type TranslateFn = (key: SidebarLessonDeckKey, params?: Record<string, string>) => string

export interface WorkflowTabProps {
  readonly t: TranslateFn
  readonly cwd: string
  readonly gateCmd: string
  readonly busy: string | null
  readonly onSendToChat: (promptText: string) => Promise<void>
  readonly onCopy: (text: string) => Promise<void>
}

export function WorkflowTab({
  t,
  cwd,
  gateCmd,
  busy,
  onSendToChat,
  onCopy,
}: WorkflowTabProps): ReactNode {
  const [customFlows, setCustomFlows] = useState<DeckPlaybook[]>(() => loadCustomPlaybooks())
  const allFlows = useMemo(() => [...BUILTIN_DSH_PLAYBOOKS, ...customFlows], [customFlows])

  const [playbookId, setPlaybookId] = useState<string>(BUILTIN_DSH_PLAYBOOKS[0]?.id ?? 'giant-new-feature')
  const [stageIdx, setStageIdx] = useState(0)
  const [showPrompt, setShowPrompt] = useState(false)
  const [copied, setCopied] = useState(false)

  // New custom workflow form state
  const [creating, setCreating] = useState(false)
  const [flowName, setFlowName] = useState('')
  const [flowSummary, setFlowSummary] = useState('')
  const [flowStages, setFlowStages] = useState('')

  const activePlaybook = useMemo(
    () => allFlows.find(p => p.id === playbookId) ?? allFlows[0]!,
    [allFlows, playbookId],
  )
  const isCustom = customFlows.some(f => f.id === activePlaybook.id)
  const clampedIdx = Math.min(stageIdx, Math.max(0, activePlaybook.stages.length - 1))
  const currentStage = activePlaybook.stages[clampedIdx]
  const prevStage = clampedIdx > 0 ? activePlaybook.stages[clampedIdx - 1] : undefined

  const stagePrompt = useMemo(() => {
    if (!currentStage) return ''
    return buildPlaybookStagePrompt(currentStage, prevStage, cwd, gateCmd)
  }, [currentStage, prevStage, cwd, gateCmd])

  const handleCreateFlow = (e: FormEvent): void => {
    e.preventDefault()
    const name = flowName.trim()
    const stageNames = flowStages
      .split(/[,，、\n]/)
      .map(s => s.trim())
      .filter(Boolean)
    if (!name || stageNames.length === 0) return

    const created: DeckPlaybook = {
      id: `custom-${Date.now()}`,
      title: name,
      summary: flowSummary.trim() || name,
      stages: stageNames.map((stName, i) => ({
        name: `${i + 1}. ${stName}`,
        goal: t('playbook.customStageGoal', { idx: String(i + 1), name: stName }),
        handoff: t('playbook.customStageHandoff', { name: stName }),
        promptTemplate: t('playbook.customStagePrompt', { name: stName, cwd: '{cwd}' }),
      })),
    }
    const next = [...customFlows, created]
    setCustomFlows(next)
    saveCustomPlaybooks(next)
    setPlaybookId(created.id)
    setStageIdx(0)
    setCreating(false)
    setFlowName('')
    setFlowSummary('')
    setFlowStages('')
  }

  const handleDeleteCustom = (): void => {
    if (!isCustom) return
    const next = customFlows.filter(f => f.id !== activePlaybook.id)
    setCustomFlows(next)
    saveCustomPlaybooks(next)
    setPlaybookId(BUILTIN_DSH_PLAYBOOKS[0]?.id ?? 'giant-new-feature')
    setStageIdx(0)
  }

  return (
    <div className={css.stack}>
      {/* Flow selector + New flow action */}
      <section className={css.card}>
        <div className={css.rowBetween}>
          <span className={css.sectionTitle}>{t('playbook.title')}</span>
          <div className={css.btnRow}>
            {isCustom && (
              <button
                type="button"
                className={css.iconBtnDanger}
                title={t('playbook.deleteFlow')}
                onClick={handleDeleteCustom}
              >
                <IconTrash />
              </button>
            )}
            <button
              type="button"
              className={css.btn}
              onClick={() => { setCreating(v => !v) }}
            >
              <IconPlus />
              {t('playbook.newFlow')}
            </button>
          </div>
        </div>

        <select
          className={css.select}
          value={activePlaybook.id}
          onChange={(e) => {
            setPlaybookId(e.target.value)
            setStageIdx(0)
          }}
        >
          {allFlows.map(pb => (
            <option key={pb.id} value={pb.id}>{pb.title}</option>
          ))}
        </select>
        <p className={css.muted}>{activePlaybook.summary}</p>
      </section>

      {/* Inline create custom workflow form */}
      {creating && (
        <form onSubmit={handleCreateFlow} className={css.card}>
          <span className={css.sectionTitle}>{t('playbook.newFlow')}</span>
          <input
            className={css.input}
            value={flowName}
            onChange={(e) => { setFlowName(e.target.value) }}
            placeholder={t('playbook.flowNamePlaceholder')}
            autoFocus
          />
          <input
            className={css.input}
            value={flowSummary}
            onChange={(e) => { setFlowSummary(e.target.value) }}
            placeholder={t('playbook.flowSummaryPlaceholder')}
          />
          <textarea
            className={css.textarea}
            rows={2}
            value={flowStages}
            onChange={(e) => { setFlowStages(e.target.value) }}
            placeholder={t('playbook.flowStagesPlaceholder')}
          />
          <div className={css.formFooter}>
            <button
              type="button"
              className={css.btn}
              onClick={() => { setCreating(false) }}
            >
              {t('prompts.cancel')}
            </button>
            <button
              type="submit"
              disabled={!flowName.trim() || !flowStages.trim()}
              className={`${css.btn} ${css.btnPrimary}`}
            >
              {t('playbook.create')}
            </button>
          </div>
        </form>
      )}

      {/* Stage stepper strip */}
      <div className={css.stepper}>
        {activePlaybook.stages.map((st, idx) => {
          const isActive = idx === clampedIdx
          const isDone = idx < clampedIdx
          return (
            <button
              key={st.name}
              type="button"
              onClick={() => { setStageIdx(idx) }}
              className={`${css.stepChip} ${isActive ? css.stepChipActive : isDone ? css.stepChipDone : ''}`}
            >
              <span className={css.stepIndex}>
                {isDone ? <IconCheck /> : String(idx + 1)}
              </span>
              <span className={css.stepLabel}>{st.name.replace(/^\d+\.\s*/, '')}</span>
            </button>
          )
        })}
      </div>

      {/* Focused active stage card */}
      {currentStage && (
        <section className={css.card}>
          <div className={css.rowBetween}>
            <span className={css.cardTitle}>{currentStage.name}</span>
            <div className={css.btnRow}>
              <span className={`${css.muted} ${css.mono}`}>
                {t('playbook.stepOf', {
                  cur: String(clampedIdx + 1),
                  total: String(activePlaybook.stages.length),
                })}
              </span>
              {clampedIdx > 0 && (
                <button
                  type="button"
                  className={css.iconBtn}
                  title={t('playbook.reset')}
                  onClick={() => { setStageIdx(0) }}
                >
                  <IconRefresh />
                </button>
              )}
            </div>
          </div>

          <div className={css.metaBlock}>
            <div className={css.metaRow}>
              <span className={css.metaKey}>{t('playbook.goalLabel')}</span>
              <span className={css.metaVal}>{currentStage.goal}</span>
            </div>
            <div className={css.metaRow}>
              <span className={css.metaKey}>{t('playbook.handoffLabel')}</span>
              <span className={css.metaVal}>{currentStage.handoff}</span>
            </div>
          </div>

          <div>
            <button
              type="button"
              className={css.linkBtn}
              onClick={() => { setShowPrompt(v => !v) }}
            >
              {showPrompt ? t('playbook.hidePrompt') : t('playbook.previewPrompt')}
            </button>
            {showPrompt && (
              <pre className={css.promptPreview}>{stagePrompt}</pre>
            )}
          </div>

          <div className={css.formFooter}>
            <button
              type="button"
              className={css.btn}
              onClick={() => {
                void onCopy(stagePrompt)
                setCopied(true)
                setTimeout(() => { setCopied(false) }, 1400)
              }}
            >
              {copied ? <IconCheck /> : <IconCopy />}
              {copied ? t('prompts.copiedBadge') : t('giant.copy')}
            </button>
            <button
              type="button"
              disabled={busy === 'send'}
              className={`${css.btn} ${css.btnPrimary}`}
              onClick={() => {
                void onSendToChat(stagePrompt)
                if (clampedIdx < activePlaybook.stages.length - 1) {
                  setStageIdx(clampedIdx + 1)
                }
              }}
            >
              <IconSend />
              {clampedIdx < activePlaybook.stages.length - 1
                ? t('playbook.sendAdvance')
                : t('playbook.send')}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
