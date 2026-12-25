/**
 * Browser half for @deepseek-ai/dsh-client-ui-sidebar-lessondeck.
 * Registers the `lessondeck` tab type and Guide entry inside DSH's right Sidebar (`ctx.sidebarRightTabs`).
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-terminal-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { IconGiantDeck } from './icons.tsx'
import { LessonDeckBody, type LessonDeckBodyInjected } from './LessonDeckBody.tsx'
import { LessonDeckController } from './lessondeck-controller.ts'
import { en, NS, zh } from './locales.ts'

const LESSONDECK_KIND = 'lessondeck'
const LESSONDECK_ID = '@deepseek-ai/dsh-client-ui-sidebar-lessondeck'

/** Cordis services required by the LessonDeck browser half. */
export const inject = [
  'slots',
  'locale',
  'sidebarRight',
  'sidebarRightTabs',
  'sessions',
  'webTerminals',
] as const

/**
 * Mount the LessonDeck right-sidebar tab type and localized dictionaries.
 * @param ctx - Browser Cordis plugin context.
 */
export function apply(ctx: Context): void {
  const t = ctx.locale.bind(NS)
  const controller = new LessonDeckController(ctx.sessions, ctx.sidebarRight, ctx.webTerminals)

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sidebar-lessondeck: locale')

  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: LESSONDECK_ID,
    kind: LESSONDECK_KIND,
    priority: 'builtin',
    keepMounted: true,
    title: () => t('type.label'),
    guide: [{
      id: 'lessondeck-giant',
      order: 12,
      title: () => t('guide.title'),
      description: () => t('guide.description'),
      icon: IconGiantDeck,
    }],
  }), 'ui-sidebar-lessondeck: tab type')

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: LESSONDECK_ID,
    locale: NS,
    inject: (sessionId: SessionId): LessonDeckBodyInjected => ({
      sessionId,
      controller,
    }),
  }, LessonDeckBody)), 'ui-sidebar-lessondeck: tab body')
}
