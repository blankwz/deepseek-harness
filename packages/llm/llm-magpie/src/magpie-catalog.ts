/**
 * Live model-catalog discovery and normalization for the Magpie local gateway.
 * Reads `GET {baseURL}/models`, extracts Magpie's rich metadata (display names,
 * routing-group labels, context windows, output caps, input modalities, and
 * reasoning levels), and caches results with TTL and in-flight deduplication.
 *
 * @module @deepseek-ai/dsh-llm-magpie/magpie-catalog
 */
import { attributionHeaders, LlmError } from '@deepseek-ai/dsh-llm'
import type { LlmDiscoveredModel, ModelModality } from '@deepseek-ai/dsh-llm'
import type { PiAiModelProfile, PiAiReasoningEfforts } from '@deepseek-ai/dsh-llm-pi-ai'

/** Supported pi-ai thinking level identifiers accepted by `reasoningEfforts`. */
const KNOWN_THINKING_LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const)
type KnownThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** Normalized model record parsed from one Magpie `/v1/models` entry. */
export interface MagpieCatalogModel {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly ownedBy?: string
  readonly contextWindow?: number
  readonly maxTokens?: number
  readonly inputModalities: readonly ModelModality[]
  readonly reasoningEfforts?: PiAiReasoningEfforts
}

/** Raw JSON entry returned by Magpie's `GET /v1/models` endpoint. */
interface RawMagpieModel {
  id?: unknown
  name?: unknown
  display_name?: unknown
  displayName?: unknown
  magpie_label?: unknown
  owned_by?: unknown
  context_window?: unknown
  context_length?: unknown
  contextWindow?: unknown
  max_input_tokens?: unknown
  max_output_tokens?: unknown
  max_tokens?: unknown
  maxOutputTokens?: unknown
  maxTokens?: unknown
  modalities?: { input?: unknown } | null
  reasoning?: unknown
  reasoning_levels?: unknown
  supported_reasoning_levels?: unknown
}

function positiveInt(...candidates: readonly unknown[]): number | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0) return candidate
  }
  return undefined
}

function nonEmptyString(...candidates: readonly unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate.trim()
  }
  return undefined
}

function parseModalities(raw: RawMagpieModel['modalities']): readonly ModelModality[] {
  const inputs = raw?.input
  if (!Array.isArray(inputs)) return ['text']
  const result: ModelModality[] = []
  if (inputs.includes('text')) result.push('text')
  if (inputs.includes('image')) result.push('image')
  return result.length > 0 ? result : ['text']
}

function parseReasoningEfforts(raw: RawMagpieModel): PiAiReasoningEfforts | undefined {
  const levels: string[] = []
  if (Array.isArray(raw.reasoning_levels)) {
    for (const item of raw.reasoning_levels) {
      if (typeof item === 'string' && item.trim().length > 0) levels.push(item.trim().toLowerCase())
    }
  } else if (Array.isArray(raw.supported_reasoning_levels)) {
    for (const item of raw.supported_reasoning_levels) {
      if (typeof item === 'object' && item !== null && typeof (item as { effort?: unknown }).effort === 'string') {
        const effort = ((item as { effort: string }).effort).trim().toLowerCase()
        if (effort.length > 0) levels.push(effort)
      }
    }
  }
  const mapped: Partial<Record<KnownThinkingLevel, string | null>> = {}
  let hasNonOff = false
  for (const level of levels) {
    if (KNOWN_THINKING_LEVELS.has(level as KnownThinkingLevel)) {
      const key = level as KnownThinkingLevel
      mapped[key] = level === 'off' ? null : level
      if (key !== 'off') hasNonOff = true
    }
  }
  if (!hasNonOff) return undefined
  return mapped as PiAiReasoningEfforts
}

/**
 * Parse a Magpie `GET /v1/models` JSON response into normalized catalog entries.
 * @param body - parsed JSON payload from Magpie.
 * @returns deduplicated catalog models in endpoint order.
 */
export function parseMagpieModels(body: unknown): MagpieCatalogModel[] {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) {
    throw new LlmError('Magpie /v1/models response did not contain a "data" array', 'DISCOVERY_FAILED')
  }
  const seen = new Set<string>()
  const models: MagpieCatalogModel[] = []
  for (const entry of data as readonly unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue
    const raw = entry as RawMagpieModel
    const id = nonEmptyString(raw.id)
    if (id === undefined || seen.has(id)) continue
    seen.add(id)
    const name = nonEmptyString(raw.display_name, raw.displayName, raw.name) ?? id
    const description = nonEmptyString(raw.magpie_label)
    const ownedBy = nonEmptyString(raw.owned_by)
    const contextWindow = positiveInt(raw.context_window, raw.context_length, raw.contextWindow, raw.max_input_tokens)
    const maxTokens = positiveInt(raw.max_output_tokens, raw.max_tokens, raw.maxOutputTokens, raw.maxTokens)
    const inputModalities = parseModalities(raw.modalities)
    const reasoningEfforts = parseReasoningEfforts(raw)
    models.push({
      id,
      name,
      ...description === undefined ? {} : { description },
      ...ownedBy === undefined ? {} : { ownedBy },
      ...contextWindow === undefined ? {} : { contextWindow },
      ...maxTokens === undefined ? {} : { maxTokens },
      inputModalities,
      ...reasoningEfforts === undefined ? {} : { reasoningEfforts },
    })
  }
  return models
}

/**
 * Convert a normalized Magpie model entry into a `PiAiModelProfile`.
 * @param model - normalized Magpie catalog entry.
 * @returns profile entry consumable by `resolveProfiles()`.
 */
export function toPiAiModelProfile(model: MagpieCatalogModel): PiAiModelProfile {
  return {
    id: model.id,
    name: model.name,
    ...model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow },
    ...model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens },
    input: [...model.inputModalities],
    ...model.reasoningEfforts === undefined ? {} : { reasoningEfforts: model.reasoningEfforts },
  }
}

/**
 * Convert a normalized Magpie model entry into a discovery candidate for settings UI.
 * @param model - normalized Magpie catalog entry.
 * @returns discovery metadata entry.
 */
export function toDiscoveredModel(model: MagpieCatalogModel): LlmDiscoveredModel {
  return {
    id: model.id,
    name: model.name,
    ...model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow },
    ...model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens },
    inputModalities: [...model.inputModalities],
  }
}

/** Options for fetching models from a Magpie endpoint. */
export interface FetchMagpieModelsOptions {
  readonly baseURL: string
  readonly apiKey?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly fetchImpl?: typeof fetch
}

/**
 * Fetch and parse the live model list from a Magpie gateway endpoint.
 * @param options - endpoint URL, optional auth key, headers, timeout, and abort signal.
 * @returns parsed Magpie catalog models.
 * @throws LlmError when the endpoint cannot be reached or returns an invalid reply.
 */
export async function fetchMagpieModels(options: FetchMagpieModelsOptions): Promise<MagpieCatalogModel[]> {
  const base = options.baseURL.replace(/\/+$/, '')
  const url = `${base}/models`
  const timeoutMs = options.timeoutMs ?? 5_000
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const signal = options.signal === undefined ? timeoutSignal : AbortSignal.any([options.signal, timeoutSignal])
  const headers = new Headers(options.headers === undefined ? undefined : Object.entries(options.headers))
  headers.set('accept', 'application/json')
  if (options.apiKey !== undefined && options.apiKey.length > 0) {
    headers.set('authorization', `Bearer ${options.apiKey}`)
  }
  for (const [name, value] of Object.entries(attributionHeaders())) headers.set(name, value)
  const doFetch = options.fetchImpl ?? fetch
  let response: Response
  try {
    response = await doFetch(url, { method: 'GET', headers, signal })
  } catch (error: unknown) {
    if (options.signal?.aborted) {
      throw new LlmError('Magpie model discovery aborted by caller', 'ABORTED', { cause: error })
    }
    throw new LlmError(`Could not reach Magpie at ${url}`, 'DISCOVERY_FAILED', { cause: error })
  }
  if (!response.ok) {
    throw new LlmError(
      `Magpie ${url} answered ${response.status}${response.status === 401 || response.status === 403 ? '; check the API key' : ''}`,
      'DISCOVERY_FAILED',
    )
  }
  let body: unknown
  try {
    body = await response.json()
  } catch (error: unknown) {
    throw new LlmError(`Magpie ${url} did not return valid JSON`, 'DISCOVERY_FAILED', { cause: error })
  }
  return parseMagpieModels(body)
}

/** TTL-cached, concurrency-deduplicated Magpie catalog fetcher. */
export class MagpieCatalogCache {
  private cachedModels: readonly MagpieCatalogModel[] = []
  private cachedAt = 0
  private cachedKey = ''
  private inFlight: Promise<readonly MagpieCatalogModel[]> | undefined

  /** Return the most recently fetched models without performing network I/O. */
  current(): readonly MagpieCatalogModel[] {
    return this.cachedModels
  }

  /** Clear cached models so the next lookup hits Magpie immediately. */
  invalidate(): void {
    this.cachedAt = 0
    this.cachedKey = ''
  }

  /**
   * Fetch models from Magpie, reusing a warm cache entry within `cacheTtlMs`.
   * @param options - fetch options plus cache TTL.
   * @returns fetched or cached models.
   */
  async get(options: FetchMagpieModelsOptions & { readonly cacheTtlMs: number; readonly force?: boolean }): Promise<readonly MagpieCatalogModel[]> {
    const key = `${options.baseURL}\n${options.apiKey ?? ''}`
    const now = Date.now()
    if (
      !options.force
      && this.cachedKey === key
      && this.cachedModels.length > 0
      && now - this.cachedAt < options.cacheTtlMs
    ) {
      return this.cachedModels
    }
    if (this.inFlight !== undefined && this.cachedKey === key && !options.force) {
      return this.inFlight
    }
    const request = fetchMagpieModels(options)
      .then((models) => {
        this.cachedModels = models
        this.cachedAt = Date.now()
        this.cachedKey = key
        return models
      })
      .finally(() => {
        if (this.inFlight === request) this.inFlight = undefined
      })
    this.cachedKey = key
    this.inFlight = request
    return request
  }
}
