/**
 * Predefined provider metadata, ordering, URLs, and vector marks aligned with
 * the Alma provider settings directory. Pure presentation metadata — never owns
 * Host credentials or routing policy.
 */

import type { ReactNode } from 'react'
import type { ModelsKey } from './locales.ts'

/** Canonical metadata for one Alma-listed built-in or preset provider. */
export interface ProviderCatalogPreset {
  /** Primary route id (for example `magpie`, `openai`, `deepseek-official`). */
  readonly id: string
  /** Optional sibling route id that maps to the same brand family. */
  readonly aliases?: readonly string[]
  /** Fallback display name when localization or server config omits one. */
  readonly displayName: string
  /** Default OpenAI/Anthropic/Gemini wire protocol for unsaved presets. */
  readonly defaultApi: 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai'
  /** Default API base URL when creating from a preset. */
  readonly defaultBaseURL?: string
  /** True when the local gateway works without an API key (Magpie, Ollama). */
  readonly keyless?: boolean
  /** Localized short subtitle shown in the right detail header. */
  readonly descriptionKey: ModelsKey
  /** Link to obtain an API key (rendered in the credential field header). */
  readonly apiKeyUrl?: string
  /** External product homepage link (used for Magpie and Ollama). */
  readonly websiteUrl?: string
  /** Localized label key for {@link websiteUrl}. */
  readonly websiteLabelKey?: ModelsKey
  /** Optional regional endpoints (Moonshot China `.cn` vs Global `.ai`). */
  readonly regions?: readonly {
    readonly id: 'cn' | 'global'
    readonly labelKey: ModelsKey
    readonly baseURL: string
  }[]
  /** True when the preset displays Ollama quick-start setup steps. */
  readonly ollamaQuickStart?: boolean
  /** Starter model entries when creating an undeclared custom preset in `llm-pi-ai`. */
  readonly starterModels?: readonly { readonly id: string; readonly name: string }[]
}

/**
 * Alma's predefined provider display order (Magpie first, followed by major cloud,
 * coding plans, routers, and local runtimes).
 */
export const ALMA_PREDEFINED_ORDER: readonly string[] = [
  'magpie',
  'openai',
  'anthropic',
  'google',
  'aihubmix',
  'deepseek-official',
  'deepseek',
  'moonshotai-cn',
  'moonshotai',
  'zai',
  'zai-coding-cn',
  'kimi-coding',
  'opencode-go',
  'openrouter',
  'azure',
  'github-copilot',
  'volcengine',
  'ollama',
  'cloudflare-ai-gateway',
]

/** Canonical preset descriptors surfaced directly in the Providers sidebar. */
export const ALMA_PRESETS: readonly ProviderCatalogPreset[] = [
  {
    id: 'magpie',
    displayName: 'Magpie',
    defaultApi: 'openai-completions',
    defaultBaseURL: 'http://127.0.0.1:3425/v1',
    keyless: true,
    descriptionKey: 'presetDescMagpie',
    websiteUrl: 'https://usemagpie.ai',
    websiteLabelKey: 'getMagpie',
  },
  {
    id: 'openai',
    displayName: 'OpenAI',
    defaultApi: 'openai-responses',
    defaultBaseURL: 'https://api.openai.com/v1',
    descriptionKey: 'presetDescOpenai',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'anthropic',
    displayName: 'Anthropic',
    defaultApi: 'anthropic-messages',
    defaultBaseURL: 'https://api.anthropic.com',
    descriptionKey: 'presetDescAnthropic',
    apiKeyUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'google',
    displayName: 'Google Gemini',
    defaultApi: 'google-generative-ai',
    defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
    descriptionKey: 'presetDescGoogle',
    apiKeyUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'aihubmix',
    displayName: 'AiHubMix',
    defaultApi: 'openai-completions',
    defaultBaseURL: 'https://api.inferera.com/v1',
    descriptionKey: 'presetDescAihubmix',
    apiKeyUrl: 'https://aihubmix.com',
    starterModels: [
      { id: 'gpt-4o-mini', name: 'GPT-4o mini' },
      { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet' },
    ],
  },
  {
    id: 'deepseek-official',
    aliases: ['deepseek'],
    displayName: 'DeepSeek',
    defaultApi: 'anthropic-messages',
    defaultBaseURL: 'https://api.deepseek.com/anthropic',
    descriptionKey: 'presetDescDeepseek',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'moonshotai-cn',
    aliases: ['moonshotai'],
    displayName: 'Moonshot',
    defaultApi: 'openai-completions',
    defaultBaseURL: 'https://api.moonshot.cn/v1',
    descriptionKey: 'presetDescMoonshot',
    apiKeyUrl: 'https://platform.moonshot.cn/console/api-keys',
    regions: [
      { id: 'cn', labelKey: 'moonshotRegionCn', baseURL: 'https://api.moonshot.cn/v1' },
      { id: 'global', labelKey: 'moonshotRegionGlobal', baseURL: 'https://api.moonshot.ai/v1' },
    ],
  },
  {
    id: 'zai',
    aliases: ['zai-coding-cn'],
    displayName: 'Z.AI Coding Plan',
    defaultApi: 'openai-completions',
    defaultBaseURL: 'https://api.z.ai/api/coding/paas/v4',
    descriptionKey: 'presetDescZai',
    apiKeyUrl: 'https://z.ai/manage-apikey/apikey-list',
  },
  {
    id: 'kimi-coding',
    displayName: 'Kimi Coding Plan',
    defaultApi: 'openai-completions',
    defaultBaseURL: 'https://api.kimi.com/coding/v1',
    descriptionKey: 'presetDescKimiCoding',
    apiKeyUrl: 'https://www.kimi.com/code',
  },
  {
    id: 'opencode-go',
    displayName: 'OpenCode Go',
    defaultApi: 'openai-completions',
    defaultBaseURL: 'https://opencode.ai/inference/go/v1',
    descriptionKey: 'presetDescOpencodeGo',
    apiKeyUrl: 'https://opencode.ai/zen',
  },
  {
    id: 'openrouter',
    displayName: 'OpenRouter',
    defaultApi: 'openai-completions',
    defaultBaseURL: 'https://openrouter.ai/api/v1',
    descriptionKey: 'presetDescOpenrouter',
    apiKeyUrl: 'https://openrouter.ai/keys',
  },
  {
    id: 'azure',
    displayName: 'Azure OpenAI',
    defaultApi: 'openai-responses',
    descriptionKey: 'presetDescAzure',
    apiKeyUrl: 'https://portal.azure.com',
  },
  {
    id: 'github-copilot',
    displayName: 'GitHub Copilot',
    defaultApi: 'openai-completions',
    defaultBaseURL: 'https://api.individual.githubcopilot.com',
    descriptionKey: 'presetDescCopilot',
    apiKeyUrl: 'https://github.com/settings/copilot',
  },
  {
    id: 'volcengine',
    displayName: 'Volcengine',
    defaultApi: 'openai-completions',
    defaultBaseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    descriptionKey: 'presetDescVolcengine',
    apiKeyUrl: 'https://console.volcengine.com/ark',
    starterModels: [
      { id: 'deepseek-v3-250324', name: 'DeepSeek V3' },
    ],
  },
  {
    id: 'ollama',
    displayName: 'Ollama',
    defaultApi: 'openai-completions',
    defaultBaseURL: 'http://localhost:11434/v1',
    keyless: true,
    descriptionKey: 'presetDescOllama',
    websiteUrl: 'https://ollama.com',
    websiteLabelKey: 'getOllama',
    ollamaQuickStart: true,
    starterModels: [
      { id: 'llama3.2', name: 'Llama 3.2' },
    ],
  },
  {
    id: 'cloudflare-ai-gateway',
    displayName: 'Cloudflare AI Gateway',
    defaultApi: 'openai-completions',
    descriptionKey: 'presetDescCloudflare',
    apiKeyUrl: 'https://dash.cloudflare.com',
  },
]

const PRESET_BY_ID = new Map<string, ProviderCatalogPreset>(
  ALMA_PRESETS.flatMap((preset) => [
    [preset.id, preset] as const,
    ...(preset.aliases ?? []).map(alias => [alias, preset] as const),
  ]),
)

const PREDEFINED_INDEX = new Map<string, number>(
  ALMA_PREDEFINED_ORDER.map((id, index) => [id, index] as const),
)

/**
 * Look up preset metadata by route id or known sibling alias.
 * @param providerId - Provider route identifier.
 * @returns Matching Alma preset metadata, or `undefined` for custom routes.
 */
export function presetForProvider(providerId: string): ProviderCatalogPreset | undefined {
  return PRESET_BY_ID.get(providerId)
}

/**
 * Sort rank of `providerId` in Alma's predefined order (`Infinity` for unlisted custom routes).
 * @param providerId - Provider route identifier.
 * @returns Zero-based rank in Alma's directory, or `Number.MAX_SAFE_INTEGER`.
 */
export function predefinedRank(providerId: string): number {
  return PREDEFINED_INDEX.get(providerId) ?? Number.MAX_SAFE_INTEGER
}

/**
 * True when `baseURL` targets a local loopback Magpie gateway on port 3425.
 * @param baseURL - Candidate base URL string.
 * @returns Whether `baseURL` is `127.0.0.1` / `localhost` / `::1` on port `3425`.
 */
export function atMagpieGateway(baseURL: string | undefined): boolean {
  if (!baseURL) return false
  try {
    const parsed = new URL(baseURL.trim())
    if (parsed.port !== '3425') return false
    return parsed.hostname === '127.0.0.1'
      || parsed.hostname === 'localhost'
      || parsed.hostname === '::1'
      || parsed.hostname === '[::1]'
  } catch {
    return false
  }
}

/**
 * Render a minimalist monochrome vector icon for one provider route.
 * Zero Unicode Emoji characters; scales uniformly from CSS `font-size` / `size`.
 * @param providerId - Provider route identifier.
 * @param size - Square view size in pixels (default `18`).
 * @returns Inline SVG element.
 */
export function ProviderBrandIcon({ providerId, size = 18 }: {
  readonly providerId: string
  readonly size?: number
}): ReactNode {
  const common = {
    'width': size,
    'height': size,
    'fill': 'none',
    'stroke': 'currentColor',
    'strokeWidth': 1.7,
    'strokeLinecap': 'round' as const,
    'strokeLinejoin': 'round' as const,
    'aria-hidden': true,
  }
  switch (providerId) {
    case 'magpie':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M5 17L10.5 7.5L14 11L19.5 6.5L16.5 13L19 14.5L14 16L10.5 19L5 17Z" />
          <circle cx="14.5" cy="9.5" r="0.9" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'openai':
    case 'azure':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5" />
          <polygon points="12 7 16 9.5 16 14.5 12 17 8 14.5 8 9.5" />
        </svg>
      )
    case 'anthropic':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M6.5 19L11.2 5H12.8L17.5 19" />
          <path d="M8.5 14H15.5" />
        </svg>
      )
    case 'google':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M12 3L14.2 9.8L21 12L14.2 14.2L12 21L9.8 14.2L3 12L9.8 9.8Z" />
        </svg>
      )
    case 'deepseek-official':
    case 'deepseek':
    case 'deepseek-account':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M4 13.5C6.5 8.5 11.5 6.5 16 9C18 10 20 8.5 20 8.5C19.5 13.5 16 17.5 10.5 17.5C6.8 17.5 4.8 15.8 4 13.5Z" />
          <circle cx="13.5" cy="11.5" r="1" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'moonshotai-cn':
    case 'moonshotai':
    case 'kimi-coding':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M16.5 15.8A6.8 6.8 0 0 1 8.2 7.5A6.8 6.8 0 1 0 16.5 15.8Z" />
          <circle cx="16.5" cy="7.5" r="1.4" />
        </svg>
      )
    case 'zai':
    case 'zai-coding-cn':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <rect x="4" y="4" width="16" height="16" rx="3.5" />
          <path d="M8.5 8.5H15.5L8.5 15.5H15.5" />
        </svg>
      )
    case 'opencode-go':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
          <path d="M8 9.5L11 12L8 14.5" />
          <path d="M12.5 14.5H16" />
        </svg>
      )
    case 'openrouter':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <circle cx="6" cy="12" r="2.2" />
          <circle cx="18" cy="6.5" r="2.2" />
          <circle cx="18" cy="17.5" r="2.2" />
          <path d="M8.2 11.2L15.8 7.3M8.2 12.8L15.8 16.7" />
        </svg>
      )
    case 'github-copilot':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <rect x="4" y="7" width="16" height="10" rx="4.5" />
          <circle cx="9.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
          <circle cx="14.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'volcengine':
    case 'aihubmix':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M4 18L10 6L14 14L17 9L20 18H4Z" />
        </svg>
      )
    case 'ollama':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <circle cx="12" cy="12" r="7.5" />
          <circle cx="9.8" cy="11" r="0.9" fill="currentColor" stroke="none" />
          <circle cx="14.2" cy="11" r="0.9" fill="currentColor" stroke="none" />
          <path d="M10 14.5C11 15.3 13 15.3 14 14.5" />
        </svg>
      )
    case 'cloudflare-ai-gateway':
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <path d="M7.5 17.5H17.5A3.5 3.5 0 0 0 18 10.6A5 5 0 0 0 8.5 9.2A3.5 3.5 0 0 0 7.5 17.5Z" />
        </svg>
      )
    default:
      return (
        <svg viewBox="0 0 24 24" {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="M4.5 12H19.5" />
          <ellipse cx="12" cy="12" rx="3.5" ry="8" />
        </svg>
      )
  }
}
