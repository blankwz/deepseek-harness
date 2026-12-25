import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { LlmRuntime } from '@deepseek-ai/dsh-llm'
import { authContextFrom, credentialStoreFrom } from '@deepseek-ai/dsh-llm-pi-ai'
import {
  DEFAULT_MAGPIE_BASE_URL,
  fetchMagpieModels,
  MAGPIE_PROVIDER_ID,
  MagpieAdapter,
  parseMagpieModels,
  resolveMagpieOptions,
} from '../src/index.ts'
import * as llmMagpiePlugin from '../src/index.ts'

const SAMPLE_MAGPIE_RESPONSE = {
  data: [
    {
      id: 'auto/glm-5.3',
      display_name: 'GLM-5.3',
      magpie_label: 'GLM-5.3 · routing group',
      owned_by: 'zhipu',
      context_window: 1000000,
      max_output_tokens: 131072,
      modalities: { input: ['text'], output: ['text'] },
      reasoning: true,
      reasoning_levels: ['low', 'high', 'max'],
    },
    {
      id: 'auto/gemini-4-neon',
      display_name: 'Gemini 4 Neon',
      magpie_label: 'Gemini 4 Neon · routing group',
      owned_by: 'vertex-blankwz37',
      context_window: 1048576,
      max_output_tokens: 65536,
      modalities: { input: ['text', 'image', 'audio', 'video', 'pdf'] },
      reasoning: true,
      reasoning_levels: ['low', 'medium', 'high', 'xhigh'],
    },
    {
      id: 'qnaigc/qiniu/conatus-free',
      display_name: 'qiniu/conatus-free',
      owned_by: 'qnaigc',
      context_window: 1000000,
      reasoning: false,
      reasoning_levels: [],
    },
  ],
}

describe('@deepseek-ai/dsh-llm-magpie', () => {
  it('resolves default options targeting local Magpie gateway', () => {
    const resolved = resolveMagpieOptions({})
    expect(resolved.baseURL).toBe(DEFAULT_MAGPIE_BASE_URL)
    expect(resolved.displayName).toBe('Magpie')
    expect(resolved.api).toBe('openai-completions')
    expect(resolved.apiKeyEnv).toBeUndefined()
  })

  it('prefers MAGPIE_BASE_URL env over default when config baseURL is unset', () => {
    const resolved = resolveMagpieOptions({}, 'http://127.0.0.1:4000/v1/')
    expect(resolved.baseURL).toBe('http://127.0.0.1:4000/v1')
  })

  it('parses Magpie /v1/models rich metadata including modalities and reasoning levels', () => {
    const models = parseMagpieModels(SAMPLE_MAGPIE_RESPONSE)
    expect(models).toHaveLength(3)
    expect(models[0]).toMatchObject({
      id: 'auto/glm-5.3',
      name: 'GLM-5.3',
      description: 'GLM-5.3 · routing group',
      contextWindow: 1000000,
      maxTokens: 131072,
      inputModalities: ['text'],
      reasoningEfforts: { low: 'low', high: 'high', max: 'max' },
    })
    expect(models[1]).toMatchObject({
      id: 'auto/gemini-4-neon',
      name: 'Gemini 4 Neon',
      contextWindow: 1048576,
      maxTokens: 65536,
      inputModalities: ['text', 'image'],
      reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' },
    })
    expect(models[2]?.reasoningEfforts).toBeUndefined()
    expect(models[2]?.inputModalities).toEqual(['text'])
  })

  it('fetches models via GET {baseURL}/models with optional bearer token', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(SAMPLE_MAGPIE_RESPONSE), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const models = await fetchMagpieModels({
      baseURL: 'http://127.0.0.1:3425/v1',
      apiKey: 'secret-token',
      fetchImpl: fetchMock,
    })
    expect(models).toHaveLength(3)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('http://127.0.0.1:3425/v1/models')
    expect((init?.headers as Headers).get('authorization')).toBe('Bearer secret-token')
  })

  it('lists and resolves live Magpie models through MagpieAdapter and degrades gracefully when offline', async () => {
    const ctx = new Context()
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(SAMPLE_MAGPIE_RESPONSE), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const adapter = new MagpieAdapter({
      options: () => resolveMagpieOptions({}),
      resolveOptionalApiKey: async () => undefined,
      auth: { credentials: credentialStoreFrom(ctx), authContext: authContextFrom(ctx) },
      fetchImpl: fetchMock,
    })
    const listed = await adapter.listModels(MAGPIE_PROVIDER_ID)
    expect(listed.map(m => m.id)).toEqual([
      'auto/glm-5.3',
      'auto/gemini-4-neon',
      'qnaigc/qiniu/conatus-free',
    ])
    const resolved = await adapter.resolveModel(MAGPIE_PROVIDER_ID, 'auto/gemini-4-neon')
    expect(resolved.context?.contextWindow).toBe(1048576)
    expect(resolved.inputModalities).toEqual(['text', 'image'])
    expect(resolved.reasoning?.efforts.map(e => String(e.id))).toEqual(['low', 'medium', 'high', 'xhigh'])

    // Offline gateway degrades to empty list without throwing.
    const offlineAdapter = new MagpieAdapter({
      options: () => resolveMagpieOptions({ baseURL: 'http://127.0.0.1:1/v1' }),
      resolveOptionalApiKey: async () => undefined,
      auth: { credentials: credentialStoreFrom(ctx), authContext: authContextFrom(ctx) },
      fetchImpl: vi.fn<typeof fetch>().mockRejectedValue(new Error('ECONNREFUSED')),
    })
    await expect(offlineAdapter.listModels(MAGPIE_PROVIDER_ID)).resolves.toEqual([])
  })

  it('registers magpie provider and configurable directory entry when mounted on Cordis', async () => {
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(llmMagpiePlugin, {})
    try {
      expect(ctx.llm.listProviders()).toEqual([{ id: 'magpie', name: 'Magpie' }])
      expect(ctx.llm.listConfigurableProviders()).toMatchObject([
        {
          provider: 'magpie',
          displayName: 'Magpie',
          settingsNs: 'llm-magpie',
          settingsPath: [],
          defaultBaseURL: DEFAULT_MAGPIE_BASE_URL,
        },
      ])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('respects enabled: false and yields cleanly when magpie is already claimed elsewhere', async () => {
    const ctxDisabled = new Context()
    await ctxDisabled.plugin(LlmRuntime)
    await ctxDisabled.plugin(llmMagpiePlugin, { enabled: false })
    try {
      expect(ctxDisabled.llm.listProviders()).toEqual([])
      expect(ctxDisabled.llm.listConfigurableProviders().map(entry => entry.provider)).toEqual(['magpie'])
    } finally {
      await ctxDisabled.fiber.dispose()
    }

    const ctxClaimed = new Context()
    await ctxClaimed.plugin(LlmRuntime)
    const disposeOtherDir = ctxClaimed.llm.registerConfigurableProviders([
      { provider: 'magpie', displayName: 'magpie', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'magpie'] },
    ])
    await ctxClaimed.plugin(llmMagpiePlugin, {})
    try {
      expect(ctxClaimed.llm.listConfigurableProviders().filter(entry => entry.provider === 'magpie')).toHaveLength(1)
      expect(ctxClaimed.llm.listProviders()).toEqual([])
    } finally {
      disposeOtherDir()
      await ctxClaimed.fiber.dispose()
    }
  })
})
