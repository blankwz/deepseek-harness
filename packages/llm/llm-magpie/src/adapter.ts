/**
 * Dynamic LLM adapter for the local Magpie gateway. Fetches live models from
 * Magpie's `/v1/models` endpoint and delegates inference streaming, tool calls,
 * reasoning efforts, image handling, and replay state to `PiAiAdapter`.
 *
 * @module @deepseek-ai/dsh-llm-magpie/adapter
 */
import type { AttachmentStore, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions,
  ImageAttachmentAccess,
  LlmImageRequestPricing,
  LlmModelInfo,
  LlmProviderInfo,
  LlmResolvedModelInfo,
  PreparedAdapterCall,
  ResolvedRetryPolicy,
  StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { PiAiAdapter, resolveProfiles } from '@deepseek-ai/dsh-llm-pi-ai'
import type {
  PiAiAdapterOptions,
  PiAiModelProfile,
  PiAiProviderProfile,
  ResolvedPiAiProviderProfile,
} from '@deepseek-ai/dsh-llm-pi-ai'
import { MAGPIE_LOCAL_PLACEHOLDER_KEY, MAGPIE_PROVIDER_ID } from './config.ts'
import type { ResolvedMagpieOptions } from './config.ts'
import { MagpieCatalogCache, toPiAiModelProfile } from './magpie-catalog.ts'
import type { MagpieCatalogModel } from './magpie-catalog.ts'

/** Constructor dependencies for {@link MagpieAdapter}. */
export interface MagpieAdapterOptions {
  /** Read current resolved Magpie plugin options. */
  readonly options: () => ResolvedMagpieOptions
  /** Resolve optional user-configured API key (returns undefined when keyless). */
  readonly resolveOptionalApiKey: (options: ResolvedMagpieOptions) => Promise<string | undefined>
  /** Shared pi-ai auth injection for the underlying `PiAiAdapter`. */
  readonly auth: PiAiAdapterOptions['auth']
  /** Optional header preparation hook. */
  readonly prepareHeaders?: PiAiAdapterOptions['prepareHeaders']
  /** Resolve optional durable attachment store for image inputs. */
  readonly resolveAttachments?: () => AttachmentStore | undefined
  /** Bridge attachment paths into model execution world. */
  readonly resolveImageAccess?: (attachments: AttachmentStore, ref: ImageAttachmentRef) => ImageAttachmentAccess | undefined
  /** Custom fetch implementation for tests. */
  readonly fetchImpl?: typeof fetch
  /** Diagnostic logger callback for non-fatal discovery failures. */
  readonly onDiscoveryWarning?: (message: string) => void
}

/**
 * Magpie `LlmAdapter` that dynamically refreshes models from Magpie and
 * delegates streaming execution to `PiAiAdapter`.
 */
export class MagpieAdapter extends LlmAdapter {
  private readonly cache = new MagpieCatalogCache()
  private readonly piAi: PiAiAdapter
  private extraModels = new Map<string, PiAiModelProfile>()
  private activeModels: readonly MagpieCatalogModel[] = []
  private profileCacheKey = ''
  private cachedProfiles: ReadonlyMap<string, ResolvedPiAiProviderProfile> = new Map()

  constructor(private readonly deps: MagpieAdapterOptions) {
    super()
    this.piAi = new PiAiAdapter({
      profiles: () => this.currentProfiles(),
      resolveApiKey: async () => {
        const opts = this.deps.options()
        const key = await this.deps.resolveOptionalApiKey(opts)
        return key ?? MAGPIE_LOCAL_PLACEHOLDER_KEY
      },
      auth: this.deps.auth,
      ...this.deps.prepareHeaders === undefined ? {} : { prepareHeaders: this.deps.prepareHeaders },
      ...this.deps.resolveAttachments === undefined ? {} : { resolveAttachments: this.deps.resolveAttachments },
      ...this.deps.resolveImageAccess === undefined ? {} : { resolveImageAccess: this.deps.resolveImageAccess },
    })
  }

  /** Invalidate cached Magpie models so the next query hits the gateway. */
  invalidateCatalog(): void {
    this.cache.invalidate()
  }

  private currentProfiles(): ReadonlyMap<string, ResolvedPiAiProviderProfile> {
    const opts = this.deps.options()
    const merged: PiAiModelProfile[] = this.activeModels.map(toPiAiModelProfile)
    const seen = new Set(merged.map(m => m.id))
    for (const [id, extra] of this.extraModels) {
      if (!seen.has(id)) merged.push(extra)
    }
    // `resolveProfiles` requires at least one model on a hand-declared route.
    if (merged.length === 0) {
      merged.push({ id: 'magpie-placeholder', name: 'Magpie' })
    }
    const key = JSON.stringify({
      baseURL: opts.baseURL,
      displayName: opts.displayName,
      api: opts.api,
      headers: opts.headers,
      models: merged,
    })
    if (key === this.profileCacheKey && this.cachedProfiles.size > 0) {
      return this.cachedProfiles
    }
    const profile: PiAiProviderProfile = {
      displayName: opts.displayName,
      api: opts.api,
      baseURL: opts.baseURL,
      models: merged,
      ...opts.headers === undefined ? {} : { headers: { ...opts.headers } },
    }
    this.cachedProfiles = resolveProfiles({ [MAGPIE_PROVIDER_ID]: profile }, 'deferred')
    this.profileCacheKey = key
    return this.cachedProfiles
  }

  private async refreshCatalog(signal?: AbortSignal, force = false): Promise<readonly MagpieCatalogModel[]> {
    const opts = this.deps.options()
    const apiKey = await this.deps.resolveOptionalApiKey(opts)
    try {
      const models = await this.cache.get({
        baseURL: opts.baseURL,
        ...apiKey === undefined ? {} : { apiKey },
        ...opts.headers === undefined ? {} : { headers: opts.headers },
        timeoutMs: opts.discoveryTimeoutMs,
        cacheTtlMs: opts.cacheTtlMs,
        force,
        ...signal === undefined ? {} : { signal },
        ...this.deps.fetchImpl === undefined ? {} : { fetchImpl: this.deps.fetchImpl },
      })
      this.activeModels = models
      return models
    } catch (error: unknown) {
      if (signal?.aborted) throw error
      const detail = error instanceof Error ? error.message : String(error)
      this.deps.onDiscoveryWarning?.(`llm-magpie: failed to fetch models from ${opts.baseURL}: ${detail}`)
      return this.activeModels
    }
  }

  private async ensureModelAvailable(modelId: string, signal?: AbortSignal): Promise<void> {
    if (this.activeModels.some(m => m.id === modelId)) return
    const refreshed = await this.refreshCatalog(signal)
    if (refreshed.some(m => m.id === modelId)) return
    // Allow direct requests for any Magpie model id even if the gateway is
    // momentarily unreachable or added a dynamic alias not listed in /v1/models.
    if (!this.extraModels.has(modelId)) {
      this.extraModels.set(modelId, { id: modelId, name: modelId, input: ['text', 'image'] })
    }
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: this.deps.options().displayName }
  }

  override providerRetryPolicy(_provider: string): ResolvedRetryPolicy | undefined {
    return this.deps.options().retryPolicy
  }

  override imageRequestPricing(provider: string, model: string): LlmImageRequestPricing | undefined {
    return this.piAi.imageRequestPricing(provider, model)
  }

  override imageRequestTarget(provider: string, model: string, image: ImageAttachmentRef) {
    return this.piAi.imageRequestTarget(provider, model, image)
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const models = await this.refreshCatalog()
    return models.map(model => ({
      provider,
      id: model.id,
      name: model.name,
      ...model.description === undefined ? {} : { description: model.description },
      inputModalities: [...model.inputModalities],
    }))
  }

  override async resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    await this.ensureModelAvailable(model, signal)
    return this.piAi.resolveModel(provider, model, signal)
  }

  override async prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<PreparedAdapterCall> {
    await this.ensureModelAvailable(model, signal)
    return this.piAi.prepareCall(provider, model, signal)
  }

  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    await this.ensureModelAvailable(options.model, options.signal)
    yield* this.piAi.stream(options)
  }
}
