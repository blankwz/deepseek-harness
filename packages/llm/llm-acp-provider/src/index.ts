/**
 * Cordis plugin exposing external ACP-compatible coding agents (Claude Code,
 * Codex, Kimi, Antigravity, DSH, or custom ACP commands) as first-class
 * `ctx.llm` providers with capability probing and per-model config switching.
 *
 * @module @deepseek-ai/dsh-llm-acp-provider
 */
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-settings'
import type { Context } from '@deepseek-ai/cordis'
import type { AdapterRegistrationHandle, DirectoryRegistrationHandle } from '@deepseek-ai/dsh-llm'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { AcpProviderAdapter } from './adapter.ts'
import type { AcpProviderAdapterDeps } from './adapter.ts'
import {
  Config,
  DEFAULT_CACHE_TTL_MS,
  DEFAULT_MAX_CONCURRENT_STARTS,
  DEFAULT_MODEL_SWITCH_TIMEOUT_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  resolveAcpProviderOptions,
} from './config.ts'
import type {
  AcpPermissionPolicy,
  AcpProviderEntryOptions,
  Options,
  ResolvedAcpProviderEntry,
  ResolvedAcpProviderOptions,
} from './config.ts'
import { BUILTIN_ACP_PRESETS } from './presets.ts'
import type { AcpLaunchKind, BuiltinAcpPreset, BuiltinAcpPresetId } from './presets.ts'
import {
  ACP_EFFORT_CONFIG_IDS,
  ACP_FAST_MODE_CONFIG_IDS,
  ACP_THOUGHT_LEVEL_CATEGORY,
  createPerModelOptionCache,
  findModelConfigOption,
  findThoughtLevelConfigOption,
  getAcpConfigOptionsShapeId,
  getSnapshotModelId,
  isFastModeConfigOption,
  isModelConfigOption,
  isThoughtLevelConfigOption,
  normalizeRawConfigOptions,
  parseLegacyBracketedModelId,
  recordObservedModelOptions,
  resolveAcpConfigOptionsForModel,
  toLlmModelReasoningInfo,
} from './semantic-config.ts'
import type {
  AcpConfigOptionChoice,
  AcpConfigOptionSummary,
  AcpConfigOptionValue,
  AcpModelConfigOptionsSource,
  AcpPerModelOptionCache,
} from './semantic-config.ts'
import {
  AcpConfigWatermark,
  AcpStartGate,
  applyModelAndEffort,
  formatGenerateOptionsPrompt,
  probeAcpCapabilities,
  streamAcpPrompt,
} from './session-controller.ts'
import type { AcpConfigSwitchTransport, ProbedAcpCapabilities } from './session-controller.ts'

export { AcpProviderAdapter }
export type { AcpProviderAdapterDeps }
export {
  Config,
  DEFAULT_CACHE_TTL_MS,
  DEFAULT_MAX_CONCURRENT_STARTS,
  DEFAULT_MODEL_SWITCH_TIMEOUT_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  resolveAcpProviderOptions,
}
export type {
  AcpPermissionPolicy,
  AcpProviderEntryOptions,
  Options,
  ResolvedAcpProviderEntry,
  ResolvedAcpProviderOptions,
}
export { BUILTIN_ACP_PRESETS }
export type { AcpLaunchKind, BuiltinAcpPreset, BuiltinAcpPresetId }
export {
  ACP_EFFORT_CONFIG_IDS,
  ACP_FAST_MODE_CONFIG_IDS,
  ACP_THOUGHT_LEVEL_CATEGORY,
  createPerModelOptionCache,
  findModelConfigOption,
  findThoughtLevelConfigOption,
  getAcpConfigOptionsShapeId,
  getSnapshotModelId,
  isFastModeConfigOption,
  isModelConfigOption,
  isThoughtLevelConfigOption,
  normalizeRawConfigOptions,
  parseLegacyBracketedModelId,
  recordObservedModelOptions,
  resolveAcpConfigOptionsForModel,
  toLlmModelReasoningInfo,
}
export type {
  AcpConfigOptionChoice,
  AcpConfigOptionSummary,
  AcpConfigOptionValue,
  AcpModelConfigOptionsSource,
  AcpPerModelOptionCache,
}
export {
  AcpConfigWatermark,
  AcpStartGate,
  applyModelAndEffort,
  formatGenerateOptionsPrompt,
  probeAcpCapabilities,
  streamAcpPrompt,
}
export type { AcpConfigSwitchTransport, ProbedAcpCapabilities }
export {
  AcpProcessSupervisor,
  computeRetryDelayMs,
  DEFAULT_MAX_RESTARTS_IN_WINDOW,
  DEFAULT_RESTART_WINDOW_MS,
  DEFAULT_RETRY_BASE_MS,
  DEFAULT_RETRY_JITTER_RATIO,
  DEFAULT_RETRY_MAX_MS,
  DEFAULT_STOP_GRACE_MS,
} from './supervisor.ts'
export type {
  ProcessResourceSnapshot,
  RetryPolicyOptions,
  SupervisedProcessSnapshot,
  SupervisedProcessSpec,
  SupervisedProcessState,
  SupervisorOptions,
} from './supervisor.ts'
export {
  getBuiltinModelControlBinding,
  getDeclaredModelControls,
  isAcpModelCapabilitiesDeclaration,
  isBuiltinEffortConfigId,
  readAcpModelCapabilitiesMeta,
} from './model-capabilities.ts'
export type {
  AcpModelCapabilitiesDeclaration,
  AcpModelControls,
  BuiltinModelControlBinding,
} from './model-capabilities.ts'

export const name = 'llm-acp-provider'
export const inject = ['llm']

function readPlainOptions(config: Config): Options {
  const enabled = config.enabled.get()
  const maxConcurrentStarts = config.maxConcurrentStarts.get()
  const probeTimeoutMs = config.probeTimeoutMs.get()
  const cacheTtlMs = config.cacheTtlMs.get()
  const providers = config.providers.get()
  return {
    enabled,
    ...maxConcurrentStarts === undefined ? {} : { maxConcurrentStarts },
    ...probeTimeoutMs === undefined ? {} : { probeTimeoutMs },
    ...cacheTtlMs === undefined ? {} : { cacheTtlMs },
    ...providers === undefined ? {} : { providers: structuredClone(providers) as NonNullable<Options['providers']> },
  }
}

/**
 * Mount the ACP external provider controller on `ctx.llm`.
 * @param ctx - Cordis plugin context with `llm` injected.
 * @param config - Reactive ACP provider configuration handle.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
  const settingsNs = ctx.fiber.entry?.options.id ?? name
  const currentOptions = (): ResolvedAcpProviderOptions => resolveAcpProviderOptions(readPlainOptions(config))

  const adapter = new AcpProviderAdapter({
    options: currentOptions,
    onWarning: (message) => { ctx.logger.debug(message) },
  })

  let directory: DirectoryRegistrationHandle | undefined
  let directoryFacts: unknown
  let registration: AdapterRegistrationHandle | undefined
  let registrationFacts: unknown

  const syncRegistrations = (): void => {
    const opts = currentOptions()
    const configuredEntries = Array.from(opts.providers.values())
    const nextDir = configuredEntries.map(entry => ({
      provider: entry.providerId,
      displayName: entry.displayName,
      settingsNs,
      settingsPath: ['providers', entry.providerId],
    }))

    if (directory === undefined) {
      if (nextDir.length > 0) {
        directory = ctx.llm.registerConfigurableProviders(nextDir)
        directoryFacts = nextDir
      }
    } else if (!deepEqualJson(nextDir, directoryFacts)) {
      directory.replace(nextDir)
      directoryFacts = nextDir
    }

    const activeRoutes = opts.enabled
      ? configuredEntries.filter(entry => entry.enabled && entry.command.length > 0).map(entry => entry.providerId)
      : []

    if (registration === undefined) {
      if (activeRoutes.length > 0) {
        registration = ctx.llm.registerAdapter(activeRoutes, adapter)
        registrationFacts = activeRoutes
      }
    } else if (!deepEqualJson(activeRoutes, registrationFacts)) {
      registration.replace(activeRoutes)
      registrationFacts = activeRoutes
    }
  }

  syncRegistrations()

  ctx.on('loader/volatile-update', () => {
    adapter.invalidateCapabilities()
    syncRegistrations()
  })
}
