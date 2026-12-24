import { describe, expect, it } from 'vitest'
import type { ChatNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import {
  getPointerValue,
  parseA2uiActionReply,
  parseA2uiPayload,
  resolveChildIds,
  resolveInputBindingSpec,
  serializeA2uiActionPayload,
  setPointerValue,
  validateA2uiPayload,
} from '../src/shared/a2ui-engine.ts'
import { A2uiSurfaceStore } from '../src/client/surface-store.ts'
import {
  a2uiSurfaceDefinition,
  extractRecordedA2uiReply,
  extractRecordedA2uiSurface,
} from '../src/client/turn-a2ui.ts'

describe('A2UI client engine, surface store, and conversation definitions', () => {
  it('reads and updates JSON Pointers, dot-paths, and array elements without corrupting arrays', () => {
    const initial: Record<string, unknown> = {
      user: { name: 'Alice' },
      slides: [{ title: 'Intro' }, { title: 'Architecture' }],
    }

    expect(getPointerValue(initial, '/user/name')).toBe('Alice')
    expect(getPointerValue(initial, 'user.name')).toBe('Alice')
    expect(getPointerValue(initial, '$.slides[1].title')).toBe('Architecture')
    expect(getPointerValue(initial, '/slides/0/title')).toBe('Intro')

    const updated = setPointerValue(initial, '/slides/1/title', 'Deep Dive')
    expect(Array.isArray(updated.slides)).toBe(true)
    expect(getPointerValue(updated, 'slides.1.title')).toBe('Deep Dive')
    expect(getPointerValue(initial, '/slides/1/title')).toBe('Architecture')
  })

  it('hydrates literal initial values without locking inputs or letting TextField text label pollute value', () => {
    const surface = parseA2uiPayload(JSON.stringify({
      surfaceId: 'form-1',
      components: [
        { id: 'root', component: 'Column', children: ['nameField', 'titleField', 'pdfCheck', 'themePick'] },
        { id: 'nameField', component: 'TextField', text: 'Your Name', placeholder: 'Enter name' },
        { id: 'titleField', component: 'TextField', label: 'Deck Title', value: 'Default Deck' },
        { id: 'pdfCheck', component: 'CheckBox', label: 'Export PDF', value: true },
        {
          id: 'themePick',
          component: 'ChoicePicker',
          label: 'Theme',
          value: 'academic_blue',
          options: ['academic_blue', 'slate_dark'],
        },
      ],
    }))

    expect(surface).not.toBeNull()
    const nameSpec = resolveInputBindingSpec(surface!.components.get('nameField')!)!
    expect(nameSpec.boundPath).toBe('/nameField')
    expect(getPointerValue(surface!.initialDataModel, '/nameField')).toBeUndefined()

    expect(getPointerValue(surface!.initialDataModel, '/titleField')).toBe('Default Deck')
    expect(getPointerValue(surface!.initialDataModel, '/pdfCheck')).toBe(true)
    expect(getPointerValue(surface!.initialDataModel, '/themePick')).toBe('academic_blue')

    const store = new A2uiSurfaceStore()
    const key = A2uiSurfaceStore.keyOf('sess-1', 'call-1')
    store.ensureAndSync(key, surface!.initialDataModel)
    store.updatePath(key, surface!.initialDataModel, '/titleField', '')
    store.updatePath(key, surface!.initialDataModel, '/pdfCheck', false)
    store.updatePath(key, surface!.initialDataModel, '/themePick', 'slate_dark')

    const model = store.get(key)!.dataModel
    expect(getPointerValue(model, '/titleField')).toBe('')
    expect(getPointerValue(model, '/pdfCheck')).toBe(false)
    expect(getPointerValue(model, '/themePick')).toBe('slate_dark')
  })

  it('unwraps standard A2UI envelopes, inline nested children, object-keyed components, and deduplicates child IDs', () => {
    const envelopePayload = [
      {
        surfaceUpdate: {
          surfaceId: 'std-env',
          components: [
            {
              id: 'main',
              component: {
                Card: {
                  title: 'Plan Review',
                  child: 'btn-1',
                  children: [
                    'btn-1',
                    { component: 'Text', text: 'Inline note' },
                  ],
                },
              },
            },
            {
              id: 'btn-1',
              action: { event: { name: 'approve', context: [{ key: 'env', value: { '@path': '/targetEnv' } }] } },
              component: {
                Button: {
                  props: { label: 'Confirm' },
                },
              },
            },
          ],
        },
      },
      {
        dataModelUpdate: {
          surfaceId: 'std-env',
          contents: [
            { key: 'targetEnv', valueString: 'production' },
            { key: 'retries', valueNumber: 3 },
          ],
        },
      },
      {
        beginRendering: {
          surfaceId: 'std-env',
          root: 'main',
        },
      },
    ]

    const surface = parseA2uiPayload(JSON.stringify(envelopePayload))
    expect(surface).not.toBeNull()
    expect(surface!.surfaceId).toBe('std-env')
    expect(surface!.rootId).toBe('main')
    expect(surface!.initialDataModel).toEqual({ targetEnv: 'production', retries: 3 })

    const mainNode = surface!.components.get('main')!
    const childIds = resolveChildIds(mainNode.props)
    expect(childIds).toHaveLength(2)
    expect(childIds[0]).toBe('btn-1')
    expect(surface!.components.get(childIds[1]!)?.component).toBe('Text')

    const btnNode = surface!.components.get('btn-1')!
    expect(btnNode.props.label).toBe('Confirm')
    expect(btnNode.props.action).toBeDefined()
  })

  it('preserves dirty edits in A2uiSurfaceStore while syncing newly streamed initialDataModel keys', () => {
    const store = new A2uiSurfaceStore()
    const key = A2uiSurfaceStore.keyOf('sess-2', 'call-9')

    store.ensureAndSync(key, { theme: 'academic_blue' })
    store.updatePath(key, { theme: 'academic_blue' }, '/theme', 'crimson_red')

    const synced = store.ensureAndSync(key, { theme: 'academic_blue', exportPdf: true })
    expect(synced.dataModel).toEqual({ theme: 'crimson_red', exportPdf: true })
  })

  it('supports native tool/call, PTC dispatch events, paged windows without start state, and durable action replies', () => {
    expect(validateA2uiPayload({ surfaceId: 'bad', components: [] }).ok).toBe(false)

    const nativeSurface = extractRecordedA2uiSurface({
      type: 'tool/call',
      data: {
        callId: 'c-native',
        name: 'render_a2ui',
        arguments: JSON.stringify({ surfaceId: 's-native', components: [{ id: 'r', component: 'Text', text: 'ok' }] }),
      },
    })
    expect(nativeSurface?.callId).toBe('c-native')
    expect(nativeSurface?.surfaceId).toBe('s-native')

    const ptcSurface = extractRecordedA2uiSurface({
      type: 'tool/ptc-dispatch',
      data: {
        subCallId: 'c-ptc',
        name: 'render_a2ui',
        arguments: { surfaceId: 's-ptc', components: [{ id: 'r', component: 'Text', text: 'ptc' }] },
      },
    })
    expect(ptcSurface?.callId).toBe('c-ptc')
    expect(ptcSurface?.surfaceId).toBe('s-ptc')

    const matchEvent = {
      seq: 42,
      time: 1000,
      type: 'tool/call' as const,
      data: {
        turn: 3,
        step: 1,
        callId: 'c-paged',
        name: 'render_a2ui',
        arguments: JSON.stringify({ surfaceId: 's-paged', components: [{ id: 'r', component: 'Text', text: 'paged' }] }),
      },
    }
    const viewNode = a2uiSurfaceDefinition.buildViewNode!({
      key: 'a2ui-surface:c-paged',
      kind: 'a2ui-surface',
      id: 'c-paged',
      start: undefined,
      state: undefined,
      current: new Map(),
      matches: [{
        role: 'update',
        event: matchEvent as never,
        location: { kind: 'unresolved' },
      }],
    }) as ChatNode<'a2ui-surface'> | null
    expect(viewNode).not.toBeNull()
    expect(viewNode?.visibility).toBe('hidden')

    const wire = serializeA2uiActionPayload('s-native', { name: 'submit_form', context: { step: 2 } }, { theme: 'slate_dark' })
    const parsedReply = parseA2uiActionReply(wire)
    expect(parsedReply).toEqual({
      surfaceId: 's-native',
      action: 'submit_form',
      context: { step: 2 },
      dataModel: { theme: 'slate_dark' },
    })

    const recordedReply = extractRecordedA2uiReply({
      type: 'user/message',
      seq: 55,
      data: { content: [{ type: 'text', text: wire }], source: { kind: 'user' } },
    })
    expect(recordedReply?.seq).toBe(55)
    expect(recordedReply?.action).toBe('submit_form')
  })
})
