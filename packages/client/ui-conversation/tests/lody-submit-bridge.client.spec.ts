// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { resolveSubmitMode } from '../src/client/input/submission-policy.ts'

const LODY_PREFS_KEY = 'dsh:lody-preferences:v1'

afterEach(() => {
  localStorage.removeItem(LODY_PREFS_KEY)
})

describe('resolveSubmitMode with Lody queued-message preferences', () => {
  it('preserves default preferred mode when no Lody preference is stored', () => {
    expect(resolveSubmitMode('queue', true, 'enter', true)).toBe('queue')
    expect(resolveSubmitMode('queue', true, 'accelerated', true)).toBe('steer')
    expect(resolveSubmitMode('steer', true, 'enter', true)).toBe('steer')
  })

  it('upgrades busy Enter to steer when steerForceInterrupt is enabled', () => {
    localStorage.setItem(LODY_PREFS_KEY, JSON.stringify({
      queuedMessageBehavior: 'queue',
      steerForceInterrupt: true,
    }))
    expect(resolveSubmitMode('queue', true, 'enter', true)).toBe('steer')
    expect(resolveSubmitMode('queue', true, 'accelerated', true)).toBe('queue')
  })

  it('upgrades busy Enter to steer when queuedMessageBehavior is interrupt', () => {
    localStorage.setItem(LODY_PREFS_KEY, JSON.stringify({
      queuedMessageBehavior: 'interrupt',
      steerForceInterrupt: false,
    }))
    expect(resolveSubmitMode('queue', true, 'enter', true)).toBe('steer')
  })

  it('always returns queue when session is not running or steering is unavailable', () => {
    localStorage.setItem(LODY_PREFS_KEY, JSON.stringify({
      queuedMessageBehavior: 'interrupt',
      steerForceInterrupt: true,
    }))
    expect(resolveSubmitMode('queue', false, 'enter', true)).toBe('queue')
    expect(resolveSubmitMode('queue', true, 'enter', false)).toBe('queue')
  })
})
