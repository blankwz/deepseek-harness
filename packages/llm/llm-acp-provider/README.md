---
description: "ACP external coding-agent provider controller for DeepSeek Harness with capability probing, per-model option shape deduplication, and live model/effort switching."
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-acp-provider

`@deepseek-ai/dsh-llm-acp-provider` connects DeepSeek Harness to external ACP-compatible coding agents (Claude Code, Codex, Kimi Code, Antigravity, local DSH ACP, or custom ACP commands) as native `ctx.llm` providers.

## Configuration

```yaml
- id: llm-acp-provider
  name: '@deepseek-ai/dsh-llm-acp-provider'
  config:
    enabled: true
    maxConcurrentStarts: 2
    providers:
      acp-codex:
        preset: codex
        enabled: true
      acp-claude:
        preset: claude
        enabled: true
```
