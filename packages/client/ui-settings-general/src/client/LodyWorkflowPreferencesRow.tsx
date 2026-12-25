/**
 * Lody-inspired workflow preferences inside General Settings -> Interaction:
 * - Queued message behavior & force-interrupt toggle
 * - External editor / terminal path launcher with live preview
 * - Git commit identity (auto vs custom Name / Email) with live preview
 */
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  resolvePathLauncherPreview,
  updateLodyPreferences,
  type GitIdentityMode,
  type LodyPreferences,
  type PathLauncherPreset,
  type QueuedMessageBehavior,
} from './lody-preferences.ts'
import css from './LodyPreferences.module.css'

export interface LodyWorkflowPreferencesInjected {
  hooks: { prefs: ObservableSnapshot<LodyPreferences> }
}

export type LodyWorkflowPreferencesProps =
  PropsRuntime<'settings.general.group.interaction.item'> &
  PropsLocale<'settings'> &
  InjectFace<LodyWorkflowPreferencesInjected>

export function LodyWorkflowPreferencesRow({ usePrefs, t }: LodyWorkflowPreferencesProps) {
  const prefs = usePrefs(value => value)
  const isZh = t('title') === '设置'
  const launcherPreview = resolvePathLauncherPreview(prefs)
  const gitPreview = prefs.gitIdentityMode === 'custom' && (prefs.gitCommitName.trim() || prefs.gitCommitEmail.trim())
    ? `${prefs.gitCommitName.trim() || 'Your Name'} <${prefs.gitCommitEmail.trim() || 'you@example.com'}>`
    : (isZh ? '跟随本机 git config user.name / user.email' : 'Uses host git config user.name / user.email')

  return (
    <div className={css.stack}>
      <div className={css.row}>
        <div className={css.rowText}>
          <div className={css.title}>{isZh ? '排队消息处理策略' : 'Queued message behavior'}</div>
          <div className={css.description}>
            {isZh
              ? 'Agent 正在执行时继续发送消息的处理方式'
              : 'How follow-up messages are handled while an agent turn is running'}
          </div>
        </div>
        <div className={css.control}>
          <select
            className={css.select}
            aria-label={isZh ? '排队消息处理策略' : 'Queued message behavior'}
            value={prefs.queuedMessageBehavior}
            onChange={(event) => {
              updateLodyPreferences({ queuedMessageBehavior: event.target.value as QueuedMessageBehavior })
            }}
          >
            <option value="queue">{isZh ? '按序排队等待' : 'Queue in order'}</option>
            <option value="merge">{isZh ? '合并为下一条指令' : 'Merge into next turn'}</option>
            <option value="interrupt">{isZh ? '立即打断当前轮次' : 'Interrupt current turn'}</option>
          </select>
        </div>
      </div>

      <div className={css.row}>
        <div className={css.rowText}>
          <div className={css.title}>{isZh ? '追问时允许强行打断' : 'Force interrupt on steer'}</div>
          <div className={css.description}>
            {isZh
              ? '发送转向指令时立刻中止正在运行的长耗时工具调用'
              : 'Immediately abort in-flight long tool calls when steering the agent'}
          </div>
        </div>
        <Switch
          checked={prefs.steerForceInterrupt}
          label={isZh ? '追问时允许强行打断' : 'Force interrupt on steer'}
          onChange={(checked) => { updateLodyPreferences({ steerForceInterrupt: checked }) }}
        />
      </div>

      <div className={css.row}>
        <div className={css.rowText}>
          <div className={css.title}>{isZh ? '外部编辑器 / 路径启动器' : 'External path launcher'}</div>
          <div className={css.description}>
            {isZh
              ? '在外部编辑器或终端中打开工作区目录与文件路径'
              : 'Default application or command template used to open workspace paths'}
          </div>
          {prefs.pathLauncher === 'custom' && (
            <div className={css.inlineForm}>
              <input
                type="text"
                className={`${css.input} ${css.mono}`}
                value={prefs.customPathLauncherCmd}
                placeholder='code "{path}"'
                aria-label={isZh ? '自定义启动命令模板' : 'Custom launcher command template'}
                onChange={(event) => { updateLodyPreferences({ customPathLauncherCmd: event.target.value }) }}
              />
            </div>
          )}
          <div className={css.previewCode}>{launcherPreview}</div>
        </div>
        <div className={css.control}>
          <select
            className={css.select}
            aria-label={isZh ? '外部编辑器 / 路径启动器' : 'External path launcher'}
            value={prefs.pathLauncher}
            onChange={(event) => {
              updateLodyPreferences({ pathLauncher: event.target.value as PathLauncherPreset })
            }}
          >
            <option value="vscode">VS Code</option>
            <option value="cursor">Cursor</option>
            <option value="zed">Zed</option>
            <option value="finder">{isZh ? '访达 (Finder)' : 'Finder'}</option>
            <option value="terminal">{isZh ? '系统终端 (Terminal)' : 'Terminal'}</option>
            <option value="custom">{isZh ? '自定义命令模板' : 'Custom template'}</option>
          </select>
        </div>
      </div>

      <div className={css.row}>
        <div className={css.rowText}>
          <div className={css.title}>{isZh ? 'Git 提交身份' : 'Git commit identity'}</div>
          <div className={css.description}>
            {isZh
              ? '控制 Agent 自动提交代码时使用的作者姓名与邮箱'
              : 'Author name and email used when agents create commits'}
          </div>
          {prefs.gitIdentityMode === 'custom' && (
            <div className={css.inlineForm}>
              <input
                type="text"
                className={css.input}
                value={prefs.gitCommitName}
                placeholder={isZh ? '提交者姓名' : 'Commit author name'}
                aria-label={isZh ? '提交者姓名' : 'Commit author name'}
                onChange={(event) => { updateLodyPreferences({ gitCommitName: event.target.value }) }}
              />
              <input
                type="email"
                className={css.input}
                value={prefs.gitCommitEmail}
                placeholder={isZh ? '提交者邮箱' : 'Commit author email'}
                aria-label={isZh ? '提交者邮箱' : 'Commit author email'}
                onChange={(event) => { updateLodyPreferences({ gitCommitEmail: event.target.value }) }}
              />
            </div>
          )}
          <div className={css.previewCode}>{gitPreview}</div>
        </div>
        <div className={css.control}>
          <select
            className={css.select}
            aria-label={isZh ? 'Git 提交身份' : 'Git commit identity'}
            value={prefs.gitIdentityMode}
            onChange={(event) => {
              updateLodyPreferences({ gitIdentityMode: event.target.value as GitIdentityMode })
            }}
          >
            <option value="auto">{isZh ? '跟随系统 Git 配置' : 'Auto (system Git config)'}</option>
            <option value="custom">{isZh ? '自定义作者身份' : 'Custom author identity'}</option>
          </select>
        </div>
      </div>
    </div>
  )
}
