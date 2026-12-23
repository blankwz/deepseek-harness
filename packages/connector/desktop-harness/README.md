---
description: "Desktop software CLI Harness connector and JSON-driven PPT engine for DSH: probes host CLIs/COM apps, progressively exposes skills, injects 3-tier desktop routing, and provides safe CLI execution and dual-engine PPT rendering."
kind: "package-reference"
---

# @deepseek-ai/dsh-desktop-harness

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-desktop-harness` integrates the `CLI-Anything` / `harness-anything` methodology into DeepSeek Harness (`dsh`):

- **Host Environment Probe (`src/probe.ts`)**: Detects Python 3.10+ and key libraries (`win32com`, `click`, `PIL`, `fitz`, `pptx`, `docx`, `openpyxl`), Windows COM ProgIDs (WPS Office, Microsoft Office, Adobe Photoshop, Adobe Illustrator), local Zotero installations, and any `cli-anything-*` executable on `PATH` or Python's `Scripts/` (`bin/`) directory.
- **Progressive Skill Provider (`ctx.skills`)**: Always exposes the `desktop-harness` master guide, conditionally exposes built-in app skills (`harness-wps`, `harness-zotero`, `harness-photoshop`, `harness-illustrator`) only when detected locally, and dynamically exposes auto-discovered third-party `cli-anything-<app>` binaries as `harness-<slug>` skills with live `--help` output.
- **3-Tier Desktop Control Routing (`ctx.systemPrompt`)**: Injects `desktop-harness-routing` (`order: 62`) prioritizing L1 Structured CLI Harnesses over L2 Protocol/Headless engines and L3 Visual CUA.
- **Model-Facing Tools (`ctx.tools`)**:
  - `desktop_harness_status`: Returns real-time structured JSON probe status and invalidates the skill catalog when `refresh: true`.
  - `desktop_harness_exec`: Executes verified `cli-anything-*` binaries by target ID using an `argv` array (no shell quoting/injection), session workspace `cwd`, abort-signal cancellation, output size caps, and automatic JSON parsing.
  - `desktop_harness_render_ppt`: Runs the bundled path-agnostic `assets/pptengine/render_ppt.py` (`wps-com -> office-com -> python-pptx`) supporting 12 declarative slide layouts (`cover`, `section`, `content`, `two_column`, `cards_2x3`, `cards_1x4_info`, `kpi_row`, `bar_chart`, `table`, `timeline_horiz`, `tagline_bar`, `image`), speaker `notes`, PIL-generated charts/banners, and optional PDF export with PyMuPDF overflow checks.

## Configuration

Mounted in `packages/bundle/web-app/cordis.patch.yml`:

```yaml
- id: desktop-harness
  name: '@deepseek-ai/dsh-desktop-harness'
```

| Field | Default | Meaning |
| :--- | :--- | :--- |
| `assetRoot` | Packaged `assets/` | Absolute directory containing `skills/` and `pptengine/`. |
| `pythonExecutable` | Auto-detected | Optional Python interpreter override. |
| `extraSearchDirs` | `[]` | Extra directories to scan for `cli-anything-*` binaries. |
| `exposeUnavailable` | `false` | When `true`, list all built-in app skills even if not detected locally. |
| `renderTimeoutMs` | `120000` | Timeout in milliseconds for `desktop_harness_render_ppt` (5000-600000). |
