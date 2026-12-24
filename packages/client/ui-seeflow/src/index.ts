/**
 * Host Loader entry for @deepseek-ai/dsh-client-ui-seeflow.
 * Exposes local bridge routes on DSH's WebServer so the Seeflow panel can:
 * - check Seeflow connection status
 * - read and persist Seeflow URL / local repo path / auto-start / last graph ID
 * - start and stop the local Seeflow server in one click
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-system-prompt'

const DEFAULT_SEEFLOW_URL = 'http://127.0.0.1:5173'
const DEFAULT_REPO_CANDIDATES = [
  ...(process.env.SEEFLOW_REPO_DIR?.trim() ? [resolve(process.env.SEEFLOW_REPO_DIR.trim())] : []),
  resolve(process.cwd(), '..', '202611_Seeflow'),
  resolve(process.cwd(), '..', 'Seeflow'),
  resolve(process.cwd(), '..', '..', '202611_Seeflow'),
  resolve(process.cwd(), '..', '..', 'Seeflow'),
]
const MAX_BODY_BYTES = 256 * 1024

export interface SeeflowBridgeConfig {
  seeflowUrl: string
  seeflowRepoDir: string
  autoStart: boolean
  lastGraphId: string
}

export interface ActiveSeeflowAgent {
  id: string
  name: string
  description: string
  nodeCount: number
  edgeCount: number
  systemPrompt: string
  updatedAt: string
  skillBroker?: Record<string, unknown> | null
}

interface ActiveSkillBrokerHandle {
  stop(): Promise<void> | void
}

type ConnectionState = 'connected' | 'starting' | 'offline'

interface BridgeRuntime {
  child: ChildProcess | null
  starting: boolean
  lastError: string | null
  recentOutput: string[]
  activeAgent: ActiveSeeflowAgent | null
  activeSkillBroker: ActiveSkillBrokerHandle | null
  skillBrokerStatus: { active: boolean; entryCount: number; error: string | null }
}

function resolveDefaultRepoDir(): string {
  for (const candidate of DEFAULT_REPO_CANDIDATES) {
    if (existsSync(join(candidate, 'package.json'))) return candidate
  }
  return DEFAULT_REPO_CANDIDATES[0] ?? ''
}

function getConfigPath(): string {
  return join(homedir(), '.dsh', 'seeflow-bridge.json')
}

function getActiveAgentPath(): string {
  return join(homedir(), '.dsh', 'seeflow-active-agent.json')
}

function getActivePatchPath(): string {
  return join(homedir(), '.dsh', 'seeflow-active-agent.cordis.patch.yml')
}

function readActiveAgent(): ActiveSeeflowAgent | null {
  try {
    const file = getActiveAgentPath()
    if (!existsSync(file)) return null
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<ActiveSeeflowAgent>
    if (typeof raw.id !== 'string' || !raw.id.trim() || typeof raw.systemPrompt !== 'string' || !raw.systemPrompt.trim()) {
      return null
    }
    return {
      id: raw.id.trim(),
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : raw.id.trim(),
      description: typeof raw.description === 'string' ? raw.description : '',
      nodeCount: typeof raw.nodeCount === 'number' ? raw.nodeCount : 0,
      edgeCount: typeof raw.edgeCount === 'number' ? raw.edgeCount : 0,
      systemPrompt: raw.systemPrompt,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
      skillBroker: raw.skillBroker && typeof raw.skillBroker === 'object' ? raw.skillBroker : null,
    }
  }
  catch {
    return null
  }
}

function removeFileBestEffort(targetPath: string): void {
  try {
    rmSync(targetPath, { force: true })
  }
  catch (_rmErr) {
    // Removing an already-absent state file requires no further action.
  }
}

function writeActiveAgent(agent: ActiveSeeflowAgent | null, dshPatchYaml?: string | null): void {
  const file = getActiveAgentPath()
  const patchFile = getActivePatchPath()
  if (!agent) {
    removeFileBestEffort(file)
    removeFileBestEffort(patchFile)
    return
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(agent, null, 2)}\n`, 'utf8')
  if (typeof dshPatchYaml === 'string' && dshPatchYaml.trim()) {
    writeFileSync(patchFile, dshPatchYaml, 'utf8')
  }
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/u, '')
  if (!/^https?:\/\//iu.test(trimmed)) return DEFAULT_SEEFLOW_URL
  try {
    const parsed = new URL(trimmed)
    return parsed.origin + parsed.pathname.replace(/\/+$/u, '')
  }
  catch {
    return DEFAULT_SEEFLOW_URL
  }
}

function readConfig(): SeeflowBridgeConfig {
  const defaults: SeeflowBridgeConfig = {
    seeflowUrl: DEFAULT_SEEFLOW_URL,
    seeflowRepoDir: resolveDefaultRepoDir(),
    autoStart: true,
    lastGraphId: '',
  }
  try {
    const file = getConfigPath()
    if (!existsSync(file)) return defaults
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<SeeflowBridgeConfig>
    return {
      seeflowUrl: typeof raw.seeflowUrl === 'string' && raw.seeflowUrl.trim()
        ? normalizeUrl(raw.seeflowUrl)
        : defaults.seeflowUrl,
      seeflowRepoDir: typeof raw.seeflowRepoDir === 'string' && raw.seeflowRepoDir.trim()
        ? raw.seeflowRepoDir.trim()
        : defaults.seeflowRepoDir,
      autoStart: typeof raw.autoStart === 'boolean' ? raw.autoStart : defaults.autoStart,
      lastGraphId: typeof raw.lastGraphId === 'string' ? raw.lastGraphId.trim() : defaults.lastGraphId,
    }
  }
  catch {
    return defaults
  }
}

function writeConfig(config: SeeflowBridgeConfig): void {
  const file = getConfigPath()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
}

async function probeUrl(url: string, timeoutMs = 1200): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal })
    return res.ok || (res.status >= 200 && res.status < 500)
  }
  catch {
    return false
  }
  finally {
    clearTimeout(timer)
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk as Buffer
    total += buf.length
    if (total > MAX_BODY_BYTES) return null
    chunks.push(buf)
  }
  if (chunks.length === 0) return {}
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null
  }
  catch {
    return null
  }
}

function terminateChild(runtime: BridgeRuntime): void {
  const proc = runtime.child
  runtime.child = null
  runtime.starting = false
  if (!proc || proc.exitCode !== null || proc.pid === undefined) return
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    killer.unref()
  }
  else {
    try {
      proc.kill('SIGTERM')
    }
    catch (_killErr) {
      // Child process has already exited before SIGTERM delivery.
    }
  }
}

function pushLog(runtime: BridgeRuntime, chunk: Buffer): void {
  const lines = chunk.toString('utf8').split(/\r?\n/u).map(s => s.trim()).filter(Boolean)
  for (const line of lines) {
    runtime.recentOutput.push(line)
    if (runtime.recentOutput.length > 20) runtime.recentOutput.shift()
  }
}

async function startSeeflowProcess(
  config: SeeflowBridgeConfig,
  runtime: BridgeRuntime,
): Promise<{ ok: boolean; status: ConnectionState; error?: string }> {
  if (await probeUrl(config.seeflowUrl, 900)) {
    runtime.starting = false
    runtime.lastError = null
    return { ok: true, status: 'connected' }
  }

  const repoDir = config.seeflowRepoDir
  const viteBin = join(repoDir, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!existsSync(join(repoDir, 'package.json'))) {
    const error = `Seeflow repository not found at: ${repoDir}`
    runtime.lastError = error
    return { ok: false, status: 'offline', error }
  }
  if (!existsSync(viteBin)) {
    const error = `Vite binary not found in ${repoDir}. Please run pnpm install in Seeflow first.`
    runtime.lastError = error
    return { ok: false, status: 'offline', error }
  }

  let host = '127.0.0.1'
  let port = '5173'
  let parsedUrl: URL | null = null
  try {
    parsedUrl = new URL(config.seeflowUrl)
  }
  catch (_invalidUrl) {
    // Fall back to default localhost host and port when config URL is malformed.
  }
  if (parsedUrl) {
    host = parsedUrl.hostname || '127.0.0.1'
    port = parsedUrl.port || (parsedUrl.protocol === 'https:' ? '443' : '80')
  }

  if (!runtime.child || runtime.child.exitCode !== null) {
    runtime.recentOutput = []
    runtime.lastError = null
    runtime.starting = true
    const child = spawn(
      process.execPath,
      [viteBin, '--host', host, '--port', port, '--strictPort'],
      {
        cwd: repoDir,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    runtime.child = child
    child.stdout?.on('data', (buf: Buffer) => pushLog(runtime, buf))
    child.stderr?.on('data', (buf: Buffer) => pushLog(runtime, buf))
    child.on('error', (err) => {
      runtime.lastError = err.message
      runtime.starting = false
      if (runtime.child === child) runtime.child = null
    })
    child.on('exit', (code) => {
      if (runtime.child === child) {
        runtime.child = null
        runtime.starting = false
        if (code !== null && code !== 0) {
          const tail = runtime.recentOutput.slice(-2).join(' | ')
          runtime.lastError = tail || `Seeflow exited with code ${String(code)}`
        }
      }
    })
  }

  const deadline = Date.now() + 12_000
  while (Date.now() < deadline) {
    if (await probeUrl(config.seeflowUrl, 700)) {
      runtime.starting = false
      runtime.lastError = null
      return { ok: true, status: 'connected' }
    }
    if (!runtime.child || runtime.child.exitCode !== null) {
      return { ok: false, status: 'offline', error: runtime.lastError ?? 'Seeflow process exited before ready' }
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 400))
  }

  return { ok: true, status: 'starting' }
}

async function buildStatusPayload(runtime: BridgeRuntime): Promise<Record<string, unknown>> {
  const config = readConfig()
  const online = await probeUrl(config.seeflowUrl, 1000)
  const managedByDsh = Boolean(runtime.child && runtime.child.exitCode === null)
  let status: ConnectionState = 'offline'
  if (online) {
    status = 'connected'
    runtime.starting = false
  }
  else if (runtime.starting || managedByDsh) {
    status = 'starting'
  }
  return {
    status,
    managedByDsh,
    pid: managedByDsh ? (runtime.child?.pid ?? null) : null,
    repoExists: existsSync(join(config.seeflowRepoDir, 'package.json')),
    lastError: online ? null : runtime.lastError,
    activeAgent: runtime.activeAgent
      ? {
        id: runtime.activeAgent.id,
        name: runtime.activeAgent.name,
        nodeCount: runtime.activeAgent.nodeCount,
        edgeCount: runtime.activeAgent.edgeCount,
        updatedAt: runtime.activeAgent.updatedAt,
        skillBroker: runtime.skillBrokerStatus,
      }
      : null,
    config,
  }
}

/** Register Seeflow host bridge routes and live chat Agent system-prompt binding. */
export function apply(ctx: Context): void {
  const runtime: BridgeRuntime = {
    child: null,
    starting: false,
    lastError: null,
    recentOutput: [],
    activeAgent: readActiveAgent(),
    activeSkillBroker: null,
    skillBrokerStatus: { active: false, entryCount: 0, error: null },
  }

  let brokerGen = 0
  let activeSkillsContext: Context = ctx

  const stopSkillBroker = async (): Promise<void> => {
    brokerGen += 1
    const prev = runtime.activeSkillBroker
    runtime.activeSkillBroker = null
    runtime.skillBrokerStatus = { active: false, entryCount: 0, error: null }
    if (prev) {
      try {
        await prev.stop()
      }
      catch (_stopErr) {
        // Broker disposal is best-effort during agent replacement or shutdown.
      }
    }
  }

  const syncSkillBroker = async (): Promise<void> => {
    await stopSkillBroker()
    const myGen = brokerGen
    const brokerCfg = runtime.activeAgent?.skillBroker
    if (!brokerCfg || typeof brokerCfg !== 'object') return
    const cfg = readConfig()
    const pluginPath = join(cfg.seeflowRepoDir, 'plugins', 'seeflow', 'lib', 'skill-broker.js')
    if (!existsSync(pluginPath)) {
      runtime.skillBrokerStatus = { active: false, entryCount: 0, error: `skill-broker.js not found at ${pluginPath}` }
      return
    }
    try {
      const mod = await import(pathToFileURL(pluginPath).href) as {
        default?: new (c: unknown, conf: Record<string, unknown>) => ActiveSkillBrokerHandle & { catalog?: unknown[] }
      }
      if (myGen !== brokerGen) return
      const BrokerCtor = mod.default
      if (typeof BrokerCtor !== 'function') {
        runtime.skillBrokerStatus = { active: false, entryCount: 0, error: 'skill-broker.js missing default export' }
        return
      }
      const instance = new BrokerCtor(activeSkillsContext, {
        ...brokerCfg,
        'x-seeflow': { node: typeof brokerCfg.node === 'string' ? brokerCfg.node : 'skill-broker', config: brokerCfg },
      })
      if (myGen !== brokerGen) {
        await instance.stop()
        return
      }
      runtime.activeSkillBroker = instance
      runtime.skillBrokerStatus = {
        active: true,
        entryCount: Array.isArray(instance.catalog) ? instance.catalog.length : 0,
        error: null,
      }
    }
    catch (err) {
      if (myGen !== brokerGen) return
      runtime.skillBrokerStatus = {
        active: false,
        entryCount: 0,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  ctx.inject(['skills' as never], (skillsCtx) => {
    activeSkillsContext = skillsCtx
    void syncSkillBroker()
    skillsCtx.effect(() => () => {
      activeSkillsContext = ctx
      void stopSkillBroker()
    }, 'ui-seeflow: skill-broker lifecycle')
  })

  ctx.inject(['systemPrompt'], (spCtx) => {
    spCtx.effect(() => spCtx.systemPrompt.section({
      name: 'seeflow-active-agent',
      order: 5,
      interpolate: false,
      text: () => runtime.activeAgent?.systemPrompt ?? '',
      replacement: 'The active Seeflow Agent has been switched. Follow the updated Agent specification below:',
      retirement: 'The Seeflow Agent override has been cleared. Resume default DSH behavior.',
    }), 'ui-seeflow: active agent system prompt')
  })

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(function* () {
      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/seeflow/status',
        async handler(req, res) {
          if (req.method !== 'GET') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          sendJson(res, 200, await buildStatusPayload(runtime))
        },
      })

      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/seeflow/config',
        async handler(req, res) {
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          const body = await readJsonBody(req)
          if (!body) {
            sendJson(res, 400, { ok: false, error: 'Invalid JSON body' })
            return
          }
          const current = readConfig()
          const next: SeeflowBridgeConfig = {
            seeflowUrl: typeof body.seeflowUrl === 'string' && body.seeflowUrl.trim()
              ? normalizeUrl(body.seeflowUrl)
              : current.seeflowUrl,
            seeflowRepoDir: typeof body.seeflowRepoDir === 'string' && body.seeflowRepoDir.trim()
              ? body.seeflowRepoDir.trim()
              : current.seeflowRepoDir,
            autoStart: typeof body.autoStart === 'boolean' ? body.autoStart : current.autoStart,
            lastGraphId: typeof body.lastGraphId === 'string' ? body.lastGraphId.trim() : current.lastGraphId,
          }
          writeConfig(next)
          sendJson(res, 200, { ok: true, ...(await buildStatusPayload(runtime)) })
        },
      })

      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/seeflow/start',
        async handler(req, res) {
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          const config = readConfig()
          const result = await startSeeflowProcess(config, runtime)
          sendJson(res, result.ok ? 200 : 500, {
            ...result,
            ...(await buildStatusPayload(runtime)),
          })
        },
      })

      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/seeflow/stop',
        async handler(req, res) {
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          terminateChild(runtime)
          sendJson(res, 200, { ok: true, ...(await buildStatusPayload(runtime)) })
        },
      })

      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/seeflow/activate-agent',
        async handler(req, res) {
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          const body = await readJsonBody(req)
          if (!body || typeof body.id !== 'string' || !body.id.trim() || typeof body.systemPrompt !== 'string' || !body.systemPrompt.trim()) {
            sendJson(res, 400, { ok: false, error: 'Missing required agent id or systemPrompt' })
            return
          }
          const agent: ActiveSeeflowAgent = {
            id: body.id.trim(),
            name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : body.id.trim(),
            description: typeof body.description === 'string' ? body.description : '',
            nodeCount: typeof body.nodeCount === 'number' ? body.nodeCount : 0,
            edgeCount: typeof body.edgeCount === 'number' ? body.edgeCount : 0,
            systemPrompt: body.systemPrompt,
            updatedAt: new Date().toISOString(),
            skillBroker: body.skillBroker && typeof body.skillBroker === 'object'
              ? body.skillBroker as Record<string, unknown>
              : null,
          }
          runtime.activeAgent = agent
          const dshPatchYaml = typeof body.dshPatchYaml === 'string' ? body.dshPatchYaml : null
          writeActiveAgent(agent, dshPatchYaml)
          await syncSkillBroker()
          const cfg = readConfig()
          if (cfg.lastGraphId !== agent.id) {
            writeConfig({ ...cfg, lastGraphId: agent.id })
          }
          sendJson(res, 200, { ok: true, ...(await buildStatusPayload(runtime)) })
        },
      })

      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/seeflow/clear-agent',
        async handler(req, res) {
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          runtime.activeAgent = null
          writeActiveAgent(null)
          await stopSkillBroker()
          sendJson(res, 200, { ok: true, ...(await buildStatusPayload(runtime)) })
        },
      })

      yield () => {
        terminateChild(runtime)
      }
    }, 'ui-seeflow: host bridge routes')
  })
}
