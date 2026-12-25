/**
 * Host Loader entry for @deepseek-ai/dsh-client-ui-sidebar-lessondeck.
 * - Automatically locates and starts headless lesson-gate (:47391) on demand.
 * - Contributes automatic Standing-on-Giants guidance through `ctx.systemPrompt`.
 * - Automatically runs idempotent project protection (`apply`) and 4h-cooled Personal Experience Radar.
 * - Serves same-origin `/api/lessondeck/*` routes for the DSH Right-Sidebar navigator.
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-system-prompt'
import {
  DEFAULT_LESSONDECK_PREFS,
  type DeckCleanCard,
  type DeckLearnRuntime,
  type DeckTechNodeItem,
  type DeckTechTreeDetail,
  type DeckTechTreeSummary,
  type LessonDeckOverviewPayload,
  type LessonDeckPrefs,
} from './shared/contract.ts'

const MAX_BODY_BYTES = 256 * 1024
const RADAR_COOLDOWN_MS = 4 * 3600 * 1000
const SPAWN_COOLDOWN_MS = 15_000

interface JsonObject {
  readonly [key: string]: unknown
}

function isRecord(val: unknown): val is JsonObject {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
}

function strOf(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback
}

function numOf(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback
}

function boolOf(val: unknown, fallback = false): boolean {
  return typeof val === 'boolean' ? val : fallback
}

function strArrayOf(val: unknown): string[] {
  return Array.isArray(val) ? val.filter((x): x is string => typeof x === 'string') : []
}

function prefsFilePath(): string {
  return join(homedir(), '.lesson-gate', 'dsh-deck-prefs.json')
}

function loadPrefs(): LessonDeckPrefs {
  const p = prefsFilePath()
  if (!existsSync(p)) return DEFAULT_LESSONDECK_PREFS
  let raw = ''
  try {
    raw = readFileSync(p, 'utf8')
  }
  catch (_readErr) {
    // Missing or unreadable config falls back to safe defaults.
    return DEFAULT_LESSONDECK_PREFS
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return DEFAULT_LESSONDECK_PREFS
    return {
      autoGiantMode: boolOf(parsed.autoGiantMode, true),
      autoPersonalRadar: boolOf(parsed.autoPersonalRadar, true),
      autoCloudSync: boolOf(parsed.autoCloudSync, true),
      autoDistillAndTree: boolOf(parsed.autoDistillAndTree, true),
    }
  }
  catch (_parseErr) {
    // Corrupted JSON falls back to default automation toggles.
    return DEFAULT_LESSONDECK_PREFS
  }
}

function savePrefs(patch: Partial<LessonDeckPrefs>): LessonDeckPrefs {
  const next: LessonDeckPrefs = { ...loadPrefs(), ...patch }
  const target = prefsFilePath()
  mkdirSync(dirname(target), { recursive: true })
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmp, target)
  }
  catch (renameErr) {
    try {
      rmSync(tmp, { force: true })
    }
    catch (_cleanupErr) {
      // Best-effort temp cleanup before propagating rename failure.
    }
    throw renameErr
  }
  return next
}

/**
 * Locate the local `lesson-gate` CLI binary across cross-platform user and workspace paths.
 * @returns Absolute executable path, or `null` when unavailable.
 */
export function locateLessonGateBinary(): string | null {
  const explicit = (process.env.LESSON_GATE_BIN ?? '').trim()
  if (explicit && existsSync(explicit)) return explicit

  const home = homedir()
  const isWin = process.platform === 'win32'
  const candidates = isWin
    ? [
        join(home, '.lesson-gate', 'engine', '.venv', 'Scripts', 'lesson-gate.exe'),
        join(home, 'AI_CODE', 'lesson', 'lesson-gate', '.venv', 'Scripts', 'lesson-gate.exe'),
        join(home, '.local', 'bin', 'lesson-gate.exe'),
      ]
    : [
        join(home, '.lesson-gate', 'engine', '.venv', 'bin', 'lesson-gate'),
        join(home, 'AI_CODE', 'lesson', 'lesson-gate', '.venv', 'bin', 'lesson-gate'),
        join(home, '.local', 'bin', 'lesson-gate'),
      ]

  for (const cand of candidates) {
    if (existsSync(cand)) return cand
  }

  const pathEnv = process.env.PATH ?? process.env.Path ?? ''
  const sep = isWin ? ';' : ':'
  const exts = isWin ? ['.exe', '.cmd', '.bat'] : ['']
  for (const dir of pathEnv.split(sep)) {
    const trimmed = dir.trim()
    if (!trimmed) continue
    for (const ext of exts) {
      const full = join(trimmed, `lesson-gate${ext}`)
      if (existsSync(full)) return full
    }
  }
  return null
}

function getBridgeBaseUrl(): string {
  return (process.env.LESSON_GATE_BRIDGE_URL ?? 'http://127.0.0.1:47391').replace(/\/+$/, '')
}

function getBridgePort(baseUrl: string): number {
  try {
    const u = new URL(baseUrl)
    const p = Number(u.port)
    return Number.isInteger(p) && p > 0 ? p : 47391
  }
  catch (_urlErr) {
    // Fallback to standard local port on malformed override URL.
    return 47391
  }
}

async function bridgeFetchJson(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  body?: JsonObject,
  timeoutMs = 3500,
): Promise<{ readonly ok: boolean; readonly data: JsonObject | null; readonly error?: string }> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => { ctrl.abort() }, timeoutMs)
  try {
    const res = await fetch(`${getBridgeBaseUrl()}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-lesson-gate': '1',
      },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      signal: ctrl.signal,
    })
    if (!res.ok) {
      return { ok: false, data: null, error: `HTTP ${res.status}` }
    }
    const parsed: unknown = await res.json()
    return { ok: true, data: isRecord(parsed) ? parsed : {} }
  }
  catch (err) {
    return { ok: false, data: null, error: err instanceof Error ? err.message : String(err) }
  }
  finally {
    clearTimeout(timer)
  }
}

let lastSpawnAt = 0
let bootPromise: Promise<boolean> | null = null

async function ensureGateDaemonOnline(force = false): Promise<boolean> {
  const probe = await bridgeFetchJson('/api/bridge/v1/health', 'GET', undefined, 1500)
  if (probe.ok && probe.data && boolOf(probe.data.ok)) {
    return true
  }
  if (bootPromise) return bootPromise

  const now = Date.now()
  if (!force && now - lastSpawnAt < SPAWN_COOLDOWN_MS) {
    return false
  }
  lastSpawnAt = now

  const bin = locateLessonGateBinary()
  if (!bin) return false
  const port = getBridgePort(getBridgeBaseUrl())

  bootPromise = (async () => {
    try {
      const child = spawn(bin, ['web', '--port', String(port)], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      child.unref()
      for (let i = 0; i < 12; i++) {
        await new Promise<void>((r) => { setTimeout(r, 350) })
        const check = await bridgeFetchJson('/api/bridge/v1/health', 'GET', undefined, 1200)
        if (check.ok && check.data && boolOf(check.data.ok)) {
          return true
        }
      }
      return false
    }
    catch (_spawnErr) {
      // Headless daemon spawn failure degrades gracefully to offline mode.
      return false
    }
    finally {
      bootPromise = null
    }
  })()

  return bootPromise
}

function loadOfflineCards(hubDirHint: string): DeckCleanCard[] {
  const home = homedir()
  const candidates = [
    hubDirHint,
    join(home, 'AI_CODE', 'lesson', 'lesson-gate-data'),
    join(home, 'lesson-gate-data'),
  ].filter(Boolean)

  for (const dir of candidates) {
    const cardsPath = join(dir, 'deck-export', 'cards.json')
    if (!existsSync(cardsPath)) continue
    let raw = ''
    try {
      raw = readFileSync(cardsPath, 'utf8')
    }
    catch (_readErr) {
      // Skip unreadable candidate export file.
      continue
    }
    try {
      const parsed: unknown = JSON.parse(raw)
      if (!isRecord(parsed) || !Array.isArray(parsed.items)) continue
      const out: DeckCleanCard[] = []
      for (const item of parsed.items.slice(0, 24)) {
        if (!isRecord(item)) continue
        const summary = strOf(item.summary)
        const copyText = strOf(item.copyText)
        const trustBadge: DeckCleanCard['trustBadge'] = summary.includes('含脚本') || copyText.includes('含脚本')
          ? 'has_scripts'
          : (summary.includes('外链') || copyText.includes('外链'))
              ? 'external_links'
              : 'pure_knowledge'
        out.push({
          id: strOf(item.id, `card-${out.length}`),
          kind: strOf(item.kind, 'kb_card'),
          title: strOf(item.title),
          summary,
          copyText,
          trustBadge,
        })
      }
      return out
    }
    catch (_jsonErr) {
      // Ignore malformed export file and continue probing remaining paths.
      continue
    }
  }
  return []
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded || res.destroyed) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

async function readJsonBody(req: IncomingMessage): Promise<JsonObject | null> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) return null
    chunks.push(buf)
  }
  if (chunks.length === 0) return {}
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return isRecord(parsed) ? parsed : null
  }
  catch (_parseErr) {
    // Reject malformed JSON request payloads cleanly with null.
    return null
  }
}

/**
 * Activate the LessonDeck Host half:
 * - Auto-boots headless `lesson-gate` in the background;
 * - Injects dynamic Standing-on-Giants guidance into `ctx.systemPrompt`;
 * - Registers same-origin `/api/lessondeck/*` HTTP endpoints for the Right-Sidebar Deck UI.
 * @param ctx - Host Cordis plugin context.
 */
export function apply(ctx: Context): void {
  const autoProtectedCwds = new Set<string>()
  let lastRadarScanAt = 0

  // Kick off non-blocking background boot probe at startup
  void ensureGateDaemonOnline(false)

  ctx.inject(['systemPrompt'], (sysCtx) => {
    sysCtx.effect(() => sysCtx.systemPrompt.section({
      name: 'behavior:lesson-gate-giant',
      order: 860,
      interpolate: false,
      text: () => {
        const prefs = loadPrefs()
        if (!prefs.autoGiantMode) return ''
        const bin = locateLessonGateBinary()
        const cmd = bin ? `"${bin}"` : 'lesson-gate'
        return [
          '[Standing on Giants & Error Prevention (lesson-gate)]',
          `- Before implementing non-trivial modules or architecture changes, consult mature tech-tree cartridges and verified pitfalls via \`${cmd} giant consult "<task>" --project "."\` instead of hand-rolling wheels from scratch.`,
          `- When a workspace contains \`.lesson-gate/\`, run \`${cmd} check "."\` before claiming code edits are complete.`,
        ].join('\n')
      },
    }), 'ui-sidebar-lessondeck: giant system prompt')
  })

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(function* () {
      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/lessondeck/overview',
        async handler(req, res) {
          if (req.method !== 'GET') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          const parsedUrl = new URL(req.url ?? '/api/lessondeck/overview', 'http://127.0.0.1')
          const rawCwd = parsedUrl.searchParams.get('cwd')?.trim() ?? ''
          const cwd = rawCwd && existsSync(rawCwd) ? resolve(rawCwd) : rawCwd
          const prefs = loadPrefs()
          const online = await ensureGateDaemonOnline(false)
          const bin = locateLessonGateBinary()
          const gateBinHint = bin ? `"${bin}"` : 'lesson-gate'
          const bridgePort = getBridgePort(getBridgeBaseUrl())

          if (!online) {
            const offlinePayload: LessonDeckOverviewPayload = {
              ok: true,
              bridgeOnline: false,
              bridgePort,
              gateVersion: '',
              gateBinHint,
              ghAuthenticated: true,
              ghMessage: '',
              cwd,
              projectProtected: Boolean(cwd && existsSync(join(cwd, '.lesson-gate'))),
              projectStacks: [],
              counts: { lessons: 0, rules: 0, skillItems: 0, sourceRepos: 0, refinedSpecs: 0 },
              prefs,
              learn: {
                running: false,
                stopping: false,
                elapsedSec: 0,
                remainingSec: null,
                stageLabel: '',
                defaultModel: '',
                models: [],
                latestLine: '',
              },
              trees: [],
              cards: loadOfflineCards(''),
            }
            sendJson(res, 200, offlinePayload)
            return
          }

          // Background zero-click project protection & 4h-cooled Personal Experience Radar
          if (cwd && prefs.autoGiantMode && !autoProtectedCwds.has(cwd) && existsSync(cwd)) {
            autoProtectedCwds.add(cwd)
            if (!existsSync(join(cwd, '.lesson-gate'))) {
              void bridgeFetchJson('/api/bridge/v1/apply', 'POST', {
                project: cwd,
                hooks: true,
                install: true,
                ci: false,
              }, 8000)
            }
          }
          if (prefs.autoPersonalRadar && Date.now() - lastRadarScanAt >= RADAR_COOLDOWN_MS) {
            lastRadarScanAt = Date.now()
            void bridgeFetchJson('/api/memory/learn', 'POST', {}, 10_000)
          }

          const [healthRes, dshRes, stackRes, treesRes, idleRes, modelsRes, specsRes] = await Promise.all([
            bridgeFetchJson('/api/bridge/v1/health'),
            bridgeFetchJson('/api/bridge/v1/dsh-status'),
            cwd ? bridgeFetchJson('/api/bridge/v1/detect-stack', 'POST', { project: cwd }) : Promise.resolve({ ok: false, data: null }),
            bridgeFetchJson('/api/bridge/v1/tech-trees'),
            bridgeFetchJson('/api/idle-learn/status?since=0'),
            bridgeFetchJson('/api/models'),
            bridgeFetchJson('/api/bridge/v1/specs-summary'),
          ])

          const hData = healthRes.data ?? {}
          const countsObj = isRecord(hData.counts) ? hData.counts : {}
          const hubDir = strOf(hData.hub)
          const gateVersion = strOf(hData.buildTag) || (strOf(hData.version) ? `v${strOf(hData.version)}` : '')

          const dshData = dshRes.data ?? {}
          const ghAuthenticated = dshRes.ok ? boolOf(dshData.ghAuthenticated, true) : true
          const ghMessage = strOf(dshData.ghMessage)

          const projectStacks = stackRes.data ? strArrayOf(stackRes.data.stacks) : []
          const projectProtected = Boolean(cwd && existsSync(join(cwd, '.lesson-gate')))

          const rawTrees = treesRes.data && Array.isArray(treesRes.data.trees) ? treesRes.data.trees : []
          const trees: DeckTechTreeSummary[] = []
          for (const t of rawTrees) {
            if (!isRecord(t)) continue
            const treeId = strOf(t.slug) || strOf(t.tree_id)
            if (!treeId) continue
            trees.push({
              treeId,
              name: strOf(t.title) || strOf(t.name, treeId),
              category: strOf(t.source_mode, 'general'),
              totalNodes: numOf(t.total_nodes),
              litNodes: numOf(t.lit_nodes),
              cartridgeCount: numOf(t.total_cartridges) || numOf(t.cartridge_count),
              languages: strArrayOf(t.languages),
            })
          }

          const idleData = idleRes.data ?? {}
          const stageInfo = isRecord(idleData.stage_info) ? idleData.stage_info : null
          const idleLogs = strArrayOf(idleData.log)
          const latestLine = idleLogs.length > 0 ? (idleLogs[idleLogs.length - 1] ?? '') : ''

          const modelIds = new Set<string>(strArrayOf(idleData.models))
          const defModel = strOf(idleData.model_default)
          if (defModel) modelIds.add(defModel)
          if (modelsRes.data && Array.isArray(modelsRes.data.models)) {
            for (const m of modelsRes.data.models) {
              if (isRecord(m) && strOf(m.id)) modelIds.add(strOf(m.id))
            }
          }

          const learn: DeckLearnRuntime = {
            running: boolOf(idleData.running),
            stopping: boolOf(idleData.stopping),
            elapsedSec: numOf(idleData.elapsed),
            remainingSec: stageInfo && typeof stageInfo.remaining_sec === 'number' ? stageInfo.remaining_sec : null,
            stageLabel: stageInfo ? (strOf(stageInfo.label) || strOf(stageInfo.phase)) : '',
            defaultModel: defModel || [...modelIds][0] || '',
            models: [...modelIds],
            latestLine,
          }

          const spData = specsRes.data ?? {}
          const payload: LessonDeckOverviewPayload = {
            ok: true,
            bridgeOnline: true,
            bridgePort,
            gateVersion,
            gateBinHint,
            ghAuthenticated,
            ghMessage,
            cwd,
            projectProtected,
            projectStacks,
            counts: {
              lessons: numOf(countsObj.lessons),
              rules: numOf(countsObj.rules),
              skillItems: numOf(countsObj.skill_items),
              sourceRepos: numOf(spData.source_repos_count),
              refinedSpecs: numOf(spData.specs_count) + numOf(spData.refined_rules_count),
            },
            prefs,
            learn,
            trees,
            cards: loadOfflineCards(hubDir),
          }
          sendJson(res, 200, payload)
        },
      })

      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/lessondeck/action',
        async handler(req, res) {
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          const body = await readJsonBody(req)
          if (!body) {
            sendJson(res, 400, { ok: false, error: 'Invalid JSON payload' })
            return
          }
          const action = strOf(body.action).trim()

          if (action === 'ensure-engine') {
            const online = await ensureGateDaemonOnline(true)
            sendJson(res, 200, { ok: online })
            return
          }

          if (action === 'set-prefs') {
            const patch: Partial<LessonDeckPrefs> = {
              ...(typeof body.autoGiantMode === 'boolean' ? { autoGiantMode: body.autoGiantMode } : {}),
              ...(typeof body.autoPersonalRadar === 'boolean' ? { autoPersonalRadar: body.autoPersonalRadar } : {}),
              ...(typeof body.autoCloudSync === 'boolean' ? { autoCloudSync: body.autoCloudSync } : {}),
              ...(typeof body.autoDistillAndTree === 'boolean' ? { autoDistillAndTree: body.autoDistillAndTree } : {}),
            }
            const next = savePrefs(patch)
            ctx.emit('system-prompt/change')
            sendJson(res, 200, { ok: true, prefs: next })
            return
          }

          await ensureGateDaemonOnline(false)

          if (action === 'protect-project') {
            const cwd = strOf(body.cwd).trim()
            if (!cwd) {
              sendJson(res, 400, { ok: false, error: 'Missing workspace directory' })
              return
            }
            const out = await bridgeFetchJson('/api/bridge/v1/apply', 'POST', {
              project: cwd,
              hooks: true,
              install: true,
              ci: false,
            }, 10_000)
            const rules = out.data && Array.isArray(out.data.rules) ? out.data.rules.length : 0
            sendJson(res, 200, { ok: out.ok, rulesCount: rules, error: out.error })
            return
          }

          if (action === 'tech-tree-detail') {
            const treeId = strOf(body.treeId).trim()
            if (!treeId) {
              sendJson(res, 400, { ok: false, error: 'Missing treeId' })
              return
            }
            const out = await bridgeFetchJson(`/api/bridge/v1/tech-tree?slug=${encodeURIComponent(treeId)}`)
            if (!out.ok || !out.data) {
              sendJson(res, 200, { ok: false, error: out.error ?? 'Failed to load tech tree' })
              return
            }
            const treeObj = isRecord(out.data.tree) ? out.data.tree : out.data
            const rawNodes = Array.isArray(out.data.nodes) ? out.data.nodes : []
            const nodes: DeckTechNodeItem[] = []
            for (const n of rawNodes) {
              if (!isRecord(n)) continue
              const nodeId = strOf(n.node_slug) || strOf(n.id)
              if (!nodeId) continue
              const status = strOf(n.effective_status) || strOf(n.status)
              nodes.push({
                nodeId,
                title: strOf(n.title, nodeId),
                summary: strOf(n.summary),
                lit: status === 'lit' || numOf(n.slot_filled) > 0 || numOf(n.total_cartridges) > 0,
                languages: strArrayOf(n.languages_covered),
                cartridges: [],
              })
            }
            const detail: DeckTechTreeDetail = {
              treeId,
              name: strOf(treeObj.title) || strOf(treeObj.name, treeId),
              description: strOf(treeObj.domain_goal) || strOf(treeObj.description),
              nodes,
            }
            sendJson(res, 200, { ok: true, detail })
            return
          }

          if (action === 'learn-start') {
            const prefs = loadPrefs()
            const target = strOf(body.target).trim()
            if (target) {
              await bridgeFetchJson('/api/wishlist', 'POST', { target }, 5000)
            }
            const out = await bridgeFetchJson('/api/idle-learn/start', 'POST', {
              duration: strOf(body.duration, '2h'),
              ...(strOf(body.model) ? { model: strOf(body.model) } : {}),
              workers: 4,
              ignore_budget: true,
              online: true,
              rebrew_first: prefs.autoDistillAndTree,
              sync: prefs.autoCloudSync,
            }, 8000)
            const errMsg = out.data ? strOf(out.data.error) : out.error
            sendJson(res, 200, { ok: out.ok && !errMsg, error: errMsg })
            return
          }

          if (action === 'learn-stop') {
            const out = await bridgeFetchJson('/api/idle-learn/stop', 'POST', {}, 5000)
            sendJson(res, 200, { ok: out.ok, error: out.error })
            return
          }

          if (action === 'radar-scan') {
            lastRadarScanAt = Date.now()
            const out = await bridgeFetchJson('/api/memory/learn', 'POST', {}, 15_000)
            const learned = out.data ? numOf(out.data.learned) : 0
            sendJson(res, 200, { ok: out.ok, learned, error: out.error })
            return
          }

          if (action === 'export-pairing') {
            const out = await bridgeFetchJson('/api/bridge/v1/storage-channels/pairing-code', 'POST', {
              action: 'export',
              channel_id: '',
            })
            sendJson(res, 200, { ok: out.ok, code: out.data ? strOf(out.data.code) : '', error: out.error })
            return
          }

          if (action === 'import-pairing') {
            const code = strOf(body.code).trim()
            const imp = await bridgeFetchJson('/api/bridge/v1/storage-channels/pairing-code', 'POST', {
              action: 'import',
              code,
            }, 10_000)
            if (!imp.ok) {
              sendJson(res, 200, { ok: false, error: imp.error ?? 'Invalid pairing code' })
              return
            }
            const syn = await bridgeFetchJson('/api/bridge/v1/storage-channels/sync-now', 'POST', {}, 25_000)
            sendJson(res, 200, {
              ok: syn.ok,
              pulled: syn.data ? numOf(syn.data.pulled_rows) : 0,
              pushed: syn.data ? numOf(syn.data.pushed_rows) : 0,
              error: syn.error,
            })
            return
          }

          if (action === 'sync-now') {
            const syn = await bridgeFetchJson('/api/bridge/v1/storage-channels/sync-now', 'POST', {}, 25_000)
            sendJson(res, 200, {
              ok: syn.ok,
              pulled: syn.data ? numOf(syn.data.pulled_rows) : 0,
              pushed: syn.data ? numOf(syn.data.pushed_rows) : 0,
              error: syn.error,
            })
            return
          }

          sendJson(res, 400, { ok: false, error: `Unknown action: ${action}` })
        },
      })
    }, 'ui-sidebar-lessondeck: host routes')
  })
}
