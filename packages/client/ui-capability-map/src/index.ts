/**
 * Host Loader entry for @deepseek-ai/dsh-client-ui-capability-map.
 * Exposes `GET /api/capability-map/status` which accurately classifies every
 * capability node into three mutually exclusive states:
 * - 'active':   loaded, enabled, and ACTIVE in the current DSH runtime
 * - 'disabled': plugin exists in DSH repo or profile/loader, but is currently disabled/unmounted
 * - 'missing':  no matching plugin exists in runtime, profile, or local DSH repository
 */

import { existsSync, readdirSync, readFileSync, type Dirent } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Context, FiberState } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-skill'
import {
  CAPABILITY_CATALOG,
  CAPABILITY_DOMAINS,
  classifyUnknownPlugin,
  type CapabilityMapSnapshot,
  type CapabilityStatus,
  type DisabledReason,
  type EvaluatedCapabilityNode,
  type MatchedPluginRuntime,
} from './capability-catalog.ts'

const ACTIVE_FIBER_STATE = 2 as FiberState.ACTIVE

interface RepoPackageInfo {
  readonly name: string
  readonly path: string
}

let cachedRepoPackages: readonly RepoPackageInfo[] | null = null

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

/**
 * Scan local DSH repository `packages/<group>/<pkg>/package.json` once and cache.
 * Lets Capability Map distinguish "we already own this plugin, just not enabled"
 * from "we do not have this capability yet".
 */
function scanLocalRepoPackages(): readonly RepoPackageInfo[] {
  if (cachedRepoPackages !== null) return cachedRepoPackages
  const list: RepoPackageInfo[] = []
  const candidates = [
    resolve(process.cwd(), 'packages'),
    resolve(import.meta.dirname, '..', '..', '..'),
  ]
  const packagesRoot = candidates.find(dir => existsSync(dir) && existsSync(join(dir, 'client')))
  if (!packagesRoot) {
    cachedRepoPackages = []
    return cachedRepoPackages
  }
  try {
    const groups = readdirSync(packagesRoot, { withFileTypes: true })
    for (const group of groups) {
      if (!group.isDirectory()) continue
      const groupDir = join(packagesRoot, group.name)
      let pkgs: Dirent[]
      try {
        pkgs = readdirSync(groupDir, { withFileTypes: true })
      }
      catch (_e) {
        continue
      }
      for (const pkg of pkgs) {
        if (!pkg.isDirectory()) continue
        const pkgJsonPath = join(groupDir, pkg.name, 'package.json')
        if (!existsSync(pkgJsonPath)) continue
        try {
          const parsed = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as { name?: string }
          if (typeof parsed.name === 'string' && parsed.name.trim()) {
            list.push({
              name: parsed.name.trim(),
              path: `packages/${group.name}/${pkg.name}`,
            })
          }
        }
        catch (_parseErr) {
          // Ignore malformed package.json files.
        }
      }
    }
  }
  catch (_dirErr) {
    // Ignore filesystem scan errors.
  }
  cachedRepoPackages = list
  return list
}

interface ProfileBundleEntry {
  readonly name: string
  readonly enabled: boolean
}

/**
 * Scan `~/.dsh/profiles/` for user-installed third-party plugin bundles,
 * checking `cordis.patch.yml` for explicit `disabled: true` markers.
 */
function scanInstalledProfileBundles(): readonly ProfileBundleEntry[] {
  const map = new Map<string, boolean>()
  const profilesDir = join(homedir(), '.dsh', 'profiles')
  if (!existsSync(profilesDir)) return []
  try {
    const profiles = readdirSync(profilesDir, { withFileTypes: true })
    for (const profile of profiles) {
      if (!profile.isDirectory()) continue
      const pkgPath = join(profilesDir, profile.name, 'package.json')
      if (existsSync(pkgPath)) {
        try {
          const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
            dependencies?: Record<string, string>
          }
          if (parsed.dependencies && typeof parsed.dependencies === 'object') {
            for (const depName of Object.keys(parsed.dependencies)) {
              if (!map.has(depName)) map.set(depName, true)
            }
          }
        }
        catch (_parseErr) {
          // Ignore malformed profile package.json.
        }
      }
      const patchPath = join(profilesDir, profile.name, 'cordis.patch.yml')
      if (existsSync(patchPath)) {
        try {
          const text = readFileSync(patchPath, 'utf8')
          const blocks = text.split(/\r?\n\s*-\s+/u)
          for (const block of blocks) {
            const nameMatch = /name:\s*['"]?([@\w./-]+)['"]?/u.exec(block)
            if (!nameMatch?.[1] || nameMatch[1] === 'cordis:group') continue
            const isDisabled = /disabled:\s*true\b/u.test(block)
            map.set(nameMatch[1], !isDisabled)
          }
        }
        catch (_readErr) {
          // Ignore unreadable patch files.
        }
      }
    }
  }
  catch (_dirErr) {
    // Ignore inaccessible profiles dir.
  }
  return Array.from(map.entries())
    .map(([name, enabled]) => ({ name, enabled }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

function matchesToken(candidate: string, matcher: string): boolean {
  const c = candidate.toLowerCase()
  const m = matcher.toLowerCase()
  return c === m || c.includes(m)
}

async function buildSnapshot(ctx: Context): Promise<CapabilityMapSnapshot> {
  const runtimePlugins: MatchedPluginRuntime[] = []
  let activeLoaderCount = 0
  let activePresetRowCount = 0

  const loader = ctx.get('loader')
  if (loader) {
    for (const entry of loader.entries()) {
      if (entry.options.group) continue
      const active = entry.fiber?.state === ACTIVE_FIBER_STATE
      const enabled = !entry.disabled
      if (active && enabled) activeLoaderCount += 1
      runtimePlugins.push({
        id: entry.id,
        moduleName: entry.options.name,
        source: 'loader',
        enabled,
        active: active && enabled,
      })
    }
  }

  const presets = ctx.get('agentPresets')
  if (presets) {
    try {
      const groups = await presets.compositionInventory()
      for (const group of groups) {
        const presetLabel = 'id' in group && typeof group.id === 'string' ? group.id : 'default'
        for (const row of group.rows) {
          const fiberActive = row.fiberState === ACTIVE_FIBER_STATE
          const enabled = row.enabled === true || (row.enabled === 'conditional' && fiberActive)
          if (fiberActive && enabled) activePresetRowCount += 1
          runtimePlugins.push({
            id: row.entryId ?? row.moduleName,
            moduleName: row.moduleName,
            source: 'preset',
            enabled,
            active: fiberActive || enabled,
            presetId: presetLabel,
          })
        }
      }
    }
    catch (_presetErr) {
      // Preset inventory is optional outside preset-backed web-app mode.
    }
  }

  const profileBundles = scanInstalledProfileBundles()
  for (const bundle of profileBundles) {
    const alreadySeen = runtimePlugins.some(p => p.moduleName.toLowerCase() === bundle.name.toLowerCase())
    if (!alreadySeen) {
      runtimePlugins.push({
        id: bundle.name,
        moduleName: bundle.name,
        source: 'profile-bundle',
        enabled: bundle.enabled,
        active: bundle.enabled,
      })
    }
  }

  const repoPackages = scanLocalRepoPackages()
  const matchedRuntimeNames = new Set<string>()

  const evaluatedNodes: EvaluatedCapabilityNode[] = CAPABILITY_CATALOG.map((node) => {
    const matched: MatchedPluginRuntime[] = []
    for (const rp of runtimePlugins) {
      const hit = node.pluginMatchers.some(m => matchesToken(rp.moduleName, m) || matchesToken(rp.id, m))
      if (hit) {
        matched.push(rp)
        matchedRuntimeNames.add(rp.moduleName.toLowerCase())
      }
    }

    const repoHits = repoPackages.filter(pkg =>
      node.pluginMatchers.some(m => matchesToken(pkg.name, m)),
    )

    let status: CapabilityStatus = 'missing'
    let disabledReason: DisabledReason | undefined

    if (matched.some(m => m.active && m.enabled)) {
      status = 'active'
    }
    else if (matched.length > 0) {
      status = 'disabled'
      const first = matched[0]
      if (first?.source === 'loader') disabledReason = 'loader-disabled'
      else if (first?.source === 'preset') disabledReason = 'preset-disabled'
      else disabledReason = 'profile-disabled'
    }
    else if (repoHits.length > 0) {
      status = 'disabled'
      disabledReason = 'repo-unmounted'
    }

    return {
      ...node,
      status,
      matchedPlugins: matched,
      ...(disabledReason ? { disabledReason } : {}),
      ...(repoHits.length > 0 ? { repoPackages: repoHits } : {}),
    }
  })

  // Auto-discover user-installed third-party bundles not yet in CAPABILITY_CATALOG.
  for (const bundle of profileBundles) {
    if (bundle.name.startsWith('@deepseek-ai/dsh-')) continue
    if (matchedRuntimeNames.has(bundle.name.toLowerCase())) continue
    const domainId = classifyUnknownPlugin(bundle.name)
    evaluatedNodes.push({
      id: `auto-${bundle.name.replace(/[^a-zA-Z0-9_-]+/gu, '-').toLowerCase()}`,
      domainId,
      tier: 2,
      origin: 'community',
      titleZh: `${bundle.name}（自动发现）`,
      titleEn: `${bundle.name} (Auto-discovered)`,
      summaryZh: '已安装的第三方扩展插件，已按多 Agent 能力域自动归类。',
      summaryEn: 'Installed community extension bundle auto-classified into this domain.',
      pluginMatchers: [bundle.name],
      pluginBundleName: bundle.name,
      displayPlugins: [bundle.name],
      benchmarkRefs: ['Community DSH Plugin'],
      jumpTarget: {
        kind: 'plugin-bundle',
        packageName: bundle.name,
        labelZh: '打开该插件详情',
        labelEn: 'Open Plugin Detail',
      },
      status: bundle.enabled ? 'active' : 'disabled',
      ...(bundle.enabled ? {} : { disabledReason: 'profile-disabled' as const }),
      matchedPlugins: [{
        id: bundle.name,
        moduleName: bundle.name,
        source: 'profile-bundle',
        enabled: bundle.enabled,
        active: bundle.enabled,
      }],
      autoDiscovered: true,
    })
  }

  let loadedSkillCount = 0
  const skillRegistry = ctx.get('skills')
  if (skillRegistry && typeof skillRegistry.list === 'function') {
    try {
      const skills = await skillRegistry.list()
      loadedSkillCount = Array.isArray(skills) ? skills.length : 0
    }
    catch (_skillErr) {
      loadedSkillCount = 0
    }
  }

  const activeNodes = evaluatedNodes.filter(n => n.status === 'active').length
  const disabledNodes = evaluatedNodes.filter(n => n.status === 'disabled').length
  const missingNodes = evaluatedNodes.filter(n => n.status === 'missing').length
  const officialNodes = evaluatedNodes.filter(n => n.origin === 'official').length
  const customNodes = evaluatedNodes.filter(n => n.origin === 'custom').length
  const communityNodes = evaluatedNodes.filter(n => n.origin === 'community').length

  return {
    generatedAt: new Date().toISOString(),
    domains: CAPABILITY_DOMAINS,
    nodes: evaluatedNodes,
    summary: {
      totalNodes: evaluatedNodes.length,
      activeNodes,
      disabledNodes,
      missingNodes,
      officialNodes,
      customNodes,
      communityNodes,
      activeLoaderCount,
      activePresetRowCount,
      installedProfileBundles: profileBundles.map(b => b.name),
      loadedSkillCount,
    },
  }
}

export const inject = {
  webServer: { required: false },
  loader: { required: false },
  agentPresets: { required: false },
  skills: { required: false },
}

export function apply(ctx: Context): void {
  ctx.inject(['webServer'], (serverCtx) => {
    serverCtx.effect(function* () {
      yield serverCtx.webServer.register({
        kind: 'exact',
        path: '/api/capability-map/status',
        async handler(req: IncomingMessage, res: ServerResponse) {
          if (req.method !== 'GET') {
            sendJson(res, 405, { error: 'Method not allowed' })
            return
          }
          try {
            const snapshot = await buildSnapshot(ctx)
            sendJson(res, 200, snapshot)
          }
          catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error)
            sendJson(res, 500, { error: message })
          }
        },
      })
    }, 'ui-capability-map: status route')
  })
}
