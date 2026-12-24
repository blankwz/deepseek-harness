import { describe, expect, it } from 'vitest'
import {
  CAPABILITY_CATALOG,
  CAPABILITY_DOMAINS,
  classifyUnknownPlugin,
} from '../src/capability-catalog.ts'
import { en, zh } from '../src/client/locales.ts'

const EMOJI_RE = /\p{Extended_Pictographic}/u

describe('ui-capability-map catalog integrity', () => {
  it('defines 8 unique domains and all nodes reference valid domains and prerequisites', () => {
    expect(CAPABILITY_DOMAINS).toHaveLength(8)
    const domainIds = new Set(CAPABILITY_DOMAINS.map(d => d.id))
    expect(domainIds.size).toBe(8)

    const nodeIds = new Set<string>()
    for (const node of CAPABILITY_CATALOG) {
      expect(nodeIds.has(node.id)).toBe(false)
      nodeIds.add(node.id)
      expect(domainIds.has(node.domainId)).toBe(true)
      expect(node.titleZh.trim().length).toBeGreaterThan(0)
      expect(node.titleEn.trim().length).toBeGreaterThan(0)
      expect(node.pluginMatchers.length).toBeGreaterThan(0)
      expect(['official', 'custom', 'community', 'planned']).toContain(node.origin)
    }

    for (const node of CAPABILITY_CATALOG) {
      for (const reqId of node.requires ?? []) {
        expect(nodeIds.has(reqId)).toBe(true)
      }
    }
  })

  it('contains zero Unicode emojis across catalog copy and locales', () => {
    for (const d of CAPABILITY_DOMAINS) {
      expect(EMOJI_RE.test(`${d.nameZh} ${d.nameEn} ${d.subtitleZh} ${d.subtitleEn}`)).toBe(false)
    }
    for (const n of CAPABILITY_CATALOG) {
      expect(EMOJI_RE.test(`${n.titleZh} ${n.titleEn} ${n.summaryZh} ${n.summaryEn}`)).toBe(false)
    }
    for (const [k, v] of Object.entries(zh)) {
      expect(EMOJI_RE.test(v), `zh.${k}`).toBe(false)
    }
    for (const [k, v] of Object.entries(en)) {
      expect(EMOJI_RE.test(v), `en.${k}`).toBe(false)
    }
  })

  it('classifies unknown third-party bundles into expected domains', () => {
    expect(classifyUnknownPlugin('dsh-bot-telegram')).toBe('channels_bots')
    expect(classifyUnknownPlugin('my-word-pdf-exporter')).toBe('deliverables')
    expect(classifyUnknownPlugin('e2b-microvm-sandbox')).toBe('execution')
    expect(classifyUnknownPlugin('mem0-rag-connector')).toBe('knowledge_skills')
    expect(classifyUnknownPlugin('a2a-orchestrator')).toBe('orchestration')
    expect(classifyUnknownPlugin('custom-task-cron')).toBe('tasks_governance')
  })
})
