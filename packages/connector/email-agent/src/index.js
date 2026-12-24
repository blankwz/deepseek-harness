/**
 * @deepseek-ai/dsh-email-agent
 * SMTP email delivery and preview connector built on nodemailer.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import nodemailer from 'nodemailer'

export const name = 'email-agent'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function getSmtpConfig(env = process.env) {
  const host = (env.DSH_SMTP_HOST || env.SMTP_HOST || '').trim()
  const rawPort = Number(env.DSH_SMTP_PORT || env.SMTP_PORT || 465)
  const port = Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 465
  const user = (env.DSH_SMTP_USER || env.SMTP_USER || '').trim()
  const pass = env.DSH_SMTP_PASS || env.SMTP_PASS || ''
  const from = (env.DSH_SMTP_FROM || env.SMTP_FROM || user).trim()
  const secure = env.DSH_SMTP_SECURE !== undefined
    ? env.DSH_SMTP_SECURE === 'true'
    : port === 465
  return { host, port, secure, user, pass, from, configured: Boolean(host && user && pass) }
}

export async function sendOrPreviewEmail({ to, subject, text, html, cc, dryRun = false }, env = process.env) {
  const cleanTo = String(to || '').trim()
  const cleanSubject = String(subject || '').trim()
  const cleanCc = cc ? String(cc).trim() : undefined
  if (!cleanTo) {
    throw new Error('Recipient "to" must be a non-empty email address')
  }
  if (!cleanSubject) {
    throw new Error('Email "subject" must be non-empty')
  }
  if (/[\r\n]/u.test(cleanTo) || /[\r\n]/u.test(cleanSubject) || (cleanCc && /[\r\n]/u.test(cleanCc))) {
    throw new Error('Email headers ("to", "cc", "subject") must not contain CR/LF characters')
  }
  if (!String(text || '').trim() && !String(html || '').trim()) {
    throw new Error('Email must include at least one of "text" or "html" body content')
  }
  const cfg = getSmtpConfig(env)
  if (dryRun || !cfg.configured) {
    const transport = nodemailer.createTransport({ jsonTransport: true })
    const info = await transport.sendMail({
      from: cfg.from || 'dsh-agent@localhost',
      to: cleanTo,
      cc: cleanCc,
      subject: cleanSubject,
      text,
      html,
    })
    return {
      ok: true,
      mode: dryRun ? 'dry_run' : 'unconfigured_preview',
      configured: cfg.configured,
      messageId: info.messageId,
      envelope: info.envelope,
      preview: JSON.parse(info.message),
      note: cfg.configured
        ? 'Dry-run preview generated; no email was transmitted.'
        : 'SMTP env vars (DSH_SMTP_HOST, DSH_SMTP_USER, DSH_SMTP_PASS) are not set; returned local JSON preview.',
    }
  }

  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })

  const info = await transport.sendMail({
    from: cfg.from,
    to: cleanTo,
    cc: cleanCc,
    subject: cleanSubject,
    text,
    html,
  })
  return {
    ok: true,
    mode: 'sent',
    configured: true,
    messageId: info.messageId,
    accepted: info.accepted,
    rejected: info.rejected,
  }
}

export function apply(ctx) {
  const tools = [
    defineTool({
      name: 'email_smtp_status',
      host: 'independent',
      description: 'Check SMTP email connector readiness (DSH_SMTP_HOST, port, sender address) without exposing credentials.',
      parameters: {},
      async execute() {
        const cfg = getSmtpConfig()
        return {
          engine: 'nodemailer',
          configured: cfg.configured,
          host: cfg.host || null,
          port: cfg.port,
          secure: cfg.secure,
          from: cfg.from || null,
        }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'email_send',
      host: 'independent',
      description: 'Send an email via configured SMTP server using nodemailer, or preview safely with dry_run=true.',
      parameters: {
        to: { type: 'string', required: true, description: 'Recipient email address(es), comma-separated' },
        subject: { type: 'string', required: true, description: 'Email subject line' },
        text: { type: 'string', description: 'Plain text email body' },
        html: { type: 'string', description: 'Optional HTML email body' },
        cc: { type: 'string', description: 'Optional CC email address(es)' },
        dry_run: { type: 'boolean', description: 'If true, build a local preview without sending' },
      },
      async execute(args) {
        return sendOrPreviewEmail({
          to: args.to,
          subject: args.subject,
          text: args.text,
          html: args.html,
          cc: args.cc,
          dryRun: Boolean(args.dry_run),
        })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `email-agent: ${tool.name}`)
  }
}
