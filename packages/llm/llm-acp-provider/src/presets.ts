/**
 * Built-in ACP provider launch presets modeled after Lody's declarative
 * `builtin-acp-launch.json` registry.
 *
 * @module @deepseek-ai/dsh-llm-acp-provider/presets
 */

/** Built-in ACP provider preset identifier. */
export type BuiltinAcpPresetId = 'claude' | 'codex' | 'kimi' | 'antigravity' | 'dsh' | 'custom'

/** How an ACP provider process is launched. */
export type AcpLaunchKind = 'native-acp-cli' | 'adapter-cli' | 'custom-command'

/** Declarative launch specification for a built-in ACP provider preset. */
export interface BuiltinAcpPreset {
  readonly presetId: BuiltinAcpPresetId
  readonly displayName: string
  readonly kind: AcpLaunchKind
  readonly defaultCommand: string
  readonly defaultArgs: readonly string[]
  readonly staticEnv: Readonly<Record<string, string>>
  readonly fallbackModelId: string
  readonly fallbackModelName: string
}

/** Built-in ACP provider launch table. */
export const BUILTIN_ACP_PRESETS: Readonly<Record<BuiltinAcpPresetId, BuiltinAcpPreset>> = {
  claude: {
    presetId: 'claude',
    displayName: 'Claude Code (ACP)',
    kind: 'adapter-cli',
    defaultCommand: 'claude-acp',
    defaultArgs: [],
    staticEnv: {},
    fallbackModelId: 'claude-sonnet-4-6',
    fallbackModelName: 'Claude Sonnet 4.6',
  },
  codex: {
    presetId: 'codex',
    displayName: 'Codex (ACP)',
    kind: 'adapter-cli',
    defaultCommand: 'codex-acp',
    defaultArgs: ['-c', 'shell_environment_policy.ignore_default_excludes=true'],
    staticEnv: {},
    fallbackModelId: 'gpt-5.4',
    fallbackModelName: 'GPT-5.4',
  },
  kimi: {
    presetId: 'kimi',
    displayName: 'Kimi Code (ACP)',
    kind: 'native-acp-cli',
    defaultCommand: 'kimi',
    defaultArgs: ['acp'],
    staticEnv: { KIMI_CODE_NO_AUTO_UPDATE: '1' },
    fallbackModelId: 'kimi-k2.5',
    fallbackModelName: 'Kimi K2.5',
  },
  antigravity: {
    presetId: 'antigravity',
    displayName: 'Antigravity (ACP)',
    kind: 'native-acp-cli',
    defaultCommand: 'antigravity',
    defaultArgs: ['acp', '--process-per-session', '--disable-telemetry'],
    staticEnv: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
    fallbackModelId: 'antigravity-default',
    fallbackModelName: 'Antigravity Default',
  },
  dsh: {
    presetId: 'dsh',
    displayName: 'DSH Local (ACP)',
    kind: 'native-acp-cli',
    defaultCommand: 'dsh',
    defaultArgs: ['--profile', 'acp'],
    staticEnv: {},
    fallbackModelId: 'deepseek-v4-pro',
    fallbackModelName: 'DeepSeek V4 Pro',
  },
  custom: {
    presetId: 'custom',
    displayName: 'Custom ACP',
    kind: 'custom-command',
    defaultCommand: '',
    defaultArgs: [],
    staticEnv: {},
    fallbackModelId: 'default',
    fallbackModelName: 'Default Model',
  },
}
