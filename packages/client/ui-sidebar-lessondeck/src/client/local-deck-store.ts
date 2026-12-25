/**
 * Lightweight localStorage persistence for LessonDeck personal prompts and custom workflows.
 * Safe in SSR/test environments where `window.localStorage` may be unavailable.
 */

import type { DeckPlaybook } from '../shared/contract.ts'

export interface SavedPrompt {
  readonly id: string
  readonly title: string
  readonly tag: string
  readonly content: string
  readonly starred: boolean
  readonly updatedAt: number
}

const PROMPTS_KEY = 'dsh.lessondeck.savedPrompts.v1'
const FLOWS_KEY = 'dsh.lessondeck.customPlaybooks.v1'

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
}

function readStorageRaw(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null
  }
  catch (_storageErr) {
    // Restricted storage contexts (e.g. private/test frames) behave as empty.
    return null
  }
}

function writeStorageRaw(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(key, value)
  }
  catch (_storageErr) {
    // Ignore quota or restricted storage write failures.
  }
}

/**
 * Load user-saved personal prompts from localStorage.
 * @returns Validated list of saved prompts.
 */
export function loadSavedPrompts(): SavedPrompt[] {
  const raw = readStorageRaw(PROMPTS_KEY)
  if (!raw) return []
  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  }
  catch (_parseErr) {
    // Corrupted JSON resets to empty prompt list.
    return []
  }
  if (!Array.isArray(parsed)) return []
  const result: SavedPrompt[] = []
  for (const item of parsed) {
    if (!isRecord(item)) continue
    if (typeof item.id !== 'string' || typeof item.title !== 'string' || typeof item.content !== 'string') continue
    result.push({
      id: item.id,
      title: item.title,
      tag: typeof item.tag === 'string' && item.tag.trim() ? item.tag : '通用',
      content: item.content,
      starred: Boolean(item.starred),
      updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
    })
  }
  return result
}

/**
 * Persist user-saved personal prompts to localStorage.
 * @param prompts - Current prompt list to save.
 */
export function saveSavedPrompts(prompts: readonly SavedPrompt[]): void {
  writeStorageRaw(PROMPTS_KEY, JSON.stringify(prompts))
}

/**
 * Load user-created custom workflows from localStorage.
 * @returns Validated list of custom workflows.
 */
export function loadCustomPlaybooks(): DeckPlaybook[] {
  const raw = readStorageRaw(FLOWS_KEY)
  if (!raw) return []
  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  }
  catch (_parseErr) {
    // Corrupted JSON resets to empty custom workflow list.
    return []
  }
  if (!Array.isArray(parsed)) return []
  const result: DeckPlaybook[] = []
  for (const item of parsed) {
    if (!isRecord(item)) continue
    if (typeof item.id !== 'string' || typeof item.title !== 'string' || !Array.isArray(item.stages)) continue
    const stages = item.stages
      .filter((st): st is Record<string, unknown> => isRecord(st) && typeof st.name === 'string')
      .map(st => ({
        name: String(st.name),
        goal: typeof st.goal === 'string' ? st.goal : '',
        handoff: typeof st.handoff === 'string' ? st.handoff : '',
        promptTemplate: typeof st.promptTemplate === 'string' ? st.promptTemplate : '',
      }))
    if (stages.length === 0) continue
    result.push({
      id: item.id,
      title: item.title,
      summary: typeof item.summary === 'string' ? item.summary : '',
      stages,
    })
  }
  return result
}

/**
 * Persist user-created custom workflows to localStorage.
 * @param flows - Current custom workflow list to save.
 */
export function saveCustomPlaybooks(flows: readonly DeckPlaybook[]): void {
  writeStorageRaw(FLOWS_KEY, JSON.stringify(flows))
}
