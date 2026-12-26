/**
 * Client-side preferences store inspired by Lody's Settings architecture:
 * - Display & terminal preferences (wide mode, terminal font/size/ligatures)
 * - Workflow preferences (queued message behavior, force interrupt, path launchers, Git identity)
 * - Prompt shortcuts CRUD
 * - ACP external provider visual configuration & YAML builder
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'

export type QueuedMessageBehavior = 'queue' | 'merge' | 'interrupt'
export type PathLauncherPreset = 'vscode' | 'cursor' | 'zed' | 'finder' | 'terminal' | 'custom'
export type GitIdentityMode = 'auto' | 'custom'
export type AcpPresetId =
  | 'claude'
  | 'codex'
  | 'kimi'
  | 'minimax-code'
  | 'grok'
  | 'pi'
  | 'devin'
  | 'antigravity'
  | 'dsh'
  | 'custom'
export type AcpPermissionMode = 'reject' | 'allow'

export interface LodyPreferences {
  readonly conversationWideMode: boolean
  readonly terminalFontFamily: string
  readonly terminalFontSize: number
  readonly fontLigaturesEnabled: boolean
  readonly queuedMessageBehavior: QueuedMessageBehavior
  readonly steerForceInterrupt: boolean
  readonly pathLauncher: PathLauncherPreset
  readonly customPathLauncherCmd: string
  readonly gitIdentityMode: GitIdentityMode
  readonly gitCommitName: string
  readonly gitCommitEmail: string
}

export interface PromptShortcutItem {
  readonly id: string
  readonly command: string
  readonly title: string
  readonly prompt: string
  readonly scope: 'global' | 'workspace'
}

export interface AcpProviderUiEntry {
  readonly providerId: string
  readonly enabled: boolean
  readonly preset: AcpPresetId
  readonly displayName: string
  readonly command: string
  readonly args: string
  readonly permission: AcpPermissionMode
  readonly probePerModelOptions: boolean
  readonly fallbackModels: string
}

export const LODY_PREFS_STORAGE_KEY = 'dsh:lody-preferences:v1'
export const PROMPT_SHORTCUTS_STORAGE_KEY = 'dsh:prompt-shortcuts:v1'
export const ACP_PROVIDERS_STORAGE_KEY = 'dsh:acp-providers-draft:v1'

export const TERMINAL_FONT_SIZE_MIN = 11
export const TERMINAL_FONT_SIZE_MAX = 20

export const TERMINAL_FONT_PRESETS: readonly { readonly value: string; readonly label: string }[] = [
  { value: '', label: 'System Monospace' },
  { value: 'JetBrains Mono', label: 'JetBrains Mono' },
  { value: 'Fira Code', label: 'Fira Code' },
  { value: 'SF Mono', label: 'SF Mono' },
  { value: 'Menlo', label: 'Menlo' },
  { value: 'Cascadia Code', label: 'Cascadia Code' },
  { value: 'Consolas', label: 'Consolas' },
]

export const PATH_LAUNCHER_COMMANDS: Readonly<Record<Exclude<PathLauncherPreset, 'custom'>, string>> = {
  vscode: 'code "{path}"',
  cursor: 'cursor "{path}"',
  zed: 'zed "{path}"',
  finder: 'open "{path}"',
  terminal: 'open -a Terminal "{path}"',
}

export const ACP_UI_PRESET_DEFAULTS: Readonly<Record<AcpPresetId, {
  readonly displayName: string
  readonly command: string
  readonly args: string
  readonly fallbackModels: string
}>> = {
  claude: {
    displayName: 'Claude Code (ACP)',
    command: 'claude-acp',
    args: '',
    fallbackModels: 'claude-sonnet-4-6',
  },
  codex: {
    displayName: 'Codex (ACP)',
    command: 'codex-acp',
    args: '-c shell_environment_policy.ignore_default_excludes=true',
    fallbackModels: 'gpt-5.4',
  },
  kimi: {
    displayName: 'Kimi Code (ACP)',
    command: 'kimi',
    args: 'acp',
    fallbackModels: 'kimi-k2.5',
  },
  'minimax-code': {
    displayName: 'MiniMax Code (ACP)',
    command: 'minimax-code',
    args: 'acp',
    fallbackModels: 'minimax-m2',
  },
  grok: {
    displayName: 'Grok CLI (ACP)',
    command: 'grok-acp',
    args: '',
    fallbackModels: 'grok-4',
  },
  pi: {
    displayName: 'Pi Coding Agent (ACP)',
    command: 'pi',
    args: 'acp',
    fallbackModels: 'pi-default',
  },
  devin: {
    displayName: 'Devin CLI (ACP)',
    command: 'devin-acp',
    args: '',
    fallbackModels: 'devin-default',
  },
  antigravity: {
    displayName: 'Antigravity (ACP)',
    command: 'antigravity-acp',
    args: '',
    fallbackModels: 'gemini-2.5-pro',
  },
  dsh: {
    displayName: 'DSH Agent (ACP)',
    command: 'dsh',
    args: 'acp',
    fallbackModels: 'deepseek-reasoner',
  },
  custom: {
    displayName: 'Custom ACP Agent',
    command: '',
    args: '',
    fallbackModels: 'default',
  },
}

export const DEFAULT_LODY_PREFERENCES: LodyPreferences = {
  conversationWideMode: false,
  terminalFontFamily: '',
  terminalFontSize: 13,
  fontLigaturesEnabled: true,
  queuedMessageBehavior: 'queue',
  steerForceInterrupt: false,
  pathLauncher: 'vscode',
  customPathLauncherCmd: 'code "{path}"',
  gitIdentityMode: 'auto',
  gitCommitName: '',
  gitCommitEmail: '',
}

export const DEFAULT_PROMPT_SHORTCUTS: readonly PromptShortcutItem[] = [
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

export function clampTerminalFontSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_LODY_PREFERENCES.terminalFontSize
  return Math.max(TERMINAL_FONT_SIZE_MIN, Math.min(TERMINAL_FONT_SIZE_MAX, Math.round(size)))
}

export function normalizeLodyPreferences(raw: unknown): LodyPreferences {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_LODY_PREFERENCES
  const rec = raw as Record<string, unknown>
  const queued = rec.queuedMessageBehavior
  const launcher = rec.pathLauncher
  const gitMode = rec.gitIdentityMode
  return {
    conversationWideMode: typeof rec.conversationWideMode === 'boolean' ? rec.conversationWideMode : DEFAULT_LODY_PREFERENCES.conversationWideMode,
    terminalFontFamily: typeof rec.terminalFontFamily === 'string' ? rec.terminalFontFamily : DEFAULT_LODY_PREFERENCES.terminalFontFamily,
    terminalFontSize: typeof rec.terminalFontSize === 'number' ? clampTerminalFontSize(rec.terminalFontSize) : DEFAULT_LODY_PREFERENCES.terminalFontSize,
    fontLigaturesEnabled: typeof rec.fontLigaturesEnabled === 'boolean' ? rec.fontLigaturesEnabled : DEFAULT_LODY_PREFERENCES.fontLigaturesEnabled,
    queuedMessageBehavior: queued === 'queue' || queued === 'merge' || queued === 'interrupt' ? queued : DEFAULT_LODY_PREFERENCES.queuedMessageBehavior,
    steerForceInterrupt: typeof rec.steerForceInterrupt === 'boolean' ? rec.steerForceInterrupt : DEFAULT_LODY_PREFERENCES.steerForceInterrupt,
    pathLauncher: launcher === 'vscode' || launcher === 'cursor' || launcher === 'zed' || launcher === 'finder' || launcher === 'terminal' || launcher === 'custom'
      ? launcher
      : DEFAULT_LODY_PREFERENCES.pathLauncher,
    customPathLauncherCmd: typeof rec.customPathLauncherCmd === 'string' && rec.customPathLauncherCmd.trim().length > 0
      ? rec.customPathLauncherCmd
      : DEFAULT_LODY_PREFERENCES.customPathLauncherCmd,
    gitIdentityMode: gitMode === 'auto' || gitMode === 'custom' ? gitMode : DEFAULT_LODY_PREFERENCES.gitIdentityMode,
    gitCommitName: typeof rec.gitCommitName === 'string' ? rec.gitCommitName : '',
    gitCommitEmail: typeof rec.gitCommitEmail === 'string' ? rec.gitCommitEmail : '',
  }
}

export function resolvePathLauncherPreview(prefs: Pick<LodyPreferences, 'pathLauncher' | 'customPathLauncherCmd'>, samplePath = '~/code/dsh'): string {
  const template = prefs.pathLauncher === 'custom'
    ? prefs.customPathLauncherCmd
    : PATH_LAUNCHER_COMMANDS[prefs.pathLauncher]
  return template.includes('{path}') ? template.replaceAll('{path}', samplePath) : `${template} "${samplePath}"`
}

export function applyLodyPreferencesToDom(prefs: LodyPreferences, doc: Document | undefined = typeof document === 'undefined' ? undefined : document): void {
  if (doc === undefined) return
  const root = doc.documentElement
  if (prefs.conversationWideMode) root.dataset.dshWideMode = 'true'
  else delete root.dataset.dshWideMode
  root.style.setProperty('--dsh-terminal-font-size', `${String(prefs.terminalFontSize)}px`)
  root.style.setProperty(
    '--dsh-terminal-font-family',
    prefs.terminalFontFamily.trim().length > 0
      ? `"${prefs.terminalFontFamily.trim()}", var(--ds-font-family-code, ui-monospace, monospace)`
      : 'var(--ds-font-family-code, ui-monospace, monospace)',
  )
  root.dataset.dshFontLigatures = prefs.fontLigaturesEnabled ? 'on' : 'off'
  root.dataset.dshQueuedBehavior = prefs.queuedMessageBehavior
  root.dataset.dshSteerForceInterrupt = prefs.steerForceInterrupt ? 'true' : 'false'
}

function readStorageJson<T>(key: string, fallback: T): T {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (raw === null || raw === undefined) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeStorageJson(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

const initialPrefs = normalizeLodyPreferences(readStorageJson(LODY_PREFS_STORAGE_KEY, DEFAULT_LODY_PREFERENCES))
applyLodyPreferencesToDom(initialPrefs)

export const lodyPreferencesStore = createSnapshotStore<LodyPreferences>(initialPrefs)

export function updateLodyPreferences(patch: Partial<LodyPreferences>): LodyPreferences {
  const next = normalizeLodyPreferences({ ...lodyPreferencesStore.getSnapshot(), ...patch })
  lodyPreferencesStore.set(next)
  writeStorageJson(LODY_PREFS_STORAGE_KEY, next)
  applyLodyPreferencesToDom(next)
  return next
}

export function normalizePromptShortcuts(raw: unknown): readonly PromptShortcutItem[] {
  if (!Array.isArray(raw)) return DEFAULT_PROMPT_SHORTCUTS
  const items: PromptShortcutItem[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const rec = item as Record<string, unknown>
    const command = typeof rec.command === 'string' ? rec.command.trim().replace(/^\/+/, '') : ''
    const prompt = typeof rec.prompt === 'string' ? rec.prompt.trim() : ''
    if (command.length === 0 || prompt.length === 0) continue
    items.push({
      id: typeof rec.id === 'string' && rec.id.length > 0 ? rec.id : `sc-${command}`,
      command,
      title: typeof rec.title === 'string' && rec.title.trim().length > 0 ? rec.title.trim() : command,
      prompt,
      scope: rec.scope === 'workspace' ? 'workspace' : 'global',
    })
  }
  return items
}

export const promptShortcutsStore = createSnapshotStore<readonly PromptShortcutItem[]>(
  normalizePromptShortcuts(readStorageJson(PROMPT_SHORTCUTS_STORAGE_KEY, DEFAULT_PROMPT_SHORTCUTS)),
)

export function upsertPromptShortcut(item: Omit<PromptShortcutItem, 'id'> & { readonly id?: string }): readonly PromptShortcutItem[] {
  const command = item.command.trim().replace(/^\/+/, '')
  const prompt = item.prompt.trim()
  if (command.length === 0 || prompt.length === 0) return promptShortcutsStore.getSnapshot()
  const id = item.id ?? `sc-${Date.now().toString(36)}`
  const normalized: PromptShortcutItem = {
    id,
    command,
    title: item.title.trim() || command,
    prompt,
    scope: item.scope,
  }
  const current = promptShortcutsStore.getSnapshot()
  const exists = current.some(entry => entry.id === id)
  const next = exists
    ? current.map(entry => (entry.id === id ? normalized : entry))
    : [...current, normalized]
  promptShortcutsStore.set(next)
  writeStorageJson(PROMPT_SHORTCUTS_STORAGE_KEY, next)
  return next
}

export function removePromptShortcut(id: string): readonly PromptShortcutItem[] {
  const next = promptShortcutsStore.getSnapshot().filter(entry => entry.id !== id)
  promptShortcutsStore.set(next)
  writeStorageJson(PROMPT_SHORTCUTS_STORAGE_KEY, next)
  return next
}

export function splitShellArgs(raw: string): string[] {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return []
  return trimmed.split(/\s+/).filter(Boolean)
}

export function buildAcpProvidersConfigObject(entries: readonly AcpProviderUiEntry[]): Record<string, Record<string, unknown>> {
  const providers: Record<string, Record<string, unknown>> = {}
  for (const entry of entries) {
    const id = entry.providerId.trim()
    if (id.length === 0) continue
    const args = splitShellArgs(entry.args)
    const fallbackModels = entry.fallbackModels
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    providers[id] = {
      enabled: entry.enabled,
      preset: entry.preset,
      displayName: entry.displayName.trim() || ACP_UI_PRESET_DEFAULTS[entry.preset].displayName,
      ...(entry.command.trim().length > 0 ? { command: entry.command.trim() } : {}),
      ...(args.length > 0 ? { args } : {}),
      permission: entry.permission,
      probePerModelOptions: entry.probePerModelOptions,
      ...(fallbackModels.length > 0 ? { fallbackModels } : {}),
    }
  }
  return providers
}

export function buildAcpProvidersYaml(entries: readonly AcpProviderUiEntry[]): string {
  const lines = [
    'llm-acp-provider:',
    '  enabled: true',
    '  maxConcurrentStarts: 2',
    '  providers:',
  ]
  for (const entry of entries) {
    const id = entry.providerId.trim()
    if (id.length === 0) continue
    lines.push(`    ${id}:`)
    lines.push(`      enabled: ${entry.enabled ? 'true' : 'false'}`)
    lines.push(`      preset: ${entry.preset}`)
    lines.push(`      displayName: ${JSON.stringify(entry.displayName.trim() || ACP_UI_PRESET_DEFAULTS[entry.preset].displayName)}`)
    if (entry.command.trim().length > 0) {
      lines.push(`      command: ${JSON.stringify(entry.command.trim())}`)
    }
    const args = splitShellArgs(entry.args)
    if (args.length > 0) {
      lines.push(`      args: [${args.map(arg => JSON.stringify(arg)).join(', ')}]`)
    }
    lines.push(`      permission: ${entry.permission}`)
    lines.push(`      probePerModelOptions: ${entry.probePerModelOptions ? 'true' : 'false'}`)
    const fallbackModels = entry.fallbackModels.split(',').map(s => s.trim()).filter(Boolean)
    if (fallbackModels.length > 0) {
      lines.push(`      fallbackModels: [${fallbackModels.map(m => JSON.stringify(m)).join(', ')}]`)
    }
  }
  return lines.join('\n')
}

export function readStoredAcpProviders(): readonly AcpProviderUiEntry[] {
  const saved = readStorageJson<unknown>(ACP_PROVIDERS_STORAGE_KEY, [])
  if (!Array.isArray(saved)) return []
  return saved.filter((item): item is AcpProviderUiEntry => (
    typeof item === 'object' && item !== null && typeof (item as AcpProviderUiEntry).providerId === 'string'
  ))
}

export function saveStoredAcpProviders(entries: readonly AcpProviderUiEntry[]): void {
  writeStorageJson(ACP_PROVIDERS_STORAGE_KEY, entries)
}
