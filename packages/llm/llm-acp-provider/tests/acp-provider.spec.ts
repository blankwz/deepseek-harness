import { describe, expect, it, vi } from 'vitest'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import {
  AcpConfigWatermark,
  AcpProviderAdapter,
  AcpStartGate,
  BUILTIN_ACP_PRESETS,
  applyModelAndEffort,
  createPerModelOptionCache,
  getAcpConfigOptionsShapeId,
  parseLegacyBracketedModelId,
  recordObservedModelOptions,
  resolveAcpConfigOptionsForModel,
  resolveAcpProviderOptions,
  toLlmModelReasoningInfo,
} from '../src/index.ts'
import type { AcpConfigOptionSummary, AcpConfigSwitchTransport, ProbedAcpCapabilities } from '../src/index.ts'

const BASE_MODEL_OPT: AcpConfigOptionSummary = {
  id: 'model',
  name: 'Model',
  category: 'model',
  type: 'select',
  currentValue: 'sonnet',
  options: [
    { value: 'sonnet', name: 'Claude Sonnet' },
    { value: 'opus', name: 'Claude Opus' },
    { value: 'haiku', name: 'Claude Haiku' },
  ],
}

const SONNET_EFFORT_OPT: AcpConfigOptionSummary = {
  id: 'reasoning_effort',
  name: 'Reasoning Effort',
  category: 'thought_level',
  type: 'select',
  currentValue: 'medium',
  options: [
    { value: 'low', name: 'Low' },
    { value: 'medium', name: 'Medium' },
    { value: 'high', name: 'High' },
  ],
}

const OPUS_EFFORT_OPT: AcpConfigOptionSummary = {
  id: 'reasoning_effort',
  name: 'Reasoning Effort',
  category: 'thought_level',
  type: 'select',
  currentValue: 'high',
  options: [
    { value: 'medium', name: 'Medium' },
    { value: 'high', name: 'High' },
    { value: 'max', name: 'Max' },
  ],
}

describe('llm-acp-provider presets & config', () => {
  it('merges preset defaults with user overrides and preserves enabled flag', () => {
    expect(BUILTIN_ACP_PRESETS.codex.defaultCommand).toBe('codex-acp')
    const resolved = resolveAcpProviderOptions({
      maxConcurrentStarts: 3,
      providers: {
        'acp-claude': {
          preset: 'claude',
          displayName: 'Claude ACP',
          fallbackModels: ['sonnet'],
        },
        'acp-disabled': {
          preset: 'codex',
          enabled: false,
        },
      },
    })
    expect(resolved.maxConcurrentStarts).toBe(3)
    expect(resolved.providers.get('acp-claude')?.enabled).toBe(true)
    expect(resolved.providers.get('acp-disabled')?.enabled).toBe(false)
    const claude = resolved.providers.get('acp-claude')!
    expect(claude.command).toBe(BUILTIN_ACP_PRESETS.claude.defaultCommand)
    expect(claude.displayName).toBe('Claude ACP')
    expect(claude.fallbackModels).toEqual([{ id: 'sonnet', name: 'sonnet' }])
  })
})

describe('llm-acp-provider semantic-config', () => {
  it('produces identical 16-char FNV-1a shape ids for identical option shapes and deduplicates cache', () => {
    const cache = createPerModelOptionCache()
    const id1 = recordObservedModelOptions(cache, 'sonnet', [BASE_MODEL_OPT, SONNET_EFFORT_OPT])
    const id2 = recordObservedModelOptions(cache, 'haiku', [
      { ...BASE_MODEL_OPT, currentValue: 'haiku' },
      SONNET_EFFORT_OPT,
    ])
    const id3 = recordObservedModelOptions(cache, 'opus', [
      { ...BASE_MODEL_OPT, currentValue: 'opus' },
      OPUS_EFFORT_OPT,
    ])

    expect(id1).toMatch(/^[0-9a-f]{16}$/)
    expect(id1).toBe(id2)
    expect(id1).not.toBe(id3)
    expect(Object.keys(cache.shapes)).toHaveLength(2)
    expect(getAcpConfigOptionsShapeId([SONNET_EFFORT_OPT])).toBe(id1)
  })

  it('resolves per-model config options with snapshot/observed/borrowed provenance', () => {
    const snapshot = [BASE_MODEL_OPT, SONNET_EFFORT_OPT]
    const cache = createPerModelOptionCache()
    recordObservedModelOptions(cache, 'opus', [BASE_MODEL_OPT, OPUS_EFFORT_OPT])

    const active = resolveAcpConfigOptionsForModel(snapshot, cache, 'sonnet')
    expect(active.source).toBe('snapshot')

    const observed = resolveAcpConfigOptionsForModel(snapshot, cache, 'opus')
    expect(observed.source).toBe('observed')
    expect(observed.configOptions?.[1]?.options.map(o => o.value)).toEqual(['medium', 'high', 'max'])

    const borrowed = resolveAcpConfigOptionsForModel(snapshot, cache, 'haiku')
    expect(borrowed.source).toBe('borrowed')
    expect(borrowed.configOptions).toBe(snapshot)
  })

  it('parses legacy bracketed Codex model ids and maps thought_level to DSH reasoning info', () => {
    expect(parseLegacyBracketedModelId('gpt-5.4[xhigh]')).toEqual({
      modelId: 'gpt-5.4',
      effort: 'xhigh',
    })
    expect(parseLegacyBracketedModelId('gpt-5.4')).toBeNull()

    const reasoning = toLlmModelReasoningInfo([BASE_MODEL_OPT, OPUS_EFFORT_OPT])
    expect(reasoning).toEqual({
      efforts: [
        { id: 'medium', name: 'Medium' },
        { id: 'high', name: 'High' },
        { id: 'max', name: 'Max' },
      ],
      defaultEffort: 'high',
    })
  })
})

describe('llm-acp-provider start gate, watermark & model/effort switching', () => {
  it('throttles concurrent startups via AcpStartGate and supports aborting queued callers', async () => {
    const gate = new AcpStartGate(1)
    let releaseFirst!: () => void
    const firstEntered = new Promise<void>(resolve => {
      void gate.run(async () => {
        resolve()
        await new Promise<void>(done => { releaseFirst = done })
      })
    })
    await firstEntered

    const ac = new AbortController()
    const queued = gate.run(async () => 'never', ac.signal)
    ac.abort()
    await expect(queued).rejects.toThrow(/aborted/i)

    releaseFirst()
    const next = await gate.run(async () => 'ok')
    expect(next).toBe('ok')
  })

  it('fences delayed inbound notifications using AcpConfigWatermark', () => {
    const wm = new AcpConfigWatermark()
    const staleNotification = wm.stampInbound()
    wm.commitRpc()
    const freshNotification = wm.stampInbound()

    expect(wm.accepts(staleNotification)).toBe(false)
    expect(wm.accepts(freshNotification)).toBe(true)
  })

  it('splits legacy bracketed model ids and applies model then effort via set_config_option', async () => {
    const calls: Array<[string, string, string]> = []
    const transport: AcpConfigSwitchTransport = {
      async setConfigOption(sessionId, configId, value) {
        calls.push([sessionId, configId, value])
        if (configId === 'model') {
          return [{ ...BASE_MODEL_OPT, currentValue: value }, OPUS_EFFORT_OPT]
        }
        return [
          { ...BASE_MODEL_OPT, currentValue: 'opus' },
          { ...OPUS_EFFORT_OPT, currentValue: value },
        ]
      },
    }
    const wm = new AcpConfigWatermark()
    const updated = await applyModelAndEffort({
      transport,
      sessionId: 'sess-1',
      initialOptions: [BASE_MODEL_OPT, SONNET_EFFORT_OPT],
      modelId: 'opus[max]',
      watermark: wm,
    })

    expect(calls).toEqual([
      ['sess-1', 'model', 'opus'],
      ['sess-1', 'reasoning_effort', 'max'],
    ])
    expect(updated[1]?.currentValue).toBe('max')
  })

  it('falls back to legacy session/set_model when set_config_option returns -32601', async () => {
    const setModelLegacy = vi.fn(async () => {})
    const transport: AcpConfigSwitchTransport = {
      async setConfigOption() {
        const err = new Error('Method not found') as Error & { code?: number }
        err.code = -32601
        throw err
      },
      setModelLegacy,
    }
    const wm = new AcpConfigWatermark()
    await applyModelAndEffort({
      transport,
      sessionId: 'sess-legacy',
      initialOptions: [BASE_MODEL_OPT],
      modelId: 'opus',
      watermark: wm,
    })
    expect(setModelLegacy).toHaveBeenCalledWith('sess-legacy', 'opus')
  })
})

describe('AcpProviderAdapter', () => {
  it('lists probed models, resolves per-model reasoning efforts, and streams chunks', async () => {
    const cache = createPerModelOptionCache()
    recordObservedModelOptions(cache, 'opus', [BASE_MODEL_OPT, OPUS_EFFORT_OPT])
    const probed: ProbedAcpCapabilities = {
      fetchedAt: Date.now(),
      configOptions: [BASE_MODEL_OPT, SONNET_EFFORT_OPT],
      perModelCache: cache,
      authMethods: [],
    }
    const probeFn = vi.fn(async () => probed)
    const streamFn = vi.fn(async function* (): AsyncIterable<StreamChunk> {
      yield { type: 'block-start', index: 0, blockType: 'reasoning' }
      yield { type: 'reasoning-delta', index: 0, delta: 'thinking' }
      yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'thinking' } }
      yield { type: 'block-start', index: 1, blockType: 'text' }
      yield { type: 'text-delta', index: 1, delta: 'hello from acp' }
      yield { type: 'block-end', index: 1, block: { type: 'text', text: 'hello from acp' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })

    const opts = resolveAcpProviderOptions({
      providers: {
        'acp-claude': {
          preset: 'claude',
          displayName: 'Claude ACP',
        },
      },
    })
    const adapter = new AcpProviderAdapter({
      options: () => opts,
      probeFn,
      streamFn,
    })

    expect(adapter.providerInfo('acp-claude')).toEqual({
      id: 'acp-claude',
      name: 'Claude ACP',
    })

    const models = await adapter.listModels('acp-claude')
    expect(models.map(m => m.id)).toEqual(['sonnet', 'opus', 'haiku'])
    expect(probeFn).toHaveBeenCalledTimes(1)

    const resolvedOpus = await adapter.resolveModel('acp-claude', 'opus')
    expect(resolvedOpus.reasoning).toEqual({
      efforts: [
        { id: 'medium', name: 'Medium' },
        { id: 'high', name: 'High' },
        { id: 'max', name: 'Max' },
      ],
      defaultEffort: 'high',
    })

    const chunks: StreamChunk[] = []
    for await (const chunk of adapter.stream({
      provider: 'acp-claude',
      model: 'opus',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    })) {
      chunks.push(chunk)
    }
    expect(chunks.map(c => c.type)).toEqual([
      'block-start',
      'reasoning-delta',
      'block-end',
      'block-start',
      'text-delta',
      'block-end',
      'finish',
    ])
    expect(streamFn).toHaveBeenCalledTimes(1)
  })
})
