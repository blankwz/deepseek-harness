/**
 * AES-256-GCM encrypted Secrets Vault + Lifecycle Hooks registry backed by node:sqlite.
 * Never returns plaintext secrets in listing APIs.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const DEFAULT_VAULT_DB = path.join(os.homedir(), '.dsh', 'secrets-hooks.sqlite')
export const DEFAULT_VAULT_KEY = path.join(os.homedir(), '.dsh', '.vault.key')

export const VALID_HOOK_EVENTS = [
  'pre_tool',
  'post_tool',
  'on_turn_end',
  'on_error',
  'app_will_quit',
]

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

function loadOrCreateMasterKey(keyPath) {
  ensureDir(path.dirname(keyPath))
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, 'utf8').trim()
    const buf = Buffer.from(raw, 'hex')
    if (buf.length === 32) return buf
  }
  const key = crypto.randomBytes(32)
  fs.writeFileSync(keyPath, key.toString('hex'), { mode: 0o600 })
  return key
}

function maskPreview(secret) {
  const s = String(secret || '')
  if (s.length <= 4) return '****'
  if (s.length <= 10) return `${s.slice(0, 2)}****${s.slice(-2)}`
  return `${s.slice(0, 4)}****${s.slice(-4)}`
}

export class SecretsHooksStore {
  constructor(dbPath = DEFAULT_VAULT_DB, keyPath = DEFAULT_VAULT_KEY) {
    this.dbPath = dbPath
    this.key = loadOrCreateMasterKey(keyPath)
    ensureDir(path.dirname(dbPath))
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS secrets_vault (
        name TEXT PRIMARY KEY,
        scope TEXT NOT NULL DEFAULT 'global',
        description TEXT NOT NULL DEFAULT '',
        iv_hex TEXT NOT NULL,
        tag_hex TEXT NOT NULL,
        cipher_hex TEXT NOT NULL,
        preview TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS lifecycle_hooks (
        id TEXT PRIMARY KEY,
        event TEXT NOT NULL,
        matcher TEXT NOT NULL DEFAULT '*',
        action_type TEXT NOT NULL DEFAULT 'log',
        action_target TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hooks_event ON lifecycle_hooks(event, enabled);
    `)
  }

  encrypt(plaintext) {
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv)
    const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return { ivHex: iv.toString('hex'), tagHex: tag.toString('hex'), cipherHex: enc.toString('hex') }
  }

  decrypt(ivHex, tagHex, cipherHex) {
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, Buffer.from(ivHex, 'hex'))
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
    const dec = Buffer.concat([decipher.update(Buffer.from(cipherHex, 'hex')), decipher.final()])
    return dec.toString('utf8')
  }

  setSecret({ name, value, scope = 'global', description = '' }) {
    const cleanName = String(name || '').trim()
    if (!cleanName || !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(cleanName)) {
      return { ok: false, error: 'Secret name must start with a letter or underscore and use [A-Za-z0-9_.-].' }
    }
    const { ivHex, tagHex, cipherHex } = this.encrypt(value)
    const preview = maskPreview(value)
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO secrets_vault (name, scope, description, iv_hex, tag_hex, cipher_hex, preview, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET
          scope = excluded.scope,
          description = excluded.description,
          iv_hex = excluded.iv_hex,
          tag_hex = excluded.tag_hex,
          cipher_hex = excluded.cipher_hex,
          preview = excluded.preview,
          updated_at = excluded.updated_at
      `)
      .run(cleanName, String(scope || 'global'), String(description || ''), ivHex, tagHex, cipherHex, preview, now)
    return { ok: true, name: cleanName, scope, preview, updatedAt: now }
  }

  /** Internal helper for trusted runtime callers (never exposed as raw dump tool). */
  resolveSecretValue(name) {
    const row = this.db.prepare(`SELECT iv_hex, tag_hex, cipher_hex FROM secrets_vault WHERE name = ?`).get(name)
    if (!row) return null
    return this.decrypt(row.iv_hex, row.tag_hex, row.cipher_hex)
  }

  listSecrets(scope = '') {
    const rows = scope
      ? this.db.prepare(`SELECT name, scope, description, preview, updated_at FROM secrets_vault WHERE scope = ? ORDER BY name ASC`).all(scope)
      : this.db.prepare(`SELECT name, scope, description, preview, updated_at FROM secrets_vault ORDER BY name ASC`).all()
    return { count: rows.length, secrets: rows }
  }

  deleteSecret(name) {
    const info = this.db.prepare(`DELETE FROM secrets_vault WHERE name = ?`).run(name)
    return { ok: true, deleted: Number(info.changes || 0), name }
  }

  registerHook({ id = '', event, matcher = '*', actionType = 'log', actionTarget, enabled = true }) {
    if (!VALID_HOOK_EVENTS.includes(event)) {
      return { ok: false, error: `Unsupported event '${event}'. Valid events: ${VALID_HOOK_EVENTS.join(', ')}` }
    }
    const hookId = String(id || '').trim() || `hk_${crypto.randomBytes(5).toString('hex')}`
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO lifecycle_hooks (id, event, matcher, action_type, action_target, enabled, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          event = excluded.event,
          matcher = excluded.matcher,
          action_type = excluded.action_type,
          action_target = excluded.action_target,
          enabled = excluded.enabled,
          updated_at = excluded.updated_at
      `)
      .run(hookId, event, String(matcher || '*'), String(actionType || 'log'), String(actionTarget || ''), enabled ? 1 : 0, now)
    return { ok: true, id: hookId, event, matcher, actionType, actionTarget, enabled: Boolean(enabled), updatedAt: now }
  }

  listHooks(event = '') {
    const rows = event
      ? this.db.prepare(`SELECT * FROM lifecycle_hooks WHERE event = ? ORDER BY id ASC`).all(event)
      : this.db.prepare(`SELECT * FROM lifecycle_hooks ORDER BY event ASC, id ASC`).all()
    return {
      count: rows.length,
      hooks: rows.map((r) => ({
        id: r.id,
        event: r.event,
        matcher: r.matcher,
        actionType: r.action_type,
        actionTarget: r.action_target,
        enabled: Boolean(r.enabled),
        updatedAt: r.updated_at,
      })),
    }
  }

  dryRunHooks(event, subject = '') {
    const { hooks } = this.listHooks(event)
    const matched = hooks.filter((h) => {
      if (!h.enabled) return false
      if (!h.matcher || h.matcher === '*') return true
      return String(subject || '').includes(h.matcher)
    })
    return {
      event,
      subject,
      matchedCount: matched.length,
      matchedHooks: matched,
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

/**
 * Resolve a credential by checking process.env first, then falling back to
 * the local AES-256-GCM Secrets Vault without throwing if the vault does not exist yet.
 */
export function resolveCredential(name, { dbPath = DEFAULT_VAULT_DB, keyPath = DEFAULT_VAULT_KEY } = {}) {
  const keyName = String(name || '').trim()
  if (!keyName) return ''
  if (process.env[keyName]) return process.env[keyName]
  if (!fs.existsSync(dbPath) || !fs.existsSync(keyPath)) return ''
  let store = null
  try {
    store = new SecretsHooksStore(dbPath, keyPath)
    return store.resolveSecretValue(keyName) || ''
  } catch (_err) {
    return ''
  } finally {
    store?.close()
  }
}
