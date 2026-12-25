/**
 * @deepseek-ai/dsh-deploy-studio
 * Cordis plugin for one-click web app deployment inspection, planning, and release history.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { DEFAULT_DEPLOY_DB, DeployStudioStore, inspectWebProject } from './deployer.js'

export const name = 'deploy-studio'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx, config = {}) {
  const dbPath = typeof config.dbPath === 'string' && config.dbPath.trim() ? config.dbPath.trim() : DEFAULT_DEPLOY_DB
  const store = new DeployStudioStore(dbPath)
  ctx.on?.('dispose', () => store.close())

  const tools = [
    defineTool({
      name: 'deploy_inspect_project',
      host: 'independent',
      description: 'Inspect a web project directory to detect framework (Vite/Next/Astro/static), build command, and output directory.',
      parameters: {
        project_dir: { type: 'string', required: true, description: 'Path to the web project directory' },
      },
      async execute(args) {
        return inspectWebProject(args.project_dir)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'deploy_plan',
      host: 'independent',
      description: 'Generate and record a verified Cloudflare Pages or Vercel one-click deployment plan for a web project.',
      parameters: {
        project_dir: { type: 'string', required: true, description: 'Path to the web project directory' },
        project_name: { type: 'string', description: 'Target Cloudflare Pages / Vercel project name' },
        provider: { type: 'string', description: 'Target host: cloudflare-pages (default) or vercel' },
        output_dir: { type: 'string', description: 'Optional build output directory override' },
      },
      async execute(args) {
        return store.createDeployPlan({
          projectDir: args.project_dir,
          projectName: args.project_name || '',
          provider: args.provider || 'cloudflare-pages',
          outputDir: args.output_dir || '',
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'deploy_history',
      host: 'independent',
      description: 'List recent deployment plans and release records from the local deployment ledger.',
      parameters: {
        limit: { type: 'number', description: 'Maximum records to return (default 20)' },
      },
      async execute(args) {
        return store.listDeployments(args.limit ?? 20)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `deploy-studio: ${tool.name}`)
  }
}
