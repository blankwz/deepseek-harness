/**
 * Native DSH React renderer for the `render_a2ui` tool (`tool.call.toolview`).
 * Renders A2UI v1.0 declarative surfaces inline in chat with two-way data binding
 * and interactive action dispatch back into the active DSH Session. Zero emojis.
 */

import { useCallback, useMemo, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from './turn-a2ui.ts'
import {
  extractBindingPath,
  formatA2uiActionMessage,
  parseA2uiPayload,
  resolveActionSpec,
  resolveBoolean,
  resolveChildIds,
  resolveDynamicValue,
  resolveString,
  setPointerValue,
  type A2uiActionSpec,
  type A2uiComponentNode,
  type A2uiSurfacePayload,
} from './a2ui-engine.ts'
import type { NS } from './index.ts'

export interface A2uiToolInjected {
  readonly sendAction: (text: string) => Promise<void>
}

export type A2uiToolViewProps =
  ToolCallViewProps
  & InjectFace<A2uiToolInjected>
  & PropsLocale<typeof NS>

const TONE_STYLES: Record<string, CSSProperties> = {
  neutral: {
    background: 'var(--dsw-alias-bg-layer, rgba(148,163,184,0.14))',
    color: 'var(--dsw-alias-label-secondary, #6b7280)',
    borderColor: 'var(--dsw-alias-border-l2, #d1d5db)',
  },
  info: {
    background: 'rgba(37, 99, 235, 0.12)',
    color: '#2563eb',
    borderColor: 'rgba(37, 99, 235, 0.3)',
  },
  success: {
    background: 'rgba(22, 163, 74, 0.12)',
    color: '#16a34a',
    borderColor: 'rgba(22, 163, 74, 0.3)',
  },
  warning: {
    background: 'rgba(217, 119, 6, 0.12)',
    color: '#d97706',
    borderColor: 'rgba(217, 119, 6, 0.3)',
  },
  danger: {
    background: 'rgba(220, 38, 38, 0.12)',
    color: '#dc2626',
    borderColor: 'rgba(220, 38, 38, 0.3)',
  },
}

interface ChoiceOption {
  readonly label: string
  readonly value: string
}

function parseOptions(raw: unknown, model: Record<string, unknown>): ChoiceOption[] {
  if (!Array.isArray(raw)) return []
  const result: ChoiceOption[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      result.push({ label: item, value: item })
    }
    else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>
      const value = resolveString(rec.value ?? rec.id ?? rec.key, model)
        || resolveString(rec.label ?? rec.text ?? rec.name ?? rec.title, model)
      const label = resolveString(rec.label ?? rec.text ?? rec.name ?? rec.title, model) || value
      if (value) result.push({ label, value })
    }
  }
  return result
}

function getArgsRaw(props: ToolCallViewProps): string {
  if (props.phase === 'preparing') return ''
  if (props.phase === 'start') return props.block.argsRaw
  return props.block.call?.argsRaw ?? ''
}

function SurfaceBody({
  surface,
  sendAction,
  t,
}: {
  readonly surface: A2uiSurfacePayload
  readonly sendAction: (text: string) => Promise<void>
  readonly t: A2uiToolViewProps['t']
}): ReactNode {
  const [dataModel, setDataModel] = useState<Record<string, unknown>>(() => surface.initialDataModel)
  const [submitting, setSubmitting] = useState(false)
  const [submittedAction, setSubmittedAction] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const updateModelPath = useCallback((path: string, value: unknown) => {
    setDataModel(prev => setPointerValue(prev, path, value))
  }, [])

  const triggerAction = useCallback(async (action: A2uiActionSpec) => {
    setSubmitting(true)
    setSubmitError(null)
    try {
      const msg = formatA2uiActionMessage(surface.surfaceId, action, dataModel)
      await sendAction(msg)
      setSubmittedAction(action.name)
    }
    catch (err) {
      setSubmitError(err instanceof Error ? err.message : t('submitError'))
    }
    finally {
      setSubmitting(false)
    }
  }, [dataModel, sendAction, surface.surfaceId, t])

  const renderNode = (id: string, visited: Set<string>): ReactNode => {
    if (visited.has(id)) return null
    const node: A2uiComponentNode | undefined = surface.components.get(id)
    if (!node) return null
    const nextVisited = new Set(visited)
    nextVisited.add(id)

    const { component, props } = node
    const childIds = resolveChildIds(props)

    switch (component) {
      case 'Card':
        return (
          <div
            key={id}
            style={{
              padding: 12,
              borderRadius: 8,
              border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
              background: 'var(--dsw-alias-bg-base, transparent)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            {childIds.map(cid => renderNode(cid, nextVisited))}
          </div>
        )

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

      case 'Divider':
        return (
          <div
            key={id}
            style={{
              height: 1,
              width: '100%',
              background: 'var(--dsw-alias-border-l2, #e5e7eb)',
              margin: '2px 0',
            }}
          />
        )

      case 'Text': {
        const text = resolveString(props.text ?? props.label ?? props.content, dataModel)
        const hint = typeof props.usageHint === 'string' ? props.usageHint : 'body'
        const style: CSSProperties = hint === 'h1'
          ? { fontSize: 17, fontWeight: 600, lineHeight: 1.35 }
          : hint === 'h2'
            ? { fontSize: 15, fontWeight: 600, lineHeight: 1.4 }
            : hint === 'h3'
              ? { fontSize: 13, fontWeight: 600, lineHeight: 1.4 }
              : hint === 'caption'
                ? { fontSize: 11, color: 'var(--dsw-alias-label-secondary, #6b7280)', lineHeight: 1.4 }
                : { fontSize: 13, lineHeight: 1.5 }
        return <div key={id} style={{ ...style, whiteSpace: 'pre-wrap' }}>{text}</div>
      }

      case 'Badge': {
        const text = resolveString(props.text, dataModel)
        const tone = typeof props.tone === 'string' && props.tone in TONE_STYLES ? props.tone : 'neutral'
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
              ...TONE_STYLES[tone],
            }}
          >
            {text}
          </span>
        )
      }

      case 'Table': {
        const columns = Array.isArray(props.columns)
          ? props.columns.map(c => resolveString(c, dataModel))
          : []
        const rows = Array.isArray(props.rows)
          ? props.rows.map(r => (Array.isArray(r) ? r.map(cell => resolveString(cell, dataModel)) : []))
          : []
        return (
          <div key={id} style={{ overflowX: 'auto' }}>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: 12,
              }}
            >
              {columns.length > 0 && (
                <thead>
                  <tr>
                    {columns.map((col, idx) => (
                      <th
                        key={idx}
                        style={{
                          textAlign: 'left',
                          padding: '6px 8px',
                          borderBottom: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
                          fontWeight: 600,
                          color: 'var(--dsw-alias-label-secondary, #6b7280)',
                        }}
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                {rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        style={{
                          padding: '6px 8px',
                          borderBottom: '1px solid var(--dsw-alias-border-l2, #f3f4f6)',
                        }}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      }

      case 'TextField': {
        const label = resolveString(props.label ?? props.text ?? props.title, dataModel)
        const placeholder = resolveString(props.placeholder, dataModel)
        const valueProp = props.value ?? props.text
        const boundPath = extractBindingPath(valueProp) ?? `/${id}`
        const currentValue = resolveString(valueProp, dataModel) || resolveString({ '@path': boundPath }, dataModel)
        const multiline = Boolean(props.multiline)
        const inputStyle: CSSProperties = {
          width: '100%',
          boxSizing: 'border-box',
          padding: '6px 9px',
          borderRadius: 6,
          border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
          background: 'var(--dsw-alias-bg-layer, transparent)',
          color: 'var(--dsw-alias-label-primary, inherit)',
          fontSize: 13,
          fontFamily: 'inherit',
        }
        return (
          <label key={id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {label && (
              <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                {label}
              </span>
            )}
            {multiline
              ? (
                <textarea
                  rows={3}
                  value={currentValue}
                  placeholder={placeholder}
                  onChange={(e) => { updateModelPath(boundPath, e.target.value) }}
                  style={{ ...inputStyle, resize: 'vertical' }}
                />
              )
              : (
                <input
                  type="text"
                  value={currentValue}
                  placeholder={placeholder}
                  onChange={(e) => { updateModelPath(boundPath, e.target.value) }}
                  style={inputStyle}
                />
              )}
          </label>
        )
      }

      case 'CheckBox': {
        const label = resolveString(props.label ?? props.text ?? props.title, dataModel)
        const boundPath = extractBindingPath(props.value) ?? `/${id}`
        const checked = resolveBoolean(props.value, dataModel) || resolveBoolean({ '@path': boundPath }, dataModel)
        return (
          <label
            key={id}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 13,
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => { updateModelPath(boundPath, e.target.checked) }}
            />
            <span>{label}</span>
          </label>
        )
      }

      case 'ChoicePicker':
      case 'MultipleChoice': {
        const label = resolveString(props.label ?? props.text ?? props.title, dataModel)
        const options = parseOptions(props.options ?? props.choices ?? props.items, dataModel)
        const valueProp = props.value ?? props.selections
        const boundPath = extractBindingPath(valueProp) ?? `/${id}`
        const rawCurrent = resolveDynamicValue(valueProp, dataModel)
          ?? resolveDynamicValue({ '@path': boundPath }, dataModel)
        const maxSelect = typeof props.maxAllowedSelections === 'number' ? props.maxAllowedSelections : 1
        const selected = Array.isArray(rawCurrent)
          ? rawCurrent.map(String)
          : typeof rawCurrent === 'string' && rawCurrent
            ? [rawCurrent]
            : []

        const toggleOption = (optVal: string) => {
          if (maxSelect === 1) {
            updateModelPath(boundPath, optVal)
            return
          }
          const exists = selected.includes(optVal)
          const next = exists
            ? selected.filter(v => v !== optVal)
            : selected.length < maxSelect ? [...selected, optVal] : selected
          updateModelPath(boundPath, next)
        }

        return (
          <div key={id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {label && (
              <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                {label}
              </span>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {options.map((opt) => {
                const isSelected = selected.includes(opt.value)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => { toggleOption(opt.value) }}
                    style={{
                      padding: '5px 10px',
                      borderRadius: 999,
                      border: isSelected
                        ? '1px solid var(--dsw-alias-brand-primary, #2563eb)'
                        : '1px solid var(--dsw-alias-border-l2, #d1d5db)',
                      background: isSelected
                        ? 'rgba(37, 99, 235, 0.12)'
                        : 'var(--dsw-alias-bg-layer, transparent)',
                      color: isSelected
                        ? 'var(--dsw-alias-brand-primary, #2563eb)'
                        : 'var(--dsw-alias-label-primary, inherit)',
                      fontSize: 12,
                      fontWeight: isSelected ? 600 : 400,
                      cursor: 'pointer',
                    }}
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
        const variant = typeof props.variant === 'string'
          ? props.variant
          : props.primary === true ? 'primary' : 'secondary'
        const action = resolveActionSpec(props.action, dataModel, label || id)
        const isPrimary = variant === 'primary'
        const isDanger = variant === 'danger'
        return (
          <button
            key={id}
            type="button"
            disabled={submitting}
            onClick={() => void triggerAction(action)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              height: 30,
              padding: '0 12px',
              borderRadius: 6,
              border: isPrimary
                ? '1px solid var(--dsw-alias-brand-primary, #2563eb)'
                : isDanger
                  ? '1px solid #dc2626'
                  : '1px solid var(--dsw-alias-border-l2, #d1d5db)',
              background: isPrimary
                ? 'var(--dsw-alias-brand-primary, #2563eb)'
                : isDanger
                  ? '#dc2626'
                  : 'var(--dsw-alias-bg-layer, transparent)',
              color: isPrimary || isDanger ? '#ffffff' : 'var(--dsw-alias-label-primary, inherit)',
              fontSize: 12,
              fontWeight: 500,
              cursor: submitting ? 'wait' : 'pointer',
              width: 'fit-content',
            }}
          >
            {childIds.length > 0 ? childIds.map(cid => renderNode(cid, nextVisited)) : (label || action.name)}
          </button>
        )
      }

      default:
        return childIds.length > 0
          ? <div key={id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{childIds.map(cid => renderNode(cid, nextVisited))}</div>
          : null
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {surface.rootId
        ? renderNode(surface.rootId, new Set())
        : <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>{t('emptySurface')}</div>}
      {(submitting || submittedAction || submitError) && (
        <div style={{ fontSize: 11, color: submitError ? '#dc2626' : '#16a34a' }}>
          {submitting
            ? t('sending')
            : submitError ?? `${t('submitted')}: ${submittedAction}`}
        </div>
      )}
    </div>
  )
}

export function A2uiSurfaceView(props: A2uiToolViewProps): ReactNode {
  const { t, sendAction } = props
  const [showJson, setShowJson] = useState(false)
  const argsRaw = getArgsRaw(props)

  const surface = useMemo(() => parseA2uiPayload(argsRaw), [argsRaw])

  if (props.phase === 'preparing' || (!surface && props.phase === 'start')) {
    return (
      <div
        style={{
          padding: '10px 12px',
          borderRadius: 8,
          border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
          fontSize: 12,
          color: 'var(--dsw-alias-label-secondary, #6b7280)',
        }}
      >
        {t('preparing')}
      </div>
    )
  }

  if (!surface) {
    return (
      <div
        style={{
          padding: '10px 12px',
          borderRadius: 8,
          border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
          fontSize: 12,
          color: '#dc2626',
        }}
      >
        {t('invalidPayload')}
      </div>
    )
  }

  return (
    <div
      style={{
        margin: '6px 0',
        borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
        background: 'var(--dsw-alias-bg-layer, transparent)',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '7px 12px',
          borderBottom: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
          fontSize: 12,
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              padding: '1px 6px',
              borderRadius: 4,
              border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: '0.03em',
            }}
          >
            {t('badge')}
          </span>
          <span style={{ fontWeight: 600 }}>{surface.title || surface.surfaceId}</span>
        </div>
        <button
          type="button"
          onClick={() => { setShowJson(v => !v) }}
          style={{
            border: 'none',
            background: 'transparent',
            color: 'var(--dsw-alias-label-secondary, #6b7280)',
            fontSize: 11,
            cursor: 'pointer',
            padding: 0,
          }}
        >
          {showJson ? t('hideJson') : t('showJson')}
        </button>
      </div>

      <div style={{ padding: 12 }}>
        <SurfaceBody surface={surface} sendAction={sendAction} t={t} />
      </div>

      {showJson && (
        <pre
          style={{
            margin: 0,
            padding: 10,
            borderTop: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
            fontSize: 11,
            overflowX: 'auto',
            maxHeight: 240,
            color: 'var(--dsw-alias-label-secondary, #6b7280)',
          }}
        >
          {argsRaw}
        </pre>
      )}
    </div>
  )
}

/**
 * Persistent turn-tail renderer (`conversation.chat.turnTail`) so A2UI cards stay
 * visible and interactive after DSH folds the completed Turn's tool process.
 */
export function A2uiTurnTail(
  props: PropsRuntime<'conversation.chat.turnTail'> & PropsLocale<typeof NS> & InjectFace<A2uiToolInjected>,
): ReactNode {
  const surfaces = props.turn.data.get('a2ui')?.surfaces
  if (!surfaces || surfaces.length === 0) return null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
      {surfaces.map(item => (
        <A2uiPersistentCard
          key={item.callId}
          argsRaw={item.argsRaw}
          sendAction={props.sendAction}
          t={props.t}
        />
      ))}
    </div>
  )
}

function A2uiPersistentCard({
  argsRaw,
  sendAction,
  t,
}: {
  readonly argsRaw: string
  readonly sendAction: (text: string) => Promise<void>
  readonly t: A2uiToolViewProps['t']
}): ReactNode {
  const [showJson, setShowJson] = useState(false)
  const surface = useMemo(() => parseA2uiPayload(argsRaw), [argsRaw])
  if (!surface) return null

  return (
    <div
      style={{
        margin: '4px 0',
        borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
        background: 'var(--dsw-alias-bg-layer, transparent)',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '7px 12px',
          borderBottom: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
          fontSize: 12,
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              padding: '1px 6px',
              borderRadius: 4,
              border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: '0.03em',
            }}
          >
            {t('badge')}
          </span>
          <span style={{ fontWeight: 600 }}>{surface.title || surface.surfaceId}</span>
        </div>
        <button
          type="button"
          onClick={() => { setShowJson(v => !v) }}
          style={{
            border: 'none',
            background: 'transparent',
            color: 'var(--dsw-alias-label-secondary, #6b7280)',
            fontSize: 11,
            cursor: 'pointer',
            padding: 0,
          }}
        >
          {showJson ? t('hideJson') : t('showJson')}
        </button>
      </div>

      <div style={{ padding: 12 }}>
        <SurfaceBody surface={surface} sendAction={sendAction} t={t} />
      </div>

      {showJson && (
        <pre
          style={{
            margin: 0,
            padding: 10,
            borderTop: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
            fontSize: 11,
            overflowX: 'auto',
            maxHeight: 240,
            color: 'var(--dsw-alias-label-secondary, #6b7280)',
          }}
        >
          {argsRaw}
        </pre>
      )}
    </div>
  )
}
