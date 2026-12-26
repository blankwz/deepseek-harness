import { describe, expect, it } from 'vitest'
import {
  BUILTIN_ACP_PRESETS,
  getBuiltinModelControlBinding,
  getDeclaredModelControls,
  isAcpModelCapabilitiesDeclaration,
  isBuiltinEffortConfigId,
  readAcpModelCapabilitiesMeta,
} from '../src/index.ts'

describe('Lody-inspired ACP model capabilities & extended presets', () => {
  it('registers extended Lody ACP presets (minimax-code, grok, pi, devin)', () => {
    expect(BUILTIN_ACP_PRESETS['minimax-code'].defaultCommand).toBe('minimax-code')
    expect(BUILTIN_ACP_PRESETS.grok.defaultCommand).toBe('grok-acp')
    expect(BUILTIN_ACP_PRESETS.pi.defaultArgs).toEqual(['acp'])
    expect(BUILTIN_ACP_PRESETS.devin.defaultCommand).toBe('devin-acp')
  })

  it('parses v1 and v2 _meta model capabilities and rejects malformed declarations whole', () => {
    const v1 = readAcpModelCapabilitiesMeta({
      _meta: {
        lody: {
          modelCapabilities: {
            version: 1,
            models: {
              'claude-sonnet-4-6': { effortValues: ['low', 'medium', 'high'], fastMode: true },
            },
          },
        },
      },
    })
    expect(getDeclaredModelControls(v1, 'claude-sonnet-4-6')).toEqual({
      effortValues: ['low', 'medium', 'high'],
      fastMode: true,
    })
    expect(getDeclaredModelControls(v1, 'unknown-model')).toBeUndefined()

    const v2 = readAcpModelCapabilitiesMeta({
      _meta: {
        'ai.lody/model_capabilities': {
          version: 1,
          models: {
            'gpt-5.4': { effortValues: ['low', 'high'], speedTiers: ['fast', 'ultrafast'] },
          },
        },
      },
    })
    expect(v2?.['gpt-5.4']?.speedTiers).toEqual(['fast', 'ultrafast'])

    const bad = readAcpModelCapabilitiesMeta({
      _meta: {
        lody: {
          modelCapabilities: {
            version: 1,
            models: {
              ok: { fastMode: true },
              broken: { effortValues: [123] },
            },
          },
        },
      },
    })
    expect(bad).toBeUndefined()
  })

  it('validates persisted capability declarations and resolves built-in bindings', () => {
    expect(isAcpModelCapabilitiesDeclaration({
      version: 1,
      sourceVersion: '1.0.0',
      models: { 'gpt-5.4': { effortValues: ['medium', 'high'] } },
    })).toBe(true)

    expect(getBuiltinModelControlBinding('claude')?.effortConfigId).toBe('effort')
    expect(getBuiltinModelControlBinding('codex')?.fastConfigId).toBe('fast-mode')
    expect(isBuiltinEffortConfigId('reasoning_effort')).toBe(true)
    expect(isBuiltinEffortConfigId('unknown_knob')).toBe(false)
  })
})
