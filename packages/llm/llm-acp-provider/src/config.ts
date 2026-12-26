/**
 * Configuration schema and normalization for `@deepseek-ai/dsh-llm-acp-provider`.
 *
 * @module @deepseek-ai/dsh-llm-acp-provider/config
 */
import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { RetryPolicySchema, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { ResolvedRetryPolicy, RetryPolicyConfig } from '@deepseek-ai/dsh-llm'
import { BUILTIN_ACP_PRESETS } from './presets.ts'
import type { BuiltinAcpPresetId } from './presets.ts'

/** Default maximum concurrent ACP subprocess starts (matches Lody start gate). */
export const DEFAULT_MAX_CONCURRENT_STARTS = 2

/** Default capability probe timeout in milliseconds. */
export const DEFAULT_PROBE_TIMEOUT_MS = 15_000

/** Default capability cache TTL in milliseconds. */
export const DEFAULT_CACHE_TTL_MS = 60_000

/** Default per-model switch timeout when scanning per-model options. */
export const DEFAULT_MODEL_SWITCH_TIMEOUT_MS = 60_000

/** Permission response strategy for ACP `session/request_permission`. */
export type AcpPermissionPolicy = 'allow' | 'reject'

/** One configured ACP external provider entry. */
export interface AcpProviderEntryOptions {
  readonly enabled?: boolean
  readonly preset?: BuiltinAcpPresetId
  readonly displayName?: string
  readonly command?: string
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly cwd?: string
  readonly permission?: AcpPermissionPolicy
  readonly fallbackModels?: readonly string[]
  readonly probePerModelOptions?: boolean
  readonly retryPolicy?: RetryPolicyConfig
}

/** Top-level static options accepted by `@deepseek-ai/dsh-llm-acp-provider`. */
export interface Options {
  readonly enabled?: boolean
  readonly maxConcurrentStarts?: number
  readonly probeTimeoutMs?: number
  readonly cacheTtlMs?: number
  readonly providers?: Readonly<Record<string, AcpProviderEntryOptions>>
}

/** Reactive Cordis configuration handle. */
export interface Config {
  enabled: Volatile<boolean>
  maxConcurrentStarts: Volatile<number | undefined>
  probeTimeoutMs: Volatile<number | undefined>
  cacheTtlMs: Volatile<number | undefined>
  providers: Volatile<Record<string, AcpProviderEntryOptions> | undefined>
}

const AcpProviderEntrySchema = z.object({
  enabled: z.boolean().default(true),
  preset: z.union([
    z.const('claude'),
    z.const('codex'),
    z.const('kimi'),
    z.const('minimax-code'),
    z.const('grok'),
    z.const('pi'),
    z.const('devin'),
    z.const('antigravity'),
    z.const('dsh'),
    z.const('custom'),
  ]).default('custom'),
  displayName: z.string(),
  command: z.string(),
  args: z.array(z.string()),
  env: z.dict(z.string()),
  cwd: z.string(),
  permission: z.union([z.const('allow'), z.const('reject')]).default('reject'),
  fallbackModels: z.array(z.string()),
  probePerModelOptions: z.boolean().default(false),
  retryPolicy: RetryPolicySchema,
})

/** Validated Schemastery schema for `@deepseek-ai/dsh-llm-acp-provider`. */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  maxConcurrentStarts: z.number().min(1).max(16).description('Maximum concurrent ACP subprocess starts (default 2).').volatile(),
  probeTimeoutMs: z.number().min(1000).max(120_000).description('Capability probe timeout in milliseconds.').volatile(),
  cacheTtlMs: z.number().min(0).description('Capability cache TTL in milliseconds.').volatile(),
  providers: z.dict(AcpProviderEntrySchema).description('Configured ACP external providers keyed by route id (e.g. acp-codex, acp-claude).').volatile(),
})

/** Resolved launch and policy specification for one ACP provider route. */
export interface ResolvedAcpProviderEntry {
  readonly providerId: string
  readonly enabled: boolean
  readonly preset: BuiltinAcpPresetId
  readonly displayName: string
  readonly command: string
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string>>
  readonly cwd: string | undefined
  readonly permission: AcpPermissionPolicy
  readonly fallbackModels: readonly { readonly id: string; readonly name: string }[]
  readonly probePerModelOptions: boolean
  readonly retryPolicy: ResolvedRetryPolicy
}

/** Fully defaulted runtime options for the ACP provider plugin. */
export interface ResolvedAcpProviderOptions {
  readonly enabled: boolean
  readonly maxConcurrentStarts: number
  readonly probeTimeoutMs: number
  readonly cacheTtlMs: number
  readonly providers: ReadonlyMap<string, ResolvedAcpProviderEntry>
}

/**
 * Resolve raw plugin configuration against built-in ACP launch presets.
 * @param raw - Raw options snapshot from Cordis config.
 * @returns validated and normalized options.
 */
export function resolveAcpProviderOptions(raw: Options): ResolvedAcpProviderOptions {
  const enabled = raw.enabled ?? true
  const maxConcurrentStarts = Math.max(1, Math.min(16, Math.trunc(raw.maxConcurrentStarts ?? DEFAULT_MAX_CONCURRENT_STARTS)))
  const probeTimeoutMs = Math.max(1000, Math.min(120_000, Math.trunc(raw.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS)))
  const cacheTtlMs = Math.max(0, Math.trunc(raw.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS))
  const providers = new Map<string, ResolvedAcpProviderEntry>()

  for (const [providerId, entry] of Object.entries(raw.providers ?? {})) {
    const presetId: BuiltinAcpPresetId = entry.preset ?? 'custom'
    const preset = BUILTIN_ACP_PRESETS[presetId]
    const command = entry.command?.trim() || preset.defaultCommand
    const args = entry.args !== undefined ? [...entry.args] : [...preset.defaultArgs]
    const displayName = entry.displayName?.trim() || preset.displayName
    const env: Record<string, string> = {
      ...preset.staticEnv,
      ...entry.env,
    }
    const fallbackModels = entry.fallbackModels !== undefined && entry.fallbackModels.length > 0
      ? entry.fallbackModels.map(id => ({ id, name: id }))
      : [{ id: preset.fallbackModelId, name: preset.fallbackModelName }]

    providers.set(providerId, {
      providerId,
      enabled: entry.enabled ?? true,
      preset: presetId,
      displayName,
      command,
      args,
      env,
      cwd: entry.cwd?.trim() || undefined,
      permission: entry.permission ?? 'reject',
      fallbackModels,
      probePerModelOptions: entry.probePerModelOptions ?? false,
      retryPolicy: resolveRetryPolicy(entry.retryPolicy, `llm-acp-provider: provider "${providerId}" retryPolicy`),
    })
  }

  return {
    enabled,
    maxConcurrentStarts,
    probeTimeoutMs,
    cacheTtlMs,
    providers,
  }
}
