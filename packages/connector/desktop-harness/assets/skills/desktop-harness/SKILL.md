---
name: desktop-harness
description: Master guide for operating local desktop software (WPS/MS Office, Zotero, Photoshop, Illustrator, and cli-anything-* CLIs) via structured CLI Harnesses, JSON-driven PPT rendering, A2UI pre-render confirmation, and visual verification.
---

# Desktop Harness Master Guide

Use this skill when automating local desktop applications or building complex Office, design, or academic deliverables.

## 3-Tier Execution Priority

1. **L1 Structured CLI Harness (Preferred)**:
   - Call `desktop_harness_status` first to inspect which `cli-anything-*` CLIs, Windows COM ProgIDs, and Python modules are actually installed on this host.
   - Load the matching app skill (`harness-wps`, `harness-zotero`, `harness-photoshop`, `harness-illustrator`) on demand before running commands.
   - Prefer `--json` output flags so results can be parsed deterministically.
2. **L2 Protocol / Headless Engines**:
   - Use MCP tools, HTTP APIs, or DSH `office-kit` (`document_render`, `document_convert`, `document_recalculate`) for cross-platform or headless tasks.
3. **L3 Visual CUA (Fallback Only)**:
   - Use desktop screenshot/mouse CUA only when the target application has no CLI, COM, or API harness.

## Recommended Interactive Workflow with DSH Native Plugins

1. **Plan & Confirm via `render_a2ui`**:
   - Before invoking heavy desktop COM rendering (such as multi-slide PPT generation or batch image/vector exports), render a concise A2UI confirmation card (`render_a2ui`) letting the user confirm the outline, theme preset, or output parameters.
2. **Execute Real Backend**:
   - For JSON-driven presentations, write `slides.json`, validate with `desktop_harness_render_ppt(..., dryRun: true)`, then render with `desktop_harness_render_ppt`.
   - For installed `cli-anything-*` software, prefer `desktop_harness_exec(target, args)` (passes argv array directly without shell quoting issues, resolves binaries even in Python `Scripts/`, and auto-parses JSON stdout).
3. **Visual Inspection Loop**:
   - After rendering `.pptx` / `.pdf` / images, call `document_render` (from `office` skill) to inspect pages visually and fix any text overflow or layout issues before delivering.
