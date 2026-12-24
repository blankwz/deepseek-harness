/**
 * Native DSH React renderer for `render_a2ui` (`tool.call.toolview` and `conversation.chat.turnTail`).
 * Shares state through `A2uiSurfaceStore` so Turn folding, virtualized scrolling, and panel switches
 * never lose user input or duplicate interactive forms. Zero emojis.
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import {
  getPointerValue,
  isRecord,
  parseA2uiPayload,
  resolveActionSpec,
  resolveBoolean,
  resolveChildIds,
  resolveDynamicValue,
  resolveInputBindingSpec,
  resolveNumber,
  resolveString,
  serializeA2uiActionPayload,
  type A2uiActionSpec,
  type A2uiComponentNode,
  type A2uiSurfacePayload,
} from './a2ui-engine.ts'
import type { A2uiRecordedReply, A2uiRecordedSurface } from './turn-a2ui.ts'
import { A2uiSurfaceStore } from './surface-store.ts'
import type { NS } from './index.ts'
import css from './A2uiSurfaceView.module.css'

/** Session-scoped capabilities injected into A2UI toolview and turnTail components. */
export interface A2uiSharedInjected {
  readonly sessionId: string
  readonly store: A2uiSurfaceStore
  readonly sendAction: (text: string) => Promise<void>
  readonly findDurableReply: (surfaceId: string, afterSeq?: number) => A2uiRecordedReply | undefined
}

/** Keyed hooks injected into `A2uiTurnTail` to observe per-Turn surfaces reactively. */
export interface A2uiTurnTailInjected extends A2uiSharedInjected {
  readonly keyedHooks: {
    readonly a2uiSurfaces: (turn: string) => ObservableSnapshot<readonly A2uiRecordedSurface[]>
  }
}

/** Hook injected into `A2uiSurfaceView` to detect when `turnTail` owns the completed card. */
export interface A2uiToolViewInjected extends A2uiSharedInjected {
  readonly isCallTurnCompleted: (callId: string) => boolean
  readonly subscribeChat: (listener: () => void) => () => void
}

/** Combined props for `A2uiSurfaceView` (`tool.call.toolview`). */
export type A2uiToolViewProps =
  ToolCallViewProps
  & InjectFace<A2uiToolViewInjected>
  & PropsLocale<typeof NS>

/** Combined props for `A2uiTurnTail` (`conversation.chat.turnTail`). */
export type A2uiTurnTailProps =
  PropsRuntime<'conversation.chat.turnTail'>
  & InjectFace<A2uiTurnTailInjected>
  & PropsLocale<typeof NS>

const TONE_STYLES: Record<string, CSSProperties> = {
  neutral: {
    background: 'var(--dsw-alias-bg-layer, rgba(148, 163, 184, 0.16))',
    color: 'var(--dsw-alias-label-secondary, #94a3b8)',
    borderColor: 'var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.35))',
  },
  info: {
    background: 'rgba(59, 130, 246, 0.14)',
    color: 'var(--dsw-alias-brand-primary, #3b82f6)',
    borderColor: 'rgba(59, 130, 246, 0.35)',
  },
  success: {
    background: 'rgba(34, 197, 94, 0.14)',
    color: 'var(--dsw-alias-status-success, #22c55e)',
    borderColor: 'rgba(34, 197, 94, 0.35)',
  },
  warning: {
    background: 'rgba(245, 158, 11, 0.14)',
    color: '#f59e0b',
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  danger: {
    background: 'rgba(239, 68, 68, 0.14)',
    color: 'var(--dsw-alias-status-error, #ef4444)',
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
}

interface ChoiceOption {
  readonly label: string
  readonly value: string
}

function parseOptions(raw: unknown, model: Record<string, unknown>): ChoiceOption[] {
  const resolved = resolveDynamicValue(raw, model)
  if (!Array.isArray(resolved)) return []
  const result: ChoiceOption[] = []
  const seenValues = new Set<string>()
  for (const item of resolved) {
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
      const str = String(item)
      if (!seenValues.has(str)) {
        seenValues.add(str)
        result.push({ label: str, value: str })
      }
    }
    else if (isRecord(item)) {
      const rawVal = item.value ?? item.id ?? item.key
      const rawLabel = item.label ?? item.text ?? item.name ?? item.title
      const hasVal = rawVal !== undefined && rawVal !== null
      const value = hasVal ? resolveString(rawVal, model) : resolveString(rawLabel, model)
      const label = resolveString(rawLabel, model) || value
      if ((hasVal || value !== '') && !seenValues.has(value)) {
        seenValues.add(value)
        result.push({ label, value })
      }
    }
  }
  return result
}

function normalizeTable(
  props: Readonly<Record<string, unknown>>,
  model: Record<string, unknown>,
): { readonly columns: string[]; readonly rows: string[][] } {
  const rawCols = resolveDynamicValue(props.columns ?? props.headers, model)
  const rawRows = resolveDynamicValue(props.rows ?? props.data ?? props.items, model)
  const rowsList = Array.isArray(rawRows) ? rawRows : []

  let colKeys: string[] = []
  let colLabels: string[] = []

  if (Array.isArray(rawCols) && rawCols.length > 0) {
    for (const col of rawCols) {
      if (isRecord(col)) {
        const key = resolveString(col.key ?? col.field ?? col.id ?? col.name ?? col.label, model)
        const label = resolveString(col.label ?? col.title ?? col.header ?? col.name ?? key, model)
        if (key || label) {
          colKeys.push(key || label)
          colLabels.push(label || key)
        }
      }
      else {
        const str = resolveString(col, model)
        colKeys.push(str)
        colLabels.push(str)
      }
    }
  }
  else {
    const firstRecord = rowsList.find(isRecord)
    if (firstRecord) {
      colKeys = Object.keys(firstRecord)
      colLabels = [...colKeys]
    }
  }

  const rows: string[][] = rowsList.map((row) => {
    if (Array.isArray(row)) {
      return row.map(cell => resolveString(cell, model))
    }
    if (isRecord(row)) {
      const keys = colKeys.length > 0 ? colKeys : Object.keys(row)
      return keys.map(k => resolveString(row[k], model))
    }
    return [resolveString(row, model)]
  })

  return { columns: colLabels, rows }
}

function getArgsRaw(props: ToolCallViewProps): string {
  if (props.phase === 'preparing') return ''
  if (props.phase === 'start') return props.block.argsRaw
  return props.block.call?.argsRaw ?? ''
}

function SurfaceBody({
  storeKey,
  store,
  surface,
  durableReply,
  sendAction,
  t,
}: {
  readonly storeKey: string
  readonly store: A2uiSurfaceStore
  readonly surface: A2uiSurfacePayload
  readonly durableReply: A2uiRecordedReply | undefined
  readonly sendAction: (text: string) => Promise<void>
  readonly t: A2uiToolViewProps['t']
}): ReactNode {
  useEffect(() => {
    store.ensureAndSync(storeKey, surface.initialDataModel)
  }, [store, storeKey, surface.initialDataModel])

  const entry = useSyncExternalStore(
    useCallback(listener => store.subscribe(storeKey, listener), [store, storeKey]),
    useCallback(() => store.get(storeKey), [store, storeKey]),
  )

  const [unlockedDurable, setUnlockedDurable] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const activeSubmittedAction = entry?.submittedAction ?? (!unlockedDurable ? (durableReply?.action ?? null) : null)
  const dataModel = useMemo(() => {
    if (entry) {
      if (entry.dirtyPaths.size === 0 && durableReply && !unlockedDurable) {
        return { ...surface.initialDataModel, ...durableReply.dataModel }
      }
      return entry.dataModel
    }
    if (durableReply && !unlockedDurable) {
      return { ...surface.initialDataModel, ...durableReply.dataModel }
    }
    return surface.initialDataModel
  }, [durableReply, entry, surface.initialDataModel, unlockedDurable])

  const activeTabs = entry?.activeTabs ?? {}
  const locked = submitting || activeSubmittedAction !== null

  const updateModelPath = useCallback((path: string, value: unknown) => {
    store.updatePath(storeKey, surface.initialDataModel, path, value)
  }, [store, storeKey, surface.initialDataModel])

  const selectTab = useCallback((componentId: string, idx: number) => {
    store.setActiveTab(storeKey, surface.initialDataModel, componentId, idx)
  }, [store, storeKey, surface.initialDataModel])

  const handleUnlock = useCallback(() => {
    setUnlockedDurable(true)
    store.setSubmittedAction(storeKey, dataModel, null)
  }, [dataModel, store, storeKey])

  const triggerAction = useCallback(async (action: A2uiActionSpec) => {
    if (submitting) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      const payloadText = serializeA2uiActionPayload(surface.surfaceId, action, dataModel)
      await sendAction(payloadText)
      store.setSubmittedAction(storeKey, surface.initialDataModel, action.name)
      setUnlockedDurable(false)
    }
    catch (err) {
      setSubmitError(err instanceof Error ? err.message : t('submitError'))
    }
    finally {
      setSubmitting(false)
    }
  }, [dataModel, sendAction, store, storeKey, submitting, surface.initialDataModel, surface.surfaceId, t])

  const renderNode = (id: string, visited: Set<string>): ReactNode => {
    if (visited.has(id)) return null
    const node: A2uiComponentNode | undefined = surface.components.get(id)
    if (!node) return null
    const nextVisited = new Set(visited)
    nextVisited.add(id)

    const { component, props } = node
    const childIds = resolveChildIds(props)

    switch (component) {
      case 'Card': {
        const cardTitle = resolveString(props.title ?? props.header, dataModel)
        const cardSubtitle = resolveString(props.subtitle ?? props.description, dataModel)
        return (
          <div key={id} className={css.innerCard}>
            {(cardTitle || cardSubtitle) && (
              <div className={css.innerCardHeader}>
                {cardTitle && <div className={css.innerCardTitle}>{cardTitle}</div>}
                {cardSubtitle && <div className={css.innerCardSubtitle}>{cardSubtitle}</div>}
              </div>
            )}
            {childIds.map(cid => renderNode(cid, nextVisited))}
          </div>
        )
      }

      case 'Column':
      case 'List': {
        const gap = typeof props.gap === 'number' ? props.gap : 8
        return (
          <div key={id} style={{ display: 'flex', flexDirection: 'column', gap }}>
            {childIds.map(cid => renderNode(cid, nextVisited))}
          </div>
        )
      }

      case 'Row': {
        const gap = typeof props.gap === 'number' ? props.gap : 8
        return (
          <div
            key={id}
            style={{
              display: 'flex',
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap,
            }}
          >
            {childIds.map(cid => renderNode(cid, nextVisited))}
          </div>
        )
      }

      case 'Tabs': {
        const rawTabs = Array.isArray(props.tabs) ? props.tabs : []
        const validTabs = rawTabs
          .filter(isRecord)
          .map((tab, idx) => {
            let childId = ''
            if (typeof tab.child === 'string') childId = tab.child.trim()
            else if (typeof tab.content === 'string') childId = tab.content.trim()
            return {
              title: resolveString(tab.title ?? tab.label ?? tab.name, dataModel) || t('tabFallback', { index: String(idx + 1) }),
              childId,
            }
          })
        if (validTabs.length === 0) return null
        const currentIdx = Math.min(validTabs.length - 1, Math.max(0, activeTabs[id] ?? 0))
        const activeTab = validTabs[currentIdx]
        return (
          <div key={id} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className={css.tabStrip} role="tablist">
              {validTabs.map((tab, idx) => {
                const isSelected = idx === currentIdx
                return (
                  <button
                    key={`${id}-tab-${idx}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={isSelected ? `${css.pillBtn} ${css.pillBtnSelected}` : css.pillBtn}
                    onClick={() => { selectTab(id, idx) }}
                  >
                    {tab.title}
                  </button>
                )
              })}
            </div>
            {activeTab?.childId ? renderNode(activeTab.childId, nextVisited) : null}
          </div>
        )
      }

      case 'Divider':
        return (
          <div
            key={id}
            style={{
              height: 1,
              width: '100%',
              background: 'var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.3))',
              margin: '2px 0',
            }}
          />
        )

      case 'Text': {
        const text = resolveString(props.text ?? props.label ?? props.content ?? props.value, dataModel)
        let hint = 'body'
        if (typeof props.usageHint === 'string') hint = props.usageHint
        else if (typeof props.variant === 'string') hint = props.variant
        let style: CSSProperties = { fontSize: 13, lineHeight: 1.5 }
        if (hint === 'h1') style = { fontSize: 17, fontWeight: 600, lineHeight: 1.35 }
        else if (hint === 'h2') style = { fontSize: 15, fontWeight: 600, lineHeight: 1.4 }
        else if (hint === 'h3') style = { fontSize: 13, fontWeight: 600, lineHeight: 1.4 }
        else if (hint === 'caption') style = { fontSize: 11, color: 'var(--dsw-alias-label-secondary, #6b7280)', lineHeight: 1.4 }
        return <div key={id} style={{ ...style, whiteSpace: 'pre-wrap' }}>{text}</div>
      }

      case 'Badge': {
        const text = resolveString(props.text ?? props.label ?? props.title ?? props.value, dataModel)
        let toneKey = 'neutral'
        if (typeof props.tone === 'string' && props.tone in TONE_STYLES) toneKey = props.tone
        else if (typeof props.variant === 'string' && props.variant in TONE_STYLES) toneKey = props.variant
        return (
          <span
            key={id}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: '2px 8px',
              borderRadius: 999,
              border: '1px solid',
              fontSize: 11,
              fontWeight: 500,
              width: 'fit-content',
              ...TONE_STYLES[toneKey],
            }}
          >
            {text}
          </span>
        )
      }

      case 'Image': {
        const src = resolveString(props.url ?? props.src, dataModel)
        const isSafeDataImg = /^data:image\/(png|jpe?g|webp|gif|avif);base64,/iu.test(src)
        if (!src || (!src.startsWith('https://') && !src.startsWith('http://') && !isSafeDataImg)) {
          return null
        }
        const alt = resolveString(props.alt ?? props.caption ?? props.title, dataModel)
        return (
          <img
            key={id}
            src={src}
            alt={alt}
            style={{ maxWidth: '100%', borderRadius: 6, objectFit: 'contain' }}
          />
        )
      }

      case 'Table': {
        const { columns, rows } = normalizeTable(props, dataModel)
        return (
          <div key={id} className={css.tableWrap}>
            <table className={css.table}>
              {columns.length > 0 && (
                <thead>
                  <tr>
                    {columns.map((col, idx) => (
                      <th key={idx} className={css.th}>{col}</th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                {rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className={css.td}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      }

      case 'TextField': {
        const spec = resolveInputBindingSpec(node)
        if (!spec) return null
        const hasExplicitLabel = props.label !== undefined || props.title !== undefined
        const label = resolveString(hasExplicitLabel ? (props.label ?? props.title) : props.text, dataModel)
        const placeholder = resolveString(props.placeholder, dataModel)
        const rawStored = getPointerValue(dataModel, spec.boundPath)
        const fallbackValue = typeof spec.initialValue === 'string' ? spec.initialValue : ''
        const currentValue = rawStored !== undefined ? resolveString(rawStored, dataModel) : fallbackValue
        const multiline = Boolean(props.multiline || props.variant === 'longText')
        const textareaRows = typeof props.rows === 'number' ? props.rows : 3
        const fieldInputType = props.variant === 'number' ? 'number' : 'text'

        return (
          <label key={id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {label && <span className={css.fieldLabel}>{label}</span>}
            {multiline
              ? (
                <textarea
                  rows={textareaRows}
                  disabled={locked}
                  value={currentValue}
                  placeholder={placeholder}
                  onChange={(e) => { updateModelPath(spec.boundPath, e.target.value) }}
                  className={css.textInput}
                  style={{ resize: 'vertical' }}
                />
              )
              : (
                <input
                  type={fieldInputType}
                  disabled={locked}
                  value={currentValue}
                  placeholder={placeholder}
                  onChange={(e) => { updateModelPath(spec.boundPath, e.target.value) }}
                  className={css.textInput}
                />
              )}
          </label>
        )
      }

      case 'DateTimeInput': {
        const spec = resolveInputBindingSpec(node)
        if (!spec) return null
        const label = resolveString(props.label ?? props.title ?? props.text, dataModel)
        const rawStored = getPointerValue(dataModel, spec.boundPath)
        const fallbackValue = typeof spec.initialValue === 'string' ? spec.initialValue : ''
        const currentValue = rawStored !== undefined ? resolveString(rawStored, dataModel) : fallbackValue
        const enableDate = props.enableDate !== false
        const enableTime = props.enableTime === true || props.mode === 'time' || props.mode === 'datetime'
        let inputType = 'date'
        if (enableDate && enableTime) inputType = 'datetime-local'
        else if (enableTime) inputType = 'time'
        return (
          <label key={id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {label && <span className={css.fieldLabel}>{label}</span>}
            <input
              type={inputType}
              disabled={locked}
              value={currentValue}
              onChange={(e) => { updateModelPath(spec.boundPath, e.target.value) }}
              className={css.textInput}
            />
          </label>
        )
      }

      case 'Slider': {
        const spec = resolveInputBindingSpec(node)
        if (!spec) return null
        const label = resolveString(props.label ?? props.title ?? props.text, dataModel)
        const min = resolveNumber(props.min ?? props.minValue, dataModel, 0)
        const max = resolveNumber(props.max ?? props.maxValue, dataModel, 100)
        const step = resolveNumber(props.step, dataModel, 1)
        const rawStored = getPointerValue(dataModel, spec.boundPath)
        const fallbackNum = typeof spec.initialValue === 'number' ? spec.initialValue : min
        const currentValue = rawStored !== undefined ? resolveNumber(rawStored, dataModel, min) : fallbackNum
        return (
          <label key={id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              {label && <span className={css.fieldLabel}>{label}</span>}
              <span style={{ fontSize: 12, fontWeight: 600 }}>{currentValue}</span>
            </div>
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              disabled={locked}
              value={currentValue}
              onChange={(e) => { updateModelPath(spec.boundPath, Number(e.target.value)) }}
            />
          </label>
        )
      }

      case 'CheckBox': {
        const spec = resolveInputBindingSpec(node)
        if (!spec) return null
        const label = resolveString(props.label ?? props.text ?? props.title, dataModel)
        const rawStored = getPointerValue(dataModel, spec.boundPath)
        const checked = rawStored !== undefined
          ? resolveBoolean(rawStored, dataModel)
          : Boolean(spec.initialValue)
        return (
          <label
            key={id}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 13,
              cursor: locked ? 'not-allowed' : 'pointer',
              userSelect: 'none',
              opacity: locked ? 0.7 : 1,
            }}
          >
            <input
              type="checkbox"
              disabled={locked}
              checked={checked}
              onChange={(e) => { updateModelPath(spec.boundPath, e.target.checked) }}
            />
            <span>{label}</span>
          </label>
        )
      }

      case 'Select':
      case 'Dropdown': {
        const spec = resolveInputBindingSpec(node)
        if (!spec) return null
        const label = resolveString(props.label ?? props.text ?? props.title, dataModel)
        const options = parseOptions(props.options ?? props.choices ?? props.items, dataModel)
        const rawStored = getPointerValue(dataModel, spec.boundPath)
        const fallbackSelect = typeof spec.initialValue === 'string' ? spec.initialValue : (options[0]?.value ?? '')
        const currentValue = rawStored !== undefined ? resolveString(rawStored, dataModel) : fallbackSelect
        return (
          <label key={id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {label && <span className={css.fieldLabel}>{label}</span>}
            <select
              disabled={locked}
              value={currentValue}
              onChange={(e) => { updateModelPath(spec.boundPath, e.target.value) }}
              className={css.textInput}
            >
              {options.map((opt, idx) => (
                <option key={`${opt.value}-${idx}`} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </label>
        )
      }

      case 'ChoicePicker':
      case 'MultipleChoice': {
        const spec = resolveInputBindingSpec(node)
        if (!spec) return null
        const label = resolveString(props.label ?? props.text ?? props.title, dataModel)
        const options = parseOptions(props.options ?? props.choices ?? props.items, dataModel)
        const rawStored = getPointerValue(dataModel, spec.boundPath)
        const effectiveRaw = rawStored !== undefined ? rawStored : spec.initialValue
        const isMultiFlag = props.multiple === true
          || props.multiSelect === true
          || props.variant === 'multipleSelection'
          || props.variant === 'multiple'
          || (component === 'MultipleChoice' && props.maxAllowedSelections === undefined && props.variant !== 'mutuallyExclusive')
        let maxSelect = isMultiFlag ? Math.max(options.length, 2) : 1
        if (typeof props.maxAllowedSelections === 'number' && props.maxAllowedSelections >= 1) {
          maxSelect = props.maxAllowedSelections
        }

        let selected: string[] = []
        if (Array.isArray(effectiveRaw)) {
          selected = effectiveRaw.map(String)
        }
        else if (typeof effectiveRaw === 'string' || typeof effectiveRaw === 'number') {
          const strVal = String(effectiveRaw)
          if (strVal !== '') selected = [strVal]
        }

        const toggleOption = (optVal: string): void => {
          if (locked) return
          if (maxSelect === 1) {
            updateModelPath(spec.boundPath, optVal)
            return
          }
          const exists = selected.includes(optVal)
          let next: string[]
          if (exists) {
            next = selected.filter(v => v !== optVal)
          }
          else if (selected.length < maxSelect) {
            next = [...selected, optVal]
          }
          else {
            next = selected
          }
          updateModelPath(spec.boundPath, next)
        }

        return (
          <div key={id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {label && <span className={css.fieldLabel}>{label}</span>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {options.map((opt, idx) => {
                const isSelected = selected.includes(opt.value)
                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    type="button"
                    disabled={locked}
                    aria-pressed={isSelected}
                    onClick={() => { toggleOption(opt.value) }}
                    className={isSelected ? `${css.pillBtn} ${css.pillBtnSelected}` : css.pillBtn}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>
        )
      }

      case 'Button': {
        const label = resolveString(props.label ?? props.text ?? props.title, dataModel)
        let variant = props.primary === true ? 'primary' : 'secondary'
        if (typeof props.variant === 'string') variant = props.variant
        const action = resolveActionSpec(props.action, dataModel, label || id)
        let btnClass = css.actionBtn
        if (variant === 'primary') btnClass = `${css.actionBtn} ${css.actionBtnPrimary}`
        else if (variant === 'danger') btnClass = `${css.actionBtn} ${css.actionBtnDanger}`
        return (
          <button
            key={id}
            type="button"
            disabled={locked}
            onClick={() => { void triggerAction(action) }}
            className={btnClass}
          >
            {childIds.length > 0 ? childIds.map(cid => renderNode(cid, nextVisited)) : (label || action.name)}
          </button>
        )
      }

      default: {
        if (childIds.length > 0) {
          return (
            <div key={id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {childIds.map(cid => renderNode(cid, nextVisited))}
            </div>
          )
        }
        const fallbackText = resolveString(props.text ?? props.label ?? props.title ?? props.content, dataModel)
        return fallbackText
          ? <div key={id} style={{ fontSize: 13 }}>{fallbackText}</div>
          : null
      }
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {surface.rootId
        ? renderNode(surface.rootId, new Set())
        : <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>{t('emptySurface')}</div>}
      {(submitting || activeSubmittedAction || submitError) && (
        <div className={css.statusBar}>
          <span className={submitError ? css.statusError : css.statusSuccess}>
            {submitting
              ? t('sending')
              : submitError ?? `${t('submitted')}: ${activeSubmittedAction}`}
          </span>
          {!submitting && activeSubmittedAction && (
            <button type="button" className={css.ghostLink} onClick={handleUnlock}>
              {t('unlockEdit')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function A2uiCardFrame({
  callId,
  argsRaw,
  surface,
  sessionId,
  store,
  durableReply,
  sendAction,
  t,
}: {
  readonly callId: string
  readonly argsRaw: string
  readonly surface: A2uiSurfacePayload
  readonly sessionId: string
  readonly store: A2uiSurfaceStore
  readonly durableReply: A2uiRecordedReply | undefined
  readonly sendAction: (text: string) => Promise<void>
  readonly t: A2uiToolViewProps['t']
}): ReactNode {
  const [showJson, setShowJson] = useState(false)
  const storeKey = A2uiSurfaceStore.keyOf(sessionId, callId)

  return (
    <div className={css.cardShell} data-a2ui-surface={surface.surfaceId}>
      <div className={css.header}>
        <div className={css.headerTitleGroup}>
          <span className={css.protocolBadge}>{t('badge')}</span>
          <span className={css.headerTitle}>{surface.title || surface.surfaceId}</span>
        </div>
        <button
          type="button"
          onClick={() => { setShowJson(v => !v) }}
          className={css.ghostLink}
        >
          {showJson ? t('hideJson') : t('showJson')}
        </button>
      </div>

      <div className={css.body}>
        <SurfaceBody
          storeKey={storeKey}
          store={store}
          surface={surface}
          durableReply={durableReply}
          sendAction={sendAction}
          t={t}
        />
      </div>

      {showJson && <pre className={css.jsonPre}>{argsRaw}</pre>}
    </div>
  )
}

/**
 * Live `tool.call.toolview` renderer for `render_a2ui`.
 * Renders the full interactive surface while the Turn is open, then collapses into a compact
 * summary bar once `A2uiTurnTail` pins the interactive card below the Turn's closing reply.
 * @param props - Tool call stage props, localized copy, and Session-bound A2UI store/dispatch.
 * @returns interactive A2UI card or compact tool-process summary row.
 */
export function A2uiSurfaceView(props: A2uiToolViewProps): ReactNode {
  const {
    callId,
    t,
    sessionId,
    store,
    sendAction,
    findDurableReply,
    isCallTurnCompleted,
    subscribeChat,
  } = props
  const [showJson, setShowJson] = useState(false)
  const argsRaw = getArgsRaw(props)
  const surface = useMemo(() => parseA2uiPayload(argsRaw), [argsRaw])

  const turnCompleted = useSyncExternalStore(
    subscribeChat,
    useCallback(() => isCallTurnCompleted(callId), [callId, isCallTurnCompleted]),
  )

  if (props.phase === 'preparing' || (!surface && props.phase === 'start')) {
    return <div className={css.noticeBox}>{t('preparing')}</div>
  }

  if (!surface) {
    return <div className={`${css.noticeBox} ${css.statusError}`}>{t('invalidPayload')}</div>
  }

  if (turnCompleted) {
    return (
      <div>
        <div className={css.compactRow}>
          <div className={css.headerTitleGroup}>
            <span className={css.protocolBadge}>{t('badge')}</span>
            <span className={css.headerTitle}>{surface.title || surface.surfaceId}</span>
            <span style={{ color: 'var(--dsw-alias-label-secondary, #6b7280)', fontSize: 11 }}>
              ({t('foldedHint')})
            </span>
          </div>
          <button type="button" className={css.ghostLink} onClick={() => { setShowJson(v => !v) }}>
            {showJson ? t('hideJson') : t('showJson')}
          </button>
        </div>
        {showJson && <pre className={css.jsonPre}>{argsRaw}</pre>}
      </div>
    )
  }

  const durableReply = findDurableReply(surface.surfaceId)
  return (
    <A2uiCardFrame
      callId={callId}
      argsRaw={argsRaw}
      surface={surface}
      sessionId={sessionId}
      store={store}
      durableReply={durableReply}
      sendAction={sendAction}
      t={t}
    />
  )
}

/**
 * Persistent turn-tail renderer (`conversation.chat.turnTail`) subscribed through `turnDataSource`
 * so A2UI cards stay interactive after DSH folds the completed Turn's tool process.
 * @param props - Turn coordinates, keyed `useA2uiSurfaces` hook, and Session-bound A2UI store.
 * @returns pinned A2UI surface cards for the completed Turn, or null when none exist.
 */
export function A2uiTurnTail(props: A2uiTurnTailProps): ReactNode {
  const { turn, seq, useA2uiSurfaces, sessionId, store, sendAction, findDurableReply, t } = props
  const surfaces = useA2uiSurfaces(String(turn.turn))
  if (!surfaces || surfaces.length === 0) return null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
      {surfaces.map((item) => {
        const parsed = parseA2uiPayload(item.argsRaw)
        if (!parsed) return null
        const durableReply = findDurableReply(parsed.surfaceId, seq)
        return (
          <A2uiCardFrame
            key={item.callId}
            callId={item.callId}
            argsRaw={item.argsRaw}
            surface={parsed}
            sessionId={sessionId}
            store={store}
            durableReply={durableReply}
            sendAction={sendAction}
            t={t}
          />
        )
      })}
    </div>
  )
}
