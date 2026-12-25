/**
 * Lody-inspired Streaming Partial JSX GenUI parser.
 * Incrementally parses fenced ```genui / ```jsx-ui blocks even while tokens are still
 * streaming (auto-closing unclosed tags safely), restricts output to a strict allowlist
 * of declarative UI components, and never uses eval or Function constructors.
 */

export const GENUI_ALLOWED_COMPONENTS = [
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

export type GenUiComponentName = (typeof GENUI_ALLOWED_COMPONENTS)[number]

const ALLOWED_SET = new Set<string>(GENUI_ALLOWED_COMPONENTS)

export type GenUiPropValue = string | number | boolean

export interface GenUiElementNode {
  readonly kind: 'element'
  readonly tag: GenUiComponentName
  readonly props: Readonly<Record<string, GenUiPropValue>>
  readonly children: readonly GenUiNode[]
  readonly closed: boolean
}

export interface GenUiTextNode {
  readonly kind: 'text'
  readonly text: string
}

export type GenUiNode = GenUiElementNode | GenUiTextNode

export interface PartialGenUiParseResult {
  readonly nodes: readonly GenUiNode[]
  readonly complete: boolean
  readonly rejectedTags: readonly string[]
}

export interface ExtractedGenUiSegment {
  readonly kind: 'markdown' | 'genui'
  readonly content: string
  readonly parsed?: PartialGenUiParseResult
}

function parseAttributes(rawAttrs: string): Record<string, GenUiPropValue> {
  const props: Record<string, GenUiPropValue> = {}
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
      else if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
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
  readonly tag: GenUiComponentName
  readonly props: Record<string, GenUiPropValue>
  readonly children: GenUiNode[]
  closed: boolean
}

/**
 * Parse a (possibly incomplete/streaming) declarative JSX snippet into a safe AST.
 * Unclosed tags remain in the tree with `closed: false` so UI can render incrementally.
 */
export function parsePartialGenUiJsx(source: string): PartialGenUiParseResult {
  const rootChildren: GenUiNode[] = []
  const stack: MutableElement[] = []
  const rejectedTags: string[] = []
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

    if (!ALLOWED_SET.has(tagName)) {
      if (!rejectedTags.includes(tagName)) rejectedTags.push(tagName)
      continue
    }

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
      tag: tagName as GenUiComponentName,
      props: parseAttributes(rawAttrs),
      children: [],
      closed: isSelfClosing,
    }
    pushNode(element)
    if (!isSelfClosing) stack.push(element)
  }

  // Handle trailing text before an incomplete tag `<Card title="...`
  const trailing = source.slice(lastIndex)
  const incompleteTagStart = trailing.indexOf('<')
  const visibleText = (incompleteTagStart === -1 ? trailing : trailing.slice(0, incompleteTagStart)).trim()
  if (visibleText.length > 0) pushNode({ kind: 'text', text: visibleText })

  return {
    nodes: rootChildren,
    complete: stack.length === 0 && incompleteTagStart === -1,
    rejectedTags,
  }
}

/**
 * Split a streaming assistant Markdown response into interleaved Markdown prose
 * and parsed ```genui fenced blocks (handling unclosed fences mid-stream).
 */
export function extractGenUiSegments(markdown: string): readonly ExtractedGenUiSegment[] {
  const segments: ExtractedGenUiSegment[] = []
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
      const body = markdown.slice(bodyStart)
      segments.push({
        kind: 'genui',
        content: body,
        parsed: parsePartialGenUiJsx(body),
      })
      cursor = markdown.length
      break
    }
    const body = markdown.slice(bodyStart, closeIdx)
    segments.push({
      kind: 'genui',
      content: body,
      parsed: parsePartialGenUiJsx(body),
    })
    cursor = closeIdx + 4
    fenceStart.lastIndex = cursor
  }

  if (cursor < markdown.length) {
    segments.push({ kind: 'markdown', content: markdown.slice(cursor) })
  }
  return segments
}
