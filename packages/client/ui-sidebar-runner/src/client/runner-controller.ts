/**
 * Client-side Runner controller:
 * - Calls Host `/api/runner/*` routes for `.quickbash` read/write/add/delete
 * - Launches a side scan/update session in the right sidebar via `dsh-resource://subagentchat/session/...`
 * - Executes commands inside DSH's native right-sidebar terminals (`ctx.webTerminals`)
 * - Broadcasts config updates so chat quick-add immediately refreshes open Runner tabs
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { ClientTerminals, TerminalView } from '@deepseek-ai/dsh-api-terminal-controller/client'
import type { TabId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    sidebarRunner: unknown
  }
}

type SidebarRightService = Context['sidebarRight']
import {
  buildScanPrompt,
  buildTerminalCommand,
  buildUpdatePrompt,
  type QuickBashDocument,
  type QuickBashTask,
  type RunnerConfigPayload,
  type TaskStage,
} from '../shared/quickbash.ts'

export interface ActiveScanInfo {
  readonly scanSessionId: SessionId
  readonly mode: 'scan' | 'update'
  readonly baseRevision: number
  readonly startedAt: number
}

export interface RunningTaskHandle {
  readonly taskKey: string
  readonly tabId: TabId
  readonly contentId: string
  readonly sessionId: SessionId
}

export class RunnerController {
  private readonly listeners = new Set<() => void>()
  private readonly activeScans = new Map<string, ActiveScanInfo>()
  private readonly scanRefs = new Map<string, { release: () => void }>()
  private readonly runningTasks = new Map<string, RunningTaskHandle>()
  private readonly versions = new Map<string, number>()

  constructor(
    private readonly sessions: ISessions,
    private readonly sidebarRight: SidebarRightService,
    private readonly webTerminals: ClientTerminals,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  subscribeSessions(listener: () => void): () => void {
    return this.sessions.list.subscribe(listener)
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      }
      catch (_listenerErr) {
        // Isolate subscriber exceptions so remaining observers still receive updates.
      }
    }
  }

  dispose(): void {
    for (const ref of this.scanRefs.values()) {
      ref.release()
    }
    this.scanRefs.clear()
    this.activeScans.clear()
    this.runningTasks.clear()
    this.listeners.clear()
  }

  getCwd(sessionId: SessionId): string | undefined {
    return sessionDirectory(this.sessions, sessionId)
  }

  getVersion(cwd: string): number {
    return this.versions.get(cwd) ?? 0
  }

  notifyUpdated(cwd: string): void {
    this.versions.set(cwd, (this.versions.get(cwd) ?? 0) + 1)
    this.emit()
  }

  getActiveScan(cwd: string): ActiveScanInfo | undefined {
    return this.activeScans.get(cwd)
  }

  clearActiveScan(cwd: string): void {
    const prevRef = this.scanRefs.get(cwd)
    if (prevRef) {
      this.scanRefs.delete(cwd)
      prevRef.release()
    }
    if (this.activeScans.delete(cwd)) {
      this.emit()
    }
  }

  getRunningTask(taskKey: string): RunningTaskHandle | undefined {
    const handle = this.runningTasks.get(taskKey)
    if (!handle) return undefined
    const stillOpen = this.sidebarRight.tabsIn(handle.sessionId).some(t => t.id === handle.tabId)
    if (!stillOpen) {
      this.runningTasks.delete(taskKey)
      return undefined
    }
    return handle
  }

  async fetchConfig(cwd: string): Promise<RunnerConfigPayload> {
    const res = await fetch(`/api/runner/config?cwd=${encodeURIComponent(cwd)}`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    })
    const data = await res.json() as RunnerConfigPayload
    if (!res.ok && !data.error) {
      throw new Error(`HTTP ${res.status}`)
    }
    return data
  }

  async saveRawJson(cwd: string, rawText: string): Promise<RunnerConfigPayload> {
    const res = await fetch('/api/runner/save', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cwd, rawText }),
    })
    const data = await res.json() as RunnerConfigPayload
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    this.notifyUpdated(cwd)
    return data
  }

  async addTask(
    cwd: string,
    task: {
      command: string
      name?: string
      stage?: TaskStage
      description?: string
      workingDir?: string
      openUrl?: string
    },
  ): Promise<RunnerConfigPayload> {
    const res = await fetch('/api/runner/add-task', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cwd, task }),
    })
    const data = await res.json() as RunnerConfigPayload
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    this.notifyUpdated(cwd)
    return data
  }

  async deleteTask(cwd: string, task: QuickBashTask): Promise<RunnerConfigPayload> {
    const res = await fetch('/api/runner/delete-task', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cwd, taskId: task.id, taskName: task.name }),
    })
    const data = await res.json() as RunnerConfigPayload
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    this.notifyUpdated(cwd)
    return data
  }

  openRunnerTab(sessionId: SessionId): void {
    this.sidebarRight.openTabIn(sessionId, 'runner')
  }

  focusScanPane(hostSessionId: SessionId, scanSessionId: SessionId): void {
    const address = `dsh-resource://subagentchat/session/${encodeURIComponent(scanSessionId)}`
    this.sidebarRight.openResourceIn(hostSessionId, address, { preferNewPane: true })
  }

  /**
   * Launch a dedicated side scan/update session in the right sidebar,
   * automatically send the QuickBash-compatible prompt, and let the AI write `.quickbash/update.json`.
   */
  async startAiScan(
    hostSessionId: SessionId,
    cwd: string,
    platform: string,
    mode: 'scan' | 'update',
    sessionTitle: string,
    currentDoc?: QuickBashDocument,
  ): Promise<SessionId> {
    const prevRef = this.scanRefs.get(cwd)
    if (prevRef) {
      this.scanRefs.delete(cwd)
      prevRef.release()
    }
    const scanSessionId = await this.sessions.create({ cwd })
    const baseRevision = currentDoc?.revision ?? 0
    this.activeScans.set(cwd, {
      scanSessionId,
      mode,
      baseRevision,
      startedAt: Date.now(),
    })
    this.emit()

    // Open the scan session right beside the Runner card in a side pane
    this.focusScanPane(hostSessionId, scanSessionId)

    const promptText = mode === 'update' && currentDoc
      ? buildUpdatePrompt(cwd, platform, currentDoc)
      : buildScanPrompt(cwd, platform)

    // Retain the scan session while the scan is active so background execution is never torn down prematurely
    const ref = this.sessions.retain(scanSessionId, { source: 'sidebarRunner', facets: { conversation: true } })
    this.scanRefs.set(cwd, ref)
    try {
      const binding = await ref.ready
      void binding.session.rename(sessionTitle).catch(() => undefined)
      await binding.session.prompt([{ type: 'text', text: promptText }], 'queue')
    }
    catch (err) {
      if (this.scanRefs.get(cwd) === ref) {
        this.scanRefs.delete(cwd)
        ref.release()
      }
      this.activeScans.delete(cwd)
      this.emit()
      throw err
    }

    return scanSessionId
  }

  /**
   * Run a task inside DSH's native right-sidebar Terminal tab.
   */
  async runTaskInTerminal(sessionId: SessionId, task: QuickBashTask, taskKey: string): Promise<void> {
    const beforeIds = new Set(this.sidebarRight.tabsIn(sessionId).map(t => t.id))
    this.sidebarRight.openTabIn(sessionId, 'terminal', { preferNewPane: false })

    const opened = this.sidebarRight.tabsIn(sessionId).find(t => t.kind === 'terminal' && !beforeIds.has(t.id))
    if (!opened) {
      throw new Error('无法打开 DSH 右侧终端标签')
    }

    const handle: RunningTaskHandle = {
      taskKey,
      tabId: opened.id,
      contentId: opened.contentId,
      sessionId,
    }
    this.runningTasks.set(taskKey, handle)
    this.emit()

    const view = this.webTerminals.view(sessionId, opened.id, opened.contentId)
    await this.waitUntilWritable(view, 15_000)

    const shell = view.state.getSnapshot().info?.shell
    const shellName = shell ? `${shell.path} ${shell.name}` : ''
    const cmdLine = buildTerminalCommand(task, shellName)
    view.write(`${cmdLine}\r`, true)
  }

  focusTaskTerminal(taskKey: string): void {
    const handle = this.getRunningTask(taskKey)
    if (!handle) return
    this.sidebarRight.focus(handle.tabId)
  }

  stopTaskTerminal(taskKey: string): void {
    const handle = this.getRunningTask(taskKey)
    if (!handle) return
    const view = this.webTerminals.view(handle.sessionId, handle.tabId, handle.contentId)
    if (view.state.getSnapshot().writable) {
      // Send Ctrl+C to interrupt gracefully inside the terminal
      view.write('\x03', true)
    }
    else {
      // If the terminal tab is not currently mounted/writable, closing the tab terminates its process cleanly
      this.sidebarRight.closeIn(handle.sessionId, handle.tabId)
    }
    this.runningTasks.delete(taskKey)
    this.emit()
  }

  private waitUntilWritable(view: TerminalView, timeoutMs: number): Promise<void> {
    const snap = view.state.getSnapshot()
    if (snap.phase === 'connected' && snap.writable) return Promise.resolve()
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        unsub()
        rejectPromise(new Error('等待终端就绪超时'))
      }, timeoutMs)

      const unsub = view.state.subscribe(() => {
        const next = view.state.getSnapshot()
        if (next.phase === 'connected' && next.writable) {
          clearTimeout(timer)
          unsub()
          // Small settle delay so shell prompt finishes initializing
          setTimeout(() => resolvePromise(), 250)
        }
        else if (next.phase === 'failed' || next.phase === 'closed') {
          clearTimeout(timer)
          unsub()
          rejectPromise(new Error(next.error || '终端启动失败'))
        }
      })
    })
  }
}
