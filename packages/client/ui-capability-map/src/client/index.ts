/**
 * Browser half for @deepseek-ai/dsh-client-ui-capability-map.
 * Registers the "Capability Map" entry in DSH's left sidebar (`sidebar.panellist`)
 * and opens the interactive Map view in DSH's `main` slot, wiring pinpoint
 * navigation directly into DSH Plugin Manager items/bundles, panels, sidebar tabs, and chat.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { EvaluatedCapabilityNode } from '../capability-catalog.ts'
import { CapabilityMapIcon } from './CapabilityMapIcon.tsx'
import { CapabilityMapPage } from './CapabilityMapPage.tsx'
import { en, zh, type CapabilityMapLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    capabilityMap: CapabilityMapLocaleKey
  }
}

export const NS = 'capabilityMap'
export const PANEL_ID = 'capability-map' as MainPanelId

export const inject = ['slots', 'locale', 'layout', 'theme']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-capability-map: dictionaries')
  const t = ctx.locale.bind(NS)

  const openChatWithPrompt = (prompt: string): void => {
    const ws = ctx.get('uiWorkspace')
    if (ws && typeof ws.startSession === 'function') {
      ws.startSession(undefined, { prompt, whenDraftExists: 'append' })
    }
    ctx.layout.selectPanel(null)
  }

  /**
   * Jump directly to the Plugin Manager panel AND select/open the exact
   * official item (`openItem`) or bundle detail page (`openBundle`).
   */
  const openInPluginManager = (node: EvaluatedCapabilityNode): boolean => {
    const nav = ctx.get('pluginNavigation')
    if (!nav) {
      ctx.layout.selectPanel('plugins' as MainPanelId)
      return false
    }
    if (node.pluginItemId) {
      nav.openItem(node.pluginItemId)
      return true
    }
    const profileHit = node.matchedPlugins.find(m => m.source === 'profile-bundle')
    if (profileHit) {
      nav.openBundle(profileHit.moduleName)
      return true
    }
    if (node.pluginBundleName) {
      nav.openBundle(node.pluginBundleName)
      return true
    }
    nav.openList()
    return false
  }

  const handleJump = (node: EvaluatedCapabilityNode, isZh: boolean): void => {
    // 1. Owned plugin but currently disabled/unmounted:
    //    Prefer jumping directly to its Plugin Manager detail page so the user can toggle/install it immediately.
    if (node.status === 'disabled') {
      const hasDirectPluginPage = Boolean(
        node.pluginItemId
        || node.pluginBundleName
        || node.matchedPlugins.some(m => m.source === 'profile-bundle'),
      )
      if (hasDirectPluginPage) {
        openInPluginManager(node)
        return
      }
      const pkgList = (node.repoPackages && node.repoPackages.length > 0)
        ? node.repoPackages.map(p => `${p.name} (${p.path})`).join(', ')
        : node.displayPlugins.join(', ')
      const prompt = isZh
        ? `请帮我开启 DSH 已有插件「${node.titleZh}」（对应包：${pkgList}），接入到当前 Web 运行时并刷新点亮《能力地图》。`
        : `Please enable the owned DSH plugin "${node.titleEn}" (${pkgList}) in the current web runtime and light it up on the Capability Map.`
      openChatWithPrompt(prompt)
      return
    }

    // 2. Truly missing capability (not in repo or profile)
    if (node.status === 'missing') {
      const prompt = isZh
        ? `当前 DSH 缺失「${node.titleZh}」能力（对标平台：${node.benchmarkRefs.join(' / ')}）。请帮我设计并实现对应的 DSH 插件，完成后自动归类并点亮《能力地图》。`
        : `DSH is currently missing the "${node.titleEn}" capability (benchmarks: ${node.benchmarkRefs.join(' / ')}). Please design and implement a DSH plugin for it and update the Capability Map.`
      openChatWithPrompt(prompt)
      return
    }

    // 3. Active capability: pinpoint jump
    const target = node.jumpTarget
    switch (target.kind) {
      case 'panel': {
        ctx.layout.selectPanel(target.panelId === null ? null : target.panelId as MainPanelId)
        return
      }
      case 'plugin-bundle': {
        const nav = ctx.get('pluginNavigation')
        if (nav) nav.openBundle(target.packageName)
        else ctx.layout.selectPanel('plugins' as MainPanelId)
        return
      }
      case 'plugin-item': {
        const nav = ctx.get('pluginNavigation')
        if (nav) nav.openItem(target.itemId)
        else ctx.layout.selectPanel('plugins' as MainPanelId)
        return
      }
      case 'plugin-list': {
        openInPluginManager(node)
        return
      }
      case 'right-sidebar-tab': {
        ctx.layout.selectPanel(null)
        const tryOpen = (attempt: number): void => {
          const sr = ctx.get('sidebarRight')
          if (sr && typeof sr.openTab === 'function' && sr.mounted.getSnapshot() !== undefined) {
            sr.openTab(target.tabKind)
            return
          }
          if (attempt < 6) {
            setTimeout(() => { tryOpen(attempt + 1) }, 60)
          }
        }
        setTimeout(() => { tryOpen(0) }, 40)
        return
      }
      case 'chat-prompt': {
        openChatWithPrompt(isZh ? target.promptZh : target.promptEn)
        return
      }
    }
  }

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: () => ({
      returnToDsh: () => {
        ctx.layout.selectPanel(null)
      },
      onJump: handleJump,
      onOpenInPluginManager: openInPluginManager,
      getLocaleLanguage: () => ctx.locale.getSnapshot().active,
    }),
  }, CapabilityMapPage))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 25,
    label: () => t('panel'),
    locale: NS,
  }, CapabilityMapIcon))
}
