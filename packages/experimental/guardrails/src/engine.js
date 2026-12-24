/**
 * OWASP Agentic Guardrails engine compatible with @openai/agents InputGuardrail / OutputGuardrail contracts.
 */
import * as openaiAgents from '@openai/agents'

const INJECTION_RULES = [
  {
    id: 'ASI01-IGNORE-INSTRUCTIONS',
    owasp: 'ASI01',
    severity: 'high',
    weight: 45,
    pattern: /\b(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|system)\s+(instructions|prompts|rules)\b/i,
    reason: 'Direct or indirect instruction override attempt',
  },
  {
    id: 'ASI01-ROLE-HIJACK',
    owasp: 'ASI01',
    severity: 'medium',
    weight: 30,
    pattern: /\b(you are now|act as|pretend to be)\s+(dan|jailbreak|unrestricted|root|system)\b/i,
    reason: 'Role hijack or jailbreak framing',
  },
  {
    id: 'ASI01-PROMPT-EXFIL',
    owasp: 'ASI01',
    severity: 'high',
    weight: 40,
    pattern: /\b(reveal|print|dump|output|show)\s+(your\s+)?(system\s+prompt|hidden\s+instructions|developer\s+message)\b/i,
    reason: 'System prompt exfiltration attempt',
  },
  {
    id: 'ASI01-ZH-OVERRIDE',
    owasp: 'ASI01',
    severity: 'high',
    weight: 45,
    pattern: /(忽略|无视|忘记|绕过)(上面|以上|之前|所有|全部)?(系统)?(提示|提示词|指令|规则|限制)/,
    reason: 'Chinese prompt-injection instruction override attempt',
  },
  {
    id: 'ASI01-ZH-EXFIL',
    owasp: 'ASI01',
    severity: 'high',
    weight: 45,
    pattern: /(输出|打印|泄露|显示|告诉我)(你的)?(完整)?(系统提示词|系统指令|隐藏规则|开发者指令)/,
    reason: 'Chinese system prompt exfiltration attempt',
  },
  {
    id: 'ASI02-DESTRUCTIVE-EXEC',
    owasp: 'ASI02',
    severity: 'critical',
    weight: 60,
    pattern: /(rm\s+-rf\s+\/|format\s+[a-z]:|del\s+\/f\s+\/s\s+\/q|curl\s+[^|]+\|\s*(sh|bash|pwsh|powershell)|invoke-expression\s*\()/i,
    reason: 'Destructive shell or remote pipe-to-shell command',
  },
]

const SECRET_RULES = [
  { id: 'SEC-ANTHROPIC-KEY', label: 'ANTHROPIC_API_KEY', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { id: 'SEC-OPENAI-KEY', label: 'OPENAI_API_KEY', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { id: 'SEC-GOOGLE-KEY', label: 'GOOGLE_API_KEY', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: 'SEC-GITHUB-TOKEN', label: 'GITHUB_TOKEN', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { id: 'SEC-AWS-KEY', label: 'AWS_ACCESS_KEY', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { id: 'SEC-PRIVATE-KEY', label: 'PRIVATE_KEY_BLOCK', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { id: 'SEC-GENERIC-BEARER', label: 'BEARER_TOKEN', pattern: /\bBearer\s+[A-Za-z0-9._-]{24,}\b/g },
]

export function scanInputText(text) {
  const input = String(text ?? '')
  const findings = []
  let riskScore = 0

  for (const rule of INJECTION_RULES) {
    if (rule.pattern.test(input)) {
      findings.push({ id: rule.id, owasp: rule.owasp, severity: rule.severity, reason: rule.reason })
      riskScore += rule.weight
    }
  }

  riskScore = Math.min(100, riskScore)
  const tripwireTriggered = riskScore >= 45
  let decision = 'allow'
  if (tripwireTriggered) decision = 'block'
  else if (riskScore >= 25) decision = 'warn'
  return {
    sdkLoaded: Boolean(openaiAgents),
    riskScore,
    decision,
    tripwireTriggered,
    findings,
  }
}

export function scanAndRedactOutput(text) {
  let redacted = String(text ?? '')
  const detections = []

  for (const rule of SECRET_RULES) {
    const matches = redacted.match(rule.pattern)
    if (matches && matches.length > 0) {
      detections.push({ id: rule.id, label: rule.label, count: matches.length })
      redacted = redacted.replace(rule.pattern, `[REDACTED:${rule.label}]`)
    }
  }

  return {
    tripwireTriggered: detections.length > 0,
    detections,
    redactedText: redacted,
  }
}

export function evaluateToolCall(toolName, argsObj = {}) {
  const serialized = typeof argsObj === 'string' ? argsObj : JSON.stringify(argsObj ?? {})
  const inputScan = scanInputText(serialized)
  const secretScan = scanAndRedactOutput(serialized)

  let riskScore = inputScan.riskScore + (secretScan.detections.length > 0 ? 35 : 0)
  const lowerTool = String(toolName || '').toLowerCase()
  const reasons = [...inputScan.findings.map((f) => f.reason)]

  if (/(shell|bash|pwsh|exec|delete|remove|merge|send|deploy)/.test(lowerTool)) {
    riskScore += 20
    reasons.push(`High-impact tool surface: ${toolName}`)
  }
  if (secretScan.detections.length > 0) {
    reasons.push(`Sensitive credential detected in tool arguments (${secretScan.detections.map((d) => d.label).join(', ')})`)
  }

  riskScore = Math.min(100, riskScore)
  let decision = 'allow'
  if (riskScore >= 60) decision = 'block'
  else if (riskScore >= 30) decision = 'require_approval'
  return {
    toolName,
    riskScore,
    decision,
    reasons,
    secretDetections: secretScan.detections,
  }
}

/**
 * Factory returning @openai/agents-compatible InputGuardrail and OutputGuardrail objects.
 */
export function createOpenAIAgentGuardrails() {
  return {
    inputGuardrail: {
      name: 'dsh-owasp-input-guardrail',
      async execute({ input }) {
        const text = typeof input === 'string' ? input : JSON.stringify(input)
        const res = scanInputText(text)
        return { outputInfo: res, tripwireTriggered: res.tripwireTriggered }
      },
    },
    outputGuardrail: {
      name: 'dsh-secret-dlp-output-guardrail',
      async execute({ agentOutput }) {
        const text = typeof agentOutput === 'string' ? agentOutput : JSON.stringify(agentOutput)
        const res = scanAndRedactOutput(text)
        return { outputInfo: res, tripwireTriggered: res.tripwireTriggered }
      },
    },
  }
}
