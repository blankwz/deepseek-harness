/**
 * Multi-provider ACP `LlmAdapter` for DeepSeek Harness.
 * Exposes each configured external ACP CLI (Claude Code, Codex, Kimi,
 * Antigravity, DSH, or custom ACP commands) as a native `ctx.llm` provider
 * with live capability probing, per-model reasoning efforts, and streaming.
 *
 * @module @deepseek-ai/dsh-llm-acp-provider/adapter
 */
import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions,
  LlmModelInfo,
  LlmProviderInfo,
  LlmResolvedModelInfo,
  PreparedAdapterCall,
  ResolvedRetryPolicy,
  StreamChunk,
} from '@deepseek-ai/dsh-llm'
import type { ResolvedAcpProviderEntry, ResolvedAcpProviderOptions } from './config.ts'
import {
  findModelConfigOption,
  resolveAcpConfigOptionsForModel,
  toLlmModelReasoningInfo,
} from './semantic-config.ts'
import {
  AcpStartGate,
  probeAcpCapabilities,
  streamAcpPrompt,
} from './session-controller.ts'
import type { ProbedAcpCapabilities } from './session-controller.ts'

/** Dependencies injected into {@link AcpProviderAdapter}. */
export interface AcpProviderAdapterDeps {
  readonly options: () => ResolvedAcpProviderOptions
  readonly probeFn?: typeof probeAcpCapabilities
  readonly streamFn?: typeof streamAcpPrompt
  readonly onWarning?: (message: string) => void
}

/**
 * `LlmAdapter` controlling external ACP-compatible coding-agent providers.
 */
export class AcpProviderAdapter extends LlmAdapter {
  private readonly capabilitiesCache = new Map<string, ProbedAcpCapabilities>()
  private gate: AcpStartGate
  private gateLimit: number

  constructor(private readonly deps: AcpProviderAdapterDeps) {
    super()
    this.gateLimit = deps.options().maxConcurrentStarts
    this.gate = new AcpStartGate(this.gateLimit)
  }

  /** Clear cached capability snapshots (for one provider or all providers). */
  invalidateCapabilities(providerId?: string): void {
    if (providerId === undefined) this.capabilitiesCache.clear()
    else this.capabilitiesCache.delete(providerId)
  }

  private getGate(): AcpStartGate {
    const limit = this.deps.options().maxConcurrentStarts
    if (limit !== this.gateLimit) {
      this.gateLimit = limit
      this.gate = new AcpStartGate(limit)
    }
    return this.gate
  }

  private requireEntry(providerId: string): ResolvedAcpProviderEntry {
    const entry = this.deps.options().providers.get(providerId)
    if (entry === undefined) {
      throw new Error(`llm-acp-provider: unknown ACP provider "${providerId}"`)
    }
    return entry
  }

  private async getCapabilities(
    entry: ResolvedAcpProviderEntry,
    signal?: AbortSignal,
  ): Promise<ProbedAcpCapabilities | undefined> {
    const opts = this.deps.options()
    const cached = this.capabilitiesCache.get(entry.providerId)
    if (cached !== undefined && opts.cacheTtlMs > 0 && Date.now() - cached.fetchedAt < opts.cacheTtlMs) {
      return cached
    }
    if (entry.command.length === 0) return cached
    const probe = this.deps.probeFn ?? probeAcpCapabilities
    try {
      const fresh = await probe({
        entry,
        gate: this.getGate(),
        timeoutMs: opts.probeTimeoutMs,
        ...signal === undefined ? {} : { signal },
      })
      this.capabilitiesCache.set(entry.providerId, fresh)
      return fresh
    } catch (error: unknown) {
      if (signal?.aborted) throw error
      const detail = error instanceof Error ? error.message : String(error)
      this.deps.onWarning?.(`llm-acp-provider: capability probe failed for "${entry.providerId}": ${detail}`)
      return cached
    }
  }

  override providerInfo(provider: string): LlmProviderInfo {
    const entry = this.deps.options().providers.get(provider)
    return {
      id: provider,
      name: entry?.displayName ?? provider,
    }
  }

  override providerRetryPolicy(provider: string): ResolvedRetryPolicy | undefined {
    return this.deps.options().providers.get(provider)?.retryPolicy
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const entry = this.requireEntry(provider)
    const caps = await this.getCapabilities(entry)
    const modelOption = findModelConfigOption(caps?.configOptions)
    if (modelOption !== undefined && modelOption.options.length > 0) {
      return modelOption.options.map(choice => ({
        provider,
        id: choice.value,
        name: choice.name,
        ...choice.description === undefined ? {} : { description: choice.description },
        inputModalities: ['text'],
      }))
    }
    return entry.fallbackModels.map(model => ({
      provider,
      id: model.id,
      name: model.name,
      inputModalities: ['text'],
    }))
  }

  override async resolveModel(
    provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    const entry = this.requireEntry(provider)
    const caps = await this.getCapabilities(entry, signal)
    const modelOption = findModelConfigOption(caps?.configOptions)
    const matched = modelOption?.options.find(choice => choice.value === model)
    const fallback = entry.fallbackModels.find(item => item.id === model)
    const resolvedOptions = resolveAcpConfigOptionsForModel(
      caps?.configOptions,
      caps?.perModelCache,
      model,
    )
    const reasoning = toLlmModelReasoningInfo(resolvedOptions.configOptions)
    return {
      provider,
      id: model,
      name: matched?.name ?? fallback?.name ?? model,
      ...matched?.description === undefined ? {} : { description: matched.description },
      inputModalities: ['text'],
      ...reasoning === undefined ? {} : { reasoning },
    }
  }

  override async prepareCall(
    provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<PreparedAdapterCall> {
    const resolved = await this.resolveModel(provider, model, signal)
    return {
      model: resolved,
      stream: options => this.stream(options),
    }
  }

  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const entry = this.requireEntry(options.provider)
    const runner = this.deps.streamFn ?? streamAcpPrompt
    yield* runner({
      entry,
      options,
      gate: this.getGate(),
      timeoutMs: this.deps.options().probeTimeoutMs,
    })
  }
}
