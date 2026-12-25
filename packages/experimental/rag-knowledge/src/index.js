/**
 * @deepseek-ai/dsh-rag-knowledge
 * Cordis plugin providing a multi-source local Knowledge Base with hybrid BM25 + vector RAG.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { DEFAULT_RAG_DB, RagKnowledgeStore } from './store.js'

export const name = 'rag-knowledge'
export const inject = { tools: true, systemPrompt: { required: false } }

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx, config = {}) {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim() ? config.dbPath.trim() : DEFAULT_RAG_DB
  const store = new RagKnowledgeStore(dbPath)
  ctx.on?.('dispose', () => store.close())

  const sp = ctx.get?.('systemPrompt')
  if (sp && typeof sp.section === 'function') {
    ctx.effect?.(
      () =>
        sp.section({
          name: 'dsh-rag-knowledge',
          order: 47,
          interpolate: false,
          text: () =>
            [
              '[Local Hybrid RAG Knowledge Base]',
              '- Use `rag_search` to retrieve relevant chunks from indexed local documentation and private collections.',
              '- Use `rag_ingest_file` or `rag_ingest_text` to index reference docs for repeated cross-session lookup.',
            ].join('\n'),
        }),
      'rag-knowledge: system prompt',
    )
  }

  const tools = [
    defineTool({
      name: 'rag_ingest_file',
      host: 'independent',
      description: 'Chunk and index a local text, Markdown, or source file into a persistent hybrid RAG knowledge collection.',
      parameters: {
        file_path: { type: 'string', required: true, description: 'Absolute or workspace-relative path to index' },
        collection: { type: 'string', description: 'Knowledge base collection name (default: default)' },
        title: { type: 'string', description: 'Optional display title' },
      },
      async execute(args) {
        return store.ingestFile({
          collection: args.collection || 'default',
          filePath: args.file_path,
          title: args.title || '',
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'rag_ingest_text',
      host: 'independent',
      description: 'Chunk and index raw text or documentation notes into the hybrid RAG knowledge base.',
      parameters: {
        title: { type: 'string', required: true, description: 'Document title' },
        text: { type: 'string', required: true, description: 'Document content to index' },
        collection: { type: 'string', description: 'Collection name (default: default)' },
        uri: { type: 'string', description: 'Optional source URI or identifier' },
      },
      async execute(args) {
        return store.ingestText({
          collection: args.collection || 'default',
          title: args.title,
          uri: args.uri || '',
          text: args.text,
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'rag_search',
      host: 'independent',
      description: 'Run hybrid BM25 + local cosine vector retrieval with Reciprocal Rank Fusion across indexed knowledge collections.',
      parameters: {
        query: { type: 'string', required: true, description: 'Natural-language or keyword search query' },
        collection: { type: 'string', description: 'Optional collection filter (omit to search all collections)' },
        top_k: { type: 'number', description: 'Maximum chunks to return (default 6)' },
      },
      async execute(args) {
        return store.search({
          query: args.query,
          collection: args.collection || '',
          topK: args.top_k ?? 6,
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'rag_list_collections',
      host: 'independent',
      description: 'List indexed RAG knowledge collections along with source and chunk counts.',
      parameters: {},
      async execute() {
        return store.listCollections()
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'rag_delete_source',
      host: 'independent',
      description: 'Remove an indexed source document and its chunks from the RAG knowledge base.',
      parameters: {
        source_id: { type: 'string', required: true, description: 'Source ID returned by rag_ingest_*' },
      },
      async execute(args) {
        return store.deleteSource(args.source_id)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `rag-knowledge: ${tool.name}`)
  }
}
