/**
 * Shared types, built-in Playbook definitions, and self-contained prompt builders
 * for the DSH LessonDeck right-sidebar navigator and automatic lesson-gate Host bridge.
 */

export interface LessonDeckPrefs {
  readonly autoGiantMode: boolean
  readonly autoPersonalRadar: boolean
  readonly autoCloudSync: boolean
  readonly autoDistillAndTree: boolean
}

export const DEFAULT_LESSONDECK_PREFS: LessonDeckPrefs = {
  autoGiantMode: true,
  autoPersonalRadar: true,
  autoCloudSync: true,
  autoDistillAndTree: true,
}

export interface DeckPlaybookStage {
  readonly name: string
  readonly goal: string
  readonly handoff: string
  readonly promptTemplate: string
}

export interface DeckPlaybook {
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly stages: readonly DeckPlaybookStage[]
}

export interface DeckCleanCard {
  readonly id: string
  readonly kind: string
  readonly title: string
  readonly summary: string
  readonly copyText: string
  readonly trustBadge: 'pure_knowledge' | 'external_links' | 'has_scripts'
}

export interface DeckTechTreeSummary {
  readonly treeId: string
  readonly name: string
  readonly category: string
  readonly totalNodes: number
  readonly litNodes: number
  readonly cartridgeCount: number
  readonly languages: readonly string[]
}

export interface DeckTechCartridge {
  readonly id: string
  readonly language: string
  readonly repoFullName: string
  readonly tierProfile: string
  readonly score: number
  readonly summary: string
}

export interface DeckTechNodeItem {
  readonly nodeId: string
  readonly title: string
  readonly summary: string
  readonly lit: boolean
  readonly languages: readonly string[]
  readonly cartridges: readonly DeckTechCartridge[]
}

export interface DeckTechTreeDetail {
  readonly treeId: string
  readonly name: string
  readonly description: string
  readonly nodes: readonly DeckTechNodeItem[]
}

export interface DeckLearnRuntime {
  readonly running: boolean
  readonly stopping: boolean
  readonly elapsedSec: number
  readonly remainingSec: number | null
  readonly stageLabel: string
  readonly defaultModel: string
  readonly models: readonly string[]
  readonly latestLine: string
}

export interface LessonDeckOverviewPayload {
  readonly ok: boolean
  readonly bridgeOnline: boolean
  readonly bridgePort: number
  readonly gateVersion: string
  readonly gateBinHint: string
  readonly ghAuthenticated: boolean
  readonly ghMessage: string
  readonly cwd: string
  readonly projectProtected: boolean
  readonly projectStacks: readonly string[]
  readonly counts: {
    readonly lessons: number
    readonly rules: number
    readonly skillItems: number
    readonly sourceRepos: number
    readonly refinedSpecs: number
  }
  readonly prefs: LessonDeckPrefs
  readonly learn: DeckLearnRuntime
  readonly trees: readonly DeckTechTreeSummary[]
  readonly cards: readonly DeckCleanCard[]
  readonly error?: string
}

export const BUILTIN_DSH_PLAYBOOKS: readonly DeckPlaybook[] = [
  {
    id: 'giant-new-feature',
    title: '站在巨人肩膀 · 建新项目或大功能',
    summary: '先澄清歧义、再匹配科技树成熟底座与界面风格、最后装配验证，拒绝从零造轮子',
    stages: [
      {
        name: '1. 澄清边界',
        goal: '列出关键假设并用 2~3 道选择题对齐范围',
        handoff: '已确认的需求范围与技术栈选型',
        promptTemplate: '请先阅读当前工作区结构与规范，针对我要做的需求列出关键假设；若有 2 种以上合理方案，请给简短选择题让我拍板，先不要直接改代码。',
      },
      {
        name: '2. 匹配巨人底座',
        goal: '检索本地科技树成熟卡带与避坑简报，未覆盖则外科提取成熟开源方案',
        handoff: '选定的成熟模块卡带与防错清单',
        promptTemplate: '请运行 `{gateCmd} giant consult "<本次需求关键词>" --project "{cwd}"`，优先装载本地科技树已点亮的成熟模块与团队经验，严禁从零手搓核心轮子。',
      },
      {
        name: '3. 最小装配与门禁',
        goal: '将成熟模块装配进项目并通过防错体检与真实单测',
        handoff: '通过构建、单测与防错检查的交付代码',
        promptTemplate: '请按外科手术式最小改动完成装配实现，完成后依次运行项目单测与 `{gateCmd} check "{cwd}"`，确保零新增隐患后再汇报。',
      },
    ],
  },
  {
    id: 'giant-completeness-audit',
    title: '老项目完备度与防错深度体检',
    summary: '对照简配/标配/满配成熟度矩阵排查老项目短板与已知高频坑',
    stages: [
      {
        name: '1. 装入防错与识栈',
        goal: '确保当前项目装好最新防错规则与栈指纹',
        handoff: '.lesson-gate 规则清单与栈列表',
        promptTemplate: '请对当前项目执行 `{gateCmd} apply "{cwd}"` 并运行 `{gateCmd} check "{cwd}"`，汇报当前命中的高风险隐患。',
      },
      {
        name: '2. 简配-标配-满配评估',
        goal: '对照成熟开源基准评估核心模块的完备度缺口',
        handoff: '按优先级排序的补强清单',
        promptTemplate: '请运行 `{gateCmd} giant consult "项目核心架构完备度体检" --project "{cwd}"`，按「简配 / 标配 / 满配」列出最值得补强的 3 个短板让我决策。',
      },
    ],
  },
  {
    id: 'release-gate-flow',
    title: '发版前全链路验证流',
    summary: '版本号单一事实源核对、防错硬门禁扫描与构建测试回归',
    stages: [
      {
        name: '1. 硬门禁与静态检查',
        goal: '清零机器防错规则告警与类型错误',
        handoff: '零阻塞告警的静态检查报告',
        promptTemplate: '请运行 `{gateCmd} check "{cwd}"` 以及项目的 typecheck / lint，修复所有阻塞级问题。',
      },
      {
        name: '2. 构建与核心回归测试',
        goal: '执行真实构建产物打包与核心单测验证',
        handoff: '可发布的干净构建状态',
        promptTemplate: '请执行当前项目的生产构建与核心回归测试，核对版本号与变更文档一致后输出简明发版摘要。',
      },
    ],
  },
]

/**
 * Build a self-contained Standing-on-Giants prompt ready to send directly into a DSH session.
 * @param goal - User's plain-language goal.
 * @param cwd - Session working directory.
 * @param gateCmd - Resolved lesson-gate CLI prefix on the Host.
 * @returns Self-contained prompt string with non-skipping constraints.
 */
export function buildGiantConsultPrompt(goal: string, cwd: string, gateCmd: string): string {
  const cleanGoal = goal.trim() || '请基于当前工作区分析下一步核心实现方案'
  const projArg = cwd.trim() ? `"${cwd.trim()}"` : '"."'
  const cmd = gateCmd.trim() || 'lesson-gate'
  const escapedGoal = cleanGoal.replace(/"/g, "'")
  return [
    '请按《站在巨人肩膀》模式推进以下任务，禁止跳过查库直接从零手搓代码：',
    '',
    `【目标需求】${cleanGoal}`,
    cwd.trim() ? `【项目目录】${cwd.trim()}` : '',
    '',
    `1. 先运行 \`${cmd} giant consult "${escapedGoal}" --project ${projArg}\`，检索本地科技树已点亮的最佳实践卡带、正向工程规范与必避的坑。`,
    '2. 若存在 2 种以上架构取舍，用简短选择题让我拍板；优先装载成熟模块而非手写底层轮子。',
    `3. 完成编码后运行真实构建/测试及 \`${cmd} check ${projArg}\` 验证通过后再汇报。`,
  ].filter(Boolean).join('\n')
}

/**
 * Build a prompt that mounts a specific Tech-Tree node cartridge into the active DSH workspace.
 * @param treeId - Tech-tree identifier.
 * @param nodeId - Node identifier inside the tree.
 * @param nodeTitle - Human-readable node title.
 * @param language - Target language slot (optional).
 * @param cwd - Session working directory.
 * @param gateCmd - Resolved lesson-gate CLI prefix on the Host.
 * @returns Self-contained mounting prompt for the DSH agent.
 */
export function buildMountTechNodePrompt(
  treeId: string,
  nodeId: string,
  nodeTitle: string,
  language: string,
  cwd: string,
  gateCmd: string,
): string {
  const cmd = gateCmd.trim() || 'lesson-gate'
  const projArg = cwd.trim() ? `"${cwd.trim()}"` : '"."'
  const langFlag = language.trim() ? ` --lang ${language.trim()}` : ''
  return [
    `请将科技树成熟模块「${nodeTitle}」（\`${treeId}/${nodeId}\`）装载并融合到当前项目中：`,
    '',
    `1. 若该节点对应语言槽位尚未点亮，先运行：\`${cmd} tech-tree learn ${treeId}/${nodeId}${langFlag}\``,
    `2. 物理装载成熟解耦卡带到工作区：\`${cmd} tech-tree mount ${treeId}/${nodeId} --project ${projArg}${langFlag}\``,
    '3. 检查装载后的模块接口契约，用最薄的胶水代码接入当前业务并运行测试验证。',
  ].join('\n')
}

/**
 * Interpolate `{gateCmd}` and `{cwd}` placeholders inside a Playbook stage template.
 * @param stage - Selected Playbook stage.
 * @param prevStage - Immediately preceding stage for handoff context, if any.
 * @param cwd - Session working directory.
 * @param gateCmd - Resolved lesson-gate CLI prefix.
 * @returns Ready-to-send prompt string.
 */
export function buildPlaybookStagePrompt(
  stage: DeckPlaybookStage,
  prevStage: DeckPlaybookStage | undefined,
  cwd: string,
  gateCmd: string,
): string {
  const cmd = gateCmd.trim() || 'lesson-gate'
  const cleanCwd = cwd.trim() || '.'
  const body = stage.promptTemplate
    .replaceAll('{gateCmd}', cmd)
    .replaceAll('{cwd}', cleanCwd)
  if (!prevStage) return body
  return `（承接上一阶段「${prevStage.name}」产出：${prevStage.handoff}）\n${body}`
}
