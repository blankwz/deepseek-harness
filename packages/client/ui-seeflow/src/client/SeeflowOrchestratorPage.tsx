/**
 * Main panel hosting the Seeflow visual Agent orchestrator inside DSH.
 * Syncs DSH light/dark theme to Seeflow and listens for `seeflow:close-orchestrator`
 * so the user can return directly to the active DSH chat conversation.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { GlobalStandardProps, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { NS } from './index.ts'

const SEEFLOW_URL_STORAGE_KEY = 'dsh:seeflowUrl'
const DEFAULT_SEEFLOW_URL = 'http://127.0.0.1:5173'
const EMBED_PROTOCOL = 'seeflow-embed/v1'

export interface SeeflowPageInjected {
  readonly returnToDsh: () => void
}

export type SeeflowPageProps =
  InjectFace<SeeflowPageInjected>
  & PropsLocale<typeof NS>
  & Pick<GlobalStandardProps, 'useTheme'>

function readSeeflowBaseUrl(): string {
  try {
    const saved = window.localStorage.getItem(SEEFLOW_URL_STORAGE_KEY)?.trim()
    if (saved && /^https?:\/\//i.test(saved)) return saved.replace(/\/+$/, '')
  }
  catch {
    // ignore storage access restrictions
  }
  return DEFAULT_SEEFLOW_URL
}

export function SeeflowOrchestratorPage({ returnToDsh, useTheme, t }: SeeflowPageProps): ReactNode {
  const colorScheme = useTheme(s => s.active.colorScheme)
  const [baseUrl] = useState<string>(() => readSeeflowBaseUrl())
  const [reloadNonce, setReloadNonce] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)

  const iframeSrc = useMemo(() => {
    const url = new URL(baseUrl)
    url.searchParams.set('embed', '1')
    url.searchParams.set('host', 'dsh')
    url.searchParams.set('theme', colorScheme === 'dark' ? 'dark' : 'light')
    url.searchParams.set('targetOrigin', window.location.origin)
    if (reloadNonce > 0) url.searchParams.set('r', String(reloadNonce))
    return url.toString()
  }, [baseUrl, colorScheme, reloadNonce])

  useEffect(() => {
    const targetWindow = iframeRef.current?.contentWindow
    if (!targetWindow) return
    targetWindow.postMessage(
      {
        protocol: EMBED_PROTOCOL,
        type: 'seeflow:set-theme',
        theme: colorScheme === 'dark' ? 'dark' : 'light',
      },
      '*',
    )
  }, [colorScheme])

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const data = event.data as { protocol?: unknown; type?: unknown } | null
      if (!data || data.protocol !== EMBED_PROTOCOL) return
      if (data.type === 'seeflow:close-orchestrator') {
        returnToDsh()
      }
      else if (data.type === 'seeflow:ready') {
        setLoaded(true)
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
    }
  }, [returnToDsh])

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
      {!loaded && (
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
            pointerEvents: 'none',
            zIndex: 1,
          }}
        >
          <span>{t('connecting')}</span>
          <span style={{ fontSize: 12, opacity: 0.85 }}>{t('offlineHint')}</span>
          <button
            type="button"
            onClick={() => {
              setLoaded(false)
              setReloadNonce(n => n + 1)
            }}
            style={{
              pointerEvents: 'auto',
              marginTop: 4,
              padding: '6px 12px',
              borderRadius: 6,
              border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
              background: 'var(--dsw-alias-bg-layer, transparent)',
              color: 'var(--dsw-alias-label-primary, inherit)',
              cursor: 'pointer',
              fontSize: 12,
            }}
          >
            {t('reload')}
          </button>
        </div>
      )}
      <iframe
        ref={iframeRef}
        title={t('title')}
        src={iframeSrc}
        onLoad={() => setLoaded(true)}
        style={{
          flex: 1,
          width: '100%',
          height: '100%',
          border: 'none',
          display: 'block',
          position: 'relative',
          zIndex: 2,
        }}
      />
    </div>
  )
}
