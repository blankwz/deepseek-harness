/**
 * Host Cordis plugin for @deepseek-ai/dsh-desktop-harness.
 *
 * Brings the CLI-Anything / harness-anything methodology natively into DSH:
 * 1. Probes the host environment (Python, pywin32, COM ProgIDs, cli-anything-* CLIs).
 * 2. Progressively registers only available desktop harness skills in `ctx.skills`.
 * 3. Injects a concise 3-tier Desktop Control routing policy into `ctx.systemPrompt`.
 * 4. Exposes `desktop_harness_status` and `desktop_harness_render_ppt` tools.
 */

import { execFile } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import { extname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { BUNDLED_SKILL_RANK, isSkillName, type SkillCandidate } from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  probeDesktopHarnesses,
  type BuiltinHarnessId,
  type DesktopHarnessProbeReport,
} from './probe.js'

const execFileAsync = promisify(execFile)

const BUILTIN_SKILL_MAP: Readonly<Record<BuiltinHarnessId, string>> = {
  wps: 'harness-wps',
  zotero: 'harness-zotero',
  photoshop: 'harness-photoshop',
  illustrator: 'harness-illustrator',
}

const DESKTOP_HARNESS_ROUTING_PROMPT = [
  '[Desktop Control Policy - CLI Harness First]',
  'When operating desktop applications or generating rich Office/design deliverables on this host, follow this 3-tier priority:',
  '1. L1 Structured CLI Harness (Preferred): Use `desktop_harness_status` to verify installed desktop harnesses, load the matching `harness-*` or `desktop-harness` skill on demand, and invoke `desktop_harness_exec` (passing argv array + `--json`) or `desktop_harness_render_ppt` instead of pixel clicking.',
  '2. L2 Protocol / Headless Engines: Use MCP servers, HTTP APIs, or `office-kit` (`document_render`, `document_convert`, `document_recalculate`) when no local GUI harness is needed.',
  '3. L3 Visual CUA (Fallback Only): Use desktop screenshot/mouse CUA only when the target application has no CLI, COM, or API harness.',
  'Before running heavy COM rendering (e.g., multi-slide PPT generation), prefer presenting a concise outline/theme confirmation card with `render_a2ui` if user preferences are open, and after rendering inspect output pages via `document_render`.',
].join('\n')

const MAX_CLI_OUTPUT_BYTES = 262_144

/** Minimal FIFO serial queue with AbortSignal support for exclusive COM rendering. */
export interface SerialQueue {
  enqueue<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T>
  dispose(): void
}

/** Create a scoped FIFO serial queue so concurrent COM renders never collide. */
export function createSerialQueue(): SerialQueue {
  let tail: Promise<void> = Promise.resolve()
  const state = { disposed: false }

  return {
    enqueue<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      if (state.disposed) return Promise.reject(new Error('desktop-harness: render queue disposed'))
      if (signal?.aborted) return Promise.reject(new Error('desktop-harness: render cancelled before start'))

      const previous = tail
      let release: () => void = () => {}
      tail = new Promise<void>((resolveRelease) => {
        release = resolveRelease
      })

      return (async () => {
        let acquired = false
        try {
          if (signal) {
            await new Promise<void>((resolveWait, rejectWait) => {
              if (signal.aborted) {
                rejectWait(new Error('desktop-harness: render cancelled while queued'))
                return
              }
              const onAbort = (): void => {
                rejectWait(new Error('desktop-harness: render cancelled while queued'))
              }
              signal.addEventListener('abort', onAbort, { once: true })
              void previous.finally(() => {
                signal.removeEventListener('abort', onAbort)
                resolveWait()
              })
            })
          } else {
            await previous
          }
          acquired = true
          if (state.disposed) throw new Error('desktop-harness: render queue disposed')
          if (signal?.aborted) throw new Error('desktop-harness: render cancelled before start')
          return await task()
        } finally {
          if (acquired) {
            release()
          } else {
            void previous.finally(() => { release() })
          }
        }
      })()
    },
    dispose(): void {
      state.disposed = true
    },
  }
}

async function execHarnessBinary(
  cliPath: string,
  args: readonly string[],
  options: { cwd?: string; timeout: number; signal?: AbortSignal | undefined },
): Promise<{ stdout: string; stderr: string }> {
  const isWinBatch = process.platform === 'win32' && /\.(cmd|bat)$/iu.test(cliPath)
  if (isWinBatch) {
    for (const arg of args) {
      if (/[\r\n\0&|<>^%]/u.test(arg)) {
        throw new Error('desktop-harness: unsafe metacharacter in Windows batch argument')
      }
    }
    const comspec = process.env.ComSpec || 'cmd.exe'
    return execFileAsync(comspec, ['/d', '/c', cliPath, ...args], {
      cwd: options.cwd,
      timeout: options.timeout,
      maxBuffer: MAX_CLI_OUTPUT_BYTES * 2,
      windowsHide: true,
      signal: options.signal,
    })
  }
  return execFileAsync(cliPath, [...args], {
    cwd: options.cwd,
    timeout: options.timeout,
    maxBuffer: MAX_CLI_OUTPUT_BYTES * 2,
    windowsHide: true,
    signal: options.signal,
  })
}

/** Configuration for @deepseek-ai/dsh-desktop-harness. */
export interface Config {
  /** Absolute assets directory containing `skills/` and `pptengine/`; defaults to packaged assets. */
  assetRoot?: string
  /** Optional Python executable override for probing and pptengine execution. */
  pythonExecutable?: string
  /** Optional extra directories to scan for `cli-anything-*` binaries. */
  extraSearchDirs?: string[]
  /** When true, expose all built-in harness skills even if the target software is not detected locally. @default false */
  exposeUnavailable?: boolean
  /** Timeout in milliseconds for `desktop_harness_render_ppt`. @default 120000 */
  renderTimeoutMs?: number
}

/** Resolved configuration with schema defaults applied. */
export interface ResolvedConfig extends Config {
  exposeUnavailable: boolean
  renderTimeoutMs: number
}

/** Validated plugin configuration schema. */
export const Config: z<Config, ResolvedConfig> = z.object({
  assetRoot: z.string().min(1),
  pythonExecutable: z.string().min(1),
  extraSearchDirs: z.array(z.string().min(1)),
  exposeUnavailable: z.boolean().default(false),
  renderTimeoutMs: z.number().min(5000).max(600000).default(120000),
})

/** Cordis plugin identity. */
export const name = 'desktop-harness'
/** Required Cordis services. */
export const inject = ['skills']

function parseSkillMarkdown(raw: string, filePath: string): { description: string; content: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (match?.[1] === undefined) throw new Error(`desktop-harness: ${filePath} is missing YAML frontmatter`)
  const descMatch = /^description:\s*(.+)$/mu.exec(match[1])
  const description = descMatch?.[1]?.trim().replace(/^["']|["']$/gu, '')
  if (!description) {
    throw new Error(`desktop-harness: ${filePath} is missing a description`)
  }
  return { description, content: raw.slice(match[0].length).trim() }
}

function formatProbeSummaryMarkdown(report: DesktopHarnessProbeReport): string {
  const lines: string[] = [
    '## Host Probe Snapshot',
    '',
    `- Platform: \`${report.platform}\``,
    `- Python: \`${report.python.executable ?? 'not found'}\`${report.python.version ? ` (${report.python.version})` : ''}`,
    `- PPT Engine Backend: \`${report.pptEngineBackend}\``,
    '',
    '| Target | CLI | COM / App | Ready | Notes |',
    '| :--- | :--- | :--- | :--- | :--- |',
  ]
  for (const target of Object.values(report.targets)) {
    const cliStatus = target.cliPath ? target.cliName : 'none'
    let appStatus = 'not detected'
    if (target.comProgIds.length > 0) {
      appStatus = target.comProgIds.join(', ')
    }
    else if (target.appDetected) {
      appStatus = 'detected'
    }
    lines.push(`| ${target.id} | ${cliStatus} | ${appStatus} | ${target.ready ? 'yes' : 'no'} | ${target.notes} |`)
  }
  return lines.join('\n')
}

/**
 * Mount the desktop harness skill provider, 3-tier routing system prompt, and
 * diagnostic / JSON-driven PPT rendering tools.
 */
export function apply(ctx: Context, config: ResolvedConfig): void {
  const assetRoot = config.assetRoot ?? fileURLToPath(new URL('../assets/', import.meta.url))
  if (!isAbsolute(assetRoot)) throw new Error('desktop-harness: assetRoot must be an absolute directory')
  const skillsRoot = join(assetRoot, 'skills')
  const pptEngineScript = join(assetRoot, 'pptengine', 'render_ppt.py')

  let cachedProbe: Promise<DesktopHarnessProbeReport> | null = null
  let invalidateSkillCatalog: (() => void) | null = null
  const renderQueue = createSerialQueue()

  ctx.effect(() => () => {
    cachedProbe = null
    invalidateSkillCatalog = null
    renderQueue.dispose()
  }, 'desktop-harness: probe cache and render queue cleanup')

  const getProbe = (refresh = false): Promise<DesktopHarnessProbeReport> => {
    if (refresh || cachedProbe === null) {
      const pending = probeDesktopHarnesses({
        pythonExecutable: config.pythonExecutable,
        extraSearchDirs: config.extraSearchDirs,
      })
      cachedProbe = pending.catch((err: unknown) => {
        if (cachedProbe === pending) cachedProbe = null
        throw err
      })
    }
    return cachedProbe
  }

  async function readCliHelpSnippet(cliPath: string, signal?: AbortSignal): Promise<string | null> {
    try {
      const { stdout } = await execHarnessBinary(cliPath, ['--help'], {
        timeout: 3000,
        signal,
      })
      const trimmed = stdout.trim()
      return trimmed ? trimmed.slice(0, 3000) : null
    } catch {
      return null
    }
  }

  interface WorkingDirectoryLike {
    ensure?: (agent: unknown, signal?: AbortSignal) => Promise<string>
  }

  let workingDirectoryService: WorkingDirectoryLike | null = null
  ctx.inject(['workingDirectory' as never], (wdCtx) => {
    workingDirectoryService = Reflect.get(wdCtx, 'workingDirectory') as WorkingDirectoryLike | null
    wdCtx.effect(() => () => {
      workingDirectoryService = null
    }, 'desktop-harness: workingDirectory cleanup')
  })

  async function resolveSessionBaseDir(exec: { agent?: unknown; signal?: AbortSignal }): Promise<string> {
    if (workingDirectoryService?.ensure && exec.agent !== undefined) {
      let dir: string | undefined
      try {
        dir = await workingDirectoryService.ensure(exec.agent, exec.signal)
      } catch (_wdError) {
        // Fall back to process.cwd() if session working directory is unavailable.
      }
      if (typeof dir === 'string' && dir.length > 0) return dir
    }
    return process.cwd()
  }

  async function readBundledSkill(skillFolder: string, signal?: AbortSignal): Promise<{ description: string; content: string } | null> {
    const filePath = join(skillsRoot, skillFolder, 'SKILL.md')
    try {
      const raw = await readFile(filePath, { encoding: 'utf8', signal })
      return parseSkillMarkdown(raw, filePath)
    } catch (error) {
      if (signal?.aborted === true) throw error
      ctx.logger.warn(`desktop-harness: failed to read skill "${skillFolder}": ${String(error)}`)
      return null
    }
  }

  const providerName = 'dsh-desktop-harness'

  ctx.effect(() => ctx.skills.registerProvider((control) => {
    invalidateSkillCatalog = () => { control.invalidate() }
    return {
      name: providerName,
      async list(options) {
        const report = await getProbe(false)
        const candidates: SkillCandidate[] = []

        const alwaysBundled = ['desktop-harness', 'harness-builder'] as const
        for (const bundledName of alwaysBundled) {
          const parsed = await readBundledSkill(bundledName, options.signal)
          if (!parsed) continue
          const directory = join(skillsRoot, bundledName)
          candidates.push({
            name: bundledName,
            description: parsed.description,
            invocation: { modelInvocable: true, userInvocable: true },
            provider: providerName,
            source: 'bundled',
            rank: BUNDLED_SKILL_RANK,
            resourceBase: { kind: 'directory', path: directory.split(sep).join('/') },
            locator: join(directory, 'SKILL.md'),
          })
        }

        for (const [targetId, skillName] of Object.entries(BUILTIN_SKILL_MAP) as Array<[BuiltinHarnessId, string]>) {
          const status = report.targets[targetId]
          if (!config.exposeUnavailable && status?.ready !== true) continue
          const parsed = await readBundledSkill(skillName, options.signal)
          if (!parsed) continue
          const directory = join(skillsRoot, skillName)
          candidates.push({
            name: skillName,
            description: parsed.description,
            invocation: { modelInvocable: true, userInvocable: true },
            provider: providerName,
            source: 'bundled',
            rank: BUNDLED_SKILL_RANK,
            resourceBase: { kind: 'directory', path: directory.split(sep).join('/') },
            locator: join(directory, 'SKILL.md'),
          })
        }

        for (const target of Object.values(report.targets)) {
          if (target.id in BUILTIN_SKILL_MAP) continue
          if (!target.ready || !target.cliPath) continue
          const slug = target.id.toLowerCase().replace(/[^a-z0-9-]+/gu, '-').replace(/^-+|-+$/gu, '')
          const dynamicSkillName = `harness-${slug}`
          if (!slug || !isSkillName(dynamicSkillName)) continue
          candidates.push({
            name: dynamicSkillName,
            description: `Operate ${target.id} deterministically via auto-discovered CLI harness ${target.cliName} (--json output supported).`,
            invocation: { modelInvocable: true, userInvocable: true },
            provider: providerName,
            source: 'bundled',
            rank: BUNDLED_SKILL_RANK,
            resourceBase: { kind: 'directory', path: skillsRoot.split(sep).join('/') },
            locator: target.cliPath,
          })
        }

        return { candidates, complete: true }
      },
      async get(candidate, options) {
        const { rank: _rank, locator: _locator, ...summary } = candidate
        const latest = await getProbe(false)
        if (candidate.name === 'desktop-harness') {
          const fresh = await readBundledSkill('desktop-harness', options.signal)
          if (!fresh) return undefined
          return {
            ...summary,
            content: `${fresh.content}\n\n${formatProbeSummaryMarkdown(latest)}`,
          }
        }
        if (candidate.name === 'harness-builder') {
          const fresh = await readBundledSkill('harness-builder', options.signal)
          if (!fresh) return undefined
          return {
            ...summary,
            content: fresh.content,
          }
        }
        const targetId = candidate.name.replace(/^harness-/u, '')
        if (targetId in BUILTIN_SKILL_MAP) {
          const fresh = await readBundledSkill(candidate.name, options.signal)
          if (!fresh) return undefined
          const latestTarget = latest.targets[targetId]
          const runtimeNote = latestTarget
            ? `\n\n## Runtime Status\n\n- Ready: \`${latestTarget.ready}\`\n- CLI: \`${latestTarget.cliPath ?? 'not installed'}\`\n- COM ProgIDs: \`${latestTarget.comProgIds.join(', ') || 'none'}\`\n- Notes: ${latestTarget.notes}`
            : ''
          return {
            ...summary,
            content: `${fresh.content}${runtimeNote}`,
          }
        }

        const discoveredTarget = Object.values(latest.targets).find(t =>
          t.id.toLowerCase().replace(/[^a-z0-9-]+/gu, '-').replace(/^-+|-+$/gu, '') === targetId,
        )
        if (!discoveredTarget?.cliPath) return undefined
        const helpText = await readCliHelpSnippet(discoveredTarget.cliPath, options.signal)
        const lines = [
          `# ${discoveredTarget.cliName} (Auto-Discovered Desktop Harness)`,
          '',
          `- Executable: \`${discoveredTarget.cliPath}\``,
          '- Prefer invoking subcommands with `--json` for machine-readable output.',
          '- Run `--help` on any command group to inspect subcommand parameters.',
        ]
        if (helpText) {
          lines.push('', '## CLI Help Output', '', '```text', helpText, '```')
        }
        return {
          ...summary,
          content: lines.join('\n'),
        }
      },
    }
  }), 'desktop-harness: skill provider')

  ctx.inject(['systemPrompt'], (spCtx) => {
    spCtx.effect(() => spCtx.systemPrompt.section({
      name: 'desktop-harness-routing',
      order: 62,
      interpolate: false,
      text: DESKTOP_HARNESS_ROUTING_PROMPT,
    }), 'desktop-harness: routing policy')
  })

  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => toolCtx.tools.register(defineTool({
      name: 'desktop_harness_status',
      description: 'Inspect installed desktop CLI harnesses (cli-anything-*), Windows COM ProgIDs (WPS, MS Office, Photoshop, Illustrator), Zotero, Python/pywin32 readiness, and the active JSON PPT rendering backend.',
      parameters: {
        refresh: {
          type: 'boolean',
          description: 'Set true to re-probe the host environment instead of returning the cached snapshot.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      isConcurrencySafe: () => true,
      presentCall: args => ({
        card: 'generic',
        title: args.refresh === true ? 'Refresh desktop harness status' : 'Check desktop harness status',
        kind: 'read',
      }),
      async execute(args) {
        const refresh = args.refresh === true
        const report = await getProbe(refresh)
        if (refresh) invalidateSkillCatalog?.()
        return JSON.stringify(report, null, 2)
      },
    })), 'desktop-harness: desktop_harness_status tool')

    toolCtx.effect(() => toolCtx.tools.register(defineTool({
      name: 'desktop_harness_exec',
      description: 'Execute a verified installed cli-anything-* desktop harness directly by target id (e.g. "wps", "zotero", "photoshop", or any auto-discovered harness) using an argv array without shell quoting issues.',
      parameters: {
        target: {
          type: 'string',
          required: true,
          description: 'Harness target id from desktop_harness_status (e.g. "wps", "zotero", "photoshop", "demo").',
        },
        args: {
          type: 'array',
          required: true,
          items: { type: 'string' },
          description: 'CLI argument list passed directly as argv (prefer including "--json" when supported).',
        },
        cwd: {
          type: 'string',
          description: 'Optional working directory (relative paths resolve against the active session workspace).',
        },
        timeoutMs: {
          type: 'number',
          description: 'Optional execution timeout in milliseconds (1000-300000, default 60000).',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      presentCall: args => ({
        card: 'generic',
        title: `Run ${args.target} harness`,
        kind: 'execute',
      }),
      async execute(args, exec) {
        const report = await getProbe(false)
        const targetId = args.target.trim().toLowerCase().replace(/^cli-anything-/u, '')
        const entry = report.targets[targetId]
        if (!entry?.cliPath) {
          return JSON.stringify({
            ok: false,
            target: targetId,
            error: `CLI harness "${targetId}" is not installed or not discovered. Run desktop_harness_status(refresh: true) to inspect available targets.`,
          })
        }

        const baseDir = await resolveSessionBaseDir(exec)
        const runCwd = typeof args.cwd === 'string' && args.cwd.length > 0 ? resolve(baseDir, args.cwd) : baseDir
        const timeout = typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs)
          ? Math.min(300000, Math.max(1000, Math.floor(args.timeoutMs)))
          : 60000
        const argv = Array.isArray(args.args) ? args.args : []

        try {
          const { stdout, stderr } = await execHarnessBinary(entry.cliPath, argv, {
            cwd: runCwd,
            timeout,
            signal: exec.signal,
          })
          const trimmedOut = stdout.trim().slice(0, MAX_CLI_OUTPUT_BYTES)
          const trimmedErr = stderr.trim().slice(0, 16_384)
          let parsedJson: unknown
          if (trimmedOut.startsWith('{') || trimmedOut.startsWith('[')) {
            try {
              parsedJson = JSON.parse(trimmedOut)
            } catch (_nonJsonStdout) {
              // Keep raw stdout when output starts with a brace/bracket but is not valid JSON.
            }
          }
          return JSON.stringify({
            ok: true,
            target: targetId,
            cli: entry.cliName,
            exitCode: 0,
            json: parsedJson,
            stdout: parsedJson === undefined ? trimmedOut : undefined,
            stderr: trimmedErr || undefined,
          })
        } catch (error) {
          const err = error as { stdout?: string; stderr?: string; code?: number | string; message?: string }
          return JSON.stringify({
            ok: false,
            target: targetId,
            cli: entry.cliName,
            exitCode: typeof err.code === 'number' ? err.code : null,
            error: err.message ?? String(error),
            stdout: typeof err.stdout === 'string' ? err.stdout.trim().slice(0, 16_384) || undefined : undefined,
            stderr: typeof err.stderr === 'string' ? err.stderr.trim().slice(0, 16_384) || undefined : undefined,
          })
        }
      },
    })), 'desktop-harness: desktop_harness_exec tool')

    toolCtx.effect(() => toolCtx.tools.register(defineTool({
      name: 'desktop_harness_render_ppt',
      description: 'Render a presentation from a structured slides.json file using the bundled path-agnostic pptengine (auto-routes WPS COM -> MS PowerPoint COM -> python-pptx fallback, generates PIL graphic assets, and exports PPTX + optional PDF).',
      parameters: {
        specPath: {
          type: 'string',
          required: true,
          description: 'Path to the input slides.json specification file.',
        },
        outputPath: {
          type: 'string',
          required: true,
          description: 'Target .pptx file path to create.',
        },
        exportPdf: {
          type: 'boolean',
          description: 'When true and running on a COM backend, also export a sibling .pdf for visual verification. Defaults to true.',
        },
        backend: {
          type: 'string',
          description: 'Rendering backend: "auto" (default), "wps", "office", or "pptx".',
        },
        dryRun: {
          type: 'boolean',
          description: 'Validate slides.json schema and theme without opening WPS/Office or writing output.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      presentCall: args => ({
        card: 'generic',
        title: args.dryRun === true ? `Validate ${args.specPath}` : `Render ${args.outputPath}`,
        kind: args.dryRun === true ? 'read' : 'edit',
        locations: [{ path: args.outputPath }, { path: args.specPath }],
      }),
      async execute(args, exec) {
        const report = await getProbe(false)
        const pythonExe = config.pythonExecutable ?? report.python.executable
        if (!pythonExe) {
          return JSON.stringify({
            ok: false,
            error: 'Python 3.10+ interpreter not found on this host.',
          })
        }

        const allowedBackends = new Set(['auto', 'wps', 'office', 'pptx'])
        const backend = typeof args.backend === 'string' && args.backend.length > 0 ? args.backend : 'auto'
        if (!allowedBackends.has(backend)) {
          return JSON.stringify({
            ok: false,
            error: `Invalid backend "${backend}". Expected one of: auto, wps, office, pptx.`,
          })
        }

        const baseDir = await resolveSessionBaseDir(exec)
        const resolvedSpec = resolve(baseDir, args.specPath)
        const resolvedOutput = resolve(baseDir, args.outputPath)
        if (extname(resolvedOutput).toLowerCase() !== '.pptx') {
          return JSON.stringify({
            ok: false,
            error: `outputPath must end with ".pptx" (got "${args.outputPath}").`,
          })
        }
        try {
          await access(resolvedSpec)
        } catch {
          return JSON.stringify({
            ok: false,
            error: `Spec file not found: ${resolvedSpec}`,
          })
        }

        const cliArgs = [
          pptEngineScript,
          '--spec',
          resolvedSpec,
          '--output',
          resolvedOutput,
          '--backend',
          backend,
        ]
        if (args.exportPdf === false) cliArgs.push('--no-pdf')
        if (args.dryRun === true) cliArgs.push('--dry-run')

        const signal = exec.signal
        const runPython = async (): Promise<string> => {
          const { stdout, stderr } = await execFileAsync(pythonExe, cliArgs, {
            timeout: config.renderTimeoutMs,
            windowsHide: true,
            signal,
          })
          const trimmed = stdout.trim()
          if (trimmed.startsWith('{')) return trimmed
          return JSON.stringify({
            ok: true,
            stdout: trimmed,
            stderr: stderr.trim() || undefined,
          })
        }

        try {
          if (args.dryRun === true) return await runPython()
          return await renderQueue.enqueue(runPython, signal)
        } catch (error) {
          const err = error as { stdout?: string; stderr?: string; message?: string }
          const out = typeof err.stdout === 'string' ? err.stdout.trim() : ''
          if (out.startsWith('{')) return out
          return JSON.stringify({
            ok: false,
            error: err.message ?? String(error),
            stderr: typeof err.stderr === 'string' ? err.stderr.trim() : undefined,
          })
        }
      },
    })), 'desktop-harness: desktop_harness_render_ppt tool')
  })
}
