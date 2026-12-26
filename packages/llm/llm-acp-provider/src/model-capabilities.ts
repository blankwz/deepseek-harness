/**
 * Lody-inspired per-model capability declarations and built-in adapter control bindings.
 *
 * Reads `_meta.lody.modelCapabilities` (v1) or `_meta['ai.lody/model_capabilities']` (v2)
 * from ACP `session/new` responses, ignoring unknown versions or malformed payloads whole
 * so partial reads never falsely report an undeclared model as unsupported.
 *
 * @module @deepseek-ai/dsh-llm-acp-provider/model-capabilities
 */

export interface AcpModelControls {
  /** Reasoning-effort values the model accepts; absent when not declared. */
  readonly effortValues?: readonly string[]
  /** Whether the model supports a Fast mode toggle; absent when not declared. */
  readonly fastMode?: boolean
  /** Additional speed tiers supported by the model (e.g. `['fast', 'ultrafast']`). */
  readonly speedTiers?: readonly string[]
}

export interface AcpModelCapabilitiesDeclaration {
  readonly version: 1
  readonly sourceVersion: string
  readonly models: Readonly<Record<string, AcpModelControls>>
}

export interface BuiltinModelControlBinding {
  readonly effortConfigId: string
  readonly effortLabel: string
  readonly providerDefaultEffort?: string
  readonly omittedEffortMeansUnsupported: boolean
  readonly fastConfigId?: string
}

const BUILTIN_MODEL_CONTROL_BINDINGS: Readonly<Record<string, BuiltinModelControlBinding>> = {
  claude: {
    effortConfigId: 'effort',
    effortLabel: 'Effort',
    providerDefaultEffort: 'default',
    omittedEffortMeansUnsupported: true,
    fastConfigId: 'fast',
  },
  codex: {
    effortConfigId: 'reasoning_effort',
    effortLabel: 'Reasoning effort',
    omittedEffortMeansUnsupported: false,
    fastConfigId: 'fast-mode',
  },
  pi: {
    effortConfigId: 'thinking',
    effortLabel: 'Thinking',
    omittedEffortMeansUnsupported: false,
  },
  kimi: {
    effortConfigId: 'thinking',
    effortLabel: 'Thinking',
    omittedEffortMeansUnsupported: false,
  },
  'minimax-code': {
    effortConfigId: 'reasoning_effort',
    effortLabel: 'Reasoning effort',
    omittedEffortMeansUnsupported: false,
  },
  grok: {
    effortConfigId: 'reasoning_effort',
    effortLabel: 'Reasoning effort',
    omittedEffortMeansUnsupported: false,
  },
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseModelControls(value: unknown): AcpModelControls | undefined {
  if (!isRecord(value)) return undefined
  let effortValues: readonly string[] | undefined
  let fastMode: boolean | undefined
  let speedTiers: readonly string[] | undefined

  if (value.effortValues !== undefined) {
    if (
      !Array.isArray(value.effortValues)
      || !value.effortValues.every(effort => typeof effort === 'string')
    ) {
      return undefined
    }
    effortValues = [...value.effortValues]
  }
  if (value.fastMode !== undefined) {
    if (typeof value.fastMode !== 'boolean') return undefined
    fastMode = value.fastMode
  }
  if (value.speedTiers !== undefined) {
    if (
      !Array.isArray(value.speedTiers)
      || !value.speedTiers.every(tier => typeof tier === 'string' && tier.length > 0)
    ) {
      return undefined
    }
    speedTiers = [...value.speedTiers]
  }
  return {
    ...(effortValues === undefined ? {} : { effortValues }),
    ...(fastMode === undefined ? {} : { fastMode }),
    ...(speedTiers === undefined ? {} : { speedTiers }),
  }
}

function parseModels(value: unknown): Readonly<Record<string, AcpModelControls>> | undefined {
  if (!isRecord(value)) return undefined
  const models: Record<string, AcpModelControls> = {}
  for (const [modelId, rawControls] of Object.entries(value)) {
    const parsed = parseModelControls(rawControls)
    if (parsed === undefined) return undefined
    models[modelId] = parsed
  }
  return Object.keys(models).length > 0 ? models : undefined
}

/**
 * Parse `_meta.lody.modelCapabilities` or `_meta['ai.lody/model_capabilities']`
 * from an ACP session response.
 */
export function readAcpModelCapabilitiesMeta(
  sessionResponse: unknown,
): Readonly<Record<string, AcpModelControls>> | undefined {
  if (!isRecord(sessionResponse) || !isRecord(sessionResponse._meta)) return undefined
  const v2 = sessionResponse._meta['ai.lody/model_capabilities']
  const lody = sessionResponse._meta.lody
  const declaration = v2 !== undefined ? v2 : isRecord(lody) ? lody.modelCapabilities : undefined
  if (!isRecord(declaration)) return undefined
  return declaration.version === 1 ? parseModels(declaration.models) : undefined
}

/** Validate a persisted `AcpModelCapabilitiesDeclaration` snapshot. */
export function isAcpModelCapabilitiesDeclaration(
  value: unknown,
): value is AcpModelCapabilitiesDeclaration {
  return (
    isRecord(value)
    && value.version === 1
    && typeof value.sourceVersion === 'string'
    && parseModels(value.models) !== undefined
  )
}

/** Return declared per-model controls, or undefined if undeclared. */
export function getDeclaredModelControls(
  declaredMap: Readonly<Record<string, AcpModelControls>> | undefined,
  modelId: string | null | undefined,
): AcpModelControls | undefined {
  return modelId ? declaredMap?.[modelId] : undefined
}

/** Look up the built-in effort/fast-mode control binding for a preset. */
export function getBuiltinModelControlBinding(
  presetId: string | null | undefined,
): BuiltinModelControlBinding | undefined {
  if (!presetId) return undefined
  return BUILTIN_MODEL_CONTROL_BINDINGS[presetId.toLowerCase()]
}

/** Return true if a config option id matches any built-in effort control id. */
export function isBuiltinEffortConfigId(configId: string): boolean {
  const normalized = configId.trim().toLowerCase()
  return Object.values(BUILTIN_MODEL_CONTROL_BINDINGS).some(
    binding => binding.effortConfigId === normalized,
  )
}
