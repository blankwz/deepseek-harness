/**
 * Agent-to-Agent (A2A) protocol peer registry, Agent Card builder,
 * discovery client, and JSON-RPC 2.0 task delegator backed by node:sqlite.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { resolveCredential } from '../../secrets-hooks/src/vault.js'

export const DEFAULT_A2A_DB = path.join(os.homedir(), '.dsh', 'a2a-peers.sqlite')

function ensureParentDir(filePath) {
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

export function buildLocalAgentCard({ name = 'DSH Control Plane', url = 'http://127.0.0.1:8787', description = 'DeepSeek Harness multi-agent control plane with Cordis plugins.' } = {}) {
  return {
    name,
    description,
    url,
    version: '0.1.0',
    protocolVersion: '0.2',
    capabilities: {
      streaming: true,
      pushNotifications: false,
      stateTransitionHistory: true,
    },
    defaultInputModes: ['text/plain', 'application/json'],
    defaultOutputModes: ['text/plain', 'application/json'],
    skills: [
      { id: 'orchestration', name: 'Multi-Agent Orchestration', description: 'Delegate and coordinate tasks across DSH plugins and fleets.' },
      { id: 'code-and-office', name: 'Code & Office Deliverables', description: 'Produce verified code, reports, PPTX, Word, and Excel artifacts.' },
    ],
  }
}

export class A2APeerStore {
  constructor(dbPath = DEFAULT_A2A_DB) {
    this.dbPath = dbPath
    ensureParentDir(dbPath)
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS a2a_peers (
        peer_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        base_url TEXT NOT NULL,
        card_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS a2a_tasks (
        task_id TEXT PRIMARY KEY,
        peer_id TEXT NOT NULL,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL,
        response_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
    `)
  }

  savePeer({ peerId = '', name, baseUrl, card }) {
    const cleanUrl = String(baseUrl || '').replace(/\/+$/, '')
    const id = String(peerId || '').trim() || `peer_${crypto.createHash('sha1').update(cleanUrl).digest('hex').slice(0, 10)}`
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO a2a_peers (peer_id, name, base_url, card_json, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(peer_id) DO UPDATE SET
          name = excluded.name,
          base_url = excluded.base_url,
          card_json = excluded.card_json,
          updated_at = excluded.updated_at
      `)
      .run(id, String(name || id), cleanUrl, JSON.stringify(card || {}), now)
    return { ok: true, peerId: id, name: String(name || id), baseUrl: cleanUrl, updatedAt: now }
  }

  async discoverPeer(baseUrl) {
    const cleanUrl = String(baseUrl || '').trim().replace(/\/+$/, '')
    if (!/^https?:\/\//i.test(cleanUrl)) {
      return { ok: false, error: 'base_url must start with http:// or https://' }
    }
    const cardUrl = `${cleanUrl}/.well-known/agent.json`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const res = await fetch(cardUrl, { signal: controller.signal })
      if (!res.ok) return { ok: false, cardUrl, status: res.status, error: res.statusText }
      const card = await res.json()
      const saved = this.savePeer({ name: card.name || cleanUrl, baseUrl: cleanUrl, card })
      return { ok: true, cardUrl, peer: saved, card }
    } catch (err) {
      return { ok: false, cardUrl, error: err instanceof Error ? err.message : String(err) }
    } finally {
      clearTimeout(timer)
    }
  }

  listPeers() {
    const rows = this.db.prepare(`SELECT peer_id, name, base_url, card_json, updated_at FROM a2a_peers ORDER BY updated_at DESC`).all()
    return {
      count: rows.length,
      peers: rows.map((r) => ({
        peerId: r.peer_id,
        name: r.name,
        baseUrl: r.base_url,
        card: JSON.parse(r.card_json || '{}'),
        updatedAt: r.updated_at,
      })),
    }
  }

  async delegateTask({ peerId, prompt, authEnv = '', dryRun = true }) {
    const peer = this.db.prepare(`SELECT * FROM a2a_peers WHERE peer_id = ?`).get(peerId)
    if (!peer) return { ok: false, error: `Peer not found: ${peerId}` }
    const taskId = `a2a_${crypto.randomBytes(6).toString('hex')}`
    const rpcPayload = {
      jsonrpc: '2.0',
      id: taskId,
      method: 'tasks/send',
      params: {
        id: taskId,
        message: { role: 'user', parts: [{ type: 'text', text: String(prompt || '') }] },
      },
    }
    if (dryRun) {
      return { ok: true, dryRun: true, taskId, endpoint: peer.base_url, rpcPayload }
    }
    const headers = { 'Content-Type': 'application/json' }
    const token = authEnv ? resolveCredential(authEnv, this.vaultOptions) : ''
    if (token) {
      headers.Authorization = `Bearer ${token}`
    }
    const res = await fetch(peer.base_url, {
      method: 'POST',
      headers,
      body: JSON.stringify(rpcPayload),
    })
    const bodyText = await res.text()
    let parsed = { raw: bodyText.slice(0, 1000) }
    try {
      parsed = JSON.parse(bodyText)
    } catch (_err) {
      // keep raw text fallback
    }
    const status = res.ok ? 'submitted' : 'failed'
    this.db
      .prepare(`INSERT INTO a2a_tasks (task_id, peer_id, prompt, status, response_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(taskId, peerId, String(prompt || ''), status, JSON.stringify(parsed), new Date().toISOString())
    return { ok: res.ok, status: res.status, taskId, response: parsed }
  }

  close() {
    try {
      this.db.close()
    } catch (_err) {
      // ignore
    }
  }
}
