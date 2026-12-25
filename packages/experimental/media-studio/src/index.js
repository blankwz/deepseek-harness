/**
 * @deepseek-ai/dsh-media-studio
 * Cordis plugin exposing multimodal image/video/audio studio tools and persistent asset gallery.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { DEFAULT_MEDIA_DB, DEFAULT_MEDIA_OUT_DIR, MediaStudioStore } from './studio.js'

export const name = 'media-studio'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx, config = {}) {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim() ? config.dbPath.trim() : DEFAULT_MEDIA_DB
  const outDir = typeof config.outputDir === 'string' && config.outputDir.trim() ? config.outputDir.trim() : DEFAULT_MEDIA_OUT_DIR
  const store = new MediaStudioStore(dbPath, outDir)
  ctx.on?.('dispose', () => store.close())

  const tools = [
    defineTool({
      name: 'media_studio_status',
      host: 'independent',
      description: 'Inspect configured multimodal image/video/audio providers and gallery asset counts.',
      parameters: {},
      async execute() {
        return store.getStatus()
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'media_configure_provider',
      host: 'independent',
      description: 'Configure an OpenAI-compatible image, video, or audio generation provider endpoint and model.',
      parameters: {
        id: { type: 'string', description: 'Provider profile id (default: default-image)' },
        kind: { type: 'string', description: 'Media kind: image, video, or audio (default: image)' },
        base_url: { type: 'string', required: true, description: 'API base URL (e.g. https://api.openai.com/v1)' },
        model: { type: 'string', required: true, description: 'Model name (e.g. gpt-image-1, flux-pro)' },
        api_key_env: { type: 'string', description: 'Environment variable name holding the API key (default: OPENAI_API_KEY)' },
      },
      async execute(args) {
        return store.configureProvider({
          id: args.id || 'default-image',
          kind: args.kind || 'image',
          baseUrl: args.base_url,
          model: args.model,
          apiKeyEnv: args.api_key_env || 'OPENAI_API_KEY',
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'media_generate_image',
      host: 'independent',
      description: 'Generate an image using the configured provider, save it to disk, and register it in the media gallery.',
      parameters: {
        prompt: { type: 'string', required: true, description: 'Detailed visual generation prompt' },
        size: { type: 'string', description: 'Pixel dimensions such as 1024x1024 or 1536x1024' },
        aspect_ratio: { type: 'string', description: 'Aspect ratio label (default: 1:1)' },
        provider_id: { type: 'string', description: 'Provider profile id (default: default-image)' },
        output_path: { type: 'string', description: 'Optional target output file path' },
        dry_run: { type: 'boolean', description: 'Preview endpoint and config without calling remote API' },
      },
      async execute(args) {
        return store.generateImage({
          prompt: args.prompt,
          size: args.size || '1024x1024',
          aspectRatio: args.aspect_ratio || '1:1',
          providerId: args.provider_id || 'default-image',
          outputPath: args.output_path || '',
          dryRun: Boolean(args.dry_run),
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'media_list_assets',
      host: 'independent',
      description: 'List generated or registered media assets in the persistent gallery.',
      parameters: {
        kind: { type: 'string', description: 'Optional filter: image, video, or audio' },
        limit: { type: 'number', description: 'Maximum assets to return (default 30)' },
      },
      async execute(args) {
        const assets = store.listAssets({ kind: args.kind || '', limit: args.limit ?? 30 })
        return { count: assets.length, assets }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'media_annotate_asset',
      host: 'independent',
      description: 'Attach revision feedback or visual annotation notes to a gallery asset for iterative regeneration.',
      parameters: {
        asset_id: { type: 'string', required: true, description: 'Gallery asset ID' },
        note: { type: 'string', required: true, description: 'Annotation or revision instruction' },
      },
      async execute(args) {
        return store.annotateAsset(args.asset_id, args.note)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `media-studio: ${tool.name}`)
  }
}
