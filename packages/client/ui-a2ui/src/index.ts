/**
 * Host Loader entry for @deepseek-ai/dsh-client-ui-a2ui.
 * Registers the `render_a2ui` tool (with structural validation and `presentCall` metadata)
 * and the A2UI v1.0 catalog prompt section.
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { validateA2uiPayload } from './shared/a2ui-engine.ts'

const A2UI_CATALOG_PROMPT = [
  '[A2UI Native Generative UI]',
  'You have access to the `render_a2ui` tool to render native interactive UI cards directly inside the chat.',
  'Use `render_a2ui` when presenting interactive forms, user preference pickers, structured comparisons, approval cards, or action panels to a human user.',
  'Do NOT call `render_a2ui` during non-interactive background tasks, automated config scans, or headless subagent runs where no human is directly answering.',
  'Never output raw HTML/JS when `render_a2ui` fits; express UI strictly as declarative A2UI v1.0 JSON data.',
  '',
  'Supported component types (flat adjacency list in `components`, referenced by `id` / `children` / `child`):',
  '- Layout: `Card` (title, subtitle, child/children), `Column` (children, gap), `Row` (children, gap), `List` (children), `Tabs` (tabs: [{title, child}]), `Divider`',
  '- Display: `Text` (text, usageHint: h1|h2|h3|body|caption), `Badge` (text, tone: neutral|info|success|warning|danger), `Table` (columns: string[], rows: string[][]), `Image` (url, alt)',
  '- Inputs (bind to `dataModel` via `{"@path":"/field"}` and set initial values in `dataModel`):',
  '  `TextField` (label, value, placeholder, multiline), `CheckBox` (label, value),',
  '  `ChoicePicker` (label, options: [{label, value}], value, maxAllowedSelections),',
  '  `Select` (label, options: [{label, value}], value), `Slider` (label, min, max, step, value), `DateTimeInput` (label, value, enableDate, enableTime)',
  '- Action: `Button` (label or child, variant: primary|secondary|danger, action: string or {name, context})',
  '',
  'When the user clicks a Button, DSH sends a follow-up message starting with `[A2UI Action]` containing the action name',
  'and the latest `dataModel` JSON values so you can continue the workflow.',
].join('\n')

/**
 * Register the `render_a2ui` tool and A2UI catalog prompt guidance.
 * @param ctx - Host Cordis plugin context.
 */
export function apply(ctx: Context): void {
  ctx.inject(['systemPrompt'], (spCtx) => {
    spCtx.effect(() => spCtx.systemPrompt.section({
      name: 'a2ui-catalog',
      order: 60,
      interpolate: false,
      text: A2UI_CATALOG_PROMPT,
    }), 'ui-a2ui: catalog prompt')
  })

  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => toolCtx.tools.register(defineTool({
      name: 'render_a2ui',
      description: 'Render a declarative A2UI v1.0 interactive surface natively in the DSH chat stream.',
      parameters: {
        surfaceId: {
          type: 'string',
          required: true,
          description: 'Unique identifier for this UI surface (e.g. "trip-form-1").',
        },
        title: {
          type: 'string',
          description: 'Optional card header title shown at the top of the rendered surface.',
        },
        rootId: {
          type: 'string',
          description: 'Root component id in `components`. Defaults to "root" or the first component id.',
        },
        components: {
          type: 'array',
          required: true,
          items: { type: 'object', additionalProperties: true },
          description: 'Flat A2UI v1.0 component list; each item has `id`, `component` (type name), and component props.',
        },
        dataModel: {
          type: 'object',
          additionalProperties: true,
          description: 'Initial JSON data model referenced by `{"@path":"/key"}` bindings.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      isConcurrencySafe: () => true,
      presentCall: (args) => {
        const title = typeof args.title === 'string' && args.title.trim()
          ? args.title.trim()
          : args.surfaceId
        return {
          card: 'generic',
          title: `Render A2UI: ${title}`,
          kind: 'other',
        }
      },
      execute(args) {
        const validation = validateA2uiPayload(args)
        if (!validation.ok) {
          return Promise.resolve(JSON.stringify({
            ok: false,
            rendered: false,
            surfaceId: args.surfaceId,
            error: validation.error,
          }))
        }
        return Promise.resolve(JSON.stringify({
          ok: true,
          rendered: true,
          surfaceId: validation.surface.surfaceId,
          title: validation.surface.title,
          rootId: validation.surface.rootId,
          componentCount: validation.surface.components.size,
          hint: 'Surface rendered natively to the user. Wait for any [A2UI Action] follow-up if user interaction is needed.',
        }))
      },
    })), 'ui-a2ui: render_a2ui tool')
  })
}
