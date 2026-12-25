/**
 * Configuration schema and normalization for the Magpie local gateway adapter.
 * Defaults target the local Magpie daemon at http://127.0.0.1:3425/v1 so models
 * can be fetched directly without manual route setup.
 *
 * @module @deepseek-ai/dsh-llm-magpie/config
 */
import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { RetryPolicySchema, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { ResolvedRetryPolicy, RetryPolicyConfig } from '@deepseek-ai/dsh-llm'

/** Default local Magpie OpenAI-compatible base URL. */
export const DEFAULT_MAGPIE_BASE_URL = 'http://127.0.0.1:3425/v1'

/** Default display name shown in model pickers and settings surfaces. */
export const DEFAULT_MAGPIE_DISPLAY_NAME = 'Magpie'

/** Default route identifier registered on `ctx.llm`. */
export const MAGPIE_PROVIDER_ID = 'magpie'

/** Default wire protocol used to talk to Magpie. */
export const DEFAULT_MAGPIE_API = 'openai-completions'

/** Placeholder API key sent to local keyless Magpie instances because pi-ai requires a non-empty key for OpenAI-compatible routes. */
export const MAGPIE_LOCAL_PLACEHOLDER_KEY = 'magpie'

/** Default cache TTL in milliseconds for Magpie `/v1/models` responses. */
export const DEFAULT_MAGPIE_CACHE_TTL_MS = 5_000

/** Default timeout in milliseconds for Magpie `/v1/models` discovery requests. */
export const DEFAULT_MAGPIE_DISCOVERY_TIMEOUT_MS = 5_000

/** Supported wire protocols offered by Magpie's local gateway. */
export type MagpieApiProtocol = 'openai-completions' | 'openai-responses' | 'anthropic-messages'

/** Static configuration accepted by `@deepseek-ai/dsh-llm-magpie`. */
export interface Options {
  /** Whether the built-in Magpie route is active in `ctx.llm` (default `true`). */
  enabled?: boolean
  /** Base URL of the Magpie gateway (default `http://127.0.0.1:3425/v1`, or `MAGPIE_BASE_URL` env). */
  baseURL?: string
  /** Display name shown by model pickers and settings surfaces (default `Magpie`). */
  displayName?: string
  /** Wire protocol used for inference requests (default `openai-completions`). */
  api?: MagpieApiProtocol
  /** Optional credential reference (environment-variable name, e.g. `MAGPIE_API_KEY`) when Magpie client-key auth is enabled. */
  apiKeyEnv?: string
  /** Cache TTL in milliseconds for live `/v1/models` lookups (default `5000`). */
  cacheTtlMs?: number
  /** Timeout in milliseconds for `/v1/models` lookups (default `5000`). */
  discoveryTimeoutMs?: number
  /** Provider-owned retry policy executed by `dsh-llm-retry`. */
  retryPolicy?: RetryPolicyConfig
  /** Optional static HTTP headers forwarded on inference and model-listing requests. */
  headers?: Record<string, string>
}

/** Reactive configuration handle supplied by Cordis. */
export interface Config {
  enabled: Volatile<boolean>
  baseURL: Volatile<string | undefined>
  displayName: Volatile<string | undefined>
  api: Volatile<MagpieApiProtocol | undefined>
  apiKeyEnv: Volatile<string | undefined>
  cacheTtlMs: Volatile<number | undefined>
  discoveryTimeoutMs: Volatile<number | undefined>
  retryPolicy: Volatile<RetryPolicyConfig | undefined>
  headers: Volatile<Record<string, string> | undefined>
}

/** Validated Schemastery schema for `@deepseek-ai/dsh-llm-magpie`. */
export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  baseURL: z.string().description('Magpie gateway base URL (defaults to http://127.0.0.1:3425/v1 or MAGPIE_BASE_URL).').volatile(),
  displayName: z.string().description('Human-readable provider name shown in pickers and settings.').volatile(),
  api: z.union([
    z.const('openai-completions'),
    z.const('openai-responses'),
    z.const('anthropic-messages'),
  ]).description('Wire protocol used to call Magpie.').volatile(),
  apiKeyEnv: z.string().role('credential-ref').description('Optional credential reference name (for example MAGPIE_API_KEY) when client-key auth is enabled.').volatile(),
  cacheTtlMs: z.number().min(0).description('Model-catalog cache TTL in milliseconds.').volatile(),
  discoveryTimeoutMs: z.number().min(500).max(60_000).description('Timeout in milliseconds when fetching models from Magpie.').volatile(),
  retryPolicy: RetryPolicySchema.description('Retry policy applied to failed Magpie requests.').volatile(),
  headers: z.dict(z.string()).description('Additional HTTP headers sent to Magpie.').volatile(),
})

/** Fully defaulted runtime options resolved for one operation. */
export interface ResolvedMagpieOptions {
  readonly enabled: boolean
  readonly baseURL: string
  readonly displayName: string
  readonly api: MagpieApiProtocol
  readonly apiKeyEnv: string | undefined
  readonly cacheTtlMs: number
  readonly discoveryTimeoutMs: number
  readonly retryPolicy: ResolvedRetryPolicy
  readonly headers: Readonly<Record<string, string>> | undefined
}

/**
 * Resolve Magpie configuration with explicit environment and default fallbacks.
 * @param raw - raw options snapshot from Cordis config.
 * @param envBaseURL - optional `MAGPIE_BASE_URL` value from the launch environment.
 * @returns validated and defaulted Magpie options.
 */
export function resolveMagpieOptions(raw: Options, envBaseURL?: string): ResolvedMagpieOptions {
  const enabled = raw.enabled ?? true
  const configuredUrl = raw.baseURL?.trim()
  const fallbackUrl = envBaseURL?.trim()
  const selectedUrl = configuredUrl && configuredUrl.length > 0 ? configuredUrl : fallbackUrl
  const baseURL = selectedUrl && selectedUrl.length > 0 ? selectedUrl.replace(/\/+$/, '') : DEFAULT_MAGPIE_BASE_URL
  const displayName = raw.displayName?.trim() || DEFAULT_MAGPIE_DISPLAY_NAME
  const api: MagpieApiProtocol = raw.api ?? DEFAULT_MAGPIE_API
  const apiKeyEnv = raw.apiKeyEnv?.trim() || undefined
  const cacheTtlMs = raw.cacheTtlMs ?? DEFAULT_MAGPIE_CACHE_TTL_MS
  const discoveryTimeoutMs = raw.discoveryTimeoutMs ?? DEFAULT_MAGPIE_DISCOVERY_TIMEOUT_MS
  const retryPolicy = resolveRetryPolicy(raw.retryPolicy, `llm-magpie: provider "${MAGPIE_PROVIDER_ID}" retryPolicy`)
  const headers = raw.headers !== undefined && Object.keys(raw.headers).length > 0
    ? { ...raw.headers }
    : undefined
  return {
    enabled,
    baseURL,
    displayName,
    api,
    apiKeyEnv,
    cacheTtlMs,
    discoveryTimeoutMs,
    retryPolicy,
    headers,
  }
}
