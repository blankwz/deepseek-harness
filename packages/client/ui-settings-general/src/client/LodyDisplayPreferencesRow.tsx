/**
 * Lody-inspired display and terminal preferences inside General Settings:
 * - Conversation wide mode
 * - Terminal font family, size stepper, ligatures toggle, and live terminal preview bar
 */
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  TERMINAL_FONT_PRESETS,
  TERMINAL_FONT_SIZE_MAX,
  TERMINAL_FONT_SIZE_MIN,
  updateLodyPreferences,
  type LodyPreferences,
} from './lody-preferences.ts'
import css from './LodyPreferences.module.css'

export interface LodyDisplayPreferencesInjected {
  hooks: { prefs: ObservableSnapshot<LodyPreferences> }
}

export type LodyDisplayPreferencesProps =
  PropsRuntime<'settings.general.group.display.item'> &
  PropsLocale<'settings'> &
  InjectFace<LodyDisplayPreferencesInjected>

export function LodyDisplayPreferencesRow({ usePrefs, t }: LodyDisplayPreferencesProps) {
  const prefs = usePrefs(value => value)
  const isZh = t('title') === '设置'
  const previewFamily = prefs.terminalFontFamily.trim().length > 0
    ? `"${prefs.terminalFontFamily.trim()}", ui-monospace, SFMono-Regular, monospace`
    : 'var(--ds-font-family-code, ui-monospace, SFMono-Regular, monospace)'

  return (
    <div className={css.stack}>
      <div className={css.row}>
        <div className={css.rowText}>
          <div className={css.title}>{isZh ? '对话宽屏模式' : 'Conversation wide mode'}</div>
          <div className={css.description}>
            {isZh
              ? '放宽对话内容区最大宽度，查看长代码 Diff 与宽表格时减少折行'
              : 'Expand the conversation column width for long code diffs and wide tables'}
          </div>
        </div>
        <Switch
          checked={prefs.conversationWideMode}
          label={isZh ? '对话宽屏模式' : 'Conversation wide mode'}
          onChange={(checked) => { updateLodyPreferences({ conversationWideMode: checked }) }}
        />
      </div>

      <div className={css.row}>
        <div className={css.rowText}>
          <div className={css.title}>{isZh ? '终端字体' : 'Terminal font family'}</div>
          <div className={css.description}>
            {isZh ? '用于内置终端与代码块等宽排版的字体族' : 'Monospace family used by integrated terminal and code blocks'}
          </div>
        </div>
        <div className={css.control}>
          <select
            className={css.select}
            aria-label={isZh ? '终端字体' : 'Terminal font family'}
            value={prefs.terminalFontFamily}
            onChange={(event) => { updateLodyPreferences({ terminalFontFamily: event.target.value }) }}
          >
            {TERMINAL_FONT_PRESETS.map(opt => (
              <option key={opt.value || 'system'} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
      </div>

      <div className={css.row}>
        <div className={css.rowText}>
          <div className={css.title}>{isZh ? '终端字号' : 'Terminal font size'}</div>
          <div className={css.description}>
            {isZh ? `可调范围 ${TERMINAL_FONT_SIZE_MIN}px - ${TERMINAL_FONT_SIZE_MAX}px` : `Range ${TERMINAL_FONT_SIZE_MIN}px - ${TERMINAL_FONT_SIZE_MAX}px`}
          </div>
        </div>
        <div className={css.stepper}>
          <Button
            variant="outline"
            disabled={prefs.terminalFontSize <= TERMINAL_FONT_SIZE_MIN}
            onClick={() => { updateLodyPreferences({ terminalFontSize: prefs.terminalFontSize - 1 }) }}
          >
            -
          </Button>
          <span className={css.stepperValue}>{prefs.terminalFontSize}px</span>
          <Button
            variant="outline"
            disabled={prefs.terminalFontSize >= TERMINAL_FONT_SIZE_MAX}
            onClick={() => { updateLodyPreferences({ terminalFontSize: prefs.terminalFontSize + 1 }) }}
          >
            +
          </Button>
        </div>
      </div>

      <div className={css.row}>
        <div className={css.rowText}>
          <div className={css.title}>{isZh ? '字体连字（Ligatures）' : 'Font ligatures'}</div>
          <div className={css.description}>
            {isZh ? '在支持连字的等宽字体中启用 =>、!==、-> 等编程连字' : 'Render programming ligatures such as =>, !==, and -> when supported'}
          </div>
        </div>
        <Switch
          checked={prefs.fontLigaturesEnabled}
          label={isZh ? '字体连字' : 'Font ligatures'}
          onChange={(checked) => { updateLodyPreferences({ fontLigaturesEnabled: checked }) }}
        />
      </div>

      <div className={css.terminalPreview}>
        <div className={css.terminalBar}>
          <span>{isZh ? '终端实时预览' : 'Terminal live preview'}</span>
          <span>{prefs.terminalFontFamily || 'System Mono'} / {prefs.terminalFontSize}px</span>
        </div>
        <div
          className={css.terminalLine}
          style={{
            fontFamily: previewFamily,
            fontSize: `${String(prefs.terminalFontSize)}px`,
            fontVariantLigatures: prefs.fontLigaturesEnabled ? 'normal' : 'none',
          }}
        >
          <span className={css.terminalPrompt}>$</span>
          <span>git log --oneline -n 3 | grep &quot;=&gt;&quot; !== null</span>
        </div>
      </div>
    </div>
  )
}
