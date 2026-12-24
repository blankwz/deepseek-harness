/**
 * A2UI v1.0 surface parser, envelope normalizer, and JSON Pointer / dot-path data-binding engine.
 * Shared by Host tool validation and Client React rendering. Zero external dependencies, zero emojis.
 */

/** Normalized single component node in an A2UI surface. */
export interface A2uiComponentNode {
  readonly id: string
  readonly component: string
  readonly props: Readonly<Record<string, unknown>>
}

/** Normalized A2UI surface ready for rendering and state hydration. */
export interface A2uiSurfacePayload {
  readonly surfaceId: string
  readonly title: string
  readonly rootId: string
  readonly components: ReadonlyMap<string, A2uiComponentNode>
  readonly orderedIds: readonly string[]
  readonly initialDataModel: Record<string, unknown>
}

/** Resolved button or control action descriptor. */
export interface A2uiActionSpec {
  readonly name: string
  readonly context?: Readonly<Record<string, unknown>>
}

/** Parsed `[A2UI Action]` reply extracted from a durable user message in session history. */
export interface A2uiParsedActionReply {
  readonly surfaceId: string
  readonly action: string
  readonly context?: Readonly<Record<string, unknown>>
  readonly dataModel: Record<string, unknown>
}

/** Validation outcome returned by {@link validateA2uiPayload}. */
export type A2uiValidationResult =
  | { readonly ok: true; readonly surface: A2uiSurfacePayload }
  | { readonly ok: false; readonly error: string }

/**
 * Check whether a value is a non-null, non-array plain record.
 * @param value - candidate value.
 * @returns true when value is a plain object record.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Extract a data-binding path if value is a binding object (`{"@path":"/foo"}` or `{"path":"/foo"}`).
 * @param value - raw prop value.
 * @returns trimmed path string, or null when value is not a binding reference.
 */
export function extractBindingPath(value: unknown): string | null {
  if (!isRecord(value)) return null
  if (typeof value['@path'] === 'string' && value['@path'].trim()) return value['@path'].trim()
  if (typeof value.path === 'string' && value.path.trim() && Object.keys(value).length <= 2) {
    return value.path.trim()
  }
  return null
}

const UNSAFE_POINTER_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const MAX_ARRAY_INDEX = 10000
const MAX_INLINE_DEPTH = 32

function isUnsafePointerKey(seg: string): boolean {
  return UNSAFE_POINTER_KEYS.has(seg)
}

/**
 * Parse a JSON Pointer (`"/a/0/b"`), JSONPath (`"$.a.b[0]"`), or dot-path (`"a.b"`) into path segments.
 * @param rawPath - binding path expression.
 * @param model - optional root model to preserve literal top-level keys containing dots.
 * @returns ordered path segments; empty array addresses the root object.
 */
export function normalizePointerSegments(rawPath: string, model?: Record<string, unknown>): string[] {
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed === '/' || trimmed === '$') return []
  if (trimmed.startsWith('/')) {
    return trimmed
      .slice(1)
      .split('/')
      .map(seg => seg.replace(/~1/gu, '/').replace(/~0/gu, '~'))
  }
  if (model && Object.hasOwn(model, trimmed)) {
    return [trimmed]
  }
  let withoutRoot = trimmed
  if (trimmed.startsWith('$.')) {
    withoutRoot = trimmed.slice(2)
  }
  else if (trimmed.startsWith('$[')) {
    withoutRoot = trimmed.slice(1)
  }
  if (withoutRoot.includes('/')) {
    return withoutRoot
      .split('/')
      .filter(Boolean)
      .map(seg => seg.replace(/~1/gu, '/').replace(/~0/gu, '~'))
  }
  const segments: string[] = []
  for (const part of withoutRoot.split('.')) {
    if (!part) continue
    const bracketRe = /([^[\]]+)|\[(\d+)\]/gu
    let match: RegExpExecArray | null = bracketRe.exec(part)
    while (match !== null) {
      const token = match[1] ?? match[2]
      if (token !== undefined && token !== '') segments.push(token)
      match = bracketRe.exec(part)
    }
  }
  return segments
}

/**
 * Read a value from a nested JSON object or array using a JSON Pointer or dot-path.
 * @param model - root dataModel record.
 * @param rawPath - JSON Pointer or dot-separated path.
 * @returns value at path, or undefined when any intermediate segment is absent.
 */
export function getPointerValue(model: Record<string, unknown>, rawPath: string): unknown {
  const segments = normalizePointerSegments(rawPath, model)
  if (segments.length === 0) return model
  let cursor: unknown = model
  for (const seg of segments) {
    if (Array.isArray(cursor)) {
      const idx = Number(seg)
      if (!Number.isInteger(idx) || idx < 0 || idx >= cursor.length) return undefined
      cursor = cursor[idx]
    }
    else if (isRecord(cursor)) {
      if (isUnsafePointerKey(seg) || !Object.hasOwn(cursor, seg)) return undefined
      cursor = cursor[seg]
    }
    else {
      return undefined
    }
  }
  return cursor
}

/**
 * Immutably set a value at a JSON Pointer or dot-path inside a cloned dataModel (preserving arrays and objects).
 * @param model - current dataModel record.
 * @param rawPath - target path expression.
 * @param nextValue - value to write at target path.
 * @returns updated shallow-cloned dataModel along the modified spine.
 */
export function setPointerValue(
  model: Record<string, unknown>,
  rawPath: string,
  nextValue: unknown,
): Record<string, unknown> {
  const segments = normalizePointerSegments(rawPath, model)
  if (segments.length === 0) return isRecord(nextValue) ? { ...nextValue } : model
  if (segments.some(isUnsafePointerKey)) return model

  const writeAt = (current: unknown, index: number): unknown => {
    const seg = segments[index] as string
    const isLast = index === segments.length - 1
    const asIndex = Number(seg)
    const isArrayIndex = Number.isInteger(asIndex) && asIndex >= 0 && asIndex <= MAX_ARRAY_INDEX && String(asIndex) === seg

    if (Array.isArray(current) || (current === undefined && isArrayIndex)) {
      const arr = Array.isArray(current) ? [...current] : []
      if (!isArrayIndex) {
        const fallbackObj: Record<string, unknown> = {}
        arr.forEach((v, i) => { fallbackObj[String(i)] = v })
        fallbackObj[seg] = isLast ? nextValue : writeAt(undefined, index + 1)
        return fallbackObj
      }
      arr[asIndex] = isLast ? nextValue : writeAt(arr[asIndex], index + 1)
      return arr
    }

    const base: Record<string, unknown> = isRecord(current) ? { ...current } : {}
    base[seg] = isLast ? nextValue : writeAt(base[seg], index + 1)
    return base
  }

  const updated = writeAt(model, 0)
  return isRecord(updated) ? updated : model
}

/**
 * Resolve a DynamicValue (literal, `{"literalString":...}`, or `{"@path":...}`) against dataModel.
 * @param value - raw prop or literal wrapper.
 * @param model - active dataModel record.
 * @returns resolved runtime value.
 */
export function resolveDynamicValue(value: unknown, model: Record<string, unknown>): unknown {
  const path = extractBindingPath(value)
  if (path !== null) return getPointerValue(model, path)
  if (isRecord(value)) {
    if (typeof value.literalString === 'string') return value.literalString
    if (typeof value.literalNumber === 'number') return value.literalNumber
    if (typeof value.literalBoolean === 'boolean') return value.literalBoolean
    if (Array.isArray(value.literalArray)) return value.literalArray
    if (value.literal !== undefined) return value.literal
  }
  return value
}

/**
 * Resolve a prop value to a display string.
 * @param value - raw prop or binding.
 * @param model - active dataModel record.
 * @param fallback - string returned when resolved value is nullish or non-primitive.
 * @returns resolved string.
 */
export function resolveString(value: unknown, model: Record<string, unknown>, fallback = ''): string {
  const resolved = resolveDynamicValue(value, model)
  if (typeof resolved === 'string') return resolved
  if (typeof resolved === 'number' || typeof resolved === 'boolean') return String(resolved)
  return fallback
}

/**
 * Resolve a prop value to a boolean.
 * @param value - raw prop or binding.
 * @param model - active dataModel record.
 * @param fallback - boolean returned when resolved value cannot be coerced.
 * @returns resolved boolean.
 */
export function resolveBoolean(value: unknown, model: Record<string, unknown>, fallback = false): boolean {
  const resolved = resolveDynamicValue(value, model)
  if (typeof resolved === 'boolean') return resolved
  if (typeof resolved === 'number') return resolved !== 0
  if (typeof resolved === 'string') {
    const lower = resolved.trim().toLowerCase()
    if (lower === 'true' || lower === '1' || lower === 'yes') return true
    if (lower === 'false' || lower === '0' || lower === 'no' || lower === '') return false
  }
  return fallback
}

/**
 * Resolve a prop value to a finite number.
 * @param value - raw prop or binding.
 * @param model - active dataModel record.
 * @param fallback - number returned when resolved value is not finite.
 * @returns resolved number.
 */
export function resolveNumber(value: unknown, model: Record<string, unknown>, fallback = 0): number {
  const resolved = resolveDynamicValue(value, model)
  if (typeof resolved === 'number' && Number.isFinite(resolved)) return resolved
  if (typeof resolved === 'string' && resolved.trim() !== '') {
    const num = Number(resolved)
    if (Number.isFinite(num)) return num
  }
  return fallback
}

/**
 * Extract deduplicated child component IDs from `child` and `children` props.
 * @param props - normalized component props.
 * @returns ordered, deduplicated child component IDs.
 */
export function resolveChildIds(props: Readonly<Record<string, unknown>>): string[] {
  const ids: string[] = []
  const seen = new Set<string>()
  const pushId = (raw: unknown): void => {
    if (typeof raw !== 'string') return
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) return
    seen.add(trimmed)
    ids.push(trimmed)
  }

  pushId(props.child)
  const rawChildren = props.children
  if (Array.isArray(rawChildren)) {
    for (const item of rawChildren) pushId(item)
  }
  else if (isRecord(rawChildren)) {
    if (Array.isArray(rawChildren.explicitList)) {
      for (const item of rawChildren.explicitList) pushId(item)
    }
    else if (typeof rawChildren.componentId === 'string') {
      pushId(rawChildren.componentId)
    }
    else if (isRecord(rawChildren.template) && typeof rawChildren.template.componentId === 'string') {
      pushId(rawChildren.template.componentId)
    }
  }
  return ids
}

/**
 * Resolve a Button or interactive component's `action` descriptor against the current dataModel.
 * @param rawAction - raw `action` prop (string or `{ name, context }`).
 * @param model - active dataModel record.
 * @param fallbackName - fallback action name when none is explicitly specified.
 * @returns normalized action specification.
 */
export function resolveActionSpec(
  rawAction: unknown,
  model: Record<string, unknown>,
  fallbackName: string,
): A2uiActionSpec {
  if (typeof rawAction === 'string' && rawAction.trim()) {
    return { name: rawAction.trim() }
  }
  if (isRecord(rawAction)) {
    const rawEvent = isRecord(rawAction.event) ? rawAction.event : rawAction
    let name = fallbackName
    if (typeof rawEvent.name === 'string' && rawEvent.name.trim()) {
      name = rawEvent.name.trim()
    }
    else if (typeof rawEvent.type === 'string' && rawEvent.type.trim()) {
      name = rawEvent.type.trim()
    }
    const context: Record<string, unknown> = {}
    const rawCtx = rawEvent.context
    if (Array.isArray(rawCtx)) {
      for (const entry of rawCtx) {
        if (isRecord(entry) && typeof entry.key === 'string') {
          context[entry.key] = resolveDynamicValue(entry.value, model)
        }
      }
    }
    else if (isRecord(rawCtx)) {
      for (const [k, v] of Object.entries(rawCtx)) {
        context[k] = resolveDynamicValue(v, model)
      }
    }
    return Object.keys(context).length > 0 ? { name, context } : { name }
  }
  return { name: fallbackName }
}

function decodeDataModelEntries(rawEntries: unknown): Record<string, unknown> {
  if (isRecord(rawEntries)) return { ...rawEntries }
  if (!Array.isArray(rawEntries)) return {}
  const out: Record<string, unknown> = {}
  for (const entry of rawEntries) {
    if (!isRecord(entry) || typeof entry.key !== 'string' || !entry.key.trim()) continue
    const key = entry.key.trim()
    if ('value' in entry) out[key] = entry.value
    else if (typeof entry.valueString === 'string') out[key] = entry.valueString
    else if (typeof entry.valueNumber === 'number') out[key] = entry.valueNumber
    else if (typeof entry.valueBoolean === 'boolean') out[key] = entry.valueBoolean
    else if (Array.isArray(entry.valueArray)) out[key] = entry.valueArray
    else if (entry.valueMap !== undefined) out[key] = decodeDataModelEntries(entry.valueMap)
  }
  return out
}

function looksLikeInlineComponent(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false
  if (typeof value.component === 'string' && value.component.trim() !== '') return true
  if (typeof value.type === 'string' && value.type.trim() !== '' && extractBindingPath(value) === null) return true
  if (isRecord(value.component) && Object.keys(value.component).length === 1) return true
  return false
}

/**
 * Determine the bound dataModel path and literal initial value for an input component.
 * Avoids reading `props.text` as `TextField` initial value when `props.text` is serving as the field's label.
 * @param node - normalized component node.
 * @returns `{ boundPath, initialValue }` or null for non-input components.
 */
export function resolveInputBindingSpec(
  node: A2uiComponentNode,
): { readonly boundPath: string; readonly initialValue: unknown } | null {
  const { id, component, props } = node
  switch (component) {
    case 'TextField':
    case 'DateTimeInput': {
      const hasExplicitLabel = props.label !== undefined || props.title !== undefined
      const valueProp = props.value ?? props.defaultValue ?? props.initialValue ?? (hasExplicitLabel ? props.text : undefined)
      const explicitPath = extractBindingPath(valueProp) ?? extractBindingPath(props.binding)
      const boundPath = explicitPath ?? `/${id}`
      const literal = explicitPath !== null ? undefined : resolveDynamicValue(valueProp, {})
      const initialValue = typeof literal === 'string' || typeof literal === 'number' ? String(literal) : undefined
      return { boundPath, initialValue }
    }
    case 'CheckBox': {
      const valueProp = props.value ?? props.checked ?? props.defaultValue ?? props.initialValue
      const explicitPath = extractBindingPath(valueProp) ?? extractBindingPath(props.binding)
      const boundPath = explicitPath ?? `/${id}`
      const literal = explicitPath !== null ? undefined : resolveDynamicValue(valueProp, {})
      let initialValue: boolean | undefined
      if (typeof literal === 'boolean') {
        initialValue = literal
      }
      else if (literal === 'true' || literal === 'false') {
        initialValue = literal === 'true'
      }
      return { boundPath, initialValue }
    }
    case 'ChoicePicker':
    case 'MultipleChoice':
    case 'Select':
    case 'Dropdown': {
      const valueProp = props.value ?? props.selections ?? props.selected ?? props.defaultValue ?? props.initialValue
      const explicitPath = extractBindingPath(valueProp) ?? extractBindingPath(props.binding)
      const boundPath = explicitPath ?? `/${id}`
      const literal = explicitPath !== null ? undefined : resolveDynamicValue(valueProp, {})
      let initialValue: string[] | string | undefined
      if (Array.isArray(literal)) {
        initialValue = literal.map(String)
      }
      else if (typeof literal === 'string' || typeof literal === 'number') {
        initialValue = String(literal)
      }
      return { boundPath, initialValue }
    }
    case 'Slider': {
      const valueProp = props.value ?? props.defaultValue ?? props.initialValue
      const explicitPath = extractBindingPath(valueProp) ?? extractBindingPath(props.binding)
      const boundPath = explicitPath ?? `/${id}`
      const literal = explicitPath !== null ? undefined : resolveDynamicValue(valueProp, {})
      const min = typeof props.min === 'number' && Number.isFinite(props.min) ? props.min : 0
      let initialValue = min
      if (typeof literal === 'number' && Number.isFinite(literal)) {
        initialValue = literal
      }
      else if (typeof literal === 'string' && literal.trim() !== '' && Number.isFinite(Number(literal))) {
        initialValue = Number(literal)
      }
      return { boundPath, initialValue }
    }
    default:
      return null
  }
}

function unwrapEnvelope(rawParsed: unknown): {
  surfaceId: string
  title: string
  explicitRoot: string
  rawComponents: unknown[]
  initialDataModel: Record<string, unknown>
} | null {
  const envelopes: Record<string, unknown>[] = []
  if (Array.isArray(rawParsed)) {
    for (const item of rawParsed) {
      if (isRecord(item)) envelopes.push(item)
    }
  }
  else if (isRecord(rawParsed)) {
    envelopes.push(rawParsed)
  }
  if (envelopes.length === 0) return null

  let surfaceId = ''
  let title = ''
  let explicitRoot = ''
  const rawComponents: unknown[] = []
  let initialDataModel: Record<string, unknown> = {}

  for (const env of envelopes) {
    let surfaceObj: Record<string, unknown> = env
    if (isRecord(env.surfaceUpdate)) surfaceObj = env.surfaceUpdate
    else if (isRecord(env.updateComponents)) surfaceObj = env.updateComponents
    else if (isRecord(env.createSurface)) surfaceObj = env.createSurface
    else if (isRecord(env.surface)) surfaceObj = env.surface

    if (!surfaceId && typeof surfaceObj.surfaceId === 'string' && surfaceObj.surfaceId.trim()) {
      surfaceId = surfaceObj.surfaceId.trim()
    }
    if (!surfaceId && typeof env.surfaceId === 'string' && env.surfaceId.trim()) {
      surfaceId = env.surfaceId.trim()
    }
    if (!title && typeof surfaceObj.title === 'string' && surfaceObj.title.trim()) {
      title = surfaceObj.title.trim()
    }
    if (!title && typeof env.title === 'string' && env.title.trim()) {
      title = env.title.trim()
    }

    const rootCandidate = surfaceObj.rootId ?? surfaceObj.root ?? env.rootId ?? env.root
    if (!explicitRoot && typeof rootCandidate === 'string' && rootCandidate.trim()) {
      explicitRoot = rootCandidate.trim()
    }
    else if (looksLikeInlineComponent(rootCandidate)) {
      const rootInlineId = typeof rootCandidate.id === 'string' && rootCandidate.id.trim()
        ? rootCandidate.id.trim()
        : 'root'
      if (!explicitRoot) explicitRoot = rootInlineId
      rawComponents.push({ ...rootCandidate, id: rootInlineId })
    }

    if (isRecord(env.beginRendering)) {
      const br = env.beginRendering
      if (!surfaceId && typeof br.surfaceId === 'string' && br.surfaceId.trim()) surfaceId = br.surfaceId.trim()
      if (!explicitRoot && typeof br.root === 'string' && br.root.trim()) explicitRoot = br.root.trim()
      if (!explicitRoot && typeof br.rootId === 'string' && br.rootId.trim()) explicitRoot = br.rootId.trim()
    }

    if (Array.isArray(surfaceObj.components)) {
      rawComponents.push(...surfaceObj.components)
    }
    else if (isRecord(surfaceObj.components)) {
      for (const [compId, compVal] of Object.entries(surfaceObj.components)) {
        if (isRecord(compVal)) rawComponents.push({ id: compId, ...compVal })
      }
    }

    if (isRecord(env.dataModel)) {
      initialDataModel = { ...initialDataModel, ...env.dataModel }
    }
    if (isRecord(surfaceObj.dataModel)) {
      initialDataModel = { ...initialDataModel, ...surfaceObj.dataModel }
    }
    let dmUpdate: Record<string, unknown> | null = null
    if (isRecord(env.dataModelUpdate)) dmUpdate = env.dataModelUpdate
    else if (isRecord(env.updateDataModel)) dmUpdate = env.updateDataModel
    if (dmUpdate) {
      const decoded = decodeDataModelEntries(dmUpdate.contents ?? dmUpdate.value ?? dmUpdate.data ?? dmUpdate.dataModel)
      const targetPath = typeof dmUpdate.path === 'string' ? dmUpdate.path.trim() : ''
      if (targetPath && targetPath !== '/') {
        initialDataModel = setPointerValue(initialDataModel, targetPath, decoded)
      }
      else {
        initialDataModel = { ...initialDataModel, ...decoded }
      }
    }
  }

  return {
    surfaceId: surfaceId || 'surface',
    title,
    explicitRoot,
    rawComponents,
    initialDataModel,
  }
}

/**
 * Parse raw `render_a2ui` arguments (JSON string or parsed object) into a normalized A2UI surface.
 * @param rawInput - JSON string or object from `tool/call` or `tool/ptc-dispatch`.
 * @returns normalized surface payload, or null when JSON is malformed or not an object/array.
 */
export function parseA2uiPayload(rawInput: string | Readonly<Record<string, unknown>>): A2uiSurfacePayload | null {
  let parsed: unknown
  if (typeof rawInput === 'string') {
    if (!rawInput.trim()) return null
    try {
      parsed = JSON.parse(rawInput)
    }
    catch (_parseError) {
      // Streaming partial JSON or malformed tool arguments cannot be rendered as a surface yet.
      return null
    }
  }
  else {
    parsed = rawInput
  }

  const env = unwrapEnvelope(parsed)
  if (!env) return null

  const components = new Map<string, A2uiComponentNode>()
  const orderedIds: string[] = []
  let inlineSeq = 0

  const registerComponentObject = (item: Record<string, unknown>, fallbackId?: string, depth = 0): string | null => {
    if (depth > MAX_INLINE_DEPTH) return null
    const rawId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : (fallbackId ?? '')
    if (!rawId) return null

    let componentType = ''
    let props: Record<string, unknown> = {}

    let directType = ''
    if (typeof item.component === 'string' && item.component.trim()) {
      directType = item.component.trim()
    }
    else if (typeof item.type === 'string' && item.type.trim()) {
      directType = item.type.trim()
    }

    if (directType) {
      componentType = directType
      const nestedProps = isRecord(item.props) ? item.props : {}
      props = { ...nestedProps, ...item }
      delete props.id
      delete props.component
      delete props.type
      delete props.props
    }
    else if (isRecord(item.component)) {
      const firstKey = Object.keys(item.component)[0]
      if (firstKey) {
        componentType = firstKey.trim()
        const nested = item.component[firstKey]
        const nestedRec = isRecord(nested) ? nested : {}
        const innerProps = isRecord(nestedRec.props) ? nestedRec.props : {}
        const siblings = { ...item }
        delete siblings.id
        delete siblings.component
        props = { ...siblings, ...innerProps, ...nestedRec }
        delete props.props
      }
    }

    if (!componentType) return null

    if (looksLikeInlineComponent(props.child)) {
      inlineSeq += 1
      const childId = registerComponentObject(props.child, `${rawId}__inline_${inlineSeq}`, depth + 1)
      if (childId) props.child = childId
    }

    if (Array.isArray(props.children)) {
      const normalizedChildren: string[] = []
      for (const childEntry of props.children) {
        if (typeof childEntry === 'string' && childEntry.trim()) {
          normalizedChildren.push(childEntry.trim())
        }
        else if (looksLikeInlineComponent(childEntry)) {
          inlineSeq += 1
          const childId = registerComponentObject(childEntry, `${rawId}__inline_${inlineSeq}`, depth + 1)
          if (childId) normalizedChildren.push(childId)
        }
      }
      props.children = normalizedChildren
    }

    let rawTabs: unknown[] | null = null
    if (Array.isArray(props.tabs)) rawTabs = props.tabs
    else if (Array.isArray(props.tabItems)) rawTabs = props.tabItems
    if (rawTabs) {
      props.tabs = rawTabs.map((tabItem) => {
        if (!isRecord(tabItem)) return tabItem
        const clonedTab = { ...tabItem }
        const tabChild = clonedTab.child ?? clonedTab.content
        if (looksLikeInlineComponent(tabChild)) {
          inlineSeq += 1
          const childId = registerComponentObject(tabChild, `${rawId}__tab_${inlineSeq}`, depth + 1)
          if (childId) clonedTab.child = childId
        }
        return clonedTab
      })
    }

    if (!components.has(rawId)) {
      orderedIds.push(rawId)
    }
    components.set(rawId, { id: rawId, component: componentType, props })
    return rawId
  }

  for (let i = 0; i < env.rawComponents.length; i++) {
    const item = env.rawComponents[i]
    if (!isRecord(item)) continue
    registerComponentObject(item, `node_${i + 1}`)
  }

  let rootId = orderedIds[0] ?? ''
  if (env.explicitRoot && components.has(env.explicitRoot)) {
    rootId = env.explicitRoot
  }
  else if (components.has('root')) {
    rootId = 'root'
  }

  let hydratedDataModel: Record<string, unknown> = { ...env.initialDataModel }
  for (const node of components.values()) {
    const spec = resolveInputBindingSpec(node)
    if (!spec || spec.initialValue === undefined) continue
    if (getPointerValue(hydratedDataModel, spec.boundPath) === undefined) {
      hydratedDataModel = setPointerValue(hydratedDataModel, spec.boundPath, spec.initialValue)
    }
  }

  return {
    surfaceId: env.surfaceId,
    title: env.title,
    rootId,
    components,
    orderedIds,
    initialDataModel: hydratedDataModel,
  }
}

/**
 * Validate an A2UI tool payload and return actionable diagnostic feedback when invalid.
 * @param rawInput - JSON string or parsed tool arguments.
 * @returns `{ ok: true, surface }` when renderable, or `{ ok: false, error }` when empty/malformed.
 */
export function validateA2uiPayload(rawInput: string | Readonly<Record<string, unknown>>): A2uiValidationResult {
  const surface = parseA2uiPayload(rawInput)
  if (!surface) {
    return { ok: false, error: 'Payload is not a valid JSON A2UI object.' }
  }
  if (surface.components.size === 0 || !surface.rootId || !surface.components.has(surface.rootId)) {
    return {
      ok: false,
      error: 'Surface contains no valid renderable components. Provide a non-empty `components` array where each entry has `id` and `component` (e.g. "Column", "Text", "ChoicePicker", "Button").',
    }
  }
  return { ok: true, surface }
}

const ACTION_PREFIX = '[A2UI Action]'

/**
 * Serialize a user A2UI action into the structured follow-up wire block sent back to the chat Session.
 * @param surfaceId - identifier of the originating A2UI surface.
 * @param action - resolved action specification.
 * @param dataModel - latest interactive dataModel values.
 * @returns formatted wire string starting with `[A2UI Action]`.
 */
export function serializeA2uiActionPayload(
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
  return `${ACTION_PREFIX} ${action.name}\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``
}

/**
 * Parse a durable `[A2UI Action]` user prompt back into its structured surface action and dataModel.
 * @param rawPrompt - plain text content of a user message event.
 * @returns parsed action reply, or null if the message is not an A2UI action submission.
 */
export function parseA2uiActionReply(rawPrompt: string): A2uiParsedActionReply | null {
  const trimmed = rawPrompt.trim()
  if (!trimmed.startsWith(ACTION_PREFIX)) return null
  const fenceMatch = /```json\s*([\s\S]*?)```/u.exec(trimmed)
  if (!fenceMatch?.[1]) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(fenceMatch[1])
  }
  catch (_invalidReplyJson) {
    // User text that merely begins with the prefix without valid JSON is not a structured A2UI reply.
    return null
  }
  if (!isRecord(parsed)) return null
  if (typeof parsed.surfaceId !== 'string' || !parsed.surfaceId.trim()) return null
  if (typeof parsed.action !== 'string' || !parsed.action.trim()) return null
  return {
    surfaceId: parsed.surfaceId.trim(),
    action: parsed.action.trim(),
    ...(isRecord(parsed.context) ? { context: parsed.context } : {}),
    dataModel: isRecord(parsed.dataModel) ? { ...parsed.dataModel } : {},
  }
}
