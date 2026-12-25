/**
 * Multi-CLI Agent Fleet (Lead + needsYou digest), Swarm Shared Board
 * (@mention routing + stall detection), and Personal IM Channel Bridge
 * (Telegram / Discord / WeChat) backed by native node:sqlite.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { resolveCredential } from '../../secrets-hooks/src/vault.js'

export const DEFAULT_FLEET_DB = path.join(os.homedir(), '.dsh', 'fleet-swarm.sqlite')
const VALID_AGENT_STATES = ['starting', 'working', 'needs_you', 'done', 'idle', 'error', 'stopped']
const VALID_IM_PLATFORMS = ['telegram', 'discord', 'wechat', 'custom_webhook']

function ensureParentDir(filePath) {
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

function parseMentions(text) {
  const matches = String(text || '').match(/@([a-zA-Z0-9_-]+)/g) || []
  return Array.from(new Set(matches.map((m) => m.slice(1))))
}

export class FleetSwarmStore {
  constructor(dbPath = DEFAULT_FLEET_DB) {
    this.dbPath = dbPath
    ensureParentDir(dbPath)
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS fleet_agents (
        agent_ref TEXT PRIMARY KEY,
        engine TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'engineer',
        workspace TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL DEFAULT 'idle',
        ask_detail TEXT NOT NULL DEFAULT '',
        last_reply TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS swarms (
        swarm_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        goal TEXT NOT NULL DEFAULT '',
        formation TEXT NOT NULL DEFAULT 'pincer',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS swarm_posts (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        swarm_id TEXT NOT NULL,
        channel TEXT NOT NULL DEFAULT 'main',
        author TEXT NOT NULL,
        mentions_json TEXT NOT NULL DEFAULT '[]',
        kind TEXT NOT NULL DEFAULT 'post',
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS im_channels (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        target TEXT NOT NULL,
        webhook_or_token_env TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_swarm_posts ON swarm_posts(swarm_id, seq);
    `)
  }

  upsertAgent({ agentRef, engine = 'dsh', role = 'engineer', workspace = '', title = '', state = 'working', askDetail = '', lastReply = '' }) {
    const cleanRef = String(agentRef || '').trim()
    if (!cleanRef) return { ok: false, error: 'agentRef is required.' }
    const cleanState = VALID_AGENT_STATES.includes(state) ? state : 'working'
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO fleet_agents (agent_ref, engine, role, workspace, title, state, ask_detail, last_reply, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(agent_ref) DO UPDATE SET
          engine = excluded.engine,
          role = excluded.role,
          workspace = excluded.workspace,
          title = excluded.title,
          state = excluded.state,
          ask_detail = excluded.ask_detail,
          last_reply = excluded.last_reply,
          updated_at = excluded.updated_at
      `)
      .run(cleanRef, String(engine), String(role), String(workspace), String(title), cleanState, String(askDetail), String(lastReply).slice(0, 600), now)
    return { ok: true, agentRef: cleanRef, state: cleanState, updatedAt: now }
  }

  getFleetDigest() {
    const rows = this.db.prepare(`SELECT * FROM fleet_agents ORDER BY updated_at DESC`).all()
    const needsYou = []
    const working = []
    const finished = []
    const other = []
    for (const r of rows) {
      const item = {
        agentRef: r.agent_ref,
        engine: r.engine,
        role: r.role,
        workspace: r.workspace,
        title: r.title,
        state: r.state,
        askDetail: r.ask_detail,
        lastReply: r.last_reply,
        updatedAt: r.updated_at,
      }
      if (r.state === 'needs_you') needsYou.push(item)
      else if (r.state === 'working' || r.state === 'starting') working.push(item)
      else if (r.state === 'done') finished.push(item)
      else other.push(item)
    }
    return {
      totalAgents: rows.length,
      needsYouCount: needsYou.length,
      workingCount: working.length,
      finishedCount: finished.length,
      needsYou,
      working,
      finished,
      other,
    }
  }

  createSwarm({ title, goal = '', formation = 'pincer' }) {
    const swarmId = `sw_${crypto.randomBytes(5).toString('hex')}`
    const now = new Date().toISOString()
    this.db
      .prepare(`INSERT INTO swarms (swarm_id, title, goal, formation, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)`)
      .run(swarmId, String(title || 'Untitled Swarm'), String(goal || ''), String(formation || 'pincer'), now, now)
    return { ok: true, swarmId, title, goal, formation, status: 'active', createdAt: now }
  }

  postToSwarm({ swarmId, author, text, channel = 'main' }) {
    const swarm = this.db.prepare(`SELECT swarm_id FROM swarms WHERE swarm_id = ?`).get(swarmId)
    if (!swarm) return { ok: false, error: `Swarm not found: ${swarmId}` }
    const mentions = parseMentions(text)
    const kind = String(text || '').includes('[done]') ? 'done' : 'post'
    const now = new Date().toISOString()
    const info = this.db
      .prepare(`INSERT INTO swarm_posts (swarm_id, channel, author, mentions_json, kind, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(swarmId, String(channel || 'main'), String(author || 'coordinator'), JSON.stringify(mentions), kind, String(text || ''), now)
    this.db.prepare(`UPDATE swarms SET updated_at = ? WHERE swarm_id = ?`).run(now, swarmId)
    return { ok: true, seq: Number(info.lastInsertRowid), swarmId, channel, author, mentions, kind, createdAt: now }
  }

  readSwarmBoard(swarmId, limit = 50, channel = '') {
    const swarm = this.db.prepare(`SELECT * FROM swarms WHERE swarm_id = ?`).get(swarmId)
    if (!swarm) return { ok: false, error: `Swarm not found: ${swarmId}` }
    const cap = Math.max(1, Math.min(200, Number(limit) || 50))
    const posts = channel
      ? this.db.prepare(`SELECT * FROM swarm_posts WHERE swarm_id = ? AND channel = ? ORDER BY seq DESC LIMIT ?`).all(swarmId, channel, cap).reverse()
      : this.db.prepare(`SELECT * FROM swarm_posts WHERE swarm_id = ? ORDER BY seq DESC LIMIT ?`).all(swarmId, cap).reverse()

    const lastActivityMs = posts.length > 0 ? Date.parse(posts[posts.length - 1].created_at) : Date.parse(swarm.updated_at)
    const idleSecs = Math.max(0, Math.round((Date.now() - lastActivityMs) / 1000))
    const stalled = swarm.status === 'active' && idleSecs >= 180

    return {
      ok: true,
      swarm: {
        swarmId: swarm.swarm_id,
        title: swarm.title,
        goal: swarm.goal,
        formation: swarm.formation,
        status: swarm.status,
        idleSecs,
        stalled,
      },
      count: posts.length,
      posts: posts.map((p) => ({
        seq: p.seq,
        channel: p.channel,
        author: p.author,
        mentions: JSON.parse(p.mentions_json || '[]'),
        kind: p.kind,
        text: p.text,
        createdAt: p.created_at,
      })),
    }
  }

  configureImChannel({ id, platform, target, webhookOrTokenEnv, enabled = true }) {
    if (!VALID_IM_PLATFORMS.includes(platform)) {
      return { ok: false, error: `Unsupported platform '${platform}'. Valid: ${VALID_IM_PLATFORMS.join(', ')}` }
    }
    const cleanId = String(id || `${platform}-default`).trim()
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO im_channels (id, platform, target, webhook_or_token_env, enabled, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          platform = excluded.platform,
          target = excluded.target,
          webhook_or_token_env = excluded.webhook_or_token_env,
          enabled = excluded.enabled,
          updated_at = excluded.updated_at
      `)
      .run(cleanId, platform, String(target || ''), String(webhookOrTokenEnv || ''), enabled ? 1 : 0, now)
    return { ok: true, id: cleanId, platform, target, webhookOrTokenEnv, hasEnvValue: Boolean(resolveCredential(webhookOrTokenEnv, this.vaultOptions)), enabled: Boolean(enabled) }
  }

  async sendImMessage({ channelId, message, dryRun = true }) {
    const ch = this.db.prepare(`SELECT * FROM im_channels WHERE id = ?`).get(channelId)
    if (!ch) return { ok: false, error: `IM channel not found: ${channelId}` }
    const secretVal = resolveCredential(ch.webhook_or_token_env, this.vaultOptions)
    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        channelId: ch.id,
        platform: ch.platform,
        target: ch.target,
        envVar: ch.webhook_or_token_env,
        hasCredential: Boolean(secretVal),
        preview: String(message || '').slice(0, 300),
      }
    }
    if (!secretVal) {
      return { ok: false, error: `Missing credential in env var ${ch.webhook_or_token_env}.` }
    }
    if (ch.platform === 'telegram') {
      const url = `https://api.telegram.org/bot${secretVal}/sendMessage`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: ch.target, text: String(message || '') }),
      })
      return { ok: res.ok, status: res.status, platform: 'telegram', channelId: ch.id }
    }
    // Discord, WeChat webhook, or custom webhook URL stored in env var
    const body =
      ch.platform === 'discord'
        ? { content: String(message || '') }
        : ch.platform === 'wechat'
          ? { msgtype: 'text', text: { content: String(message || '') } }
          : { text: String(message || ''), target: ch.target }
    const res = await fetch(secretVal, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { ok: res.ok, status: res.status, platform: ch.platform, channelId: ch.id }
  }

  close() {
    try {
      this.db.close()
    } catch (_err) {
      // ignore
    }
  }
}
