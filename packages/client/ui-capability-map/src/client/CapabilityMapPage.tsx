/**
 * Interactive Tech-Tree Capability Map page for DSH.
 * Displays 8 multi-agent control-plane domains, tiered progression tracks,
 * live lit/installed/unlit plugin statuses, an inspector drawer, and one-click jump actions.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { GlobalStandardProps, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import {
  CAPABILITY_CATALOG,
  CAPABILITY_DOMAINS,
  type CapabilityDomainDef,
  type CapabilityDomainId,
  type CapabilityMapSnapshot,
  type CapabilityOrigin,
  type CapabilityStatus,
  type CapabilityTier,
  type EvaluatedCapabilityNode,
} from '../capability-catalog.ts'
import { CapabilityMapCanvas } from './CapabilityMapCanvas.tsx'
import type { NS } from './index.ts'

export interface CapabilityMapPageInjected {
  readonly returnToDsh: () => void
  readonly onJump: (node: EvaluatedCapabilityNode, isZh: boolean) => void
  readonly onOpenInPluginManager: (node: EvaluatedCapabilityNode) => boolean
  readonly getLocaleLanguage: () => string
}

export type CapabilityMapPageProps =
  InjectFace<CapabilityMapPageInjected>
  & PropsLocale<typeof NS>
  & Pick<GlobalStandardProps, 'useTheme'>

type ViewMode = 'topo' | 'pcb' | 'grid'
type StatusFilter = 'all' | CapabilityStatus
type OriginFilter = 'all' | CapabilityOrigin
type MapTab = 'plugins' | 'skills'

const VIEW_MODE_STORAGE_KEY = 'dsh.capability-map.viewMode'

function loadSavedViewMode(): ViewMode {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY)
  }
  catch (_storageErr) {
    // Ignore storage access errors in restricted environments.
    return 'topo'
  }
  if (raw === 'topo' || raw === 'pcb' || raw === 'grid') return raw
  return 'topo'
}

function buildFallbackSnapshot(): CapabilityMapSnapshot {
  const nodes: EvaluatedCapabilityNode[] = CAPABILITY_CATALOG.map(n => ({
    ...n,
    status: 'missing',
    matchedPlugins: [],
  }))
  return {
    generatedAt: new Date().toISOString(),
    domains: CAPABILITY_DOMAINS,
    nodes,
    summary: {
      totalNodes: nodes.length,
      activeNodes: 0,
      disabledNodes: 0,
      missingNodes: nodes.length,
      officialNodes: nodes.filter(n => n.origin === 'official').length,
      customNodes: nodes.filter(n => n.origin === 'custom').length,
      communityNodes: nodes.filter(n => n.origin === 'community').length,
      activeLoaderCount: 0,
      activePresetRowCount: 0,
      installedProfileBundles: [],
      loadedSkillCount: 0,
    },
  }
}

const btnStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  height: 28,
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

function StatusDot({ status, accent }: { status: CapabilityStatus; accent: string }): ReactNode {
  if (status === 'active') {
    return (
      <span
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: accent,
          boxShadow: `0 0 0 3px ${accent}26`,
          flexShrink: 0,
          display: 'inline-block',
        }}
      />
    )
  }
  if (status === 'disabled') {
    return (
      <span
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: '#d97706',
          flexShrink: 0,
          display: 'inline-block',
        }}
      />
    )
  }
  return (
    <span
      style={{
        width: 8,
        height: 8,
        borderRadius: '50%',
        border: '1.5px dashed var(--dsw-alias-border-l2, #9ca3af)',
        background: 'transparent',
        flexShrink: 0,
        display: 'inline-block',
      }}
    />
  )
}

function ArrowIcon(): ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6H9.5" />
      <path d="M6.5 3L9.5 6L6.5 9" />
    </svg>
  )
}

function RefreshIcon(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13.5 8A5.5 5.5 0 1 1 12 4.2" />
      <path d="M12.5 2V4.8H9.7" />
    </svg>
  )
}

function ChevronIcon({ collapsed }: { collapsed: boolean }): ReactNode {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{
        transform: collapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
        transition: 'transform 140ms ease',
        flexShrink: 0,
      }}
    >
      <path d="M3.5 5.25L7 8.75L10.5 5.25" />
    </svg>
  )
}

function OriginBadge({ origin, t }: { origin: CapabilityOrigin; t: CapabilityMapPageProps['t'] }): ReactNode {
  const palette: Record<CapabilityOrigin, { color: string; bg: string; label: string }> = {
    official: { color: '#1d4ed8', bg: 'rgba(37,99,235,0.12)', label: t('originOfficial') },
    custom: { color: '#0e7490', bg: 'rgba(8,145,178,0.13)', label: t('originCustom') },
    community: { color: '#047857', bg: 'rgba(5,150,105,0.13)', label: t('originCommunity') },
    planned: { color: '#64748b', bg: 'rgba(100,116,139,0.13)', label: t('originPlanned') },
  }
  const style = palette[origin]
  return (
    <span
      style={{
        fontSize: 10,
        fontWeight: 600,
        padding: '1px 6px',
        borderRadius: 4,
        color: style.color,
        background: style.bg,
        flexShrink: 0,
        whiteSpace: 'nowrap',
      }}
    >
      {style.label}
    </span>
  )
}

export function CapabilityMapPage({
  returnToDsh,
  onJump,
  onOpenInPluginManager,
  getLocaleLanguage,
  useTheme,
  t,
}: CapabilityMapPageProps): ReactNode {
  const colorScheme = useTheme(s => s.active.colorScheme)
  const isDark = colorScheme === 'dark'
  const isZh = !getLocaleLanguage().toLowerCase().startsWith('en')

  const [snapshot, setSnapshot] = useState<CapabilityMapSnapshot>(buildFallbackSnapshot)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<MapTab>('plugins')
  const [viewMode, setViewMode] = useState<ViewMode>(loadSavedViewMode)
  const [animating, setAnimating] = useState(true)
  const [selectedDomain, setSelectedDomain] = useState<CapabilityDomainId | 'all'>('all')
  const [focusNonce, setFocusNonce] = useState(0)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all')
  const [collapsedDomains, setCollapsedDomains] = useState<ReadonlySet<CapabilityDomainId>>(() => new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedNodeId, setSelectedNodeId] = useState<string>('orch-seeflow')

  const handleSelectDomain = useCallback((next: CapabilityDomainId | 'all') => {
    setSelectedDomain(next)
    setFocusNonce(n => n + 1)
  }, [])

  const handleActivateNode = useCallback((node: EvaluatedCapabilityNode) => {
    onJump(node, isZh)
  }, [onJump, isZh])

  const toggleDomainCollapse = useCallback((domainId: CapabilityDomainId) => {
    setCollapsedDomains((prev) => {
      const next = new Set(prev)
      if (next.has(domainId)) next.delete(domainId)
      else next.add(domainId)
      return next
    })
  }, [])

  const handleSetViewMode = useCallback((next: ViewMode) => {
    setViewMode(next)
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, next)
    }
    catch (_err) {
      // Ignore storage persistence errors.
    }
  }, [])

  const fetchStatus = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch('/api/capability-map/status', { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as CapabilityMapSnapshot
      if (Array.isArray(data.nodes) && Array.isArray(data.domains)) {
        setSnapshot(data)
      }
    }
    catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : String(err))
    }
    finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchStatus()
  }, [fetchStatus])

  const domainMap = useMemo(() => {
    const map = new Map<CapabilityDomainId, CapabilityDomainDef>()
    for (const d of snapshot.domains) map.set(d.id, d)
    return map
  }, [snapshot.domains])

  const nodeMap = useMemo(() => {
    const map = new Map<string, EvaluatedCapabilityNode>()
    for (const n of snapshot.nodes) map.set(n.id, n)
    return map
  }, [snapshot.nodes])

  const filteredNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return snapshot.nodes.filter((node) => {
      if (selectedDomain !== 'all' && node.domainId !== selectedDomain) return false
      if (statusFilter !== 'all' && node.status !== statusFilter) return false
      if (originFilter !== 'all' && node.origin !== originFilter) return false
      if (q) {
        const hay = [
          node.titleZh,
          node.titleEn,
          node.summaryZh,
          node.summaryEn,
          ...node.displayPlugins,
          ...node.benchmarkRefs,
          ...node.matchedPlugins.map(m => m.moduleName),
        ].join(' ').toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [snapshot.nodes, selectedDomain, statusFilter, originFilter, searchQuery])

  const visibleNodeIdSet = useMemo(() => {
    const set = new Set<string>()
    for (const n of filteredNodes) set.add(n.id)
    return set
  }, [filteredNodes])

  const selectedNode = useMemo(() => {
    return nodeMap.get(selectedNodeId) ?? filteredNodes[0] ?? snapshot.nodes[0] ?? null
  }, [nodeMap, selectedNodeId, filteredNodes, snapshot.nodes])

  const unlockedBySelected = useMemo(() => {
    if (!selectedNode) return []
    return snapshot.nodes.filter(n => n.requires?.includes(selectedNode.id))
  }, [selectedNode, snapshot.nodes])

  const visibleDomains = useMemo(() => {
    const list = selectedDomain === 'all'
      ? snapshot.domains
      : snapshot.domains.filter(d => d.id === selectedDomain)
    return list.filter(d => filteredNodes.some(n => n.domainId === d.id))
  }, [snapshot.domains, selectedDomain, filteredNodes])

  const litPercent = snapshot.summary.totalNodes > 0
    ? Math.round((snapshot.summary.activeNodes / snapshot.summary.totalNodes) * 100)
    : 0

  const statusLabel = (status: CapabilityStatus): string => {
    if (status === 'active') return t('statusActive')
    if (status === 'disabled') return t('statusDisabled')
    return t('statusMissing')
  }

  const jumpButtonLabel = (node: EvaluatedCapabilityNode): string => {
    if (node.status === 'disabled') {
      const hasPluginPage = Boolean(
        node.pluginItemId
        || node.pluginBundleName
        || node.matchedPlugins.some(m => m.source === 'profile-bundle'),
      )
      if (hasPluginPage) return t('openInPluginManager')
      return t('enableViaChat')
    }
    if (node.status === 'missing') {
      return t('buildViaChat')
    }
    return isZh ? node.jumpTarget.labelZh : node.jumpTarget.labelEn
  }

  const diagnosticReason = (node: EvaluatedCapabilityNode): string | null => {
    if (node.status === 'missing') return t('reasonMissing')
    if (node.status !== 'disabled') return null
    switch (node.disabledReason) {
      case 'loader-disabled': return t('reasonLoaderDisabled')
      case 'preset-disabled': return t('reasonPresetDisabled')
      case 'profile-disabled': return t('reasonProfileDisabled')
      case 'repo-unmounted': return t('reasonRepoUnmounted')
      default: return t('reasonRepoUnmounted')
    }
  }

  const tierLabel = (tier: CapabilityTier): string => {
    if (tier === 1) return t('tier1')
    if (tier === 2) return t('tier2')
    return t('tier3')
  }

  const renderNodeCard = (node: EvaluatedCapabilityNode, domain: CapabilityDomainDef): ReactNode => {
    const isSelected = selectedNode?.id === node.id
    const isLit = node.status === 'active'
    const isInstalled = node.status === 'disabled'

    const borderColor = isSelected
      ? domain.accent
      : isLit
        ? `${domain.accent}66`
        : isInstalled
          ? '#d9770666'
          : 'var(--dsw-alias-border-l2, #d1d5db)'

    const bgColor = isSelected
      ? isDark ? `${domain.accent}1f` : `${domain.accent}12`
      : isLit
        ? 'var(--dsw-alias-bg-layer, #ffffff)'
        : isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)'

    return (
      <div
        key={node.id}
        role="button"
        tabIndex={0}
        onClick={() => { setSelectedNodeId(node.id) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setSelectedNodeId(node.id)
          }
        }}
        style={{
          padding: '10px 12px',
          borderRadius: 9,
          border: `1px ${node.status === 'missing' ? 'dashed' : 'solid'} ${borderColor}`,
          background: bgColor,
          cursor: 'pointer',
          transition: 'border-color 140ms ease, background 140ms ease, transform 120ms ease',
          opacity: node.status === 'missing' ? 0.72 : 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          minWidth: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <StatusDot status={node.status} accent={domain.accent} />
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: 'var(--dsw-alias-label-primary, inherit)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={isZh ? node.titleZh : node.titleEn}
            >
              {isZh ? node.titleZh : node.titleEn}
            </span>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <OriginBadge origin={node.origin} t={t} />
            <span
              style={{
                fontSize: 10,
                fontWeight: 600,
                padding: '1px 6px',
                borderRadius: 999,
                flexShrink: 0,
                color: isLit ? domain.accent : isInstalled ? '#b45309' : 'var(--dsw-alias-label-secondary, #6b7280)',
                background: isLit ? `${domain.accent}18` : isInstalled ? '#fef3c7' : 'var(--dsw-alias-bg-secondary, rgba(128,128,128,0.1))',
              }}
            >
              {node.autoDiscovered ? t('autoDiscoveredBadge') : statusLabel(node.status)}
            </span>
          </div>
        </div>

        <div
          style={{
            fontSize: 11.5,
            lineHeight: 1.45,
            maxHeight: 34,
            color: 'var(--dsw-alias-label-secondary, #6b7280)',
            overflow: 'hidden',
          }}
        >
          {isZh ? node.summaryZh : node.summaryEn}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 2 }}>
          <span
            style={{
              fontSize: 10.5,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              color: 'var(--dsw-alias-label-secondary, #6b7280)',
              background: 'var(--dsw-alias-bg-secondary, rgba(128,128,128,0.08))',
              padding: '2px 6px',
              borderRadius: 4,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '64%',
            }}
            title={node.displayPlugins.join(', ')}
          >
            {node.displayPlugins[0] ?? ''}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onJump(node, isZh)
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
              padding: '2px 7px',
              borderRadius: 5,
              border: `1px solid ${isLit ? `${domain.accent}55` : isInstalled ? '#d9770666' : 'var(--dsw-alias-border-l2, #d1d5db)'}`,
              background: isLit ? `${domain.accent}14` : isInstalled ? 'rgba(217,119,6,0.1)' : 'transparent',
              color: isLit ? domain.accent : isInstalled ? '#b45309' : 'var(--dsw-alias-label-secondary, #6b7280)',
              cursor: 'pointer',
              fontSize: 11,
              fontWeight: 500,
              flexShrink: 0,
            }}
          >
            <span>{jumpButtonLabel(node)}</span>
            <ArrowIcon />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        width: '100%',
        overflow: 'hidden',
        background: 'var(--dsw-alias-bg-base, var(--dsw-alias-bg-layer, #f9fafb))',
        color: 'var(--dsw-alias-label-primary, #111827)',
        paddingLeft: 'var(--dsh-frame-leading-clearance, 0px)',
      }}
    >
      {/* Top Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '12px 18px',
          borderBottom: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
          background: 'var(--dsw-alias-bg-layer, #ffffff)',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0, fontSize: 16, fontWeight: 700, letterSpacing: '-0.01em' }}>
              {t('title')}
            </h1>
            <div style={{ display: 'inline-flex', gap: 4, padding: 2, borderRadius: 7, background: 'var(--dsw-alias-bg-secondary, rgba(128,128,128,0.1))' }}>
              <button
                type="button"
                onClick={() => { setActiveTab('plugins') }}
                style={{
                  ...btnStyle,
                  height: 24,
                  border: 'none',
                  background: activeTab === 'plugins' ? 'var(--dsw-alias-bg-layer, #ffffff)' : 'transparent',
                  boxShadow: activeTab === 'plugins' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                {t('tabPlugins')}
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab('skills') }}
                style={{
                  ...btnStyle,
                  height: 24,
                  border: 'none',
                  color: activeTab === 'skills' ? 'var(--dsw-alias-label-primary, inherit)' : 'var(--dsw-alias-label-secondary, #6b7280)',
                  background: activeTab === 'skills' ? 'var(--dsw-alias-bg-layer, #ffffff)' : 'transparent',
                  boxShadow: activeTab === 'skills' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                {t('tabSkillsSoon')}
                {snapshot.summary.loadedSkillCount > 0 ? ` · ${snapshot.summary.loadedSkillCount}` : ''}
              </button>
            </div>
          </div>
          <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
            {t('subtitle')}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" onClick={() => { void fetchStatus() }} disabled={loading} style={btnStyle}>
            <RefreshIcon />
            <span>{loading ? t('refreshing') : t('refresh')}</span>
          </button>
          <button type="button" onClick={returnToDsh} style={btnStyle}>
            {t('returnChat')}
          </button>
        </div>
      </div>

      {/* Skills Roadmap Placeholder Tab */}
      {activeTab === 'skills' ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 32 }}>
          <div
            style={{
              maxWidth: 520,
              padding: 24,
              borderRadius: 12,
              border: '1px dashed var(--dsw-alias-border-l2, #d1d5db)',
              background: 'var(--dsw-alias-bg-layer, #ffffff)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 700 }}>{t('skillsRoadmapTitle')}</div>
            <div style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
              {t('skillsRoadmapDesc')}
            </div>
            <div style={{ display: 'flex', gap: 16, fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
              <span>{t('skillsDiscoveredStat')}: <strong>{snapshot.summary.loadedSkillCount}</strong></span>
              <span>{t('activePluginsStat')}: <strong>{snapshot.summary.activeLoaderCount + snapshot.summary.activePresetRowCount}</strong></span>
            </div>
            <div>
              <button type="button" onClick={() => { setActiveTab('plugins') }} style={primaryBtnStyle}>
                {t('tabPlugins')}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Progress & Filter Toolbar */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: '10px 18px',
              borderBottom: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
              background: 'var(--dsw-alias-bg-layer, #ffffff)',
            }}
          >
            {/* Row 1: Stats + Search + View toggle */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                    {t('litProgress')}
                  </span>
                  <div
                    style={{
                      width: 120,
                      height: 7,
                      borderRadius: 999,
                      background: 'var(--dsw-alias-bg-secondary, #e5e7eb)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${litPercent}%`,
                        height: '100%',
                        background: 'var(--dsw-alias-brand-primary, #2563eb)',
                        transition: 'width 240ms ease',
                      }}
                    />
                  </div>
                  <span style={{ fontSize: 12, fontWeight: 700 }}>
                    {snapshot.summary.activeNodes} / {snapshot.summary.totalNodes} ({litPercent}%)
                  </span>
                </div>

                <span style={{ fontSize: 11.5, color: '#d97706', fontWeight: 600 }}>
                  {t('filterDisabled')}: {snapshot.summary.disabledNodes}
                </span>
                <span style={{ fontSize: 11.5, color: 'var(--dsw-alias-label-secondary, #6b7280)', fontWeight: 600 }}>
                  {t('filterMissing')}: {snapshot.summary.missingNodes}
                </span>

                <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                  {t('activePluginsStat')}: <strong style={{ color: 'var(--dsw-alias-label-primary, inherit)' }}>{snapshot.summary.activeLoaderCount + snapshot.summary.activePresetRowCount}</strong>
                </span>

                {snapshot.summary.loadedSkillCount > 0 && (
                  <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                    {t('skillsDiscoveredStat')}: <strong style={{ color: 'var(--dsw-alias-label-primary, inherit)' }}>{snapshot.summary.loadedSkillCount}</strong>
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value) }}
                  placeholder={t('searchPlaceholder')}
                  style={{
                    height: 28,
                    width: 260,
                    padding: '0 10px',
                    borderRadius: 6,
                    border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
                    background: 'var(--dsw-alias-bg-base, transparent)',
                    color: 'var(--dsw-alias-label-primary, inherit)',
                    fontSize: 12,
                    outline: 'none',
                  }}
                />
                <div style={{ display: 'inline-flex', gap: 2 }}>
                  {(['all', 'active', 'disabled', 'missing'] as const).map(st => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => { setStatusFilter(st) }}
                      style={{
                        ...btnStyle,
                        height: 26,
                        padding: '0 8px',
                        fontSize: 11.5,
                        borderColor: statusFilter === st ? 'var(--dsw-alias-brand-primary, #2563eb)' : 'var(--dsw-alias-border-l2, #d1d5db)',
                        color: statusFilter === st ? 'var(--dsw-alias-brand-primary, #2563eb)' : 'var(--dsw-alias-label-secondary, #6b7280)',
                      }}
                    >
                      {st === 'all' ? t('filterAll') : st === 'active' ? t('filterActive') : st === 'disabled' ? t('filterDisabled') : t('filterMissing')}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'inline-flex', gap: 2 }}>
                  {(['all', 'official', 'custom', 'community'] as const).map(org => (
                    <button
                      key={org}
                      type="button"
                      onClick={() => { setOriginFilter(org) }}
                      style={{
                        ...btnStyle,
                        height: 26,
                        padding: '0 8px',
                        fontSize: 11.5,
                        borderColor: originFilter === org ? '#0891b2' : 'var(--dsw-alias-border-l2, #d1d5db)',
                        color: originFilter === org ? '#0891b2' : 'var(--dsw-alias-label-secondary, #6b7280)',
                      }}
                    >
                      {org === 'all' ? t('originAll') : org === 'official' ? t('originOfficial') : org === 'custom' ? t('originCustom') : t('originCommunity')}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'inline-flex', gap: 2 }}>
                  <button
                    type="button"
                    onClick={() => { handleSetViewMode('topo') }}
                    style={viewMode === 'topo' ? primaryBtnStyle : btnStyle}
                  >
                    {t('viewTopo')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { handleSetViewMode('pcb') }}
                    style={viewMode === 'pcb' ? primaryBtnStyle : btnStyle}
                  >
                    {t('viewPcb')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { handleSetViewMode('grid') }}
                    style={viewMode === 'grid' ? primaryBtnStyle : btnStyle}
                  >
                    {t('viewGrid')}
                  </button>
                </div>
                {viewMode !== 'grid' && (
                  <button
                    type="button"
                    onClick={() => { setAnimating(prev => !prev) }}
                    style={btnStyle}
                  >
                    {animating ? t('pauseAnim') : t('resumeAnim')}
                  </button>
                )}
              </div>
            </div>

            {/* Row 2: Domain Filter Pills */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => { handleSelectDomain('all') }}
                style={{
                  ...btnStyle,
                  height: 24,
                  padding: '0 9px',
                  fontSize: 11.5,
                  borderColor: selectedDomain === 'all' ? 'var(--dsw-alias-brand-primary, #2563eb)' : 'var(--dsw-alias-border-l2, #d1d5db)',
                  background: selectedDomain === 'all' ? 'var(--dsw-alias-brand-primary, #2563eb)' : 'transparent',
                  color: selectedDomain === 'all' ? '#ffffff' : 'var(--dsw-alias-label-secondary, #6b7280)',
                }}
              >
                {t('allDomains')} ({snapshot.summary.activeNodes}/{snapshot.summary.totalNodes})
              </button>
              {snapshot.domains.map((domain) => {
                const domainNodes = snapshot.nodes.filter(n => n.domainId === domain.id)
                const litCount = domainNodes.filter(n => n.status === 'active').length
                const active = selectedDomain === domain.id
                return (
                  <button
                    key={domain.id}
                    type="button"
                    onClick={() => { handleSelectDomain(domain.id) }}
                    style={{
                      ...btnStyle,
                      height: 24,
                      padding: '0 9px',
                      fontSize: 11.5,
                      borderColor: active ? domain.accent : 'var(--dsw-alias-border-l2, #d1d5db)',
                      background: active ? domain.accent : 'transparent',
                      color: active ? '#ffffff' : 'var(--dsw-alias-label-primary, inherit)',
                    }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: active ? '#ffffff' : domain.accent,
                        display: 'inline-block',
                      }}
                    />
                    <span>{isZh ? domain.nameZh : domain.nameEn}</span>
                    <span style={{ opacity: 0.78 }}>{litCount}/{domainNodes.length}</span>
                  </button>
                )
              })}
            </div>

            {loadError && (
              <div style={{ fontSize: 12, color: '#dc2626' }}>
                {t('loadError')} ({loadError})
              </div>
            )}
          </div>

          {/* Main Split: Interactive Map Canvas / Matrix + Right Inspector */}
          <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
            {/* Left Canvas or Matrix */}
            {viewMode === 'topo' || viewMode === 'pcb' ? (
              <div style={{ flex: 1, position: 'relative', display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
                <CapabilityMapCanvas
                  mode={viewMode}
                  isDark={isDark}
                  isZh={isZh}
                  animating={animating}
                  domains={snapshot.domains}
                  nodes={snapshot.nodes}
                  visibleNodeIds={visibleNodeIdSet}
                  focusedDomain={selectedDomain}
                  focusNonce={focusNonce}
                  selectedNodeId={selectedNode?.id ?? null}
                  onSelectNode={setSelectedNodeId}
                  onActivateNode={handleActivateNode}
                />
                <div
                  style={{
                    position: 'absolute',
                    left: 14,
                    bottom: 10,
                    padding: '4px 10px',
                    borderRadius: 6,
                    fontSize: 11,
                    background: isDark ? 'rgba(15,23,42,0.78)' : 'rgba(255,255,255,0.86)',
                    border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
                    color: 'var(--dsw-alias-label-secondary, #6b7280)',
                    pointerEvents: 'none',
                  }}
                >
                  {t('mapHint')}
                </div>
              </div>
            ) : (
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  minWidth: 0,
                  overflowY: 'auto',
                  overscrollBehavior: 'contain',
                  padding: '14px 18px 28px',
                  display: 'block',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, marginBottom: 10 }}>
                  <button
                    type="button"
                    onClick={() => { setCollapsedDomains(new Set()) }}
                    style={{ ...btnStyle, height: 24, fontSize: 11 }}
                  >
                    {t('expandAll')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setCollapsedDomains(new Set(snapshot.domains.map(d => d.id))) }}
                    style={{ ...btnStyle, height: 24, fontSize: 11 }}
                  >
                    {t('collapseAll')}
                  </button>
                </div>
                {visibleDomains.length === 0 ? (
                  <div style={{ padding: 32, textAlign: 'center', fontSize: 13, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                    {t('emptyMatch')}
                  </div>
                ) : (
                  visibleDomains.map((domain) => {
                    const domainNodes = filteredNodes.filter(n => n.domainId === domain.id)
                    const allDomainNodes = snapshot.nodes.filter(n => n.domainId === domain.id)
                    const domainLit = allDomainNodes.filter(n => n.status === 'active').length
                    const isCollapsed = collapsedDomains.has(domain.id)

                    return (
                      <section
                        key={domain.id}
                        style={{
                          marginBottom: 14,
                          borderRadius: 12,
                          border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
                          background: 'var(--dsw-alias-bg-layer, #ffffff)',
                        }}
                      >
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => { toggleDomainCollapse(domain.id) }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              toggleDomainCollapse(domain.id)
                            }
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 12,
                            padding: '10px 14px',
                            borderBottom: isCollapsed ? 'none' : '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
                            borderLeft: `4px solid ${domain.accent}`,
                            borderRadius: isCollapsed ? '12px' : '12px 12px 0 0',
                            cursor: 'pointer',
                            userSelect: 'none',
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <ChevronIcon collapsed={isCollapsed} />
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 14, fontWeight: 700 }}>
                                  {domain.order}. {isZh ? domain.nameZh : domain.nameEn}
                                </span>
                                <span
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 600,
                                    padding: '1px 7px',
                                    borderRadius: 999,
                                    color: domain.accent,
                                    background: `${domain.accent}18`,
                                  }}
                                >
                                  {domainLit} / {allDomainNodes.length}
                                </span>
                              </div>
                              <span style={{ fontSize: 11.5, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                                {isZh ? domain.subtitleZh : domain.subtitleEn}
                              </span>
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            {domain.benchmarkPlatforms.map(p => (
                              <span
                                key={p}
                                style={{
                                  fontSize: 10.5,
                                  padding: '2px 7px',
                                  borderRadius: 4,
                                  border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
                                  color: 'var(--dsw-alias-label-secondary, #6b7280)',
                                }}
                              >
                                {p}
                              </span>
                            ))}
                          </div>
                        </div>

                        {!isCollapsed && (
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                              gap: 10,
                              padding: 14,
                            }}
                          >
                            {domainNodes.map(node => renderNodeCard(node, domain))}
                          </div>
                        )}
                      </section>
                    )
                  })
                )}
              </div>
            )}

            {/* Right Inspector Drawer */}
            {selectedNode && (() => {
              const domain = domainMap.get(selectedNode.domainId) ?? snapshot.domains[0]
              if (!domain) return null
              return (
                <aside
                  style={{
                    width: 310,
                    flexShrink: 0,
                    borderLeft: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
                    background: 'var(--dsw-alias-bg-layer, #ffffff)',
                    padding: '16px 16px',
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 14,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: domain.accent, letterSpacing: '0.03em' }}>
                      {isZh ? domain.nameZh : domain.nameEn} · {tierLabel(selectedNode.tier)}
                    </span>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <OriginBadge origin={selectedNode.origin} t={t} />
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: 999,
                          color: selectedNode.status === 'active'
                            ? domain.accent
                            : selectedNode.status === 'disabled'
                              ? '#b45309'
                              : 'var(--dsw-alias-label-secondary, #6b7280)',
                          background: selectedNode.status === 'active'
                            ? `${domain.accent}1a`
                            : selectedNode.status === 'disabled'
                              ? 'rgba(217,119,6,0.16)'
                              : 'var(--dsw-alias-bg-secondary, rgba(128,128,128,0.12))',
                        }}
                      >
                        {statusLabel(selectedNode.status)}
                      </span>
                    </div>
                  </div>

                  <div>
                    <h2 style={{ margin: '0 0 6px', fontSize: 15, fontWeight: 700 }}>
                      {isZh ? selectedNode.titleZh : selectedNode.titleEn}
                    </h2>
                    <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.55, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                      {isZh ? selectedNode.summaryZh : selectedNode.summaryEn}
                    </p>
                  </div>

                  {(() => {
                    const reason = diagnosticReason(selectedNode)
                    if (!reason) return null
                    return (
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: 7,
                          fontSize: 11.5,
                          lineHeight: 1.5,
                          border: `1px solid ${selectedNode.status === 'disabled' ? '#d9770666' : 'var(--dsw-alias-border-l2, #d1d5db)'}`,
                          background: selectedNode.status === 'disabled' ? 'rgba(217,119,6,0.08)' : 'var(--dsw-alias-bg-secondary, rgba(128,128,128,0.06))',
                          color: 'var(--dsw-alias-label-primary, inherit)',
                        }}
                      >
                        {reason}
                      </div>
                    )
                  })()}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => { onJump(selectedNode, isZh) }}
                      style={{
                        ...primaryBtnStyle,
                        justifyContent: 'center',
                        height: 34,
                        background: selectedNode.status === 'active'
                          ? domain.accent
                          : selectedNode.status === 'disabled'
                            ? '#d97706'
                            : '#475569',
                        borderColor: selectedNode.status === 'active'
                          ? domain.accent
                          : selectedNode.status === 'disabled'
                            ? '#d97706'
                            : '#475569',
                      }}
                    >
                      <span>{jumpButtonLabel(selectedNode)}</span>
                      <ArrowIcon />
                    </button>
                    {(selectedNode.pluginBundleName || selectedNode.pluginItemId || selectedNode.matchedPlugins.some(m => m.source === 'profile-bundle')) && (
                      <button
                        type="button"
                        onClick={() => { onOpenInPluginManager(selectedNode) }}
                        style={{ ...btnStyle, justifyContent: 'center', height: 30 }}
                      >
                        <span>{t('openInPluginManager')}</span>
                        <ArrowIcon />
                      </button>
                    )}
                  </div>

                  {selectedNode.repoPackages && selectedNode.repoPackages.length > 0 && selectedNode.status === 'disabled' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 600, color: '#b45309' }}>
                        {t('repoPackagesTitle')}
                      </div>
                      {selectedNode.repoPackages.map(pkg => (
                        <code
                          key={pkg.name}
                          style={{
                            fontSize: 11,
                            padding: '5px 8px',
                            borderRadius: 6,
                            background: 'rgba(217,119,6,0.08)',
                            wordBreak: 'break-all',
                          }}
                        >
                          {pkg.name} ({pkg.path})
                        </code>
                      ))}
                    </div>
                  )}

                  {/* Bound Plugins */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                      {t('boundPlugins')}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {selectedNode.displayPlugins.map(pkg => (
                        <code
                          key={pkg}
                          style={{
                            fontSize: 11.5,
                            padding: '5px 8px',
                            borderRadius: 6,
                            background: 'var(--dsw-alias-bg-secondary, rgba(128,128,128,0.08))',
                            wordBreak: 'break-all',
                          }}
                        >
                          {pkg}
                        </code>
                      ))}
                    </div>
                  </div>

                  {/* Live Runtime Hits */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                      {t('runtimeHits')}
                    </div>
                    {selectedNode.matchedPlugins.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary, #9ca3af)' }}>
                        {t('noRuntimeHits')}
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        {selectedNode.matchedPlugins.map(hit => (
                          <div
                            key={`${hit.source}:${hit.id}:${hit.moduleName}`}
                            style={{
                              padding: '6px 8px',
                              borderRadius: 6,
                              border: '1px solid var(--dsw-alias-border-l2, #e5e7eb)',
                              fontSize: 11.5,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 2,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                              <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {hit.id}
                              </span>
                              <span style={{ fontSize: 10, color: hit.active ? '#059669' : '#d97706', fontWeight: 600 }}>
                                {hit.active ? 'ACTIVE' : hit.enabled ? 'ENABLED' : 'DISABLED'}
                              </span>
                            </div>
                            <span style={{ fontSize: 10.5, color: 'var(--dsw-alias-label-secondary, #6b7280)', wordBreak: 'break-all' }}>
                              {hit.moduleName} ({hit.source}{hit.presetId ? `:${hit.presetId}` : ''})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Prerequisites & Unlocks */}
                  {selectedNode.requires && selectedNode.requires.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                        {t('prerequisites')}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                        {selectedNode.requires.map((reqId) => {
                          const reqNode = nodeMap.get(reqId)
                          if (!reqNode) return null
                          return (
                            <button
                              key={reqId}
                              type="button"
                              onClick={() => { setSelectedNodeId(reqId) }}
                              style={{ ...btnStyle, height: 24, fontSize: 11 }}
                            >
                              {isZh ? reqNode.titleZh : reqNode.titleEn}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {unlockedBySelected.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                        {t('unlocks')}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                        {unlockedBySelected.map(child => (
                          <button
                            key={child.id}
                            type="button"
                            onClick={() => { setSelectedNodeId(child.id) }}
                            style={{ ...btnStyle, height: 24, fontSize: 11 }}
                          >
                            {isZh ? child.titleZh : child.titleEn}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Benchmark Refs */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #6b7280)' }}>
                      {t('benchmarkPlatforms')}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {selectedNode.benchmarkRefs.map(ref => (
                        <span
                          key={ref}
                          style={{
                            fontSize: 11,
                            padding: '2px 7px',
                            borderRadius: 4,
                            background: 'var(--dsw-alias-bg-secondary, rgba(128,128,128,0.1))',
                          }}
                        >
                          {ref}
                        </span>
                      ))}
                    </div>
                  </div>
                </aside>
              )
            })()}
          </div>
        </>
      )}
    </div>
  )
}
