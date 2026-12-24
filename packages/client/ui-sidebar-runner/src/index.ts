/**
 * Host Loader entry for @deepseek-ai/dsh-client-ui-sidebar-runner.
 * Reads and writes QuickBash-compatible project command configs under `<cwd>/.quickbash/`.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { basename, dirname, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import {
  basenameOf,
  inferTaskFromCommand,
  normalizeStage,
  parseQuickBashJson,
  type QuickBashDocument,
  type QuickBashTask,
  type RunnerConfigPayload,
} from './shared/quickbash.ts'

const QUICKBASH_DIR = '.quickbash'
const UPDATE_FILE = 'update.json'
const LAUNCHERS_FILE = 'launchers.json'
const BACKUP_DIR = 'backup'
const MAX_READ_BYTES = 1024 * 1024
const MAX_BODY_BYTES = 512 * 1024

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

function resolveSafeProjectDir(cwdRaw: string): string {
  const trimmed = cwdRaw.trim()
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error('Invalid workspace directory path')
  }
  const root = resolve(trimmed)
  if (dirname(root) === root) {
    throw new Error(`Refusing to operate on filesystem root directory: ${root}`)
  }
  if (existsSync(root) && isSymlink(root)) {
    throw new Error(`Refusing to operate on symbolic link workspace root: ${root}`)
  }
  return root
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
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
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null
  }
  catch {
    return null
  }
}

function isSymlink(targetPath: string): boolean {
  try {
    return lstatSync(targetPath).isSymbolicLink()
  }
  catch {
    return false
  }
}

function readTextGuarded(filePath: string): string | null {
  if (!existsSync(filePath)) return null
  if (isSymlink(filePath)) {
    throw new Error(`Refusing to read symbolic link: ${filePath}`)
  }
  const st = statSync(filePath)
  if (!st.isFile()) return null
  if (st.size > MAX_READ_BYTES) {
    throw new Error(`File exceeds 1MB limit: ${filePath}`)
  }
  return readFileSync(filePath, 'utf8')
}

function atomicWriteGuarded(filePath: string, content: string): void {
  if (existsSync(filePath) && isSymlink(filePath)) {
    throw new Error(`Refusing to overwrite symbolic link: ${filePath}`)
  }
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmpPath, content, 'utf8')
  try {
    renameSync(tmpPath, filePath)
  }
  catch (renameErr) {
    try {
      rmSync(tmpPath, { force: true })
    }
    catch (_cleanupErr) {
      // Best-effort temp file cleanup before rethrowing the rename error.
    }
    throw renameErr
  }
}

function localTimestamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function ensureQuickBashDir(cwd: string): string {
  const root = resolveSafeProjectDir(cwd)
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`Project directory does not exist: ${root}`)
  }
  const qbDir = join(root, QUICKBASH_DIR)
  if (existsSync(qbDir) && isSymlink(qbDir)) {
    throw new Error('Refusing to write to symbolic link .quickbash directory')
  }
  mkdirSync(qbDir, { recursive: true })
  const gitignorePath = join(qbDir, '.gitignore')
  if (!existsSync(gitignorePath)) {
    try {
      writeFileSync(gitignorePath, '*\n!.gitignore\n', 'utf8')
    }
    catch (_gitignoreWriteErr) {
      // Read-only or locked .gitignore is non-fatal when .quickbash itself exists.
    }
  }
  return qbDir
}

function backupExistingUpdate(qbDir: string): void {
  const updatePath = join(qbDir, UPDATE_FILE)
  const existing = readTextGuarded(updatePath)
  if (existing === null) return
  const bDir = join(qbDir, BACKUP_DIR)
  if (existsSync(bDir) && isSymlink(bDir)) return
  mkdirSync(bDir, { recursive: true })
  const backupPath = join(bDir, `update-${localTimestamp()}.json`)
  try {
    atomicWriteGuarded(backupPath, existing)
  }
  catch (_backupErr) {
    // Backup creation is best-effort and must not block saving update.json.
  }
}

function loadProjectRunnerConfig(cwdRaw: string): RunnerConfigPayload {
  const cwd = resolveSafeProjectDir(cwdRaw)
  const projectName = basename(cwd) || basenameOf(cwd) || 'project'
  const emptyDoc: QuickBashDocument = {
    schemaVersion: 2,
    revision: 0,
    project: { name: projectName, path: cwd },
    tasks: [],
  }

  if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
    return {
      ok: false,
      exists: false,
      quickbashDirExists: false,
      source: 'none',
      revision: 0,
      platform: process.platform,
      cwd,
      projectName,
      document: emptyDoc,
      error: `目录不存在: ${cwd}`,
    }
  }

  const qbDir = join(cwd, QUICKBASH_DIR)
  const quickbashDirExists = existsSync(qbDir) && !isSymlink(qbDir) && statSync(qbDir).isDirectory()

  if (!quickbashDirExists) {
    return {
      ok: true,
      exists: false,
      quickbashDirExists: false,
      source: 'none',
      revision: 0,
      platform: process.platform,
      cwd,
      projectName,
      document: emptyDoc,
    }
  }

  const updatePath = join(qbDir, UPDATE_FILE)
  const launchersPath = join(qbDir, LAUNCHERS_FILE)

  for (const candidate of [
    { path: updatePath, source: 'update.json' as const },
    { path: launchersPath, source: 'launchers.json' as const },
  ]) {
    try {
      const text = readTextGuarded(candidate.path)
      if (text !== null && text.trim().length > 0) {
        const st = statSync(candidate.path)
        const { document } = parseQuickBashJson(text, cwd, projectName)
        const revision = typeof document.revision === 'number' ? document.revision : 1
        return {
          ok: true,
          exists: true,
          quickbashDirExists: true,
          source: candidate.source,
          revision,
          mtimeMs: Math.floor(st.mtimeMs),
          platform: process.platform,
          cwd,
          projectName: document.project.name || projectName,
          document: {
            ...document,
            revision,
            project: {
              ...document.project,
              name: document.project.name || projectName,
              path: document.project.path || cwd,
            },
          },
        }
      }
    }
    catch (err) {
      return {
        ok: false,
        exists: true,
        quickbashDirExists: true,
        source: candidate.source,
        revision: 0,
        platform: process.platform,
        cwd,
        projectName,
        document: emptyDoc,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  return {
    ok: true,
    exists: false,
    quickbashDirExists: true,
    source: 'none',
    revision: 0,
    platform: process.platform,
    cwd,
    projectName,
    document: emptyDoc,
  }
}

function saveProjectRunnerConfig(cwdRaw: string, doc: QuickBashDocument): RunnerConfigPayload {
  const cwd = resolveSafeProjectDir(cwdRaw)
  const current = loadProjectRunnerConfig(cwd)
  const qbDir = ensureQuickBashDir(cwd)
  backupExistingUpdate(qbDir)

  const prevRev = current.exists ? current.revision : 0
  const incomingRev = typeof doc.revision === 'number' && Number.isInteger(doc.revision) ? doc.revision : 0
  const nextRevision = prevRev > 0
    ? Math.max(prevRev, incomingRev) + 1
    : (incomingRev > 0 ? incomingRev : 1)

  const normalizedDoc: QuickBashDocument = {
    schemaVersion: 2,
    revision: nextRevision,
    project: {
      ...doc.project,
      name: doc.project.name?.trim() || current.projectName,
      path: doc.project.path?.trim() || cwd,
    },
    tasks: doc.tasks,
  }

  const updatePath = join(qbDir, UPDATE_FILE)
  atomicWriteGuarded(updatePath, `${JSON.stringify(normalizedDoc, null, 2)}\n`)
  return loadProjectRunnerConfig(cwd)
}

/**
 * Register Host `/api/runner/*` routes for reading and updating `.quickbash` configs.
 * @param ctx - Host Cordis plugin context.
 */
export function apply(ctx: Context): void {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(function* () {
      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/runner/config',
        async handler(req, res) {
          if (req.method !== 'GET') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          const parsedUrl = new URL(req.url ?? '/api/runner/config', 'http://127.0.0.1')
          const cwd = parsedUrl.searchParams.get('cwd')?.trim()
          if (!cwd) {
            sendJson(res, 400, { ok: false, error: 'Missing required cwd parameter' })
            return
          }
          try {
            sendJson(res, 200, loadProjectRunnerConfig(cwd))
          }
          catch (err) {
            sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        },
      })

      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/runner/save',
        async handler(req, res) {
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          const body = await readJsonBody(req)
          const cwd = typeof body?.cwd === 'string' ? body.cwd.trim() : ''
          if (!cwd) {
            sendJson(res, 400, { ok: false, error: 'Missing required cwd field' })
            return
          }
          try {
            let doc: QuickBashDocument
            if (typeof body?.rawText === 'string' && body.rawText.trim()) {
              const parsed = parseQuickBashJson(body.rawText, cwd)
              const hasErrors = parsed.issues.some(i => i.level === 'error')
              if (hasErrors) {
                sendJson(res, 400, { ok: false, error: parsed.issues.map(i => i.message).join('; '), issues: parsed.issues })
                return
              }
              doc = parsed.document
            }
            else if (body?.document && typeof body.document === 'object') {
              const parsed = parseQuickBashJson(JSON.stringify(body.document), cwd)
              doc = parsed.document
            }
            else {
              sendJson(res, 400, { ok: false, error: 'Missing document or rawText' })
              return
            }
            sendJson(res, 200, saveProjectRunnerConfig(cwd, doc))
          }
          catch (err) {
            sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        },
      })

      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/runner/add-task',
        async handler(req, res) {
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          const body = await readJsonBody(req)
          const cwd = typeof body?.cwd === 'string' ? body.cwd.trim() : ''
          if (!cwd) {
            sendJson(res, 400, { ok: false, error: 'Missing required cwd field' })
            return
          }
          try {
            const current = loadProjectRunnerConfig(cwd)
            const rawTask = (body?.task && typeof body.task === 'object' ? body.task : body) as Record<string, unknown>
            const command = typeof rawTask.command === 'string' ? rawTask.command.trim() : ''
            if (!command) {
              sendJson(res, 400, { ok: false, error: 'Missing required command field' })
              return
            }
            const inferred = inferTaskFromCommand(command)
            const taskId = `task-${Date.now()}`
            const newTask: QuickBashTask = {
              id: taskId,
              name: typeof rawTask.name === 'string' && rawTask.name.trim() ? rawTask.name.trim() : inferred.name,
              stage: normalizeStage(rawTask.stage, inferred.command, inferred.name),
              command: inferred.command,
              description: typeof rawTask.description === 'string' && rawTask.description.trim()
                ? rawTask.description.trim()
                : inferred.description,
              ...(typeof rawTask.workingDir === 'string' && rawTask.workingDir.trim()
                ? { workingDir: rawTask.workingDir.trim() }
                : {}),
              ...(typeof rawTask.openUrl === 'string' && /^https?:\/\//i.test(rawTask.openUrl.trim())
                ? { openUrl: rawTask.openUrl.trim() }
                : {}),
              auto: typeof rawTask.auto === 'boolean' ? rawTask.auto : (inferred.stage === 'run' || inferred.stage === 'dev'),
            }

            // Deduplicate by identical command + workingDir
            const existingTasks = [...current.document.tasks]
            const existingIdx = existingTasks.findIndex(
              t => t.command.trim() === newTask.command.trim() && (t.workingDir ?? '') === (newTask.workingDir ?? ''),
            )
            const prev = existingIdx >= 0 ? existingTasks[existingIdx] : undefined
            if (prev) {
              existingTasks[existingIdx] = { ...prev, ...newTask, id: prev.id ?? taskId }
            }
            else {
              existingTasks.push(newTask)
            }

            const saved = saveProjectRunnerConfig(cwd, {
              ...current.document,
              tasks: existingTasks,
            })
            sendJson(res, 200, { ...saved, addedTask: newTask, updatedExisting: existingIdx >= 0 })
          }
          catch (err) {
            sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        },
      })

      yield webCtx.webServer.register({
        kind: 'exact',
        path: '/api/runner/delete-task',
        async handler(req, res) {
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'Method not allowed' })
            return
          }
          const body = await readJsonBody(req)
          const cwd = typeof body?.cwd === 'string' ? body.cwd.trim() : ''
          const taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : ''
          const taskName = typeof body?.taskName === 'string' ? body.taskName.trim() : ''
          if (!cwd || (!taskId && !taskName)) {
            sendJson(res, 400, { ok: false, error: 'Missing required cwd or task identifier' })
            return
          }
          try {
            const current = loadProjectRunnerConfig(cwd)
            const hasIdMatch = Boolean(taskId && current.document.tasks.some(t => t.id === taskId))
            const nextTasks = current.document.tasks.filter(t => (
              hasIdMatch
                ? t.id !== taskId
                : !(taskName && t.name === taskName)
            ))
            sendJson(res, 200, saveProjectRunnerConfig(cwd, { ...current.document, tasks: nextTasks }))
          }
          catch (err) {
            sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        },
      })
    }, 'ui-sidebar-runner: host routes')
  })
}
