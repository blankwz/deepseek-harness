/**
 * Token budget governance, cost attribution, circuit breaker, and RTK-style
 * command output compression backed by native node:sqlite.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const DEFAULT_BUDGET_DB = path.join(os.homedir(), '.dsh', 'budget-guard.sqlite')

function ensureParentDir(filePath) {
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

export function estimateTokens(text) {
  if (!text) return 0
  return Math.ceil(String(text).length / 4)
}

/**
 * RTK-inspired lossless-summary compressor for verbose CLI/test/git output.
 * Collapses ANSI escapes, blank runs, repeated progress lines, and long middle sections.
 */
export function compressCliOutput(rawText, maxLines = 120) {
  const text = String(rawText || '')
  const originalChars = text.length
  const originalTokens = estimateTokens(text)
  if (!text) {
    return { compressed: '', originalChars: 0, compressedChars: 0, savedTokens: 0, reductionPct: 0 }
  }

  // Strip ANSI escape codes
  const noAnsi = text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
  const rawLines = noAnsi.split(/\r?\n/)

  // Collapse consecutive duplicate lines and noisy progress bars
  const deduped = []
  let prev = null
  let repeatCount = 0
  for (const line of rawLines) {
    const trimmed = line.trimEnd()
    if (trimmed === prev) {
      repeatCount += 1
      continue
    }
    if (repeatCount > 0) {
      deduped.push(`  ... (repeated ${repeatCount} more time(s))`)
      repeatCount = 0
    }
    deduped.push(trimmed)
    prev = trimmed
  }
  if (repeatCount > 0) {
    deduped.push(`  ... (repeated ${repeatCount} more time(s))`)
  }

  let finalLines = deduped
  if (deduped.length > maxLines) {
    const headCount = Math.floor(maxLines * 0.45)
    const tailCount = maxLines - headCount
    const omitted = deduped.length - headCount - tailCount
    finalLines = [
      ...deduped.slice(0, headCount),
      `... [budget-guard compressed ${omitted} middle line(s)] ...`,
      ...deduped.slice(deduped.length - tailCount),
    ]
  }

  const compressed = finalLines.join('\n')
  const compressedChars = compressed.length
  const compressedTokens = estimateTokens(compressed)
  const savedTokens = Math.max(0, originalTokens - compressedTokens)
  const reductionPct = originalTokens > 0 ? Math.round((savedTokens / originalTokens) * 1000) / 10 : 0

  return {
    compressed,
    originalChars,
    compressedChars,
    originalTokens,
    compressedTokens,
    savedTokens,
    reductionPct,
  }
}

export class BudgetGuardStore {
  constructor(dbPath = DEFAULT_BUDGET_DB) {
    this.dbPath = dbPath
    ensureParentDir(dbPath)
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS budget_policies (
        scope TEXT PRIMARY KEY,
        max_tokens INTEGER NOT NULL DEFAULT 0,
        max_usd REAL NOT NULL DEFAULT 0,
        tripped INTEGER NOT NULL DEFAULT 0,
        trip_reason TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS usage_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scope TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT '',
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        saved_tokens INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_scope ON usage_ledger(scope, created_at);
    `)
  }

  setPolicy(scope, maxTokens = 0, maxUsd = 0) {
    const cleanScope = String(scope || 'global').trim() || 'global'
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO budget_policies (scope, max_tokens, max_usd, tripped, trip_reason, updated_at)
        VALUES (?, ?, ?, 0, '', ?)
        ON CONFLICT(scope) DO UPDATE SET
          max_tokens = excluded.max_tokens,
          max_usd = excluded.max_usd,
          updated_at = excluded.updated_at
      `)
      .run(cleanScope, Math.max(0, Number(maxTokens) || 0), Math.max(0, Number(maxUsd) || 0), now)
    return this.getStatus(cleanScope)
  }

  resetBreaker(scope = 'global') {
    const cleanScope = String(scope || 'global').trim() || 'global'
    const now = new Date().toISOString()
    this.db
      .prepare(`UPDATE budget_policies SET tripped = 0, trip_reason = '', updated_at = ? WHERE scope = ?`)
      .run(now, cleanScope)
    return this.getStatus(cleanScope)
  }

  recordUsage({ scope = 'global', model = '', inputTokens = 0, outputTokens = 0, cachedTokens = 0, costUsd = 0, savedTokens = 0 }) {
    const cleanScope = String(scope || 'global').trim() || 'global'
    const now = new Date().toISOString()
    this.db
      .prepare(`
        INSERT INTO usage_ledger (scope, model, input_tokens, output_tokens, cached_tokens, cost_usd, saved_tokens, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        cleanScope,
        String(model || ''),
        Math.max(0, Math.round(Number(inputTokens) || 0)),
        Math.max(0, Math.round(Number(outputTokens) || 0)),
        Math.max(0, Math.round(Number(cachedTokens) || 0)),
        Math.max(0, Number(costUsd) || 0),
        Math.max(0, Math.round(Number(savedTokens) || 0)),
        now,
      )

    const status = this.getStatus(cleanScope)
    const reasons = []
    if (status.policy.maxTokens > 0 && status.totals.totalTokens >= status.policy.maxTokens) {
      reasons.push(`Token cap exceeded (${status.totals.totalTokens} >= ${status.policy.maxTokens})`)
    }
    if (status.policy.maxUsd > 0 && status.totals.costUsd >= status.policy.maxUsd) {
      reasons.push(`USD cap exceeded ($${status.totals.costUsd.toFixed(4)} >= $${status.policy.maxUsd.toFixed(4)})`)
    }
    if (reasons.length > 0) {
      this.db
        .prepare(`UPDATE budget_policies SET tripped = 1, trip_reason = ?, updated_at = ? WHERE scope = ?`)
        .run(reasons.join('; '), now, cleanScope)
      return this.getStatus(cleanScope)
    }
    return status
  }

  getStatus(scope = '') {
    const cleanScope = String(scope || '').trim()
    if (cleanScope) {
      const policyRow = this.db.prepare(`SELECT * FROM budget_policies WHERE scope = ?`).get(cleanScope)
      const agg = this.db
        .prepare(`
          SELECT
            COUNT(*) AS events,
            COALESCE(SUM(input_tokens), 0) AS input_tokens,
            COALESCE(SUM(output_tokens), 0) AS output_tokens,
            COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
            COALESCE(SUM(cost_usd), 0) AS cost_usd,
            COALESCE(SUM(saved_tokens), 0) AS saved_tokens
          FROM usage_ledger
          WHERE scope = ?
        `)
        .get(cleanScope)
      const totalTokens = Number(agg.input_tokens) + Number(agg.output_tokens)
      return {
        scope: cleanScope,
        policy: {
          maxTokens: policyRow ? Number(policyRow.max_tokens) : 0,
          maxUsd: policyRow ? Number(policyRow.max_usd) : 0,
          tripped: Boolean(policyRow && policyRow.tripped),
          tripReason: policyRow ? String(policyRow.trip_reason || '') : '',
        },
        totals: {
          events: Number(agg.events),
          inputTokens: Number(agg.input_tokens),
          outputTokens: Number(agg.output_tokens),
          totalTokens,
          cachedTokens: Number(agg.cached_tokens),
          costUsd: Math.round(Number(agg.cost_usd) * 1e6) / 1e6,
          savedTokens: Number(agg.saved_tokens),
        },
      }
    }

    const scopes = this.db
      .prepare(`
        SELECT DISTINCT scope FROM (
          SELECT scope FROM budget_policies
          UNION
          SELECT scope FROM usage_ledger
        ) ORDER BY scope ASC
      `)
      .all()
      .map((r) => String(r.scope))

    const items = scopes.map((s) => this.getStatus(s))
    const grandTotals = items.reduce(
      (acc, cur) => {
        acc.totalTokens += cur.totals.totalTokens
        acc.savedTokens += cur.totals.savedTokens
        acc.costUsd = Math.round((acc.costUsd + cur.totals.costUsd) * 1e6) / 1e6
        if (cur.policy.tripped) acc.trippedScopes.push(cur.scope)
        return acc
      },
      { totalTokens: 0, savedTokens: 0, costUsd: 0, trippedScopes: [] },
    )

    return { dbPath: this.dbPath, scopeCount: items.length, grandTotals, scopes: items }
  }

  close() {
    try {
      this.db.close()
    } catch (_err) {
      // ignore close errors during teardown
    }
  }
}
