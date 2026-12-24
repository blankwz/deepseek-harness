/**
 * Interactive 60fps Canvas renderer for DSH Capability Map.
 * Features:
 * - Two switchable animated map styles: 'topo' (Topographic Expedition) & 'pcb' (Cyber PCB Circuit)
 * - Smooth mouse-wheel zoom anchored at cursor + drag-to-pan + zoom controls
 * - Auto-fly & center-zoom camera when focusing a specific capability domain
 * - Cartographic Semantic Zoom (LOD) + screen-space label collision avoidance + hover tooltip pill
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type {
  CapabilityDomainDef,
  CapabilityDomainId,
  EvaluatedCapabilityNode,
} from '../capability-catalog.ts'

export type MapCanvasMode = 'topo' | 'pcb'

export interface CapabilityMapCanvasProps {
  readonly mode: MapCanvasMode
  readonly isDark: boolean
  readonly isZh: boolean
  readonly animating: boolean
  readonly domains: readonly CapabilityDomainDef[]
  readonly nodes: readonly EvaluatedCapabilityNode[]
  readonly visibleNodeIds: ReadonlySet<string>
  readonly focusedDomain: CapabilityDomainId | 'all'
  readonly focusNonce: number
  readonly selectedNodeId: string | null
  readonly onSelectNode: (nodeId: string) => void
  readonly onActivateNode: (node: EvaluatedCapabilityNode) => void
}

interface NodePos {
  x: number
  y: number
  radius: number
  icx?: number
  icy?: number
}

interface PulseRing {
  x: number
  y: number
  r: number
  alpha: number
  color: string
}

interface CameraState {
  scale: number
  tx: number
  ty: number
}

interface ScreenBox {
  x1: number
  y1: number
  x2: number
  y2: number
}

const MIN_SCALE = 0.65
const MAX_SCALE = 3.2

const DOMAIN_LANDMARKS: Record<CapabilityDomainId, { zh: string; en: string; rx: number; ry: number }> = {
  orchestration: { zh: '编排高原', en: 'Orchestration Plateau', rx: 0.20, ry: 0.26 },
  execution: { zh: '操控群岛', en: 'Execution Isles', rx: 0.50, ry: 0.21 },
  ui_interaction: { zh: '交互星湾', en: 'Generative Bay', rx: 0.80, ry: 0.26 },
  deliverables: { zh: '交付港湾', en: 'Deliverables Port', rx: 0.82, ry: 0.55 },
  channels_bots: { zh: '信使哨站', en: 'Bot Outpost', rx: 0.76, ry: 0.82 },
  tasks_governance: { zh: '调度要塞', en: 'Governance Citadel', rx: 0.49, ry: 0.83 },
  knowledge_skills: { zh: '智库秘境', en: 'Knowledge Ridge', rx: 0.21, ry: 0.80 },
  observability_security: { zh: '守望灯塔', en: 'Observability Beacon', rx: 0.17, ry: 0.52 },
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return `rgba(56,189,248,${alpha})`
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${alpha})`
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val))
}

function boxesOverlap(a: ScreenBox, b: ScreenBox, pad = 3): boolean {
  return !(a.x2 + pad < b.x1 || a.x1 - pad > b.x2 || a.y2 + pad < b.y1 || a.y1 - pad > b.y2)
}

function computeLayoutPositions(
  mode: MapCanvasMode,
  w: number,
  h: number,
  domains: readonly CapabilityDomainDef[],
  nodes: readonly EvaluatedCapabilityNode[],
): Map<string, NodePos> {
  const posMap = new Map<string, NodePos>()
  const cx = w * 0.5

  const nodesByDomain = new Map<CapabilityDomainId, EvaluatedCapabilityNode[]>()
  for (const n of nodes) {
    const arr = nodesByDomain.get(n.domainId)
    if (arr) arr.push(n)
    else nodesByDomain.set(n.domainId, [n])
  }

  if (mode === 'topo') {
    const spreadR = Math.min(w, h) * 0.09
    for (const d of domains) {
      const lm = DOMAIN_LANDMARKS[d.id]
      const icx = w * lm.rx
      const icy = h * lm.ry
      const list = nodesByDomain.get(d.id) ?? []
      list.forEach((n, i) => {
        const a = (i / Math.max(list.length, 1)) * Math.PI * 2 - Math.PI / 3
        const dist = list.length === 1 ? 0 : (i === 0 ? spreadR * 0.24 : spreadR * (0.74 + (n.tier - 1) * 0.19))
        posMap.set(n.id, {
          x: icx + Math.cos(a) * dist,
          y: icy + Math.sin(a) * dist,
          icx,
          icy,
          radius: n.tier === 1 ? 8.5 : 7.5,
        })
      })
    }
  }
  else {
    const leftDomains = domains.slice(0, 4)
    const rightDomains = domains.slice(4, 8)
    const placeSide = (doms: readonly CapabilityDomainDef[], dir: -1 | 1): void => {
      doms.forEach((d, rowIdx) => {
        const yBand = h * (0.18 + rowIdx * 0.22)
        const list = nodesByDomain.get(d.id) ?? []
        const maxSpan = Math.max(120, w * 0.43 - 92)
        const step = list.length > 1 ? Math.min(82, maxSpan / (list.length - 1)) : 0
        list.forEach((n, i) => {
          const x = cx + dir * (92 + i * step)
          const y = yBand + (i % 2 === 0 ? -15 : 15)
          posMap.set(n.id, { x, y, radius: 8 })
        })
      })
    }
    placeSide(leftDomains, -1)
    placeSide(rightDomains, 1)
  }
  return posMap
}

export function CapabilityMapCanvas({
  mode,
  isDark,
  isZh,
  animating,
  domains,
  nodes,
  visibleNodeIds,
  focusedDomain,
  focusNonce,
  selectedNodeId,
  onSelectNode,
  onActivateNode,
}: CapabilityMapCanvasProps): ReactNode {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const positionsRef = useRef<Map<string, NodePos>>(new Map())
  const hoveredIdRef = useRef<string | null>(null)
  const pulsesRef = useRef<PulseRing[]>([])
  const timeRef = useRef<number>(0)
  const sizeRef = useRef<{ w: number; h: number }>({ w: 800, h: 520 })

  const camRef = useRef<CameraState>({ scale: 1, tx: 0, ty: 0 })
  const targetCamRef = useRef<CameraState>({ scale: 1, tx: 0, ty: 0 })
  const dragRef = useRef<{ active: boolean; moved: boolean; startX: number; startY: number; origTx: number; origTy: number }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    origTx: 0,
    origTy: 0,
  })

  const [zoomPercent, setZoomPercent] = useState(100)
  const lastReportedZoomRef = useRef(100)

  const propsRef = useRef({
    mode,
    isDark,
    isZh,
    animating,
    domains,
    nodes,
    visibleNodeIds,
    focusedDomain,
    selectedNodeId,
    onSelectNode,
    onActivateNode,
  })
  propsRef.current = {
    mode,
    isDark,
    isZh,
    animating,
    domains,
    nodes,
    visibleNodeIds,
    focusedDomain,
    selectedNodeId,
    onSelectNode,
    onActivateNode,
  }

  // Smoothly fly and zoom to the selected domain (or reset to 100% overview on 'all')
  const focusCameraOnDomain = useCallback((domainId: CapabilityDomainId | 'all', mapMode: MapCanvasMode) => {
    const { w, h } = sizeRef.current
    if (domainId === 'all') {
      targetCamRef.current = { scale: 1, tx: 0, ty: 0 }
      return
    }
    const posMap = computeLayoutPositions(mapMode, w, h, propsRef.current.domains, propsRef.current.nodes)
    const domainNodes = propsRef.current.nodes.filter(n => n.domainId === domainId)
    if (domainNodes.length === 0) {
      targetCamRef.current = { scale: 1, tx: 0, ty: 0 }
      return
    }

    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const n of domainNodes) {
      const p = posMap.get(n.id)
      if (!p) continue
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
    }
    if (!Number.isFinite(minX)) return

    const padX = mapMode === 'topo' ? 110 : 120
    const padY = mapMode === 'topo' ? 105 : 90
    const boxW = Math.max(140, (maxX - minX) + padX * 2)
    const boxH = Math.max(120, (maxY - minY) + padY * 2)
    const fitScale = clamp(Math.min(w / boxW, h / boxH), 1.45, 2.35)
    const centerX = (minX + maxX) * 0.5
    const centerY = (minY + maxY) * 0.5

    targetCamRef.current = {
      scale: fitScale,
      tx: w * 0.5 - centerX * fitScale,
      ty: h * 0.5 - centerY * fitScale,
    }
  }, [])

  useEffect(() => {
    focusCameraOnDomain(focusedDomain, mode)
  }, [focusedDomain, focusNonce, mode, focusCameraOnDomain])

  // Trigger a gentle pulse when selectedNodeId changes
  useEffect(() => {
    if (!selectedNodeId) return
    const pos = positionsRef.current.get(selectedNodeId)
    const node = nodes.find(n => n.id === selectedNodeId)
    const dom = node ? domains.find(d => d.id === node.domainId) : undefined
    if (pos && dom) {
      pulsesRef.current.push({ x: pos.x, y: pos.y, r: 9, alpha: 0.95, color: dom.accent })
    }
  }, [selectedNodeId, nodes, domains])

  const zoomBy = useCallback((factor: number) => {
    const { w, h } = sizeRef.current
    const cur = targetCamRef.current
    const nextScale = clamp(cur.scale * factor, MIN_SCALE, MAX_SCALE)
    const ratio = nextScale / cur.scale
    const cx = w * 0.5
    const cy = h * 0.5
    targetCamRef.current = {
      scale: nextScale,
      tx: cx - (cx - cur.tx) * ratio,
      ty: cy - (cy - cur.ty) * ratio,
    }
  }, [])

  const resetCamera = useCallback(() => {
    targetCamRef.current = { scale: 1, tx: 0, ty: 0 }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const resize = (): void => {
      const rect = container.getBoundingClientRect()
      const w = Math.max(320, Math.floor(rect.width))
      const h = Math.max(280, Math.floor(rect.height))
      sizeRef.current = { w, h }
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(w * dpr)
      canvas.height = Math.floor(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (propsRef.current.focusedDomain !== 'all') {
        focusCameraOnDomain(propsRef.current.focusedDomain, propsRef.current.mode)
      }
    }

    resize()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
    observer?.observe(container)

    const screenToWorld = (sx: number, sy: number): { wx: number; wy: number } => {
      const cam = camRef.current
      return {
        wx: (sx - cam.tx) / cam.scale,
        wy: (sy - cam.ty) / cam.scale,
      }
    }

    const findNodeAtScreen = (sx: number, sy: number): EvaluatedCapabilityNode | null => {
      const { wx, wy } = screenToWorld(sx, sy)
      const cam = camRef.current
      let best: EvaluatedCapabilityNode | null = null
      let bestDist = Infinity
      for (const n of propsRef.current.nodes) {
        const pos = positionsRef.current.get(n.id)
        if (!pos) continue
        const d = Math.hypot(wx - pos.x, wy - pos.y)
        const hitR = Math.max(pos.radius + 7 / cam.scale, 15 / cam.scale)
        if (d <= hitR && d < bestDist) {
          best = n
          bestDist = d
        }
      }
      return best
    }

    const handleWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const sx = e.clientX - rect.left
      const sy = e.clientY - rect.top
      const zoomFactor = e.deltaY < 0 ? 1.14 : 1 / 1.14
      const cur = targetCamRef.current
      const nextScale = clamp(cur.scale * zoomFactor, MIN_SCALE, MAX_SCALE)
      const ratio = nextScale / cur.scale
      targetCamRef.current = {
        scale: nextScale,
        tx: sx - (sx - cur.tx) * ratio,
        ty: sy - (sy - cur.ty) * ratio,
      }
    }

    const handleMouseDown = (e: MouseEvent): void => {
      if (e.button !== 0) return
      dragRef.current = {
        active: true,
        moved: false,
        startX: e.clientX,
        startY: e.clientY,
        origTx: targetCamRef.current.tx,
        origTy: targetCamRef.current.ty,
      }
      canvas.style.cursor = 'grabbing'
    }

    const handleMouseMove = (e: MouseEvent): void => {
      if (!dragRef.current.active && e.target !== canvas) return
      const rect = canvas.getBoundingClientRect()
      const sx = e.clientX - rect.left
      const sy = e.clientY - rect.top

      if (dragRef.current.active) {
        const dx = e.clientX - dragRef.current.startX
        const dy = e.clientY - dragRef.current.startY
        if (Math.hypot(dx, dy) > 4) {
          dragRef.current.moved = true
        }
        targetCamRef.current = {
          ...targetCamRef.current,
          tx: dragRef.current.origTx + dx,
          ty: dragRef.current.origTy + dy,
        }
        camRef.current = { ...targetCamRef.current }
        return
      }

      const hit = findNodeAtScreen(sx, sy)
      hoveredIdRef.current = hit ? hit.id : null
      canvas.style.cursor = hit ? 'pointer' : 'grab'
    }

    const handleMouseUp = (): void => {
      if (!dragRef.current.active) return
      dragRef.current.active = false
      canvas.style.cursor = hoveredIdRef.current ? 'pointer' : 'grab'
    }

    const handleMouseLeave = (): void => {
      dragRef.current.active = false
      hoveredIdRef.current = null
      canvas.style.cursor = 'default'
    }

    const handleClick = (e: MouseEvent): void => {
      if (dragRef.current.moved) {
        dragRef.current.moved = false
        return
      }
      const rect = canvas.getBoundingClientRect()
      const hit = findNodeAtScreen(e.clientX - rect.left, e.clientY - rect.top)
      if (!hit) return
      const pos = positionsRef.current.get(hit.id)
      const dom = propsRef.current.domains.find(d => d.id === hit.domainId)
      if (pos && dom) {
        pulsesRef.current.push({ x: pos.x, y: pos.y, r: 9, alpha: 0.95, color: dom.accent })
      }
      propsRef.current.onSelectNode(hit.id)
    }

    const handleDoubleClick = (e: MouseEvent): void => {
      const rect = canvas.getBoundingClientRect()
      const hit = findNodeAtScreen(e.clientX - rect.left, e.clientY - rect.top)
      if (hit) propsRef.current.onActivateNode(hit)
    }

    canvas.addEventListener('wheel', handleWheel, { passive: false })
    canvas.addEventListener('mousedown', handleMouseDown)
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    canvas.addEventListener('mouseleave', handleMouseLeave)
    canvas.addEventListener('click', handleClick)
    canvas.addEventListener('dblclick', handleDoubleClick)

    let rafId = 0

    const draw = (): void => {
      const cur = propsRef.current
      if (cur.animating) timeRef.current += 0.016
      const t = timeRef.current
      const { w, h } = sizeRef.current
      const cx = w * 0.5
      const cy = h * 0.52

      // Smooth camera interpolation
      const cam = camRef.current
      const tgt = targetCamRef.current
      cam.scale += (tgt.scale - cam.scale) * 0.14
      cam.tx += (tgt.tx - cam.tx) * 0.14
      cam.ty += (tgt.ty - cam.ty) * 0.14

      const pct = Math.round(cam.scale * 100)
      if (Math.abs(pct - lastReportedZoomRef.current) >= 2) {
        lastReportedZoomRef.current = pct
        setZoomPercent(pct)
      }

      const posMap = computeLayoutPositions(cur.mode, w, h, cur.domains, cur.nodes)
      positionsRef.current = posMap

      const domainMap = new Map<CapabilityDomainId, { def: CapabilityDomainDef; idx: number }>()
      cur.domains.forEach((def, idx) => { domainMap.set(def.id, { def, idx }) })

      const nodesByDomain = new Map<CapabilityDomainId, EvaluatedCapabilityNode[]>()
      for (const n of cur.nodes) {
        const arr = nodesByDomain.get(n.domainId)
        if (arr) arr.push(n)
        else nodesByDomain.set(n.domainId, [n])
      }

      // ── 1. Fixed Screen-Space Background & Grid ───────────────────────────
      ctx.clearRect(0, 0, w, h)
      if (cur.mode === 'topo') {
        ctx.fillStyle = cur.isDark ? '#0c141c' : '#f4f7f9'
        ctx.fillRect(0, 0, w, h)
        ctx.strokeStyle = cur.isDark ? 'rgba(148,163,184,0.06)' : 'rgba(15,23,42,0.05)'
        ctx.lineWidth = 1
        const step = 48
        for (let x = ((cam.tx % step) + step) % step; x < w; x += step) {
          ctx.beginPath()
          ctx.moveTo(x, 0)
          ctx.lineTo(x, h)
          ctx.stroke()
        }
        for (let y = ((cam.ty % step) + step) % step; y < h; y += step) {
          ctx.beginPath()
          ctx.moveTo(0, y)
          ctx.lineTo(w, y)
          ctx.stroke()
        }
      }
      else {
        ctx.fillStyle = cur.isDark ? '#061311' : '#eef5f2'
        ctx.fillRect(0, 0, w, h)
        ctx.strokeStyle = cur.isDark ? 'rgba(16,185,129,0.065)' : 'rgba(5,150,105,0.08)'
        ctx.lineWidth = 1
        const step = 28
        for (let x = ((cam.tx % step) + step) % step; x < w; x += step) {
          ctx.beginPath()
          ctx.moveTo(x, 0)
          ctx.lineTo(x, h)
          ctx.stroke()
        }
        for (let y = ((cam.ty % step) + step) % step; y < h; y += step) {
          ctx.beginPath()
          ctx.moveTo(0, y)
          ctx.lineTo(w, y)
          ctx.stroke()
        }
      }

      // ── 2. World-Space Layer (Transformed by Camera) ──────────────────────
      ctx.save()
      ctx.translate(cam.tx, cam.ty)
      ctx.scale(cam.scale, cam.scale)

      if (cur.mode === 'topo') {
        const baseR = Math.min(w, h) * 0.118
        for (const d of cur.domains) {
          const lm = DOMAIN_LANDMARKS[d.id]
          const icx = w * lm.rx
          const icy = h * lm.ry
          const dIdx = domainMap.get(d.id)?.idx ?? 0
          const list = nodesByDomain.get(d.id) ?? []
          const anyVisible = list.some(n => cur.visibleNodeIds.has(n.id))
          const litCount = list.filter(n => n.status === 'active').length

          for (let ring = 1; ring <= 4; ring++) {
            const rr = baseR * (0.38 + ring * 0.22) + Math.sin(t * 1.15 + ring + dIdx * 0.7) * 2
            ctx.beginPath()
            for (let a = 0; a <= Math.PI * 2 + 0.12; a += 0.22) {
              const wobble = 1 + 0.08 * Math.sin(a * 3 + dIdx) + 0.05 * Math.cos(a * 5 + dIdx)
              const px = icx + Math.cos(a) * rr * wobble
              const py = icy + Math.sin(a) * rr * 0.78 * wobble
              if (a === 0) ctx.moveTo(px, py)
              else ctx.lineTo(px, py)
            }
            ctx.closePath()
            const alpha = anyVisible ? (cur.isDark ? 0.24 : 0.28) - ring * 0.035 : 0.05
            ctx.strokeStyle = hexToRgba(d.accent, Math.max(0.03, alpha))
            ctx.lineWidth = (ring === 1 ? 1.4 : 1) / Math.pow(cam.scale, 0.35)
            ctx.stroke()
          }

          const titleFont = clamp(11.5 / Math.pow(cam.scale, 0.45), 7.5, 13)
          ctx.font = `700 ${titleFont.toFixed(1)}px Inter, sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'bottom'
          ctx.fillStyle = hexToRgba(d.accent, anyVisible ? 0.95 : 0.28)
          const title = cur.isZh ? `${lm.zh} · ${d.nameZh.slice(0, 4)} (${litCount}/${list.length})` : `${lm.en} (${litCount}/${list.length})`
          ctx.fillText(title, icx, icy - baseR * 0.94)
        }
      }
      else {
        const leftDomains = cur.domains.slice(0, 4)
        const rightDomains = cur.domains.slice(4, 8)
        const busFont = clamp(10.5 / Math.pow(cam.scale, 0.45), 7, 12)
        ctx.font = `600 ${busFont.toFixed(1)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
        leftDomains.forEach((d, rowIdx) => {
          const yBand = h * (0.18 + rowIdx * 0.22)
          ctx.textAlign = 'left'
          ctx.textBaseline = 'bottom'
          ctx.fillStyle = hexToRgba(d.accent, cur.focusedDomain === 'all' || cur.focusedDomain === d.id ? 0.88 : 0.22)
          ctx.fillText(`BUS_0${rowIdx + 1} // ${cur.isZh ? d.nameZh : d.nameEn}`, 14, yBand - 24)
        })
        rightDomains.forEach((d, rowIdx) => {
          const yBand = h * (0.18 + rowIdx * 0.22)
          ctx.textAlign = 'right'
          ctx.textBaseline = 'bottom'
          ctx.fillStyle = hexToRgba(d.accent, cur.focusedDomain === 'all' || cur.focusedDomain === d.id ? 0.88 : 0.22)
          ctx.fillText(`${cur.isZh ? d.nameZh : d.nameEn} // BUS_0${rowIdx + 5}`, w - 14, yBand - 24)
        })
      }

      // Draw Edges & Animated Energy Particles
      for (const n of cur.nodes) {
        const pos = posMap.get(n.id)
        if (!pos) continue
        const domEntry = domainMap.get(n.domainId)
        const dom = domEntry?.def
        if (!dom) continue

        const visible = cur.visibleNodeIds.has(n.id)
        const isLit = n.status === 'active'
        const reqId = n.requires?.[0]
        const parentPos = reqId ? posMap.get(reqId) : (cur.mode === 'pcb' ? { x: cx, y: cy } : null)
        if (!parentPos) continue

        ctx.save()
        ctx.beginPath()
        if (cur.mode === 'pcb') {
          const midX = (parentPos.x + pos.x) * 0.5
          ctx.moveTo(parentPos.x, parentPos.y)
          ctx.lineTo(midX, parentPos.y)
          ctx.lineTo(midX, pos.y)
          ctx.lineTo(pos.x, pos.y)
        }
        else {
          ctx.moveTo(parentPos.x, parentPos.y)
          ctx.lineTo(pos.x, pos.y)
        }

        ctx.lineWidth = (isLit ? (cur.mode === 'pcb' ? 1.8 : 1.6) : 1.1) / Math.pow(cam.scale, 0.35)
        ctx.strokeStyle = !visible
          ? 'rgba(148,163,184,0.08)'
          : isLit
            ? hexToRgba(dom.accent, cur.mode === 'pcb' ? 0.65 : 0.6)
            : cur.isDark ? 'rgba(148,163,184,0.22)' : 'rgba(100,116,139,0.26)'

        if (!isLit || cur.mode === 'topo') {
          ctx.setLineDash(isLit ? [5, 4] : [3, 4])
        }
        ctx.stroke()
        ctx.setLineDash([])

        if (isLit && visible) {
          const speed = cur.mode === 'pcb' ? 0.85 : 0.45
          const phase = (t * speed + (domEntry.idx * 0.17) + n.tier * 0.29) % 1
          let px: number
          let py: number
          if (cur.mode === 'pcb') {
            const midX = (parentPos.x + pos.x) * 0.5
            if (phase < 0.33) {
              const k = phase / 0.33
              px = parentPos.x + (midX - parentPos.x) * k
              py = parentPos.y
            }
            else if (phase < 0.66) {
              const k = (phase - 0.33) / 0.33
              px = midX
              py = parentPos.y + (pos.y - parentPos.y) * k
            }
            else {
              const k = (phase - 0.66) / 0.34
              px = midX + (pos.x - midX) * k
              py = pos.y
            }
          }
          else {
            px = parentPos.x + (pos.x - parentPos.x) * phase
            py = parentPos.y + (pos.y - parentPos.y) * phase
          }
          ctx.beginPath()
          ctx.arc(px, py, (cur.mode === 'pcb' ? 2.6 : 2.3) / Math.pow(cam.scale, 0.3), 0, Math.PI * 2)
          ctx.fillStyle = cur.isDark ? '#ffffff' : dom.accent
          ctx.shadowColor = dom.accent
          ctx.shadowBlur = 9
          ctx.fill()
        }
        ctx.restore()
      }

      // Central CPU Die for PCB Mode
      if (cur.mode === 'pcb') {
        ctx.save()
        const pulse = 1 + Math.sin(t * 2.5) * 0.08
        const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 62 * pulse)
        glow.addColorStop(0, 'rgba(16,185,129,0.42)')
        glow.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = glow
        ctx.beginPath()
        ctx.arc(cx, cy, 62 * pulse, 0, Math.PI * 2)
        ctx.fill()

        ctx.strokeStyle = cur.isDark ? '#10b981' : '#059669'
        ctx.lineWidth = 1.6
        for (let p = -18; p <= 18; p += 9) {
          ctx.beginPath()
          ctx.moveTo(cx - 34, cy + p)
          ctx.lineTo(cx - 26, cy + p)
          ctx.moveTo(cx + 26, cy + p)
          ctx.lineTo(cx + 34, cy + p)
          ctx.moveTo(cx + p, cy - 34)
          ctx.lineTo(cx + p, cy - 26)
          ctx.moveTo(cx + p, cy + 26)
          ctx.lineTo(cx + p, cy + 34)
          ctx.stroke()
        }

        ctx.fillStyle = cur.isDark ? '#0f172a' : '#ffffff'
        ctx.strokeStyle = '#10b981'
        ctx.lineWidth = 2
        ctx.fillRect(cx - 26, cy - 26, 52, 52)
        ctx.strokeRect(cx - 26, cy - 26, 52, 52)
        ctx.fillStyle = cur.isDark ? '#f8fafc' : '#0f172a'
        ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('DSH', cx, cy - 5)
        ctx.fillStyle = '#10b981'
        ctx.font = '600 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        ctx.fillText('CORE', cx, cy + 8)
        ctx.restore()
      }

      // Draw Node Shapes (world space)
      for (const n of cur.nodes) {
        const pos = posMap.get(n.id)
        if (!pos) continue
        const domEntry = domainMap.get(n.domainId)
        const dom = domEntry?.def
        if (!dom) continue

        const visible = cur.visibleNodeIds.has(n.id)
        const isLit = n.status === 'active'
        const isInst = n.status === 'disabled'
        const isSel = n.id === cur.selectedNodeId
        const isHov = n.id === hoveredIdRef.current

        ctx.save()
        ctx.globalAlpha = visible ? 1 : 0.16

        if (isLit || isSel || isHov) {
          const haloR = pos.radius * (2.2 + Math.sin(t * 2.8 + domEntry.idx) * 0.18)
          const hg = ctx.createRadialGradient(pos.x, pos.y, 1, pos.x, pos.y, haloR)
          hg.addColorStop(0, hexToRgba(dom.accent, cur.isDark ? 0.5 : 0.35))
          hg.addColorStop(1, 'rgba(0,0,0,0)')
          ctx.fillStyle = hg
          ctx.beginPath()
          ctx.arc(pos.x, pos.y, haloR, 0, Math.PI * 2)
          ctx.fill()
        }

        ctx.beginPath()
        if (cur.mode === 'pcb') {
          const rr = pos.radius + (isSel || isHov ? 1.5 : 0)
          ctx.rect(pos.x - rr, pos.y - rr, rr * 2, rr * 2)
        }
        else {
          ctx.arc(pos.x, pos.y, pos.radius + (isSel || isHov ? 2 : 0), 0, Math.PI * 2)
        }

        if (isLit) {
          ctx.fillStyle = dom.accent
          ctx.fill()
          ctx.strokeStyle = isSel ? (cur.isDark ? '#ffffff' : '#0f172a') : (cur.isDark ? '#f8fafc' : '#ffffff')
          ctx.lineWidth = (isSel ? 2.4 : 1.4) / Math.pow(cam.scale, 0.35)
          ctx.stroke()
        }
        else if (isInst) {
          ctx.fillStyle = cur.isDark ? '#0f172a' : '#ffffff'
          ctx.fill()
          ctx.strokeStyle = '#d97706'
          ctx.lineWidth = 2 / Math.pow(cam.scale, 0.35)
          ctx.stroke()
        }
        else {
          ctx.fillStyle = cur.isDark ? '#0f172a' : '#ffffff'
          ctx.fill()
          ctx.strokeStyle = cur.isDark ? '#475569' : '#94a3b8'
          ctx.setLineDash([2.5, 2.5])
          ctx.lineWidth = 1.4 / Math.pow(cam.scale, 0.35)
          ctx.stroke()
          ctx.setLineDash([])
        }
        ctx.restore()
      }

      // Shockwave Pulses (world space)
      const pulses = pulsesRef.current
      for (let i = pulses.length - 1; i >= 0; i--) {
        const p = pulses[i]
        if (!p) continue
        p.r += 2.4 / Math.pow(cam.scale, 0.3)
        p.alpha -= 0.025
        if (p.alpha <= 0) {
          pulses.splice(i, 1)
          continue
        }
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
        ctx.strokeStyle = hexToRgba(p.color, p.alpha)
        ctx.lineWidth = 2 / Math.pow(cam.scale, 0.35)
        ctx.stroke()
      }

      ctx.restore()

      // ── 3. Screen-Space Semantic-Zoom Labels + Collision Avoidance ────────
      const placedBoxes: ScreenBox[] = []
      const domainDensity = new Map<CapabilityDomainId, number>()
      for (const n of cur.nodes) {
        domainDensity.set(n.domainId, (domainDensity.get(n.domainId) ?? 0) + 1)
      }

      // Priority order: hovered > selected > T1 > lit > T2 > T3
      const prioritized = [...cur.nodes].sort((a, b) => {
        const score = (n: EvaluatedCapabilityNode): number => {
          if (n.id === hoveredIdRef.current) return 100
          if (n.id === cur.selectedNodeId) return 90
          let s = 0
          if (n.tier === 1) s += 30
          else if (n.tier === 2) s += 15
          if (n.status === 'active') s += 10
          else if (n.status === 'disabled') s += 5
          return s
        }
        return score(b) - score(a)
      })

      for (const n of prioritized) {
        if (n.id === hoveredIdRef.current) continue // Hovered node gets a dedicated high-contrast tooltip pill below
        const visible = cur.visibleNodeIds.has(n.id)
        if (!visible) continue
        const pos = posMap.get(n.id)
        if (!pos) continue

        const isSel = n.id === cur.selectedNodeId
        const density = domainDensity.get(n.domainId) ?? 0
        const zoomedIn = cam.scale >= 1.32
        const deepZoom = cam.scale >= 1.75
        const isFocused = cur.focusedDomain === n.domainId

        // Semantic Zoom (LOD) rule:
        // When zoomed out on a dense domain (>= 4 nodes), only show selected + Tier 1 anchors;
        // reveal all non-colliding nodes automatically as user zooms in or focuses that domain.
        if (!isSel && !zoomedIn && !isFocused && density >= 4 && n.tier > 1) {
          continue
        }

        const sx = pos.x * cam.scale + cam.tx
        const sy = pos.y * cam.scale + cam.ty
        if (sx < -60 || sx > w + 60 || sy < -30 || sy > h + 30) continue

        const fullLabel = cur.isZh ? n.titleZh : n.titleEn
        const label = deepZoom || isSel ? fullLabel : (fullLabel.length > 10 ? `${fullLabel.slice(0, 9)}...` : fullLabel)

        ctx.font = isSel ? '600 11.5px Inter, sans-serif' : '500 10.5px Inter, sans-serif'
        const textW = ctx.measureText(label).width
        const textH = 14
        const labelY = sy + pos.radius * cam.scale + 5
        const box: ScreenBox = {
          x1: sx - textW * 0.5 - 3,
          y1: labelY - 1,
          x2: sx + textW * 0.5 + 3,
          y2: labelY + textH + 1,
        }

        // Skip if colliding with a higher-priority label (unless selected)
        if (!isSel && placedBoxes.some(b => boxesOverlap(b, box, 4))) {
          continue
        }
        placedBoxes.push(box)

        // Subtle pill backing for crisp legibility over contours/traces
        ctx.save()
        ctx.fillStyle = cur.isDark ? 'rgba(9,14,23,0.74)' : 'rgba(255,255,255,0.82)'
        ctx.beginPath()
        ctx.roundRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1, 4)
        ctx.fill()

        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        ctx.fillStyle = isSel
          ? (cur.isDark ? '#ffffff' : '#0f172a')
          : n.status === 'active'
            ? (cur.isDark ? '#e2e8f0' : '#1e293b')
            : n.status === 'disabled'
              ? (cur.isDark ? '#fcd34d' : '#b45309')
              : (cur.isDark ? '#94a3b8' : '#64748b')
        ctx.fillText(label, sx, labelY)

        // Deep-zoom secondary plugin subtitle
        if (deepZoom && n.displayPlugins[0]) {
          const sub = n.displayPlugins[0]
          ctx.font = '500 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
          ctx.fillStyle = cur.isDark ? '#94a3b8' : '#64748b'
          ctx.fillText(sub, sx, labelY + 14)
        }
        ctx.restore()
      }

      // ── 4. Fixed Compass Rose (Screen Space for Topo Mode) ────────────────
      if (cur.mode === 'topo') {
        const compX = w - 36
        const compY = 38
        ctx.save()
        ctx.strokeStyle = cur.isDark ? 'rgba(148,163,184,0.34)' : 'rgba(51,65,85,0.32)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.arc(compX, compY, 16, 0, Math.PI * 2)
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(compX, compY - 20)
        ctx.lineTo(compX, compY + 20)
        ctx.moveTo(compX - 20, compY)
        ctx.lineTo(compX + 20, compY)
        ctx.stroke()
        ctx.fillStyle = cur.isDark ? '#94a3b8' : '#475569'
        ctx.font = '700 9px Inter, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('N', compX, compY - 25)
        ctx.restore()
      }

      // ── 5. Hover Floating Tooltip Card (Always Readable On Top) ───────────
      if (hoveredIdRef.current) {
        const hov = cur.nodes.find(n => n.id === hoveredIdRef.current)
        const pos = hov ? posMap.get(hov.id) : undefined
        const dom = hov ? domainMap.get(hov.domainId)?.def : undefined
        if (hov && pos && dom) {
          const sx = pos.x * cam.scale + cam.tx
          const sy = pos.y * cam.scale + cam.ty
          const originTag = hov.origin === 'official'
            ? (cur.isZh ? '[官方]' : '[Official]')
            : hov.origin === 'custom'
              ? (cur.isZh ? '[自研]' : '[Custom]')
              : hov.origin === 'community'
                ? (cur.isZh ? '[第三方]' : '[Community]')
                : (cur.isZh ? '[缺口]' : '[Gap]')
          const title = `${originTag} ${cur.isZh ? hov.titleZh : hov.titleEn}`
          const pluginStr = hov.displayPlugins[0] ?? ''
          const statusStr = hov.status === 'active'
            ? (cur.isZh ? '已点亮 · 运行中' : 'Active')
            : hov.status === 'disabled'
              ? (cur.isZh ? '已有插件 · 未开启' : 'Owned · Disabled')
              : (cur.isZh ? '能力缺失 · 待建设' : 'Missing · Gap')
          const line2 = `${statusStr} · ${pluginStr}`

          ctx.save()
          ctx.font = '600 12px Inter, sans-serif'
          const w1 = ctx.measureText(title).width
          ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
          const w2 = ctx.measureText(line2).width
          const boxW = Math.max(w1, w2) + 22
          const boxH = 42
          const bx = clamp(sx - boxW * 0.5, 10, w - boxW - 10)
          const by = Math.max(10, sy - pos.radius * cam.scale - boxH - 12)

          ctx.fillStyle = cur.isDark ? 'rgba(15,23,42,0.95)' : 'rgba(255,255,255,0.97)'
          ctx.strokeStyle = dom.accent
          ctx.lineWidth = 1.4
          ctx.shadowColor = 'rgba(0,0,0,0.28)'
          ctx.shadowBlur = 12
          ctx.beginPath()
          ctx.roundRect(bx, by, boxW, boxH, 8)
          ctx.fill()
          ctx.shadowBlur = 0
          ctx.stroke()

          ctx.textAlign = 'left'
          ctx.textBaseline = 'top'
          ctx.font = '600 12px Inter, sans-serif'
          ctx.fillStyle = cur.isDark ? '#f8fafc' : '#0f172a'
          ctx.fillText(title, bx + 11, by + 7)

          ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
          ctx.fillStyle = dom.accent
          ctx.fillText(line2, bx + 11, by + 24)
          ctx.restore()
        }
      }

      rafId = requestAnimationFrame(draw)
    }

    rafId = requestAnimationFrame(draw)

    return () => {
      cancelAnimationFrame(rafId)
      observer?.disconnect()
      canvas.removeEventListener('wheel', handleWheel)
      canvas.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      canvas.removeEventListener('mouseleave', handleMouseLeave)
      canvas.removeEventListener('click', handleClick)
      canvas.removeEventListener('dblclick', handleDoubleClick)
    }
  }, [focusCameraOnDomain])

  const zoomBtnStyle: CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: 26,
    minWidth: 26,
    padding: '0 7px',
    borderRadius: 6,
    border: '1px solid var(--dsw-alias-border-l2, #d1d5db)',
    background: isDark ? 'rgba(15,23,42,0.85)' : 'rgba(255,255,255,0.92)',
    color: 'var(--dsw-alias-label-primary, inherit)',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
  }

  return (
    <div ref={containerRef} style={{ position: 'relative', flex: 1, minHeight: 0, width: '100%', height: '100%' }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
      <div
        style={{
          position: 'absolute',
          right: 14,
          bottom: 10,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          zIndex: 5,
        }}
      >
        <button type="button" onClick={() => { zoomBy(1 / 1.25) }} style={zoomBtnStyle} title={isZh ? '缩小' : 'Zoom out'}>
          -
        </button>
        <button type="button" onClick={resetCamera} style={{ ...zoomBtnStyle, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 11 }} title={isZh ? '重置视角' : 'Reset zoom'}>
          {zoomPercent}%
        </button>
        <button type="button" onClick={() => { zoomBy(1.25) }} style={zoomBtnStyle} title={isZh ? '放大' : 'Zoom in'}>
          +
        </button>
      </div>
    </div>
  )
}
