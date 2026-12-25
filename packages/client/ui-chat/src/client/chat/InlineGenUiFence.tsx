/**
 * Self-contained live inline streaming GenUI renderer for ```genui / ```jsx-ui
 * fenced blocks inside AssistantMarkdown.
 * Kept local to ui-chat to preserve client plugin bundle purity (no cross-plugin value imports).
 */
import { useState, type ReactNode } from 'react'
import css from './InlineGenUiFence.module.css'

export const GENUI_ACTION_EVENT = 'dsh:genui-action'

export interface GenUiActionDetail {
  readonly label: string
  readonly command?: string
}

const ALLOWED_COMPONENTS = [
  'Card',
  'Metric',
  'Badge',
  'Checklist',
  'CheckItem',
  'Action',
  'Callout',
  'CodeBlock',
  'Divider',
] as const

type ComponentName = (typeof ALLOWED_COMPONENTS)[number]
const ALLOWED_SET = new Set<string>(ALLOWED_COMPONENTS)

type PropValue = string | number | boolean

interface ElementNode {
  readonly kind: 'element'
  readonly tag: ComponentName
  readonly props: Readonly<Record<string, PropValue>>
  readonly children: readonly GenUiNode[]
  readonly closed: boolean
}

interface TextNode {
  readonly kind: 'text'
  readonly text: string
}

type GenUiNode = ElementNode | TextNode

export interface InlineGenUiSegment {
  readonly kind: 'markdown' | 'genui'
  readonly content: string
}

/** Fast-path check so normal Markdown messages incur zero extra parsing. */
export function hasGenUiFence(markdown: string): boolean {
  return markdown.includes('```genui') || markdown.includes('```jsx-ui')
}

/** Split assistant Markdown into interleaved prose and ```genui / ```jsx-ui segments. */
export function extractInlineGenUiSegments(markdown: string): readonly InlineGenUiSegment[] {
  const segments: InlineGenUiSegment[] = []
  const fenceStart = /```(?:genui|jsx-ui)\s*\n/g
  let cursor = 0
  let match: RegExpExecArray | null

  while ((match = fenceStart.exec(markdown)) !== null) {
    if (match.index > cursor) {
      segments.push({ kind: 'markdown', content: markdown.slice(cursor, match.index) })
    }
    const bodyStart = fenceStart.lastIndex
    const closeIdx = markdown.indexOf('\n```', bodyStart)
    if (closeIdx === -1) {
      segments.push({ kind: 'genui', content: markdown.slice(bodyStart) })
      cursor = markdown.length
      break
    }
    segments.push({ kind: 'genui', content: markdown.slice(bodyStart, closeIdx) })
    cursor = closeIdx + 4
    fenceStart.lastIndex = cursor
  }

  if (cursor < markdown.length) {
    segments.push({ kind: 'markdown', content: markdown.slice(cursor) })
  }
  return segments
}

function parseAttributes(rawAttrs: string): Record<string, PropValue> {
  const props: Record<string, PropValue> = {}
  const attrPattern = /([A-Za-z_][A-Za-z0-9_-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]*)\}))?/g
  let match: RegExpExecArray | null
  while ((match = attrPattern.exec(rawAttrs)) !== null) {
    const key = match[1]
    if (key === undefined) continue
    const doubleQuoted = match[2]
    const singleQuoted = match[3]
    const braced = match[4]
    if (doubleQuoted !== undefined) {
      props[key] = doubleQuoted
    } else if (singleQuoted !== undefined) {
      props[key] = singleQuoted
    } else if (braced !== undefined) {
      const trimmed = braced.trim()
      if (trimmed === 'true') props[key] = true
      else if (trimmed === 'false') props[key] = false
      else if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) props[key] = Number(trimmed)
      else if (
        (trimmed.startsWith('"') && trimmed.endsWith('"'))
        || (trimmed.startsWith("'") && trimmed.endsWith("'"))
      ) {
        props[key] = trimmed.slice(1, -1)
      }
    } else {
      props[key] = true
    }
  }
  return props
}

interface MutableElement {
  readonly kind: 'element'
  readonly tag: ComponentName
  readonly props: Record<string, PropValue>
  readonly children: GenUiNode[]
  closed: boolean
}

function parsePartialJsx(source: string): { readonly nodes: readonly GenUiNode[]; readonly complete: boolean } {
  const rootChildren: GenUiNode[] = []
  const stack: MutableElement[] = []
  const tokenPattern = /<(\/?)([A-Za-z][A-Za-z0-9]*)([^<>]*?)(\/?)>/g
  let lastIndex = 0
  let match: RegExpExecArray | null

  const pushNode = (node: GenUiNode): void => {
    const parent = stack[stack.length - 1]
    if (parent !== undefined) parent.children.push(node)
    else rootChildren.push(node)
  }

  while ((match = tokenPattern.exec(source)) !== null) {
    if (match.index > lastIndex) {
      const text = source.slice(lastIndex, match.index).trim()
      if (text.length > 0) pushNode({ kind: 'text', text })
    }
    lastIndex = tokenPattern.lastIndex

    const isClosing = match[1] === '/'
    const tagName = match[2] ?? ''
    const rawAttrs = match[3] ?? ''
    const isSelfClosing = match[4] === '/'

    if (!ALLOWED_SET.has(tagName)) continue

    if (isClosing) {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i]!.tag === tagName) {
          stack[i]!.closed = true
          stack.splice(i)
          break
        }
      }
      continue
    }

    const element: MutableElement = {
      kind: 'element',
      tag: tagName as ComponentName,
      props: parseAttributes(rawAttrs),
      children: [],
      closed: isSelfClosing,
    }
    pushNode(element)
    if (!isSelfClosing) stack.push(element)
  }

  const trailing = source.slice(lastIndex)
  const incompleteTagStart = trailing.indexOf('<')
  const visibleText = (incompleteTagStart === -1 ? trailing : trailing.slice(0, incompleteTagStart)).trim()
  if (visibleText.length > 0) pushNode({ kind: 'text', text: visibleText })

  return {
    nodes: rootChildren,
    complete: stack.length === 0 && incompleteTagStart === -1,
  }
}

function dispatchGenUiAction(detail: GenUiActionDetail): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent<GenUiActionDetail>(GENUI_ACTION_EVENT, { detail }))
  }
}

function renderNodes(
  nodes: readonly GenUiNode[],
  prefix: string,
  checkedMap: Readonly<Record<string, boolean>>,
  toggleCheck: (key: string, fallback: boolean) => void,
): ReactNode {
  return nodes.map((node, index) => {
    const key = `${prefix}-${String(index)}`
    if (node.kind === 'text') {
      return <span key={key}>{node.text}</span>
    }

    const children = renderNodes(node.children, key, checkedMap, toggleCheck)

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
            onClick={() => {
              dispatchGenUiAction({ label, ...(command === undefined ? {} : { command }) })
            }}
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

export interface InlineGenUiFenceProps {
  readonly source: string
  readonly streaming?: boolean
}

export function InlineGenUiFence({ source, streaming = false }: InlineGenUiFenceProps): ReactNode {
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({})
  const parsed = parsePartialJsx(source)

  const toggleCheck = (key: string, initial: boolean): void => {
    setCheckedMap(prev => ({ ...prev, [key]: !(prev[key] ?? initial) }))
  }

  return (
    <div
      className={css.surface}
      data-inline-genui
      data-genui-complete={parsed.complete ? 'true' : 'false'}
    >
      {renderNodes(parsed.nodes, 'inline', checkedMap, toggleCheck)}
      {(!parsed.complete || streaming) && !parsed.complete && (
        <div className={css.streamingHint}>Streaming UI...</div>
      )}
    </div>
  )
}
