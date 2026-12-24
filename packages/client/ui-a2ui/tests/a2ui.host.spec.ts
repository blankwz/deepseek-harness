import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as UiA2uiHost from '../src/index.ts'

describe('A2UI Host tool registration and payload validation', () => {
  it('validates render_a2ui payloads on the Host tool and rejects empty component arrays', async () => {
    const ctx = new Context()
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: '', personaSuffix: '' })
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(UiA2uiHost)

    try {
      const tool = ctx.tools.get('render_a2ui')
      expect(tool).toBeDefined()
      expect(tool?.presentCall?.({ surfaceId: 's1', title: 'Confirm Deck', components: [] })).toMatchObject({
        card: 'generic',
        title: 'Render A2UI: Confirm Deck',
      })

      const badRes = JSON.parse(await tool!.execute({ surfaceId: 's1', components: [] }, {} as never) as string) as { ok: boolean }
      expect(badRes.ok).toBe(false)

      const goodRes = JSON.parse(await tool!.execute({
        surfaceId: 's1',
        title: 'Confirm Deck',
        components: [{ id: 'root', component: 'Text', text: 'Ready' }],
      }, {} as never) as string) as { ok: boolean; componentCount: number }
      expect(goodRes.ok).toBe(true)
      expect(goodRes.componentCount).toBe(1)
    }
    finally {
      await ctx.fiber.dispose()
    }
  })
})
