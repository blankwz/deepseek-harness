/**
 * Persistent LangGraph InMemoryStore wrapper backed by Node 24 native node:sqlite.
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { InMemoryStore } from '@langchain/langgraph'

export const DEFAULT_MEMORY_DB = join(homedir(), '.dsh', 'episodic-memory', 'memory.db')

function normalizeNamespace(namespace) {
  if (Array.isArray(namespace)) {
    const clean = namespace.map((s) => String(s).trim()).filter(Boolean)
    return clean.length > 0 ? clean : ['default']
  }
  if (typeof namespace === 'string' && namespace.trim()) {
    return namespace.split('/').map((s) => s.trim()).filter(Boolean)
  }
  return ['default']
}

function serializeNs(ns) {
  return ns.join('/')
}

export class PersistentEpisodicMemoryStore {
  constructor(dbPath = DEFAULT_MEMORY_DB) {
    this.dbPath = dbPath
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;')
    }
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS episodic_memories (
        namespace TEXT NOT NULL,
        key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (namespace, key)
      );
    `)
    this.store = new InMemoryStore()
    this.updatedAtMap = new Map()
    this.readyPromise = this._hydrate()
  }

  _mapKey(ns, key) {
    return `${serializeNs(ns)}::${key}`
  }

  async _hydrate() {
    const rows = this.db.prepare('SELECT namespace, key, value_json, tags_json, updated_at FROM episodic_memories').all()
    for (const row of rows) {
      const ns = normalizeNamespace(row.namespace)
      let value
      try {
        value = JSON.parse(row.value_json)
      } catch (_corruptJson) {
        // Skip corrupted legacy rows.
        continue
      }
      await this.store.put(ns, row.key, value)
      this.updatedAtMap.set(this._mapKey(ns, row.key), row.updated_at)
    }
  }

  close() {
    this.db.close()
  }

  async put(namespace, key, value, tags = []) {
    await this.readyPromise
    const ns = normalizeNamespace(namespace)
    const cleanKey = String(key || '').trim() || `mem_${Date.now().toString(36)}`
    const payload = value && typeof value === 'object' ? { ...value, _tags: tags } : { text: String(value ?? ''), _tags: tags }
    const now = new Date().toISOString()

    await this.store.put(ns, cleanKey, payload)
    this.updatedAtMap.set(this._mapKey(ns, cleanKey), now)
    this.db.prepare(`
      INSERT INTO episodic_memories (namespace, key, value_json, tags_json, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(namespace, key) DO UPDATE SET
        value_json = excluded.value_json,
        tags_json = excluded.tags_json,
        updated_at = excluded.updated_at
    `).run(serializeNs(ns), cleanKey, JSON.stringify(payload), JSON.stringify(tags), now)

    return { namespace: ns, key: cleanKey, updatedAt: now, value: payload }
  }

  async get(namespace, key) {
    await this.readyPromise
    const ns = normalizeNamespace(namespace)
    const item = await this.store.get(ns, String(key))
    return item ? { namespace: item.namespace, key: item.key, value: item.value, updatedAt: item.updatedAt } : null
  }

  async delete(namespace, key) {
    await this.readyPromise
    const ns = normalizeNamespace(namespace)
    await this.store.delete(ns, String(key))
    this.updatedAtMap.delete(this._mapKey(ns, String(key)))
    const info = this.db.prepare('DELETE FROM episodic_memories WHERE namespace = ? AND key = ?').run(serializeNs(ns), String(key))
    return { deleted: info.changes > 0, namespace: ns, key: String(key) }
  }

  async search(namespacePrefix, query = '', limit = 10) {
    await this.readyPromise
    const ns = namespacePrefix ? normalizeNamespace(namespacePrefix) : []
    const items = await this.store.search(ns, { limit: 200 })
    const tokens = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)

    const scored = items.map((item) => {
      const haystack = `${item.namespace.join('/')} ${item.key} ${JSON.stringify(item.value)}`.toLowerCase()
      let score = 0
      if (tokens.length === 0) {
        score = 1
      } else {
        for (const tok of tokens) {
          if (haystack.includes(tok)) score += 1
        }
      }
      return { item, score }
    })

    const filtered = tokens.length === 0 ? scored : scored.filter((s) => s.score > 0)
    const tsOf = (item) => {
      const raw = this.updatedAtMap.get(this._mapKey(item.namespace, item.key))
      if (raw) {
        const parsed = Date.parse(raw)
        if (!Number.isNaN(parsed)) return parsed
      }
      return item.updatedAt?.getTime?.() ?? 0
    }
    filtered.sort((a, b) => b.score - a.score || tsOf(b.item) - tsOf(a.item))

    return filtered.slice(0, Math.max(1, Math.min(limit, 50))).map(({ item, score }) => ({
      namespace: item.namespace,
      key: item.key,
      score,
      value: item.value,
      updatedAt: this.updatedAtMap.get(this._mapKey(item.namespace, item.key)) ?? item.updatedAt,
    }))
  }

  async listNamespaces() {
    await this.readyPromise
    const rows = this.db.prepare('SELECT namespace, COUNT(*) as count FROM episodic_memories GROUP BY namespace ORDER BY count DESC').all()
    return rows.map((r) => ({ namespace: normalizeNamespace(r.namespace), count: Number(r.count) }))
  }
}
