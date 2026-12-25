/**
 * Client-side controller for the LessonDeck right-sidebar navigator:
 * - Queries Host `/api/lessondeck/*` routes (same-origin, remote-SSH friendly)
 * - Dispatches self-contained Standing-on-Giants / Playbook / Tech-Tree prompts directly into the active DSH Session
 * - Opens a DSH right-sidebar terminal running `gh auth login` when GitHub CLI sign-in is needed
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { ClientTerminals, TerminalView } from '@deepseek-ai/dsh-api-terminal-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  DeckTechTreeDetail,
  LessonDeckOverviewPayload,
  LessonDeckPrefs,
} from '../shared/contract.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    sidebarLessonDeck: unknown
  }
}

type SidebarRightService = Context['sidebarRight']

export interface ActionResponse {
  readonly ok: boolean
  readonly error?: string
  readonly rulesCount?: number
  readonly learned?: number
  readonly pulled?: number
  readonly pushed?: number
  readonly code?: string
  readonly prefs?: LessonDeckPrefs
  readonly detail?: DeckTechTreeDetail
}

export class LessonDeckController {
  constructor(
    private readonly sessions: ISessions,
    private readonly sidebarRight: SidebarRightService,
    private readonly webTerminals: ClientTerminals,
  ) {}

  subscribeSessions(listener: () => void): () => void {
    return this.sessions.list.subscribe(listener)
  }

  getCwd(sessionId: SessionId): string | undefined {
    return sessionDirectory(this.sessions, sessionId)
  }

  async fetchOverview(cwd: string | undefined): Promise<LessonDeckOverviewPayload> {
    const qs = cwd ? `?cwd=${encodeURIComponent(cwd)}` : ''
    const res = await fetch(`/api/lessondeck/overview${qs}`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    })
    const data = await res.json() as LessonDeckOverviewPayload
    if (!res.ok && !data.error) {
      throw new Error(`HTTP ${res.status}`)
    }
    return data
  }

  async postAction(action: string, payload: Record<string, unknown> = {}): Promise<ActionResponse> {
    const res = await fetch('/api/lessondeck/action', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...payload }),
    })
    const data = await res.json() as ActionResponse
    if (!res.ok && !data.error) {
      throw new Error(`HTTP ${res.status}`)
    }
    return data
  }

  /**
   * Queue a self-contained prompt directly into the active DSH conversation without copy-pasting.
   * @param sessionId - Active DSH session identifier.
   * @param text - Prompt body to enqueue.
   */
  async sendPromptToSession(sessionId: SessionId, text: string): Promise<void> {
    const trimmed = text.trim()
    if (!trimmed) return
    const ref = this.sessions.retain(sessionId, {
      source: 'sidebarLessonDeck',
      facets: { conversation: true },
    })
    try {
      const binding = await ref.ready
      await binding.session.prompt([{ type: 'text', text: trimmed }], 'queue')
    }
    finally {
      ref.release()
    }
  }

  /**
   * Open a DSH right-sidebar terminal tab and start `gh auth login` interactively.
   * @param sessionId - Active DSH session identifier.
   */
  async openGhLoginTerminal(sessionId: SessionId): Promise<void> {
    const beforeIds = new Set(this.sidebarRight.tabsIn(sessionId).map(t => t.id))
    this.sidebarRight.openTabIn(sessionId, 'terminal', { preferNewPane: false })
    const opened = this.sidebarRight.tabsIn(sessionId).find(t => t.kind === 'terminal' && !beforeIds.has(t.id))
      ?? this.sidebarRight.tabsIn(sessionId).find(t => t.kind === 'terminal')
    if (!opened) return

    const view = this.webTerminals.view(sessionId, opened.id, opened.contentId)
    await this.waitUntilWritable(view, 10_000)
    view.write('gh auth login\r', true)
  }

  private waitUntilWritable(view: TerminalView, timeoutMs: number): Promise<void> {
    const initial = view.state.getSnapshot()
    if (initial.phase === 'connected' && initial.writable) {
      return Promise.resolve()
    }
    return new Promise<void>((resolveWait) => {
      const timer = setTimeout(() => {
        unsub()
        resolveWait()
      }, timeoutMs)
      const unsub = view.state.subscribe(() => {
        const snap = view.state.getSnapshot()
        if (snap.phase === 'connected' && snap.writable) {
          clearTimeout(timer)
          unsub()
          setTimeout(() => { resolveWait() }, 200)
        }
        else if (snap.phase === 'failed' || snap.phase === 'closed') {
          clearTimeout(timer)
          unsub()
          resolveWait()
        }
      })
    })
  }
}
