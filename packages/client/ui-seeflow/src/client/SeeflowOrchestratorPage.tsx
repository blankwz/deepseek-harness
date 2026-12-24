/**
 * Main panel hosting the Seeflow visual Agent orchestrator inside DSH.
 * Provides live connection status, one-click auto-start/stop, inline bridge configuration,
 * and direct graph/Agent switching synced with Seeflow over seeflow-embed/v1.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { GlobalStandardProps, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { NS } from './index.ts'

const DEFAULT_SEEFLOW_URL = 'http://127.0.0.1:5173'
const EMBED_PROTOCOL = 'seeflow-embed/v1'

type ConnectionState = 'connected' | 'starting' | 'offline'

interface BridgeConfig {
  seeflowUrl: string
  seeflowRepoDir: string
  autoStart: boolean
  lastGraphId: string
}

interface ActiveAgentSummary {
  readonly id: string
  readonly name: string
  readonly nodeCount: number
  readonly edgeCount: number
  readonly updatedAt: string
}

interface BridgeStatusResponse {
  status: ConnectionState
  managedByDsh: boolean
  pid: number | null
  repoExists: boolean
  lastError: string | null
  activeAgent: ActiveAgentSummary | null
  config: BridgeConfig
}

interface EmbedGraphSummary {
  readonly id: string
  readonly name: string
  readonly group: 'mine' | 'starter' | 'replica'
}

export interface SeeflowPageInjected {
  readonly returnToDsh: () => void
}

export type SeeflowPageProps =
  InjectFace<SeeflowPageInjected>
  & PropsLocale<typeof NS>
  & Pick<GlobalStandardProps, 'useTheme'>

const btnStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  height: 26,
  padding: '0 10px',
  borderRadius: 6,
  border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
  background: 'var(--dsw-alias-bg-layer, transparent)',
  color: 'var(--dsw-alias-label-primary, inherit)',
  cursor: 'pointer',
  fontSize: 12,
  fontWeight: 500,
  whiteSpace: 'nowrap',
}

const primaryBtnStyle: CSSProperties = {
  ...btnStyle,
  border: '1px solid var(--dsw-alias-brand-primary, #2563eb)',
  background: 'var(--dsw-alias-brand-primary, #2563eb)',
  color: '#ffffff',
}

function parseGraphs(raw: unknown): EmbedGraphSummary[] {
  if (!Array.isArray(raw)) return []
  const list: EmbedGraphSummary[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec.id !== 'string' || typeof rec.name !== 'string') continue
    const group = rec.group === 'mine' || rec.group === 'starter' || rec.group === 'replica'
      ? rec.group
      : 'replica'
    list.push({ id: rec.id, name: rec.name, group })
  }
  return list
}

export function SeeflowOrchestratorPage({ returnToDsh, useTheme, t }: SeeflowPageProps): ReactNode {
  const colorScheme = useTheme(s => s.active.colorScheme)
  const [bridgeStatus, setBridgeStatus] = useState<ConnectionState>('starting')
  const [managedByDsh, setManagedByDsh] = useState(false)
  const [repoExists, setRepoExists] = useState(true)
  const [lastError, setLastError] = useState<string | null>(null)
  const [config, setConfig] = useState<BridgeConfig>({
    seeflowUrl: DEFAULT_SEEFLOW_URL,
    seeflowRepoDir: '',
    autoStart: true,
    lastGraphId: '',
  })

  const [configOpen, setConfigOpen] = useState(false)
  const configOpenRef = useRef(false)
  configOpenRef.current = configOpen
  const [draftUrl, setDraftUrl] = useState(DEFAULT_SEEFLOW_URL)
  const [draftRepoDir, setDraftRepoDir] = useState('')
  const [draftAutoStart, setDraftAutoStart] = useState(true)
  const [savingConfig, setSavingConfig] = useState(false)
  const [startingAction, setStartingAction] = useState(false)

  const [graphs, setGraphs] = useState<EmbedGraphSummary[]>([])
  const [activeGraphId, setActiveGraphId] = useState('')
  const [syncedAgent, setSyncedAgent] = useState<ActiveAgentSummary | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [iframeReady, setIframeReady] = useState(false)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const autoStartAttemptedRef = useRef(false)
  const lastSyncedSignatureRef = useRef('')

  const applyStatusResponse = useCallback((data: BridgeStatusResponse) => {
    setBridgeStatus(data.status)
    setManagedByDsh(Boolean(data.managedByDsh))
    setRepoExists(Boolean(data.repoExists))
    setLastError(data.lastError ?? null)
    setSyncedAgent(data.activeAgent ?? null)
    if (data.config) {
      setConfig(data.config)
      if (!configOpenRef.current) {
        setDraftUrl(data.config.seeflowUrl)
        setDraftRepoDir(data.config.seeflowRepoDir)
        setDraftAutoStart(data.config.autoStart)
      }
      if (data.config.lastGraphId) {
        setActiveGraphId(prev => prev || data.config.lastGraphId)
      }
    }
  }, [])

  const fetchBridgeStatus = useCallback(async (): Promise<BridgeStatusResponse | null> => {
    try {
      const res = await fetch('/api/seeflow/status', { credentials: 'same-origin' })
      if (!res.ok) return null
      const data = await res.json() as BridgeStatusResponse
      applyStatusResponse(data)
      return data
    }
    catch {
      return null
    }
  }, [applyStatusResponse])

  const handleStartSeeflow = useCallback(async () => {
    setStartingAction(true)
    setBridgeStatus('starting')
    setLastError(null)
    try {
      const res = await fetch('/api/seeflow/start', {
        method: 'POST',
        credentials: 'same-origin',
      })
      const data = await res.json() as BridgeStatusResponse & { error?: string }
      applyStatusResponse(data)
      if (data.error) setLastError(data.error)
      if (data.status === 'connected') {
        setIframeReady(false)
        setReloadNonce(n => n + 1)
      }
    }
    catch (err) {
      setBridgeStatus('offline')
      setLastError(err instanceof Error ? err.message : 'Failed to start Seeflow')
    }
    finally {
      setStartingAction(false)
    }
  }, [applyStatusResponse])

  const handleStopSeeflow = useCallback(async () => {
    let res: Response | null = null
    try {
      res = await fetch('/api/seeflow/stop', {
        method: 'POST',
        credentials: 'same-origin',
      })
    }
    catch (_networkErr) {
      // Bridge server may already be shutting down when stop is requested.
    }
    if (res?.ok) {
      const data = await res.json() as BridgeStatusResponse
      applyStatusResponse(data)
      setIframeReady(false)
    }
  }, [applyStatusResponse])

  const handleSaveConfig = useCallback(async () => {
    setSavingConfig(true)
    try {
      const res = await fetch('/api/seeflow/config', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          seeflowUrl: draftUrl.trim() || DEFAULT_SEEFLOW_URL,
          seeflowRepoDir: draftRepoDir.trim(),
          autoStart: draftAutoStart,
        }),
      })
      if (res.ok) {
        const data = await res.json() as BridgeStatusResponse
        applyStatusResponse(data)
        setConfigOpen(false)
        setIframeReady(false)
        setReloadNonce(n => n + 1)
      }
    }
    finally {
      setSavingConfig(false)
    }
  }, [applyStatusResponse, draftAutoStart, draftRepoDir, draftUrl])

  useEffect(() => {
    let active = true
    void (async () => {
      const status = await fetchBridgeStatus()
      if (!active || !status) return
      if (status.status === 'offline' && status.config.autoStart && status.repoExists && !autoStartAttemptedRef.current) {
        autoStartAttemptedRef.current = true
        await handleStartSeeflow()
      }
    })()
    return () => {
      active = false
    }
  }, [fetchBridgeStatus, handleStartSeeflow])

  useEffect(() => {
    if (bridgeStatus !== 'starting') return
    const timer = window.setInterval(() => {
      void fetchBridgeStatus().then((data) => {
        if (data?.status === 'connected') {
          setIframeReady(false)
          setReloadNonce(n => n + 1)
        }
      })
    }, 1500)
    return () => window.clearInterval(timer)
  }, [bridgeStatus, fetchBridgeStatus])

  const expectedOrigin = useMemo(() => {
    try {
      return new URL(config.seeflowUrl || DEFAULT_SEEFLOW_URL).origin
    }
    catch (_invalidOriginUrl) {
      return new URL(DEFAULT_SEEFLOW_URL).origin
    }
  }, [config.seeflowUrl])

  const iframeSrc = useMemo(() => {
    let url: URL
    try {
      url = new URL(config.seeflowUrl || DEFAULT_SEEFLOW_URL)
    }
    catch (_invalidIframeUrl) {
      url = new URL(DEFAULT_SEEFLOW_URL)
    }
    url.searchParams.set('embed', '1')
    url.searchParams.set('host', 'dsh')
    url.searchParams.set('theme', colorScheme === 'dark' ? 'dark' : 'light')
    url.searchParams.set('targetOrigin', window.location.origin)
    if (config.lastGraphId) url.searchParams.set('graph', config.lastGraphId)
    if (reloadNonce > 0) url.searchParams.set('r', String(reloadNonce))
    return url.toString()
  }, [colorScheme, config.lastGraphId, config.seeflowUrl, reloadNonce])

  useEffect(() => {
    const targetWindow = iframeRef.current?.contentWindow
    if (!targetWindow) return
    targetWindow.postMessage(
      {
        protocol: EMBED_PROTOCOL,
        type: 'seeflow:set-theme',
        theme: colorScheme === 'dark' ? 'dark' : 'light',
      },
      expectedOrigin,
    )
  }, [colorScheme, expectedOrigin])

  const syncAgentToDsh = useCallback(async (rawAgent: unknown) => {
    if (!rawAgent || typeof rawAgent !== 'object') return
    const rec = rawAgent as Record<string, unknown>
    if (typeof rec.id !== 'string' || typeof rec.systemPrompt !== 'string') return
    const signature = `${rec.id}::${rec.systemPrompt}::${JSON.stringify(rec.skillBroker ?? null)}`
    if (lastSyncedSignatureRef.current === signature) return
    lastSyncedSignatureRef.current = signature
    try {
      const res = await fetch('/api/seeflow/activate-agent', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(rec),
      })
      if (res.ok) {
        const data = await res.json() as BridgeStatusResponse
        applyStatusResponse(data)
      }
    }
    catch {
      lastSyncedSignatureRef.current = ''
    }
  }, [applyStatusResponse])

  const handleClearSyncedAgent = useCallback(async () => {
    let res: Response | null = null
    try {
      res = await fetch('/api/seeflow/clear-agent', {
        method: 'POST',
        credentials: 'same-origin',
      })
    }
    catch (_clearErr) {
      // Transient network errors leave current status intact until the next poll.
    }
    if (res?.ok) {
      const data = await res.json() as BridgeStatusResponse
      applyStatusResponse(data)
    }
  }, [applyStatusResponse])

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (event.source !== iframeRef.current?.contentWindow) return
      if (event.origin !== expectedOrigin) return
      const data = event.data as Record<string, unknown> | null
      if (!data || data.protocol !== EMBED_PROTOCOL) return
      if (data.type === 'seeflow:close-orchestrator') {
        returnToDsh()
      }
      else if (data.type === 'seeflow:ready' || data.type === 'seeflow:graphs-updated') {
        setIframeReady(true)
        setBridgeStatus('connected')
        const parsed = parseGraphs(data.graphs)
        if (parsed.length > 0) setGraphs(parsed)
        if (typeof data.graphId === 'string' && data.graphId.trim()) {
          setActiveGraphId(data.graphId.trim())
        }
        if (data.activeAgent) {
          void syncAgentToDsh(data.activeAgent)
        }
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
    }
  }, [expectedOrigin, returnToDsh, syncAgentToDsh])

  const handleSelectGraph = useCallback((nextGraphId: string) => {
    if (!nextGraphId) return
    setActiveGraphId(nextGraphId)
    iframeRef.current?.contentWindow?.postMessage(
      {
        protocol: EMBED_PROTOCOL,
        type: 'seeflow:select-graph',
        graphId: nextGraphId,
      },
      expectedOrigin,
    )
    void fetch('/api/seeflow/config', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lastGraphId: nextGraphId }),
    }).catch(() => undefined)
  }, [expectedOrigin])

  const groupedGraphs = useMemo(() => ({
    mine: graphs.filter(g => g.group === 'mine'),
    starter: graphs.filter(g => g.group === 'starter'),
    replica: graphs.filter(g => g.group === 'replica'),
  }), [graphs])

  let statusColor = '#9ca3af'
  if (bridgeStatus === 'connected') statusColor = '#16a34a'
  else if (bridgeStatus === 'starting') statusColor = '#d97706'

  let statusText = t('statusOffline')
  if (bridgeStatus === 'connected') statusText = t('statusConnected')
  else if (bridgeStatus === 'starting') statusText = t('statusStarting')

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        minHeight: 0,
        background: 'var(--dsw-alias-bg-base, transparent)',
        position: 'relative',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '6px 12px',
          minHeight: 40,
          borderBottom: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
          background: 'var(--dsw-alias-bg-layer, transparent)',
          flexWrap: 'wrap',
          zIndex: 5,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 500 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: statusColor,
                display: 'inline-block',
                flexShrink: 0,
              }}
            />
            <span>{statusText}</span>
          </div>

          {bridgeStatus === 'offline' && (
            <button
              type="button"
              style={primaryBtnStyle}
              disabled={startingAction}
              onClick={() => void handleStartSeeflow()}
            >
              {startingAction ? t('starting') : t('start')}
            </button>
          )}

          {managedByDsh && bridgeStatus !== 'offline' && (
            <button
              type="button"
              style={btnStyle}
              onClick={() => void handleStopSeeflow()}
            >
              {t('stop')}
            </button>
          )}

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
              {t('graphLabel')}
            </span>
            <select
              aria-label={t('graphLabel')}
              value={activeGraphId}
              disabled={graphs.length === 0}
              onChange={e => handleSelectGraph(e.target.value)}
              style={{
                height: 26,
                minWidth: 180,
                maxWidth: 260,
                padding: '0 8px',
                borderRadius: 6,
                border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
                background: 'var(--dsw-alias-bg-base, transparent)',
                color: 'var(--dsw-alias-label-primary, inherit)',
                fontSize: 12,
                cursor: graphs.length > 0 ? 'pointer' : 'default',
              }}
            >
              {graphs.length === 0 && (
                <option value="">{t('graphLoading')}</option>
              )}
              {groupedGraphs.mine.length > 0 && (
                <optgroup label={t('groupMine')}>
                  {groupedGraphs.mine.map(g => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </optgroup>
              )}
              {groupedGraphs.starter.length > 0 && (
                <optgroup label={t('groupStarter')}>
                  {groupedGraphs.starter.map(g => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </optgroup>
              )}
              {groupedGraphs.replica.length > 0 && (
                <optgroup label={t('groupReplica')}>
                  {groupedGraphs.replica.map(g => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '2px 8px',
              borderRadius: 999,
              border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
              fontSize: 11,
              color: syncedAgent ? 'var(--dsw-alias-label-primary, inherit)' : 'var(--dsw-alias-label-secondary, #6b7280)',
            }}
          >
            <span>
              {syncedAgent ? `${t('chatAgentSynced')}: ${syncedAgent.name}` : t('chatAgentDefault')}
            </span>
            {syncedAgent && (
              <button
                type="button"
                onClick={() => void handleClearSyncedAgent()}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--dsw-alias-label-secondary, #6b7280)',
                  cursor: 'pointer',
                  fontSize: 11,
                  padding: 0,
                  textDecoration: 'underline',
                }}
              >
                {t('resetAgent')}
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            style={btnStyle}
            onClick={() => setConfigOpen(v => !v)}
          >
            {t('config')}
          </button>
          <button
            type="button"
            style={btnStyle}
            onClick={() => {
              setIframeReady(false)
              setReloadNonce(n => n + 1)
              void fetchBridgeStatus()
            }}
          >
            {t('reload')}
          </button>
          <button
            type="button"
            style={btnStyle}
            onClick={returnToDsh}
          >
            {t('back')}
          </button>
        </div>
      </div>

      {configOpen && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            gap: 12,
            padding: '10px 12px',
            borderBottom: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
            background: 'var(--dsw-alias-bg-base, transparent)',
            fontSize: 12,
            zIndex: 5,
          }}
        >
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 200 }}>
            <span style={{ color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>{t('urlLabel')}</span>
            <input
              type="text"
              value={draftUrl}
              onChange={e => setDraftUrl(e.target.value)}
              style={{
                height: 28,
                padding: '0 8px',
                borderRadius: 6,
                border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
                background: 'var(--dsw-alias-bg-layer, transparent)',
                color: 'var(--dsw-alias-label-primary, inherit)',
                fontSize: 12,
              }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 240 }}>
            <span style={{ color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>{t('repoLabel')}</span>
            <input
              type="text"
              value={draftRepoDir}
              onChange={e => setDraftRepoDir(e.target.value)}
              style={{
                height: 28,
                padding: '0 8px',
                borderRadius: 6,
                border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
                background: 'var(--dsw-alias-bg-layer, transparent)',
                color: 'var(--dsw-alias-label-primary, inherit)',
                fontSize: 12,
              }}
            />
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draftAutoStart}
              onChange={e => setDraftAutoStart(e.target.checked)}
            />
            <span>{t('autoStartLabel')}</span>
          </label>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              style={primaryBtnStyle}
              disabled={savingConfig}
              onClick={() => void handleSaveConfig()}
            >
              {t('save')}
            </button>
            <button
              type="button"
              style={btnStyle}
              onClick={() => {
                setDraftUrl(config.seeflowUrl)
                setDraftRepoDir(config.seeflowRepoDir)
                setDraftAutoStart(config.autoStart)
                setConfigOpen(false)
              }}
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      <div style={{ position: 'relative', flex: 1, minHeight: 0, width: '100%' }}>
        {bridgeStatus !== 'connected'
          ? (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                padding: 24,
                fontSize: 13,
                color: 'var(--dsw-alias-label-secondary, #6b7280)',
              }}
            >
              <span style={{ fontWeight: 500, color: 'var(--dsw-alias-label-primary, inherit)' }}>
                {statusText}
              </span>
              <span style={{ fontSize: 12, opacity: 0.9, maxWidth: 460, textAlign: 'center' }}>
                {!repoExists ? t('repoMissing') : t('offlineHint')}
              </span>
              {lastError && (
                <span style={{ fontSize: 12, color: '#dc2626', maxWidth: 520, textAlign: 'center' }}>
                  {lastError}
                </span>
              )}
              {bridgeStatus === 'offline' && (
                <button
                  type="button"
                  style={primaryBtnStyle}
                  disabled={startingAction}
                  onClick={() => void handleStartSeeflow()}
                >
                  {startingAction ? t('starting') : t('start')}
                </button>
              )}
            </div>
          )
          : (
            <>
              {!iframeReady && (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 13,
                    color: 'var(--dsw-alias-label-secondary, #6b7280)',
                    pointerEvents: 'none',
                    zIndex: 1,
                  }}
                >
                  <span>{t('connecting')}</span>
                </div>
              )}
              <iframe
                ref={iframeRef}
                title={t('title')}
                src={iframeSrc}
                onLoad={() => setIframeReady(true)}
                style={{
                  width: '100%',
                  height: '100%',
                  border: 'none',
                  display: 'block',
                  position: 'relative',
                  zIndex: 2,
                }}
              />
            </>
          )}
      </div>
    </div>
  )
}
