/**
 * Console (Auto-Learn & Autopilot) tab for LessonDeck:
 * - Compact 3-stat distilled counter strip
 * - Conditional GitHub CLI login prompt when unauthenticated
 * - Model + duration 1-click auto-learn runner
 * - Clean grouped list of 4 background autopilot switches
 */

import { useState, type ReactNode } from 'react'
import {
  DEFAULT_LESSONDECK_PREFS,
  type LessonDeckOverviewPayload,
  type LessonDeckPrefs,
} from '../shared/contract.ts'
import { IconTerminal } from './icons.tsx'
import type { SidebarLessonDeckKey } from './locales.ts'
import css from './LessonDeckBody.module.css'

type TranslateFn = (key: SidebarLessonDeckKey, params?: Record<string, string>) => string

export interface ConsoleTabProps {
  readonly t: TranslateFn
  readonly online: boolean
  readonly overview: LessonDeckOverviewPayload | null
  readonly busy: string | null
  readonly selectedModel: string
  readonly duration: string
  readonly learnTarget: string
  readonly onSelectModel: (model: string) => void
  readonly onSelectDuration: (dur: string) => void
  readonly onChangeLearnTarget: (target: string) => void
  readonly onStartLearn: () => Promise<void>
  readonly onStopLearn: () => Promise<void>
  readonly onTogglePref: (patch: Partial<LessonDeckPrefs>) => Promise<void>
  readonly onOpenGhLogin: () => Promise<void>
  readonly onRecheck: () => Promise<void>
  readonly onRunRadar: () => Promise<void>
  readonly onSyncNow: () => Promise<void>
  readonly onExportPairing: () => Promise<void>
  readonly onImportPairing: (code: string) => Promise<boolean>
}

function formatElapsed(t: TranslateFn, sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return t('learn.fmtHm', { h: String(h), m: String(m) })
  if (m > 0) return t('learn.fmtMs', { m: String(m), s: String(s % 60) })
  return t('learn.fmtS', { s: String(s) })
}

function ToggleSwitch({
  checked,
  onClick,
}: {
  readonly checked: boolean
  readonly onClick: () => void
}): ReactNode {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onClick}
      className={`${css.toggle} ${checked ? css.toggleOn : ''}`}
    >
      <span className={`${css.toggleThumb} ${checked ? css.toggleThumbOn : ''}`} />
    </button>
  )
}

export function ConsoleTab({
  t,
  online,
  overview,
  busy,
  selectedModel,
  duration,
  learnTarget,
  onSelectModel,
  onSelectDuration,
  onChangeLearnTarget,
  onStartLearn,
  onStopLearn,
  onTogglePref,
  onOpenGhLogin,
  onRecheck,
  onRunRadar,
  onSyncNow,
  onExportPairing,
  onImportPairing,
}: ConsoleTabProps): ReactNode {
  const [pairingOpen, setPairingOpen] = useState(false)
  const [pairingCodeInput, setPairingCodeInput] = useState('')
  const prefs: LessonDeckPrefs = overview?.prefs ?? DEFAULT_LESSONDECK_PREFS

  return (
    <div className={css.stack}>
      {online && overview && !overview.ghAuthenticated && (
        <section className={`${css.card} ${css.cardWarn}`}>
          <p className={css.sectionTitle}>{t('learn.ghTitle')}</p>
          {overview.ghMessage && <p className={css.muted}>{overview.ghMessage}</p>}
          <div className={css.btnRow}>
            <button
              type="button"
              className={`${css.btn} ${css.btnPrimary}`}
              onClick={() => { void onOpenGhLogin() }}
            >
              <IconTerminal />
              {t('learn.ghOpenTerm')}
            </button>
            <button
              type="button"
              className={css.btn}
              onClick={() => { void onRecheck() }}
            >
              {t('learn.ghRecheck')}
            </button>
          </div>
        </section>
      )}

      {/* 3-cell compact distilled stats */}
      <div className={css.statsGrid}>
        <div className={css.statCell}>
          <span className={css.statValue}>{overview?.counts.lessons ?? 0}</span>
          <span className={css.statLabel}>{t('learn.statLessons')}</span>
        </div>
        <div className={css.statCell}>
          <span className={css.statValue}>{overview?.counts.rules ?? 0}</span>
          <span className={css.statLabel}>{t('learn.statRules')}</span>
        </div>
        <div className={css.statCell}>
          <span className={css.statValue}>{overview?.counts.refinedSpecs ?? 0}</span>
          <span className={css.statLabel}>{t('learn.statSpecs')}</span>
        </div>
      </div>

      {/* Auto-learn runner */}
      <section className={css.card}>
        {overview?.learn.running ? (
          <>
            <p className={css.sectionTitle}>{t('learn.runningTitle')}</p>
            <div className={css.rowBetween}>
              <span className={css.mono}>
                {t('learn.elapsed', { elapsed: formatElapsed(t, overview.learn.elapsedSec) })}
                {overview.learn.stageLabel ? ` · ${overview.learn.stageLabel}` : ''}
              </span>
              <button
                type="button"
                disabled={busy === 'learn-stop'}
                onClick={() => { void onStopLearn() }}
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
            <label className={css.fieldLabel}>{t('learn.modelLabel')}</label>
            <select
              className={css.select}
              value={selectedModel}
              onChange={(e) => { onSelectModel(e.target.value) }}
            >
              {(overview?.learn.models.length ?? 0) === 0 && (
                <option value="">{t('learn.modelDefault')}</option>
              )}
              {(overview?.learn.models ?? []).map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>

            <label className={css.fieldLabel}>{t('learn.durationLabel')}</label>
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
                  onClick={() => { onSelectDuration(val) }}
                  className={`${css.durBtn} ${duration === val ? css.durBtnActive : ''}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <input
              className={css.input}
              value={learnTarget}
              onChange={(e) => { onChangeLearnTarget(e.target.value) }}
              placeholder={t('learn.targetPlaceholder')}
            />

            <div className={css.formFooter}>
              <button
                type="button"
                disabled={!online || busy === 'learn-start'}
                onClick={() => { void onStartLearn() }}
                className={`${css.btn} ${css.btnPrimary}`}
              >
                {t('learn.startBtn')}
              </button>
            </div>
          </>
        )}
      </section>

      {/* Clean grouped autopilot list */}
      <section className={css.listGroup}>
        <div className={css.listGroupHeader}>
          <span className={css.sectionTitle}>{t('auto.sectionTitle')}</span>
        </div>

        <div className={css.listRow}>
          <div className={css.listRowText}>
            <p className={css.rowTitle}>{t('auto.giantTitle')}</p>
            <p className={css.muted}>{t('auto.giantDesc')}</p>
          </div>
          <ToggleSwitch
            checked={prefs.autoGiantMode}
            onClick={() => { void onTogglePref({ autoGiantMode: !prefs.autoGiantMode }) }}
          />
        </div>

        <div className={css.listRow}>
          <div className={css.listRowText}>
            <p className={css.rowTitle}>{t('auto.radarTitle')}</p>
            <p className={css.muted}>{t('auto.radarDesc')}</p>
            {online && (
              <div className={css.inlineActions}>
                <button
                  type="button"
                  disabled={busy === 'radar'}
                  onClick={() => { void onRunRadar() }}
                  className={css.linkBtn}
                >
                  {t('auto.radarNow')}
                </button>
              </div>
            )}
          </div>
          <ToggleSwitch
            checked={prefs.autoPersonalRadar}
            onClick={() => { void onTogglePref({ autoPersonalRadar: !prefs.autoPersonalRadar }) }}
          />
        </div>

        <div className={css.listRow}>
          <div className={css.listRowText}>
            <p className={css.rowTitle}>{t('auto.syncTitle')}</p>
            <p className={css.muted}>{t('auto.syncDesc')}</p>
            {online && (
              <div className={css.inlineActions}>
                <button
                  type="button"
                  className={css.linkBtn}
                  onClick={() => { setPairingOpen(v => !v) }}
                >
                  {t('auto.pairingToggle')}
                </button>
                <button
                  type="button"
                  disabled={busy === 'sync'}
                  className={css.linkBtn}
                  onClick={() => { void onSyncNow() }}
                >
                  {t('auto.syncNow')}
                </button>
              </div>
            )}
            {pairingOpen && online && (
              <div className={css.pairingDrawer}>
                <button
                  type="button"
                  className={css.btn}
                  onClick={() => { void onExportPairing() }}
                >
                  {t('auto.copyCode')}
                </button>
                <div className={css.btnRow}>
                  <input
                    className={`${css.input} ${css.mono} ${css.flexOne}`}
                    value={pairingCodeInput}
                    onChange={(e) => { setPairingCodeInput(e.target.value) }}
                    placeholder={t('auto.pastePlaceholder')}
                  />
                  <button
                    type="button"
                    disabled={!pairingCodeInput.trim()}
                    className={`${css.btn} ${css.btnPrimary}`}
                    onClick={() => {
                      void onImportPairing(pairingCodeInput.trim()).then((ok) => {
                        if (ok) setPairingCodeInput('')
                      })
                    }}
                  >
                    {t('auto.importBtn')}
                  </button>
                </div>
              </div>
            )}
          </div>
          <ToggleSwitch
            checked={prefs.autoCloudSync}
            onClick={() => { void onTogglePref({ autoCloudSync: !prefs.autoCloudSync }) }}
          />
        </div>

        <div className={css.listRow}>
          <div className={css.listRowText}>
            <p className={css.rowTitle}>{t('auto.treeTitle')}</p>
            <p className={css.muted}>{t('auto.treeDesc')}</p>
          </div>
          <ToggleSwitch
            checked={prefs.autoDistillAndTree}
            onClick={() => { void onTogglePref({ autoDistillAndTree: !prefs.autoDistillAndTree }) }}
          />
        </div>
      </section>
    </div>
  )
}
