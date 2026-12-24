# Seeflow + DSH 项目设定与目标（新会话交接基准）

## 1. 最高宪法（不可违背）

1. **严禁 Emoji**：全项目（UI 按钮、侧边栏、标签、弹窗、代码注释、文档、提交说明、AI 对话回复）禁止出现任何 Unicode Emoji，一律使用纯文字或极简线性 SVG 图标。
2. **默认纯净原生 DSH 界面 + 单一 Seeflow 入口**：启动 DSH 后必须默认进入原生 DSH 对话界面，绝不额外套壳、不加多余导航栏；DSH 界面上最多保留唯一一个「Seeflow 编排」入口按钮，点击后进入 Seeflow 可视化编排器编辑 Agent，编辑完可一键返回 DSH 对话。
3. **能力地图自动分类与点亮机制**：每当在 DSH 中新增、接入、启用或扩展任何能力或插件（无论内置包、实验包还是外部插件），AI 必须在同一次变更中自动按 8 大多 Agent 控制平台能力域（编排协作、电脑操控与执行、交互与生成式 UI、文档与产物输出、Bot 与外部通道、任务管理与项目治理、知识记忆与技能生态、安全沙箱与可观测性）完成归类，并更新 `packages/client/ui-capability-map/src/capability-catalog.ts` 中的能力节点、对应插件标识与点击跳转目标，使《能力地图》自动点亮并保持权威同步。

## 2. 产品定位与双项目架构

本项目以 **Seeflow 作为可视化 Agent 编排与 Harness 核心**，以 **真实 DeepSeek Harness（DSH）作为日常对话外壳与插件底座**，拆分为两个独立维护的本地仓库：

| 项目 | 本地路径 | 远端仓库 | 职责边界 |
|---|---|---|---|
| **DSH（外壳与运行时底座）** | `G:\AICODE\202612_studio\dsh` | `https://github.com/blankwz/deepseek-harness` | 原生 DSH Web/Desktop 运行时、对话工作台、Cordis 插件生态。仅通过原生插件 `packages/client/ui-seeflow` 在左侧边栏挂载唯一入口「Seeflow 编排」。 |
| **Seeflow（编排核心）** | `G:\AICODE\202611_Seeflow` | `https://github.com/blankwz/Seeflow` | 纯粹的 Seeflow 可视化 Agent 编排器（画布、对拍、活体 X 光、IR 编译）。独立打开直达编排画布；以 `?embed=1&host=dsh` 被 DSH 加载时顶部左上角出现「返回 DSH」按钮。 |

核心原则：尽量通过 DSH 原生 Cordis 插件与 `cordis.patch.yml` 扩展功能，不破坏 DSH 上游核心结构，方便后续同步上游更新及持续往底座里挂载个人业务插件。

## 3. 当前已完成基线

- **DSH 仓库（`master` `bac83fbe`）**：
  - 新增原生客户端插件 `packages/client/ui-seeflow`（`@deepseek-ai/dsh-client-ui-seeflow`）：
    - 在 `sidebar.panellist` 注册唯一入口（`id: 'seeflow'`，中文标签 `Seeflow 编排`，极简线性 SVG 图标）。
    - 在 `main` 插槽注册 `<SeeflowOrchestratorPage />`，默认加载 `http://127.0.0.1:5173/?embed=1&host=dsh&theme=<light|dark>`（支持 `localStorage.getItem('dsh:seeflowUrl')` 覆盖）。
    - 实时同步 DSH 亮/暗主题到 Seeflow，并监听 `seeflow:close-orchestrator` 消息调用 `ctx.layout.selectPanel(null)` 切回当前 DSH 对话。
  - 已在 `packages/bundle/web-app/cordis.patch.yml`、`packages/bundle/web-app/package.json`、`tsconfig.client.json` 完成接入。
  - 已完成 `pnpm install`、Host/Client 编译、`tsdown` 打包与 `pnpm run build:web`，`pnpm dsh web` 可正常在 `http://127.0.0.1:3080` 启动。
- **Seeflow 仓库（`master` `6c30b0b`）**：
  - 移除此前在 Seeflow 内部手画的仿制 DSH 默认页，回归纯编排器。
  - `src/canvas/embedBridge.ts` 与 `src/canvas/App.tsx` 支持 `host=dsh` 与 `seeflow:close-orchestrator` 回传协议。

## 4. 本地开发与启动命令

- 环境要求：本机已安装 `Node v26.15.1`、`pnpm 11.28.5`（位于 `C:\Users\blank\AppData\Roaming\npm\node_modules\pnpm\bin\pnpm.cjs`）。
- 启动 Seeflow（默认端口 `5173`）：在 `G:\AICODE\202611_Seeflow` 执行 `pnpm dev`（或 `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5173`）。
- 构建并启动 DSH（默认端口 `3080`）：在 `G:\AICODE\202612_studio\dsh` 执行：
  - 仅修改 `ui-seeflow` 后增量构建：`pnpm run build:lib:client` + `pnpm run build:web`
  - 启动 Web UI：`pnpm dsh web`

## 5. 下一阶段目标方向

1. **验证并打磨 DSH <-> Seeflow 双向联动**：
   - 在真实 DSH 侧边栏确认「Seeflow 编排」切换与「返回 DSH」流畅无闪烁。
   - 打通 DSH 当前 Agent / Preset 配置与 Seeflow 编排图之间的双向同步（保存编排图后直接生成或应用 DSH Cordis Patch / Agent Preset）。
   - 打通 DSH 会话运行 Trace 回灌到 Seeflow 活体 X 光（通过 `seeflow:load-trace`）。
2. **可选：一键集成模式**：
   - 将 Seeflow 构建产物（`dist/`）作为静态资源托管到 DSH Host 路由下，实现单命令启动 DSH 即可使用 Seeflow，无需另开 `5173` 端口。
3. **持续扩展底座能力**：
   - 基于 DSH Cordis 插件体系继续往里挂载个人工作流与业务功能插件。

## 6. 工程纪律

- 未经用户明确许可，不得自动 `git push` 到远端。
- 未经用户明确许可，不得调用外部 CLI worker 或第三方模型代工。
- 不得将 Seeflow / DSH 与用户的 `fav` 项目混联。
