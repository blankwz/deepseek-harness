/**
 * Clickable Project Picker pill + viewport-aware Popover for selecting Global,
 * an existing DSH project folder, or adding a new local project folder (zero emojis).
 */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { ProjectRecord } from '../types.ts'
import type { TaskBoardLocaleKey } from './locales.ts'
import styles from './TaskBoardPage.module.css'

export interface ProjectPickerProps {
  selectedProjectId: string
  projects: readonly ProjectRecord[]
  t: Record<TaskBoardLocaleKey, string>
  onSelectProject: (projectId: string) => void
  onAddProject: (path: string, name?: string) => Promise<ProjectRecord | null>
}

function FolderIcon(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 4.5C2 3.7 2.7 3 3.5 3H6.4L7.9 4.5H12.5C13.3 4.5 14 5.2 14 6V11.5C14 12.3 13.3 13 12.5 13H3.5C2.7 13 2 12.3 2 11.5V4.5Z" />
    </svg>
  )
}

export function ProjectPicker({
  selectedProjectId,
  projects,
  t,
  onSelectProject,
  onAddProject,
}: ProjectPickerProps): ReactNode {
  const [open, setOpen] = useState(false)
  const [newPath, setNewPath] = useState('')
  const [newName, setNewName] = useState('')
  const [adding, setAdding] = useState(false)
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>({})
  const containerRef = useRef<HTMLDivElement | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)

  const updatePosition = () => {
    const btn = buttonRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const width = 300
    const estHeight = 330
    const margin = 12
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin))
    const openUpward = rect.bottom + 6 + estHeight > window.innerHeight && rect.top > 240
    if (openUpward) {
      setPopoverStyle({ left, width, bottom: Math.max(margin, window.innerHeight - rect.top + 6) })
    }
    else {
      setPopoverStyle({ left, width, top: Math.min(rect.bottom + 6, window.innerHeight - estHeight - margin) })
    }
  }

  useEffect(() => {
    if (!open) return
    updatePosition()
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onReposition = () => updatePosition()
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

  const selected = projects.find(p => p.id === selectedProjectId)
  const isSpecific = Boolean(selected && selected.id !== 'proj-global')
  const pillLabel = isSpecific && selected ? selected.name : t.addProjectBtn

  const handleAdd = async () => {
    if (!newPath.trim() || adding) return
    setAdding(true)
    try {
      const created = await onAddProject(newPath.trim(), newName.trim() || undefined)
      if (created) {
        onSelectProject(created.id)
        setNewPath('')
        setNewName('')
        setOpen(false)
      }
    }
    finally {
      setAdding(false)
    }
  }

  return (
    <div ref={containerRef} className={styles.assigneeWrap} onClick={e => e.stopPropagation()}>
      <button
        ref={buttonRef}
        type="button"
        className={`${styles.assigneePill} ${isSpecific ? styles.assigneePillActive : ''}`}
        onClick={() => setOpen(v => !v)}
        title={isSpecific && selected ? `${selected.name} (${selected.cwd})` : t.globalProjectHint}
      >
        <FolderIcon />
        <span className={styles.assigneePillText}>{pillLabel}</span>
      </button>

      {open && (
        <div className={styles.assigneePopover} style={popoverStyle}>
          <div className={styles.popoverList}>
            <button
              type="button"
              className={`${styles.popoverOption} ${!isSpecific ? styles.popoverOptionSelected : ''}`}
              onClick={() => {
                onSelectProject('proj-global')
                setOpen(false)
              }}
            >
              <span className={styles.popoverOptionTitle}>{t.globalProject}</span>
              <span className={styles.popoverOptionSub}>{t.globalProjectHint}</span>
            </button>

            {projects.filter(p => p.id !== 'proj-global').map(proj => (
              <button
                key={proj.id}
                type="button"
                className={`${styles.popoverOption} ${selectedProjectId === proj.id ? styles.popoverOptionSelected : ''}`}
                onClick={() => {
                  onSelectProject(proj.id)
                  setOpen(false)
                }}
              >
                <span className={styles.popoverOptionTitle}>{proj.name}</span>
                <span className={styles.popoverOptionSub}>{proj.cwd}</span>
              </button>
            ))}
          </div>

          <div style={{ borderTop: '1px solid var(--dsw-alias-border-l2)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input
              type="text"
              className={styles.popoverSearch}
              placeholder={t.addProjectPathPlaceholder}
              value={newPath}
              onChange={e => setNewPath(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                className={styles.popoverSearch}
                placeholder={t.addProjectNamePlaceholder}
                value={newName}
                onChange={e => setNewName(e.target.value)}
              />
              <button
                type="button"
                disabled={adding || !newPath.trim()}
                className={`${styles.btn} ${styles.btnPrimary} ${styles.btnSmall}`}
                onClick={() => void handleAdd()}
              >
                {t.addProjectConfirm}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
