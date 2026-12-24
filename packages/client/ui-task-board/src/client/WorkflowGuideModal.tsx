/**
 * Interactive visual Workflow Guide modal for @deepseek-ai/dsh-client-ui-task-board.
 * Explains multi-channel intake (Chat / IM / GitHub / MCP / Webhooks), project binding,
 * Model/Bot claiming, external MCP access, DAG & Auto-Retry, Review Gate, Chaining,
 * and GitHub Issue writeback with an animated SVG flow diagram and zero Unicode emojis.
 */

import { useEffect, useState, type ReactNode } from 'react'
import type { TaskBoardLocaleKey } from './locales.ts'
import styles from './TaskBoardPage.module.css'

export interface WorkflowGuideModalProps {
  open: boolean
  isZh: boolean
  t: Record<TaskBoardLocaleKey, string>
  onClose: () => void
}

interface StageSpec {
  readonly id: number
  readonly tag: string
  readonly title: string
  readonly summary: string
  readonly bullets: readonly string[]
  readonly exampleLabel: string
  readonly exampleCode: string
  readonly accent: string
}

function CloseIcon(): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3 3L11 11M11 3L3 11" />
    </svg>
  )
}

export function WorkflowGuideModal({ open, isZh, t, onClose }: WorkflowGuideModalProps): ReactNode {
  const [activeStage, setActiveStage] = useState<number>(0)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const stages: readonly StageSpec[] = isZh
    ? [
      {
        id: 0,
        tag: 'STEP 01',
        title: '多渠道自动进件 + 项目/全局归属',
        summary: '支持对话、看板快速输入、GitHub Issues、IM 群消息、Sentry/Linear/Jira Webhook 及外部 MCP 自动入站，全部带来源徽章与去重。',
        bullets: [
          'DSH 对话自动分流：过滤“打个包”等噪声；“继续吧”追附原任务；显式提及 T-NNN 直接绑定不重复建卡。',
          '项目归属灵活：输入栏可点「添加项目」绑定本地目录（自动探测 git remote），不选则默认归入「全局」。',
          '多渠道入站：在「接入设置」一键通过本地 gh 拉取 GitHub Issues，或接入飞书/钉钉/Telegram/Sentry/Linear Webhook（按 source_ref 幂等去重）。',
        ],
        exampleLabel: '多渠道入站示例',
        exampleCode: 'Sentry 告警 / GitHub #42 / 飞书消息 -> 自动建卡并标记来源徽章与直达链接',
        accent: '#3b82f6',
      },
      {
        id: 1,
        tag: 'STEP 02',
        title: '模型/Bot 认领 + 外部 MCP 双向协同',
        summary: '卡片底部点击负责人即可选 DSH 模型或 Bot 自动接管，同时开放标准 HTTP MCP 端点供外部 AI 客户端协同操作。',
        bullets: [
          '点击卡片负责人胶囊弹出「模型 / Bot」双标签面板（防裁切视口定位），选完自动派发至目标项目文件夹的 DSH 会话。',
          '对外 MCP 服务（POST /api/task-board/mcp + Bearer Token）：Claude Code、Cursor、mcp-server-box 均可远程查询、建卡、认领和推进状态。',
          '多个后台 Agent 可通过 task_board_claim_next 原子抢占最高优先级的 Ready 任务。',
        ],
        exampleLabel: '协同执行示例',
        exampleCode: '点击负责人选 deepseek-reasoner / Cordis，或外部 Cursor 通过 MCP 领取 T-015',
        accent: '#8b5cf6',
      },
      {
        id: 2,
        tag: 'STEP 03',
        title: '多项目聚焦视图 + DAG 门禁与自动重试',
        summary: '看板默认汇总全部项目，默认隐藏「失败」和「已完成」保持清爽，并由 SQLite 事务强约束依赖与重试。',
        bullets: [
          '双维度筛选：支持按「全部项目 / 全局 / 指定项目」和「来源渠道」快速筛选；卡片清晰展示项目名、来源、状态与处理人。',
          '默认聚焦 3 列（待办 / 进行中 / 待审核），工具栏一键切换显示/隐藏「失败」与「已完成」列。',
          'DAG 依赖阻塞守卫 + Auto-Retry：前置未完成自动锁定，执行报错未达上限自动写日志并退回待办重来。',
        ],
        exampleLabel: '自动重试与聚焦',
        exampleCode: '进行中 -> 报错(1/2) 自动回退待办 -> 重试耗尽才进「失败」列告警',
        accent: '#f59e0b',
      },
      {
        id: 3,
        tag: 'STEP 04',
        title: '《待你处理》决策中心 + IM 防重回执 + 串联闭环',
        summary: '审批、单选、多选与失败恢复自动汇入《待你处理》并推送至多渠道 IM；任一渠道抢先处理后，其余渠道自动防重（409）并收到结案回执。',
        bullets: [
          '4 种交互卡片：支持审批（approval）、单选（single_select）、多选（multi_select）与确认输入（confirm_input）；提交后可一键把决策发回 DSH 对话继续执行。',
          '跨渠道先到先得防重：多渠道 IM 同时收到卡片后，先点者成功落库，后点者自动拦截（HTTP 409 ACTION_ALREADY_RESOLVED），并按开关向其他渠道发送「已处理」结案回执。',
          '自动流转与闭环：任务进待审核/失败自动建卡；审批通过后自动进入「已完成」、派生下游串联任务，并支持调用 gh 自动回写关闭 GitHub Issue。',
        ],
        exampleLabel: '多渠道审批与闭环',
        exampleCode: 'T-012 进待审核 -> 生成 A-001 推送飞书+钉钉 -> 飞书同意 -> 钉钉收到结案回执 + 自动关闭 GitHub #42 + 派生 T-013',
        accent: '#10b981',
      },
    ]
    : [
      {
        id: 0,
        tag: 'STEP 01',
        title: 'Multi-Channel Intake + Project/Global Binding',
        summary: 'Ingest tasks automatically from DSH Chat, Quick Bar, GitHub Issues, IM bots, Sentry/Linear/Jira webhooks, and external MCP with source badges and deduplication.',
        bullets: [
          'Chat auto-routing filters build noise, appends short continuations, and binds explicit T-NNN references without duplicates.',
          'Flexible project scope: pick or add a local folder (auto-detects git remote), or leave blank for Global.',
          'Pull open GitHub Issues via local gh CLI or receive IM/Sentry/Linear webhooks deduplicated by source_ref.',
        ],
        exampleLabel: 'Multi-Channel Example',
        exampleCode: 'Sentry Alert / GitHub #42 / Telegram -> Auto-creates card with clickable source badge',
        accent: '#3b82f6',
      },
      {
        id: 1,
        tag: 'STEP 02',
        title: 'Model/Bot Claiming + External MCP Access',
        summary: 'Click any Assignee pill to dispatch to a DSH Model or Bot in the target project folder, or let external AI clients collaborate via MCP.',
        bullets: [
          'Viewport-aware Assignee Popover lists live DSH Models and Agent Presets / Bots and dispatches directly into the project workspace.',
          'External HTTP MCP endpoint (POST /api/task-board/mcp + Bearer Token) lets Claude Code, Cursor, or mcp-server-box manage tasks remotely.',
          'Agents can atomically claim top-priority Ready tasks via task_board_claim_next.',
        ],
        exampleLabel: 'Collaboration Example',
        exampleCode: 'Assign deepseek-reasoner / Cordis in UI, or claim T-015 remotely from Cursor via MCP',
        accent: '#8b5cf6',
      },
      {
        id: 2,
        tag: 'STEP 03',
        title: 'All-Project View + DAG Gating & Auto-Retry',
        summary: 'Lists all projects by default with Failed/Done hidden until toggled, backed by transactional SQLite DAG & Auto-Retry guards.',
        bullets: [
          'Filter by Project and Source; every card displays project name, source badge, status, and clickable assignee.',
          'Focuses on 3 active columns (Todo / Doing / Review) by default; toggle Failed and Done columns with one click.',
          'DAG gating blocks incomplete dependencies; Auto-Retry logs errors and returns to Todo until maxRetries is exhausted.',
        ],
        exampleLabel: 'Auto-Retry Flow',
        exampleCode: 'Doing -> Error (1/2) -> Logged & Returned to Todo -> Exhausted -> Failed Alert',
        accent: '#f59e0b',
      },
      {
        id: 3,
        tag: 'STEP 04',
        title: 'Action Required Hub + IM Dedupe + Chaining',
        summary: 'Approvals, single/multi-select decisions, and failed alerts route into Action Required & IM channels with atomic First-Win 409 deduplication and close receipts.',
        bullets: [
          '4 interactive card types (approval, single_select, multi_select, confirm_input) with optional one-click handoff back to DSH chat.',
          'Cross-channel First-Win protection: the first responding channel wins atomically; late channels get HTTP 409 ACTION_ALREADY_RESOLVED and optional resolved receipts.',
          'Auto-closure: approving moves tasks to Done, spawns chained downstream tasks, and optionally closes linked GitHub Issues via gh CLI.',
        ],
        exampleLabel: 'Cross-Channel Closure',
        exampleCode: 'T-012 -> Card A-001 pushed to Feishu+DingTalk -> Feishu approves -> DingTalk gets close receipt + GitHub #42 closed + T-013 spawned',
        accent: '#10b981',
      },
    ]

  const current = stages[activeStage] ?? stages[0]
  if (!current) return null

  return (
    <div
      className={styles.backdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className={styles.guideModal}>
        <div className={styles.modalHeader}>
          <div>
            <h2 className={styles.modalTitle}>{t.guideTitle}</h2>
            <div className={styles.subtitle}>{t.guideSubtitle}</div>
          </div>
          <button type="button" className={styles.iconCloseBtn} onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <div className={styles.modalBody}>
          {/* Animated Interactive SVG Pipeline Diagram */}
          <div className={styles.guideDiagramWrap}>
            <svg viewBox="0 0 760 176" className={styles.guideSvg} role="img" aria-label={t.guideTitle}>
              <defs>
                <marker id="tb-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="currentColor" opacity="0.6" />
                </marker>
              </defs>

              {/* Animated main forward connectors */}
              <line x1="168" y1="62" x2="206" y2="62" className={styles.guideFlowLine} markerEnd="url(#tb-arrow)" />
              <line x1="358" y1="62" x2="396" y2="62" className={styles.guideFlowLine} markerEnd="url(#tb-arrow)" />
              <line x1="548" y1="62" x2="586" y2="62" className={styles.guideFlowLine} markerEnd="url(#tb-arrow)" />

              {/* Auto-Retry feedback loop */}
              <path
                d="M 472 104 C 472 142, 282 142, 282 104"
                fill="none"
                stroke="#f59e0b"
                strokeWidth="1.6"
                strokeDasharray="4 4"
                className={styles.guideLoopLine}
                markerEnd="url(#tb-arrow)"
              />
              <text x="377" y="148" textAnchor="middle" fontSize="10.5" fill="#d97706" fontWeight="500">
                {isZh ? '失败自动重试 (Auto-Retry)' : 'Auto-Retry Loop'}
              </text>

              {/* Task Chaining + GitHub Writeback loop */}
              <path
                d="M 664 104 C 664 162, 92 162, 92 104"
                fill="none"
                stroke="#10b981"
                strokeWidth="1.4"
                strokeDasharray="3 4"
                opacity="0.72"
                markerEnd="url(#tb-arrow)"
              />
              <text x="580" y="166" textAnchor="middle" fontSize="10" fill="#059669" fontWeight="500">
                {isZh ? 'IM 结案回执 + 下游串联 + GitHub 回写' : 'IM Close Receipt + Auto-Chain + GitHub Close'}
              </text>

              {/* 4 Interactive Stage Nodes */}
              {stages.map((st, idx) => {
                const x = 16 + idx * 190
                const isActive = activeStage === idx
                return (
                  <g
                    key={st.id}
                    transform={`translate(${x}, 20)`}
                    onClick={() => setActiveStage(idx)}
                    style={{ cursor: 'pointer' }}
                  >
                    <rect
                      x="0"
                      y="0"
                      width="152"
                      height="84"
                      rx="10"
                      fill="var(--dsw-alias-bg-layer-1)"
                      stroke={isActive ? st.accent : 'var(--dsw-alias-border-l3)'}
                      strokeWidth={isActive ? '2.2' : '1.2'}
                    />
                    <rect x="0" y="0" width="152" height="5" rx="3" fill={st.accent} opacity={isActive ? 1 : 0.45} />
                    <text x="12" y="24" fontSize="10" fontWeight="700" fill={st.accent}>
                      {st.tag}
                    </text>
                    <text x="12" y="45" fontSize="12" fontWeight="600" fill="var(--dsw-alias-label-primary)">
                      {idx === 0
                        ? (isZh ? '1. 多渠道自动进件' : '1. Multi-Source In')
                        : idx === 1
                          ? (isZh ? '2. 模型/Bot 与 MCP' : '2. Model/Bot & MCP')
                          : idx === 2
                            ? (isZh ? '3. DAG + 重试聚焦' : '3. DAG & Retry')
                            : (isZh ? '4. 审核 / 串联 / 回写' : '4. Review & Sync')}
                    </text>
                    <text x="12" y="66" fontSize="10" fill="var(--dsw-alias-label-caption)">
                      {idx === 0
                        ? (isZh ? '对话 · IM · GitHub · 告警' : 'Chat · IM · GitHub · Hook')
                        : idx === 1
                          ? (isZh ? '切模型 · 外部 MCP 协同' : 'Pick Model · External MCP')
                          : idx === 2
                            ? (isZh ? '全项目筛选 · 阻塞守卫' : 'All Projects · Gating')
                            : (isZh ? '自动串联 · 关闭 Issue' : 'Chain · Close Issue')}
                    </text>
                  </g>
                )
              })}
            </svg>
          </div>

          {/* Clickable Stage Selector Pills */}
          <div className={styles.guideStepPills}>
            {stages.map((st, idx) => (
              <button
                key={st.id}
                type="button"
                className={`${styles.guideStepPill} ${activeStage === idx ? styles.guideStepPillActive : ''}`}
                style={activeStage === idx ? { borderColor: st.accent } : undefined}
                onClick={() => setActiveStage(idx)}
              >
                <span className={styles.guideStepTag} style={{ color: st.accent }}>{st.tag}</span>
                <span>{st.title.split('+')[0]?.trim() ?? st.title}</span>
              </button>
            ))}
          </div>

          {/* Active Stage Deep-Dive Card */}
          <div className={styles.guideDetailCard} style={{ borderLeftColor: current.accent }}>
            <div className={styles.guideDetailTitle}>{current.title}</div>
            <div className={styles.guideDetailSummary}>{current.summary}</div>
            <ul className={styles.guideBulletList}>
              {current.bullets.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
            <div className={styles.guideExampleBox}>
              <span className={styles.guideExampleLabel}>{current.exampleLabel}</span>
              <code className={styles.guideExampleCode}>{current.exampleCode}</code>
            </div>
          </div>

          {/* Human-in-the-loop summary bar */}
          <div className={styles.guideRuleStrip}>
            <strong>{isZh ? '核心原则：' : 'Core Principle: '}</strong>
            <span>
              {isZh
                ? '无论任务来自对话、GitHub、IM 还是外部 MCP，建卡、归类、执行与重试全由模型自动跑完；看板默认隐藏失败/已完成列，只有「待审核」或重试耗尽的「失败」任务才需要你介入。'
                : 'Whether tasks arrive via Chat, GitHub, IM, or external MCP, intake, classification, execution, and retries run automatically; Failed and Done columns stay hidden by default until needed.'}
            </span>
          </div>
        </div>

        <div className={styles.modalFooter}>
          <div style={{ marginRight: 'auto', display: 'flex', gap: 6 }}>
            <button
              type="button"
              disabled={activeStage === 0}
              className={styles.btn}
              onClick={() => setActiveStage(s => Math.max(0, s - 1))}
            >
              {t.guidePrev}
            </button>
            <button
              type="button"
              disabled={activeStage === stages.length - 1}
              className={styles.btn}
              onClick={() => setActiveStage(s => Math.min(stages.length - 1, s + 1))}
            >
              {t.guideNext}
            </button>
          </div>
          <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={onClose}>
            {t.guideGotIt}
          </button>
        </div>
      </div>
    </div>
  )
}
