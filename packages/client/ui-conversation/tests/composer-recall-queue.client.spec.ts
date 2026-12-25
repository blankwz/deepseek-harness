import { describe, expect, it } from 'vitest'
import {
  buildForkedConversationPlan,
  ComposerMessageRecall,
  QueuedMessageController,
} from '../src/client/input/composer-recall-queue.ts'

describe('composer-recall-queue', () => {
  it('navigates submitted prompt history with Up/Down while preserving unsent draft', () => {
    const recall = new ComposerMessageRecall(10)
    recall.record('first prompt')
    recall.record('second prompt')
    recall.record('second prompt') // consecutive duplicate ignored
    expect(recall.history()).toEqual(['first prompt', 'second prompt'])

    expect(recall.recallPrevious('unsent draft')).toBe('second prompt')
    expect(recall.recallPrevious('ignored')).toBe('first prompt')
    expect(recall.recallPrevious('ignored')).toBe('first prompt')
    expect(recall.recallNext()).toBe('second prompt')
    expect(recall.recallNext()).toBe('unsent draft')
    expect(recall.recallNext()).toBeUndefined()
  })

  it('dispatches follow-up messages according to queue, merge, and interrupt policies', () => {
    const controller = new QueuedMessageController()

    expect(controller.submit('idle msg', false)).toMatchObject({ action: 'send_now', payload: 'idle msg' })

    expect(controller.submit('follow 1', true, { policy: 'queue', steerForceInterrupt: false }))
      .toMatchObject({ action: 'enqueue', queueLength: 1 })
    expect(controller.submit('follow 2', true, { policy: 'merge', steerForceInterrupt: false }))
      .toMatchObject({ action: 'merged', payload: 'follow 1\n\nfollow 2', queueLength: 1 })

    expect(controller.shiftNext()?.text).toBe('follow 1\n\nfollow 2')
    expect(controller.list()).toHaveLength(0)

    controller.submit('queued before interrupt', true, { policy: 'queue', steerForceInterrupt: false })
    const interrupted = controller.submit('stop now', true, { policy: 'queue', steerForceInterrupt: true })
    expect(interrupted).toMatchObject({
      action: 'interrupt_and_send',
      payload: 'stop now',
      forceInterrupt: true,
      queueLength: 0,
    })
  })

  it('builds a clean conversation fork plan from any turn index', () => {
    const plan = buildForkedConversationPlan({
      sourceSessionId: 'sess-main',
      branchFromTurn: 4,
      sourceTitle: 'Refactor Auth',
      overrideModelId: 'gpt-5.4',
      seedPrompt: 'Try OAuth PKCE instead',
    })
    expect(plan.title).toBe('Refactor Auth (Fork #4)')
    expect(plan.branchFromTurn).toBe(4)
    expect(plan.overrideModelId).toBe('gpt-5.4')
  })
})
