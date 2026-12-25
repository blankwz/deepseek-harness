/**
 * Interactive Visual Preview Annotation Overlay mounted over document/HTML previews.
 * Lets users toggle annotation mode, click anywhere on the preview to drop numbered
 * coordinate pins, write UI revision comments, and copy or send structured prompts.
 */
import { useCallback, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { VisualAnnotationStore, type VisualAnnotationPin } from './visual-annotations.ts'
import css from './VisualAnnotationOverlay.module.css'

export interface VisualAnnotationHostProps {
  readonly targetPath: string
  readonly children: ReactNode
  readonly onExportPrompt?: (prompt: string) => void
}

export function VisualAnnotationHost({ targetPath, children, onExportPrompt }: VisualAnnotationHostProps): ReactNode {
  const store = useMemo(() => new VisualAnnotationStore(), [targetPath])
  const [annotating, setAnnotating] = useState(false)
  const [pins, setPins] = useState<readonly VisualAnnotationPin[]>([])
  const [pendingPoint, setPendingPoint] = useState<{ readonly x: number; readonly y: number } | null>(null)
  const [draftComment, setDraftComment] = useState('')
  const [copied, setCopied] = useState(false)

  const refreshPins = useCallback(() => {
    setPins(store.listOpenPins(targetPath))
  }, [store, targetPath])

  const handleCanvasClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const x = (event.clientX - rect.left) / rect.width
    const y = (event.clientY - rect.top) / rect.height
    setPendingPoint({ x, y })
    setDraftComment('')
  }, [])

  const handleSavePin = useCallback(() => {
    if (pendingPoint === null || draftComment.trim().length === 0) return
    store.addPin({
      targetPath,
      x: pendingPoint.x,
      y: pendingPoint.y,
      comment: draftComment,
    })
    setPendingPoint(null)
    setDraftComment('')
    refreshPins()
  }, [pendingPoint, draftComment, store, targetPath, refreshPins])

  const handleRemovePin = useCallback((id: string) => {
    store.removePin(id)
    refreshPins()
  }, [store, refreshPins])

  const handleExport = useCallback(async () => {
    const prompt = store.formatForAgent(targetPath)
    if (prompt.length === 0) return
    if (onExportPrompt !== undefined) {
      onExportPrompt(prompt)
      return
    }
    try {
      await writeClipboard(prompt)
      setCopied(true)
      window.setTimeout(() => { setCopied(false) }, 1800)
    } catch {
      // Ignore clipboard failures in restricted frames.
    }
  }, [store, targetPath, onExportPrompt])

  return (
    <div className={css.host} data-visual-annotation-host>
      {children}
      <div className={css.toolbar}>
        <button
          type="button"
          className={`${css.toolBtn} ${annotating ? css.toolBtnActive : ''}`.trim()}
          aria-pressed={annotating}
          onClick={() => {
            setAnnotating(prev => !prev)
            setPendingPoint(null)
          }}
        >
          {annotating ? 'Annotating' : 'Annotate'}
        </button>
        {pins.length > 0 && (
          <button type="button" className={css.toolBtn} onClick={() => { void handleExport() }}>
            {copied ? 'Copied' : `Export (${String(pins.length)})`}
          </button>
        )}
      </div>

      {annotating && (
        <div
          className={css.captureLayer}
          data-testid="visual-annotation-capture"
          onClick={handleCanvasClick}
        />
      )}

      {pins.length > 0 && (
        <div className={css.pinLayer}>
          {pins.map(pin => (
            <button
              key={pin.id}
              type="button"
              className={css.pin}
              style={{ left: `${String(pin.x * 100)}%`, top: `${String(pin.y * 100)}%` }}
              title={pin.comment}
              onClick={() => { handleRemovePin(pin.id) }}
            >
              {pin.index}
            </button>
          ))}
        </div>
      )}

      {(pendingPoint !== null || (annotating && pins.length > 0)) && (
        <div className={css.draftCard}>
          {pendingPoint !== null && (
            <>
              <div className={css.draftHeader}>
                <span>
                  Pin @ ({String(Math.round(pendingPoint.x * 100))}%, {String(Math.round(pendingPoint.y * 100))}%)
                </span>
                <button type="button" className={css.toolBtn} onClick={() => { setPendingPoint(null) }}>
                  Cancel
                </button>
              </div>
              <textarea
                className={css.draftInput}
                value={draftComment}
                placeholder="Describe the UI change at this location..."
                onChange={(e) => { setDraftComment(e.target.value) }}
              />
              <div className={css.draftActions}>
                <button type="button" className={`${css.toolBtn} ${css.toolBtnActive}`} onClick={handleSavePin}>
                  Add Pin
                </button>
              </div>
            </>
          )}
          {pins.length > 0 && (
            <div className={css.pinList}>
              {pins.map(pin => (
                <div key={pin.id} className={css.pinRow}>
                  <span>#{pin.index} {pin.comment}</span>
                  <button type="button" className={css.toolBtn} onClick={() => { handleRemovePin(pin.id) }}>
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
