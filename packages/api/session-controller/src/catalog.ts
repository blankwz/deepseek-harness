/** Session model validation against the currently advertised provider catalog. */
import type { Context } from '@deepseek-ai/cordis'
import type { ModelSelection as AgentModelSelection } from '@deepseek-ai/dsh-agent'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ModelSelection } from './types.ts'

/**
 * Check a GUI selection against the current available provider catalog.
 * @param ctx - Host LLM registry.
 * @param selection - stored or explicitly requested selection.
 * @returns whether the exact model is currently advertised as available.
 */
export async function modelAvailable(ctx: Context, selection: ModelSelection): Promise<boolean> {
  try { return await ctx.llm.isModelInCatalog(selection.provider, selection.model) }
  catch (error) {
    throw new RemoteError('session/model-unavailable',
      error instanceof Error ? error.message : String(error),
      { provider: selection.provider, model: selection.model })
  }
}

/**
 * Find the first currently routable provider model in registry order when the
 * active selection names a disabled or unmounted provider.
 * @param ctx - Host LLM registry.
 * @returns first routable `{ provider, model }` selection, or undefined when none exist.
 */
export async function firstAvailableModel(ctx: Context): Promise<AgentModelSelection | undefined> {
  for (const provider of ctx.llm.listProviders()) {
    try {
      const models = await ctx.llm.listModels(provider.id)
      const first = models[0]
      if (first !== undefined) {
        return { provider: provider.id, model: first.id }
      }
    } catch (_listErr) {
      // One provider's catalog read failing must not hide later routable providers.
      continue
    }
  }
  return undefined
}
