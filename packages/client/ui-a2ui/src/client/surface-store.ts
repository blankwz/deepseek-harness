/**
 * Session-scoped interactive state store for A2UI surfaces.
 * Preserves live form edits, active tab selection, and submission status across:
 * - live `tool.call.toolview` streaming -> completed `conversation.chat.turnTail` folding
 * - virtualized chat list unmount/remount cycles
 * - switching between DSH chat sessions or the Seeflow orchestrator panel
 */

import { getPointerValue, setPointerValue } from '../shared/a2ui-engine.ts'

/** Immutable snapshot of a single A2UI surface call's interactive state. */
export interface A2uiSurfaceEntryState {
  readonly dataModel: Record<string, unknown>
  readonly dirtyPaths: ReadonlySet<string>
  readonly submittedAction: string | null
  readonly activeTabs: Readonly<Record<string, number>>
}

/** Reactive store managing interactive state per `(sessionId, callId)`. */
export class A2uiSurfaceStore {
  readonly #entries = new Map<string, A2uiSurfaceEntryState>()
  readonly #listeners = new Map<string, Set<() => void>>()

  /**
   * Build the composite store key for one tool invocation in one Session.
   * @param sessionId - owning Session identifier.
   * @param callId - tool invocation identifier.
   * @returns composite key string.
   */
  static keyOf(sessionId: string, callId: string): string {
    return `${sessionId}::${callId}`
  }

  /**
   * Subscribe to state changes for a specific surface key.
   * @param key - composite key from {@link A2uiSurfaceStore.keyOf}.
   * @param listener - synchronous invalidation callback.
   * @returns unsubscribe callback.
   */
  subscribe(key: string, listener: () => void): () => void {
    let set = this.#listeners.get(key)
    if (!set) {
      set = new Set()
      this.#listeners.set(key, set)
    }
    set.add(listener)
    return () => {
      const current = this.#listeners.get(key)
      if (!current) return
      current.delete(listener)
      if (current.size === 0) this.#listeners.delete(key)
    }
  }

  /**
   * Read the current interactive state for a surface key, or undefined if not yet initialized.
   * @param key - composite key.
   * @returns current entry snapshot or undefined.
   */
  get(key: string): A2uiSurfaceEntryState | undefined {
    return this.#entries.get(key)
  }

  /**
   * Ensure a surface entry exists and merge any newly arrived initialDataModel fields
   * without clobbering paths already edited by the user.
   * @param key - composite key.
   * @param initialDataModel - hydrated initial dataModel from parsed surface payload.
   * @returns up-to-date surface entry state.
   */
  ensureAndSync(key: string, initialDataModel: Record<string, unknown>): A2uiSurfaceEntryState {
    const existing = this.#entries.get(key)
    if (!existing) {
      const created: A2uiSurfaceEntryState = {
        dataModel: initialDataModel,
        dirtyPaths: new Set(),
        submittedAction: null,
        activeTabs: {},
      }
      this.#entries.set(key, created)
      return created
    }

    let merged = existing.dataModel
    let changed = false
    for (const [k, v] of Object.entries(initialDataModel)) {
      const pointer = `/${k}`
      if (existing.dirtyPaths.has(pointer) || existing.dirtyPaths.has(k)) continue
      if (getPointerValue(merged, pointer) === undefined && v !== undefined) {
        merged = setPointerValue(merged, pointer, v)
        changed = true
      }
    }
    if (!changed) return existing
    const next: A2uiSurfaceEntryState = { ...existing, dataModel: merged }
    this.#entries.set(key, next)
    this.#notify(key)
    return next
  }

  /**
   * Update a bound path inside a surface's dataModel and mark that path dirty.
   * @param key - composite key.
   * @param fallbackInitial - initial dataModel used if the entry was not yet created.
   * @param path - JSON Pointer or dot-path.
   * @param value - new value entered by the user.
   */
  updatePath(
    key: string,
    fallbackInitial: Record<string, unknown>,
    path: string,
    value: unknown,
  ): void {
    const base = this.ensureAndSync(key, fallbackInitial)
    const nextDirty = new Set(base.dirtyPaths)
    nextDirty.add(path)
    const next: A2uiSurfaceEntryState = {
      ...base,
      dataModel: setPointerValue(base.dataModel, path, value),
      dirtyPaths: nextDirty,
    }
    this.#entries.set(key, next)
    this.#notify(key)
  }

  /**
   * Record the active tab index for a `Tabs` component inside a surface.
   * @param key - composite key.
   * @param fallbackInitial - initial dataModel used if the entry was not yet created.
   * @param componentId - id of the `Tabs` component.
   * @param tabIndex - zero-based selected tab index.
   */
  setActiveTab(
    key: string,
    fallbackInitial: Record<string, unknown>,
    componentId: string,
    tabIndex: number,
  ): void {
    const base = this.ensureAndSync(key, fallbackInitial)
    if (base.activeTabs[componentId] === tabIndex) return
    const next: A2uiSurfaceEntryState = {
      ...base,
      activeTabs: { ...base.activeTabs, [componentId]: tabIndex },
    }
    this.#entries.set(key, next)
    this.#notify(key)
  }

  /**
   * Mark a surface as submitted (or pass `null` to unlock it for re-submission).
   * @param key - composite key.
   * @param fallbackInitial - initial dataModel used if the entry was not yet created.
   * @param actionName - submitted action name, or null to unlock.
   */
  setSubmittedAction(
    key: string,
    fallbackInitial: Record<string, unknown>,
    actionName: string | null,
  ): void {
    const base = this.ensureAndSync(key, fallbackInitial)
    if (base.submittedAction === actionName) return
    const next: A2uiSurfaceEntryState = {
      ...base,
      submittedAction: actionName,
    }
    this.#entries.set(key, next)
    this.#notify(key)
  }

  /** Clear all stored surface states on plugin disposal. */
  clear(): void {
    this.#entries.clear()
    this.#listeners.clear()
  }

  #notify(key: string): void {
    const set = this.#listeners.get(key)
    if (!set) return
    for (const listener of set) listener()
  }
}
