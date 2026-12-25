import { describe, expect, it } from 'vitest'
import type { ClientSessionContext, InputTriggerPick } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  createPromptShortcutTriggerSource,
  FALLBACK_PROMPT_SHORTCUTS,
  scorePromptShortcut,
} from '../src/client/prompt-shortcut-source.ts'

const SESSION: ClientSessionContext = { sessionId: 'sess-1' as SessionId }

describe('prompt-shortcut-source', () => {
  it('ranks exact, prefix, substring, and subsequence matches in descending order', () => {
    const review = FALLBACK_PROMPT_SHORTCUTS[0]!
    expect(scorePromptShortcut(review, 'review')).toBe(100)
    expect(scorePromptShortcut(review, 'rev')).toBe(80)
    expect(scorePromptShortcut(review, 'view')).toBe(45)
    expect(scorePromptShortcut(review, 'rvw')).toBe(20)
    expect(scorePromptShortcut(review, 'zzz')).toBe(-1)
  })

  it('lists ranked candidates and expands chosen shortcut into composer text', async () => {
    const source = createPromptShortcutTriggerSource(() => FALLBACK_PROMPT_SHORTCUTS, () => '快捷指令')
    const abort = new AbortController()
    const candidates = await source.candidates(SESSION, {
      query: 'fix',
      position: 'leading',
      signal: abort.signal,
    })

    expect(candidates).toHaveLength(1)
    expect(candidates[0]?.name).toBe('fix-tests')
    expect(candidates[0]?.section).toBe('快捷指令')

    const pick: InputTriggerPick = {
      session: SESSION,
      candidate: candidates[0]!,
      query: 'fix',
      position: 'leading',
      via: 'menu',
      action: 'pick',
      signal: abort.signal,
    }
    const outcome = await source.onPick(pick)
    expect(outcome).toEqual({ text: FALLBACK_PROMPT_SHORTCUTS[2]!.prompt })
  })
})
