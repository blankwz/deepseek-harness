/**
 * Clickable Assignee Pill + Popover Picker for selecting a DSH Model or Bot/Preset.
 * Zero Unicode emojis; uses minimalist SVG icons and native --dsw-alias-* tokens.
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { AssigneeCatalog, AssigneeOption, AssigneeType } from '../types.ts'
import type { TaskBoardLocaleKey } from './locales.ts'
import styles from './TaskBoardPage.module.css'

export interface AssigneeSelection {
  readonly assigneeType: AssigneeType
  readonly assigneeId: string
  readonly assigneeLabel: string
  readonly autoDispatch: boolean
}

export interface AssigneePickerProps {
  assigneeType: AssigneeType
  assigneeId: string
  assigneeLabel: string
  catalog: AssigneeCatalog
  t: Record<TaskBoardLocaleKey, string>
  showAutoDispatchToggle?: boolean
  defaultAutoDispatch?: boolean
  onSelect: (selection: AssigneeSelection) => void | Promise<void>
}

function ModelIcon(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="4" width="8" height="8" rx="1.5" />
      <path d="M6.5 2V4M9.5 2V4M6.5 12V14M9.5 12V14M2 6.5H4M2 9.5H4M12 6.5H14M12 9.5H14" />
    </svg>
  )
}

function BotIcon(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="4.5" width="11" height="8.5" rx="2" />
      <path d="M8 2V4.5M6 8.5H6.01M10 8.5H10.01M6.2 11H9.8" />
    </svg>
  )
}

function AutoIcon(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5.2V8L10 9.4" />
    </svg>
  )
}

export function AssigneePicker({
  assigneeType,
  assigneeId,
  assigneeLabel,
  catalog,
  t,
  showAutoDispatchToggle = true,
  defaultAutoDispatch = true,
  onSelect,
}: AssigneePickerProps): ReactNode {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'model' | 'bot'>(assigneeType === 'bot' ? 'bot' : 'model')
  const [search, setSearch] = useState('')
  const [autoDispatch, setAutoDispatch] = useState(defaultAutoDispatch)
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>({})
  const containerRef = useRef<HTMLDivElement | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)

  const updatePopoverPosition = () => {
    const btn = buttonRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const popoverWidth = 280
    const estHeight = 340
    const margin = 12
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - popoverWidth - margin))
    const openUpward = rect.bottom + 6 + estHeight > window.innerHeight && rect.top > 240
    if (openUpward) {
      setPopoverStyle({ left, bottom: Math.max(margin, window.innerHeight - rect.top + 6) })
    }
    else {
      setPopoverStyle({ left, top: Math.min(rect.bottom + 6, window.innerHeight - estHeight - margin) })
    }
  }

  useEffect(() => {
    if (!open) return
    updatePopoverPosition()
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onReposition = () => updatePopoverPosition()
    document.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onReposition)
    window.addEventListener('scroll', onReposition, true)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onReposition)
      window.removeEventListener('scroll', onReposition, true)
    }
  }, [open])

  const options = useMemo(() => {
    const list: readonly AssigneeOption[] = tab === 'model' ? catalog.models : catalog.bots
    const q = search.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      item =>
        item.label.toLowerCase().includes(q)
        || item.id.toLowerCase().includes(q)
        || (item.provider ?? '').toLowerCase().includes(q),
    )
  }, [catalog, tab, search])

  const handleChoose = (opt: AssigneeOption | null) => {
    setOpen(false)
    if (!opt) {
      void onSelect({
        assigneeType: 'unassigned',
        assigneeId: '',
        assigneeLabel: '',
        autoDispatch: false,
      })
      return
    }
    void onSelect({
      assigneeType: opt.type,
      assigneeId: opt.id,
      assigneeLabel: opt.label,
      autoDispatch,
    })
  }

  const displayLabel = assigneeLabel || t.assigneeAuto

  return (
    <div
      ref={containerRef}
      className={styles.assigneeWrap}
      onClick={e => e.stopPropagation()}
    >
      <button
        ref={buttonRef}
        type="button"
        className={`${styles.assigneePill} ${assigneeType !== 'unassigned' ? styles.assigneePillActive : ''}`}
        onClick={() => setOpen(v => !v)}
        title={t.assigneeSelectTitle}
      >
        {assigneeType === 'model' ? <ModelIcon /> : assigneeType === 'bot' ? <BotIcon /> : <AutoIcon />}
        <span className={styles.assigneePillText}>{displayLabel}</span>
      </button>

      {open && (
        <div className={styles.assigneePopover} style={popoverStyle}>
          <div className={styles.popoverTabs}>
            <button
              type="button"
              className={`${styles.popoverTab} ${tab === 'model' ? styles.popoverTabActive : ''}`}
              onClick={() => setTab('model')}
            >
              <ModelIcon />
              <span>{`${t.assigneeTabModels} (${catalog.models.length})`}</span>
            </button>
            <button
              type="button"
              className={`${styles.popoverTab} ${tab === 'bot' ? styles.popoverTabActive : ''}`}
              onClick={() => setTab('bot')}
            >
              <BotIcon />
              <span>{`${t.assigneeTabBots} (${catalog.bots.length})`}</span>
            </button>
          </div>

          <input
            type="text"
            autoFocus
            className={styles.popoverSearch}
            placeholder={t.assigneeSearchPlaceholder}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />

          <div className={styles.popoverList}>
            <button
              type="button"
              className={`${styles.popoverOption} ${assigneeType === 'unassigned' ? styles.popoverOptionSelected : ''}`}
              onClick={() => handleChoose(null)}
            >
              <span className={styles.popoverOptionTitle}>{t.assigneeAuto}</span>
              <span className={styles.popoverOptionSub}>{t.assigneeAutoHint}</span>
            </button>

            {options.length === 0 && (
              <div className={styles.popoverEmpty}>{t.assigneeEmpty}</div>
            )}

            {options.map((opt) => {
              const selected = assigneeType === opt.type && assigneeId === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`${styles.popoverOption} ${selected ? styles.popoverOptionSelected : ''}`}
                  onClick={() => handleChoose(opt)}
                >
                  <div className={styles.popoverOptionRow}>
                    <span className={styles.popoverOptionTitle}>{opt.label}</span>
                    {opt.provider && <span className={styles.popoverOptionBadge}>{opt.provider}</span>}
                    {opt.badge && <span className={styles.popoverOptionBadge}>{opt.badge}</span>}
                  </div>
                  {opt.description && <span className={styles.popoverOptionSub}>{opt.description}</span>}
                </button>
              )
            })}
          </div>

          {showAutoDispatchToggle && (
            <label className={styles.popoverFooterToggle}>
              <input
                type="checkbox"
                checked={autoDispatch}
                onChange={e => setAutoDispatch(e.target.checked)}
              />
              <span>{t.assigneeAutoRun}</span>
            </label>
          )}
        </div>
      )}
    </div>
  )
}
