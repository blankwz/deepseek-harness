/**
 * Provider-neutral ACP semantic config option mapping and per-model option
 * shape deduplication, adapted from Lody's `acp-run-config.ts` and
 * `acp-model-config-options.ts`.
 *
 * @module @deepseek-ai/dsh-llm-acp-provider/semantic-config
 */
import type { LlmModelReasoningInfo, ReasoningEffortId } from '@deepseek-ai/dsh-llm'

/** Normalized scalar value accepted by an ACP `configOption`. */
export type AcpConfigOptionValue = string | boolean

/** One selectable value inside an ACP select `configOption`. */
export interface AcpConfigOptionChoice {
  readonly value: string
  readonly name: string
  readonly description?: string
  readonly group?: string
}

/** Normalized ACP `configOption` summary. */
export interface AcpConfigOptionSummary {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly category?: string
  readonly type: 'select' | 'boolean'
  readonly currentValue: AcpConfigOptionValue
  readonly options: readonly AcpConfigOptionChoice[]
}

/** Known ACP config ids carrying reasoning effort / thought level. */
export const ACP_EFFORT_CONFIG_IDS = ['reasoning_effort', 'effort'] as const

/** Known ACP config ids carrying fast-mode / speed-tier toggles. */
export const ACP_FAST_MODE_CONFIG_IDS = ['fast-mode', 'fast'] as const

/** Category token for reasoning effort options in ACP. */
export const ACP_THOUGHT_LEVEL_CATEGORY = 'thought_level'

/**
 * Compute a deterministic 64-bit hex content id (dual 32-bit FNV-1a) for an
 * ACP config option list, enabling per-model option shape deduplication.
 * @param configOptions - Normalized option list (excluding model selector).
 * @returns 16-character lowercase hex shape id.
 */
export function getAcpConfigOptionsShapeId(configOptions: readonly AcpConfigOptionSummary[]): string {
  const text = JSON.stringify(configOptions.map(opt => [
    opt.id,
    opt.name,
    opt.description ?? null,
    opt.category ?? null,
    opt.type,
    opt.options.map(choice => [choice.value, choice.name, choice.description ?? null, choice.group ?? null]),
  ]))
  let a = 0x811c9dc5
  let b = 0x01000193 ^ text.length
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b ^ code, 0x5bd1e995) >>> 0
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`
}

/** Whether a config option represents the ACP model selector. */
export function isModelConfigOption(option: AcpConfigOptionSummary): boolean {
  return option.type === 'select' && (option.category === 'model' || option.id === 'model')
}

/** Whether a config option represents reasoning effort / thought level. */
export function isThoughtLevelConfigOption(option: AcpConfigOptionSummary): boolean {
  return option.category === ACP_THOUGHT_LEVEL_CATEGORY
    || (ACP_EFFORT_CONFIG_IDS as readonly string[]).includes(option.id)
}

/** Whether a config option represents fast-mode / speed tier. */
export function isFastModeConfigOption(option: AcpConfigOptionSummary): boolean {
  return (ACP_FAST_MODE_CONFIG_IDS as readonly string[]).includes(option.id)
}

/** Find the model selector option from an ACP `configOptions` snapshot. */
export function findModelConfigOption(
  configOptions: readonly AcpConfigOptionSummary[] | undefined,
): AcpConfigOptionSummary | undefined {
  return configOptions?.find(isModelConfigOption)
}

/** Find the reasoning-effort selector option from an ACP `configOptions` snapshot. */
export function findThoughtLevelConfigOption(
  configOptions: readonly AcpConfigOptionSummary[] | undefined,
): AcpConfigOptionSummary | undefined {
  return configOptions?.find(isThoughtLevelConfigOption)
}

/** Extract the active model id from a `configOptions` snapshot. */
export function getSnapshotModelId(
  configOptions: readonly AcpConfigOptionSummary[] | undefined,
): string | undefined {
  const value = findModelConfigOption(configOptions)?.currentValue
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Parse legacy Codex bracketed model ids such as `gpt-5.4[high]` into
 * `{ modelId, effort }`, or return null when not bracketed.
 * @param rawModelId - Candidate model id.
 * @returns split model id and effort, or null.
 */
export function parseLegacyBracketedModelId(
  rawModelId: string,
): { readonly modelId: string; readonly effort: string } | null {
  const match = /^(?<model>.+?)\[(?<effort>[^[\]]+)\]$/.exec(rawModelId)
  const model = match?.groups?.model
  const effort = match?.groups?.effort
  if (!model || !effort) return null
  return { modelId: model, effort }
}

/** Provenance of resolved per-model config options. */
export type AcpModelConfigOptionsSource = 'snapshot' | 'observed' | 'borrowed'

/** Shape-deduplicated per-model config option store. */
export interface AcpPerModelOptionCache {
  readonly shapes: Record<string, readonly AcpConfigOptionSummary[]>
  readonly modelToShape: Record<string, string>
}

/** Create an empty shape-deduplicated per-model option store. */
export function createPerModelOptionCache(): AcpPerModelOptionCache {
  return { shapes: {}, modelToShape: {} }
}

/**
 * Store one model's observed option list into the deduplicated shape cache,
 * stripping the model selector itself.
 * @param cache - Target per-model cache.
 * @param modelId - Observed model id.
 * @param configOptions - Full option list returned by the ACP agent for this model.
 * @returns the deduplicated shape id.
 */
export function recordObservedModelOptions(
  cache: AcpPerModelOptionCache,
  modelId: string,
  configOptions: readonly AcpConfigOptionSummary[],
): string {
  const perModel = configOptions.filter(opt => !isModelConfigOption(opt))
  const shapeId = getAcpConfigOptionsShapeId(perModel)
  if (!(shapeId in cache.shapes)) {
    cache.shapes[shapeId] = perModel
  }
  cache.modelToShape[modelId] = shapeId
  return shapeId
}

/**
 * Compose the effective `configOptions` for `modelId` by keeping the snapshot's
 * model selector and ordering while replacing per-model options with the target
 * model's observed shape when available.
 * @param snapshot - Base `configOptions` snapshot from `session/new`.
 * @param cache - Deduplicated per-model shape cache.
 * @param modelId - Target model id.
 * @returns composed option list and its provenance.
 */
export function resolveAcpConfigOptionsForModel(
  snapshot: readonly AcpConfigOptionSummary[] | undefined,
  cache: AcpPerModelOptionCache | undefined,
  modelId: string | undefined,
): { readonly configOptions: readonly AcpConfigOptionSummary[] | undefined; readonly source: AcpModelConfigOptionsSource } {
  const snapshotModelId = getSnapshotModelId(snapshot)
  if (!modelId || modelId === snapshotModelId) {
    return { configOptions: snapshot, source: 'snapshot' }
  }
  const shapeId = cache?.modelToShape[modelId]
  const observed = shapeId === undefined ? undefined : cache?.shapes[shapeId]
  if (observed === undefined) {
    return { configOptions: snapshot, source: 'borrowed' }
  }
  const observedById = new Map(observed.map(opt => [opt.id, opt]))
  const composed: AcpConfigOptionSummary[] = []
  const used = new Set<string>()
  for (const option of snapshot ?? []) {
    if (isModelConfigOption(option)) {
      composed.push(option)
      continue
    }
    const replacement = observedById.get(option.id)
    if (replacement !== undefined) {
      composed.push(replacement)
      used.add(option.id)
    }
  }
  for (const option of observed) {
    if (!used.has(option.id) && !isModelConfigOption(option)) {
      composed.push(option)
    }
  }
  return { configOptions: composed, source: 'observed' }
}

/**
 * Convert an ACP thought-level `configOption` into DSH's `LlmModelReasoningInfo`.
 * @param configOptions - Effective option list for the target model.
 * @returns DSH reasoning metadata, or undefined when the model exposes none.
 */
export function toLlmModelReasoningInfo(
  configOptions: readonly AcpConfigOptionSummary[] | undefined,
): LlmModelReasoningInfo | undefined {
  const thought = findThoughtLevelConfigOption(configOptions)
  if (thought === undefined || thought.type !== 'select' || thought.options.length === 0) {
    return undefined
  }
  const efforts = thought.options.map(choice => ({
    id: choice.value as ReasoningEffortId,
    name: choice.name,
    ...choice.description === undefined ? {} : { description: choice.description },
  }))
  const defaultEffort = typeof thought.currentValue === 'string' && efforts.some(e => e.id === thought.currentValue)
    ? thought.currentValue as ReasoningEffortId
    : undefined
  return {
    efforts,
    ...defaultEffort === undefined ? {} : { defaultEffort },
  }
}

/**
 * Normalize raw ACP `SessionConfigOption[]` returned over the wire into
 * strict `AcpConfigOptionSummary[]`.
 * @param raw - Unknown wire payload.
 * @returns normalized option summaries.
 */
export function normalizeRawConfigOptions(raw: unknown): AcpConfigOptionSummary[] {
  if (!Array.isArray(raw)) return []
  const result: AcpConfigOptionSummary[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const rec = entry as Record<string, unknown>
    if (typeof rec.id !== 'string' || typeof rec.name !== 'string') continue
    const type = rec.type === 'boolean' ? 'boolean' : 'select'
    const currentValue = typeof rec.currentValue === 'boolean' || typeof rec.currentValue === 'string'
      ? rec.currentValue
      : (type === 'boolean' ? false : '')
    const choices: AcpConfigOptionChoice[] = []
    if (Array.isArray(rec.options)) {
      for (const item of rec.options) {
        if (typeof item !== 'object' || item === null) continue
        const opt = item as Record<string, unknown>
        if (Array.isArray(opt.options)) {
          const group = typeof opt.name === 'string' ? opt.name : undefined
          for (const nested of opt.options) {
            if (typeof nested !== 'object' || nested === null) continue
            const sub = nested as Record<string, unknown>
            if (typeof sub.value === 'string' && typeof sub.name === 'string') {
              choices.push({
                value: sub.value,
                name: sub.name,
                ...typeof sub.description === 'string' ? { description: sub.description } : {},
                ...group === undefined ? {} : { group },
              })
            }
          }
        } else if (typeof opt.value === 'string' && typeof opt.name === 'string') {
          choices.push({
            value: opt.value,
            name: opt.name,
            ...typeof opt.description === 'string' ? { description: opt.description } : {},
          })
        }
      }
    }
    result.push({
      id: rec.id,
      name: rec.name,
      ...typeof rec.description === 'string' ? { description: rec.description } : {},
      ...typeof rec.category === 'string' ? { category: rec.category } : {},
      type,
      currentValue,
      options: choices,
    })
  }
  return result
}
