/**
 * Multimodal asset gallery, provider config, and OpenAI-compatible image generation
 * client backed by native node:sqlite.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { resolveCredential } from '../../secrets-hooks/src/vault.js'

export const DEFAULT_MEDIA_DB = path.join(os.homedir(), '.dsh', 'media-studio.sqlite')
export const DEFAULT_MEDIA_OUT_DIR = path.join(os.homedir(), '.dsh', 'media-assets')

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

export class MediaStudioStore {
  constructor(dbPath = DEFAULT_MEDIA_DB, outputDir = DEFAULT_MEDIA_OUT_DIR) {
    this.dbPath = dbPath
    this.outputDir = outputDir
    ensureDir(path.dirname(dbPath))
    ensureDir(outputDir)
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS media_providers (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        base_url TEXT NOT NULL,
        model TEXT NOT NULL,
        api_key_env TEXT NOT NULL DEFAULT 'OPENAI_API_KEY',
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        prompt TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        aspect_ratio TEXT NOT NULL DEFAULT '1:1',
        file_path TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        annotations_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_media_kind ON media_assets(kind, created_at);
    `)
  }

  configureProvider({ id = 'default-image', kind = 'image', baseUrl, model, apiKeyEnv = 'OPENAI_API_KEY' }) {
    const cleanId = String(id || 'default-image').trim()
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO media_providers (id, kind, base_url, model, api_key_env, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind,
          base_url = excluded.base_url,
          model = excluded.model,
          api_key_env = excluded.api_key_env,
          updated_at = excluded.updated_at
      `)
      .run(
        cleanId,
        String(kind || 'image'),
        String(baseUrl || 'https://api.openai.com/v1'),
        String(model || 'gpt-image-1'),
        String(apiKeyEnv || 'OPENAI_API_KEY'),
        now,
      )
    return this.getStatus()
  }

  getProvider(id = 'default-image') {
    const row = this.db.prepare(`SELECT * FROM media_providers WHERE id = ?`).get(id)
    if (row) return row
    return {
      id: 'default-image',
      kind: 'image',
      base_url: process.env.DSH_MEDIA_BASE_URL || 'https://api.openai.com/v1',
      model: process.env.DSH_MEDIA_IMAGE_MODEL || 'gpt-image-1',
      api_key_env: process.env.DSH_MEDIA_API_KEY_ENV || 'OPENAI_API_KEY',
    }
  }

  async generateImage({ prompt, size = '1024x1024', aspectRatio = '1:1', providerId = 'default-image', outputPath = '', dryRun = false }) {
    const provider = this.getProvider(providerId)
    const apiKey = resolveCredential(provider.api_key_env, this.vaultOptions)
    const endpoint = `${String(provider.base_url).replace(/\/+$/, '')}/images/generations`

    if (dryRun) {
      return {
        dryRun: true,
        endpoint,
        model: provider.model,
        apiKeyEnv: provider.api_key_env,
        hasApiKey: Boolean(apiKey),
        size,
        aspectRatio,
        prompt,
      }
    }

    if (!apiKey) {
      return {
        ok: false,
        error: `Missing API key in environment variable ${provider.api_key_env}. Set ${provider.api_key_env} or configure a provider via media_configure_provider.`,
        endpoint,
        model: provider.model,
      }
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: provider.model,
        prompt,
        n: 1,
        size,
        response_format: 'b64_json',
      }),
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      return { ok: false, status: res.status, error: errText.slice(0, 500) || res.statusText }
    }

    const payload = await res.json()
    const first = payload?.data?.[0]
    let imgBuf = null
    if (first?.b64_json) {
      imgBuf = Buffer.from(first.b64_json, 'base64')
    } else if (first?.url) {
      const imgRes = await fetch(first.url)
      imgBuf = Buffer.from(await imgRes.arrayBuffer())
    }
    if (!imgBuf) {
      return { ok: false, error: 'Provider response did not include b64_json or url.' }
    }

    const assetId = `img_${crypto.randomBytes(6).toString('hex')}`
    const targetPath = outputPath ? path.resolve(outputPath) : path.join(this.outputDir, `${assetId}.png`)
    ensureDir(path.dirname(targetPath))
    fs.writeFileSync(targetPath, imgBuf)

    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO media_assets (id, kind, prompt, provider, model, aspect_ratio, file_path, created_at)
        VALUES (?, 'image', ?, ?, ?, ?, ?, ?)
      `)
      .run(assetId, prompt, provider.id, provider.model, aspectRatio, targetPath, now)

    return {
      ok: true,
      assetId,
      kind: 'image',
      filePath: targetPath,
      bytes: imgBuf.length,
      model: provider.model,
      aspectRatio,
    }
  }

  registerAsset({ kind = 'image', prompt = '', filePath, provider = 'local', model = 'manual', aspectRatio = '1:1', tags = [] }) {
    const assetId = `${kind.slice(0, 3)}_${crypto.randomBytes(6).toString('hex')}`
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO media_assets (id, kind, prompt, provider, model, aspect_ratio, file_path, tags_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(assetId, kind, prompt, provider, model, aspectRatio, path.resolve(filePath), JSON.stringify(tags), now)
    return this.getAsset(assetId)
  }

  annotateAsset(assetId, note) {
    const row = this.db.prepare(`SELECT annotations_json FROM media_assets WHERE id = ?`).get(assetId)
    if (!row) return { ok: false, error: `Asset not found: ${assetId}` }
    const list = JSON.parse(row.annotations_json || '[]')
    list.push({ note: String(note || ''), at: new Date().toISOString() })
    this.db.prepare(`UPDATE media_assets SET annotations_json = ? WHERE id = ?`).run(JSON.stringify(list), assetId)
    return { ok: true, asset: this.getAsset(assetId) }
  }

  getAsset(assetId) {
    const r = this.db.prepare(`SELECT * FROM media_assets WHERE id = ?`).get(assetId)
    if (!r) return null
    return {
      id: r.id,
      kind: r.kind,
      prompt: r.prompt,
      provider: r.provider,
      model: r.model,
      aspectRatio: r.aspect_ratio,
      filePath: r.file_path,
      tags: JSON.parse(r.tags_json || '[]'),
      annotations: JSON.parse(r.annotations_json || '[]'),
      createdAt: r.created_at,
    }
  }

  listAssets({ kind = '', limit = 30 } = {}) {
    const cap = Math.max(1, Math.min(200, Number(limit) || 30))
    const rows = kind
      ? this.db.prepare(`SELECT * FROM media_assets WHERE kind = ? ORDER BY created_at DESC LIMIT ?`).all(kind, cap)
      : this.db.prepare(`SELECT * FROM media_assets ORDER BY created_at DESC LIMIT ?`).all(cap)
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      prompt: r.prompt,
      provider: r.provider,
      model: r.model,
      aspectRatio: r.aspect_ratio,
      filePath: r.file_path,
      tags: JSON.parse(r.tags_json || '[]'),
      annotations: JSON.parse(r.annotations_json || '[]'),
      createdAt: r.created_at,
    }))
  }

  getStatus() {
    const providers = this.db.prepare(`SELECT * FROM media_providers ORDER BY id ASC`).all().map((p) => ({
      id: p.id,
      kind: p.kind,
      baseUrl: p.base_url,
      model: p.model,
      apiKeyEnv: p.api_key_env,
      hasApiKey: Boolean(resolveCredential(p.api_key_env, this.vaultOptions)),
    }))
    const counts = this.db.prepare(`SELECT kind, COUNT(*) AS cnt FROM media_assets GROUP BY kind`).all()
    return {
      dbPath: this.dbPath,
      outputDir: this.outputDir,
      providers,
      assetCounts: counts,
    }
  }

  close() {
    try {
      this.db.close()
    } catch (_err) {
      // ignore
    }
  }
}
