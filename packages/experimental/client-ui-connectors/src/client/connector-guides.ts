/**
 * Structured, up-to-date setup and usage guides for every official DSH connector.
 * Covers both Simplified Chinese (zh) and English (fallback for all other locales).
 */
import type { ConnectorId } from './connectors.ts'

export interface ConnectorGuideLocaleContent {
  readonly badge: string
  readonly summary: string
  readonly endpointOrCliLabel: string
  readonly endpointOrCliValue: string
  readonly prerequisites: readonly string[]
  readonly installSteps: readonly string[]
  readonly authSteps: readonly string[]
  readonly examplePrompts: readonly string[]
  readonly troubleshooting: readonly string[]
}

export interface ConnectorGuideDefinition {
  readonly id: ConnectorId
  readonly packageName: string
  readonly cliCommand: string
  readonly zh: ConnectorGuideLocaleContent
  readonly en: ConnectorGuideLocaleContent
}

export const CONNECTOR_GUIDES: Readonly<Record<ConnectorId, ConnectorGuideDefinition>> = {
  feishu: {
    id: 'feishu',
    packageName: '@deepseek-ai/dsh-feishu',
    cliCommand: 'pnpm dsh plugin --profile web add @deepseek-ai/dsh-feishu',
    zh: {
      badge: '官方 CLI + Skill',
      summary: '通过飞书官方 lark-cli (@larksuite/cli) 接入飞书文档、多维表格、日程、消息与搜索等能力，本地凭据与终端共享。',
      endpointOrCliLabel: '底层工具',
      endpointOrCliValue: 'lark-cli (@larksuite/cli)',
      prerequisites: [
        '支持 macOS 与 Windows x64 平台，需要有效的飞书个人或企业账号。',
        '首次使用需准备或新建一个飞书开放平台应用（可通过授权引导自动完成）。',
      ],
      installSteps: [
        '点击当前页面或弹窗底部的「安装插件」，等待安装完成后点击「立即启用」。',
        '若 pnpm 提示拦截了 @larksuite/cli 的安装脚本，点击「允许这些脚本并重试」；本地源码安装模式下，插件启用后也会自动下载并校验 lark-cli 可执行文件。',
      ],
      authSteps: [
        '启用后在侧栏点击「飞书」进入插件详情页，找到「飞书账号」区块。',
        '第一步：点击「关联应用」（底层执行 lark-cli config init --new），按浏览器提示新建或选择飞书应用。',
        '第二步：点击「登录」（底层执行 lark-cli auth login），在浏览器通过 Device Flow 完成账号授权（最长等待 10 分钟）。',
        '状态变为「已连接」后，即可在对话中直接让 Agent 调用飞书能力。',
      ],
      examplePrompts: [
        '帮我搜索飞书里最近一周关于“需求评审”的云文档，并总结核心结论。',
        '查看我今天和明天的飞书日程，列出有冲突的时间段。',
        '读取这个飞书文档链接的内容，并把待办事项整理成表格。',
      ],
      troubleshooting: [
        '若提示缺少部分权限，可按提示在飞书开放平台应用后台补齐权限后重新点击「登录」。',
        '退出登录会同步退出本机终端中的 lark-cli 登录状态；若下载二进制失败，可在详情页点击「重试」。',
      ],
    },
    en: {
      badge: 'Official CLI + Skill',
      summary: 'Connects Feishu docs, Bitable, calendar, messages, and search through the official lark-cli (@larksuite/cli), sharing local credentials with your terminal.',
      endpointOrCliLabel: 'Underlying CLI',
      endpointOrCliValue: 'lark-cli (@larksuite/cli)',
      prerequisites: [
        'Supported on macOS and Windows x64 with a valid Feishu/Lark account.',
        'Requires linking an app in the Feishu Open Platform (guided during setup).',
      ],
      installSteps: [
        'Click "Install plugin" and choose "Enable now" once installation completes.',
        'If pnpm blocks the @larksuite/cli build script, click "Allow these scripts and retry". In local link mode, the plugin downloads and verifies lark-cli automatically when enabled.',
      ],
      authSteps: [
        'Open the installed Feishu plugin detail page and locate the account section.',
        'Step 1: Click "Link app" (runs lark-cli config init --new) and create or select a Feishu app in your browser.',
        'Step 2: Click "Sign in" (runs lark-cli auth login) and finish the browser Device Flow authorization (up to 10 minutes).',
        'Once the status shows Connected, Feishu skills are immediately available in chat.',
      ],
      examplePrompts: [
        'Search my recent Feishu docs for "product review" and summarize the key decisions.',
        'Check my Feishu calendar for today and tomorrow and highlight any conflicts.',
      ],
      troubleshooting: [
        'If an action reports missing scopes, grant the requested scopes in Feishu Open Platform and sign in again.',
        'Signing out also logs out lark-cli in your local terminal.',
      ],
    },
  },
  wecom: {
    id: 'wecom',
    packageName: '@deepseek-ai/dsh-wecom',
    cliCommand: 'pnpm dsh plugin --profile web add @deepseek-ai/dsh-wecom',
    zh: {
      badge: '官方 CLI + Skill',
      summary: '通过企业微信官方 wecom-cli (@wecom/cli) 接入企业微信文档、日程、会议、待办、微盘与消息能力。',
      endpointOrCliLabel: '底层工具',
      endpointOrCliValue: 'wecom-cli (@wecom/cli)',
      prerequisites: [
        '支持 macOS 与 Windows x64 平台，需要已登录的企业微信客户端用于扫码。',
        '如需使用搜索邮件、文档、会议、微盘或企业成员等能力，若企业开启了审批策略，需经企业管理员审批通过。',
      ],
      installSteps: [
        '点击「安装插件」并在完成后点击「立即启用」（@wecom/cli 使用原生平台包，无需额外构建脚本）。',
        '首次启用时，插件会自动从 WecomTeam/wecom-cli 仓库下载并校验官方技能子指南。',
      ],
      authSteps: [
        '等待子指南下载完成后，进入「企业微信」插件详情页的授权区块。',
        '点击「连接」（底层运行 wecom-cli auth init），页面会给出企业微信官方授权链接/二维码。',
        '使用手机或桌面端企业微信扫码，一键创建并绑定智能机器人（扫码等待超时为 5 分钟）。',
        '区块显示「已授权」与 Bot ID 后即可开始在对话中使用。',
      ],
      examplePrompts: [
        '帮我查一下今天企业微信里的待办和日程安排。',
        '读取这个企业微信文档链接（doc.weixin.qq.com），提炼行动项。',
        '汇总我本周企业微信会议的纪要与跟进事项。',
      ],
      troubleshooting: [
        '若工具调用返回 errcode 853004（token 过期），属于沙箱无法写回刷新后的 token，按 Agent 提示授权沙箱外重跑一次即可，无需重新扫码。',
        'wecom-cli 暂不提供命令行撤销授权；如需切换机器人，可在详情页点击「更换机器人」。',
      ],
    },
    en: {
      badge: 'Official CLI + Skill',
      summary: 'Connects WeCom docs, calendar, meetings, tasks, drive, and messaging via the official wecom-cli (@wecom/cli).',
      endpointOrCliLabel: 'Underlying CLI',
      endpointOrCliValue: 'wecom-cli (@wecom/cli)',
      prerequisites: [
        'Supported on macOS and Windows x64 with the WeCom app ready to scan a QR code.',
        'Certain search scopes (mail, docs, meetings, drive, directory) may require enterprise admin approval.',
      ],
      installSteps: [
        'Click "Install plugin" and then "Enable now".',
        'On first enable, the plugin downloads and verifies official sub-guides from WecomTeam/wecom-cli automatically.',
      ],
      authSteps: [
        'Open the WeCom plugin detail page once skill guides finish downloading.',
        'Click "Connect" (runs wecom-cli auth init) to obtain the work.weixin.qq.com authorization link/QR.',
        'Scan with WeCom within 5 minutes to create and bind the smart bot.',
      ],
      examplePrompts: [
        'Check my WeCom calendar and pending tasks for today.',
        'Read this WeCom document link and list the action items.',
      ],
      troubleshooting: [
        'If a command returns errcode 853004 (token expired), approve the unsandboxed retry requested by the agent so wecom-cli can persist the refreshed token.',
        'Use "Switch bot" on the detail page if you need to bind a different bot.',
      ],
    },
  },
  dingtalk: {
    id: 'dingtalk',
    packageName: '@deepseek-ai/dsh-dingtalk',
    cliCommand: 'pnpm dsh plugin --profile web add @deepseek-ai/dsh-dingtalk',
    zh: {
      badge: '官方 CLI + Skill',
      summary: '通过钉钉官方 dws CLI (DingTalk Workspace CLI) 接入钉钉日程、待办、文档、AI 表格、群聊和通讯录。',
      endpointOrCliLabel: '底层工具',
      endpointOrCliValue: 'dws (DingTalk Workspace CLI)',
      prerequisites: [
        '支持 macOS 与 Windows x64，账号需已加入企业组织。',
        '组织管理员需在钉钉开发者后台「更多 -> 基本信息 -> CLI 设置」中开启「允许成员通过 CLI 访问个人数据」。',
        '若组织尚未开启，可在授权页面点击「立即申请」，管理员收到卡片后可一键开启。',
      ],
      installSteps: [
        '点击「安装插件」并在完成后点击「立即启用」（无需批准构建脚本）。',
        '启用后插件会自动下载固定版本的 dws 可执行文件与官方技能包（优先 GitHub Releases，超时自动切换官方 Gitee 镜像）。',
      ],
      authSteps: [
        '待 dws 与技能包下载就绪后，进入「钉钉」插件详情页的账号区块。',
        '点击「登录」（底层运行 dws auth login --no-browser），打开浏览器中的 login.dingtalk.com 授权页。',
        '选择目标企业组织并确认授权（dws 单次授权等待上限约 6 分钟）。',
        '支持多组织账号切换：已连接状态下点击「登录其他组织」可新增或切换当前组织。',
      ],
      examplePrompts: [
        '用钉钉读取我今天和明天的日程与未完成待办，帮我安排今天的工作优先级。',
        '查询我最近参与的钉钉文档，并把核心要点整理成摘要。',
        '查看项目群里今天的待办事项，列出负责人与截止时间。',
      ],
      troubleshooting: [
        '凭据保存在 ~/.dws 和系统凭据存储中，与终端共享；文件沙箱拒绝写入 ~/.dws 时，按 Agent 提示授权重跑即可，不代表登录失效。',
        '若提示组织未开启 CLI 访问，请先在授权页提交管理员审批后再重新登录。',
      ],
    },
    en: {
      badge: 'Official CLI + Skill',
      summary: 'Connects DingTalk calendar, tasks, docs, AI tables, chats, and directory through the official dws CLI.',
      endpointOrCliLabel: 'Underlying CLI',
      endpointOrCliValue: 'dws (DingTalk Workspace CLI)',
      prerequisites: [
        'Supported on macOS and Windows x64 with an organization DingTalk account.',
        'Org admin must enable CLI access in DingTalk Developer Console (More -> Basic Info -> CLI Settings), or approve the in-flow request card.',
      ],
      installSteps: [
        'Click "Install plugin" and then "Enable now".',
        'The plugin automatically downloads the pinned dws binary and official skills (GitHub Releases with Gitee mirror fallback).',
      ],
      authSteps: [
        'Open the DingTalk plugin detail page after the download completes.',
        'Click "Sign in" (runs dws auth login --no-browser) and open the login.dingtalk.com authorization page.',
        'Pick your organization and approve access (within 6 minutes).',
      ],
      examplePrompts: [
        'Read my DingTalk calendar and open tasks for today and suggest a prioritized schedule.',
        'Summarize the recent DingTalk docs I edited this week.',
      ],
      troubleshooting: [
        'Credentials are stored in ~/.dws and the OS keychain. If sandboxed writes fail, approve the unsandboxed retry.',
      ],
    },
  },
  'tencent-meeting': {
    id: 'tencent-meeting',
    packageName: '@deepseek-ai/dsh-tencent-meeting',
    cliCommand: 'pnpm dsh plugin --profile web add @deepseek-ai/dsh-tencent-meeting',
    zh: {
      badge: '官方 CLI + Skill',
      summary: '通过腾讯会议官方 tmeet (@tencentcloud/tmeet) 管理会议、受邀成员、云录制、文字转写、AI 智能纪要和参会报告。',
      endpointOrCliLabel: '底层工具',
      endpointOrCliValue: 'tmeet (@tencentcloud/tmeet)',
      prerequisites: [
        '支持 macOS 与 Windows x64 平台，需要有效的腾讯会议账号。',
        '拉取云录制、转写和 AI 纪要需账号本身具备相应会议权限或企业版能力。',
      ],
      installSteps: [
        '点击「安装插件」；首次安装时 pnpm 会拦截 @tencentcloud/tmeet 的安装脚本，请点击「允许这些脚本并重试」。',
        '安装完成后点击「立即启用」，插件会自动从 TencentCloud/tencentmeeting-cli 下载并校验官方 tmeet-skill 子指南。',
      ],
      authSteps: [
        '等待子指南下载完成后，进入「腾讯会议」插件详情页的账号区块。',
        '点击「登录」（底层运行 tmeet auth login --no-browser），打开 meeting.tencent.com 官方授权页面。',
        '在浏览器中完成腾讯会议账号登录与授权（tmeet 授权等待上限约 5 分钟）。',
        '显示「已连接」及用户名后即可在对话中直接调用。',
      ],
      examplePrompts: [
        '帮我预约明天下午 3 点的腾讯会议，主题“产品周会”，开启密码保护。',
        '查询我上周所有已结束的腾讯会议录制和 AI 智能纪要，整理出待办事项和负责人。',
        '导出上一场会议的参会报告，统计哪些受邀成员缺席。',
      ],
      troubleshooting: [
        '若调用命令提示登录已过期但插件页仍显示已连接，请先在详情页点击「退出登录」，再重新点击「登录」。',
        'CLI 凭据与本机终端共享，退出登录会同步退出终端侧的 tmeet 会话。',
      ],
    },
    en: {
      badge: 'Official CLI + Skill',
      summary: 'Manages Tencent Meeting schedules, invitees, cloud recordings, transcripts, AI minutes, and attendance reports via official tmeet.',
      endpointOrCliLabel: 'Underlying CLI',
      endpointOrCliValue: 'tmeet (@tencentcloud/tmeet)',
      prerequisites: [
        'Supported on macOS and Windows x64 with a Tencent Meeting account.',
      ],
      installSteps: [
        'Click "Install plugin". When pnpm pauses for @tencentcloud/tmeet build scripts, click "Allow these scripts and retry".',
        'Click "Enable now"; the plugin automatically downloads the official tmeet-skill guides.',
      ],
      authSteps: [
        'Open the Tencent Meeting plugin detail page.',
        'Click "Sign in" (runs tmeet auth login --no-browser) and complete authorization on meeting.tencent.com within 5 minutes.',
      ],
      examplePrompts: [
        'Schedule a Tencent Meeting tomorrow at 3 PM titled "Weekly Sync".',
        'Fetch AI meeting minutes from last week and extract all action items with owners.',
      ],
      troubleshooting: [
        'If a command reports expired credentials while the page shows Connected, sign out first and sign in again.',
      ],
    },
  },
  notion: {
    id: 'notion',
    packageName: '@deepseek-ai/dsh-notion',
    cliCommand: 'pnpm dsh plugin --profile web add @deepseek-ai/dsh-notion',
    zh: {
      badge: '托管 MCP + OAuth',
      summary: '通过 DSH 共用 MCP 管理器直连 Notion 官方托管 MCP 服务，经浏览器 OAuth 授权后读写页面与数据库。',
      endpointOrCliLabel: 'MCP 端点',
      endpointOrCliValue: 'https://mcp.notion.com/mcp',
      prerequisites: [
        '需要有效的 Notion 账号，且对目标 Workspace / 页面具备相应访问权限。',
        '浏览器 OAuth 授权需在运行 DSH Host 的本机浏览器中完成。',
      ],
      installSteps: [
        '点击「安装插件」，等待完成后点击「立即启用」。',
        '插件无需下载本地 CLI，启用后自动将 Notion MCP 注册到共用管理器，工具默认按需加载。',
      ],
      authSteps: [
        '进入「Notion」插件详情页，在「Notion 账号」区块点击「连接 Notion」。',
        '在自动打开的浏览器页面中登录 Notion，选择目标 Workspace 并勾选授权访问的页面范围。',
        '同意授权并看到回调成功提示后，返回 DSH 即可看到状态变为「已连接」。',
      ],
      examplePrompts: [
        '在我的 Notion 里搜索“季度规划”相关页面，汇总当前进度和风险项。',
        '根据这次讨论内容，在 Notion 的项目数据库里新建一条任务记录。',
      ],
      troubleshooting: [
        '若某个页面搜索不到，请确认 OAuth 授权时已勾选该页面或其父级目录，或在详情页点击「退出登录」后重新连接并扩大授权范围。',
        '停用或卸载插件不会删除已保存的 OAuth 凭据；如需彻底清除，请在启用状态下点击「退出登录」。',
      ],
    },
    en: {
      badge: 'Hosted MCP + OAuth',
      summary: 'Connects directly to Notion hosted MCP over Streamable HTTP with browser OAuth authorization.',
      endpointOrCliLabel: 'MCP Endpoint',
      endpointOrCliValue: 'https://mcp.notion.com/mcp',
      prerequisites: [
        'A Notion account with access to the target workspace and pages.',
        'Complete OAuth in a browser running on the same host machine as DSH.',
      ],
      installSteps: [
        'Click "Install plugin" and then "Enable now". No local CLI binary is required.',
      ],
      authSteps: [
        'Open the Notion plugin detail page and click "Connect Notion".',
        'Sign in on Notion, choose the workspace and pages to grant access to, and approve the OAuth callback.',
      ],
      examplePrompts: [
        'Search my Notion workspace for "Q4 Roadmap" and summarize open risks.',
        'Create a new item in my Notion Tasks database based on this conversation.',
      ],
      troubleshooting: [
        'If expected pages are missing, sign out and reconnect to select additional pages in the Notion OAuth prompt.',
      ],
    },
  },
  'tencent-docs': {
    id: 'tencent-docs',
    packageName: '@deepseek-ai/dsh-tencent-docs',
    cliCommand: 'pnpm dsh plugin --profile web add @deepseek-ai/dsh-tencent-docs',
    zh: {
      badge: '托管 MCP + OAuth',
      summary: '通过共用 MCP 管理器接入腾讯文档官方托管 MCP 服务，经浏览器 OAuth 授权后检索与读写腾讯文档。',
      endpointOrCliLabel: 'MCP 端点',
      endpointOrCliValue: 'https://docs.qq.com/openapi/mcp',
      prerequisites: [
        '需要有效的腾讯文档账号（支持微信或 QQ 扫码登录）。',
        '浏览器 OAuth 回调需在运行 DSH Host 的本机浏览器中完成。',
      ],
      installSteps: [
        '点击「安装插件」，安装完成后点击「立即启用」。',
        '启用后自动注册腾讯文档 MCP 端点并请求 docs:read / docs:write / docs:manage 权限，工具按需加载。',
      ],
      authSteps: [
        '进入「腾讯文档」插件详情页，在「腾讯文档账号」区块点击「连接腾讯文档」。',
        '在打开的浏览器页面中完成腾讯文档登录与权限确认。',
        '回调页面提示授权已收到后，返回插件页确认状态变为「已连接」即可在对话中使用。',
      ],
      examplePrompts: [
        '帮我查找我最近编辑的腾讯文档列表，并读取其中最新一篇的内容。',
        '把这份会议总结写入一篇新的腾讯在线文档，并返回链接。',
      ],
      troubleshooting: [
        '若状态提示「需要重新连接」或「暂时无法连接」，点击「重新连接」或「重试」即可刷新 OAuth 授权。',
        '卸载插件会保留本地 OAuth grant 以便重装复用；如需删除，请在卸载前先点击「退出登录」。',
      ],
    },
    en: {
      badge: 'Hosted MCP + OAuth',
      summary: 'Connects to Tencent Docs hosted MCP via OAuth to search, read, and edit online documents.',
      endpointOrCliLabel: 'MCP Endpoint',
      endpointOrCliValue: 'https://docs.qq.com/openapi/mcp',
      prerequisites: [
        'A Tencent Docs account (WeChat or QQ sign-in) and a browser on the DSH host machine.',
      ],
      installSteps: [
        'Click "Install plugin" and then "Enable now".',
      ],
      authSteps: [
        'Open the Tencent Docs plugin detail page and click "Connect Tencent Docs".',
        'Complete OAuth sign-in and consent in your browser until the callback confirms authorization.',
      ],
      examplePrompts: [
        'List my recently edited Tencent Docs and summarize the latest one.',
        'Create a new Tencent Doc with this meeting summary.',
      ],
      troubleshooting: [
        'Use "Reconnect" or "Retry" on the detail page if your OAuth grant expires.',
      ],
    },
  },
  linear: {
    id: 'linear',
    packageName: '@deepseek-ai/dsh-linear',
    cliCommand: 'pnpm dsh plugin --profile web add @deepseek-ai/dsh-linear',
    zh: {
      badge: '托管 MCP + OAuth',
      summary: '通过共用 MCP 管理器直连 Linear 官方托管 MCP 服务，在对话中检索和创建项目、Issue、里程碑与评论。',
      endpointOrCliLabel: 'MCP 端点',
      endpointOrCliValue: 'https://mcp.linear.app/mcp',
      prerequisites: [
        '需要有效的 Linear 账号及对应团队/工作区访问权限。',
        '浏览器 OAuth 回调需在运行 DSH Host 的本机浏览器中完成。',
      ],
      installSteps: [
        '点击「安装插件」，等待完成后点击「立即启用」。',
        '无需安装本地 CLI，启用后自动将 Linear MCP 注册到共用管理器，工具默认按需加载。',
      ],
      authSteps: [
        '进入「Linear」插件详情页，在「Linear 账号」区块点击「连接 Linear」。',
        '在浏览器中登录 Linear 账号并同意 MCP 访问授权。',
        '回调完成后状态变为「已连接」，即可在对话中直接操作 Linear 议题与项目。',
      ],
      examplePrompts: [
        '列出我负责的处于 In Progress 状态的 Linear Issue，按优先级排序。',
        '根据这份需求文档，先帮我规划 Linear 项目、里程碑和拆解后的 Issue 清单，确认后再创建。',
      ],
      troubleshooting: [
        '若网络环境访问 Linear 较慢导致连接中断，可在详情页点击「重试」恢复连接（不会丢失已保存授权）。',
        '退出登录仅删除本地凭据，如需彻底撤销需在 Linear 账号设置中移除对应 OAuth 应用。',
      ],
    },
    en: {
      badge: 'Hosted MCP + OAuth',
      summary: 'Connects to Linear hosted MCP over OAuth to inspect and manage projects, issues, milestones, and comments.',
      endpointOrCliLabel: 'MCP Endpoint',
      endpointOrCliValue: 'https://mcp.linear.app/mcp',
      prerequisites: [
        'An active Linear account and workspace access, with a browser on the DSH host machine.',
      ],
      installSteps: [
        'Click "Install plugin" and then "Enable now".',
      ],
      authSteps: [
        'Open the Linear plugin detail page and click "Connect Linear".',
        'Approve the OAuth prompt in your browser and return to DSH once Connected.',
      ],
      examplePrompts: [
        'List all Linear issues assigned to me that are In Progress, ordered by priority.',
        'Turn this planning doc into a proposed Linear project with milestones and issues for review.',
      ],
      troubleshooting: [
        'Click "Retry" on the detail page to restart the MCP server while keeping your saved grant.',
      ],
    },
  },
}
