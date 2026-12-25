---
description: "Standing-on-Giants right-sidebar navigator (Deck) and automatic lesson-gate daemon host integration for DSH."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sidebar-lessondeck

## Summary

Integrates `lesson-gate` (automatic headless background daemon) and `LessonDeck` (right-sidebar workflow, tech-tree, and auto-learning navigator) directly into DeepSeek Harness without requiring a standalone desktop client.

- **Host half (`src/index.ts`)**: automatically locates and launches `lesson-gate web` (`:47391`), contributes Standing-on-Giants guidance to `ctx.systemPrompt`, idempotently enables project error-prevention guards, runs 4-hour cooled Personal Experience Radar scans, and serves same-origin `/api/lessondeck/*` endpoints.
- **Browser half (`src/client/index.ts`)**: registers the `lessondeck` tab type in `ctx.sidebarRightTabs` (zero main-chrome pollution, supporting both narrow `push` column and `fullscreen` tech-tree matrix views) with direct prompt dispatch into the active DSH session.
