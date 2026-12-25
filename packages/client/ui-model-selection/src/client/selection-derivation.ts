/**
 * Pure model-selection derivation and per-model effort memory, modeled after
 * Lody's stateless composer derivation (`userEdit > runtimeBaseline > default`)
 * and per-model control isolation.
 */
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelProviderGroup } from '@deepseek-ai/dsh-api-settings-controller/types'

const EFFORT_STORAGE_KEY = 'dsh:model-selection:per-model-effort:v1'
const RECENT_STORAGE_KEY = 'dsh:model-selection:recent:v1'
const MAX_RECENT_SELECTIONS = 4

/** One catalog model entry extracted from a provider group. */
export type CatalogModelEntry = ModelProviderGroup['models'][number]

/** Composite key uniquely identifying a `(provider, model)` pair. */
export function modelSelectionKey(provider: string, model: string): string {
  return `${provider}::${model}`
}

/**
 * Derive the effective model selection in strict precedence order:
 * `pendingEdit > serverCurrent > catalogDefault`.
 * @param inputs - Pending user edit, durable server selection, and optional catalog default.
 * @returns the effective selection to display, or null when none exists.
 */
export function deriveEffectiveModelSelection(inputs: {
  readonly pendingEdit: ModelSelection | null
  readonly serverCurrent: ModelSelection | null
  readonly catalogDefault?: ModelSelection | null
}): ModelSelection | null {
  return inputs.pendingEdit ?? inputs.serverCurrent ?? inputs.catalogDefault ?? null
}

/**
 * Look up a model's metadata entry across provider groups.
 * @param groups - Loaded provider groups.
 * @param provider - Target provider id.
 * @param model - Target model id.
 * @returns matching catalog model entry, or undefined if absent.
 */
export function findCatalogModel(
  groups: readonly ModelProviderGroup[],
  provider: string,
  model: string,
): CatalogModelEntry | undefined {
  const group = groups.find(item => item.id === provider)
  return group?.models.find(item => item.id === model)
}

/**
 * Validate whether an effort value is accepted by the target model's advertised
 * reasoning metadata and provider visibility rules.
 * @param model - Target catalog model metadata.
 * @param effort - Candidate reasoning effort id.
 * @param hideOff - Whether `off` is hidden for this provider unless it is the default.
 * @returns true when the effort is valid for the target model.
 */
export function isValidEffortForModel(
  model: CatalogModelEntry | undefined,
  effort: string | undefined,
  hideOff = false,
): boolean {
  if (effort === undefined) return false
  const reasoning = model?.reasoning
  if (reasoning === undefined) return false
  if (hideOff && effort === 'off' && reasoning.defaultEffort !== 'off') return false
  return reasoning.efforts.some(level => level.id === effort)
}

/**
 * Build the complete `ModelSelection` for switching to a target `(provider, model)`
 * while preserving per-model effort isolation:
 * 1. If the caller explicitly provided `reasoningEffort` and it is valid, keep it.
 * 2. Otherwise check per-model remembered effort for the incoming model and use it if valid.
 * 3. Otherwise fall back to the incoming model's `defaultEffort` (if declared).
 * Outgoing model effort never bleeds onto the incoming model.
 * @param target - Desired provider/model (and optional explicit effort).
 * @param groups - Loaded provider groups for capability validation.
 * @param rememberedEfforts - Per-model effort map keyed by `modelSelectionKey`.
 * @param offHiddenProviders - Providers that hide non-default `off`.
 * @returns validated selection ready to submit.
 */
export function resolveModelSwitchSelection(
  target: ModelSelection,
  groups: readonly ModelProviderGroup[],
  rememberedEfforts: Readonly<Record<string, string>>,
  offHiddenProviders?: ReadonlySet<string>,
  includeDefault = false,
): ModelSelection {
  const modelMeta = findCatalogModel(groups, target.provider, target.model)
  const hideOff = offHiddenProviders?.has(target.provider) ?? false
  if (target.reasoningEffort !== undefined && isValidEffortForModel(modelMeta, target.reasoningEffort, hideOff)) {
    return {
      provider: target.provider,
      model: target.model,
      reasoningEffort: target.reasoningEffort,
    }
  }
  const remembered = rememberedEfforts[modelSelectionKey(target.provider, target.model)]
  if (remembered !== undefined && isValidEffortForModel(modelMeta, remembered, hideOff)) {
    return {
      provider: target.provider,
      model: target.model,
      reasoningEffort: remembered,
    }
  }
  const defaultEffort = includeDefault ? modelMeta?.reasoning?.defaultEffort : undefined
  if (defaultEffort !== undefined) {
    return {
      provider: target.provider,
      model: target.model,
      reasoningEffort: defaultEffort,
    }
  }
  return {
    provider: target.provider,
    model: target.model,
  }
}

/** Safe storage reader that never throws in headless or restricted environments. */
function readStorageJson<T>(key: string): T | undefined {
  try {
    if (typeof globalThis.localStorage === 'undefined') return undefined
    const raw = globalThis.localStorage.getItem(key)
    if (raw === null || raw.length === 0) return undefined
    return JSON.parse(raw) as T
  } catch {
    return undefined
  }
}

/** Safe storage writer that ignores quota or unavailable-storage errors. */
function writeStorageJson(key: string, value: unknown): void {
  try {
    if (typeof globalThis.localStorage === 'undefined') return
    globalThis.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Persistence is best-effort; in-memory state still works when storage is unavailable.
  }
}

/** Per-model reasoning effort memory store. */
export interface PerModelEffortMemory {
  /** Read all remembered per-model efforts keyed by `modelSelectionKey`. */
  snapshot(): Readonly<Record<string, string>>
  /** Save or clear the remembered effort for one `(provider, model)` pair. */
  remember(provider: string, model: string, effort: string | undefined): void
  /** Clear all remembered entries (primarily for tests). */
  clear(): void
}

/**
 * Create a per-model effort memory backed by in-memory state and optional `localStorage`.
 * @param persist - Whether to mirror changes to `localStorage` (default true).
 * @returns memory instance.
 */
export function createPerModelEffortMemory(persist = true): PerModelEffortMemory {
  const map: Record<string, string> = {}
  if (persist) {
    const stored = readStorageJson<Record<string, unknown>>(EFFORT_STORAGE_KEY)
    if (stored !== undefined && typeof stored === 'object' && stored !== null && !Array.isArray(stored)) {
      for (const [key, value] of Object.entries(stored)) {
        if (typeof value === 'string' && value.length > 0) map[key] = value
      }
    }
  }
  return {
    snapshot: () => ({ ...map }),
    remember: (provider, model, effort) => {
      const key = modelSelectionKey(provider, model)
      if (effort === undefined || effort.length === 0) {
        delete map[key]
      } else {
        map[key] = effort
      }
      if (persist) writeStorageJson(EFFORT_STORAGE_KEY, map)
    },
    clear: () => {
      for (const key of Object.keys(map)) delete map[key]
      if (persist) writeStorageJson(EFFORT_STORAGE_KEY, map)
    },
  }
}

/** One recently used model + effort entry. */
export interface RecentModelEntry {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

/** MRU recent-selections store capped at `MAX_RECENT_SELECTIONS`. */
export interface RecentModelMemory {
  /** Return recent entries ordered most-recent first. */
  list(): readonly RecentModelEntry[]
  /** Record a selection at the head of the MRU list, deduplicating by `(provider, model)`. */
  record(selection: ModelSelection): void
  /** Clear all recent entries. */
  clear(): void
}

/**
 * Create an MRU store for recently used model selections.
 * @param persist - Whether to mirror changes to `localStorage` (default true).
 * @returns recent-selection memory instance.
 */
export function createRecentModelMemory(persist = true): RecentModelMemory {
  let entries: RecentModelEntry[] = []
  if (persist) {
    const stored = readStorageJson<unknown>(RECENT_STORAGE_KEY)
    if (Array.isArray(stored)) {
      entries = stored
        .filter((item): item is RecentModelEntry =>
          typeof item === 'object' && item !== null
          && typeof (item as Record<string, unknown>).provider === 'string'
          && typeof (item as Record<string, unknown>).model === 'string')
        .slice(0, MAX_RECENT_SELECTIONS)
    }
  }
  return {
    list: () => entries,
    record: (selection) => {
      const next: RecentModelEntry = {
        provider: selection.provider,
        model: selection.model,
        ...selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort },
      }
      entries = [
        next,
        ...entries.filter(item => !(item.provider === next.provider && item.model === next.model)),
      ].slice(0, MAX_RECENT_SELECTIONS)
      if (persist) writeStorageJson(RECENT_STORAGE_KEY, entries)
    },
    clear: () => {
      entries = []
      if (persist) writeStorageJson(RECENT_STORAGE_KEY, entries)
    },
  }
}

/** Shared browser-session per-model effort memory used by composer and `/model`. */
export const sharedPerModelEffortMemory: PerModelEffortMemory = createPerModelEffortMemory(true)

/** Shared browser-session recent-model memory used by composer and `/model`. */
export const sharedRecentModelMemory: RecentModelMemory = createRecentModelMemory(true)
