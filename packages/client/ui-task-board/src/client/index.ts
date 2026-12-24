/**
 * Browser half for @deepseek-ai/dsh-client-ui-task-board.
 * Registers the "Task Board" entry in DSH's left sidebar (`sidebar.panellist`)
 * and mounts the interactive Kanban / DAG / Review Inbox panel in DSH's `main` slot.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ActionCardRecord, TaskView } from '../types.ts'
import { en, zh, type TaskBoardLocaleKey } from './locales.ts'
import { TaskBoardIcon } from './TaskBoardIcon.tsx'
import { TaskBoardPage } from './TaskBoardPage.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    taskBoard: TaskBoardLocaleKey
  }
}

export const NS = 'taskBoard'
export const PANEL_ID = 'task-board' as MainPanelId

export const inject = ['slots', 'locale', 'layout', 'theme']

function buildDispatchPrompt(task: TaskView, isZh: boolean): string {
  const lines: string[] = isZh
    ? [
      `请执行任务看板中的任务 ${task.id}: ${task.title}`,
      `优先级: ${task.priority} | 类型: ${task.taskType}`,
    ]
    : [
      `Please execute Task Board item ${task.id}: ${task.title}`,
      `Priority: ${task.priority} | Type: ${task.taskType}`,
    ]

  if (task.assigneeType !== 'unassigned' && (task.assigneeLabel || task.assigneeId)) {
    const roleLabel = task.assigneeType === 'model'
      ? (isZh ? '指定模型' : 'Assigned Model')
      : (isZh ? '指定 Bot' : 'Assigned Bot')
    const idSuffix = task.assigneeId && task.assigneeId !== task.assigneeLabel ? ` (${task.assigneeId})` : ''
    lines.push(`${roleLabel}: ${task.assigneeLabel || task.assigneeId}${idSuffix}`)
  }

  if (task.description.trim()) {
    lines.push('', isZh ? '任务说明:' : 'Description:', task.description.trim())
  }
  if (task.acceptanceCriteria.trim()) {
    lines.push('', isZh ? '验收标准:' : 'Acceptance Criteria:', task.acceptanceCriteria.trim())
  }
  if (task.verificationCommand.trim()) {
    lines.push('', `${isZh ? '验证命令' : 'Verification Command'}: \`${task.verificationCommand.trim()}\``)
  }
  if (task.lastError.trim()) {
    lines.push('', `${isZh ? '上次失败原因（请避免重复踩坑）' : 'Previous Failure (avoid repeating)'}: ${task.lastError.trim()}`)
  }
  if (task.reviewNote.trim()) {
    lines.push('', `${isZh ? '审核意见' : 'Review Feedback'}: ${task.reviewNote.trim()}`)
  }

  lines.push(
    '',
    isZh
      ? `执行完成后请调用 task_board_complete(task_id="${task.id}", summary="...") 汇报结果；若失败请调用 task_board_fail(task_id="${task.id}", error="...")。`
      : `When finished, call task_board_complete(task_id="${task.id}", summary="..."); if blocked or failed, call task_board_fail(task_id="${task.id}", error="...").`,
  )
  return lines.join('\n')
}

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-task-board: dictionaries')
  const t = ctx.locale.bind(NS)

  const dispatchTaskToSession = (task: TaskView, workspaceId: string | undefined, isZh: boolean): void => {
    const prompt = buildDispatchPrompt(task, isZh)
    const ws = ctx.get('uiWorkspace')
    if (ws && typeof ws.startSession === 'function') {
      ws.startSession((workspaceId || undefined) as never, { prompt, whenDraftExists: 'append' })
    }
    ctx.layout.selectPanel(null)
  }

  const continueWithDecision = (
    card: ActionCardRecord,
    selectedLabels: string[],
    customNote: string,
    workspaceId: string | undefined,
    isZh: boolean,
  ): void => {
    const lines = isZh
      ? [
        `我已处理决策卡 ${card.id}: ${card.title}`,
        card.taskId ? `关联任务: ${card.taskId}` : '',
        selectedLabels.length > 0 ? `我的选择: ${selectedLabels.join(' / ')}` : '',
        customNote ? `补充说明: ${customNote}` : '',
        '请基于上述决策继续推进后续工作。',
      ]
      : [
        `I have resolved Action Card ${card.id}: ${card.title}`,
        card.taskId ? `Linked Task: ${card.taskId}` : '',
        selectedLabels.length > 0 ? `Selected: ${selectedLabels.join(' / ')}` : '',
        customNote ? `Note: ${customNote}` : '',
        'Please proceed based on this decision.',
      ]
    const prompt = lines.filter(Boolean).join('\n')
    const ws = ctx.get('uiWorkspace')
    if (ws && typeof ws.startSession === 'function') {
      ws.startSession((workspaceId || undefined) as never, { prompt, whenDraftExists: 'append' })
    }
    ctx.layout.selectPanel(null)
  }

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: () => ({
      returnToDsh: () => {
        ctx.layout.selectPanel(null)
      },
      onDispatchTask: dispatchTaskToSession,
      onContinueWithDecision: continueWithDecision,
      getLocaleLanguage: () => ctx.locale.getSnapshot().active,
    }),
  }, TaskBoardPage))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 24,
    label: () => t('panel'),
    locale: NS,
  }, TaskBoardIcon))
}
