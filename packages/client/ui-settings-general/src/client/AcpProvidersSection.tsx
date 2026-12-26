/**
 * Visual ACP External Provider controller settings page.
 * Configures `@deepseek-ai/dsh-llm-acp-provider` presets (Claude, Codex, Kimi,
 * Antigravity, DSH, Custom), writes live settings to the host when available,
 * and supports one-click YAML export.
 */
import { useCallback, useState } from 'react'
import { Button, Switch, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  ACP_UI_PRESET_DEFAULTS,
  buildAcpProvidersConfigObject,
  buildAcpProvidersYaml,
  readStoredAcpProviders,
  saveStoredAcpProviders,
  type AcpPermissionMode,
  type AcpPresetId,
  type AcpProviderUiEntry,
} from './lody-preferences.ts'
import css from './LodyPreferences.module.css'

export interface AcpProvidersSectionInjected {
  saveToHost?: (providers: Record<string, Record<string, unknown>>) => Promise<{ ok: boolean; message?: string }>
}

export type AcpProvidersSectionProps =
  PropsRuntime<'settings.section'> &
  PropsLocale<'settings'> &
  InjectFace<AcpProvidersSectionInjected>

const PRESET_ORDER: readonly AcpPresetId[] = [
  'claude',
  'codex',
  'kimi',
  'minimax-code',
  'grok',
  'pi',
  'devin',
  'antigravity',
  'dsh',
  'custom',
]

export function AcpProvidersSection({ saveToHost, t }: AcpProvidersSectionProps) {
  const isZh = t('title') === '设置'
  const [entries, setEntries] = useState<readonly AcpProviderUiEntry[]>(() => readStoredAcpProviders())
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const commitEntries = useCallback((next: readonly AcpProviderUiEntry[]): void => {
    setEntries(next)
    saveStoredAcpProviders(next)
  }, [])

  const addPreset = useCallback((preset: AcpPresetId): void => {
    const meta = ACP_UI_PRESET_DEFAULTS[preset]
    const baseId = preset === 'custom' ? 'acp-custom' : `acp-${preset}`
    let providerId = baseId
    let suffix = 2
    while (entries.some(item => item.providerId === providerId)) {
      providerId = `${baseId}-${String(suffix)}`
      suffix += 1
    }
    commitEntries([
      ...entries,
      {
        providerId,
        enabled: true,
        preset,
        displayName: meta.displayName,
        command: meta.command,
        args: meta.args,
        permission: 'reject',
        probePerModelOptions: false,
        fallbackModels: meta.fallbackModels,
      },
    ])
    setStatus(null)
  }, [entries, commitEntries])

  const updateEntry = useCallback((index: number, patch: Partial<AcpProviderUiEntry>): void => {
    commitEntries(entries.map((item, idx) => (idx === index ? { ...item, ...patch } : item)))
    setStatus(null)
  }, [entries, commitEntries])

  const removeEntry = useCallback((index: number): void => {
    commitEntries(entries.filter((_, idx) => idx !== index))
    setStatus(null)
  }, [entries, commitEntries])

  const handleCopyYaml = useCallback((): void => {
    const yaml = buildAcpProvidersYaml(entries)
    void writeClipboard(yaml).then((ok) => {
      setStatus(ok
        ? { kind: 'ok', text: isZh ? '已复制 llm-acp-provider YAML 配置' : 'Copied llm-acp-provider YAML' }
        : { kind: 'err', text: isZh ? '复制失败，请手动复制' : 'Copy failed' })
    })
  }, [entries, isZh])

  const handleSaveHost = useCallback((): void => {
    if (saveToHost === undefined) return
    setSaving(true)
    setStatus(null)
    const payload = buildAcpProvidersConfigObject(entries)
    void saveToHost(payload)
      .then((res) => {
        if (res.ok) {
          setStatus({ kind: 'ok', text: isZh ? '已写入宿主 llm-acp-provider 配置并生效' : 'Saved to host llm-acp-provider settings' })
        } else {
          setStatus({ kind: 'err', text: res.message ?? (isZh ? '保存失败' : 'Failed to save') })
        }
      })
      .catch((err: unknown) => {
        setStatus({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
      })
      .finally(() => { setSaving(false) })
  }, [entries, isZh, saveToHost])

  return (
    <div className={css.sectionPage}>
      <div className={css.sectionHeader}>
        <div className={css.sectionHeading}>
          <h2 className={css.sectionTitle}>{isZh ? 'ACP 外部供应商' : 'ACP External Providers'}</h2>
          <p className={css.sectionLead}>
            {isZh
              ? '可视化接管 Claude、Codex、Kimi、Antigravity 等外部 ACP Agent CLI，自动探测模型列表与思考强度。'
              : 'Manage external ACP-compatible agent CLIs (Claude, Codex, Kimi, Antigravity, Custom) with automatic capability probing.'}
          </p>
        </div>
        <div className={css.sectionActions}>
          <Button variant="outline" onClick={handleCopyYaml}>
            {isZh ? '复制 YAML' : 'Copy YAML'}
          </Button>
          {saveToHost !== undefined && (
            <Button variant="primary" disabled={saving} onClick={handleSaveHost}>
              {saving ? (isZh ? '保存中...' : 'Saving...') : (isZh ? '应用到宿主配置' : 'Apply to Host')}
            </Button>
          )}
        </div>
      </div>

      {status !== null && (
        <div className={status.kind === 'ok' ? css.statusOk : css.statusErr}>{status.text}</div>
      )}

      <div className={css.card}>
        <div className={css.title}>{isZh ? '快速添加内置 ACP 预设' : 'Quick-add built-in ACP preset'}</div>
        <div className={css.presetBar}>
          {PRESET_ORDER.map(preset => (
            <Button key={preset} variant="outline" onClick={() => { addPreset(preset) }}>
              + {ACP_UI_PRESET_DEFAULTS[preset].displayName}
            </Button>
          ))}
        </div>
      </div>

      {entries.length === 0 ? (
        <div className={css.emptyState}>
          {isZh
            ? '暂未配置外部 ACP 供应商。点击上方预设按钮即可一键添加 Claude、Codex、Kimi 或自定义 ACP CLI。'
            : 'No external ACP providers configured yet. Click any preset above to add Claude, Codex, Kimi, or a custom ACP CLI.'}
        </div>
      ) : (
        entries.map((entry, idx) => (
          <div key={`${entry.providerId}-${String(idx)}`} className={css.card}>
            <div className={css.entryHeader}>
              <div className={css.entryIdentity}>
                <span className={css.title}>{entry.displayName || entry.providerId}</span>
                <span className={css.badge}>{entry.providerId}</span>
                <span className={css.badge}>{entry.preset}</span>
              </div>
              <div className={css.control}>
                <Switch
                  checked={entry.enabled}
                  label={isZh ? '启用供应商' : 'Enable provider'}
                  onChange={(checked) => { updateEntry(idx, { enabled: checked }) }}
                />
                <Button variant="outline" onClick={() => { removeEntry(idx) }}>
                  {isZh ? '移除' : 'Remove'}
                </Button>
              </div>
            </div>

            <div className={css.entryGrid}>
              <label className={css.field}>
                <span className={css.fieldLabel}>{isZh ? '路由 ID' : 'Route ID'}</span>
                <input
                  type="text"
                  className={`${css.input} ${css.mono}`}
                  value={entry.providerId}
                  onChange={(event) => { updateEntry(idx, { providerId: event.target.value }) }}
                />
              </label>

              <label className={css.field}>
                <span className={css.fieldLabel}>{isZh ? '显示名称' : 'Display Name'}</span>
                <input
                  type="text"
                  className={css.input}
                  value={entry.displayName}
                  onChange={(event) => { updateEntry(idx, { displayName: event.target.value }) }}
                />
              </label>

              <label className={css.field}>
                <span className={css.fieldLabel}>{isZh ? '启动命令' : 'Command'}</span>
                <input
                  type="text"
                  className={`${css.input} ${css.mono}`}
                  value={entry.command}
                  placeholder="codex-acp"
                  onChange={(event) => { updateEntry(idx, { command: event.target.value }) }}
                />
              </label>

              <label className={css.field}>
                <span className={css.fieldLabel}>{isZh ? '启动参数（空格分隔）' : 'Arguments (space-separated)'}</span>
                <input
                  type="text"
                  className={`${css.input} ${css.mono}`}
                  value={entry.args}
                  placeholder="acp"
                  onChange={(event) => { updateEntry(idx, { args: event.target.value }) }}
                />
              </label>

              <label className={css.field}>
                <span className={css.fieldLabel}>{isZh ? '权限审批策略' : 'Permission Policy'}</span>
                <select
                  className={css.select}
                  value={entry.permission}
                  onChange={(event) => { updateEntry(idx, { permission: event.target.value as AcpPermissionMode }) }}
                >
                  <option value="reject">{isZh ? '默认拒绝（安全）' : 'Reject (safe default)'}</option>
                  <option value="allow">{isZh ? '自动放行' : 'Allow automatically'}</option>
                </select>
              </label>

              <label className={css.field}>
                <span className={css.fieldLabel}>{isZh ? '回退模型（逗号分隔）' : 'Fallback Models (comma-separated)'}</span>
                <input
                  type="text"
                  className={`${css.input} ${css.mono}`}
                  value={entry.fallbackModels}
                  onChange={(event) => { updateEntry(idx, { fallbackModels: event.target.value }) }}
                />
              </label>
            </div>

            <div className={css.row}>
              <div className={css.rowText}>
                <div className={css.title}>{isZh ? '按模型逐项探测配置选项' : 'Probe per-model config options'}</div>
                <div className={css.description}>
                  {isZh
                    ? '开启后探测阶段会遍历模型以精确缓存各模型的思考强度列表（耗时略增）'
                    : 'Walk models during capability probe to cache exact per-model effort choices'}
                </div>
              </div>
              <Switch
                checked={entry.probePerModelOptions}
                label={isZh ? '按模型逐项探测配置选项' : 'Probe per-model config options'}
                onChange={(checked) => { updateEntry(idx, { probePerModelOptions: checked }) }}
              />
            </div>
          </div>
        ))
      )}
    </div>
  )
}
