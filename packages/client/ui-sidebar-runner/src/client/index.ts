/**
 * Browser half for @deepseek-ai/dsh-client-ui-sidebar-runner:
 * - Registers the `runner` right-sidebar tab & guide card
 * - Registers quick-add / quick-run action bars on shell Markdown fences in Chat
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
import { IconRunner } from './icons.tsx'
import { en, NS, zh } from './locales.ts'
import { RunnerBody, type RunnerBodyInjected } from './RunnerBody.tsx'
import { RunnerController } from './runner-controller.ts'
import { ShellFenceLayer, type ShellFenceInjected } from './ShellFenceLayer.tsx'

export const RUNNER_KIND = 'runner'
export const RUNNER_ID = '@deepseek-ai/dsh-client-ui-sidebar-runner'

const SHELL_FENCE_LANGS = [
  'bash',
  'sh',
  'shell',
  'zsh',
  'cmd',
  'bat',
  'powershell',
  'pwsh',
  'ps1',
  'console',
  'terminal',
] as const

export const inject = [
  'slots',
  'locale',
  'sidebarRight',
  'sidebarRightTabs',
  'sessions',
  'webTerminals',
] as const

export function apply(ctx: Context): void {
  const t = ctx.locale.bind(NS)
  const controller = new RunnerController(ctx.sessions, ctx.sidebarRight, ctx.webTerminals)
  ctx.effect(() => () => { controller.dispose() }, 'ui-sidebar-runner: controller cleanup')

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sidebar-runner: locale')

  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: RUNNER_ID,
    kind: RUNNER_KIND,
    priority: 'builtin',
    keepMounted: true,
    title: () => t('type.label'),
    guide: [{
      id: 'project-runner',
      order: 15,
      title: () => t('guide.title'),
      description: () => t('guide.description'),
      icon: IconRunner,
    }],
  }), 'ui-sidebar-runner: tab type')

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: RUNNER_ID,
    locale: NS,
    inject: (sessionId: SessionId): RunnerBodyInjected => ({
      sessionId,
      controller,
    }),
  }, RunnerBody)), 'ui-sidebar-runner: tab body')

  for (const lang of SHELL_FENCE_LANGS) {
    ctx.effect(() => ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
      name: 'conversation.chat.markdown.fence',
      key: lang,
      id: `${RUNNER_ID}/fence/${lang}`,
      locale: NS,
      inject: (sessionId: SessionId): ShellFenceInjected => ({
        sessionId,
        controller,
      }),
    }, ShellFenceLayer)), `ui-sidebar-runner: fence ${lang}`)
  }
}
