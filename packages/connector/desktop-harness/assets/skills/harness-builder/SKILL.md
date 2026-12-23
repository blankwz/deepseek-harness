---
name: harness-builder
description: Build a new stateful cli-anything-<app> desktop software harness following the 7-phase CLI-Anything SOP (interface analysis, JSON contract, Click CLI + real backend bridge, 4-layer tests, SKILL.md) and register it with DSH desktop-harness.
---

# Harness Builder SOP (7-Phase Pipeline for DSH)

Use this skill when encapsulating any local desktop software or internal tool into a deterministic, agent-native `cli-anything-<app>` CLI harness for DSH.

## Golden Rule
**Use the real software backend; never fake-reimplement it.**
- Windows GUI apps with COM/Automation (WPS, MS Office, Photoshop, Illustrator, AutoCAD, etc.): drive via `pywin32` COM Bridge.
- Apps with local SQLite/IPC/HTTP/CLI APIs (Zotero, Blender, LibreOffice, OBS, custom tools): drive via their real CLI/API/IPC engine.
- Never replace real software rendering with toy approximations.

## 7-Phase Construction Workflow

1. **Phase 1 - Target Analysis**
   - Identify backend mechanism (COM ProgID, CLI flags, local RPC/HTTP, project file schema).
   - Map high-value human workflows into clean logical domains (`project`, `content/layer`, `export`, `state/status`).
2. **Phase 2 - Contract & Command Design**
   - Design Click command groups with consistent flags:
     - `--json` on every command for deterministic machine-readable output.
     - Explicit `status`, `undo`, `redo`, and `export` commands where stateful editing applies.
   - Define a strict JSON input schema for batch/declarative workflows (like `slides.json` in `pptengine`).
3. **Phase 3 - Implement CLI + Core + Bridge**
   - Separate into 3 clean layers: `cli.py` (Click entry + `--json` formatting) -> `core/` (validation & state model) -> `bridge/` (COM / subprocess / IPC calls with `finally` cleanup).
   - Guard platform pitfalls explicitly (absolute paths for `SaveAs`, `MsoTriState` `-1/0`, UTF-8/CJK font names, process cleanup).
4. **Phase 4 - Plan Tests (`TEST.md`)**
   - Define a 4-layer test matrix before writing tests:
     1. Unit tests (schema validation, path normalization, pure logic)
     2. Intermediate contract tests (generated JSON/scene/project files)
     3. Real backend E2E tests (invoke actual software, verify output exists, size > 0, magic bytes / format / visual check)
     4. CLI subprocess E2E tests (`cli-anything-<app> ... --json` end-to-end)
5. **Phase 5 - Implement & Verify Tests**
   - Run all 4 test layers and record pass counts.
6. **Phase 6 - Package & Install to PATH**
   - Package under PEP 420 namespace (`cli_anything.<app>`) with console entry point `cli-anything-<app>`.
   - Install editable (`pip install -e .`) so `cli-anything-<app>` is discoverable on `PATH` or Python `Scripts/`.
7. **Phase 7 - Write `SKILL.md` & Mount into DSH**
   - Write a self-contained `SKILL.md` documenting command groups, `--json` contracts, and known pitfalls.
   - Once installed, call `desktop_harness_status(refresh: true)` so `@deepseek-ai/dsh-desktop-harness` automatically discovers `cli-anything-<app>`, registers `harness-<app>` dynamically in `ctx.skills`, and makes it callable via `desktop_harness_exec`.
