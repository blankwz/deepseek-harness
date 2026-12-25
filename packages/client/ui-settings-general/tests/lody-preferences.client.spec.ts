import { describe, expect, it } from 'vitest'
import {
  ACP_UI_PRESET_DEFAULTS,
  DEFAULT_LODY_PREFERENCES,
  TERMINAL_FONT_SIZE_MAX,
  TERMINAL_FONT_SIZE_MIN,
  applyLodyPreferencesToDom,
  buildAcpProvidersConfigObject,
  buildAcpProvidersYaml,
  clampTerminalFontSize,
  normalizeLodyPreferences,
  promptShortcutsStore,
  removePromptShortcut,
  resolvePathLauncherPreview,
  updateLodyPreferences,
  upsertPromptShortcut,
  type AcpProviderUiEntry,
} from '../src/client/lody-preferences.ts'

describe('lody-preferences', () => {
  it('clamps terminal font size and normalizes invalid raw preferences', () => {
    expect(clampTerminalFontSize(4)).toBe(TERMINAL_FONT_SIZE_MIN)
    expect(clampTerminalFontSize(99)).toBe(TERMINAL_FONT_SIZE_MAX)
    expect(clampTerminalFontSize(Number.NaN)).toBe(DEFAULT_LODY_PREFERENCES.terminalFontSize)

    const normalized = normalizeLodyPreferences({
      conversationWideMode: true,
      terminalFontFamily: 'JetBrains Mono',
      terminalFontSize: 28,
      fontLigaturesEnabled: false,
      queuedMessageBehavior: 'unknown',
      steerForceInterrupt: true,
      pathLauncher: 'invalid',
      customPathLauncherCmd: '   ',
      gitIdentityMode: 'custom',
      gitCommitName: 'Alice',
      gitCommitEmail: 'alice@example.com',
    })

    expect(normalized.conversationWideMode).toBe(true)
    expect(normalized.terminalFontFamily).toBe('JetBrains Mono')
    expect(normalized.terminalFontSize).toBe(TERMINAL_FONT_SIZE_MAX)
    expect(normalized.fontLigaturesEnabled).toBe(false)
    expect(normalized.queuedMessageBehavior).toBe('queue')
    expect(normalized.steerForceInterrupt).toBe(true)
    expect(normalized.pathLauncher).toBe('vscode')
    expect(normalized.customPathLauncherCmd).toBe(DEFAULT_LODY_PREFERENCES.customPathLauncherCmd)
    expect(normalized.gitIdentityMode).toBe('custom')
    expect(normalized.gitCommitName).toBe('Alice')
    expect(normalized.gitCommitEmail).toBe('alice@example.com')
  })

  it('applies wide mode, terminal font vars, and workflow attrs to documentElement', () => {
    const dataset: Record<string, string | undefined> = {}
    const styles = new Map<string, string>()
    const mockDoc = {
      documentElement: {
        dataset,
        style: {
          setProperty: (key: string, value: string) => { styles.set(key, value) },
          getPropertyValue: (key: string) => styles.get(key) ?? '',
        },
      },
    } as unknown as Document

    const updated = updateLodyPreferences({
      conversationWideMode: true,
      terminalFontFamily: 'Fira Code',
      terminalFontSize: 15,
      fontLigaturesEnabled: false,
      queuedMessageBehavior: 'merge',
      steerForceInterrupt: true,
    })

    applyLodyPreferencesToDom(updated, mockDoc)
    expect(dataset.dshWideMode).toBe('true')
    expect(styles.get('--dsh-terminal-font-size')).toBe('15px')
    expect(styles.get('--dsh-terminal-font-family')).toContain('Fira Code')
    expect(dataset.dshFontLigatures).toBe('off')
    expect(dataset.dshQueuedBehavior).toBe('merge')
    expect(dataset.dshSteerForceInterrupt).toBe('true')

    const reset = updateLodyPreferences({ conversationWideMode: false })
    applyLodyPreferencesToDom(reset, mockDoc)
    expect(dataset.dshWideMode).toBeUndefined()
  })

  it('renders path launcher preview for built-in and custom commands', () => {
    expect(resolvePathLauncherPreview({
      pathLauncher: 'cursor',
      customPathLauncherCmd: 'code "{path}"',
    }, '/tmp/repo')).toBe('cursor "/tmp/repo"')

    expect(resolvePathLauncherPreview({
      pathLauncher: 'custom',
      customPathLauncherCmd: 'nvim --cmd "cd {path}"',
    }, '/tmp/repo')).toBe('nvim --cmd "cd /tmp/repo"')

    expect(resolvePathLauncherPreview({
      pathLauncher: 'custom',
      customPathLauncherCmd: 'subl',
    }, '/tmp/repo')).toBe('subl "/tmp/repo"')
  })

  it('creates, updates, and removes prompt shortcuts cleanly', () => {
    const initialCount = promptShortcutsStore.getSnapshot().length
    const afterAdd = upsertPromptShortcut({
      command: '/perf-audit',
      title: 'Performance Audit',
      prompt: 'Inspect hot loops and allocations.',
      scope: 'workspace',
    })
    const created = afterAdd.find(item => item.command === 'perf-audit')
    expect(created).toBeDefined()
    expect(afterAdd.length).toBe(initialCount + 1)

    const afterEdit = upsertPromptShortcut({
      id: created!.id,
      command: 'perf-audit',
      title: 'Perf Audit v2',
      prompt: 'Profile CPU and memory.',
      scope: 'global',
    })
    expect(afterEdit.find(item => item.id === created!.id)?.title).toBe('Perf Audit v2')
    expect(afterEdit.find(item => item.id === created!.id)?.scope).toBe('global')

    const afterDelete = removePromptShortcut(created!.id)
    expect(afterDelete.some(item => item.id === created!.id)).toBe(false)
  })

  it('builds structured ACP provider config object and YAML export', () => {
    const entries: readonly AcpProviderUiEntry[] = [
      {
        providerId: 'acp-codex',
        enabled: true,
        preset: 'codex',
        displayName: ACP_UI_PRESET_DEFAULTS.codex.displayName,
        command: ACP_UI_PRESET_DEFAULTS.codex.command,
        args: ACP_UI_PRESET_DEFAULTS.codex.args,
        permission: 'reject',
        probePerModelOptions: true,
        fallbackModels: 'gpt-5.4, gpt-5.3-codex',
      },
      {
        providerId: 'acp-disabled',
        enabled: false,
        preset: 'claude',
        displayName: 'Disabled Claude',
        command: 'claude-acp',
        args: '',
        permission: 'allow',
        probePerModelOptions: false,
        fallbackModels: 'claude-sonnet-4-6',
      },
    ]

    const configObj = buildAcpProvidersConfigObject(entries)
    expect(Object.keys(configObj)).toEqual(['acp-codex', 'acp-disabled'])
    expect(configObj['acp-codex']?.preset).toBe('codex')
    expect(configObj['acp-codex']?.probePerModelOptions).toBe(true)
    expect(configObj['acp-codex']?.fallbackModels).toEqual(['gpt-5.4', 'gpt-5.3-codex'])

    const yaml = buildAcpProvidersYaml(entries)
    expect(yaml).toContain('llm-acp-provider:')
    expect(yaml).toContain('acp-codex:')
    expect(yaml).toContain('preset: codex')
    expect(yaml).toContain('probePerModelOptions: true')
  })
})
