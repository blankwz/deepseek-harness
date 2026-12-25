/**
 * Cordis plugin registering the local Magpie AI gateway as a first-class LLM
 * provider (`magpie`) with live `/v1/models` discovery and zero-config local
 * defaults (`http://127.0.0.1:3425/v1`).
 *
 * @module @deepseek-ai/dsh-llm-magpie
 */
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-settings'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, normalizeApiKey } from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import type {
  AdapterRegistrationHandle,
  DirectoryRegistrationHandle,
} from '@deepseek-ai/dsh-llm'
import { INVALID_CREDENTIAL_CODE, LlmError, resolveImageAttachmentAccess } from '@deepseek-ai/dsh-llm'
import { authContextFrom, credentialStoreFrom } from '@deepseek-ai/dsh-llm-pi-ai'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { MagpieAdapter } from './adapter.ts'
import {
  Config,
  DEFAULT_MAGPIE_BASE_URL,
  MAGPIE_PROVIDER_ID,
  resolveMagpieOptions,
} from './config.ts'
import type { Options, ResolvedMagpieOptions } from './config.ts'
import { fetchMagpieModels, toDiscoveredModel } from './magpie-catalog.ts'

export { MagpieAdapter } from './adapter.ts'
export type { MagpieAdapterOptions } from './adapter.ts'
export {
  Config,
  DEFAULT_MAGPIE_API,
  DEFAULT_MAGPIE_BASE_URL,
  DEFAULT_MAGPIE_CACHE_TTL_MS,
  DEFAULT_MAGPIE_DISCOVERY_TIMEOUT_MS,
  DEFAULT_MAGPIE_DISPLAY_NAME,
  MAGPIE_LOCAL_PLACEHOLDER_KEY,
  MAGPIE_PROVIDER_ID,
  resolveMagpieOptions,
} from './config.ts'
export type { MagpieApiProtocol, Options, ResolvedMagpieOptions } from './config.ts'
export {
  fetchMagpieModels,
  MagpieCatalogCache,
  parseMagpieModels,
  toDiscoveredModel,
  toPiAiModelProfile,
} from './magpie-catalog.ts'
export type { FetchMagpieModelsOptions, MagpieCatalogModel } from './magpie-catalog.ts'

export const name = 'llm-magpie'
export const inject = ['llm']

function readPlainOptions(config: Config): Options {
  const enabled = config.enabled.get()
  const baseURL = config.baseURL.get()
  const displayName = config.displayName.get()
  const api = config.api.get()
  const apiKeyEnv = config.apiKeyEnv.get()
  const cacheTtlMs = config.cacheTtlMs.get()
  const discoveryTimeoutMs = config.discoveryTimeoutMs.get()
  const retryPolicy = config.retryPolicy.get()
  const headers = config.headers.get()
  return {
    enabled,
    ...baseURL === undefined ? {} : { baseURL },
    ...displayName === undefined ? {} : { displayName },
    ...api === undefined ? {} : { api },
    ...apiKeyEnv === undefined ? {} : { apiKeyEnv },
    ...cacheTtlMs === undefined ? {} : { cacheTtlMs },
    ...discoveryTimeoutMs === undefined ? {} : { discoveryTimeoutMs },
    ...retryPolicy === undefined ? {} : { retryPolicy: structuredClone(retryPolicy) as NonNullable<Options['retryPolicy']> },
    ...headers === undefined ? {} : { headers: { ...headers } },
  }
}

/**
 * Mount the Magpie LLM provider adapter, configurable-provider directory entry,
 * and live model-discovery handler on `ctx.llm`.
 * @param ctx - Cordis plugin context with `llm` injected.
 * @param config - reactive Magpie configuration handle.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
  const settingsNs = ctx.fiber.entry?.options.id ?? name
  const currentOptions = (): ResolvedMagpieOptions => {
    const envBaseURL = launchEnvironmentOf(ctx).get('MAGPIE_BASE_URL')?.value
    return resolveMagpieOptions(readPlainOptions(config), envBaseURL)
  }
  currentOptions()

  const resolveOptionalApiKey = async (opts: ResolvedMagpieOptions): Promise<string | undefined> => {
    const ref = opts.apiKeyEnv
    if (ref === undefined) return undefined
    const credentials = ctx.get('credentials')
    const hit = credentials !== undefined
      ? (await credentials.resolve(credentialRef(ref)))?.value
      : launchEnvironmentOf(ctx).get(ref)?.value
    if (hit === undefined || hit.length === 0) return undefined
    const checked = normalizeApiKey(hit)
    if (checked.ok) return checked.value
    throw new LlmError(
      `llm-magpie: the API key resolved from ${ref} is invalid; set ${ref} to the raw key or clear it for local keyless access`,
      INVALID_CREDENTIAL_CODE,
    )
  }

  const auth = { credentials: credentialStoreFrom(ctx), authContext: authContextFrom(ctx) }
  const adapter = new MagpieAdapter({
    options: currentOptions,
    resolveOptionalApiKey,
    auth,
    prepareHeaders: (request, headers) => ctx.waterfall('llm-pi-ai/request-headers', request, headers, () => headers),
    resolveAttachments: () => ctx.get('attachments'),
    resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(
      attachments,
      hostPath => ctx.get('fs')?.processPathFromHostPath(hostPath),
      ref,
    ),
    onDiscoveryWarning: (message) => { ctx.logger.debug(message) },
  })

  const buildDirectory = () => {
    const opts = currentOptions()
    return [{
      provider: MAGPIE_PROVIDER_ID,
      displayName: opts.displayName,
      settingsNs,
      settingsPath: [] as string[],
      defaultBaseURL: DEFAULT_MAGPIE_BASE_URL,
    }]
  }

  let directory: DirectoryRegistrationHandle | undefined
  let directoryFacts: unknown
  let registration: AdapterRegistrationHandle | undefined
  let registrationFacts: unknown

  const claimedElsewhere = (): boolean => (
    ctx.llm.listConfigurableProviders().some(entry => entry.provider === MAGPIE_PROVIDER_ID && entry.settingsNs !== settingsNs)
    || (registration === undefined && ctx.llm.listProviders().some(provider => provider.id === MAGPIE_PROVIDER_ID))
  )

  let syncing = false

  const syncRegistrations = (): void => {
    if (syncing) return
    syncing = true
    try {
      const opts = currentOptions()
      if (claimedElsewhere()) {
        // Another adapter (for example a `llm-pi-ai.providers.magpie` record written
        // by the Magpie desktop connector) owns `magpie`; defer cleanly without colliding.
        if (registration !== undefined) {
          registration()
          registration = undefined
          registrationFacts = undefined
        }
        if (directory !== undefined) {
          directory()
          directory = undefined
          directoryFacts = undefined
        }
        return
      }
      const nextDir = buildDirectory()
      if (directory === undefined) {
        directory = ctx.llm.registerConfigurableProviders(nextDir)
        directoryFacts = nextDir
      }
      else if (!deepEqualJson(nextDir, directoryFacts)) {
        directory.replace(nextDir)
        directoryFacts = nextDir
      }

      const activeRoutes = opts.enabled ? [MAGPIE_PROVIDER_ID] : []
      const nextReg = {
        enabled: opts.enabled,
        displayName: opts.displayName,
        retryPolicy: opts.retryPolicy,
      }
      if (registration === undefined) {
        if (activeRoutes.length > 0) {
          registration = ctx.llm.registerAdapter(activeRoutes, adapter)
          registrationFacts = nextReg
        }
      }
      else if (!deepEqualJson(nextReg, registrationFacts)) {
        registration.replace(activeRoutes)
        registrationFacts = nextReg
      }
    }
    finally {
      syncing = false
    }
  }

  syncRegistrations()

  ctx.llm.registerModelDiscovery(settingsNs, async (request, signal) => {
    const opts = currentOptions()
    const baseURL = request.baseURL !== undefined && request.baseURL.trim().length > 0
      ? request.baseURL.trim()
      : opts.baseURL
    const apiKey = request.apiKey !== undefined && request.apiKey.trim().length > 0
      ? request.apiKey.trim()
      : await resolveOptionalApiKey(opts)
    const models = await fetchMagpieModels({
      baseURL,
      ...apiKey === undefined ? {} : { apiKey },
      ...opts.headers === undefined ? {} : { headers: opts.headers },
      timeoutMs: opts.discoveryTimeoutMs,
      ...signal === undefined ? {} : { signal },
    })
    return models.map(toDiscoveredModel)
  })

  ctx.on('llm/adapters-updated', () => {
    syncRegistrations()
  })

  ctx.on('loader/volatile-update', () => {
    adapter.invalidateCatalog()
    syncRegistrations()
  })
}
