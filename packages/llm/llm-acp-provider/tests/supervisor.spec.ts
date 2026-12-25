import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { AcpProcessSupervisor, computeRetryDelayMs } from '../src/supervisor.ts'

function createFakeChild(pid = 4200): ChildProcess & { emitExit(code: number | null, signal?: NodeJS.Signals | null): void } {
  const ee = new EventEmitter() as ChildProcess & {
    pid: number
    exitCode: number | null
    killed: boolean
    kill: ReturnType<typeof vi.fn>
    emitExit: (code: number | null, signal?: NodeJS.Signals | null) => void
  }
  ee.pid = pid
  ee.exitCode = null
  ee.killed = false
  ee.kill = vi.fn((signal?: NodeJS.Signals) => {
    ee.killed = true
    ee.exitCode = 0
    ee.emit('exit', 0, signal ?? 'SIGTERM')
    return true
  }) as unknown as ReturnType<typeof vi.fn>
  ee.emitExit = (code, signal = null) => {
    ee.exitCode = code
    ee.emit('exit', code, signal)
  }
  return ee
}

describe('AcpProcessSupervisor', () => {
  it('computes exponential backoff bounded by maxDelayMs', () => {
    expect(computeRetryDelayMs(0, { baseDelayMs: 500, maxDelayMs: 5000, jitterRatio: 0 })).toBe(500)
    expect(computeRetryDelayMs(1, { baseDelayMs: 500, maxDelayMs: 5000, jitterRatio: 0 })).toBe(1000)
    expect(computeRetryDelayMs(10, { baseDelayMs: 500, maxDelayMs: 5000, jitterRatio: 0 })).toBe(5000)
  })

  it('starts, probes health, inspects resources, and stops gracefully', async () => {
    const child = createFakeChild(5123)
    const supervisor = new AcpProcessSupervisor({ stopGraceMs: 200 })
    const snap = supervisor.start({
      id: 'acp-codex',
      command: 'codex-acp',
      args: ['--stdio'],
      spawn: () => child,
      healthCheck: async () => true,
    })

    expect(snap.state).toBe('running')
    expect(snap.pid).toBe(5123)
    expect(await supervisor.probeHealth('acp-codex')).toBe(true)

    const resources = supervisor.inspectResources('acp-codex')
    expect(resources?.alive).toBe(true)
    expect(resources?.pid).toBe(5123)

    await supervisor.stop('acp-codex')
    expect(supervisor.getSnapshot('acp-codex')?.state).toBe('stopped')
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
  })

  it('opens crash-loop circuit breaker after maxRestartsInWindow unexpected exits', async () => {
    vi.useFakeTimers()
    try {
      const children: ReturnType<typeof createFakeChild>[] = []
      const supervisor = new AcpProcessSupervisor({
        maxRestartsInWindow: 2,
        restartWindowMs: 60_000,
        retry: { baseDelayMs: 100, maxDelayMs: 200, jitterRatio: 0 },
      })

      supervisor.start({
        id: 'acp-flaky',
        command: 'flaky-acp',
        spawn: () => {
          const child = createFakeChild(6000 + children.length)
          children.push(child)
          return child
        },
      })

      children[0]!.emitExit(1)
      expect(supervisor.getSnapshot('acp-flaky')?.state).toBe('restarting')
      await vi.advanceTimersByTimeAsync(150)
      expect(children).toHaveLength(2)

      children[1]!.emitExit(1)
      expect(supervisor.getSnapshot('acp-flaky')?.state).toBe('restarting')
      await vi.advanceTimersByTimeAsync(250)
      expect(children).toHaveLength(3)

      children[2]!.emitExit(1)
      expect(supervisor.getSnapshot('acp-flaky')?.state).toBe('circuit_open')
      expect(supervisor.getSnapshot('acp-flaky')?.lastError).toContain('Crash-loop circuit open')
    } finally {
      vi.useRealTimers()
    }
  })
})
