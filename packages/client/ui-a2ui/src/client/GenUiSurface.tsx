/**
 * Safe streaming GenUI React renderer backed by `parsePartialGenUiJsx`.
 * Renders whitelisted declarative components incrementally while tokens stream,
 * with interactive checklist toggles and action button callbacks.
 */
import { useState, type ReactNode } from 'react'
import {
  parsePartialGenUiJsx,
  type GenUiNode,
  type PartialGenUiParseResult,
} from './partial-jsx-genui.ts'
import css from './GenUiSurface.module.css'

export interface GenUiSurfaceProps {
  /** Raw JSX-UI snippet (may be incomplete mid-stream). */
  readonly source: string
  /** Optional callback invoked when the user clicks an `<Action>` component. */
  readonly onAction?: (payload: { readonly label: string; readonly command?: string }) => void
}

function renderNodes(
  nodes: readonly GenUiNode[],
  prefix: string,
  checkedMap: Readonly<Record<string, boolean>>,
  toggleCheck: (key: string, fallback: boolean) => void,
  onAction?: GenUiSurfaceProps['onAction'],
): ReactNode {
  return nodes.map((node, index) => {
    const key = `${prefix}-${String(index)}`
    if (node.kind === 'text') {
      return <span key={key}>{node.text}</span>
    }

    const children = renderNodes(node.children, key, checkedMap, toggleCheck, onAction)

    switch (node.tag) {
      case 'Card': {
        const title = typeof node.props.title === 'string' ? node.props.title : undefined
        return (
          <section key={key} className={css.card} data-genui-tag="Card">
            {title !== undefined && <div className={css.cardTitle}>{title}</div>}
            {children}
          </section>
        )
      }
      case 'Metric': {
        const label = typeof node.props.label === 'string' ? node.props.label : ''
        const value = node.props.value !== undefined ? String(node.props.value) : ''
        return (
          <div key={key} className={css.metric} data-genui-tag="Metric">
            {label && <span className={css.metricLabel}>{label}</span>}
            <span className={css.metricValue}>{value}</span>
          </div>
        )
      }
      case 'Badge': {
        const tone = typeof node.props.tone === 'string' ? node.props.tone : ''
        const toneClass = tone === 'ok'
          ? css.badgeOk
          : tone === 'warn'
            ? css.badgeWarn
            : tone === 'error'
              ? css.badgeError
              : ''
        return (
          <span key={key} className={`${css.badge} ${toneClass}`.trim()} data-genui-tag="Badge">
            {children}
          </span>
        )
      }
      case 'Checklist':
        return (
          <ul key={key} className={css.checklist} data-genui-tag="Checklist">
            {children}
          </ul>
        )
      case 'CheckItem': {
        const initialDone = node.props.done === true
        const checked = checkedMap[key] ?? initialDone
        return (
          <li key={key} className={css.checkItem} data-genui-tag="CheckItem">
            <input
              type="checkbox"
              checked={checked}
              onChange={() => { toggleCheck(key, initialDone) }}
            />
            <span>{children}</span>
          </li>
        )
      }
      case 'Action': {
        const label = typeof node.props.label === 'string' ? node.props.label : 'Run'
        const command = typeof node.props.command === 'string' ? node.props.command : undefined
        return (
          <button
            key={key}
            type="button"
            className={css.actionBtn}
            data-genui-tag="Action"
            onClick={() => { onAction?.({ label, ...(command === undefined ? {} : { command }) }) }}
          >
            {node.children.length > 0 ? children : label}
          </button>
        )
      }
      case 'Callout':
        return (
          <div key={key} className={css.callout} data-genui-tag="Callout">
            {children}
          </div>
        )
      case 'CodeBlock':
        return (
          <pre key={key} className={css.codeBlock} data-genui-tag="CodeBlock">
            <code>{children}</code>
          </pre>
        )
      case 'Divider':
        return <hr key={key} className={css.divider} data-genui-tag="Divider" />
    }
  })
}

export function GenUiSurface({ source, onAction }: GenUiSurfaceProps): ReactNode {
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({})
  const parsed: PartialGenUiParseResult = parsePartialGenUiJsx(source)

  const toggleCheck = (key: string, initial: boolean): void => {
    setCheckedMap(prev => ({ ...prev, [key]: !(prev[key] ?? initial) }))
  }

  return (
    <div className={css.surface} data-genui-complete={parsed.complete ? 'true' : 'false'}>
      {renderNodes(parsed.nodes, 'root', checkedMap, toggleCheck, onAction)}
      {!parsed.complete && (
        <div className={css.streamingHint}>Streaming UI...</div>
      )}
    </div>
  )
}
