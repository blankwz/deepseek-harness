---
description: "DSH 桌面软件 CLI Harness 连接器与 JSON 驱动 PPT 引擎：自动探测本机 CLI/COM 环境、按需暴露技能、注入三级桌面操控路由，并提供安全 CLI 执行与双引擎 PPT 渲染。"
kind: "package-reference"
---

# @deepseek-ai/dsh-desktop-harness

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-desktop-harness` 将 `CLI-Anything` / `harness-anything` 方法论原生融入 DeepSeek Harness（`dsh`）：

- **主机环境探针（`src/probe.ts`）**：自动检测本机 Python 3.10+ 及依赖库（`win32com`、`click`、`PIL`、`fitz`、`pptx`、`docx`、`openpyxl`）、Windows COM ProgID（WPS Office、Microsoft Office、Adobe Photoshop、Adobe Illustrator）、本地 Zotero 以及 `PATH` 和 Python `Scripts/`（`bin/`）目录中的任意 `cli-anything-*` 可执行文件。
- **渐进式技能提供者（`ctx.skills`）**：常驻提供 `desktop-harness` 主指南，仅在本机检测到对应环境时暴露内置技能（`harness-wps`、`harness-zotero`、`harness-photoshop`、`harness-illustrator`），并自动为第三方 `cli-anything-<app>` 动态注册 `harness-<slug>` 技能与实时 `--help` 说明。
- **三级桌面操控路由（`ctx.systemPrompt`）**：注入 `desktop-harness-routing`（`order: 62`），确立「L1 结构化 CLI Harness 优先 -> L2 协议/无头引擎 -> L3 视觉 CUA 兜底」执行策略。
- **模型侧工具（`ctx.tools`）**：
  - `desktop_harness_status`：返回本机探测 JSON 快照，`refresh: true` 时自动失效并刷新技能目录。
  - `desktop_harness_exec`：按目标 ID 通过 `argv` 数组安全执行已验证的 `cli-anything-*` 命令（免 Shell 转义注入、自动对齐会话工作区、支持中止信号与 JSON 自动解析）。
  - `desktop_harness_render_ppt`：调用内置路径无关引擎 `assets/pptengine/render_ppt.py`（`wps-com -> office-com -> python-pptx`），支持 12 种声明式版式（`cover`、`section`、`content`、`two_column`、`cards_2x3`、`cards_1x4_info`、`kpi_row`、`bar_chart`、`table`、`timeline_horiz`、`tagline_bar`、`image`）、演讲者备注（`notes`）、PIL 自生成柱状图/渐变素材与可选 PDF 溢出检测。

## 配置项

默认挂载于 `packages/bundle/web-app/cordis.patch.yml`：

```yaml
- id: desktop-harness
  name: '@deepseek-ai/dsh-desktop-harness'
```

| 字段 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `assetRoot` | 包内 `assets/` | 包含 `skills/` 与 `pptengine/` 的绝对目录路径。 |
| `pythonExecutable` | 自动探测 | 可选的 Python 解释器覆盖路径。 |
| `extraSearchDirs` | `[]` | 额外扫描 `cli-anything-*` 可执行文件的目录列表。 |
| `exposeUnavailable` | `false` | 设为 `true` 时即使本机未安装对应软件也列出全部内置技能。 |
| `renderTimeoutMs` | `120000` | `desktop_harness_render_ppt` 执行超时毫秒数（5000-600000）。 |
