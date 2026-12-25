/**
 * Multi-source Knowledge Base & Hybrid RAG engine (BM25 lexical + hashed n-gram
 * dense cosine vector + Reciprocal Rank Fusion) backed by native node:sqlite.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const DEFAULT_RAG_DB = path.join(os.homedir(), '.dsh', 'rag-knowledge.sqlite')
const VECTOR_DIM = 128

function ensureParentDir(filePath) {
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

export function tokenize(text) {
  const clean = String(text || '').toLowerCase()
  const tokens = []
  // Match Latin/alphanumeric words and individual CJK bigrams/unigrams
  const wordMatches = clean.match(/[a-z0-9_]+/g) || []
  for (const w of wordMatches) tokens.push(w)
  const cjk = clean.match(/[\u4e00-\u9fff]+/g) || []
  for (const seq of cjk) {
    for (let i = 0; i < seq.length; i++) {
      tokens.push(seq[i])
      if (i + 1 < seq.length) tokens.push(seq.slice(i, i + 2))
    }
  }
  return tokens
}

/** Deterministic feature-hashed dense vector (128-dim L2-normalized) for zero-dependency local semantic overlap. */
export function embedLocal(text) {
  const vec = new Float32Array(VECTOR_DIM)
  const tokens = tokenize(text)
  for (const tok of tokens) {
    let h = 2166136261
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    const idx = Math.abs(h) % VECTOR_DIM
    const sign = (h & 1) === 0 ? 1 : -1
    vec[idx] += sign
  }
  let norm = 0
  for (let i = 0; i < VECTOR_DIM; i++) norm += vec[i] * vec[i]
  norm = Math.sqrt(norm) || 1
  for (let i = 0; i < VECTOR_DIM; i++) vec[i] /= norm
  return Array.from(vec)
}

export function cosineSimilarity(a, b) {
  let dot = 0
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i++) dot += a[i] * b[i]
  return dot
}

export function chunkDocument(text, chunkSize = 900, overlap = 120) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim()
  if (!normalized) return []
  const chunks = []
  let start = 0
  while (start < normalized.length) {
    let end = Math.min(normalized.length, start + chunkSize)
    if (end < normalized.length) {
      const nl = normalized.lastIndexOf('\n', end)
      if (nl > start + chunkSize * 0.5) end = nl
    }
    const slice = normalized.slice(start, end).trim()
    if (slice) chunks.push(slice)
    if (end >= normalized.length) break
    start = Math.max(end - overlap, start + 1)
  }
  return chunks
}

export class RagKnowledgeStore {
  constructor(dbPath = DEFAULT_RAG_DB) {
    this.dbPath = dbPath
    ensureParentDir(dbPath)
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS rag_sources (
        source_id TEXT PRIMARY KEY,
        collection TEXT NOT NULL,
        title TEXT NOT NULL,
        uri TEXT NOT NULL DEFAULT '',
        chunk_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rag_chunks (
        chunk_id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        collection TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        content TEXT NOT NULL,
        token_count INTEGER NOT NULL,
        vector_json TEXT NOT NULL,
        FOREIGN KEY(source_id) REFERENCES rag_sources(source_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_rag_collection ON rag_chunks(collection);
      CREATE INDEX IF NOT EXISTS idx_rag_source ON rag_chunks(source_id);
    `)
  }

  ingestText({ collection = 'default', title, uri = '', text, chunkSize = 900, overlap = 120 }) {
    const cleanCollection = String(collection || 'default').trim() || 'default'
    const cleanTitle = String(title || uri || 'untitled').trim()
    const sourceId = `src_${crypto.createHash('sha1').update(`${cleanCollection}::${cleanTitle}::${uri}`).digest('hex').slice(0, 12)}`
    const chunks = chunkDocument(text, chunkSize, overlap)
    const now = new Date().toISOString()

    this.db.prepare(`DELETE FROM rag_chunks WHERE source_id = ?`).run(sourceId)
    this.db
      .prepare(`
        INSERT INTO rag_sources (source_id, collection, title, uri, chunk_count, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_id) DO UPDATE SET
          title = excluded.title,
          uri = excluded.uri,
          chunk_count = excluded.chunk_count,
          updated_at = excluded.updated_at
      `)
      .run(sourceId, cleanCollection, cleanTitle, String(uri || ''), chunks.length, now)

    const ins = this.db.prepare(`
      INSERT INTO rag_chunks (chunk_id, source_id, collection, chunk_index, content, token_count, vector_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    chunks.forEach((content, idx) => {
      const toks = tokenize(content)
      const vec = embedLocal(content)
      ins.run(`${sourceId}#${idx}`, sourceId, cleanCollection, idx, content, toks.length, JSON.stringify(vec))
    })

    return { ok: true, sourceId, collection: cleanCollection, title: cleanTitle, chunkCount: chunks.length }
  }

  ingestFile({ collection = 'default', filePath, title = '' }) {
    const abs = path.resolve(filePath)
    if (!fs.existsSync(abs)) {
      return { ok: false, error: `File not found: ${abs}` }
    }
    const content = fs.readFileSync(abs, 'utf8')
    return this.ingestText({
      collection,
      title: title || path.basename(abs),
      uri: abs,
      text: content,
    })
  }

  /** Hybrid BM25 + Cosine Vector search merged via Reciprocal Rank Fusion (k=60). */
  search({ query, collection = '', topK = 6 }) {
    const qTokens = tokenize(query)
    if (qTokens.length === 0) return { count: 0, results: [] }
    const qVec = embedLocal(query)

    const rows = collection
      ? this.db
          .prepare(`
            SELECT c.chunk_id, c.source_id, c.collection, c.chunk_index, c.content, c.token_count, c.vector_json, s.title, s.uri
            FROM rag_chunks c JOIN rag_sources s ON c.source_id = s.source_id
            WHERE c.collection = ?
          `)
          .all(collection)
      : this.db
          .prepare(`
            SELECT c.chunk_id, c.source_id, c.collection, c.chunk_index, c.content, c.token_count, c.vector_json, s.title, s.uri
            FROM rag_chunks c JOIN rag_sources s ON c.source_id = s.source_id
          `)
          .all()

    if (rows.length === 0) return { count: 0, results: [] }

    // BM25 lexical statistics
    const N = rows.length
    const avgdl = rows.reduce((s, r) => s + Number(r.token_count || 1), 0) / N
    const df = new Map()
    const docTokenMaps = rows.map((r) => {
      const tf = new Map()
      for (const t of tokenize(r.content)) tf.set(t, (tf.get(t) || 0) + 1)
      for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1)
      return tf
    })

    const scored = rows.map((r, idx) => {
      const tfMap = docTokenMaps[idx]
      const dl = Number(r.token_count || 1)
      let bm25 = 0
      for (const qt of qTokens) {
        const tf = tfMap.get(qt) || 0
        if (tf === 0) continue
        const nq = df.get(qt) || 0
        const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5))
        bm25 += idf * ((tf * 2.5) / (tf + 1.5 * (1 - 0.75 + 0.75 * (dl / avgdl))))
      }
      const vec = JSON.parse(r.vector_json || '[]')
      const cos = cosineSimilarity(qVec, vec)
      return { row: r, bm25, cos }
    })

    const byBm25 = [...scored].sort((a, b) => b.bm25 - a.bm25)
    const byVec = [...scored].sort((a, b) => b.cos - a.cos)
    const rrf = new Map()
    byBm25.forEach((item, rank) => {
      rrf.set(item.row.chunk_id, (rrf.get(item.row.chunk_id) || 0) + 1 / (60 + rank + 1))
    })
    byVec.forEach((item, rank) => {
      rrf.set(item.row.chunk_id, (rrf.get(item.row.chunk_id) || 0) + 1 / (60 + rank + 1))
    })

    const limit = Math.max(1, Math.min(30, Number(topK) || 6))
    const merged = scored
      .map((item) => ({
        chunkId: item.row.chunk_id,
        sourceId: item.row.source_id,
        collection: item.row.collection,
        title: item.row.title,
        uri: item.row.uri,
        chunkIndex: item.row.chunk_index,
        rrfScore: Math.round((rrf.get(item.row.chunk_id) || 0) * 10000) / 10000,
        bm25Score: Math.round(item.bm25 * 1000) / 1000,
        vectorScore: Math.round(item.cos * 1000) / 1000,
        content: item.row.content,
      }))
      .sort((a, b) => b.rrfScore - a.rrfScore)
      .slice(0, limit)

    return { count: merged.length, results: merged }
  }

  listCollections() {
    const rows = this.db
      .prepare(`
        SELECT collection, COUNT(*) AS source_count, COALESCE(SUM(chunk_count), 0) AS chunk_count
        FROM rag_sources
        GROUP BY collection
        ORDER BY collection ASC
      `)
      .all()
    return { dbPath: this.dbPath, collections: rows }
  }

  deleteSource(sourceId) {
    this.db.prepare(`DELETE FROM rag_chunks WHERE source_id = ?`).run(sourceId)
    const info = this.db.prepare(`DELETE FROM rag_sources WHERE source_id = ?`).run(sourceId)
    return { ok: true, deleted: Number(info.changes || 0), sourceId }
  }

  close() {
    try {
      this.db.close()
    } catch (_err) {
      // ignore
    }
  }
}
