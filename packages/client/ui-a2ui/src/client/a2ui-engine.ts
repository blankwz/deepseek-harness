/**
 * Lightweight A2UI v1.0 surface parser and JSON Pointer data-model binding engine.
 * Pure TypeScript, zero external dependencies, browser-safe.
 */

export interface A2uiComponentNode {
  readonly id: string
  readonly component: string
  readonly props: Readonly<Record<string, unknown>>
}

export interface A2uiSurfacePayload {
  readonly surfaceId: string
  readonly title: string
  readonly rootId: string
  readonly components: ReadonlyMap<string, A2uiComponentNode>
  readonly orderedIds: readonly string[]
  readonly initialDataModel: Record<string, unknown>
}

export interface A2uiActionSpec {
  readonly name: string
  readonly context?: Readonly<Record<string, unknown>>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Extract a JSON Pointer path if value is a DataBinding (`{"@path":"/foo"}` or `{"path":"/foo"}`). */
export function extractBindingPath(value: unknown): string | null {
  if (!isRecord(value)) return null
  if (typeof value['@path'] === 'string' && value['@path'].trim()) return value['@path'].trim()
  if (typeof value.path === 'string' && value.path.trim()) return value.path.trim()
  return null
}

/** Read a value from a nested JSON object using a JSON Pointer (e.g. "/user/name" or "user.name"). */
export function getPointerValue(model: Record<string, unknown>, rawPath: string): unknown {
  const cleaned = rawPath.startsWith('/') ? rawPath.slice(1) : rawPath
  if (!cleaned) return model
  const segments = cleaned.split('/').map(s => s.replace(/~1/gu, '/').replace(/~0/gu, '~'))
  let cursor: unknown = model
  for (const seg of segments) {
    if (!isRecord(cursor)) return undefined
    cursor = cursor[seg]
  }
  return cursor
}

/** Immutably set a value at a JSON Pointer path inside a cloned dataModel. */
export function setPointerValue(
  model: Record<string, unknown>,
  rawPath: string,
  nextValue: unknown,
): Record<string, unknown> {
  const cleaned = rawPath.startsWith('/') ? rawPath.slice(1) : rawPath
  if (!cleaned) return isRecord(nextValue) ? { ...nextValue } : model
  const segments = cleaned.split('/').map(s => s.replace(/~1/gu, '/').replace(/~0/gu, '~'))
  const root: Record<string, unknown> = { ...model }
  let cursor = root
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i] as string
    const existing = cursor[key]
    const cloned = isRecord(existing) ? { ...existing } : {}
    cursor[key] = cloned
    cursor = cloned
  }
  const leaf = segments[segments.length - 1] as string
  cursor[leaf] = nextValue
  return root
}

/** Resolve a DynamicValue (literal, `{"literalString":...}`, or `{"@path":...}`) against dataModel. */
export function resolveDynamicValue(value: unknown, model: Record<string, unknown>): unknown {
  const path = extractBindingPath(value)
  if (path !== null) return getPointerValue(model, path)
  if (isRecord(value)) {
    if (typeof value.literalString === 'string') return value.literalString
    if (typeof value.literalNumber === 'number') return value.literalNumber
    if (typeof value.literalBoolean === 'boolean') return value.literalBoolean
    if (Array.isArray(value.literalArray)) return value.literalArray
  }
  return value
}

export function resolveString(value: unknown, model: Record<string, unknown>, fallback = ''): string {
  const resolved = resolveDynamicValue(value, model)
  if (typeof resolved === 'string') return resolved
  if (typeof resolved === 'number' || typeof resolved === 'boolean') return String(resolved)
  return fallback
}

export function resolveBoolean(value: unknown, model: Record<string, unknown>, fallback = false): boolean {
  const resolved = resolveDynamicValue(value, model)
  if (typeof resolved === 'boolean') return resolved
  if (typeof resolved === 'string') return resolved === 'true'
  return fallback
}

export function resolveChildIds(props: Readonly<Record<string, unknown>>): string[] {
  const ids: string[] = []
  if (typeof props.child === 'string' && props.child.trim()) {
    ids.push(props.child.trim())
  }
  const rawChildren = props.children
  if (Array.isArray(rawChildren)) {
    for (const item of rawChildren) {
      if (typeof item === 'string' && item.trim()) ids.push(item.trim())
    }
  }
  else if (isRecord(rawChildren) && Array.isArray(rawChildren.explicitList)) {
    for (const item of rawChildren.explicitList) {
      if (typeof item === 'string' && item.trim()) ids.push(item.trim())
    }
  }
  return ids
}

export function resolveActionSpec(
  rawAction: unknown,
  model: Record<string, unknown>,
  fallbackName: string,
): A2uiActionSpec {
  if (typeof rawAction === 'string' && rawAction.trim()) {
    return { name: rawAction.trim() }
  }
  if (isRecord(rawAction)) {
    const name = typeof rawAction.name === 'string' && rawAction.name.trim()
      ? rawAction.name.trim()
      : fallbackName
    const context: Record<string, unknown> = {}
    if (Array.isArray(rawAction.context)) {
      for (const entry of rawAction.context) {
        if (isRecord(entry) && typeof entry.key === 'string') {
          context[entry.key] = resolveDynamicValue(entry.value, model)
        }
      }
    }
    else if (isRecord(rawAction.context)) {
      for (const [k, v] of Object.entries(rawAction.context)) {
        context[k] = resolveDynamicValue(v, model)
      }
    }
    return Object.keys(context).length > 0 ? { name, context } : { name }
  }
  return { name: fallbackName }
}

/** Parse raw `render_a2ui` tool arguments JSON into a normalized A2UI surface. */
export function parseA2uiPayload(argsRaw: string): A2uiSurfacePayload | null {
  if (!argsRaw.trim()) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(argsRaw)
  }
  catch {
    return null
  }
  if (!isRecord(parsed)) return null

  const surfaceId = typeof parsed.surfaceId === 'string' && parsed.surfaceId.trim()
    ? parsed.surfaceId.trim()
    : 'surface'
  const title = typeof parsed.title === 'string' ? parsed.title.trim() : ''
  const rawComponents = Array.isArray(parsed.components) ? parsed.components : []
  const components = new Map<string, A2uiComponentNode>()
  const orderedIds: string[] = []

  for (const item of rawComponents) {
    if (!isRecord(item)) continue
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : ''
    if (!id) continue
    let componentType = ''
    let props: Record<string, unknown> = {}
    if (typeof item.component === 'string' && item.component.trim()) {
      componentType = item.component.trim()
      props = { ...item }
      delete props.id
      delete props.component
      if (isRecord(item.props)) {
        props = { ...item.props, ...props }
        delete props.props
      }
    }
    else if (isRecord(item.component)) {
      const firstKey = Object.keys(item.component)[0]
      if (firstKey) {
        componentType = firstKey
        const nested = item.component[firstKey]
        props = isRecord(nested) ? { ...nested } : {}
      }
    }
    if (!componentType) continue
    components.set(id, { id, component: componentType, props })
    orderedIds.push(id)
  }

  const explicitRoot = typeof parsed.rootId === 'string' && parsed.rootId.trim()
    ? parsed.rootId.trim()
    : ''
  const rootId = explicitRoot && components.has(explicitRoot)
    ? explicitRoot
    : components.has('root')
      ? 'root'
      : (orderedIds[0] ?? '')

  const initialDataModel = isRecord(parsed.dataModel) ? { ...parsed.dataModel } : {}

  return {
    surfaceId,
    title,
    rootId,
    components,
    orderedIds,
    initialDataModel,
  }
}

/** Build the structured follow-up message sent back to the DSH chat Session on user action. */
export function formatA2uiActionMessage(
  surfaceId: string,
  action: A2uiActionSpec,
  dataModel: Record<string, unknown>,
): string {
  const payload = {
    surfaceId,
    action: action.name,
    ...(action.context ? { context: action.context } : {}),
    dataModel,
  }
  return `[A2UI Action] ${action.name}\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``
}
