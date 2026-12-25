import { describe, expect, it } from 'vitest'
import type { ModelProviderGroup } from '@deepseek-ai/dsh-api-settings-controller/types'
import {
  createPerModelEffortMemory,
  createRecentModelMemory,
  deriveEffectiveModelSelection,
  modelSelectionKey,
  resolveModelSwitchSelection,
} from '../src/client/selection-derivation.ts'

const GROUPS: readonly ModelProviderGroup[] = [
  {
    id: 'deepseek-official',
    name: 'DeepSeek',
    models: [
      {
        id: 'deepseek-v4-flash',
        name: 'DeepSeek-V4-Flash',
        reasoning: {
          defaultEffort: 'high',
          efforts: [
            { id: 'off', name: 'Off' },
            { id: 'low', name: 'Low' },
            { id: 'high', name: 'High' },
            { id: 'max', name: 'Max' },
          ],
        },
      },
      {
        id: 'deepseek-chat',
        name: 'DeepSeek-Chat',
      },
    ],
  },
  {
    id: 'acp-codex',
    name: 'Codex (ACP)',
    models: [
      {
        id: 'gpt-5.4',
        name: 'GPT-5.4',
        reasoning: {
          defaultEffort: 'medium',
          efforts: [
            { id: 'low', name: 'Low' },
            { id: 'medium', name: 'Medium' },
            { id: 'high', name: 'High' },
          ],
        },
      },
    ],
  },
]

describe('selection-derivation', () => {
  it('derives effective selection with pending > serverCurrent > catalogDefault precedence', () => {
    const pending = { provider: 'acp-codex', model: 'gpt-5.4', reasoningEffort: 'high' }
    const current = { provider: 'deepseek-official', model: 'deepseek-v4-flash', reasoningEffort: 'max' }
    const fallback = { provider: 'deepseek-official', model: 'deepseek-chat' }

    expect(deriveEffectiveModelSelection({ pendingEdit: pending, serverCurrent: current, catalogDefault: fallback })).toEqual(pending)
    expect(deriveEffectiveModelSelection({ pendingEdit: null, serverCurrent: current, catalogDefault: fallback })).toEqual(current)
    expect(deriveEffectiveModelSelection({ pendingEdit: null, serverCurrent: null, catalogDefault: fallback })).toEqual(fallback)
    expect(deriveEffectiveModelSelection({ pendingEdit: null, serverCurrent: null })).toBeNull()
  })

  it('isolates per-model reasoning effort and prevents bleed across models', () => {
    const memory = createPerModelEffortMemory(false)
    memory.remember('deepseek-official', 'deepseek-v4-flash', 'max')
    memory.remember('acp-codex', 'gpt-5.4', 'low')

    // Switching to gpt-5.4 restores its own remembered 'low' instead of flash's 'max'.
    expect(resolveModelSwitchSelection(
      { provider: 'acp-codex', model: 'gpt-5.4' },
      GROUPS,
      memory.snapshot(),
    )).toEqual({ provider: 'acp-codex', model: 'gpt-5.4', reasoningEffort: 'low' })

    // Switching back to flash restores its remembered 'max'.
    expect(resolveModelSwitchSelection(
      { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
      GROUPS,
      memory.snapshot(),
    )).toEqual({ provider: 'deepseek-official', model: 'deepseek-v4-flash', reasoningEffort: 'max' })

    // Switching to a model without reasoning metadata drops any reasoningEffort cleanly.
    expect(resolveModelSwitchSelection(
      { provider: 'deepseek-official', model: 'deepseek-chat' },
      GROUPS,
      memory.snapshot(),
    )).toEqual({ provider: 'deepseek-official', model: 'deepseek-chat' })
  })

  it('ignores hidden off or stale remembered efforts unsupported by the target model', () => {
    const hidden = new Set(['deepseek-official'])
    const staleMap = {
      [modelSelectionKey('deepseek-official', 'deepseek-v4-flash')]: 'off',
      [modelSelectionKey('acp-codex', 'gpt-5.4')]: 'xhigh',
    }

    expect(resolveModelSwitchSelection(
      { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
      GROUPS,
      staleMap,
      hidden,
    )).toEqual({ provider: 'deepseek-official', model: 'deepseek-v4-flash' })

    expect(resolveModelSwitchSelection(
      { provider: 'acp-codex', model: 'gpt-5.4' },
      GROUPS,
      staleMap,
      hidden,
      true,
    )).toEqual({ provider: 'acp-codex', model: 'gpt-5.4', reasoningEffort: 'medium' })
  })

  it('records recent selections deduplicated and capped at 4', () => {
    const recent = createRecentModelMemory(false)
    recent.record({ provider: 'p1', model: 'm1', reasoningEffort: 'low' })
    recent.record({ provider: 'p2', model: 'm2' })
    recent.record({ provider: 'p3', model: 'm3' })
    recent.record({ provider: 'p4', model: 'm4' })
    recent.record({ provider: 'p1', model: 'm1', reasoningEffort: 'high' })
    recent.record({ provider: 'p5', model: 'm5' })

    expect(recent.list()).toEqual([
      { provider: 'p5', model: 'm5' },
      { provider: 'p1', model: 'm1', reasoningEffort: 'high' },
      { provider: 'p4', model: 'm4' },
      { provider: 'p3', model: 'm3' },
    ])
  })
})
