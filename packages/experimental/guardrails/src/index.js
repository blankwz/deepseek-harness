/**
 * @deepseek-ai/dsh-guardrails
 * Cordis plugin providing OWASP Agentic prompt-injection scanning, tool risk scoring, and secret DLP redaction.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  createOpenAIAgentGuardrails,
  evaluateToolCall,
  scanAndRedactOutput,
  scanInputText,
} from './engine.js'

export const name = 'guardrails'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function apply(ctx) {
  const sdkGuardrails = createOpenAIAgentGuardrails()

  const tools = [
    defineTool({
      name: 'guardrails_scan_input',
      host: 'independent',
      description: 'Scan untrusted user prompts, web content, or external messages for OWASP Agentic prompt injection and destructive payloads.',
      parameters: {
        text: { type: 'string', required: true, description: 'Text content to scan for injection or malicious patterns' },
      },
      async execute(args) {
        return scanInputText(args.text)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'guardrails_scan_output',
      host: 'independent',
      description: 'Scan outbound text for leaked API keys, private keys, or bearer tokens and return a redacted safe version.',
      parameters: {
        text: { type: 'string', required: true, description: 'Outbound text to check and redact' },
      },
      async execute(args) {
        return scanAndRedactOutput(args.text)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'guardrails_check_tool',
      host: 'independent',
      description: 'Evaluate a proposed tool call against OWASP Agentic risk rules and return allow, require_approval, or block.',
      parameters: {
        tool_name: { type: 'string', required: true, description: 'Target tool name' },
        args_json: { type: 'string', description: 'JSON-encoded tool arguments to inspect' },
      },
      async execute(args) {
        let parsed = args.args_json || '{}'
        try {
          parsed = JSON.parse(args.args_json || '{}')
        } catch (_err) {
          parsed = args.args_json || ''
        }
        return evaluateToolCall(args.tool_name, parsed)
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `guardrails: ${tool.name}`)
  }

  return sdkGuardrails
}
