/**
 * Alma-inspired Prompts / Prompt Apps library, People contact entity graph,
 * and Rearview closed-vocabulary privacy footprint ledger on node:sqlite.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const DEFAULT_PROMPTS_PEOPLE_DB = path.join(os.homedir(), '.dsh', 'prompts-people.sqlite')

/** Closed vocabulary of allowed Rearview waypoints (fail-closed: no prompts, filenames, or PII). */
export const REARVIEW_WAYPOINTS = new Set([
  'turn',
  'reference',
  'task',
  'provider',
  'shell',
  'fs',
  'mcp',
  'skill',
  'agent',
  'rag',
  'memory',
  'browser',
  'deploy',
  'a2a',
])

const VALID_RECEIPTS = new Set(['ok', 'fail', 'unknown'])

function ensureParentDir(filePath) {
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

function minuteTimestamp() {
  return new Date().toISOString().slice(0, 16) + 'Z'
}

export class PromptsPeopleStore {
  constructor(dbPath = DEFAULT_PROMPTS_PEOPLE_DB) {
    this.dbPath = dbPath
    ensureParentDir(dbPath)
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS prompt_templates (
        slug TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        body TEXT NOT NULL,
        variables_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS people_contacts (
        person_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT '',
        org TEXT NOT NULL DEFAULT '',
        channel_handle TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rearview_footprints (
        rv_id TEXT PRIMARY KEY,
        minute_utc TEXT NOT NULL,
        chain TEXT NOT NULL,
        receipt TEXT NOT NULL
      );
    `)
  }

  savePrompt({ slug, title, category = 'general', body }) {
    const cleanSlug = String(slug || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-')
    if (!cleanSlug) return { ok: false, error: 'slug is required.' }
    const vars = Array.from(new Set((String(body || '').match(/\{\{([a-zA-Z0-9_]+)\}\}/g) || []).map((m) => m.slice(2, -2))))
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO prompt_templates (slug, title, category, body, variables_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(slug) DO UPDATE SET
          title = excluded.title,
          category = excluded.category,
          body = excluded.body,
          variables_json = excluded.variables_json,
          updated_at = excluded.updated_at
      `)
      .run(cleanSlug, String(title || cleanSlug), String(category || 'general'), String(body || ''), JSON.stringify(vars), now)
    return { ok: true, slug: cleanSlug, title: String(title || cleanSlug), category, variables: vars, updatedAt: now }
  }

  listPrompts(category = '') {
    const rows = category
      ? this.db.prepare(`SELECT * FROM prompt_templates WHERE category = ? ORDER BY slug ASC`).all(category)
      : this.db.prepare(`SELECT * FROM prompt_templates ORDER BY category ASC, slug ASC`).all()
    return {
      count: rows.length,
      prompts: rows.map((r) => ({
        slug: r.slug,
        title: r.title,
        category: r.category,
        variables: JSON.parse(r.variables_json || '[]'),
        updatedAt: r.updated_at,
      })),
    }
  }

  renderPrompt(slug, values = {}) {
    const row = this.db.prepare(`SELECT * FROM prompt_templates WHERE slug = ?`).get(slug)
    if (!row) return { ok: false, error: `Prompt not found: ${slug}` }
    const rendered = String(row.body).replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_m, k) =>
      Object.prototype.hasOwnProperty.call(values, k) ? String(values[k]) : `{{${k}}}`,
    )
    return { ok: true, slug: row.slug, title: row.title, rendered }
  }

  upsertPerson({ personId = '', name, role = '', org = '', channelHandle = '', notes = '' }) {
    const cleanName = String(name || '').trim()
    if (!cleanName) return { ok: false, error: 'name is required.' }
    const id = String(personId || '').trim() || `per_${crypto.createHash('sha1').update(cleanName.toLowerCase()).digest('hex').slice(0, 8)}`
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO people_contacts (person_id, name, role, org, channel_handle, notes, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(person_id) DO UPDATE SET
          name = excluded.name,
          role = excluded.role,
          org = excluded.org,
          channel_handle = excluded.channel_handle,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `)
      .run(id, cleanName, String(role), String(org), String(channelHandle), String(notes), now)
    return { ok: true, personId: id, name: cleanName, role, org, channelHandle, updatedAt: now }
  }

  searchPeople(query = '') {
    const q = String(query || '').trim().toLowerCase()
    const rows = this.db.prepare(`SELECT * FROM people_contacts ORDER BY name ASC`).all()
    const matched = q
      ? rows.filter((r) => `${r.name} ${r.role} ${r.org} ${r.channel_handle} ${r.notes}`.toLowerCase().includes(q))
      : rows
    return { count: matched.length, people: matched }
  }

  recordRearview(waypoints = [], receipt = 'unknown') {
    const sanitized = (Array.isArray(waypoints) ? waypoints : String(waypoints || '').split('>'))
      .map((w) => String(w || '').trim().toLowerCase())
      .filter((w) => REARVIEW_WAYPOINTS.has(w))
    if (sanitized.length === 0) {
      return { ok: false, error: `No valid closed-vocabulary waypoints provided. Allowed: ${Array.from(REARVIEW_WAYPOINTS).join(', ')}` }
    }
    const cleanReceipt = VALID_RECEIPTS.has(receipt) ? receipt : 'unknown'
    const rvId = `rv_${crypto.randomBytes(4).toString('hex')}`
    const minuteUtc = minuteTimestamp()
    const chain = sanitized.join('>')
    this.db
      .prepare(`INSERT INTO rearview_footprints (rv_id, minute_utc, chain, receipt) VALUES (?, ?, ?, ?)`)
      .run(rvId, minuteUtc, chain, cleanReceipt)
    return { ok: true, rvId, minuteUtc, chain, receipt: cleanReceipt }
  }

  showRearview(limit = 30) {
    const cap = Math.max(1, Math.min(200, Number(limit) || 30))
    const rows = this.db.prepare(`SELECT * FROM rearview_footprints ORDER BY rowid DESC LIMIT ?`).all(cap)
    return { count: rows.length, footprints: rows }
  }

  close() {
    try {
      this.db.close()
    } catch (_err) {
      // ignore
    }
  }
}
