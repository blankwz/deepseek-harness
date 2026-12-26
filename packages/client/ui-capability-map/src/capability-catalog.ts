/**
 * Authoritative Capability Tech-Tree catalog for DSH.
 *
 * Taxonomy is distilled from mainstream GitHub 2025-2026 multi-agent control
 * and orchestration platforms (LangGraph, CrewAI, AutoGen, Dify, Mastra,
 * OpenHands, Kepler, Orca, Emdash, AstrBot, Manus, Mem0, E2B, LangSmith,
 * OWASP Agentic Security).
 *
 * Constitutional rule (AGENTS.md / SEEFLOW_DSH_VISION.md):
 * Whenever a new capability or plugin is added to DSH, classify it into one of
 * the 8 domains below, register or light up its node, mark its origin
 * ('official' | 'custom' | 'community' | 'planned'), bind its exact plugin
 * bundle/item matchers and jump target, and keep this catalog synchronized.
 */

export type CapabilityDomainId =
  | 'orchestration'
  | 'execution'
  | 'ui_interaction'
  | 'deliverables'
  | 'channels_bots'
  | 'tasks_governance'
  | 'knowledge_skills'
  | 'observability_security'

export type CapabilityTier = 1 | 2 | 3

export type CapabilityStatus = 'active' | 'disabled' | 'missing'

export type CapabilityOrigin = 'official' | 'custom' | 'community' | 'planned'

export type DisabledReason = 'loader-disabled' | 'preset-disabled' | 'profile-disabled' | 'repo-unmounted'

export type CapabilityJumpTarget =
  | {
    readonly kind: 'panel'
    readonly panelId: string | null
    readonly labelZh: string
    readonly labelEn: string
  }
  | {
    readonly kind: 'plugin-bundle'
    readonly packageName: string
    readonly labelZh: string
    readonly labelEn: string
  }
  | {
    readonly kind: 'plugin-item'
    readonly itemId: string
    readonly labelZh: string
    readonly labelEn: string
  }
  | {
    readonly kind: 'plugin-list'
    readonly labelZh: string
    readonly labelEn: string
  }
  | {
    readonly kind: 'right-sidebar-tab'
    readonly tabKind: string
    readonly labelZh: string
    readonly labelEn: string
  }
  | {
    readonly kind: 'chat-prompt'
    readonly promptZh: string
    readonly promptEn: string
    readonly labelZh: string
    readonly labelEn: string
  }

export interface CapabilityDomainDef {
  readonly id: CapabilityDomainId
  readonly order: number
  readonly nameZh: string
  readonly nameEn: string
  readonly subtitleZh: string
  readonly subtitleEn: string
  readonly accent: string
  readonly benchmarkPlatforms: readonly string[]
}

export interface CapabilityNodeDef {
  readonly id: string
  readonly domainId: CapabilityDomainId
  readonly tier: CapabilityTier
  /** Origin source classification: DSH official vs fork custom vs community third-party vs planned gap. */
  readonly origin: CapabilityOrigin
  readonly titleZh: string
  readonly titleEn: string
  readonly summaryZh: string
  readonly summaryEn: string
  /** Cordis module names, entry ids, or package name substrings that light up this capability. */
  readonly pluginMatchers: readonly string[]
  /** Exact npm bundle name in DSH Plugin Manager (for direct openBundle navigation). */
  readonly pluginBundleName?: string
  /** Exact official plugins.item id in DSH Plugin Manager (for direct openItem navigation). */
  readonly pluginItemId?: string
  /** Human-readable primary plugin labels shown on the card. */
  readonly displayPlugins: readonly string[]
  /** Upstream prerequisite capability node ids within the tech tree. */
  readonly requires?: readonly string[]
  /** Benchmark platforms on GitHub providing comparable control-plane capabilities. */
  readonly benchmarkRefs: readonly string[]
  /** One-click navigation target inside DSH. */
  readonly jumpTarget: CapabilityJumpTarget
}

export interface MatchedPluginRuntime {
  readonly id: string
  readonly moduleName: string
  readonly source: 'loader' | 'preset' | 'profile-bundle'
  readonly enabled: boolean
  readonly active: boolean
  readonly presetId?: string
}

export interface EvaluatedCapabilityNode extends CapabilityNodeDef {
  readonly status: CapabilityStatus
  readonly matchedPlugins: readonly MatchedPluginRuntime[]
  readonly disabledReason?: DisabledReason
  readonly repoPackages?: readonly { readonly name: string; readonly path: string }[]
  readonly autoDiscovered?: boolean
}

export interface CapabilityMapSnapshot {
  readonly generatedAt: string
  readonly domains: readonly CapabilityDomainDef[]
  readonly nodes: readonly EvaluatedCapabilityNode[]
  readonly summary: {
    readonly totalNodes: number
    readonly activeNodes: number
    readonly disabledNodes: number
    readonly missingNodes: number
    readonly officialNodes: number
    readonly customNodes: number
    readonly communityNodes: number
    readonly activeLoaderCount: number
    readonly activePresetRowCount: number
    readonly installedProfileBundles: readonly string[]
    readonly loadedSkillCount: number
  }
}

export const CAPABILITY_DOMAINS: readonly CapabilityDomainDef[] = [
  {
    id: 'orchestration',
    order: 1,
    nameZh: '编排与多 Agent 协作',
    nameEn: 'Orchestration & Multi-Agent',
    subtitleZh: '循环图编排、子 Agent 派生、角色团队、A2A 互联与断点续跑',
    subtitleEn: 'Graph orchestration, subagent delegation, role teams, A2A, and durable runs',
    accent: '#2563eb',
    benchmarkPlatforms: ['LangGraph', 'CrewAI', 'AutoGen', 'Dify', 'Google ADK'],
  },
  {
    id: 'execution',
    order: 2,
    nameZh: '电脑操控与环境执行',
    nameEn: 'Computer Use & Execution',
    subtitleZh: 'Shell、项目运行器、桌面 Harness、CUA、浏览器与云端 MicroVM 沙箱',
    subtitleEn: 'Shell, runner, desktop harness, CUA, browser control, and cloud microVMs',
    accent: '#0891b2',
    benchmarkPlatforms: ['OpenHands', 'E2B', 'Orca', 'Claude CUA'],
  },
  {
    id: 'ui_interaction',
    order: 3,
    nameZh: '交互与生成式 UI',
    nameEn: 'Generative UI & HITL',
    subtitleZh: '多栏对话工作台、人机审批、A2UI、语音多模态、LiveShare 与媒体创作',
    subtitleEn: 'Dock workspace, HITL approvals, A2UI surfaces, voice, LiveShare, and media',
    accent: '#7c3aed',
    benchmarkPlatforms: ['A2UI', 'CopilotKit', 'LobeChat', 'Vercel AI SDK'],
  },
  {
    id: 'deliverables',
    order: 4,
    nameZh: '文档与产物输出',
    nameEn: 'Deliverables & Office Output',
    subtitleZh: 'PPT 双引擎、Word/Excel/PDF、HTML BI 报告与一键应用部署',
    subtitleEn: 'Dual-engine PPT, Word/Excel/PDF, interactive HTML reports, and deployment',
    accent: '#d97706',
    benchmarkPlatforms: ['Manus', 'Genspark', 'Office Agent', 'Vercel v0'],
  },
  {
    id: 'channels_bots',
    order: 5,
    nameZh: 'Bot 与外部通道',
    nameEn: 'Bots & External Channels',
    subtitleZh: 'DSH-Bot、飞书/钉钉/企微、Webhook、语音电话与邮件代理',
    subtitleEn: 'DSH-Bot, IM connectors, webhooks, voice call agents, and email automation',
    accent: '#059669',
    benchmarkPlatforms: ['AstrBot', 'Coze', 'Lindy', 'LiveKit Agents'],
  },
  {
    id: 'tasks_governance',
    order: 6,
    nameZh: '任务管理与项目治理',
    nameEn: 'Task & Project Governance',
    subtitleZh: 'Plan/Goal、定时 Schedule、Task Ledger、后台 Jobs 与多仓 PR 流水线',
    subtitleEn: 'Plan/Goal, scheduled runs, Task Ledger, Jobs, and multi-repo PR autopilot',
    accent: '#db2777',
    benchmarkPlatforms: ['Temporal', 'Kepler', 'Emdash', 'Devin'],
  },
  {
    id: 'knowledge_skills',
    order: 7,
    nameZh: '知识、记忆与技能生态',
    nameEn: 'Knowledge, Memory & Skills',
    subtitleZh: 'MCP 集群、Skills 体系、联网搜索、企业向量 RAG 与情景记忆层',
    subtitleEn: 'MCP fleet, Skills registry, web search, vector RAG, and episodic memory',
    accent: '#4f46e5',
    benchmarkPlatforms: ['MCP', 'Mem0', 'Letta', 'Dify RAG'],
  },
  {
    id: 'observability_security',
    order: 8,
    nameZh: '安全沙箱与可观测性',
    nameEn: 'Security & Observability',
    subtitleZh: '权限沙箱、轨迹计量、插件管理、OTel、预算熔断与 OWASP 护栏',
    subtitleEn: 'Sandbox, trajectories, plugin manager, OTel, budget caps, and guardrails',
    accent: '#475569',
    benchmarkPlatforms: ['LangSmith', 'Langfuse', 'Overcut', 'OWASP Agentic'],
  },
]

export const CAPABILITY_CATALOG: readonly CapabilityNodeDef[] = [
  // ── 1. Orchestration & Multi-Agent ────────────────────────────────────────
  {
    id: 'orch-agent-loop',
    domainId: 'orchestration',
    tier: 1,
    origin: 'official',
    titleZh: '核心 Agent Loop 与 Preset 预设',
    titleEn: 'Core Agent Loop & Presets',
    summaryZh: 'DSH 官方 Cordis 微内核可插拔 Agent 循环与多套 Preset 组合。',
    summaryEn: 'Official Cordis agent loop with composable preset profiles.',
    pluginMatchers: ['@deepseek-ai/dsh-agent-preset-registry', '@deepseek-ai/dsh-agent-loop', 'agent-preset-registry'],
    pluginItemId: 'agent-loop',
    displayPlugins: ['@deepseek-ai/dsh-agent-preset-registry', '@deepseek-ai/dsh-client-ui-settings-agent-loop'],
    benchmarkRefs: ['LangGraph', 'Claude Agent SDK'],
    jumpTarget: { kind: 'plugin-item', itemId: 'agent-loop', labelZh: '打开 Agent Loop 配置', labelEn: 'Open Agent Loop' },
  },
  {
    id: 'orch-subagent',
    domainId: 'orchestration',
    tier: 2,
    origin: 'official',
    titleZh: '子 Agent 派生与分叉',
    titleEn: 'Subagent Spawn & Fork',
    summaryZh: '支持主 Agent 按需派生独立子会话（spawn）或分叉上下文（fork）并行研究。',
    summaryEn: 'Delegate parallel tasks via isolated spawn or context-preserving fork subagents.',
    pluginMatchers: ['@deepseek-ai/dsh-tool-subagent', '@deepseek-ai/dsh-client-ui-subagent', 'ui-subagent'],
    pluginItemId: 'subagent',
    displayPlugins: ['@deepseek-ai/dsh-tool-subagent', '@deepseek-ai/dsh-client-ui-settings-subagent'],
    requires: ['orch-agent-loop'],
    benchmarkRefs: ['LangGraph', 'Mastra'],
    jumpTarget: { kind: 'plugin-item', itemId: 'subagent', labelZh: '打开子智能体配置', labelEn: 'Open Subagent Config' },
  },
  {
    id: 'orch-agent-team',
    domainId: 'orchestration',
    tier: 2,
    origin: 'official',
    titleZh: '多角色 Agent Team 协同',
    titleEn: 'Role-Based Agent Team',
    summaryZh: '多角色 Agent 分工协作视图与团队上下文协调。',
    summaryEn: 'Role-based agent team collaboration UI and coordination layer.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-agent-team', '@deepseek-ai/dsh-agent-team', 'ui-agent-team'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-agent-team', '@deepseek-ai/dsh-agent-team'],
    requires: ['orch-subagent'],
    benchmarkRefs: ['CrewAI', 'AutoGen'],
    jumpTarget: { kind: 'plugin-item', itemId: 'subagent', labelZh: '打开协同与子代理配置', labelEn: 'Open Subagent Config' },
  },
  {
    id: 'orch-seeflow',
    domainId: 'orchestration',
    tier: 3,
    origin: 'custom',
    titleZh: 'Seeflow 可视化编排器',
    titleEn: 'Seeflow Visual Orchestrator',
    summaryZh: '自研可视化画布编排 Agent 拓扑，支持双向同步激活 Agent 与实时启停桥接。',
    summaryEn: 'Custom visual graph canvas with live DSH bridge, auto-start, and active agent sync.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-seeflow', 'ui-seeflow'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-seeflow'],
    requires: ['orch-subagent'],
    benchmarkRefs: ['Dify', 'AutoGen Studio', 'LangGraph Studio'],
    jumpTarget: { kind: 'panel', panelId: 'seeflow', labelZh: '打开 Seeflow 编排', labelEn: 'Open Seeflow' },
  },
  {
    id: 'orch-multi-cli-fleet',
    domainId: 'orchestration',
    tier: 3,
    origin: 'official',
    titleZh: '多 CLI 舰队 (Claude Code / Codex)',
    titleEn: 'Multi-CLI Fleet (Claude Code / Codex)',
    summaryZh: 'DSH 官方按需扩展：统一调度 Claude Code / Codex 子代理并在 Worktree 并行开发。',
    summaryEn: 'Official on-demand bundles to orchestrate Claude Code and Codex subagents.',
    pluginMatchers: ['@deepseek-ai/dsh-subagent-claude-code', '@deepseek-ai/dsh-subagent-codex', '@deepseek-ai/dsh-experimental-tool-worktree'],
    pluginBundleName: '@deepseek-ai/dsh-subagent-claude-code',
    displayPlugins: ['@deepseek-ai/dsh-subagent-claude-code', '@deepseek-ai/dsh-subagent-codex'],
    requires: ['orch-agent-team'],
    benchmarkRefs: ['Orca', 'OpenHands ACP', 'Kepler'],
    jumpTarget: { kind: 'plugin-bundle', packageName: '@deepseek-ai/dsh-subagent-claude-code', labelZh: '打开 Claude Code 插件页', labelEn: 'Open Bundle' },
  },
  {
    id: 'orch-fleet-swarm',
    domainId: 'orchestration',
    tier: 3,
    origin: 'custom',
    titleZh: '多 CLI 舰队聚合、Swarm 白板与个人 IM 桥接',
    titleEn: 'Multi-CLI Fleet Digest, Swarm Board & Personal IM',
    summaryZh: '自研嵌入 node:sqlite 多 CLI 舰队待办聚合（Lead/needsYou）、Swarm 共享白板（@mention/卡死监控）及 Telegram/Discord/微信桥接。',
    summaryEn: 'Custom SQLite multi-CLI fleet needsYou digest, Swarm shared board with @mention routing & stall detection, and Telegram/Discord/WeChat bridge.',
    pluginMatchers: ['@deepseek-ai/dsh-fleet-swarm', 'fleet-swarm'],
    displayPlugins: ['@deepseek-ai/dsh-fleet-swarm'],
    requires: ['orch-agent-team'],
    benchmarkRefs: ['Alma herdr/Lead/Swarm', 'OpenHands', 'AstrBot'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 fleet_digest 查看当前注册的多 CLI 舰队状态与待处理事项。',
      promptEn: 'Call fleet_digest to inspect multi-CLI fleet agents and needs_you items.',
      labelZh: '查看舰队与蜂群状态',
      labelEn: 'Inspect Fleet & Swarm',
    },
  },
  {
    id: 'orch-a2a-protocol',
    domainId: 'orchestration',
    tier: 3,
    origin: 'custom',
    titleZh: 'A2A 跨平台 Agent 互联协议',
    titleEn: 'A2A Cross-Platform Agent Protocol',
    summaryZh: '自研支持标准 /.well-known/agent.json Agent Card 发现、SQLite 对等节点目录与 JSON-RPC 2.0 远程任务委托（默认 dry_run）。',
    summaryEn: 'Custom Agent-to-Agent (A2A) /.well-known/agent.json discovery, SQLite peer directory, and JSON-RPC 2.0 remote delegation.',
    pluginMatchers: ['@deepseek-ai/dsh-a2a', 'a2a', 'dsh-a2a-bridge'],
    displayPlugins: ['@deepseek-ai/dsh-a2a'],
    requires: ['orch-seeflow'],
    benchmarkRefs: ['Google ADK A2A', 'CrewAI A2A'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 a2a_agent_card 查看本节点标准 A2A Agent Card 并列出已发现的远程节点。',
      promptEn: 'Call a2a_agent_card to inspect this DSH node A2A Agent Card and list discovered peers.',
      labelZh: '查看 A2A 互联名片',
      labelEn: 'Inspect A2A Card',
    },
  },
  {
    id: 'orch-durable-checkpoint',
    domainId: 'orchestration',
    tier: 3,
    origin: 'custom',
    titleZh: '持久化断点续跑与时间旅行调试',
    titleEn: 'Durable Checkpoints & Time-Travel',
    summaryZh: '自研嵌入 XState v5 + node:sqlite 持久化断点引擎，支持跨重启挂起恢复与任意历史版本时间旅行回放。',
    summaryEn: 'Custom XState v5 + node:sqlite durable checkpoint engine with multi-day pause/resume and time-travel replay.',
    pluginMatchers: ['@deepseek-ai/dsh-durable-checkpoint', 'durable-checkpoint'],
    displayPlugins: ['@deepseek-ai/dsh-durable-checkpoint'],
    requires: ['orch-agent-loop'],
    benchmarkRefs: ['XState', 'LangGraph Checkpoints', 'Temporal'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 checkpoint_list 查看当前持久化的断点工作流与历史快照。',
      promptEn: 'Call checkpoint_list to inspect persisted durable workflows and snapshots.',
      labelZh: '查看断点工作流',
      labelEn: 'Inspect Checkpoints',
    },
  },
  {
    id: 'orch-magpie-gateway',
    domainId: 'orchestration',
    tier: 2,
    origin: 'custom',
    titleZh: 'Magpie 本地模型路由网关',
    titleEn: 'Magpie Local Model Gateway',
    summaryZh: '原生对接本地 Magpie AI 网关（默认 http://127.0.0.1:3425/v1），自动拉取路由组与上游模型列表、上下文窗口、多模态与思考强度，免配置直连。',
    summaryEn: 'Native adapter for the local Magpie AI gateway (default http://127.0.0.1:3425/v1) with automatic /v1/models discovery, context/modality/reasoning metadata, and zero-config routing.',
    pluginMatchers: ['@deepseek-ai/dsh-llm-magpie', 'llm-magpie'],
    displayPlugins: ['@deepseek-ai/dsh-llm-magpie'],
    requires: ['orch-agent-loop'],
    benchmarkRefs: ['Magpie', 'LiteLLM', 'OpenRouter'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '打开模型设置',
      labelEn: 'Open Model Settings',
    },
  },
  {
    id: 'orch-acp-provider',
    domainId: 'orchestration',
    tier: 2,
    origin: 'custom',
    titleZh: 'ACP 外部供应商控制器',
    titleEn: 'ACP External Provider Controller',
    summaryZh: '借鉴 Lody 的 ACP 控制模式，通过语义配置探测、按模型缓存与双通道水位切换（set_config_option + legacy set_model），统一接管 Claude、Codex、Kimi、Antigravity 等外部 ACP Agent CLI 作为模型供应商。',
    summaryEn: 'Lody-inspired ACP provider controller with semantic capability probing, per-model config option caching, watermarked set_config_option/set_model switching, and _meta.lody.sessionConfig injection for external ACP agent CLIs.',
    pluginMatchers: ['@deepseek-ai/dsh-llm-acp-provider', 'llm-acp-provider'],
    displayPlugins: ['@deepseek-ai/dsh-llm-acp-provider'],
    requires: ['orch-agent-loop'],
    benchmarkRefs: ['Lody', 'Agent Client Protocol', 'Zed ACP'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '打开模型设置',
      labelEn: 'Open Model Settings',
    },
  },
  {
    id: 'orch-lody-settings-workbench',
    domainId: 'orchestration',
    tier: 2,
    origin: 'custom',
    titleZh: '宽屏设置工作台与快捷指令',
    titleEn: 'Wide Settings Workbench & Prompt Shortcuts',
    summaryZh: '借鉴 Lody 的桌面设置中心，扩宽设置弹窗至 88vw/1140px 并支持容器查询响应式侧栏，补全对话宽屏模式、终端字体/字号/连字预览、排队消息策略、外部路径启动器、Git 提交身份、可视化 ACP 供应商管理与可复用 /command 快捷指令。',
    summaryEn: 'Lody-inspired wide settings modal (88vw/1140px with container-query icon rail), conversation wide mode, terminal font/size/ligatures preview, queued-message policy, external path launcher, Git commit identity, visual ACP provider manager, and reusable /command prompt shortcuts.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-settings-general', 'ui-settings-general'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-settings-general'],
    requires: ['orch-acp-provider'],
    benchmarkRefs: ['Lody', 'Cursor Settings', 'Zed Settings'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '打开设置工作台',
      labelEn: 'Open Settings Workbench',
    },
  },
  {
    id: 'orch-acp-cli-supervisor',
    domainId: 'orchestration',
    tier: 2,
    origin: 'custom',
    titleZh: 'ACP 外部 CLI 进程守护器',
    titleEn: 'ACP CLI Process Supervisor',
    summaryZh: '借鉴 Lody cli-supervisor，为外部 ACP Agent 子进程提供指数退避抖动重连、滑动窗口崩溃熔断、存活健康探测、资源遥测与 SIGTERM/SIGKILL 优雅终止。',
    summaryEn: 'Lody-inspired ACP process supervisor with exponential backoff retry with jitter, rolling-window crash-loop circuit breaker, health probing, resource telemetry, and graceful SIGTERM/SIGKILL teardown.',
    pluginMatchers: ['@deepseek-ai/dsh-llm-acp-provider', 'llm-acp-provider'],
    displayPlugins: ['@deepseek-ai/dsh-llm-acp-provider'],
    requires: ['orch-acp-provider'],
    benchmarkRefs: ['Lody cli-supervisor'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '打开 ACP 供应商',
      labelEn: 'Open ACP Providers',
    },
  },
  {
    id: 'orch-lody-composer-hub',
    domainId: 'orchestration',
    tier: 2,
    origin: 'custom',
    titleZh: 'Slash 快捷指令中枢与对话控制流',
    titleEn: 'Slash Prompt Hub & Composer Controls',
    summaryZh: '将设置中配置的 /command 快捷指令直接注册为对话输入框的 / 补全源并模糊排序展开；补全终端式上下键历史回溯、排队/合并/打断消息调度、会话分叉与宽屏阅读模式联动。',
    summaryEn: 'Registers configured /command prompt shortcuts directly into the composer slash trigger with fuzzy ranking and expansion, plus Up/Down prompt recall, queued/merged/interrupt message routing, conversation forking, and live wide-mode CSS binding.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-commands', '@deepseek-ai/dsh-client-ui-conversation'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-commands', '@deepseek-ai/dsh-client-ui-conversation'],
    requires: ['orch-lody-settings-workbench'],
    benchmarkRefs: ['Lody Mentions', 'Lody Sessions'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '管理快捷指令',
      labelEn: 'Manage Prompt Shortcuts',
    },
  },
  {
    id: 'exec-turn-diff-review',
    domainId: 'execution',
    tier: 2,
    origin: 'custom',
    titleZh: '按轮次增量 Diff 与行级评审批注',
    titleEn: 'Turn-Level Diff Store & Line Review Chips',
    summaryZh: '借鉴 Lody turn-diff-store 与 code-review-helper，按 Agent 执行轮次记录文件增量快照与逐轮回滚计划，并支持行级评审批注芯片一键序列化回注给 Agent 定点修复。',
    summaryEn: 'Per-turn file diff tracking and selective rollback planning paired with line-level review comment chips that serialize into targeted agent fix prompts.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-chat'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-chat'],
    requires: ['exec-shell-fs'],
    benchmarkRefs: ['Lody turn-diff-store', 'Lody code-review-helper'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '打开设置工作台',
      labelEn: 'Open Settings Workbench',
    },
  },
  {
    id: 'ui-streaming-genui-preview-pins',
    domainId: 'orchestration',
    tier: 2,
    origin: 'custom',
    titleZh: '流式 GenUI 解析与预览可视化批注',
    titleEn: 'Streaming GenUI & Visual Preview Annotations',
    summaryZh: '借鉴 Lody genui 与 preview 批注层，支持流式未闭合 JSX 的白名单安全增量解析（无 eval）、预览画布归一化坐标打点批注导出，以及多会话置顶筛选与悬停摘要卡。',
    summaryEn: 'Fault-tolerant streaming partial JSX GenUI parser with strict component allowlist, normalized coordinate visual preview pin annotations for agent UI edits, and pinned-first multi-session sidebar filtering with hover summaries.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-a2ui', '@deepseek-ai/dsh-client-ui-sidebar-documentpreview', '@deepseek-ai/dsh-client-ui-sidebar'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-a2ui', '@deepseek-ai/dsh-client-ui-sidebar-documentpreview', '@deepseek-ai/dsh-client-ui-sidebar'],
    requires: ['orch-lody-composer-hub'],
    benchmarkRefs: ['Lody GenUI', 'Lody Preview Overlay', 'Lody Sidebar'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '打开设置工作台',
      labelEn: 'Open Settings Workbench',
    },
  },
  {
    id: 'ui-lody-interactive-workbench',
    domainId: 'orchestration',
    tier: 2,
    origin: 'custom',
    titleZh: '可视化交互工作台组件集',
    titleEn: 'Interactive Workbench UI Surfaces',
    summaryZh: '将 Lody 能力落成可挂载的 React 交互界面：HTML 预览画布直接挂载可视化打点批注浮层（VisualAnnotationHost）、流式 GenUI 交互卡片渲染器（GenUiSurface）、按轮次 Diff 审查与行级评审批注面板（TurnDiffReviewPanel）以及侧边栏多会话筛选栏与悬停摘要卡。',
    summaryEn: 'Mounted React workbench UI surfaces: live VisualAnnotationHost overlay on HTML previews, interactive streaming GenUiSurface renderer, TurnDiffReviewPanel for per-turn revert and line-level review chips, and SidebarSessionFilterBar with SessionHoverCard.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-a2ui', '@deepseek-ai/dsh-client-ui-sidebar-documentpreview', '@deepseek-ai/dsh-client-ui-chat', '@deepseek-ai/dsh-client-ui-sidebar'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-sidebar-documentpreview', '@deepseek-ai/dsh-client-ui-a2ui', '@deepseek-ai/dsh-client-ui-chat', '@deepseek-ai/dsh-client-ui-sidebar'],
    requires: ['ui-streaming-genui-preview-pins', 'exec-turn-diff-review'],
    benchmarkRefs: ['Lody Preview Overlay', 'Lody GenUI', 'Lody Code Review'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '打开设置工作台',
      labelEn: 'Open Settings Workbench',
    },
  },
  {
    id: 'ui-lody-live-chat-integration',
    domainId: 'orchestration',
    tier: 2,
    origin: 'custom',
    titleZh: '对话流式 GenUI 挂载与忙态发送策略桥接',
    titleEn: 'Live Chat Inline GenUI & Composer Policy Bridge',
    summaryZh: '将流式局部 JSX GenUI 渲染器直接接入 AssistantMarkdown 对话流（实时渲染 ```genui / ```jsx-ui 卡片、指标、复选清单与动作按钮），并通过事件总线把动作按钮一键填入输入框，同时在 InputBar 忙态回车策略中实时生效 Lody 队列/打断偏好。',
    summaryEn: 'Live-mounted streaming partial-JSX GenUI rendering inside AssistantMarkdown for ```genui / ```jsx-ui fences with interactive checklists and composer-bridged Action buttons, plus live Lody queued-message/interrupt policy enforcement in composer submission.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-chat', '@deepseek-ai/dsh-client-ui-conversation'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-chat', '@deepseek-ai/dsh-client-ui-conversation'],
    requires: ['ui-lody-interactive-workbench', 'orch-lody-composer-hub'],
    benchmarkRefs: ['Lody Streaming GenUI', 'Lody Busy-Enter Steer'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '打开交互偏好设置',
      labelEn: 'Open Interaction Settings',
    },
  },
  {
    id: 'orch-lody-acp-capabilities-inbox-review',
    domainId: 'orchestration',
    tier: 2,
    origin: 'custom',
    titleZh: 'ACP 模型能力声明、全局收件箱与派生审查清单树',
    titleEn: 'ACP Model Capabilities, Global Attention Inbox & Derived Review Tree',
    summaryZh: '吸收 Lody 三项核心工程设计：1) 扩展 MiniMax Code / Grok / Pi / Devin ACP 预设并解析 `_meta.lody.modelCapabilities` 逐模型思考强度与极速档位；2) 跨会话全局收件箱（富源去重、待处理优先排序与交互栏）；3) 以代码片段为单一真源的折叠目录三态代码审查清单树。',
    summaryEn: 'Ports three Lody engineering strengths: extended ACP presets (MiniMax Code, Grok, Pi, Devin) with per-model `_meta.lody.modelCapabilities` parsing, Global Attention Inbox projection & bar with rich-source deduplication, and single-source-of-truth collapsed tri-state code review checklist tree.',
    pluginMatchers: ['@deepseek-ai/dsh-llm-acp-provider', '@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-chat', '@deepseek-ai/dsh-client-ui-settings-general'],
    displayPlugins: ['@deepseek-ai/dsh-llm-acp-provider', '@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-chat'],
    requires: ['orch-acp-provider', 'ui-lody-live-chat-integration'],
    benchmarkRefs: ['Lody ACP Capabilities', 'Lody Global Inbox', 'Lody Code Review Checklist'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '打开 ACP 供应商预设',
      labelEn: 'Open ACP Presets',
    },
  },
  {
    id: 'ui-lody-usage-quota-and-sidebar-inbox',
    domainId: 'orchestration',
    tier: 2,
    origin: 'custom',
    titleZh: '用量配额卡片、53 周热力图日历与侧边栏顶部收件箱挂载',
    titleEn: 'Usage Quota Cards, 53-Week Heatmap Calendar & Sidebar Top Inbox',
    summaryZh: '在设置弹窗新增《用量与配额》独立分页（各供应商滚动窗口配额进度条 + 53x7 用量热力图日历 + 实时事件更新），并将 GlobalInboxHost 实时挂载至展开侧边栏顶部（空闲零占位，有待处理事项自动浮现）。',
    summaryEn: 'Adds a live Usage & Quota settings section with provider rolling-window quota cards and a 53x7 contribution heatmap calendar, and live-mounts GlobalInboxHost at the top of the expanded sidebar.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-settings-general', '@deepseek-ai/dsh-client-ui-sidebar'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-settings-general', '@deepseek-ai/dsh-client-ui-sidebar'],
    requires: ['orch-lody-acp-capabilities-inbox-review'],
    benchmarkRefs: ['Lody QuotaCard', 'Lody Usage Calendar', 'Lody Sidebar Inbox'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'settings',
      labelZh: '打开用量与配额',
      labelEn: 'Open Usage & Quota',
    },
  },

  // ── 2. Computer Use & Execution ───────────────────────────────────────────
  {
    id: 'exec-shell-fs',
    domainId: 'execution',
    tier: 1,
    origin: 'official',
    titleZh: 'Shell 命令行与文件系统',
    titleEn: 'Shell & Workspace Filesystem',
    summaryZh: '内置 PowerShell / Bash 执行、文件读写、Ripgrep 全文搜索与工作区文件树。',
    summaryEn: 'Native PowerShell/Bash execution, file editing, search, and workspace file tree.',
    pluginMatchers: ['@deepseek-ai/dsh-tool-pwsh', '@deepseek-ai/dsh-tool-bash', '@deepseek-ai/dsh-tool-fs', '@deepseek-ai/dsh-client-ui-sidebar-files'],
    pluginItemId: 'shell',
    displayPlugins: ['@deepseek-ai/dsh-tool-pwsh', '@deepseek-ai/dsh-client-ui-settings-shell'],
    benchmarkRefs: ['OpenHands', 'Claude Code'],
    jumpTarget: { kind: 'plugin-item', itemId: 'shell', labelZh: '打开 Shell 配置', labelEn: 'Open Shell Config' },
  },
  {
    id: 'exec-terminal-runner',
    domainId: 'execution',
    tier: 2,
    origin: 'custom',
    titleZh: '内置终端与项目快捷运行器',
    titleEn: 'Integrated Terminal & Project Runner',
    summaryZh: '自研兼容 QuickBash 的右侧栏项目运行面板、AI 扫描配置与聊天代码块一键运行。',
    summaryEn: 'Custom QuickBash-compatible right-sidebar runner, AI scanner, and terminal.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-sidebar-runner', '@deepseek-ai/dsh-client-ui-sidebar-terminal', 'ui-sidebar-runner'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-sidebar-runner', '@deepseek-ai/dsh-client-ui-sidebar-terminal'],
    requires: ['exec-shell-fs'],
    benchmarkRefs: ['Emdash', 'Cursor'],
    jumpTarget: { kind: 'right-sidebar-tab', tabKind: 'runner', labelZh: '打开右侧项目运行栏', labelEn: 'Open Runner Tab' },
  },
  {
    id: 'exec-desktop-harness',
    domainId: 'execution',
    tier: 2,
    origin: 'custom',
    titleZh: '桌面软件 CLI Harness 操控',
    titleEn: 'Desktop Software CLI Harness',
    summaryZh: '自研探测并直连本机 WPS / Office COM / CLI-Anything 桌面软件，无感三层路由操控。',
    summaryEn: 'Custom local WPS, Office COM, and CLI-Anything harness connector with 3-tier routing.',
    pluginMatchers: ['@deepseek-ai/dsh-desktop-harness', 'desktop-harness'],
    displayPlugins: ['@deepseek-ai/dsh-desktop-harness'],
    requires: ['exec-shell-fs'],
    benchmarkRefs: ['CLI-Anything', 'OpenHands'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 desktop_harness_status 检查当前本机可用的桌面软件与 CLI Harness 引擎。',
      promptEn: 'Call desktop_harness_status to inspect available local desktop software harnesses.',
      labelZh: '检测本机桌面引擎',
      labelEn: 'Probe Desktop Harness',
    },
  },
  {
    id: 'exec-computer-use',
    domainId: 'execution',
    tier: 3,
    origin: 'official',
    titleZh: '视觉电脑操控 (CUA)',
    titleEn: 'Visual Computer Use (CUA)',
    summaryZh: 'DSH 官方屏幕帧捕获与系统级键鼠驱动，直接操控任意桌面窗口与 GUI 应用。',
    summaryEn: 'Official screen frame forwarding with OS-level mouse and keyboard GUI automation.',
    pluginMatchers: ['@deepseek-ai/dsh-computer-use', '@deepseek-ai/dsh-cua', '@deepseek-ai/dsh-cua-windows'],
    displayPlugins: ['@deepseek-ai/dsh-computer-use', '@deepseek-ai/dsh-cua', '@deepseek-ai/dsh-cua-windows'],
    requires: ['exec-desktop-harness'],
    benchmarkRefs: ['Claude Computer Use', 'OpenAI CUA', 'Orca'],
    jumpTarget: { kind: 'plugin-list', labelZh: '查看插件管理', labelEn: 'Open Plugins' },
  },
  {
    id: 'exec-browser-use',
    domainId: 'execution',
    tier: 3,
    origin: 'official',
    titleZh: '自主浏览器操控',
    titleEn: 'Autonomous Browser Use',
    summaryZh: 'DSH 官方 Playwright / Chrome DevTools / Stagehand 网页自动化操作引擎。',
    summaryEn: 'Official web automation via Playwright, Chrome DevTools MCP, or Stagehand.',
    pluginMatchers: ['@deepseek-ai/dsh-browser-use', '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp', '@deepseek-ai/dsh-client-ui-sidebar-browser'],
    displayPlugins: ['@deepseek-ai/dsh-browser-use', '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp'],
    requires: ['exec-shell-fs'],
    benchmarkRefs: ['Browser Use', 'OpenHands', 'Manus'],
    jumpTarget: { kind: 'plugin-list', labelZh: '查看插件管理', labelEn: 'Open Plugins' },
  },
  {
    id: 'exec-chrome-relay',
    domainId: 'execution',
    tier: 3,
    origin: 'custom',
    titleZh: '浏览器扩展 / CDP 登录态中继 (Chrome Relay)',
    titleEn: 'Logged-In Browser CDP Relay (Chrome Relay)',
    summaryZh: '自研本地回环 CDP 中继插件，直连用户已登录的 Chrome/Edge 标签页进行发现、切换与操作，免去无头重复登录。',
    summaryEn: 'Custom loopback CDP relay attaching directly to already-logged-in Chrome/Edge tabs without headless re-authentication.',
    pluginMatchers: ['@deepseek-ai/dsh-chrome-relay', 'chrome-relay'],
    displayPlugins: ['@deepseek-ai/dsh-chrome-relay'],
    requires: ['exec-browser-use'],
    benchmarkRefs: ['Alma Chrome Relay', 'Chrome DevTools MCP'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 chrome_relay_status 检测本机 Chrome/Edge CDP 调试端口连接状态。',
      promptEn: 'Call chrome_relay_status to probe the local Chrome/Edge CDP relay port.',
      labelZh: '检测浏览器中继',
      labelEn: 'Check Chrome Relay',
    },
  },
  {
    id: 'exec-cloud-microvm',
    domainId: 'execution',
    tier: 3,
    origin: 'custom',
    titleZh: '隔离微沙箱执行 (WASM / MicroVM)',
    titleEn: 'Isolated WASM / MicroVM Sandbox',
    summaryZh: '自研嵌入 quickjs-emscripten 进程内 WASM 隔离沙箱，带内存上限与超时中断，零 Docker 执行不可信代码。',
    summaryEn: 'Custom in-process QuickJS WASM sandbox with strict memory caps and CPU timeout interruption.',
    pluginMatchers: ['@deepseek-ai/dsh-sandbox-wasm', 'sandbox-wasm'],
    displayPlugins: ['@deepseek-ai/dsh-sandbox-wasm'],
    requires: ['exec-shell-fs'],
    benchmarkRefs: ['QuickJS WASM', 'E2B', 'Microsandbox'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 sandbox_wasm_status 检查进程内 QuickJS WASM 隔离沙箱状态。',
      promptEn: 'Call sandbox_wasm_status to check the in-process QuickJS WASM sandbox.',
      labelZh: '检测 WASM 沙箱',
      labelEn: 'Check WASM Sandbox',
    },
  },
  {
    id: 'exec-mobile-companion',
    domainId: 'execution',
    tier: 3,
    origin: 'custom',
    titleZh: '移动端远程伴侣与审批控制 (PWA)',
    titleEn: 'Mobile Companion & Remote Control (PWA)',
    summaryZh: '自研嵌入 vite-plugin-pwa 与 Host 局域网发现插件，将 DSH 工作台升级为手机可安装 PWA 伴侣。',
    summaryEn: 'Custom vite-plugin-pwa mobile companion with Host LAN discovery and installable web manifest.',
    pluginMatchers: ['@deepseek-ai/dsh-mobile-companion', 'mobile-companion'],
    displayPlugins: ['@deepseek-ai/dsh-mobile-companion', 'vite-plugin-pwa'],
    requires: ['exec-terminal-runner'],
    benchmarkRefs: ['PWA Companion', 'Orca Mobile', 'Happy Coder'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 mobile_companion_status 获取当前局域网手机端 PWA 访问地址与状态。',
      promptEn: 'Call mobile_companion_status to get mobile PWA LAN access URLs.',
      labelZh: '查看移动端 PWA 地址',
      labelEn: 'Open Mobile PWA Info',
    },
  },

  // ── 3. Generative UI & HITL ───────────────────────────────────────────────
  {
    id: 'ui-rich-chat',
    domainId: 'ui_interaction',
    tier: 1,
    origin: 'official',
    titleZh: '原生对话工作台与 Dock 布局',
    titleEn: 'Native Chat & Dock Workspace',
    summaryZh: '支持多会话切换、引用回复、命令面板与可拖拽分栏的右侧 Dock 停靠系统。',
    summaryEn: 'Multi-session chat workspace with quotes, slash commands, and right dock panes.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-chat', '@deepseek-ai/dsh-client-ui-dockkit', 'ui-chat'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-chat', '@deepseek-ai/dsh-client-ui-dockkit'],
    benchmarkRefs: ['LobeChat', 'LibreChat'],
    jumpTarget: { kind: 'panel', panelId: null, labelZh: '回到对话工作台', labelEn: 'Open Chat' },
  },
  {
    id: 'ui-hitl',
    domainId: 'ui_interaction',
    tier: 2,
    origin: 'official',
    titleZh: '人机审批与结构化提问 (HITL)',
    titleEn: 'Human-in-the-Loop Approvals',
    summaryZh: '高危工具执行前弹窗确认，以及支持表单选项的结构化用户追问卡片。',
    summaryEn: 'Interactive execution approval gates and structured multi-choice user questions.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-approval', '@deepseek-ai/dsh-client-ui-user-questions', 'ui-approval'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-approval', '@deepseek-ai/dsh-client-ui-user-questions'],
    requires: ['ui-rich-chat'],
    benchmarkRefs: ['LangGraph HITL', 'Overcut'],
    jumpTarget: { kind: 'panel', panelId: null, labelZh: '进入对话工作台', labelEn: 'Open Chat' },
  },
  {
    id: 'ui-a2ui',
    domainId: 'ui_interaction',
    tier: 2,
    origin: 'custom',
    titleZh: 'A2UI v1.0 原生生成式界面',
    titleEn: 'A2UI v1.0 Generative UI',
    summaryZh: '自研插件：模型通过 render_a2ui 动态渲染交互式表单、看板与控件，支持双向绑定。',
    summaryEn: 'Custom plugin for dynamic interactive UI surfaces via render_a2ui.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-a2ui', 'ui-a2ui'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-a2ui'],
    requires: ['ui-rich-chat'],
    benchmarkRefs: ['A2UI', 'CopilotKit', 'Vercel AI SDK'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请使用 render_a2ui 渲染一个精美的交互式示例卡片，展示当前工作状态。',
      promptEn: 'Use render_a2ui to render a sample interactive card.',
      labelZh: '在对话中体验 A2UI',
      labelEn: 'Try A2UI in Chat',
    },
  },
  {
    id: 'ui-voice-multimodal',
    domainId: 'ui_interaction',
    tier: 3,
    origin: 'official',
    titleZh: '语音输入与回复朗读 (STT/TTS)',
    titleEn: 'Voice Input & Read-Aloud',
    summaryZh: 'DSH 官方实验扩展包：SenseVoice / DeepSeek 语音输入与回复朗读播报。',
    summaryEn: 'Official optional bundles for speech-to-text input and read-aloud playback.',
    pluginMatchers: ['@deepseek-ai/dsh-experimental-voice-input-bundle', '@deepseek-ai/dsh-read-aloud-bundle'],
    pluginBundleName: '@deepseek-ai/dsh-experimental-voice-input-bundle',
    displayPlugins: ['@deepseek-ai/dsh-experimental-voice-input-bundle', '@deepseek-ai/dsh-read-aloud-bundle'],
    requires: ['ui-rich-chat'],
    benchmarkRefs: ['LobeChat', 'OpenAI Realtime'],
    jumpTarget: { kind: 'plugin-bundle', packageName: '@deepseek-ai/dsh-experimental-voice-input-bundle', labelZh: '打开语音输入插件页', labelEn: 'Open Voice Bundle' },
  },
  {
    id: 'ui-liveshare',
    domainId: 'ui_interaction',
    tier: 3,
    origin: 'official',
    titleZh: '多人实时共享会话 (Live Share)',
    titleEn: 'Multiplayer Live Share',
    summaryZh: 'DSH 官方可选插件：支持多人实时共享同一 Agent 会话视图与协作。',
    summaryEn: 'Official optional bundle for real-time collaborative live session sharing.',
    pluginMatchers: ['@deepseek-ai/dsh-experimental-liveshare'],
    pluginBundleName: '@deepseek-ai/dsh-experimental-liveshare',
    displayPlugins: ['@deepseek-ai/dsh-experimental-liveshare'],
    requires: ['ui-rich-chat'],
    benchmarkRefs: ['Replit Multiplayer', 'Cursor Shared'],
    jumpTarget: { kind: 'plugin-bundle', packageName: '@deepseek-ai/dsh-experimental-liveshare', labelZh: '打开 LiveShare 插件页', labelEn: 'Open LiveShare Bundle' },
  },
  {
    id: 'ui-multimodal-studio',
    domainId: 'ui_interaction',
    tier: 3,
    origin: 'custom',
    titleZh: '多模态生图 / 视频 / 音频工作台',
    titleEn: 'Multimodal Image, Video & Audio Studio',
    summaryZh: '自研嵌入 OpenAI 兼容生图引擎与 node:sqlite 资产画廊，支持多供应商配置、资产检索与涂鸦/修订批注回环。',
    summaryEn: 'Custom OpenAI-compatible image generation studio with SQLite asset gallery and iterative annotation feedback.',
    pluginMatchers: ['@deepseek-ai/dsh-media-studio', 'media-studio', 'dsh-image-gen'],
    displayPlugins: ['@deepseek-ai/dsh-media-studio'],
    requires: ['ui-a2ui'],
    benchmarkRefs: ['Alma Image Gen', 'Coze Studio', 'Manus Media'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 media_studio_status 查看当前已配置的多模态生图供应商与资产画廊统计。',
      promptEn: 'Call media_studio_status to inspect configured media providers and gallery asset counts.',
      labelZh: '检查多模态工作台',
      labelEn: 'Check Media Studio',
    },
  },

  // ── 4. Deliverables & Office Output ───────────────────────────────────────
  {
    id: 'out-present-preview',
    domainId: 'deliverables',
    tier: 1,
    origin: 'official',
    titleZh: '交付物卡片与文档实时预览',
    titleEn: 'Deliverables & Document Preview',
    summaryZh: '对话尾部自动汇总变更文件与交付卡片，右侧栏原生预览 Markdown/HTML/PDF/Office。',
    summaryEn: 'Turn-tail deliverable cards with native Markdown, HTML, PDF, and Office preview.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-deliverables', '@deepseek-ai/dsh-client-ui-sidebar-documentpreview', '@deepseek-ai/dsh-tool-present'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-deliverables', '@deepseek-ai/dsh-client-ui-sidebar-documentpreview'],
    benchmarkRefs: ['Manus', 'Claude Artifacts'],
    jumpTarget: { kind: 'right-sidebar-tab', tabKind: 'files', labelZh: '打开工作区文件与预览', labelEn: 'Open Files & Preview' },
  },
  {
    id: 'out-ppt-engine',
    domainId: 'deliverables',
    tier: 2,
    origin: 'custom',
    titleZh: 'PPT 演示文稿双引擎输出',
    titleEn: 'PPT Dual-Engine Generator',
    summaryZh: '自研增强：JSON 驱动的 WPS/Office COM 与 python-pptx 降级渲染，含 KPI/柱状图版式。',
    summaryEn: 'Custom JSON-driven PPT engine with WPS/Office COM and python-pptx fallback.',
    pluginMatchers: ['@deepseek-ai/dsh-desktop-harness', '@deepseek-ai/dsh-office-kit', '@deepseek-ai/dsh-skill-office'],
    displayPlugins: ['@deepseek-ai/dsh-desktop-harness', '@deepseek-ai/dsh-office-kit'],
    requires: ['out-present-preview'],
    benchmarkRefs: ['Genspark Slides', 'Manus'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '帮我使用 desktop_harness_render_ppt 生成一份 3 页主题演示 PPT 并预览。',
      promptEn: 'Use desktop_harness_render_ppt to generate a 3-slide presentation and preview it.',
      labelZh: '一键发起 PPT 生成',
      labelEn: 'Create PPT in Chat',
    },
  },
  {
    id: 'out-word-excel-pdf',
    domainId: 'deliverables',
    tier: 2,
    origin: 'official',
    titleZh: 'Word / Excel / PDF 办公文档引擎',
    titleEn: 'Word, Excel & PDF Engine',
    summaryZh: 'DSH 官方 Office Kit 与文档工具，支持 Word、Excel、PDF 的结构化读写与排版。',
    summaryEn: 'Official Office Kit and document tools for Word, Excel, and PDF creation.',
    pluginMatchers: ['@deepseek-ai/dsh-office-kit', '@deepseek-ai/dsh-tool-document', '@deepseek-ai/dsh-skill-office'],
    displayPlugins: ['@deepseek-ai/dsh-office-kit', '@deepseek-ai/dsh-tool-document', '@deepseek-ai/dsh-skill-office'],
    requires: ['out-present-preview'],
    benchmarkRefs: ['Cowork', 'Manus'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请介绍当前可用的 Word、Excel 和 PDF 文档生成与解析能力，并给出示例。',
      promptEn: 'List available Word, Excel, and PDF document generation tools and give an example.',
      labelZh: '在对话中使用文档引擎',
      labelEn: 'Use Document Tools',
    },
  },
  {
    id: 'out-data-viz-report',
    domainId: 'deliverables',
    tier: 3,
    origin: 'custom',
    titleZh: '交互式 HTML 报告与 BI 表格引擎',
    titleEn: 'Interactive HTML Reports & BI Tables',
    summaryZh: '自研嵌入 @tanstack/react-table 核心引擎，一键生成带筛选、排序、KPI 卡片与 CSV 导出的交互式 HTML 报告。',
    summaryEn: 'Custom @tanstack/react-table powered interactive HTML BI report and tabular analysis engine.',
    pluginMatchers: ['@deepseek-ai/dsh-report-studio', 'report-studio'],
    displayPlugins: ['@deepseek-ai/dsh-report-studio'],
    requires: ['out-present-preview'],
    benchmarkRefs: ['TanStack Table', 'Genspark', 'Claude Artifacts'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请使用 report_generate_html 生成一份示例交互式 HTML 数据报告。',
      promptEn: 'Use report_generate_html to generate a sample interactive HTML BI report.',
      labelZh: '生成交互式 HTML 报告',
      labelEn: 'Generate HTML Report',
    },
  },
  {
    id: 'out-oneclick-deploy',
    domainId: 'deliverables',
    tier: 3,
    origin: 'custom',
    titleZh: '一键 Web 应用与站点部署',
    titleEn: 'One-Click Web App Deployment',
    summaryZh: '自研 Web 项目框架探测（Vite/Next/Astro/静态）、Cloudflare Pages 与 Vercel 发布预演计划及 SQLite 发布历史账本。',
    summaryEn: 'Custom web framework detector, Cloudflare Pages & Vercel deployment planner, and SQLite release ledger.',
    pluginMatchers: ['@deepseek-ai/dsh-deploy-studio', 'deploy-studio', '@deepseek-ai/dsh-deploy-vercel', 'dsh-deploy-cloudflare'],
    displayPlugins: ['@deepseek-ai/dsh-deploy-studio'],
    requires: ['out-present-preview'],
    benchmarkRefs: ['Vercel v0', 'Cloudflare Pages', 'Replit Agent'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 deploy_history 查看最近的 Web 应用发布计划与历史记录。',
      promptEn: 'Call deploy_history to inspect recent web app deployment plans and releases.',
      labelZh: '查看应用发布台',
      labelEn: 'Open Deploy Studio',
    },
  },

  // ── 5. Bots & External Channels ───────────────────────────────────────────
  {
    id: 'bot-dsh-bot',
    domainId: 'channels_bots',
    tier: 1,
    origin: 'community',
    titleZh: 'DSH-Bot 机器人接入',
    titleEn: 'DSH-Bot Integration',
    summaryZh: '第三方社区插件（MJ-CJM/DSH-Bot）：将 DSH 以机器人形态对外服务并回传结果。',
    summaryEn: 'Community plugin exposing DSH as an interactive remote bot.',
    pluginMatchers: ['dsh-bot', 'DSH-Bot', '@deepseek-ai/dsh-experimental-im-bundle', '@deepseek-ai/dsh-experimental-im'],
    pluginBundleName: 'dsh-bot',
    displayPlugins: ['DSH-Bot', '@deepseek-ai/dsh-experimental-im-bundle'],
    benchmarkRefs: ['AstrBot', 'OpenClaw', 'Coze'],
    jumpTarget: { kind: 'plugin-bundle', packageName: 'dsh-bot', labelZh: '打开 DSH-Bot 插件页', labelEn: 'Open DSH-Bot Bundle' },
  },
  {
    id: 'bot-im-connectors',
    domainId: 'channels_bots',
    tier: 2,
    origin: 'official',
    titleZh: '多平台 IM 通道 (飞书/钉钉/企微)',
    titleEn: 'Official IM Connectors (Feishu/DingTalk/WeCom)',
    summaryZh: 'DSH 官方连接器包：打通飞书、钉钉、企业微信与腾讯会议渠道。',
    summaryEn: 'Official connector bundles for Feishu, DingTalk, WeCom, and Tencent Meeting.',
    pluginMatchers: [
      '@deepseek-ai/dsh-feishu',
      '@deepseek-ai/dsh-dingtalk',
      '@deepseek-ai/dsh-wecom',
      '@deepseek-ai/dsh-experimental-im-connector-lark',
      '@deepseek-ai/dsh-experimental-im-connector-qq',
    ],
    pluginBundleName: '@deepseek-ai/dsh-feishu',
    displayPlugins: ['@deepseek-ai/dsh-feishu', '@deepseek-ai/dsh-dingtalk', '@deepseek-ai/dsh-wecom'],
    requires: ['bot-dsh-bot'],
    benchmarkRefs: ['AstrBot', 'Dify Channels', 'Coze'],
    jumpTarget: { kind: 'plugin-bundle', packageName: '@deepseek-ai/dsh-feishu', labelZh: '打开飞书连接器插件页', labelEn: 'Open Feishu Bundle' },
  },
  {
    id: 'bot-webhook-forge',
    domainId: 'channels_bots',
    tier: 3,
    origin: 'official',
    titleZh: 'Forge 与 GitHub/GitLab 事件触发',
    titleEn: 'Forge & GitHub/GitLab Triggers',
    summaryZh: 'DSH 官方可选插件包：接收 PR、Issue 与外部 Webhook 事件自动唤醒 Agent。',
    summaryEn: 'Official optional bundle for GitHub/GitLab PR, issue, and webhook triggers.',
    pluginMatchers: ['@deepseek-ai/dsh-experimental-forge-bundle', '@deepseek-ai/dsh-experimental-webhook-github', '@deepseek-ai/dsh-experimental-forge-github'],
    pluginBundleName: '@deepseek-ai/dsh-experimental-forge-bundle',
    displayPlugins: ['@deepseek-ai/dsh-experimental-forge-bundle', '@deepseek-ai/dsh-experimental-webhook-github'],
    requires: ['bot-dsh-bot'],
    benchmarkRefs: ['Overcut', 'n8n', 'GitHub Copilot Agents'],
    jumpTarget: { kind: 'plugin-bundle', packageName: '@deepseek-ai/dsh-experimental-forge-bundle', labelZh: '打开 Forge 插件页', labelEn: 'Open Forge Bundle' },
  },
  {
    id: 'bot-voice-call',
    domainId: 'channels_bots',
    tier: 3,
    origin: 'custom',
    titleZh: '实时语音电话代理 (Voice Call)',
    titleEn: 'Real-Time Voice Call Agent',
    summaryZh: '自研嵌入 @openai/agents-realtime，提供 Host 端临时会话签发接口与实时语音 Agent 配置。',
    summaryEn: 'Custom @openai/agents-realtime voice agent plugin with Host ephemeral session minting.',
    pluginMatchers: ['@deepseek-ai/dsh-voice-call', 'voice-call'],
    displayPlugins: ['@deepseek-ai/dsh-voice-call'],
    requires: ['bot-dsh-bot'],
    benchmarkRefs: ['OpenAI Realtime Agents', 'LiveKit Agents'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 voice_call_status 检查实时语音代理配置与会话接口状态。',
      promptEn: 'Call voice_call_status to inspect realtime voice call agent readiness.',
      labelZh: '检查实时语音代理',
      labelEn: 'Check Voice Agent',
    },
  },
  {
    id: 'bot-email-agent',
    domainId: 'channels_bots',
    tier: 3,
    origin: 'custom',
    titleZh: '邮件自动收发与智能分拣代理',
    titleEn: 'Autonomous Email Delivery & Triage Agent',
    summaryZh: '自研嵌入 nodemailer 纯 Node SMTP 连接器，支持安全预演（dry_run）与自动发信。',
    summaryEn: 'Custom nodemailer SMTP email connector with safe dry-run preview and automated delivery.',
    pluginMatchers: ['@deepseek-ai/dsh-email-agent', 'email-agent'],
    displayPlugins: ['@deepseek-ai/dsh-email-agent'],
    requires: ['bot-dsh-bot'],
    benchmarkRefs: ['Nodemailer', 'Lindy', 'n8n Email'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 email_smtp_status 检查当前 SMTP 邮件代理配置状态。',
      promptEn: 'Call email_smtp_status to check SMTP email agent configuration.',
      labelZh: '检查邮件代理状态',
      labelEn: 'Check Email Agent',
    },
  },

  // ── 6. Task & Project Governance ──────────────────────────────────────────
  {
    id: 'task-plan-goal',
    domainId: 'tasks_governance',
    tier: 1,
    origin: 'official',
    titleZh: 'Plan 规划、Todo 与 Goal 驱动',
    titleEn: 'Plan Mode, Todo & Goal Loops',
    summaryZh: 'DSH 官方先规划后审批的 Plan 模式、结构化 Todo 清单与多轮 Goal 推进条。',
    summaryEn: 'Official approval-gated Plan Mode, Todo lists, and Goal tracking.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-plan', '@deepseek-ai/dsh-client-ui-goal', '@deepseek-ai/dsh-plan-mode', '@deepseek-ai/dsh-tool-todo'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-plan', '@deepseek-ai/dsh-client-ui-goal', '@deepseek-ai/dsh-tool-todo'],
    benchmarkRefs: ['Devin Planner', 'Claude Code Plan Mode'],
    jumpTarget: { kind: 'panel', panelId: null, labelZh: '前往对话使用 Plan/Goal', labelEn: 'Open Chat' },
  },
  {
    id: 'task-schedule',
    domainId: 'tasks_governance',
    tier: 2,
    origin: 'official',
    titleZh: '定时任务与周期自动化 (Schedule)',
    titleEn: 'Scheduled Tasks & Automation',
    summaryZh: 'DSH 官方独立定时任务面板，管理周期巡检、提醒与自动触发会话执行。',
    summaryEn: 'Official dedicated task scheduler panel for recurring automations.',
    pluginMatchers: ['@deepseek-ai/dsh-schedule', '@deepseek-ai/dsh-client-ui-schedule', 'ui-schedule'],
    displayPlugins: ['@deepseek-ai/dsh-schedule', '@deepseek-ai/dsh-client-ui-schedule'],
    requires: ['task-plan-goal'],
    benchmarkRefs: ['Emdash Cron', 'Temporal'],
    jumpTarget: { kind: 'panel', panelId: 'schedules', labelZh: '打开任务调度面板', labelEn: 'Open Schedules' },
  },
  {
    id: 'task-ledger',
    domainId: 'tasks_governance',
    tier: 2,
    origin: 'custom',
    titleZh: '跨会话任务看板与决策中心 (Task Board)',
    titleEn: 'Cross-Session Task Board & Action Hub',
    summaryZh: '原生 node:sqlite 多项目任务看板与《待你处理》决策中心，支持 DAG 依赖门禁、对外 HTTP MCP、GitHub CLI 同步回写、4 种交互决策卡及多渠道 IM 推送与 409 先到先得防重回执。',
    summaryEn: 'Native node:sqlite multi-project Kanban board and Action Required hub with DAG gating, external HTTP MCP, GitHub CLI sync/writeback, 4 interactive decision card kinds, and cross-channel IM push with atomic 409 deduplication.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-task-board', 'ui-task-board', '@deepseek-ai/dsh-task-ledger', 'task-ledger'],
    pluginBundleName: '@deepseek-ai/dsh-client-ui-task-board',
    displayPlugins: ['@deepseek-ai/dsh-client-ui-task-board'],
    requires: ['task-plan-goal'],
    benchmarkRefs: ['Agent Board', 'Backlog.md', 'mcp-server-box'],
    jumpTarget: {
      kind: 'panel',
      panelId: 'task-board',
      labelZh: '打开任务看板',
      labelEn: 'Open Task Board',
    },
  },
  {
    id: 'task-bg-jobs',
    domainId: 'tasks_governance',
    tier: 2,
    origin: 'official',
    titleZh: '后台长任务与流式观测 (Jobs)',
    titleEn: 'Background Jobs & Live Output',
    summaryZh: 'DSH 官方后台任务管理器，监控长耗时编译、服务进程与实时日志流。',
    summaryEn: 'Official background command manager with live streaming output panels.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-jobs', '@deepseek-ai/dsh-jobs', 'ui-jobs'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-jobs', '@deepseek-ai/dsh-jobs'],
    requires: ['task-plan-goal'],
    benchmarkRefs: ['Temporal', 'OpenHands'],
    jumpTarget: { kind: 'panel', panelId: null, labelZh: '进入工作台查看 Jobs', labelEn: 'Open Chat' },
  },
  {
    id: 'task-issue-sync',
    domainId: 'tasks_governance',
    tier: 3,
    origin: 'official',
    titleZh: '外部协作同步 (Linear / Notion / 腾讯文档)',
    titleEn: 'External Issue & Doc Sync',
    summaryZh: 'DSH 官方连接器包：连接 Linear、Notion 与腾讯文档，将需求同步进 Agent 流。',
    summaryEn: 'Official connector bundles for Linear, Notion, and Tencent Docs.',
    pluginMatchers: ['@deepseek-ai/dsh-linear', '@deepseek-ai/dsh-notion', '@deepseek-ai/dsh-tencent-docs'],
    pluginBundleName: '@deepseek-ai/dsh-linear',
    displayPlugins: ['@deepseek-ai/dsh-linear', '@deepseek-ai/dsh-notion', '@deepseek-ai/dsh-tencent-docs'],
    requires: ['task-ledger'],
    benchmarkRefs: ['Emdash Trackers', 'Overcut'],
    jumpTarget: { kind: 'plugin-bundle', packageName: '@deepseek-ai/dsh-linear', labelZh: '打开 Linear 插件页', labelEn: 'Open Linear Bundle' },
  },
  {
    id: 'task-pr-autopilot',
    domainId: 'tasks_governance',
    tier: 3,
    origin: 'custom',
    titleZh: '多仓库 PR 自动审查与合并流水线',
    titleEn: 'Multi-Repo PR Review & Merge Autopilot',
    summaryZh: '自研嵌入 octokit 全功能 GitHub SDK，支持跨仓库拉取 PR、审查 Diff、提交评论与 CI 门控安全合并。',
    summaryEn: 'Custom Octokit-powered multi-repo PR inspection, automated review, and CI-gated merge autopilot.',
    pluginMatchers: ['@deepseek-ai/dsh-pr-autopilot', 'pr-autopilot'],
    displayPlugins: ['@deepseek-ai/dsh-pr-autopilot'],
    requires: ['task-ledger'],
    benchmarkRefs: ['Octokit', 'Devin', 'Kepler'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请使用 pr_list_open 查看指定 GitHub 仓库当前打开的 Pull Request 列表。',
      promptEn: 'Use pr_list_open to list open pull requests in a target GitHub repository.',
      labelZh: '启动 PR 自动审查',
      labelEn: 'Run PR Autopilot',
    },
  },

  // ── 7. Knowledge, Memory & Skills ─────────────────────────────────────────
  {
    id: 'know-mcp',
    domainId: 'knowledge_skills',
    tier: 1,
    origin: 'official',
    titleZh: 'MCP 工具集群与 OAuth 凭据托管',
    titleEn: 'MCP Server Fleet & Credentials',
    summaryZh: 'DSH 官方 MCP Server 管理器，支持本地/远程工具发现与 OAuth/Token 凭据注入。',
    summaryEn: 'Official MCP server lifecycle manager with OAuth account and credentials.',
    pluginMatchers: ['@deepseek-ai/dsh-mcp-manager', '@deepseek-ai/dsh-mcp-account', 'mcp-manager'],
    pluginBundleName: '@deepseek-ai/dsh-client-ui-connectors',
    displayPlugins: ['@deepseek-ai/dsh-mcp-manager', '@deepseek-ai/dsh-mcp-account'],
    benchmarkRefs: ['MCP', 'Claude Code', 'Cursor'],
    jumpTarget: { kind: 'plugin-bundle', packageName: '@deepseek-ai/dsh-client-ui-connectors', labelZh: '打开连接器与 MCP 页', labelEn: 'Open Connectors' },
  },
  {
    id: 'know-skills',
    domainId: 'knowledge_skills',
    tier: 1,
    origin: 'official',
    titleZh: 'Skills 技能体系（后续独立地图）',
    titleEn: 'Skills Registry & Discovery',
    summaryZh: 'DSH 官方 SKILL.md 渐进式披露加载体系，后续将独立推出 Skills 能力地图。',
    summaryEn: 'Official progressive-disclosure SKILL.md loader for the upcoming Skills Map.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-skill', '@deepseek-ai/dsh-skill-filesystem', '@deepseek-ai/dsh-tool-skill'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-skill', '@deepseek-ai/dsh-skill-filesystem'],
    benchmarkRefs: ['Claude Skills', 'Agent Skills Spec'],
    jumpTarget: { kind: 'plugin-list', labelZh: '打开插件管理', labelEn: 'Open Plugins' },
  },
  {
    id: 'know-web-search',
    domainId: 'knowledge_skills',
    tier: 2,
    origin: 'official',
    titleZh: '联网搜索与网页抓取',
    titleEn: 'Web Search & HTTP Fetch',
    summaryZh: 'DSH 官方联网搜索与网页正文抓取，为 Agent 提供实时外部知识。',
    summaryEn: 'Official real-time web search and HTTP page fetching.',
    pluginMatchers: ['@deepseek-ai/dsh-tool-web', '@deepseek-ai/dsh-client-ui-settings-web-search'],
    pluginItemId: 'web-search',
    displayPlugins: ['@deepseek-ai/dsh-tool-web', '@deepseek-ai/dsh-client-ui-settings-web-search'],
    requires: ['know-mcp'],
    benchmarkRefs: ['Dify Search', 'Perplexity'],
    jumpTarget: { kind: 'plugin-item', itemId: 'web-search', labelZh: '打开联网搜索配置', labelEn: 'Open Web Search' },
  },
  {
    id: 'know-skill-broker',
    domainId: 'knowledge_skills',
    tier: 3,
    origin: 'custom',
    titleZh: 'Autonomous Skill Broker 技能路由',
    titleEn: 'Autonomous Skill Broker',
    summaryZh: '自研通过 Seeflow 热挂载项目技术栈指纹识别与按需技能/MCP 懒加载路由。',
    summaryEn: 'Custom project-fingerprinted skill and lazy MCP hot-mounting from Seeflow.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-seeflow'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-seeflow'],
    requires: ['know-skills'],
    benchmarkRefs: ['Seeflow Skill Broker', 'Mastra'],
    jumpTarget: { kind: 'panel', panelId: 'seeflow', labelZh: '前往 Seeflow 配置', labelEn: 'Open Seeflow' },
  },
  {
    id: 'know-session-search',
    domainId: 'knowledge_skills',
    tier: 2,
    origin: 'official',
    titleZh: '跨会话全文检索',
    titleEn: 'Cross-Session Full-Text Search',
    summaryZh: 'DSH 官方可选插件：基于 SQLite 的跨历史会话全文关键词检索。',
    summaryEn: 'Official optional bundle for SQLite full-text search across past sessions.',
    pluginMatchers: ['@deepseek-ai/dsh-experimental-session-search'],
    pluginBundleName: '@deepseek-ai/dsh-experimental-session-search',
    displayPlugins: ['@deepseek-ai/dsh-experimental-session-search'],
    requires: ['know-skills'],
    benchmarkRefs: ['LobeChat Search', 'Cursor History'],
    jumpTarget: { kind: 'plugin-bundle', packageName: '@deepseek-ai/dsh-experimental-session-search', labelZh: '打开会话检索插件页', labelEn: 'Open Search Bundle' },
  },
  {
    id: 'know-vector-rag',
    domainId: 'knowledge_skills',
    tier: 3,
    origin: 'custom',
    titleZh: '多源企业知识库与混合向量 RAG',
    titleEn: 'Multi-Source Knowledge Base & Hybrid RAG',
    summaryZh: '自研嵌入 node:sqlite 文档切片、BM25 词法 + 本地余弦向量混合召回与 RRF 重排序管线，挂载私有文档与知识库。',
    summaryEn: 'Custom SQLite document chunking, hybrid BM25 + local cosine vector retrieval, and RRF reranking knowledge base.',
    pluginMatchers: ['@deepseek-ai/dsh-rag-knowledge', 'rag-knowledge', 'dsh-vector-kb'],
    displayPlugins: ['@deepseek-ai/dsh-rag-knowledge'],
    requires: ['know-session-search'],
    benchmarkRefs: ['Alma sqlite-vec', 'Dify Knowledge', 'RagFlow'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 rag_list_collections 查看当前已索引的知识库集合与分片数量。',
      promptEn: 'Call rag_list_collections to inspect indexed RAG knowledge collections.',
      labelZh: '查看知识库 RAG',
      labelEn: 'Inspect Knowledge RAG',
    },
  },
  {
    id: 'know-prompts-people',
    domainId: 'knowledge_skills',
    tier: 2,
    origin: 'custom',
    titleZh: 'Prompt Apps 模板、人物图谱与倒后镜足迹',
    titleEn: 'Prompt Apps, People Graph & Rearview Ledger',
    summaryZh: '自研可复用提示词微应用模板库（{{var}} 渲染）、联系人实体图谱（People）与封闭词表零隐私泄露执行足迹账本（Rearview）。',
    summaryEn: 'Custom reusable Prompt Apps templates, People contact entity graph, and closed-vocabulary zero-PII Rearview footprint ledger.',
    pluginMatchers: ['@deepseek-ai/dsh-prompts-people', 'prompts-people'],
    displayPlugins: ['@deepseek-ai/dsh-prompts-people'],
    requires: ['know-skills'],
    benchmarkRefs: ['Alma Prompts/People/Rearview'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 prompt_list 与 people_search 查看已保存的提示词模板与联系人图谱。',
      promptEn: 'Call prompt_list and people_search to inspect saved Prompt Apps and People contacts.',
      labelZh: '查看模板与人物库',
      labelEn: 'Inspect Prompts & People',
    },
  },
  {
    id: 'know-episodic-memory',
    domainId: 'knowledge_skills',
    tier: 3,
    origin: 'custom',
    titleZh: '长期情景与用户画像记忆层',
    titleEn: 'Episodic & User-Profile Memory Layer',
    summaryZh: '自研嵌入 @langchain/langgraph Store + node:sqlite 持久化记忆层，支持跨会话保存与按需召回。',
    summaryEn: 'Custom @langchain/langgraph Store backed by node:sqlite for cross-session episodic memory recall.',
    pluginMatchers: ['@deepseek-ai/dsh-episodic-memory', 'episodic-memory'],
    displayPlugins: ['@deepseek-ai/dsh-episodic-memory'],
    requires: ['know-session-search'],
    benchmarkRefs: ['LangGraph Store', 'Mem0', 'Letta'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 memory_list_namespaces 查看当前持久化长期记忆库中的命名空间与条目数。',
      promptEn: 'Call memory_list_namespaces to inspect stored long-term episodic memories.',
      labelZh: '查看长期记忆库',
      labelEn: 'Inspect Episodic Memory',
    },
  },
  {
    id: 'know-lesson-gate-giant',
    domainId: 'knowledge_skills',
    tier: 3,
    origin: 'custom',
    titleZh: '站在巨人肩膀 · 科技树与防错经验领航',
    titleEn: 'Standing on Giants Tech-Tree & Error Guard',
    summaryZh: '融合无头 lesson-gate 全自动守护与右侧栏 LessonDeck：自动装载科技树成熟卡带、防投毒技能提纯、四时刻防错与一键挂机进化。',
    summaryEn: 'Fuses automatic headless lesson-gate protection with the right-sidebar LessonDeck navigator for tech-tree cartridges, workflow guidance, and idle learning.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-sidebar-lessondeck', 'ui-sidebar-lessondeck', 'lesson-gate'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-sidebar-lessondeck'],
    requires: ['know-skills'],
    benchmarkRefs: ['LessonDeck', 'lesson-gate', 'Mastra'],
    jumpTarget: {
      kind: 'right-sidebar-tab',
      tabKind: 'lessondeck',
      labelZh: '打开右侧巨人领航栏',
      labelEn: 'Open LessonDeck Sidebar',
    },
  },

  // ── 8. Security & Observability ───────────────────────────────────────────
  {
    id: 'sec-sandbox-perm',
    domainId: 'observability_security',
    tier: 1,
    origin: 'official',
    titleZh: '权限预设、沙箱与密钥脱敏',
    titleEn: 'Permissions, Sandbox & Secret Masking',
    summaryZh: 'DSH 官方分层权限策略、Windows ACL/bwrap 沙箱隔离与对话中敏感凭据自动打码。',
    summaryEn: 'Official permission presets, OS sandboxing, and automatic secret masking.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-permission-presets', '@deepseek-ai/dsh-client-ui-secret-mask', '@deepseek-ai/dsh-sandbox'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-permission-presets', '@deepseek-ai/dsh-client-ui-secret-mask'],
    benchmarkRefs: ['Overcut', 'Claude Code Sandbox'],
    jumpTarget: { kind: 'plugin-item', itemId: 'shell', labelZh: '打开执行与安全配置', labelEn: 'Open Shell Config' },
  },
  {
    id: 'sec-trajectory-stats',
    domainId: 'observability_security',
    tier: 2,
    origin: 'official',
    titleZh: '执行轨迹、Token 计量与会话统计',
    titleEn: 'Trajectories, Token Meter & Stats',
    summaryZh: 'DSH 官方工具调用轨迹视图、轮次大纲、Token 消耗统计与会话日志导出。',
    summaryEn: 'Official tool trajectory viewer, turn outline, token metering, and log export.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-trajectory', '@deepseek-ai/dsh-session-stats', '@deepseek-ai/dsh-session-log-export'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-trajectory', '@deepseek-ai/dsh-session-stats'],
    requires: ['sec-sandbox-perm'],
    benchmarkRefs: ['LangSmith', 'Kepler Agent Graph'],
    jumpTarget: { kind: 'panel', panelId: null, labelZh: '进入工作台查看轨迹', labelEn: 'Open Chat' },
  },
  {
    id: 'sec-plugin-market',
    domainId: 'observability_security',
    tier: 2,
    origin: 'custom',
    titleZh: '插件热管理与能力地图',
    titleEn: 'Plugin Manager & Capability Map',
    summaryZh: 'DSH 插件热管理 + 自研交互式《能力地图》科技树，实时盘点全平台能力。',
    summaryEn: 'Plugin lifecycle manager paired with custom live Capability Map.',
    pluginMatchers: ['@deepseek-ai/dsh-client-ui-plugin-manager', '@deepseek-ai/dsh-client-ui-capability-map'],
    displayPlugins: ['@deepseek-ai/dsh-client-ui-plugin-manager', '@deepseek-ai/dsh-client-ui-capability-map'],
    requires: ['sec-sandbox-perm'],
    benchmarkRefs: ['Dify Plugin Market', 'LobeChat Plugins'],
    jumpTarget: { kind: 'panel', panelId: 'plugins', labelZh: '打开插件管理', labelEn: 'Open Plugins' },
  },
  {
    id: 'sec-auto-eval',
    domainId: 'observability_security',
    tier: 3,
    origin: 'official',
    titleZh: '自动审查与 OTel 追踪',
    titleEn: 'Auto-Review & OTel Telemetry',
    summaryZh: 'DSH 官方可选插件包：自动化输出审查与 OpenTelemetry 分布式追踪。',
    summaryEn: 'Official optional bundle for automated output review and OTel tracing.',
    pluginMatchers: ['@deepseek-ai/dsh-experimental-auto-review', '@deepseek-ai/dsh-telemetry-otel'],
    pluginBundleName: '@deepseek-ai/dsh-experimental-auto-review',
    displayPlugins: ['@deepseek-ai/dsh-experimental-auto-review', '@deepseek-ai/dsh-telemetry-otel'],
    requires: ['sec-trajectory-stats'],
    benchmarkRefs: ['LangSmith', 'OpenTelemetry'],
    jumpTarget: { kind: 'plugin-bundle', packageName: '@deepseek-ai/dsh-experimental-auto-review', labelZh: '打开自动审查插件页', labelEn: 'Open Auto-Review Bundle' },
  },
  {
    id: 'sec-budget-circuit',
    domainId: 'observability_security',
    tier: 3,
    origin: 'custom',
    titleZh: 'Token 预算熔断、成本归因与 RTK 省流',
    titleEn: 'Budget Caps, Cost Attribution & RTK Compression',
    summaryZh: '自研嵌入 node:sqlite 预算账本，支持按会话/Bot 设定硬性 Token 与费用上限自动熔断，并提供 RTK 风格 CLI 输出压缩省流。',
    summaryEn: 'Custom SQLite budget ledger with hard per-scope token/USD circuit breakers and RTK-style CLI output compression.',
    pluginMatchers: ['@deepseek-ai/dsh-budget-guard', 'budget-guard', 'dsh-cost-governor'],
    displayPlugins: ['@deepseek-ai/dsh-budget-guard'],
    requires: ['sec-trajectory-stats'],
    benchmarkRefs: ['Alma RTK/Usage', 'Langfuse', 'Helicone'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 budget_status 查看当前全平台 Token 消耗、RTK 省流统计与预算熔断状态。',
      promptEn: 'Call budget_status to inspect token usage, RTK savings, and budget circuit breaker state.',
      labelZh: '查看预算与省流账本',
      labelEn: 'Inspect Budget Guard',
    },
  },
  {
    id: 'sec-secrets-hooks',
    domainId: 'observability_security',
    tier: 2,
    origin: 'custom',
    titleZh: 'AES-256 密钥保险箱与生命周期 Hooks',
    titleEn: 'AES-256 Secrets Vault & Lifecycle Hooks',
    summaryZh: '自研本地 AES-256-GCM 加密密钥保险箱（零明文列表泄露）与工具/轮次/退出生命周期事件钩子引擎。',
    summaryEn: 'Custom AES-256-GCM encrypted local Secrets Vault with masked listings and lifecycle event hooks.',
    pluginMatchers: ['@deepseek-ai/dsh-secrets-hooks', 'secrets-hooks'],
    displayPlugins: ['@deepseek-ai/dsh-secrets-hooks'],
    requires: ['sec-sandbox-perm'],
    benchmarkRefs: ['Alma Secrets/Hooks', '1Password CLI', 'Claude Code Hooks'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 secrets_list 与 hooks_list 检查当前加密密钥库与生命周期钩子配置。',
      promptEn: 'Call secrets_list and hooks_list to inspect encrypted secrets and lifecycle hooks.',
      labelZh: '查看密钥库与钩子',
      labelEn: 'Inspect Secrets & Hooks',
    },
  },
  {
    id: 'sec-guardrails-owasp',
    domainId: 'observability_security',
    tier: 3,
    origin: 'custom',
    titleZh: 'AI 护栏与提示注入防护引擎',
    titleEn: 'OWASP Guardrails & Prompt Injection Defense',
    summaryZh: '自研嵌入 @openai/agents 护栏契约与 OWASP Agentic 规则引擎，支持输入注入扫描、工具风险评分与密钥脱敏。',
    summaryEn: 'Custom @openai/agents guardrail engine with OWASP prompt-injection scanning, tool risk scoring, and secret DLP.',
    pluginMatchers: ['@deepseek-ai/dsh-guardrails', 'guardrails'],
    displayPlugins: ['@deepseek-ai/dsh-guardrails'],
    requires: ['sec-sandbox-perm'],
    benchmarkRefs: ['OpenAI Agents Guardrails', 'OWASP Agentic 2026'],
    jumpTarget: {
      kind: 'chat-prompt',
      promptZh: '请调用 guardrails_scan_input 测试一段文本的提示注入与风险评分结果。',
      promptEn: 'Call guardrails_scan_input to test prompt injection scanning and risk scoring.',
      labelZh: '测试 AI 安全护栏',
      labelEn: 'Test AI Guardrails',
    },
  },
]

/**
 * Heuristic classifier for newly installed third-party or custom plugins that
 * have not yet been manually added to CAPABILITY_CATALOG.
 */
export function classifyUnknownPlugin(packageName: string): CapabilityDomainId {
  const lower = packageName.toLowerCase()
  if (/(bot|feishu|lark|dingtalk|wecom|telegram|qq|discord|slack|webhook|im-|mail|voice-call)/u.test(lower)) {
    return 'channels_bots'
  }
  if (/(ppt|word|docx|xlsx|excel|pdf|office|document|report|deliverable|present|deploy)/u.test(lower)) {
    return 'deliverables'
  }
  if (/(cua|computer|desktop|browser|playwright|stagehand|runner|terminal|shell|bash|pwsh|ssh|e2b|microvm)/u.test(lower)) {
    return 'execution'
  }
  if (/(a2ui|voice|speech|tts|stt|read-aloud|chat|sidebar|theme|liveshare|media|ui-)/u.test(lower)) {
    return 'ui_interaction'
  }
  if (/(task|ledger|schedule|cron|goal|plan|todo|job|linear|notion|pr-)/u.test(lower)) {
    return 'tasks_governance'
  }
  if (/(skill|mcp|memory|mem0|rag|search|knowledge|broker|lesson-gate|lessondeck)/u.test(lower)) {
    return 'knowledge_skills'
  }
  if (/(seeflow|subagent|team|orchestr|workflow|worktree|forge|codex|claude-code|a2a|durable)/u.test(lower)) {
    return 'orchestration'
  }
  return 'observability_security'
}
