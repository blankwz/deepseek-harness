/**
 * One-Click Web App Deployment inspector, pre-flight planner (Cloudflare Pages / Vercel),
 * and deployment history ledger backed by native node:sqlite.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const DEFAULT_DEPLOY_DB = path.join(os.homedir(), '.dsh', 'deploy-studio.sqlite')
const VALID_PROVIDERS = ['cloudflare-pages', 'vercel']

function ensureParentDir(filePath) {
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

export function inspectWebProject(projectDir) {
  const absDir = path.resolve(projectDir || '.')
  if (!fs.existsSync(absDir)) {
    return { ok: false, error: `Directory not found: ${absDir}` }
  }
  const pkgPath = path.join(absDir, 'package.json')
  let framework = 'static'
  let buildCommand = ''
  let outputDir = '.'

  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
      if (deps.next) {
        framework = 'nextjs'
        buildCommand = 'npm run build'
        outputDir = 'out'
      } else if (deps.vite) {
        framework = 'vite'
        buildCommand = 'npm run build'
        outputDir = 'dist'
      } else if (deps.astro) {
        framework = 'astro'
        buildCommand = 'npm run build'
        outputDir = 'dist'
      } else if (pkg.scripts?.build) {
        framework = 'node-web'
        buildCommand = 'npm run build'
        outputDir = fs.existsSync(path.join(absDir, 'dist')) ? 'dist' : 'build'
      }
    } catch (_err) {
      // treat as static
    }
  } else if (fs.existsSync(path.join(absDir, 'dist', 'index.html'))) {
    outputDir = 'dist'
  }

  const resolvedOutput = path.join(absDir, outputDir)
  const hasIndexHtml = fs.existsSync(path.join(resolvedOutput, 'index.html'))
  const hasWranglerConfig = fs.existsSync(path.join(absDir, 'wrangler.toml')) || fs.existsSync(path.join(absDir, 'wrangler.jsonc'))
  const hasVercelConfig = fs.existsSync(path.join(absDir, 'vercel.json'))

  return {
    ok: true,
    projectDir: absDir,
    framework,
    buildCommand,
    outputDir,
    outputExists: fs.existsSync(resolvedOutput),
    hasIndexHtml,
    hasWranglerConfig,
    hasVercelConfig,
  }
}

export class DeployStudioStore {
  constructor(dbPath = DEFAULT_DEPLOY_DB) {
    this.dbPath = dbPath
    ensureParentDir(dbPath)
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS deployments (
        deploy_id TEXT PRIMARY KEY,
        project_name TEXT NOT NULL,
        provider TEXT NOT NULL,
        project_dir TEXT NOT NULL,
        output_dir TEXT NOT NULL,
        command_preview TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'planned',
        public_url TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
    `)
  }

  createDeployPlan({ projectName, provider = 'cloudflare-pages', projectDir = '.', outputDir = '' }) {
    if (!VALID_PROVIDERS.includes(provider)) {
      return { ok: false, error: `Unsupported provider '${provider}'. Valid: ${VALID_PROVIDERS.join(', ')}` }
    }
    const inspection = inspectWebProject(projectDir)
    if (!inspection.ok) return inspection

    const cleanProject = String(projectName || path.basename(inspection.projectDir)).trim().toLowerCase().replace(/[^a-z0-9-]/g, '-')
    const finalOut = outputDir || inspection.outputDir
    const commandPreview =
      provider === 'cloudflare-pages'
        ? `npx wrangler pages deploy ${finalOut} --project-name ${cleanProject}`
        : `npx vercel deploy ${finalOut} --prod --yes`

    const deployId = `dep_${crypto.randomBytes(5).toString('hex')}`
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO deployments (deploy_id, project_name, provider, project_dir, output_dir, command_preview, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'planned', ?)
      `)
      .run(deployId, cleanProject, provider, inspection.projectDir, finalOut, commandPreview, now)

    return {
      ok: true,
      deployId,
      projectName: cleanProject,
      provider,
      inspection,
      commandPreview,
      requiredEnv: provider === 'cloudflare-pages' ? ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'] : ['VERCEL_TOKEN'],
      status: 'planned',
      createdAt: now,
    }
  }

  listDeployments(limit = 20) {
    const cap = Math.max(1, Math.min(100, Number(limit) || 20))
    const rows = this.db.prepare(`SELECT * FROM deployments ORDER BY created_at DESC LIMIT ?`).all(cap)
    return { count: rows.length, deployments: rows }
  }

  close() {
    try {
      this.db.close()
    } catch (_err) {
      // ignore
    }
  }
}
