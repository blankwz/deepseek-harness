/**
 * Plugin Integration & Settings Drawer for @deepseek-ai/dsh-client-ui-task-board:
 * 1. External MCP Server (enable toggle, Bearer token, one-click copy client config JSON)
 * 2. Git / GitHub CLI (`gh`) status, auto-detected repo remotes, one-click Pull Open Issues
 * 3. Multi-channel Webhook Ingest (Feishu, DingTalk, Telegram, Slack, Discord, Linear, Jira, Sentry, Generic)
 * Zero Unicode emojis; native DSH --dsw-alias-* tokens.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { BoardSettings, ImOutboundTarget, ProjectRecord } from '../types.ts'
import type { TaskBoardLocaleKey } from './locales.ts'
import styles from './TaskBoardPage.module.css'

export interface SettingsDrawerProps {
  open: boolean
  isZh: boolean
  t: Record<TaskBoardLocaleKey, string>
  onClose: () => void
  onSynced: () => Promise<void>
}

interface GhStatusPayload {
  gh: { available: boolean; authenticated: boolean; account: string; detail: string }
  projects: ProjectRecord[]
}

type SettingsTab = 'mcp' | 'github' | 'webhooks'

function CloseIcon(): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3 3L11 11M11 3L3 11" />
    </svg>
  )
}

export function SettingsDrawer({ open, isZh, t, onClose, onSynced }: SettingsDrawerProps): ReactNode {
  const [tab, setTab] = useState<SettingsTab>('mcp')
  const [settings, setSettings] = useState<BoardSettings | null>(null)
  const [projects, setProjects] = useState<ProjectRecord[]>([])
  const [ghStatus, setGhStatus] = useState<GhStatusPayload | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [newImChannel, setNewImChannel] = useState<ImOutboundTarget['channel']>('feishu')
  const [newImLabel, setNewImLabel] = useState('')
  const [newImUrl, setNewImUrl] = useState('')
  const [newImSecret, setNewImSecret] = useState('')
  const [newImChatId, setNewImChatId] = useState('')

  const loadAll = useCallback(async () => {
    try {
      setErr('')
      const [sRes, gRes] = await Promise.all([
        fetch('/api/task-board/settings'),
        fetch('/api/task-board/github/status'),
      ])
      if (sRes.ok) {
        const sData = (await sRes.json()) as { settings: BoardSettings; projects: ProjectRecord[] }
        setSettings(sData.settings)
        setProjects(sData.projects ?? [])
      }
      if (gRes.ok) {
        setGhStatus((await gRes.json()) as GhStatusPayload)
      }
    }
    catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void loadAll()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, loadAll, onClose])

  if (!open) return null

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3080'
  const mcpEndpoint = `${origin}/api/task-board/mcp`
  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'dsh-task-board': {
          type: 'http',
          url: mcpEndpoint,
          headers: {
            Authorization: `Bearer ${settings?.mcpToken ?? ''}`,
          },
        },
      },
    },
    null,
    2,
  )

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setMsg(label)
      setTimeout(() => setMsg(''), 2500)
    }
    catch (_e) {
      setErr(isZh ? '复制失败，请手动复制' : 'Clipboard copy failed')
    }
  }

  const updateSettings = async (patch: Partial<BoardSettings>) => {
    setBusy(true)
    setErr('')
    try {
      const res = await fetch('/api/task-board/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Update failed')
      setSettings(body.settings as BoardSettings)
    }
    catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
    finally {
      setBusy(false)
    }
  }

  const rotateToken = async (kind: 'mcp' | 'webhook') => {
    setBusy(true)
    setErr('')
    try {
      const res = await fetch('/api/task-board/settings/rotate-token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Rotate failed')
      setSettings(body.settings as BoardSettings)
      setMsg(isZh ? '令牌已重新生成' : 'Token rotated')
      setTimeout(() => setMsg(''), 2500)
    }
    catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
    finally {
      setBusy(false)
    }
  }

  const syncProjectIssues = async (proj: ProjectRecord) => {
    setBusy(true)
    setErr('')
    try {
      const res = await fetch(`/api/task-board/projects/${encodeURIComponent(proj.id)}/sync-github`, { method: 'POST' })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'GitHub sync failed')
      setMsg(
        isZh
          ? `已从 ${body.repo} 同步 +${body.importedCount} 条新 Issue（跳过 ${body.skippedCount} 条）`
          : `Synced +${body.importedCount} issues from ${body.repo} (skipped ${body.skippedCount})`,
      )
      await onSynced()
    }
    catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
    finally {
      setBusy(false)
    }
  }

  const channels = [
    { id: 'feishu', label: isZh ? '飞书 (Feishu)' : 'Feishu' },
    { id: 'dingtalk', label: isZh ? '钉钉 (DingTalk)' : 'DingTalk' },
    { id: 'telegram', label: 'Telegram' },
    { id: 'wecom', label: isZh ? '企业微信 (WeCom)' : 'WeCom' },
    { id: 'slack', label: 'Slack' },
    { id: 'discord', label: 'Discord' },
    { id: 'github', label: 'GitHub Webhook' },
    { id: 'linear', label: 'Linear' },
    { id: 'jira', label: 'Jira' },
    { id: 'sentry', label: 'Sentry' },
    { id: 'email', label: isZh ? '邮件入站 (Email)' : 'Email Ingest' },
    { id: 'webhook', label: isZh ? '通用 Webhook' : 'Generic Webhook' },
  ]

  return (
    <div
      className={styles.drawerBackdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className={styles.drawer} style={{ width: 540 }}>
        <div className={styles.modalHeader}>
          <div>
            <h3 className={styles.modalTitle}>{t.settingsTitle}</h3>
            <div className={styles.subtitle}>{t.settingsSubtitle}</div>
          </div>
          <button type="button" className={styles.iconCloseBtn} onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <div className={styles.drawerBody}>
          <div className={styles.tabs}>
            <button
              type="button"
              className={`${styles.tabBtn} ${tab === 'mcp' ? styles.tabBtnActive : ''}`}
              onClick={() => setTab('mcp')}
            >
              {t.settingsTabMcp}
            </button>
            <button
              type="button"
              className={`${styles.tabBtn} ${tab === 'github' ? styles.tabBtnActive : ''}`}
              onClick={() => setTab('github')}
            >
              {t.settingsTabGithub}
            </button>
            <button
              type="button"
              className={`${styles.tabBtn} ${tab === 'webhooks' ? styles.tabBtnActive : ''}`}
              onClick={() => setTab('webhooks')}
            >
              {t.settingsTabWebhooks}
            </button>
          </div>

          {msg && <div className={`${styles.banner} ${styles.bannerSuccess}`} style={{ marginBottom: 0 }}>{msg}</div>}
          {err && <div className={`${styles.banner} ${styles.bannerError}`} style={{ marginBottom: 0 }}>{err}</div>}

          {/* Tab 1: External MCP Server */}
          {tab === 'mcp' && settings && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className={styles.optionsRow}>
                <label className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    checked={settings.mcpEnabled}
                    disabled={busy}
                    onChange={e => void updateSettings({ mcpEnabled: e.target.checked })}
                  />
                  <span>{isZh ? '启用对外 HTTP MCP 服务（供 Claude Code / Cursor / mcp-server-box 访问）' : 'Enable External HTTP MCP Server'}</span>
                </label>
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel}>MCP Endpoint</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input readOnly className={styles.input} value={mcpEndpoint} />
                  <button type="button" className={styles.btn} onClick={() => void copyText(mcpEndpoint, isZh ? '已复制端点地址' : 'Copied URL')}>
                    {t.copyBtn}
                  </button>
                </div>
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel}>Bearer Token</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input readOnly className={styles.input} value={settings.mcpToken} />
                  <button type="button" className={styles.btn} onClick={() => void copyText(settings.mcpToken, isZh ? '已复制 Token' : 'Copied token')}>
                    {t.copyBtn}
                  </button>
                  <button type="button" disabled={busy} className={styles.btn} onClick={() => void rotateToken('mcp')}>
                    {t.rotateBtn}
                  </button>
                </div>
              </div>

              <div className={styles.field}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label className={styles.fieldLabel}>{isZh ? '客户端接入配置 JSON' : 'MCP Client Config JSON'}</label>
                  <button type="button" className={`${styles.btn} ${styles.btnSmall}`} onClick={() => void copyText(mcpConfigJson, isZh ? '已复制 MCP 配置 JSON' : 'Copied config JSON')}>
                    {t.copyBtn}
                  </button>
                </div>
                <pre className={styles.sectionBox} style={{ margin: 0, overflowX: 'auto', fontSize: 11.5, fontFamily: 'var(--ds-font-family-code, monospace)' }}>
                  {mcpConfigJson}
                </pre>
              </div>
            </div>
          )}

          {/* Tab 2: Git Remote & Local gh CLI */}
          {tab === 'github' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className={styles.sectionBox}>
                <div className={styles.sectionTitle}>{isZh ? '本机 GitHub CLI (gh) 状态' : 'Local GitHub CLI (gh) Status'}</div>
                {ghStatus ? (
                  <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div>
                      {ghStatus.gh.authenticated
                        ? (isZh ? `已登录账号: ${ghStatus.gh.account}` : `Authenticated as: ${ghStatus.gh.account}`)
                        : ghStatus.gh.available
                          ? (isZh ? '已安装 gh，但未登录（请在终端运行 gh auth login）' : 'gh installed but not logged in (run gh auth login)')
                          : (isZh ? '未检测到 gh CLI（请先安装 GitHub CLI）' : 'gh CLI not detected in PATH')}
                    </div>
                  </div>
                ) : (
                  <div className={styles.subtitle}>Loading...</div>
                )}
              </div>

              {settings && (
                <div className={styles.optionsRow}>
                  <label className={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={settings.githubAutoWriteback}
                      disabled={busy}
                      onChange={e => void updateSettings({ githubAutoWriteback: e.target.checked })}
                    />
                    <span>{isZh ? '任务完成时自动回写评论并关闭关联的 GitHub Issue' : 'Auto-comment and close linked GitHub Issues on Done'}</span>
                  </label>
                </div>
              )}

              <div className={styles.sectionTitle}>{isZh ? '已探测到 Git 远程地址的项目' : 'Projects & Detected Git Remotes'}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(ghStatus?.projects ?? []).length === 0 && (
                  <div className={styles.subtitle}>{isZh ? '暂无非全局项目，请先在看板添加或打开项目文件夹。' : 'No project folders registered yet.'}</div>
                )}
                {(ghStatus?.projects ?? []).map(p => (
                  <div key={p.id} className={styles.sectionBox} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 12.5 }}>{p.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--dsw-alias-label-caption)', wordBreak: 'break-all' }}>
                        {p.githubRepo ? `GitHub: ${p.githubRepo}` : (p.gitRemote || (isZh ? '未检测到 Git remote' : 'No Git remote detected'))}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy || !p.githubRepo}
                      className={`${styles.btn} ${styles.btnSmall} ${p.githubRepo ? styles.btnPrimary : ''}`}
                      onClick={() => void syncProjectIssues(p)}
                    >
                      {isZh ? '拉取 Issues' : 'Pull Issues'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tab 3: IM & External Webhooks */}
          {tab === 'webhooks' && settings && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* Outbound IM Push & Cross-Channel Resolution Receipt */}
              <div className={styles.sectionBox} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className={styles.sectionTitle} style={{ marginBottom: 0 }}>
                  {isZh ? '《待你处理》IM 出站推送与多渠道结案回执' : 'Action Required IM Push & Close Receipts'}
                </div>

                <label className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    checked={settings.notifyOtherChannelsOnResolve}
                    disabled={busy}
                    onChange={e => void updateSettings({ notifyOtherChannelsOnResolve: e.target.checked })}
                  />
                  <span>
                    {isZh
                      ? '任一渠道处理完成或超时过期后，自动向其他已推送渠道发送结案/过期回执'
                      : 'Notify other IM channels on resolution or expiration'}
                  </span>
                </label>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <label className={styles.fieldLabel} style={{ marginBottom: 0 }}>
                    {isZh ? '默认超时自动过期（分钟，0 = 永不过期）' : 'Default Action TTL (minutes, 0 = never)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={43200}
                    className={styles.input}
                    style={{ width: 96 }}
                    value={settings.defaultActionTtlMinutes ?? 0}
                    disabled={busy}
                    onChange={(e) => {
                      const val = Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0)
                      void updateSettings({ defaultActionTtlMinutes: val })
                    }}
                  />
                </div>

                <div style={{ fontSize: 11.5, color: 'var(--dsw-alias-label-caption)' }}>
                  {isZh
                    ? `IM 回调接口: ${origin}/api/task-board/im-callback/<channel>（原生支持飞书 X-Lark-Signature、钉钉 timestamp+sign、Telegram Secret-Token 与通用 x-task-board-secret，重复点击返回 409 防重）`
                    : `IM Callback: ${origin}/api/task-board/im-callback/<channel> (native Feishu/DingTalk/Telegram signature verification + atomic 409 deduplication)`}
                </div>

                {(settings.imOutboundTargets ?? []).length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {settings.imOutboundTargets.map(target => (
                      <div
                        key={target.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: '1px solid var(--dsw-alias-border-l2)',
                        }}
                      >
                        <label className={styles.checkboxLabel} style={{ minWidth: 0, flex: 1 }}>
                          <input
                            type="checkbox"
                            checked={target.enabled}
                            disabled={busy}
                            onChange={(e) => {
                              const next = settings.imOutboundTargets.map(tItem =>
                                tItem.id === target.id ? { ...tItem, enabled: e.target.checked } : tItem,
                              )
                              void updateSettings({ imOutboundTargets: next })
                            }}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 600 }}>
                              {`${target.label || target.channel} (${target.channel})${target.signingSecret ? (isZh ? ' · 已加签' : ' · Signed') : ''}`}
                            </div>
                            <div style={{ fontSize: 10.5, color: 'var(--dsw-alias-label-caption)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {target.url}
                            </div>
                          </div>
                        </label>
                        <button
                          type="button"
                          disabled={busy}
                          className={`${styles.btn} ${styles.btnSmall} ${styles.btnDanger}`}
                          onClick={() => {
                            const next = settings.imOutboundTargets.filter(tItem => tItem.id !== target.id)
                            void updateSettings({ imOutboundTargets: next })
                          }}
                        >
                          {isZh ? '移除' : 'Remove'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <select
                    className={styles.select}
                    style={{ width: 112 }}
                    value={newImChannel}
                    onChange={e => setNewImChannel(e.target.value as ImOutboundTarget['channel'])}
                  >
                    <option value="feishu">{isZh ? '飞书' : 'Feishu'}</option>
                    <option value="dingtalk">{isZh ? '钉钉' : 'DingTalk'}</option>
                    <option value="telegram">Telegram</option>
                    <option value="wecom">{isZh ? '企微' : 'WeCom'}</option>
                    <option value="slack">Slack</option>
                    <option value="discord">Discord</option>
                    <option value="webhook">Webhook</option>
                  </select>
                  <input
                    className={styles.input}
                    style={{ width: 110 }}
                    placeholder={isZh ? '别名（如研发群）' : 'Label'}
                    value={newImLabel}
                    onChange={e => setNewImLabel(e.target.value)}
                  />
                  <input
                    className={styles.input}
                    style={{ flex: 1, minWidth: 160 }}
                    placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                    value={newImUrl}
                    onChange={e => setNewImUrl(e.target.value)}
                  />
                  <input
                    className={styles.input}
                    style={{ width: 150 }}
                    placeholder={isZh ? '加签密钥 Secret (可选)' : 'Signing Secret (opt)'}
                    value={newImSecret}
                    onChange={e => setNewImSecret(e.target.value)}
                  />
                  {newImChannel === 'telegram' && (
                    <input
                      className={styles.input}
                      style={{ width: 120 }}
                      placeholder="Telegram chat_id"
                      value={newImChatId}
                      onChange={e => setNewImChatId(e.target.value)}
                    />
                  )}
                  <button
                    type="button"
                    disabled={busy || !newImUrl.trim()}
                    className={`${styles.btn} ${styles.btnSmall} ${styles.btnPrimary}`}
                    onClick={async () => {
                      const cleanUrl = newImUrl.trim()
                      if (!cleanUrl) return
                      const nextTarget: ImOutboundTarget = {
                        id: `im_${Date.now().toString(36)}`,
                        channel: newImChannel,
                        label: newImLabel.trim() || newImChannel,
                        url: cleanUrl,
                        enabled: true,
                        signingSecret: newImSecret.trim() || undefined,
                        chatId: newImChannel === 'telegram' ? (newImChatId.trim() || undefined) : undefined,
                      }
                      await updateSettings({
                        imOutboundTargets: [...(settings.imOutboundTargets ?? []), nextTarget],
                      })
                      setNewImLabel('')
                      setNewImUrl('')
                      setNewImSecret('')
                      setNewImChatId('')
                      setMsg(isZh ? '已添加 IM 出站推送渠道' : 'Added IM outbound target')
                      setTimeout(() => setMsg(''), 2500)
                    }}
                  >
                    {isZh ? '添加渠道' : 'Add'}
                  </button>
                </div>
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel}>Webhook Secret (Header: x-task-board-secret)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input readOnly className={styles.input} value={settings.webhookSecret} />
                  <button type="button" className={styles.btn} onClick={() => void copyText(settings.webhookSecret, isZh ? '已复制 Secret' : 'Copied secret')}>
                    {t.copyBtn}
                  </button>
                  <button type="button" disabled={busy} className={styles.btn} onClick={() => void rotateToken('webhook')}>
                    {t.rotateBtn}
                  </button>
                </div>
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel}>{isZh ? '默认入站归属项目' : 'Default Ingest Project'}</label>
                <select
                  className={styles.select}
                  value={settings.defaultIngestProjectId}
                  onChange={e => void updateSettings({ defaultIngestProjectId: e.target.value })}
                >
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.id === 'proj-global' ? t.globalProject : `${p.name} (${p.cwd})`}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div className={styles.sectionTitle} style={{ marginBottom: 0 }}>{isZh ? '支持的渠道入站端点' : 'Supported Ingest Endpoints'}</div>
                <button
                  type="button"
                  disabled={busy}
                  className={`${styles.btn} ${styles.btnSmall} ${styles.btnPrimary}`}
                  onClick={async () => {
                    setBusy(true)
                    setErr('')
                    try {
                      const res = await fetch('/api/task-board/ingest/webhook', {
                        method: 'POST',
                        headers: {
                          'content-type': 'application/json',
                          'x-task-board-secret': settings.webhookSecret,
                        },
                        body: JSON.stringify({
                          title: isZh ? '测试外部 Webhook 入站任务' : 'Test External Webhook Task',
                          description: isZh ? '由接入设置抽屉一键发送的连通性测试任务。' : 'Connectivity test task sent from Integrations Drawer.',
                          priority: 'low',
                        }),
                      })
                      const body = await res.json()
                      if (!res.ok) throw new Error(body.error || 'Test webhook failed')
                      setMsg(`${t.testWebhookSuccess}: ${body.task?.id ?? ''}`)
                      await onSynced()
                      setTimeout(() => setMsg(''), 3500)
                    }
                    catch (e) {
                      setErr(e instanceof Error ? e.message : String(e))
                    }
                    finally {
                      setBusy(false)
                    }
                  }}
                >
                  {t.testWebhookBtn}
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {channels.map((ch) => {
                  const url = `${origin}/api/task-board/ingest/${ch.id}?secret=${settings.webhookSecret}`
                  return (
                    <div key={ch.id} className={styles.sectionBox} style={{ padding: '8px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 600 }}>{ch.label}</div>
                        <div style={{ fontSize: 10.5, fontFamily: 'var(--ds-font-family-code, monospace)', color: 'var(--dsw-alias-label-caption)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {`${origin}/api/task-board/ingest/${ch.id}`}
                        </div>
                      </div>
                      <button type="button" className={`${styles.btn} ${styles.btnSmall}`} onClick={() => void copyText(url, isZh ? `已复制 ${ch.label} 接入地址` : `Copied ${ch.label} URL`)}>
                        {t.copyBtn}
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
