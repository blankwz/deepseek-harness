/**
 * Lody-inspired CLI Process Supervisor for external ACP agent processes.
 * Provides lifecycle management, exponential backoff retry with jitter,
 * rolling-window crash-loop circuit breaking, health probing, resource
 * inspection, and graceful SIGTERM -> SIGKILL termination.
 */
import type { ChildProcess } from 'node:child_process'

export type SupervisedProcessState =
  | 'idle'
  | 'starting'
  | 'running'
  | 'restarting'
  | 'circuit_open'
  | 'stopped'
  | 'failed'

export interface RetryPolicyOptions {
  readonly baseDelayMs?: number
  readonly maxDelayMs?: number
  readonly jitterRatio?: number
}

export interface SupervisorOptions {
  readonly maxRestartsInWindow?: number
  readonly restartWindowMs?: number
  readonly stopGraceMs?: number
  readonly retry?: RetryPolicyOptions
}

export interface ProcessResourceSnapshot {
  readonly pid: number | undefined
  readonly alive: boolean
  readonly uptimeMs: number
  readonly restartCount: number
  readonly capturedAt: number
}

export interface SupervisedProcessSnapshot {
  readonly id: string
  readonly command: string
  readonly args: readonly string[]
  readonly state: SupervisedProcessState
  readonly pid: number | undefined
  readonly restartCount: number
  readonly lastExitCode: number | null
  readonly lastSignal: NodeJS.Signals | null
  readonly lastError?: string
  readonly startedAt?: number
  readonly lastHealthyAt?: number
}

export interface SupervisedProcessSpec {
  readonly id: string
  readonly command: string
  readonly args?: readonly string[]
  readonly spawn: () => ChildProcess
  readonly healthCheck?: () => Promise<boolean>
}

export const DEFAULT_RETRY_BASE_MS = 500
export const DEFAULT_RETRY_MAX_MS = 15_000
export const DEFAULT_RETRY_JITTER_RATIO = 0.2
export const DEFAULT_MAX_RESTARTS_IN_WINDOW = 5
export const DEFAULT_RESTART_WINDOW_MS = 60_000
export const DEFAULT_STOP_GRACE_MS = 3_000

/**
 * Compute exponential backoff delay with deterministic or random jitter.
 * @param attempt - 0-based retry attempt number.
 * @param opts - backoff bounds and jitter ratio.
 * @param random - random generator in [0, 1) (injectable for deterministic tests).
 */
export function computeRetryDelayMs(
  attempt: number,
  opts: RetryPolicyOptions = {},
  random: () => number = Math.random,
): number {
  const base = Math.max(50, opts.baseDelayMs ?? DEFAULT_RETRY_BASE_MS)
  const max = Math.max(base, opts.maxDelayMs ?? DEFAULT_RETRY_MAX_MS)
  const jitterRatio = Math.max(0, Math.min(0.5, opts.jitterRatio ?? DEFAULT_RETRY_JITTER_RATIO))
  const safeAttempt = Math.max(0, Math.floor(attempt))
  const exp = Math.min(max, base * 2 ** safeAttempt)
  if (jitterRatio === 0) return Math.round(exp)
  const spread = exp * jitterRatio
  const offset = (random() * 2 - 1) * spread
  return Math.max(50, Math.min(max, Math.round(exp + offset)))
}

interface ManagedEntry {
  readonly spec: SupervisedProcessSpec
  child: ChildProcess | undefined
  state: SupervisedProcessState
  restartCount: number
  restartTimestamps: number[]
  lastExitCode: number | null
  lastSignal: NodeJS.Signals | null
  lastError: string | undefined
  startedAt: number | undefined
  lastHealthyAt: number | undefined
  stopping: boolean
  retryTimer: ReturnType<typeof setTimeout> | undefined
}

/**
 * Supervises external ACP agent child processes with automatic crash-loop
 * protection, health checks, and clean shutdown.
 */
export class AcpProcessSupervisor {
  private readonly entries = new Map<string, ManagedEntry>()
  private readonly maxRestartsInWindow: number
  private readonly restartWindowMs: number
  private readonly stopGraceMs: number
  private readonly retry: RetryPolicyOptions

  constructor(options: SupervisorOptions = {}) {
    this.maxRestartsInWindow = Math.max(1, options.maxRestartsInWindow ?? DEFAULT_MAX_RESTARTS_IN_WINDOW)
    this.restartWindowMs = Math.max(1_000, options.restartWindowMs ?? DEFAULT_RESTART_WINDOW_MS)
    this.stopGraceMs = Math.max(100, options.stopGraceMs ?? DEFAULT_STOP_GRACE_MS)
    this.retry = options.retry ?? {}
  }

  /** Register and launch a supervised process (reuses existing running entry if active). */
  start(spec: SupervisedProcessSpec): SupervisedProcessSnapshot {
    const existing = this.entries.get(spec.id)
    if (existing !== undefined && (existing.state === 'running' || existing.state === 'starting')) {
      return this.toSnapshot(existing)
    }
    const entry: ManagedEntry = existing ?? {
      spec,
      child: undefined,
      state: 'idle',
      restartCount: 0,
      restartTimestamps: [],
      lastExitCode: null,
      lastSignal: null,
      lastError: undefined,
      startedAt: undefined,
      lastHealthyAt: undefined,
      stopping: false,
      retryTimer: undefined,
    }
    entry.stopping = false
    this.entries.set(spec.id, entry)
    this.launch(entry)
    return this.toSnapshot(entry)
  }

  /** Run an on-demand health check for a managed process. */
  async probeHealth(id: string): Promise<boolean> {
    const entry = this.entries.get(id)
    if (entry === undefined || entry.child === undefined || entry.state !== 'running') return false
    if (entry.child.exitCode !== null || entry.child.killed) return false
    if (entry.spec.healthCheck !== undefined) {
      try {
        const ok = await entry.spec.healthCheck()
        if (ok) entry.lastHealthyAt = Date.now()
        return ok
      } catch (error) {
        entry.lastError = error instanceof Error ? error.message : String(error)
        return false
      }
    }
    entry.lastHealthyAt = Date.now()
    return true
  }

  /** Capture lightweight liveness and uptime telemetry for a managed process. */
  inspectResources(id: string): ProcessResourceSnapshot | undefined {
    const entry = this.entries.get(id)
    if (entry === undefined) return undefined
    const now = Date.now()
    const alive = entry.child !== undefined && entry.child.exitCode === null && !entry.child.killed
    return {
      pid: entry.child?.pid,
      alive,
      uptimeMs: alive && entry.startedAt !== undefined ? Math.max(0, now - entry.startedAt) : 0,
      restartCount: entry.restartCount,
      capturedAt: now,
    }
  }

  /** Return current status snapshot for one process id. */
  getSnapshot(id: string): SupervisedProcessSnapshot | undefined {
    const entry = this.entries.get(id)
    return entry === undefined ? undefined : this.toSnapshot(entry)
  }

  /** List snapshots of all registered processes. */
  listSnapshots(): readonly SupervisedProcessSnapshot[] {
    return Array.from(this.entries.values(), entry => this.toSnapshot(entry))
  }

  /** Gracefully stop a supervised process (SIGTERM -> grace timeout -> SIGKILL). */
  async stop(id: string): Promise<void> {
    const entry = this.entries.get(id)
    if (entry === undefined) return
    entry.stopping = true
    if (entry.retryTimer !== undefined) {
      clearTimeout(entry.retryTimer)
      entry.retryTimer = undefined
    }
    const child = entry.child
    if (child === undefined || child.exitCode !== null) {
      entry.state = 'stopped'
      return
    }
    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(killTimer)
        entry.state = 'stopped'
        resolve()
      }
      child.once('exit', finish)
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // Process already exited.
        }
        finish()
      }, this.stopGraceMs)
      try {
        child.kill('SIGTERM')
      } catch {
        finish()
      }
    })
  }

  /** Stop and clear all supervised processes. */
  async disposeAll(): Promise<void> {
    await Promise.all(Array.from(this.entries.keys(), id => this.stop(id)))
    this.entries.clear()
  }

  private launch(entry: ManagedEntry): void {
    entry.state = 'starting'
    entry.lastError = undefined
    try {
      const child = entry.spec.spawn()
      entry.child = child
      entry.startedAt = Date.now()
      entry.state = 'running'

      child.once('error', (error: Error) => {
        entry.lastError = error.message
        if (!entry.stopping) this.handleUnexpectedExit(entry, null, null)
      })
      child.once('exit', (code, signal) => {
        entry.lastExitCode = code
        entry.lastSignal = signal
        if (entry.stopping) {
          entry.state = 'stopped'
          return
        }
        this.handleUnexpectedExit(entry, code, signal)
      })
    } catch (error) {
      entry.lastError = error instanceof Error ? error.message : String(error)
      entry.state = 'failed'
    }
  }

  private handleUnexpectedExit(entry: ManagedEntry, code: number | null, signal: NodeJS.Signals | null): void {
    entry.lastExitCode = code
    entry.lastSignal = signal
    const now = Date.now()
    entry.restartTimestamps = entry.restartTimestamps.filter(ts => now - ts <= this.restartWindowMs)
    if (entry.restartTimestamps.length >= this.maxRestartsInWindow) {
      entry.state = 'circuit_open'
      entry.lastError = `Crash-loop circuit open after ${String(this.maxRestartsInWindow)} restarts within ${String(this.restartWindowMs)}ms`
      return
    }
    entry.restartTimestamps.push(now)
    entry.restartCount += 1
    entry.state = 'restarting'
    const delayMs = computeRetryDelayMs(entry.restartTimestamps.length - 1, this.retry)
    entry.retryTimer = setTimeout(() => {
      entry.retryTimer = undefined
      if (!entry.stopping) this.launch(entry)
    }, delayMs)
  }

  private toSnapshot(entry: ManagedEntry): SupervisedProcessSnapshot {
    return {
      id: entry.spec.id,
      command: entry.spec.command,
      args: entry.spec.args ?? [],
      state: entry.state,
      pid: entry.child?.pid,
      restartCount: entry.restartCount,
      lastExitCode: entry.lastExitCode,
      lastSignal: entry.lastSignal,
      ...(entry.lastError === undefined ? {} : { lastError: entry.lastError }),
      ...(entry.startedAt === undefined ? {} : { startedAt: entry.startedAt }),
      ...(entry.lastHealthyAt === undefined ? {} : { lastHealthyAt: entry.lastHealthyAt }),
    }
  }
}
