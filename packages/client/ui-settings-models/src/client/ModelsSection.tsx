/**
 * Settings section listing configured, Alma-predefined, and custom model providers
 * in a two-column master-detail console: sorted searchable directory on the left,
 * status/test/enable header + curated provider editor on the right.
 * @see [The Models page](../../README.md#the-models-page)
 */

import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, IconPlusOutlineRegular, Modal, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LlmModelDiscoveryRequest, LlmNativeAuth, SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'

import type {} from './slot-contract.ts'
import { CustomProviderCard } from './CustomProviderCard.tsx'
import { deriveKeyRef, PI_AI_ADAPTER_NS, PI_AI_PROFILE_PATH, protocolChoices, providerUsable, reasoningLevelChoices } from './store.ts'
import type { ModelsSettingsState, ModelsSettingsStore, ProviderRow } from './store.ts'
import type { ModelsOperations } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import { ProviderEditor } from './ProviderEditor.tsx'
import { ModelsGuideLink } from './ModelsGuideLink.tsx'
import {
  ALMA_PRESETS,
  predefinedRank,
  presetForProvider,
  ProviderBrandIcon,
  type ProviderCatalogPreset,
} from './provider-catalog.tsx'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Services injected into {@link ModelsSection} by the client plugin entry. */
export interface ModelsSectionInjected {
  /** Page data loader and store. */
  readonly controller: ModelsSettingsStore
  /** Reactive store snapshot hook bound by the slot framework as `useSnapshot`. */
  readonly hooks: {
    readonly snapshot: ObservableSnapshot<ModelsSettingsState>
  }
  /** Host mutations and endpoint discovery operations. */
  readonly operations: ModelsOperations
  /** Sync settings schema path and layer helpers. */
  readonly schema: SettingsSchemaOperations
  /** Locale dictionary lookup function. */
  readonly t: (key: keyof typeof en) => string
}

type ModelsChildSlots = 'settings.models.provider-card' | 'settings.models.footer'

/** Props of {@link ModelsSection}. */
export type ModelsSectionProps = Partial<InjectFace<ModelsSectionInjected>> & PropsRenderSlots<ModelsChildSlots>

/** Stable identity and delete coordinates of a rendered provider. */
export interface ProviderIdentity {
  /** Route identifier (`magpie`, `openai`, `deepseek-official`, ...). */
  readonly provider: string
  /** Human-readable provider display title. */
  readonly displayName: string
}

interface EditorTarget extends ProviderIdentity {
  readonly settingsNs: string
  readonly settingsPath: readonly string[]
  readonly defaultBaseURL?: string
  readonly baseURLEnv?: readonly string[]
  readonly nativeAuth?: LlmNativeAuth
  readonly declared?: true
  readonly credentialRef?: string
}

type SidebarItem =
  | {
    readonly kind: 'row'
    readonly id: string
    readonly label: string
    readonly row: ProviderRow
    readonly preset: ProviderCatalogPreset | undefined
    readonly custom: boolean
    readonly isEnabled: boolean
  }
  | {
    readonly kind: 'preset'
    readonly id: string
    readonly label: string
    readonly preset: ProviderCatalogPreset
    readonly custom: false
    readonly isEnabled: false
  }

type AddMode = 'catalog' | 'custom'

interface TestState {
  readonly targetId: string
  readonly status: 'testing' | 'ok' | 'err'
  readonly message?: string
}

function emptyLayer(layer: unknown): boolean {
  return typeof layer !== 'object' || layer === null || Object.keys(layer).length === 0
}

/**
 * Remove one user-added provider and its page-managed credential.
 * Credential removal comes first so a failed settings unset leaves the row
 * visible and retryable.
 * @param operations - Host mutation operations.
 * @param controller - Page store refreshed after removal.
 * @param target - Provider settings coordinates and optional credential reference.
 * @returns Failure diagnostic, or `undefined` on success.
 */
export async function removeProviderProfile(
  operations: ModelsOperations,
  controller: ModelsSettingsStore,
  target: { settingsNs: string; settingsPath: readonly string[]; credentialRef?: string },
): Promise<string | undefined> {
  if (target.credentialRef !== undefined) {
    const credential = await operations.removeCredential(target.credentialRef)
    if (credential !== undefined) return credential
  }
  const written = await operations.writeSettings(
    target.settingsNs,
    [{ op: 'unset', path: [...target.settingsPath] }],
    undefined,
  )
  if (written.kind !== 'written') return written.message
  await controller.load()
  return undefined
}

/**
 * Determine whether a provider still requires first-run setup card treatment
 * instead of an ordinary row. Kept for store/onboarding callers; the split-pane
 * console never blocks users behind a DeepSeek-only modal or setup wall.
 * @param row - Joined provider row.
 * @param anyUsable - Whether any joined provider is already routable.
 * @returns Whether the provider qualifies for setup treatment.
 */
export function needsSetup(row: ProviderRow, anyUsable: boolean): boolean {
  if (anyUsable || row.entry.provider === 'deepseek-account') return false
  if (row.entry.settingsPath.length > 0 || row.adapterNs !== row.entry.settingsNs) return false
  return row.credential?.configured !== true
}

function keyConfiguredOf(row: ProviderRow): boolean {
  return row.apiKeyEnv !== undefined
    ? row.credential?.configured === true
    : row.derivedCredential?.configured === true
}

function targetOf(row: ProviderRow): EditorTarget {
  const managedRef = deriveKeyRef(row.entry.provider)
  const credentialRef = row.apiKeyEnv === managedRef
    && row.credential?.configured === true
    && row.credential.writable
    ? managedRef
    : undefined
  return {
    provider: row.entry.provider,
    displayName: row.entry.displayName,
    settingsNs: row.entry.settingsNs,
    settingsPath: row.entry.settingsPath,
    ...(row.entry.defaultBaseURL === undefined ? {} : { defaultBaseURL: row.entry.defaultBaseURL }),
    ...(row.entry.baseURLEnv === undefined ? {} : { baseURLEnv: row.entry.baseURLEnv }),
    ...(row.entry.nativeAuth === undefined ? {} : { nativeAuth: row.entry.nativeAuth }),
    ...(row.entry.declared === true ? { declared: true } : {}),
    ...(credentialRef === undefined ? {} : { credentialRef }),
  }
}

function savedIdentity(
  savedId: string | undefined,
  rows: readonly ProviderRow[],
): ProviderIdentity | undefined {
  if (savedId === undefined) return undefined
  const found = rows.find(row => row.entry.provider === savedId)
  if (found === undefined) return { provider: savedId, displayName: savedId }
  return { provider: found.entry.provider, displayName: found.entry.displayName }
}

/**
 * Canonical provider label used in confirmations and action tooltips.
 * @param target - Provider id and display name.
 * @returns `DisplayName (provider)` or `provider` when both match.
 */
export function providerTargetLabel(target: ProviderIdentity): string {
  return target.displayName === target.provider ? target.provider : `${target.displayName} (${target.provider})`
}

/**
 * Substitute `{provider}` inside a localized template string.
 * @param template - Localized copy containing `{provider}`.
 * @param target - Provider identity.
 * @returns Formatted message.
 */
export function providerCopy(template: string, target: ProviderIdentity): string {
  return template.replace('{provider}', () => providerTargetLabel(target))
}

function rowSidebarLabel(
  row: ProviderRow,
  preset: ProviderCatalogPreset | undefined,
  t: (key: keyof typeof en) => string,
): string {
  if (row.entry.provider === 'deepseek-account') return t('deepSeekAccount')
  if (row.entry.displayName !== row.entry.provider) return row.entry.displayName
  return preset?.displayName ?? row.entry.displayName
}

function rowIsEnabled(row: ProviderRow): boolean {
  if (row.entry.provider === 'deepseek-account') return row.accountAvailable === true
  if (row.entry.declared === true || row.configured || row.entry.active) return row.enabled !== false
  return false
}

function rowDotTone(row: ProviderRow, preset: ProviderCatalogPreset | undefined): 'enabled' | 'warning' | 'disabled' {
  if (!rowIsEnabled(row)) return 'disabled'
  if (providerUsable(row)) return 'enabled'
  if (preset?.keyless === true && row.entry.active) return 'enabled'
  return row.apiKeyEnv !== undefined && row.credential?.configured === false ? 'warning' : 'disabled'
}

/**
 * Render the split-pane Providers settings section.
 * @param props - Injected store, schema, host operations, locales, and extension slots.
 * @returns Rendered section, or `null` before dependencies inject.
 */
export function ModelsSection(props: ModelsSectionProps): ReactNode {
  if (
    props.controller === undefined
    || props.useSnapshot === undefined
    || props.operations === undefined
    || props.schema === undefined
    || props.t === undefined
  ) {
    return null
  }
  return (
    <ModelsSectionReady
      controller={props.controller}
      useSnapshot={props.useSnapshot}
      operations={props.operations}
      schema={props.schema}
      t={props.t}
      renderSlot={props.renderSlot}
    />
  )
}

function ModelsSectionReady(props: {
  readonly controller: ModelsSettingsStore
  readonly useSnapshot: <T>(selector: (state: ModelsSettingsState) => T) => T
  readonly operations: ModelsOperations
  readonly schema: SettingsSchemaOperations
  readonly t: (key: keyof typeof en) => string
} & PropsRenderSlots<ModelsChildSlots>): ReactNode {
  const { controller, useSnapshot, operations, schema, t, renderSlot } = props
  const state = useSnapshot(snapshot => snapshot)
  const [hasLoadedReady, setHasLoadedReady] = useState(() => state.status === 'ready')
  useEffect(() => {
    if (state.status === 'idle') void controller.load()
    else if (state.status === 'ready') setHasLoadedReady(true)
    else if (state.status === 'error') setHasLoadedReady(false)
  }, [controller, state.status])
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)
  const [draftProvider, setDraftProvider] = useState<string | undefined>(undefined)
  const [addOpen, setAddOpen] = useState(false)
  const [addMode, setAddMode] = useState<AddMode>('catalog')
  const [visited, setVisited] = useState<ReadonlySet<AddMode>>(() => new Set(['catalog']))
  const [catalogBusy, setCatalogBusy] = useState(false)
  const [customBusy, setCustomBusy] = useState(false)
  const [editorResetNonce, setEditorResetNonce] = useState(0)
  const [savedTargetId, setSavedTargetId] = useState<string | undefined>(undefined)
  const [toggleError, setToggleError] = useState<string | undefined>(undefined)
  const [togglingId, setTogglingId] = useState<string | undefined>(undefined)
  const [deleteTarget, setDeleteTarget] = useState<EditorTarget | undefined>(undefined)
  const [deleteFailure, setDeleteFailure] = useState<string | undefined>(undefined)
  const [deleting, setDeleting] = useState(false)
  const [testState, setTestState] = useState<TestState | undefined>(undefined)
  const [liveProbe, setLiveProbe] = useState<{ readonly settingsNs: string; readonly request: LlmModelDiscoveryRequest } | undefined>(undefined)
  const addId = useId()

  const piAi = state.namespaces.get(PI_AI_ADAPTER_NS)
  const rowIds = useMemo(() => new Set(state.rows.map(row => row.entry.provider)), [state.rows])
  const hasDeepSeekOfficial = rowIds.has('deepseek-official')
  const hasMoonshotCn = rowIds.has('moonshotai-cn')
  const hasZai = rowIds.has('zai')

  const sidebarItems = useMemo<SidebarItem[]>(() => {
    const items: SidebarItem[] = []
    for (const row of state.rows) {
      const id = row.entry.provider
      const preset = presetForProvider(id)
      const inSidebarDirectory = row.configured
        || row.entry.active
        || row.entry.declared === true
        || preset !== undefined
      if (!inSidebarDirectory) continue
      // Collapse dormant catalog aliases when the canonical Alma route already stands for them.
      if (!row.configured && !row.entry.active) {
        if (id === 'deepseek' && hasDeepSeekOfficial) continue
        if (id === 'moonshotai' && hasMoonshotCn) continue
        if (id === 'zai-coding-cn' && hasZai) continue
      }
      items.push({
        kind: 'row',
        id,
        label: rowSidebarLabel(row, preset, t),
        row,
        preset,
        custom: row.entry.declared === true && preset === undefined,
        isEnabled: rowIsEnabled(row),
      })
    }
    if (state.rows.length > 0 && piAi !== undefined) {
      for (const preset of ALMA_PRESETS) {
        if (rowIds.has(preset.id)) continue
        if (preset.aliases?.some(alias => rowIds.has(alias))) continue
        items.push({
          kind: 'preset',
          id: preset.id,
          label: preset.displayName,
          preset,
          custom: false,
          isEnabled: false,
        })
      }
    }
    return items.toSorted((left, right) => {
      if (left.isEnabled !== right.isEnabled) return left.isEnabled ? -1 : 1
      const rankDiff = predefinedRank(left.id) - predefinedRank(right.id)
      if (rankDiff !== 0) return rankDiff
      return left.label.localeCompare(right.label)
    })
  }, [hasDeepSeekOfficial, hasMoonshotCn, hasZai, piAi, rowIds, state.rows])

  const filteredItems = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase()
    if (needle.length === 0) return sidebarItems
    return sidebarItems.filter(item =>
      item.label.toLowerCase().includes(needle) || item.id.toLowerCase().includes(needle))
  }, [searchQuery, sidebarItems])

  const selectedItem = useMemo(() => {
    if (selectedId !== undefined) {
      const exact = sidebarItems.find(item => item.id === selectedId)
      if (exact !== undefined) return exact
    }
    return filteredItems[0] ?? sidebarItems[0]
  }, [filteredItems, selectedId, sidebarItems])

  const addable = useMemo(() => (
    state.rows
      .filter(row => !row.configured && !row.entry.active && row.entry.provider !== 'deepseek-account')
      .map(row => ({ row, namespace: state.namespaces.get(row.entry.settingsNs) }))
      .filter((entry): entry is { row: ProviderRow; namespace: SettingsNamespaceView } =>
        entry.namespace !== undefined)
  ), [state.namespaces, state.rows])

  const protocols = useMemo(
    () => piAi === undefined ? [] : protocolChoices(piAi, PI_AI_PROFILE_PATH, schema),
    [piAi, schema],
  )
  const reasoningLevels = useMemo(
    () => piAi === undefined ? [] : reasoningLevelChoices(piAi, PI_AI_PROFILE_PATH, schema),
    [piAi, schema],
  )
  const customEnabled = piAi !== undefined && protocols.length > 0
  const catalogOffered = state.rows.some(row => row.entry.provider !== 'deepseek-account' && state.namespaces.has(row.entry.settingsNs))
  const customOffered = piAi !== undefined
  const catalogEnabled = addable.length > 0
  const bothOffered = catalogOffered && customOffered
  let effectiveAddMode: AddMode = addMode
  if (addMode === 'catalog' && !catalogEnabled && customEnabled) effectiveAddMode = 'custom'
  if (addMode === 'custom' && !customEnabled && catalogEnabled) effectiveAddMode = 'catalog'
  const showAddButton = catalogOffered || customOffered

  const addCatalogTarget = useMemo(() => {
    const preserved = draftProvider === undefined
      ? undefined
      : state.rows.find(candidate => candidate.entry.provider === draftProvider && state.namespaces.has(candidate.entry.settingsNs))
    const row = (draftProvider !== undefined
      ? addable.find(entry => entry.row.entry.provider === draftProvider)?.row ?? preserved
      : undefined) ?? addable[0]?.row
    if (row === undefined) return undefined
    const ns = state.namespaces.get(row.entry.settingsNs)
    if (ns === undefined) return undefined
    return { row, namespace: ns, target: targetOf(row) }
  }, [addable, draftProvider, state.namespaces, state.rows])

  const handleProbeChange = useCallback((next: { readonly settingsNs: string; readonly request: LlmModelDiscoveryRequest }) => {
    setLiveProbe(next)
  }, [])

  const closeRowEditor = useCallback((changed: boolean, target: ProviderIdentity): void => {
    if (!changed) {
      setEditorResetNonce(n => n + 1)
      return
    }
    setSavedTargetId(target.provider)
    void controller.load()
  }, [controller])

  const closeAdd = useCallback((changed: boolean, createdId?: string): void => {
    setAddOpen(false)
    setDraftProvider(undefined)
    if (changed) {
      if (createdId !== undefined) setSelectedId(createdId)
      void controller.load()
    }
  }, [controller])

  const handleToggleEnabled = useCallback(async (item: SidebarItem): Promise<void> => {
    const snap = controller.store.getSnapshot()
    if (!snap.writable || snap.status !== 'ready') return
    setToggleError(undefined)
    setSavedTargetId(undefined)
    setTogglingId(item.id)
    try {
      if (item.kind === 'preset') {
        if (piAi === undefined) return
        const preset = item.preset
        const written = await operations.writeSettings(
          PI_AI_ADAPTER_NS,
          [{
            op: 'set',
            path: ['providers', preset.id],
            value: {
              displayName: preset.displayName,
              api: preset.defaultApi,
              baseURL: preset.defaultBaseURL ?? '',
              enabled: true,
              models: (preset.starterModels ?? []).map(model => ({ id: model.id, name: model.name })),
            },
          }],
          piAi.revision,
        )
        if (written.kind !== 'written') {
          setToggleError(written.kind === 'conflict' ? t('conflict') : written.message)
          return
        }
        await controller.load()
        return
      }
      const { row } = item
      const nsView = state.namespaces.get(row.entry.settingsNs)
      const nextEnabled = !item.isEnabled
      const path = [...row.entry.settingsPath]
      const op = !row.configured && path.length > 0 && nextEnabled
        ? { op: 'set' as const, path, value: { enabled: true } }
        : { op: 'set' as const, path: [...path, 'enabled'], value: nextEnabled }
      const written = await operations.writeSettings(row.entry.settingsNs, [op], nsView?.revision)
      if (written.kind !== 'written') {
        setToggleError(written.kind === 'conflict' ? t('conflict') : written.message)
        return
      }
      await controller.load()
    } finally {
      setTogglingId(undefined)
    }
  }, [controller, operations, piAi, state.namespaces, state.status, state.writable, t])

  const handleTestConnection = useCallback(async (item: SidebarItem): Promise<void> => {
    setTestState({ targetId: item.id, status: 'testing' })
    const started = typeof performance === 'undefined' ? Date.now() : performance.now()
    const requestBase = liveProbe ?? {
      settingsNs: item.kind === 'row' ? item.row.adapterNs : PI_AI_ADAPTER_NS,
      request: {
        ...(item.kind === 'row' ? { provider: item.row.entry.provider } : {}),
        ...(item.preset?.defaultBaseURL === undefined ? {} : { baseURL: item.preset.defaultBaseURL }),
        ...(item.preset === undefined ? {} : { api: item.preset.defaultApi }),
      },
    }
    const result = await operations.discoverModels(requestBase.settingsNs, requestBase.request)
    const elapsed = Math.max(1, Math.round((typeof performance === 'undefined' ? Date.now() : performance.now()) - started))
    if (result.kind === 'found') {
      const msg = result.models.length > 0
        ? t('testSuccess')
            .replace('{latency}', () => String(elapsed))
            .replace('{count}', () => String(result.models.length))
        : t('testSuccessNoCount').replace('{latency}', () => String(elapsed))
      setTestState({ targetId: item.id, status: 'ok', message: msg })
      return
    }
    setTestState({ targetId: item.id, status: 'err', message: result.message })
  }, [liveProbe, operations, t])

  const closeDelete = useCallback((): void => {
    if (deleting) return
    setDeleteTarget(undefined)
    setDeleteFailure(undefined)
  }, [deleting])

  const confirmDelete = useCallback((): void => {
    if (deleteTarget === undefined || deleting) return
    setDeleting(true)
    setDeleteFailure(undefined)
    void removeProviderProfile(operations, controller, deleteTarget)
      .then((failure) => {
        if (failure !== undefined) {
          setDeleteFailure(failure)
          return
        }
        setDeleteTarget(undefined)
        if (selectedId === deleteTarget.provider) setSelectedId(undefined)
      })
      .finally(() => {
        setDeleting(false)
      })
  }, [controller, deleteTarget, deleting, operations, selectedId])

  if (state.status === 'error') {
    return (
      <div className={styles['section']}>
        <div className={styles['sectionHeader']}>
          <h2 className={styles['title']}>{t('title')}</h2>
          <p className={styles['intro']}>{t('intro')}</p>
        </div>
        <div className={styles['errorBanner']} role="alert">
          <span>{state.error === null ? t('loadFailed') : `${t('loadFailed')}: ${state.error}`}</span>
          <button
            type="button"
            className={styles['secondaryButton']}
            onClick={() => { void controller.load() }}
          >
            {t('retry')}
          </button>
        </div>
      </div>
    )
  }

  const activeTest = selectedItem !== undefined && testState?.targetId === selectedItem.id
    ? testState
    : undefined

  const savedTarget = savedIdentity(savedTargetId, state.rows)

  const isAddModeShowing = hasLoadedReady && addOpen && (catalogEnabled || customEnabled)
  let detailContent: ReactNode = null
  if (!hasLoadedReady) {
    detailContent = null
  } else if (isAddModeShowing) {
    detailContent = (
      <div className={styles['detailCard']}>
        <div className={styles['addModes']}>
          {bothOffered && (
            <SegmentedControl
              id={addId}
              label={t('addMode')}
              value={effectiveAddMode}
              disabled={catalogBusy || customBusy}
              options={[
                {
                  value: 'catalog',
                  label: t('addCatalog'),
                  disabled: !catalogEnabled,
                  ...catalogEnabled ? {} : { title: t('addCatalogExhausted') },
                },
                {
                  value: 'custom',
                  label: t('addCustom'),
                  disabled: !customEnabled,
                  ...customEnabled ? {} : { title: t('addCustomUnavailable') },
                },
              ]}
              onChange={(next) => {
                setAddMode(next)
                setVisited(current => current.has(next) ? current : new Set([...current, next]))
              }}
            />
          )}
          {!bothOffered && (
            <div className={styles['editorHeader']}>
              <span className={styles['editorTitle']}>{t(effectiveAddMode === 'custom' ? 'addCustom' : 'addCatalog')}</span>
            </div>
          )}
          <p className={styles['advancedHint']}>
            {t(effectiveAddMode === 'custom' ? 'addCustomHint' : 'addCatalogHint')}
          </p>
        </div>

        {(visited.has('catalog') || effectiveAddMode === 'catalog') && addCatalogTarget !== undefined && (
          <div
            id={`${addId}-catalog-panel`}
            {...bothOffered ? { role: 'tabpanel', 'aria-labelledby': `${addId}-catalog` } : {}}
            hidden={effectiveAddMode !== 'catalog'}
            className={styles['addPanel']}
          >
            <div className={styles['field']}>
              <span className={styles['fieldLabel']}>{t('provider')}</span>
              <select
                className={`${styles['input']} ${styles['selectInput']}`}
                value={addCatalogTarget.row.entry.provider}
                aria-label={t('provider')}
                disabled={catalogBusy}
                onChange={(event) => { setDraftProvider(event.target.value) }}
              >
                {addable.map(({ row }) => (
                  <option key={row.entry.provider} value={row.entry.provider}>
                    {rowSidebarLabel(row, presetForProvider(row.entry.provider), t)}
                  </option>
                ))}
              </select>
            </div>
            {renderSlot(
              'settings.models.provider-card',
              {
                provider: addCatalogTarget.row.entry,
                configured: addCatalogTarget.row.configured,
                keyConfigured: keyConfiguredOf(addCatalogTarget.row),
              },
              { entryKey: addCatalogTarget.row.adapterNs },
            )}
            <ProviderEditor
              key={`draft-${addCatalogTarget.target.provider}`}
              provider={addCatalogTarget.target.provider}
              displayName={addCatalogTarget.target.displayName}
              hideTitle
              namespace={addCatalogTarget.namespace}
              schema={schema}
              settingsPath={addCatalogTarget.target.settingsPath}
              adapterNs={addCatalogTarget.row.adapterNs}
              {...(() => {
                const preset = presetForProvider(addCatalogTarget.target.provider)
                return preset === undefined ? {} : { preset }
              })()}
              operations={operations}
              {...addCatalogTarget.target.defaultBaseURL === undefined ? {} : { defaultBaseURL: addCatalogTarget.target.defaultBaseURL }}
              {...addCatalogTarget.target.baseURLEnv === undefined ? {} : { baseURLEnv: addCatalogTarget.target.baseURLEnv }}
              {...addCatalogTarget.target.nativeAuth === undefined ? {} : { nativeAuth: addCatalogTarget.target.nativeAuth }}
              {...addCatalogTarget.row.credentialChecks === undefined ? {} : { credentialChecks: addCatalogTarget.row.credentialChecks }}
              t={t}
              readOnly={!state.writable}
              onClose={(changed) => { closeAdd(changed, addCatalogTarget.target.provider) }}
              onBusyChange={setCatalogBusy}
            />
          </div>
        )}

        {(visited.has('custom') || effectiveAddMode === 'custom') && customEnabled && piAi !== undefined && (
          <div
            id={`${addId}-custom-panel`}
            {...bothOffered ? { role: 'tabpanel', 'aria-labelledby': `${addId}-custom` } : {}}
            hidden={effectiveAddMode !== 'custom'}
            className={styles['addPanel']}
          >
            <CustomProviderCard
              taken={state.rows.map(row => row.entry.provider)}
              protocols={protocols}
              reasoningLevels={reasoningLevels}
              revision={piAi.revision}
              operations={operations}
              t={t}
              readOnly={!state.writable}
              onClose={(changed) => { closeAdd(changed) }}
              onBusyChange={setCustomBusy}
            />
          </div>
        )}
      </div>
    )
  } else if (selectedItem !== undefined) {
    let bodyContent: ReactNode = null
    if (selectedItem.kind === 'row') {
      const row = selectedItem.row
      let editorNode: ReactNode = null
      if (row.entry.provider !== 'deepseek-account') {
        const namespace = state.namespaces.get(row.entry.settingsNs)
        if (namespace !== undefined) {
          const effectiveNs = row.adapterNs !== namespace.ns && emptyLayer(namespace.user)
            ? { ...namespace, base: namespace.value }
            : namespace
          const target = targetOf(row)
          editorNode = (
            <ProviderEditor
              key={`${[target.settingsNs, ...target.settingsPath].join('\n')}#${editorResetNonce}`}
              provider={target.provider}
              displayName={target.displayName}
              hideTitle
              {...selectedItem.preset === undefined ? {} : { preset: selectedItem.preset }}
              namespace={effectiveNs}
              adapterNs={row.adapterNs}
              {...target.declared === true ? { declared: true } : {}}
              schema={schema}
              settingsPath={target.settingsPath}
              operations={operations}
              {...target.defaultBaseURL === undefined ? {} : { defaultBaseURL: target.defaultBaseURL }}
              {...target.baseURLEnv === undefined ? {} : { baseURLEnv: target.baseURLEnv }}
              {...target.nativeAuth === undefined ? {} : { nativeAuth: target.nativeAuth }}
              {...row.credential === undefined ? {} : { credential: row.credential }}
              {...row.credentialChecks === undefined ? {} : { credentialChecks: row.credentialChecks }}
              t={t}
              readOnly={!state.writable}
              onProbeChange={handleProbeChange}
              onClose={(changed) => { closeRowEditor(changed, target) }}
            />
          )
        }
      }
      bodyContent = (
        <>
          {renderSlot(
            'settings.models.provider-card',
            {
              provider: row.entry,
              configured: row.configured,
              keyConfigured: keyConfiguredOf(row),
            },
            { entryKey: row.adapterNs },
          )}
          {editorNode}
        </>
      )
    } else if (piAi !== undefined) {
      bodyContent = (
        <CustomProviderCard
          key={`preset-${selectedItem.id}`}
          taken={state.rows.map(row => row.entry.provider)}
          protocols={protocols}
          reasoningLevels={reasoningLevels}
          revision={piAi.revision}
          operations={operations}
          preset={selectedItem.preset}
          hideRouteField
          submitLabelKey="apply"
          submitBusyLabelKey="applying"
          t={t}
          readOnly={!state.writable}
          onProbeChange={handleProbeChange}
          onClose={(changed) => {
            if (changed) void controller.load()
          }}
        />
      )
    }

    detailContent = (
      <div className={styles['detailCard']}>
        <div className={styles['detailHeader']}>
          <div className={styles['detailIdentity']}>
            <span className={styles['detailIconBadge']}>
              <ProviderBrandIcon providerId={selectedItem.id} size={20} />
            </span>
            <div className={styles['detailTitleGroup']}>
              <div className={styles['detailTitleRow']}>
                <h3 className={styles['detailTitle']}>{selectedItem.label}</h3>
                {selectedItem.id !== selectedItem.label && (
                  <span className={styles['editorRoute']}>{selectedItem.id}</span>
                )}
                <span
                  className={styles['detailStatusPill']}
                  data-tone={selectedItem.isEnabled ? 'enabled' : undefined}
                >
                  {t(selectedItem.isEnabled ? 'statusEnabled' : 'statusDisabled')}
                </span>
                {selectedItem.kind === 'row' && selectedItem.row.entry.provider === 'deepseek-account' && (
                  <span className={styles['accountStatus']}>{t('accountSignedIn')}</span>
                )}
              </div>
              {selectedItem.preset !== undefined && (
                <p className={styles['detailDescription']}>
                  {t(selectedItem.preset.descriptionKey)}
                  {selectedItem.preset.websiteUrl !== undefined && selectedItem.preset.websiteLabelKey !== undefined && (
                    <>
                      {' '}
                      <a
                        className={styles['externalLink']}
                        href={selectedItem.preset.websiteUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {t(selectedItem.preset.websiteLabelKey)}
                      </a>
                    </>
                  )}
                </p>
              )}
            </div>
          </div>
          <div className={styles['detailActions']}>
            {(selectedItem.kind === 'preset' || selectedItem.row.adapterNs !== 'llm-deepseek-account') && (
              <button
                type="button"
                className={styles['secondaryButton']}
                disabled={activeTest?.status === 'testing'}
                onClick={() => { void handleTestConnection(selectedItem) }}
              >
                {t(activeTest?.status === 'testing' ? 'testingConnection' : 'testConnection')}
              </button>
            )}
            {(selectedItem.kind === 'preset' || (selectedItem.row.entry.provider !== 'deepseek-account' && state.namespaces.has(selectedItem.row.entry.settingsNs))) && (
              <label className={styles['toggleWrap']}>
                <button
                  type="button"
                  role="switch"
                  aria-checked={selectedItem.isEnabled}
                  aria-label={t('enableProvider')}
                  className={styles['switchControl']}
                  disabled={!state.writable || state.status !== 'ready' || togglingId === selectedItem.id}
                  onClick={() => { void handleToggleEnabled(selectedItem) }}
                >
                  <span className={styles['switchThumb']} aria-hidden="true" />
                </button>
                <span>{t('toggleEnable')}</span>
              </label>
            )}
            {selectedItem.kind === 'row' && selectedItem.row.removable && (
              <button
                type="button"
                className={styles['dangerButton']}
                aria-label={providerCopy(t('removeProvider'), targetOf(selectedItem.row))}
                disabled={!state.writable || state.status !== 'ready'}
                onClick={() => {
                  if (controller.store.getSnapshot().status !== 'ready') return
                  setDeleteFailure(undefined)
                  setDeleteTarget(targetOf(selectedItem.row))
                }}
              >
                {t('remove')}
              </button>
            )}
          </div>
        </div>

        {activeTest !== undefined && activeTest.status !== 'testing' && activeTest.message !== undefined && (
          <p
            className={styles['testResult']}
            data-status={activeTest.status}
            role={activeTest.status === 'err' ? 'alert' : 'status'}
          >
            {activeTest.message}
          </p>
        )}

        {selectedItem.kind === 'row' && selectedItem.row.entry.error !== undefined && (
          <p className={styles['error']} role="alert">{selectedItem.row.entry.error}</p>
        )}

        {bodyContent}
      </div>
    )
  }

  return (
    <div className={styles['section']}>
      <div className={styles['sectionTopBar']}>
        <div className={styles['sectionHeader']}>
          <h2 className={styles['title']}>{t('title')}</h2>
          <p className={styles['intro']}>{t('intro')}</p>
          <ModelsGuideLink t={t} />
        </div>
        <div className={styles['sectionToolbar']}>
          <div className={styles['searchInputWrap']}>
            <svg className={styles['searchIcon']} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20L16.5 16.5" strokeLinecap="round" />
            </svg>
            <input
              type="search"
              className={styles['searchInput']}
              value={searchQuery}
              placeholder={t('searchProviders')}
              aria-label={t('searchProviders')}
              onChange={(event) => { setSearchQuery(event.target.value) }}
            />
          </div>
          {showAddButton && hasLoadedReady && (
            <button
              type="button"
              className={styles['addButton']}
              disabled={!state.writable || state.status !== 'ready' || (!catalogEnabled && !customEnabled)}
              onClick={() => {
                if (controller.store.getSnapshot().status !== 'ready') return
                setSavedTargetId(undefined)
                const initial: AddMode = catalogEnabled ? 'catalog' : 'custom'
                setDraftProvider(addable[0]?.row.entry.provider)
                setAddMode(initial)
                setVisited(new Set([initial]))
                setAddOpen(true)
              }}
            >
              <IconPlusOutlineRegular size={14} />
              {t('add')}
            </button>
          )}
        </div>
      </div>

      {!state.writable && state.status === 'ready'
        && <p className={styles['readOnlyBanner']} role="status">{t('readOnly')}</p>}

      {state.credentialError !== null
        && <p className={styles['warningBanner']} role="alert">{state.credentialError}</p>}

      {savedTarget !== undefined && (
        <p className={styles['savedNotice']} role="status">
          {providerCopy(t('savedProvider'), savedTarget)}
        </p>
      )}

      {toggleError !== undefined
        && <p className={styles['error']} role="alert">{toggleError}</p>}

      <div className={styles['splitLayout']}>
        <ul className={styles['providerSidebar']} aria-label={t('title')}>
          {filteredItems.length === 0
            ? <li className={styles['advancedHint']}>{t('noMatchingProviders')}</li>
            : filteredItems.map((item) => {
              const selected = !isAddModeShowing && selectedItem?.id === item.id
              const dotTone = item.kind === 'row'
                ? rowDotTone(item.row, item.preset)
                : 'disabled'
              return (
                <li key={item.id} data-provider={item.id}>
                  <button
                    type="button"
                    aria-current={selected ? 'true' : undefined}
                    data-selected={selected ? 'true' : undefined}
                    className={styles['sidebarItem']}
                    disabled={state.status !== 'ready'}
                    onClick={() => {
                      if (controller.store.getSnapshot().status !== 'ready') return
                      setAddOpen(false)
                      setSelectedId(item.id)
                      setSavedTargetId(undefined)
                      setToggleError(undefined)
                      setTestState(undefined)
                      setLiveProbe(undefined)
                    }}
                  >
                    <span className={styles['sidebarIcon']}>
                      <ProviderBrandIcon providerId={item.id} size={17} />
                    </span>
                    <span className={styles['sidebarLabel']}>{item.label}</span>
                    {item.kind === 'row' && item.row.entry.provider === 'deepseek-account' && (
                      <span className={styles['accountStatus']}>{t('accountSignedIn')}</span>
                    )}
                    {item.custom && (
                      <span className={styles['sidebarBadge']}>{t('customTag')}</span>
                    )}
                    <span
                      className={styles['statusDot']}
                      data-tone={dotTone}
                      title={item.isEnabled ? t('statusEnabled') : t('statusDisabled')}
                    />
                  </button>
                </li>
              )
            })}
        </ul>

        <div className={styles['detailPane']}>
          {detailContent}
          {renderSlot('settings.models.footer', {})}
        </div>
      </div>

      <Modal
        open={deleteTarget !== undefined}
        onClose={closeDelete}
        title={deleteTarget === undefined ? '' : providerCopy(t('deleteTitle'), deleteTarget)}
        closeLabel={t('close')}
        description={deleteTarget === undefined
          ? ''
          : providerCopy(
            deleteTarget.credentialRef === undefined
              ? t('deleteDescription')
              : t('deleteDescriptionWithCredential'),
            deleteTarget,
          )}
        className={styles['deleteDialog'] as string}
        footer={(
          <>
            <Button variant="outline" data-modal-autofocus disabled={deleting} onClick={closeDelete}>
              {t('cancel')}
            </Button>
            <Button
              variant="outline"
              className={styles['deleteConfirm']}
              disabled={deleting}
              onClick={confirmDelete}
            >
              {deleteTarget === undefined
                ? ''
                : providerCopy(deleting ? t('deleting') : t('deleteConfirm'), deleteTarget)}
            </Button>
          </>
        )}
      >
        {deleteFailure === undefined ? null : <p className={styles['error']}>{deleteFailure}</p>}
      </Modal>
    </div>
  )
}
