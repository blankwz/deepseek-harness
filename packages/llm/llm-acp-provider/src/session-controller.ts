/**
 * ACP subprocess lifecycle, start concurrency gate, capability probing,
 * startup `_meta.lody.sessionConfig` injection, live model/effort switching
 * with watermark fencing, and streaming prompt execution.
 *
 * @module @deepseek-ai/dsh-llm-acp-provider/session-controller
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import {
  ClientSideConnection,
  ndJsonStream,
  PROTOCOL_VERSION,
} from '@agentclientprotocol/sdk'
import type { Client, RequestPermissionResponse, SessionNotification } from '@agentclientprotocol/sdk'
import type { FinishReason, GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { AcpPermissionPolicy, ResolvedAcpProviderEntry } from './config.ts'
import { DEFAULT_MODEL_SWITCH_TIMEOUT_MS } from './config.ts'
import {
  createPerModelOptionCache,
  findModelConfigOption,
  findThoughtLevelConfigOption,
  getSnapshotModelId,
  normalizeRawConfigOptions,
  parseLegacyBracketedModelId,
  recordObservedModelOptions,
} from './semantic-config.ts'
import type { AcpConfigOptionSummary, AcpPerModelOptionCache } from './semantic-config.ts'

/** Bounded concurrency gate throttling ACP subprocess startup (matches Lody start gate). */
export class AcpStartGate {
  private active = 0
  private readonly waiters: Array<() => void> = []

  constructor(private readonly maxConcurrent: number) {}

  /**
   * Run `fn` once a startup slot is available, respecting an optional `AbortSignal`.
   * @param fn - Startup work to execute under the gate.
   * @param signal - Optional abort signal to cancel while queued.
   * @returns result of `fn`.
   */
  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) throw new Error('ACP startup aborted before entering gate')
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
          const idx = this.waiters.indexOf(wake)
          if (idx >= 0) this.waiters.splice(idx, 1)
          reject(new Error('ACP startup aborted while waiting for start gate'))
        }
        const wake = (): void => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        this.waiters.push(wake)
      })
    }
    this.active += 1
    try {
      return await fn()
    } finally {
      this.active -= 1
      const next = this.waiters.shift()
      next?.()
    }
  }
}

/**
 * Monotonic watermark fencing delayed `config_option_update` notifications
 * against committed `session/set_config_option` RPC responses.
 */
export class AcpConfigWatermark {
  private seq = 0
  private committedWatermark = 0

  /** Stamp an inbound notification at arrival time before queueing. */
  stampInbound(): number {
    this.seq += 1
    return this.seq
  }

  /** Advance the committed watermark after an explicit config RPC settles. */
  commitRpc(): number {
    this.seq += 1
    this.committedWatermark = this.seq
    return this.committedWatermark
  }

  /** Whether an inbound notification stamped at `stamp` is still fresh. */
  accepts(stamp: number): boolean {
    return stamp > this.committedWatermark
  }
}

/** Minimal config-switching RPC surface used by `applyModelAndEffort` (also mockable in tests). */
export interface AcpConfigSwitchTransport {
  setConfigOption(sessionId: string, configId: string, value: string): Promise<readonly AcpConfigOptionSummary[]>
  setModelLegacy?(sessionId: string, modelId: string): Promise<void>
}

/**
 * Apply model and optional reasoning effort on a live ACP session:
 * 1. Prefer `session/set_config_option` on the `category === 'model'` option
 *    (splitting legacy `model[effort]` ids automatically).
 * 2. Fall back to legacy `session/set_model` when `set_config_option` is absent.
 * 3. Apply reasoning effort on the refreshed `thought_level` / `reasoning_effort` option.
 * 4. Advance the watermark on each committed RPC to fence delayed notifications.
 */
export async function applyModelAndEffort(args: {
  readonly transport: AcpConfigSwitchTransport
  readonly sessionId: string
  readonly initialOptions: readonly AcpConfigOptionSummary[]
  readonly modelId: string
  readonly reasoningEffort?: string
  readonly watermark: AcpConfigWatermark
}): Promise<readonly AcpConfigOptionSummary[]> {
  let current = args.initialOptions
  const modelOpt = findModelConfigOption(current)
  const legacyBracket = parseLegacyBracketedModelId(args.modelId)
  const targetModelId = legacyBracket !== null
    && modelOpt !== undefined
    && !modelOpt.options.some(o => o.value === args.modelId)
    && modelOpt.options.some(o => o.value === legacyBracket.modelId)
    ? legacyBracket.modelId
    : args.modelId
  const targetEffort = args.reasoningEffort ?? legacyBracket?.effort

  if (modelOpt !== undefined) {
    try {
      if (modelOpt.currentValue !== targetModelId) {
        current = await args.transport.setConfigOption(args.sessionId, modelOpt.id, targetModelId)
        args.watermark.commitRpc()
      }
    } catch (error: unknown) {
      if (args.transport.setModelLegacy !== undefined && isMethodNotFoundError(error)) {
        await args.transport.setModelLegacy(args.sessionId, targetModelId)
        args.watermark.commitRpc()
      } else {
        throw error
      }
    }
  } else if (args.transport.setModelLegacy !== undefined) {
    await args.transport.setModelLegacy(args.sessionId, targetModelId)
    args.watermark.commitRpc()
  }

  if (targetEffort !== undefined && targetEffort.length > 0) {
    const effortOpt = findThoughtLevelConfigOption(current)
    if (effortOpt !== undefined && effortOpt.type === 'select' && effortOpt.currentValue !== targetEffort) {
      if (effortOpt.options.some(choice => choice.value === targetEffort)) {
        current = await args.transport.setConfigOption(args.sessionId, effortOpt.id, targetEffort)
        args.watermark.commitRpc()
      }
    }
  }

  return current
}

function isMethodNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const rec = error as Record<string, unknown>
  if (rec.code === -32601) return true
  const msg = typeof rec.message === 'string' ? rec.message.toLowerCase() : ''
  return msg.includes('method not found') || msg.includes('-32601')
}

/** Cached capability snapshot discovered from probing an ACP provider. */
export interface ProbedAcpCapabilities {
  readonly fetchedAt: number
  readonly configOptions: readonly AcpConfigOptionSummary[]
  readonly perModelCache: AcpPerModelOptionCache
  readonly authMethods: readonly { readonly id: string; readonly name: string }[]
}

/** Build a clean child environment preserving host PATH while overlaying explicit provider env. */
function buildChildEnv(extraEnv: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...extraEnv,
  }
}

/** Answer `session/request_permission` according to the provider's configured policy. */
function resolvePermissionOutcome(
  policy: AcpPermissionPolicy,
  options: ReadonlyArray<{ readonly optionId: string; readonly kind: string }>,
): RequestPermissionResponse {
  if (policy === 'allow') {
    const chosen = options.find(opt => opt.kind === 'allow_once' || opt.kind === 'allow_always') ?? options[0]
    if (chosen !== undefined) {
      return { outcome: { outcome: 'selected', optionId: chosen.optionId } }
    }
  }
  const reject = options.find(opt => opt.kind === 'reject_once' || opt.kind === 'reject_always')
  if (reject !== undefined) {
    return { outcome: { outcome: 'selected', optionId: reject.optionId } }
  }
  return { outcome: { outcome: 'cancelled' } }
}

/** Spawn a raw ACP child process and attach an SDK `ClientSideConnection`. */
function spawnAcpConnection(args: {
  readonly entry: ResolvedAcpProviderEntry
  readonly cwd: string
  readonly onSessionUpdate: (notification: SessionNotification) => void
}) {
  if (args.entry.command.length === 0) {
    throw new Error(`ACP provider "${args.entry.providerId}" has no command configured`)
  }
  const child = spawn(args.entry.command, [...args.entry.args], {
    cwd: args.cwd,
    env: buildChildEnv(args.entry.env),
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  const stream = ndJsonStream(
    Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
    Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
  )

  const connection = new ClientSideConnection((): Client => ({
    requestPermission: async (params) => resolvePermissionOutcome(args.entry.permission, params.options),
    sessionUpdate: async (notification) => { args.onSessionUpdate(notification) },
  }), stream)

  const close = (): void => {
    try { child.stdin.end() } catch { /* ignore */ }
    if (!child.killed) {
      try { child.kill('SIGTERM') } catch { /* ignore */ }
    }
  }

  return { child, connection, close }
}

/** Wrap a promise with a bounded timeout. */
async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { reject(new Error(`${label} timed out after ${ms}ms`)) }, ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Probe an ACP provider in an isolated temporary directory (`mkdtemp`),
 * collecting `authMethods`, `configOptions`, and optionally scanning every
 * advertised model's per-model options into a shape-deduplicated cache.
 */
export async function probeAcpCapabilities(args: {
  readonly entry: ResolvedAcpProviderEntry
  readonly gate: AcpStartGate
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}): Promise<ProbedAcpCapabilities> {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-acp-probe-'))
  try {
    return await args.gate.run(async () => {
      const { connection, close } = spawnAcpConnection({
        entry: args.entry,
        cwd: args.entry.cwd ?? tempDir,
        onSessionUpdate: () => {},
      })
      try {
        const init = await withTimeout(
          connection.initialize({
            protocolVersion: PROTOCOL_VERSION,
            clientCapabilities: {},
            clientInfo: { name: 'deepseek-harness', version: '0.3.0' },
          }),
          args.timeoutMs,
          `ACP initialize (${args.entry.providerId})`,
        )

        const session = await withTimeout(
          connection.newSession({ cwd: args.entry.cwd ?? tempDir, mcpServers: [] }),
          args.timeoutMs,
          `ACP session/new (${args.entry.providerId})`,
        )

        const snapshot = normalizeRawConfigOptions((session as Record<string, unknown>).configOptions)
        const perModelCache = createPerModelOptionCache()
        const currentModelId = getSnapshotModelId(snapshot)
        if (currentModelId !== undefined) {
          recordObservedModelOptions(perModelCache, currentModelId, snapshot)
        }

        if (args.entry.probePerModelOptions) {
          const modelOpt = findModelConfigOption(snapshot)
          if (modelOpt !== undefined) {
            for (const choice of modelOpt.options) {
              if (args.signal?.aborted) break
              if (choice.value === currentModelId) continue
              try {
                const res = await withTimeout(
                  connection.setSessionConfigOption({
                    sessionId: session.sessionId,
                    configId: modelOpt.id,
                    value: choice.value,
                  }),
                  DEFAULT_MODEL_SWITCH_TIMEOUT_MS,
                  `ACP model switch (${choice.value})`,
                )
                const updated = normalizeRawConfigOptions((res as Record<string, unknown>).configOptions)
                if (getSnapshotModelId(updated) === choice.value) {
                  recordObservedModelOptions(perModelCache, choice.value, updated)
                }
              } catch {
                // Keep whatever models succeeded; skip unsupported or timed-out switches.
              }
            }
          }
        }

        const rawAuth = (init as Record<string, unknown>).authMethods
        const authMethods = Array.isArray(rawAuth)
          ? rawAuth
            .filter((m): m is { id: string; name: string } =>
              typeof m === 'object' && m !== null
              && typeof (m as Record<string, unknown>).id === 'string'
              && typeof (m as Record<string, unknown>).name === 'string')
            .map(m => ({ id: m.id, name: m.name }))
          : []

        return {
          fetchedAt: Date.now(),
          configOptions: snapshot,
          perModelCache,
          authMethods,
        }
      } finally {
        close()
      }
    }, args.signal)
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}

/** Serialize DSH `GenerateOptions` messages into a single prompt text block for ACP `session/prompt`. */
export function formatGenerateOptionsPrompt(options: GenerateOptions): string {
  const parts: string[] = []
  if (options.system !== undefined && options.system.trim().length > 0) {
    parts.push(`[System]\n${options.system.trim()}`)
  }
  for (const msg of options.messages) {
    const roleLabel = msg.role === 'user' ? 'User' : msg.role === 'assistant' ? 'Assistant' : 'Context'
    const textParts: string[] = []
    for (const block of msg.content) {
      if (block.type === 'text') textParts.push(block.text)
      else if (block.type === 'reasoning') textParts.push(`[Thinking]\n${block.text}`)
      else if (block.type === 'tool-call') textParts.push(`[Tool Call: ${block.name}] ${block.arguments}`)
    }
    const joined = textParts.join('\n').trim()
    if (joined.length > 0) parts.push(`[${roleLabel}]\n${joined}`)
  }
  return parts.join('\n\n')
}

/** Map ACP `stopReason` strings onto DSH `FinishReason`. */
function mapStopReason(stopReason: string | undefined): FinishReason {
  if (stopReason === 'max_tokens') return { kind: 'max-tokens' }
  if (stopReason === 'cancelled') {
    return {
      kind: 'aborted',
      failure: {
        code: 'aborted',
        message: 'ACP prompt cancelled',
      },
    }
  }
  return { kind: 'stop' }
}

/**
 * Execute one DSH `LlmAdapter.stream()` turn over an ACP subprocess, emitting
 * `block-start`, `reasoning-delta` / `text-delta`, `block-end`, and `finish`.
 */
export async function* streamAcpPrompt(args: {
  readonly entry: ResolvedAcpProviderEntry
  readonly options: GenerateOptions
  readonly gate: AcpStartGate
  readonly timeoutMs: number
}): AsyncIterable<StreamChunk> {
  const cwd = args.entry.cwd ?? process.cwd()
  const queue: StreamChunk[] = []
  let notifyQueue: (() => void) | null = null
  const wakeQueue = (): void => {
    const fn = notifyQueue
    notifyQueue = null
    fn?.()
  }
  let done = false
  let streamError: unknown = null

  let currentBlockType: 'reasoning' | 'text' | null = null
  let currentBlockIndex = -1
  let currentBlockText = ''

  const pushChunk = (chunk: StreamChunk): void => {
    queue.push(chunk)
    const wake = notifyQueue
    notifyQueue = null
    wake?.()
  }

  const closeCurrentBlock = (): void => {
    if (currentBlockType === null) return
    pushChunk({
      type: 'block-end',
      index: currentBlockIndex,
      block: currentBlockType === 'reasoning'
        ? { type: 'reasoning', text: currentBlockText }
        : { type: 'text', text: currentBlockText },
    })
    currentBlockType = null
    currentBlockText = ''
  }

  const appendDelta = (kind: 'reasoning' | 'text', text: string): void => {
    if (text.length === 0) return
    if (currentBlockType !== kind) {
      closeCurrentBlock()
      currentBlockIndex += 1
      currentBlockType = kind
      currentBlockText = ''
      pushChunk({ type: 'block-start', index: currentBlockIndex, blockType: kind })
    }
    currentBlockText += text
    pushChunk(kind === 'reasoning'
      ? { type: 'reasoning-delta', index: currentBlockIndex, text }
      : { type: 'text-delta', index: currentBlockIndex, text })
  }

  const watermark = new AcpConfigWatermark()

  const runner = (async (): Promise<void> => {
    const conn = await args.gate.run(async () => spawnAcpConnection({
      entry: args.entry,
      cwd,
      onSessionUpdate: (notification) => {
        const stamp = watermark.stampInbound()
        const update = notification.update as Record<string, unknown>
        const kind = update.sessionUpdate
        if (kind === 'config_option_update' && !watermark.accepts(stamp)) return
        if (kind === 'agent_thought_chunk') {
          const content = update.content as Record<string, unknown> | undefined
          if (content?.type === 'text' && typeof content.text === 'string') {
            appendDelta('reasoning', content.text)
          }
        } else if (kind === 'agent_message_chunk') {
          const content = update.content as Record<string, unknown> | undefined
          if (content?.type === 'text' && typeof content.text === 'string') {
            appendDelta('text', content.text)
          }
        }
      },
    }), args.options.signal)

    const onAbort = (): void => { conn.close() }
    args.options.signal?.addEventListener('abort', onAbort, { once: true })

    try {
      await withTimeout(
        conn.connection.initialize({
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {},
          clientInfo: { name: 'deepseek-harness', version: '0.3.0' },
        }),
        args.timeoutMs,
        `ACP initialize (${args.entry.providerId})`,
      )

      const startupMeta: Record<string, unknown> = {
        lody: {
          sessionConfig: {
            version: 1,
            modelId: args.options.model,
            ...args.options.reasoningEffort === undefined
              ? {}
              : { configOptionValues: { reasoning_effort: args.options.reasoningEffort } },
          },
        },
      }

      const session = await withTimeout(
        conn.connection.newSession({
          cwd,
          mcpServers: [],
          _meta: startupMeta,
        }),
        args.timeoutMs,
        `ACP session/new (${args.entry.providerId})`,
      )

      const initialOptions = normalizeRawConfigOptions((session as Record<string, unknown>).configOptions)
      const transport: AcpConfigSwitchTransport = {
        setConfigOption: async (sessionId, configId, value) => {
          const res = await conn.connection.setSessionConfigOption({ sessionId, configId, value })
          return normalizeRawConfigOptions((res as Record<string, unknown>).configOptions)
        },
        setModelLegacy: async (sessionId, modelId) => {
          const legacy = conn.connection as unknown as {
            unstable_setSessionModel?: (params: { sessionId: string; modelId: string }) => Promise<unknown>
          }
          if (typeof legacy.unstable_setSessionModel === 'function') {
            await legacy.unstable_setSessionModel({ sessionId, modelId })
          }
        },
      }

      await applyModelAndEffort({
        transport,
        sessionId: session.sessionId,
        initialOptions,
        modelId: args.options.model,
        ...args.options.reasoningEffort === undefined ? {} : { reasoningEffort: args.options.reasoningEffort },
        watermark,
      })

      const promptText = formatGenerateOptionsPrompt(args.options)
      const promptResult = await conn.connection.prompt({
        sessionId: session.sessionId,
        prompt: [{ type: 'text', text: promptText }],
      })

      closeCurrentBlock()
      pushChunk({ type: 'finish', reason: mapStopReason(promptResult.stopReason) })
    } catch (error: unknown) {
      streamError = error
    } finally {
      args.options.signal?.removeEventListener('abort', onAbort)
      conn.close()
      done = true
      wakeQueue()
    }
  })()

  while (!done || queue.length > 0) {
    if (queue.length > 0) {
      const next = queue.shift()!
      yield next
      continue
    }
    await new Promise<void>((resolve) => { notifyQueue = resolve })
  }

  await runner
  if (streamError !== null) throw streamError
}
