---
description: "Magpie local AI gateway adapter for DeepSeek Harness with live model discovery and zero-config local defaults."
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-magpie

## Summary

`@deepseek-ai/dsh-llm-magpie` connects DeepSeek Harness directly to a local or remote [Magpie](https://usemagpie.ai) AI gateway as a first-class LLM provider (`magpie`). It automatically discovers available routing groups and upstream models from Magpie's `GET {baseURL}/models` endpoint (default `http://127.0.0.1:3425/v1`), preserves Magpie's context window, output token, image modality, and reasoning-effort metadata, and delegates streaming inference to `@deepseek-ai/dsh-llm-pi-ai`.

## Configuration

```yaml
- id: llm-magpie
  name: '@deepseek-ai/dsh-llm-magpie'
  config:
    baseURL: http://127.0.0.1:3425/v1
    displayName: Magpie
    api: openai-completions
    # Optional: set apiKeyEnv when Magpie client-key authentication is enabled
    # apiKeyEnv: MAGPIE_API_KEY
```

| Field | Default | Meaning |
|---|---|---|
| `baseURL` | `http://127.0.0.1:3425/v1` (or `MAGPIE_BASE_URL`) | Magpie gateway base URL |
| `displayName` | `Magpie` | Label shown in model pickers and Settings |
| `api` | `openai-completions` | Wire protocol (`openai-completions`, `openai-responses`, or `anthropic-messages`) |
| `apiKeyEnv` | absent | Optional credential reference; omitted or unset uses local keyless access |
| `cacheTtlMs` | `5000` | TTL in milliseconds for caching `/v1/models` responses |
| `discoveryTimeoutMs` | `5000` | Timeout in milliseconds for `/v1/models` requests |
| `retryPolicy` | normal, 5 retries | Provider-owned retry policy executed by `dsh-llm-retry` |
| `headers` | absent | Additional static HTTP headers sent to Magpie |

## Known Limitations and Deferred Work

- **Offline gateway degrades to an empty catalog** — when Magpie is not running at `baseURL`, `listModels('magpie')` returns an empty list rather than failing harness startup; models appear automatically once Magpie starts.
- **Model metadata follows `/v1/models`** — direct requests for model IDs omitted from `/v1/models` use fallback context and output limits until Magpie advertises them.
