/**
 * HOC layer on `conversation.chat.markdown.fence` for shell/command fences:
 * adds quick "Add to Runner" and "Run in Terminal" actions directly below command code blocks.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type {
  HocShare,
  InjectFace,
  PropsLocale,
  PropsRuntime,
  SlotMap,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { inferTaskFromCommand } from '../shared/quickbash.ts'
import type { RunnerController } from './runner-controller.ts'
import type { NS } from './locales.ts'
import { IconCheck, IconPlus, IconTerminal } from './icons.tsx'
import css from './ShellFenceLayer.module.css'

export interface ShellFenceInjected {
  readonly sessionId: SessionId
  readonly controller: RunnerController
}

export type ShellFenceLayerProps = PropsRuntime<'conversation.chat.markdown.fence'>
  & HocShare<SlotMap['conversation.chat.markdown.fence']>
  & PropsLocale<typeof NS>
  & InjectFace<ShellFenceInjected>

export function ShellFenceLayer({
  code,
  streaming,
  children,
  sessionId,
  controller,
  t,
}: ShellFenceLayerProps): ReactNode {
  const [status, setStatus] = useState<'idle' | 'saving' | 'added'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [cwd, setCwd] = useState<string | undefined>(() => controller.getCwd(sessionId))

  useEffect(() => {
    const sync = (): void => {
      const next = controller.getCwd(sessionId)
      setCwd(prev => (prev === next ? prev : next))
    }
    sync()
    return controller.subscribeSessions(sync)
  }, [controller, sessionId])

  const trimmed = code.trim()
  const inferred = useMemo(() => (trimmed ? inferTaskFromCommand(trimmed) : null), [trimmed])

  const handleAddToRunner = useCallback(async () => {
    if (!cwd || !inferred || !inferred.command) return
    setStatus('saving')
    setError(null)
    try {
      await controller.addTask(cwd, inferred)
      setStatus('added')
    }
    catch (err) {
      setStatus('idle')
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [cwd, inferred, controller])

  const handleRunInTerminal = useCallback(async () => {
    if (!inferred || !inferred.command) return
    setError(null)
    const deterministicKey = `${sessionId}::fence::${inferred.command}`
    try {
      await controller.runTaskInTerminal(
        sessionId,
        {
          id: deterministicKey,
          name: inferred.name,
          stage: inferred.stage,
          command: inferred.command,
        },
        deterministicKey,
      )
    }
    catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [inferred, controller, sessionId])

  if (streaming || !inferred || !inferred.command || !cwd) {
    return children
  }

  return (
    <div className={css.wrapper}>
      {children}
      <div className={css.bar}>
        {error && <span className={css.error}>{error}</span>}
        {status === 'added'
          ? (
            <>
              <span className={`${css.actionBtn} ${css.added}`}>
                <IconCheck size={12} />
                {t('fence.added')}
              </span>
              <button
                type="button"
                className={css.actionBtn}
                onClick={() => controller.openRunnerTab(sessionId)}
              >
                {t('fence.openRunner')}
              </button>
            </>
          )
          : (
            <button
              type="button"
              className={css.actionBtn}
              disabled={status === 'saving'}
              onClick={() => { void handleAddToRunner() }}
            >
              <IconPlus size={12} />
              {t('fence.addToRunner')}
            </button>
          )}
        <button
          type="button"
          className={css.actionBtn}
          onClick={() => { void handleRunInTerminal() }}
        >
          <IconTerminal size={12} />
          {t('fence.runInTerminal')}
        </button>
      </div>
    </div>
  )
}
