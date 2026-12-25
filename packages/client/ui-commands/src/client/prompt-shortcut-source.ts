/**
 * Lody-inspired '/' Prompt Shortcuts source for `ctx.inputTriggers`.
 * Reads user-configured `/command` shortcuts persisted by Settings -> Prompt Shortcuts
 * (`dsh:prompt-shortcuts:v1`), ranks candidates by fuzzy match quality, and expands the
 * chosen shortcut directly into composer text.
 */
import type {
  CandidateRequest,
  InputTriggerCandidate,
  InputTriggerPick,
  InputTriggerSource,
  PickOutcome,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'

export const PROMPT_SHORTCUTS_STORAGE_KEY = 'dsh:prompt-shortcuts:v1'

export interface StoredPromptShortcut {
  readonly id: string
  readonly command: string
  readonly title: string
  readonly prompt: string
  readonly scope: 'global' | 'workspace'
}

export const FALLBACK_PROMPT_SHORTCUTS: readonly StoredPromptShortcut[] = [
  {
    id: 'builtin-review',
    command: 'review',
    title: 'Code Review',
    prompt: 'Review the current git diff for bugs, edge cases, type safety, and security issues. List concrete fixes by severity.',
    scope: 'global',
  },
  {
    id: 'builtin-explain',
    command: 'explain',
    title: 'Explain Architecture',
    prompt: 'Explain the architecture, key data flow, and entry points of the current module concisely.',
    scope: 'global',
  },
  {
    id: 'builtin-tests',
    command: 'fix-tests',
    title: 'Run & Fix Tests',
    prompt: 'Run the relevant test suite, diagnose any failures, apply minimal targeted fixes, and re-run until green.',
    scope: 'workspace',
  },
]

/** Read stored prompt shortcuts from localStorage (falling back cleanly to built-in starters). */
export function readPromptShortcutsFromStorage(): readonly StoredPromptShortcut[] {
  try {
    const raw = globalThis.localStorage?.getItem(PROMPT_SHORTCUTS_STORAGE_KEY)
    if (raw === null || raw === undefined) return FALLBACK_PROMPT_SHORTCUTS
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return FALLBACK_PROMPT_SHORTCUTS
    const valid: StoredPromptShortcut[] = []
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) continue
      const rec = entry as Record<string, unknown>
      const command = typeof rec.command === 'string' ? rec.command.trim().replace(/^\/+/, '') : ''
      const prompt = typeof rec.prompt === 'string' ? rec.prompt.trim() : ''
      if (command.length === 0 || prompt.length === 0) continue
      valid.push({
        id: typeof rec.id === 'string' && rec.id.trim().length > 0 ? rec.id : `shortcut-${command}`,
        command,
        title: typeof rec.title === 'string' && rec.title.trim().length > 0 ? rec.title.trim() : command,
        prompt,
        scope: rec.scope === 'workspace' ? 'workspace' : 'global',
      })
    }
    return valid
  } catch {
    return FALLBACK_PROMPT_SHORTCUTS
  }
}

/**
 * Score a prompt shortcut against a user query for deterministic ranking.
 * Higher score wins; -1 means no match.
 */
export function scorePromptShortcut(item: StoredPromptShortcut, rawQuery: string): number {
  const query = rawQuery.trim().toLowerCase()
  if (query.length === 0) return item.scope === 'workspace' ? 20 : 10
  const cmd = item.command.toLowerCase()
  const title = item.title.toLowerCase()
  if (cmd === query) return 100
  if (cmd.startsWith(query)) return 80
  if (title.startsWith(query)) return 60
  if (cmd.includes(query)) return 45
  if (title.includes(query)) return 30
  // Subsequence fuzzy match on command name
  let qi = 0
  for (let i = 0; i < cmd.length && qi < query.length; i += 1) {
    if (cmd[i] === query[qi]) qi += 1
  }
  return qi === query.length ? 20 : -1
}

/**
 * Build an `InputTriggerSource` registering `/command` prompt shortcuts into `ctx.inputTriggers`.
 * @param readShortcuts - injectable reader for tests (defaults to localStorage reader).
 * @param sectionLabel - localized section heading resolver.
 */
export function createPromptShortcutTriggerSource(
  readShortcuts: () => readonly StoredPromptShortcut[] = readPromptShortcutsFromStorage,
  sectionLabel: () => string = () => 'Prompt Shortcuts',
): InputTriggerSource {
  const resolveByCommand = (name: string): StoredPromptShortcut | undefined => {
    const normalized = name.trim().replace(/^\/+/, '').toLowerCase()
    return readShortcuts().find(item => item.command.toLowerCase() === normalized)
  }

  return {
    trigger: '/',
    name: 'prompt-shortcuts',
    candidates: async (_session, req: CandidateRequest): Promise<readonly InputTriggerCandidate[]> => {
      const items = readShortcuts()
      const scored = items
        .map(item => ({ item, score: scorePromptShortcut(item, req.query) }))
        .filter(entry => entry.score >= 0)
        .sort((a, b) => b.score - a.score || a.item.command.localeCompare(b.item.command))
      const section = sectionLabel()
      return scored.map(({ item }) => ({
        name: item.command,
        label: item.title,
        description: item.prompt.length > 96 ? `${item.prompt.slice(0, 93)}...` : item.prompt,
        hint: item.scope === 'workspace' ? 'Workspace' : 'Global',
        section,
        value: item.prompt,
      }))
    },
    onPick: (pick: InputTriggerPick): PickOutcome => {
      const text = pick.candidate.value ?? resolveByCommand(pick.candidate.name)?.prompt
      if (text === undefined || text.length === 0) return undefined
      return { text }
    },
  }
}
