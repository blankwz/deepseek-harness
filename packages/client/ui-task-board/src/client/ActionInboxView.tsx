/**
 * Interactive "待你处理" (Action Required / Decision Inbox) view for @deepseek-ai/dsh-client-ui-task-board.
 * Supports 4 interactive card kinds: approval, single_select, multi_select, confirm_input.
 * Handles 409 ACTION_ALREADY_RESOLVED gracefully, displays cross-channel IM delivery & close-receipt status,
 * and allows submitting a decision and immediately handing it back to DSH's model session.
 * Zero Unicode emojis; native DSH --dsw-alias-* tokens.
 */

import { useMemo, useState, type ReactNode } from 'react'
import type { ActionCardRecord, ProjectRecord, TaskView } from '../types.ts'
import type { TaskBoardLocaleKey } from './locales.ts'
import styles from './TaskBoardPage.module.css'

export interface ActionInboxViewProps {
  cards: readonly ActionCardRecord[]
  projects: readonly ProjectRecord[]
  fallbackTasks: readonly TaskView[]
  isZh: boolean
  t: Record<TaskBoardLocaleKey, string>
  onRefresh: () => Promise<void>
  onSelectTask: (taskId: string) => void
  onContinueWithDecision: (card: ActionCardRecord, selectedLabels: string[], customNote: string, workspaceId: string | undefined) => void
}

function kindLabel(kind: ActionCardRecord['kind'], isZh: boolean): string {
  if (kind === 'approval') return isZh ? '审批决策' : 'Approval'
  if (kind === 'single_select') return isZh ? '单选决策' : 'Single Select'
  if (kind === 'multi_select') return isZh ? '多选决策' : 'Multi Select'
  return isZh ? '确认输入' : 'Confirm & Input'
}

function urgencyBorderColor(urgency: ActionCardRecord['urgency']): string {
  if (urgency === 'critical') return '#ef4444'
  if (urgency === 'high') return '#f59e0b'
  if (urgency === 'normal') return '#3b82f6'
  return '#64748b'
}

function channelDisplay(channel: string, isZh: boolean): string {
  const map: Record<string, [string, string]> = {
    kanban_ui: ['看板 Web UI', 'Board Web UI'],
    im_feishu: ['飞书 IM', 'Feishu IM'],
    im_dingtalk: ['钉钉 IM', 'DingTalk IM'],
    im_telegram: ['Telegram IM', 'Telegram IM'],
    im_wecom: ['企业微信 IM', 'WeCom IM'],
    im_slack: ['Slack', 'Slack'],
    im_discord: ['Discord', 'Discord'],
    im_webhook: ['Webhook', 'Webhook'],
    feishu: ['飞书', 'Feishu'],
    dingtalk: ['钉钉', 'DingTalk'],
    telegram: ['Telegram', 'Telegram'],
    wecom: ['企业微信', 'WeCom'],
    slack: ['Slack', 'Slack'],
    discord: ['Discord', 'Discord'],
    webhook: ['Webhook', 'Webhook'],
  }
  const hit = map[channel]
  return hit ? (isZh ? hit[0] : hit[1]) : channel
}

function deliveryStatusText(status: 'sent' | 'notified_closed' | 'notified_expired' | 'failed', isZh: boolean): string {
  if (status === 'notified_closed') return isZh ? '已发送结案回执' : 'Closed receipt sent'
  if (status === 'notified_expired') return isZh ? '已发送过期提醒' : 'Expiry notice sent'
  if (status === 'sent') return isZh ? '已推送' : 'Sent'
  return isZh ? '推送失败' : 'Failed'
}

export function ActionInboxView({
  cards,
  projects,
  fallbackTasks,
  isZh,
  t,
  onRefresh,
  onSelectTask,
  onContinueWithDecision,
}: ActionInboxViewProps): ReactNode {
  const [filterStatus, setFilterStatus] = useState<'pending' | 'answered' | 'all'>('pending')
  const [selections, setSelections] = useState<Record<string, string[]>>({})
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [continueMap, setContinueMap] = useState<Record<string, boolean>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [creatingDemo, setCreatingDemo] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const projectMap = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects])

  const pendingCount = useMemo(() => cards.filter(c => c.status === 'pending').length, [cards])
  const answeredCount = useMemo(() => cards.filter(c => c.status !== 'pending').length, [cards])

  const visibleCards = useMemo(() => {
    if (filterStatus === 'pending') return cards.filter(c => c.status === 'pending')
    if (filterStatus === 'answered') return cards.filter(c => c.status !== 'pending')
    return [...cards]
  }, [cards, filterStatus])

  const linkedTaskIds = useMemo(() => new Set(cards.filter(c => c.status === 'pending' && c.taskId).map(c => c.taskId)), [cards])
  const unlinkedFallbackTasks = useMemo(
    () => fallbackTasks.filter(task => !linkedTaskIds.has(task.id)),
    [fallbackTasks, linkedTaskIds],
  )

  const toggleOption = (card: ActionCardRecord, optionId: string) => {
    setSelections((prev) => {
      const current = prev[card.id] ?? []
      if (card.kind === 'multi_select') {
        const exists = current.includes(optionId)
        const next = exists ? current.filter(id => id !== optionId) : [...current, optionId]
        return { ...prev, [card.id]: next }
      }
      return { ...prev, [card.id]: [optionId] }
    })
  }

  const submitDecision = async (card: ActionCardRecord, explicitOptions?: string[]) => {
    if (busyId) return
    const selected = explicitOptions ?? selections[card.id] ?? []
    const note = (notes[card.id] ?? '').trim()

    if (card.kind !== 'confirm_input' && selected.length === 0) {
      setFeedback({ kind: 'error', text: isZh ? '请先至少选择一个选项' : 'Please select at least one option first' })
      return
    }
    if (card.kind === 'confirm_input' && selected.length === 0 && !note) {
      setFeedback({ kind: 'error', text: isZh ? '请填写确认内容或备注' : 'Please enter your response note' })
      return
    }

    setBusyId(card.id)
    setFeedback(null)
    try {
      const res = await fetch(`/api/task-board/actions/${encodeURIComponent(card.id)}/respond`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          selectedOptions: selected,
          customNote: note,
          answeredBy: 'kanban_ui',
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.status === 409 && body.code === 'ACTION_ALREADY_RESOLVED') {
        if (body.details?.status === 'expired') {
          setFeedback({
            kind: 'error',
            text: isZh
              ? `该决策卡 (${card.id}) 已超时过期，无法再提交，已自动同步最新状态。`
              : `Action card ${card.id} has already expired and can no longer be submitted. Synced latest state.`,
          })
        }
        else {
          const winner = typeof body.details?.resolvedBy === 'string'
            ? channelDisplay(body.details.resolvedBy, isZh)
            : (isZh ? '其他渠道' : 'another channel')
          setFeedback({
            kind: 'error',
            text: isZh
              ? `该决策卡 (${card.id}) 已由 ${winner} 抢先处理完成，已自动同步最新状态。`
              : `Action card ${card.id} was already resolved via ${winner}. Synced latest state.`,
          })
        }
        await onRefresh()
        return
      }
      if (!res.ok) {
        throw new Error(body.error || 'Failed to submit decision')
      }

      const selectedLabels = selected.map(id => card.options.find(o => o.id === id)?.label ?? id)
      setFeedback({
        kind: 'success',
        text: isZh
          ? `已处理 ${card.id}${selectedLabels.length > 0 ? `: ${selectedLabels.join(' / ')}` : ''}`
          : `Resolved ${card.id}${selectedLabels.length > 0 ? `: ${selectedLabels.join(' / ')}` : ''}`,
      })
      await onRefresh()

      if (continueMap[card.id]) {
        const proj = projectMap.get(card.projectId)
        onContinueWithDecision(card, selectedLabels, note, proj?.workspaceId || undefined)
      }
    }
    catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    }
    finally {
      setBusyId(null)
    }
  }

  const createDemoActionCard = async () => {
    if (creatingDemo) return
    setCreatingDemo(true)
    setFeedback(null)
    try {
      const res = await fetch('/api/task-board/actions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'multi_select',
          title: isZh ? '选择本次发布需要启用的能力模块' : 'Select modules to enable for this release',
          prompt: isZh
            ? '示例多选决策卡：支持多选、自定义补充说明，以及多渠道 IM 推送与先到先得防重回执。'
            : 'Sample multi-select decision card with custom note and cross-channel IM fan-out.',
          options: [
            { id: 'audit_log', label: isZh ? '开启操作审计日志' : 'Enable Audit Logging', description: isZh ? '记录所有状态流转与审批人' : 'Track all state changes', recommended: true },
            { id: 'im_receipt', label: isZh ? '同步多渠道结案回执' : 'Cross-channel Close Receipt', description: isZh ? '任一渠道处理后通知其他渠道' : 'Notify other channels on resolve', recommended: true },
            { id: 'auto_chain', label: isZh ? '自动串联下游回归测试' : 'Auto-chain Regression Task', description: isZh ? '审批通过后自动生成下游任务' : 'Spawn downstream task on approval' },
          ],
          minSelect: 1,
          maxSelect: 3,
          allowCustomInput: true,
          urgency: 'normal',
          actor: 'kanban_ui',
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Failed to create demo card')
      setFilterStatus('pending')
      setFeedback({
        kind: 'success',
        text: isZh ? `已生成示例决策卡 ${body.card?.id ?? ''}` : `Created sample action card ${body.card?.id ?? ''}`,
      })
      await onRefresh()
    }
    catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    }
    finally {
      setCreatingDemo(false)
    }
  }

  return (
    <div className={styles.inboxList}>
      {/* Filter bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div className={styles.tabs}>
          <button
            type="button"
            className={`${styles.tabBtn} ${filterStatus === 'pending' ? styles.tabBtnActive : ''}`}
            onClick={() => setFilterStatus('pending')}
          >
            {isZh ? `待处理 (${pendingCount})` : `Pending (${pendingCount})`}
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${filterStatus === 'answered' ? styles.tabBtnActive : ''}`}
            onClick={() => setFilterStatus('answered')}
          >
            {isZh ? `已结案 (${answeredCount})` : `Closed (${answeredCount})`}
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${filterStatus === 'all' ? styles.tabBtnActive : ''}`}
            onClick={() => setFilterStatus('all')}
          >
            {isZh ? `全部 (${cards.length})` : `All (${cards.length})`}
          </button>
        </div>

        <button
          type="button"
          disabled={creatingDemo}
          className={`${styles.btn} ${styles.btnSmall}`}
          onClick={() => void createDemoActionCard()}
        >
          {isZh ? '发起测试决策卡' : 'Create Sample Card'}
        </button>
      </div>

      {feedback && (
        <div
          className={`${styles.banner} ${feedback.kind === 'error' ? styles.bannerError : styles.bannerSuccess}`}
          style={{ marginBottom: 0 }}
        >
          {feedback.text}
        </div>
      )}

      {visibleCards.length === 0 && unlinkedFallbackTasks.length === 0 && (
        <div className={styles.emptyColumn}>{t.emptyReview}</div>
      )}

      {visibleCards.map((card) => {
        const proj = projectMap.get(card.projectId)
        const selected = selections[card.id] ?? []
        const note = notes[card.id] ?? ''
        const isPending = card.status === 'pending'
        const isBusy = busyId === card.id

        return (
          <div
            key={card.id}
            className={styles.inboxCard}
            style={{
              borderLeftColor: isPending ? urgencyBorderColor(card.urgency) : '#10b981',
              cursor: 'default',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            {/* Header row */}
            <div className={styles.cardMeta} style={{ alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className={styles.cardId}>{card.id}</span>
                <span className={`${styles.badge} ${styles.badgeReview}`}>{kindLabel(card.kind, isZh)}</span>
                {proj && (
                  <span className={styles.projectPill}>
                    {proj.id === 'proj-global' ? t.globalProject : proj.name}
                  </span>
                )}
                {card.taskId && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnSmall}`}
                    onClick={() => onSelectTask(card.taskId)}
                  >
                    {isZh ? `关联任务 ${card.taskId}` : `Task ${card.taskId}`}
                  </button>
                )}
              </div>
              <span
                className={`${styles.statusBadge} ${
                  isPending
                    ? styles.statusReview
                    : card.status === 'expired'
                      ? styles.statusFailed
                      : styles.statusDone
                }`}
              >
                {isPending
                  ? (isZh ? '待你处理' : 'Pending')
                  : card.status === 'expired'
                    ? (isZh ? '已过期' : 'Expired')
                    : (isZh ? '已处理' : 'Resolved')}
              </span>
            </div>

            {card.expiresAt && isPending && (
              <div style={{ fontSize: 11.5, color: '#d97706' }}>
                {isZh
                  ? `超时截止: ${new Date(card.expiresAt).toLocaleString()}`
                  : `Expires at: ${new Date(card.expiresAt).toLocaleString()}`}
              </div>
            )}

            {/* Title & Prompt */}
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' }}>
                {card.title}
              </div>
              {card.prompt && (
                <div style={{ fontSize: 12.5, color: 'var(--dsw-alias-label-caption)', marginTop: 4, whiteSpace: 'pre-wrap' }}>
                  {card.prompt}
                </div>
              )}
            </div>

            {/* Interactive controls for Pending cards */}
            {isPending && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {card.kind === 'approval' && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {card.options.map((opt) => {
                      const btnStyle = opt.style === 'primary'
                        ? styles.btnPrimary
                        : opt.style === 'danger'
                          ? styles.btnDanger
                          : ''
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isBusy}
                          className={`${styles.btn} ${btnStyle}`}
                          onClick={() => void submitDecision(card, [opt.id])}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                )}

                {(card.kind === 'single_select' || card.kind === 'multi_select') && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {card.kind === 'multi_select' && (
                      <div style={{ fontSize: 11.5, color: 'var(--dsw-alias-label-caption)' }}>
                        {isZh
                          ? `多选（至少选 ${card.minSelect} 项，最多选 ${card.maxSelect} 项，已选 ${selected.length} 项）`
                          : `Multi-select (min ${card.minSelect}, max ${card.maxSelect}, selected ${selected.length})`}
                      </div>
                    )}
                    {card.options.map((opt) => {
                      const active = selected.includes(opt.id)
                      return (
                        <label
                          key={opt.id}
                          className={styles.sectionBox}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 8,
                            cursor: 'pointer',
                            padding: '8px 10px',
                            borderColor: active ? 'var(--dsw-alias-brand-primary)' : undefined,
                          }}
                        >
                          <input
                            type={card.kind === 'multi_select' ? 'checkbox' : 'radio'}
                            name={`action-opt-${card.id}`}
                            checked={active}
                            onChange={() => toggleOption(card, opt.id)}
                            style={{ marginTop: 2 }}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                              {opt.label}
                              {opt.recommended && (
                                <span className={`${styles.badge} ${styles.badgeReady}`} style={{ marginLeft: 6 }}>
                                  {isZh ? '推荐' : 'Recommended'}
                                </span>
                              )}
                            </div>
                            {opt.description && (
                              <div style={{ fontSize: 11.5, color: 'var(--dsw-alias-label-caption)', marginTop: 2 }}>
                                {opt.description}
                              </div>
                            )}
                          </div>
                        </label>
                      )
                    })}
                  </div>
                )}

                {card.allowCustomInput && (
                  <textarea
                    className={styles.textarea}
                    rows={2}
                    placeholder={
                      card.kind === 'confirm_input'
                        ? (isZh ? '请输入你的确认回复或补充指示...' : 'Enter your confirmation response or instructions...')
                        : (isZh ? '可选：填写补充意见或批注...' : 'Optional: add a note or feedback...')
                    }
                    value={note}
                    onChange={e => setNotes(prev => ({ ...prev, [card.id]: e.target.value }))}
                  />
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <label className={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={Boolean(continueMap[card.id])}
                      onChange={e => setContinueMap(prev => ({ ...prev, [card.id]: e.target.checked }))}
                    />
                    <span>{isZh ? '提交后将决策发回对话继续执行' : 'Send decision back to chat to continue'}</span>
                  </label>

                  {card.kind !== 'approval' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      className={`${styles.btn} ${styles.btnPrimary}`}
                      onClick={() => void submitDecision(card, card.kind === 'confirm_input' && card.options.length === 0 ? [] : selected)}
                    >
                      {isZh ? '提交决策' : 'Submit Decision'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Resolution / Expiry summary for Closed cards */}
            {!isPending && (
              <div className={styles.sectionBox} style={{ padding: '8px 10px', fontSize: 12 }}>
                {card.status === 'expired' ? (
                  <div>
                    <strong>{isZh ? '超时过期: ' : 'Expired at: '}</strong>
                    <span>{card.expiresAt ? new Date(card.expiresAt).toLocaleString() : new Date(card.updatedAt).toLocaleString()}</span>
                  </div>
                ) : (
                  <div>
                    <strong>{isZh ? '处理渠道: ' : 'Resolved via: '}</strong>
                    <span>{channelDisplay(card.answeredBy || 'kanban_ui', isZh)}</span>
                    {card.answeredAt && (
                      <span style={{ marginLeft: 8, color: 'var(--dsw-alias-label-caption)' }}>
                        {new Date(card.answeredAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                )}
                {card.selectedOptions.length > 0 && (
                  <div style={{ marginTop: 4 }}>
                    <strong>{isZh ? '已选结果: ' : 'Selected: '}</strong>
                    <span>
                      {card.selectedOptions
                        .map(id => card.options.find(o => o.id === id)?.label ?? id)
                        .join(' / ')}
                    </span>
                  </div>
                )}
                {card.customNote && (
                  <div style={{ marginTop: 4 }}>
                    <strong>{isZh ? '备注: ' : 'Note: '}</strong>
                    <span>{card.customNote}</span>
                  </div>
                )}
              </div>
            )}

            {/* Cross-channel IM deliveries strip */}
            {card.imDeliveries.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
                <span style={{ color: 'var(--dsw-alias-label-caption)' }}>
                  {isZh ? 'IM 推送记录:' : 'IM Deliveries:'}
                </span>
                {card.imDeliveries.map((d, idx) => (
                  <span
                    key={`${d.targetId}-${idx}`}
                    className={`${styles.badge} ${d.status === 'failed' ? styles.statusFailed : d.status === 'notified_closed' ? styles.badgeReady : styles.badgeSource}`}
                  >
                    {`${d.label || channelDisplay(d.channel, isZh)} · ${deliveryStatusText(d.status, isZh)}`}
                  </span>
                ))}
              </div>
            )}
          </div>
        )
      })}

      {/* Fallback section for legacy review/failed tasks without an active Action Card */}
      {filterStatus === 'pending' && unlinkedFallbackTasks.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
          <div className={styles.sectionTitle}>
            {isZh ? '其他待审核 / 失败任务（点击打开详情抽屉）' : 'Other Review / Failed Tasks'}
          </div>
          {unlinkedFallbackTasks.map(task => (
            <div
              key={task.id}
              onClick={() => onSelectTask(task.id)}
              className={styles.inboxCard}
              style={{ borderLeftColor: task.status === 'failed' ? '#ef4444' : '#f59e0b' }}
            >
              <div className={styles.cardMeta}>
                <span className={styles.cardId}>{`${task.id} · ${task.title}`}</span>
                <span>{task.status.toUpperCase()}</span>
              </div>
              {task.resultSummary && <div style={{ fontSize: 12, marginTop: 4 }}>{task.resultSummary}</div>}
              {task.lastError && <div style={{ fontSize: 12, color: '#dc2626', marginTop: 4 }}>{task.lastError}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
