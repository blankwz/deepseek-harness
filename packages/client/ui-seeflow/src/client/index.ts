/**
 * Seeflow visual Agent orchestrator plugin for the DSH web client.
 * Adds exactly one entry to DSH's native left sidebar (`sidebar.panellist`)
 * and opens the Seeflow orchestrator inside DSH's `main` panel.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import { en, zh, type SeeflowLocaleKey } from './locales.ts'
import { SeeflowOrchestratorPage } from './SeeflowOrchestratorPage.tsx'
import { SeeflowPanelIcon } from './SeeflowPanelIcon.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    seeflow: SeeflowLocaleKey
  }
}

export const NS = 'seeflow'
export const PANEL_ID = 'seeflow' as MainPanelId

export const inject = ['slots', 'locale', 'layout', 'theme']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-seeflow: dictionaries')
  const t = ctx.locale.bind(NS)

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: () => ({
      returnToDsh: () => {
        ctx.layout.selectPanel(null)
      },
    }),
  }, SeeflowOrchestratorPage))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 20,
    label: () => t('panel'),
    locale: NS,
  }, SeeflowPanelIcon))
}
