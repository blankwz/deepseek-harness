/**
 * Runtime environment prober for desktop CLI harnesses (WPS/MS Office, Zotero,
 * Photoshop, Illustrator, and any auto-discovered `cli-anything-*` binaries).
 */

import { execFile } from 'node:child_process'
import { constants as fsConstants } from 'node:fs'
import { access, readdir, stat } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Known built-in desktop harness identifiers. */
export type BuiltinHarnessId = 'wps' | 'zotero' | 'photoshop' | 'illustrator'

/** Available rendering backend for the bundled JSON-driven PPT engine. */
export type PptEngineBackend = 'wps-com' | 'office-com' | 'python-pptx' | 'unavailable'

/** Status of a single desktop application harness. */
export interface HarnessTargetStatus {
  readonly id: string
  readonly cliName: string
  readonly cliPath: string | null
  readonly comProgIds: readonly string[]
  readonly appDetected: boolean
  readonly ready: boolean
  readonly notes: string
}

/** Python interpreter and library readiness for desktop harnesses and pptengine. */
export interface PythonProbeStatus {
  readonly executable: string | null
  readonly version: string | null
  readonly modules: Readonly<Record<string, boolean>>
}

/** Complete environment probe snapshot. */
export interface DesktopHarnessProbeReport {
  readonly platform: NodeJS.Platform
  readonly probedAt: string
  readonly python: PythonProbeStatus
  readonly pptEngineBackend: PptEngineBackend
  readonly targets: Readonly<Record<string, HarnessTargetStatus>>
  readonly discoveredClis: readonly string[]
}

const BUILTIN_COM_PROGIDS: Readonly<Record<BuiltinHarnessId, readonly string[]>> = {
  wps: [
    'KWPS.Application',
    'KET.Application',
    'KWPP.Application',
    'Word.Application',
    'Excel.Application',
    'PowerPoint.Application',
  ],
  zotero: [],
  photoshop: ['Photoshop.Application'],
  illustrator: ['Illustrator.Application'],
}

const PYTHON_MODULES = ['win32com', 'click', 'PIL', 'fitz', 'pptx', 'docx', 'openpyxl'] as const

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

async function executableFileExists(targetPath: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    const info = await stat(targetPath)
    if (!info.isFile()) return false
    if (platform !== 'win32') {
      await access(targetPath, fsConstants.X_OK)
    }
    return true
  } catch {
    return false
  }
}

function collectSearchDirs(extraSearchDirs?: readonly string[]): string[] {
  const pathEnv = process.env.PATH ?? ''
  const dirs = new Set<string>()
  for (const dir of extraSearchDirs ?? []) {
    if (dir) dirs.add(dir)
  }
  for (const dir of pathEnv.split(delimiter)) {
    if (dir) dirs.add(dir)
  }
  return Array.from(dirs)
}

async function resolveExecutableOnPath(
  command: string,
  platform: NodeJS.Platform,
  extraSearchDirs?: readonly string[],
): Promise<string | null> {
  const dirs = collectSearchDirs(extraSearchDirs)
  if (dirs.length === 0) return null
  const exts = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, `${command}${ext}`)
      if (await executableFileExists(candidate, platform)) return candidate
    }
  }
  return null
}

/** Scan PATH and optional extra directories (e.g. Python Scripts/) for `cli-anything-*` executables. */
export async function discoverCliAnythingBinaries(
  platform: NodeJS.Platform = process.platform,
  extraSearchDirs?: readonly string[],
): Promise<string[]> {
  const dirs = collectSearchDirs(extraSearchDirs)
  if (dirs.length === 0) return []
  const found = new Set<string>()
  const prefix = 'cli-anything-'
  const winExtRe = /\.(exe|cmd|bat)$/iu

  await Promise.all(dirs.map(async (dir) => {
    let entries: string[]
    try {
      entries = await readdir(dir)
    } catch (_unreadableDir) {
      // Ignore unreadable or non-existent PATH directories.
      return
    }
    for (const entry of entries) {
      const lower = entry.toLowerCase()
      if (!lower.startsWith(prefix)) continue
      if (platform === 'win32' && !winExtRe.test(lower)) continue
      if (!(await executableFileExists(join(dir, entry), platform))) continue
      const normalized = platform === 'win32' ? lower.replace(winExtRe, '') : entry
      if (normalized.length > prefix.length) found.add(normalized)
    }
  }))

  return Array.from(found).sort()
}

async function probePython(pythonExecutable?: string): Promise<PythonProbeStatus> {
  const candidates = pythonExecutable ? [pythonExecutable] : ['python', 'python3']
  const script = [
    'import importlib.util, json, sys',
    `mods = ${JSON.stringify(PYTHON_MODULES)}`,
    'print(json.dumps({"exe": sys.executable, "ver": sys.version.split()[0], "mods": {m: bool(importlib.util.find_spec(m)) for m in mods}}))',
  ].join('\n')

  for (const candidate of candidates) {
    let stdout: string
    try {
      ;({ stdout } = await execFileAsync(candidate, ['-c', script], {
        timeout: 5000,
        windowsHide: true,
      }))
    } catch (_candidateUnavailable) {
      // Try next Python candidate when executable is missing or fails to launch.
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(stdout.trim())
    } catch (_malformedProbeOutput) {
      // Try next Python candidate when stdout is not valid JSON.
      continue
    }
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as { exe?: unknown; ver?: unknown; mods?: unknown }
      const modules: Record<string, boolean> = {}
      const rawMods = typeof record.mods === 'object' && record.mods !== null
        ? record.mods as Record<string, unknown>
        : {}
      for (const mod of PYTHON_MODULES) {
        modules[mod] = rawMods[mod] === true
      }
      return {
        executable: typeof record.exe === 'string' ? record.exe : candidate,
        version: typeof record.ver === 'string' ? record.ver : null,
        modules,
      }
    }
  }

  return {
    executable: null,
    version: null,
    modules: Object.fromEntries(PYTHON_MODULES.map(m => [m, false])),
  }
}

async function probeWindowsComProgIds(
  progIds: readonly string[],
  platform: NodeJS.Platform,
): Promise<string[]> {
  if (platform !== 'win32' || progIds.length === 0) return []
  const detected: string[] = []
  await Promise.all(progIds.map(async (progId) => {
    try {
      await execFileAsync('reg', ['query', `HKCR\\${progId}`], {
        timeout: 3000,
        windowsHide: true,
      })
    } catch (_missingProgId) {
      // ProgID is not registered in HKCR on this host.
      return
    }
    detected.push(progId)
  }))
  return detected.sort()
}

async function probeZoteroInstalled(platform: NodeJS.Platform): Promise<boolean> {
  const userProfile = process.env.USERPROFILE ?? process.env.HOME ?? ''
  const candidates = platform === 'win32'
    ? [
      join(userProfile, 'Zotero', 'zotero.sqlite'),
      'C:\\Program Files\\Zotero\\zotero.exe',
      'C:\\Program Files (x86)\\Zotero\\zotero.exe',
    ]
    : [
      join(userProfile, 'Zotero', 'zotero.sqlite'),
      '/Applications/Zotero.app',
      '/usr/bin/zotero',
    ]
  for (const candidate of candidates) {
    if (candidate && await pathExists(candidate)) return true
  }
  return false
}

/** Determine the best available rendering backend for the bundled pptengine. */
export function selectPptEngineBackend(
  python: PythonProbeStatus,
  detectedComProgIds: readonly string[],
): PptEngineBackend {
  if (!python.executable) return 'unavailable'
  if (python.modules.win32com === true) {
    if (detectedComProgIds.includes('KWPP.Application')) return 'wps-com'
    if (detectedComProgIds.includes('PowerPoint.Application')) return 'office-com'
  }
  if (python.modules.pptx === true) return 'python-pptx'
  return 'unavailable'
}

/** Run a complete, read-only environment probe for desktop harnesses. */
export async function probeDesktopHarnesses(options?: {
  pythonExecutable?: string | undefined
  platform?: NodeJS.Platform | undefined
  extraSearchDirs?: readonly string[] | undefined
}): Promise<DesktopHarnessProbeReport> {
  const platform = options?.platform ?? process.platform
  const allProgIds = [
    ...BUILTIN_COM_PROGIDS.wps,
    ...BUILTIN_COM_PROGIDS.photoshop,
    ...BUILTIN_COM_PROGIDS.illustrator,
  ]

  const [python, detectedCom, zoteroDetected] = await Promise.all([
    probePython(options?.pythonExecutable),
    probeWindowsComProgIds(allProgIds, platform),
    probeZoteroInstalled(platform),
  ])

  const extraDirs: string[] = [...(options?.extraSearchDirs ?? [])]
  if (python.executable) {
    const pyDir = dirname(python.executable)
    extraDirs.push(platform === 'win32' ? join(pyDir, 'Scripts') : join(pyDir, 'bin'))
  }

  const [discoveredClis, wpsCli, zoteroCli, psCli, aiCli] = await Promise.all([
    discoverCliAnythingBinaries(platform, extraDirs),
    resolveExecutableOnPath('cli-anything-wps', platform, extraDirs),
    resolveExecutableOnPath('cli-anything-zotero', platform, extraDirs),
    resolveExecutableOnPath('cli-anything-photoshop', platform, extraDirs),
    resolveExecutableOnPath('cli-anything-illustrator', platform, extraDirs),
  ])

  const wpsCom = detectedCom.filter(id => BUILTIN_COM_PROGIDS.wps.includes(id))
  const psCom = detectedCom.filter(id => BUILTIN_COM_PROGIDS.photoshop.includes(id))
  const aiCom = detectedCom.filter(id => BUILTIN_COM_PROGIDS.illustrator.includes(id))
  const pptEngineBackend = selectPptEngineBackend(python, wpsCom)

  let wpsNotes = 'Install WPS/MS Office + pywin32 or cli-anything-wps'
  if (wpsCli) wpsNotes = 'cli-anything-wps CLI detected on PATH'
  else if (pptEngineBackend !== 'unavailable') wpsNotes = `Bundled pptengine ready via ${pptEngineBackend}`

  let zoteroNotes = 'Zotero not detected on this host'
  if (zoteroCli) zoteroNotes = 'cli-anything-zotero CLI detected on PATH'
  else if (zoteroDetected) zoteroNotes = 'Local Zotero installation detected'

  let psNotes = 'Adobe Photoshop not detected on this host'
  if (psCli) psNotes = 'cli-anything-photoshop CLI detected on PATH'
  else if (psCom.length > 0) psNotes = 'Photoshop COM ProgID detected (pywin32 bridge available)'

  let aiNotes = 'Adobe Illustrator not detected on this host'
  if (aiCli) aiNotes = 'cli-anything-illustrator CLI detected on PATH'
  else if (aiCom.length > 0) aiNotes = 'Illustrator COM ProgID detected (pywin32 bridge available)'

  const targets: Record<string, HarnessTargetStatus> = {
    wps: {
      id: 'wps',
      cliName: 'cli-anything-wps',
      cliPath: wpsCli,
      comProgIds: wpsCom,
      appDetected: wpsCom.length > 0,
      ready: Boolean(wpsCli) || (python.modules.win32com === true && wpsCom.length > 0) || python.modules.pptx === true,
      notes: wpsNotes,
    },
    zotero: {
      id: 'zotero',
      cliName: 'cli-anything-zotero',
      cliPath: zoteroCli,
      comProgIds: [],
      appDetected: zoteroDetected,
      ready: Boolean(zoteroCli) || zoteroDetected,
      notes: zoteroNotes,
    },
    photoshop: {
      id: 'photoshop',
      cliName: 'cli-anything-photoshop',
      cliPath: psCli,
      comProgIds: psCom,
      appDetected: psCom.length > 0,
      ready: Boolean(psCli) || (python.modules.win32com === true && psCom.length > 0),
      notes: psNotes,
    },
    illustrator: {
      id: 'illustrator',
      cliName: 'cli-anything-illustrator',
      cliPath: aiCli,
      comProgIds: aiCom,
      appDetected: aiCom.length > 0,
      ready: Boolean(aiCli) || (python.modules.win32com === true && aiCom.length > 0),
      notes: aiNotes,
    },
  }

  for (const cli of discoveredClis) {
    const suffix = cli.replace(/^cli-anything-/u, '')
    if (suffix in targets) continue
    const resolved = await resolveExecutableOnPath(cli, platform, extraDirs)
    targets[suffix] = {
      id: suffix,
      cliName: cli,
      cliPath: resolved,
      comProgIds: [],
      appDetected: Boolean(resolved),
      ready: Boolean(resolved),
      notes: `Auto-discovered CLI harness ${cli}`,
    }
  }

  return {
    platform,
    probedAt: new Date().toISOString(),
    python,
    pptEngineBackend,
    targets,
    discoveredClis,
  }
}
