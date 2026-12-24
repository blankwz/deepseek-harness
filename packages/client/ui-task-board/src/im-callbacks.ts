/**
 * Native IM interactive button callback signature verification & payload adapters
 * for Feishu (Lark), DingTalk, Telegram, and generic Webhook callbacks.
 *
 * Supported authentication mechanisms (any matching channel-native signature OR shared webhookSecret):
 *  - Feishu:   X-Lark-Signature = SHA256(X-Lark-Request-Timestamp + X-Lark-Request-Nonce + secret + rawBody)
 *              (also handles `url_verification` challenge handshake).
 *  - DingTalk: Header `timestamp` + `sign` = Base64(HMAC-SHA256(timestamp + "\n" + secret)) within 1 hour window.
 *  - Telegram: Header `X-Telegram-Bot-Api-Secret-Token` === secret; parses `callback_query.data` (`tb:<actionId>:<optionId>`).
 *  - Universal fallback: Header `x-task-board-secret` or query `?secret=` matching `settings.webhookSecret`.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import type { BoardSettings } from './types.ts'

export type ImCallbackParseResult =
  | { readonly kind: 'unauthorized'; readonly reason: string }
  | { readonly kind: 'challenge'; readonly response: Record<string, unknown> }
  | {
    readonly kind: 'action'
    readonly actionId: string
    readonly selectedOptions: readonly string[]
    readonly customNote?: string | undefined
    readonly answeredBy: string
  }

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function headerStr(headers: IncomingHttpHeaders, key: string): string {
  const val = headers[key.toLowerCase()]
  if (Array.isArray(val)) return String(val[0] ?? '').trim()
  return typeof val === 'string' ? val.trim() : ''
}

function collectChannelSecrets(channel: string, settings: BoardSettings): string[] {
  const secrets = new Set<string>()
  if (settings.webhookSecret.trim()) secrets.add(settings.webhookSecret.trim())
  for (const target of settings.imOutboundTargets) {
    if (target.channel === channel && target.signingSecret?.trim()) {
      secrets.add(target.signingSecret.trim())
    }
  }
  return [...secrets]
}

export function computeFeishuCallbackSignature(
  timestamp: string,
  nonce: string,
  secret: string,
  rawBody: string,
): string {
  return createHash('sha256')
    .update(`${timestamp}${nonce}${secret}${rawBody}`, 'utf8')
    .digest('hex')
}

export function computeDingTalkSignature(timestamp: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`${timestamp}\n${secret}`, 'utf8')
    .digest('base64')
}

function verifyChannelSignature(
  channel: string,
  headers: IncomingHttpHeaders,
  querySecret: string,
  rawBody: string,
  settings: BoardSettings,
): boolean {
  const secrets = collectChannelSecrets(channel, settings)
  if (secrets.length === 0) return false

  // 1. Shared header or query secret (always accepted for backward compatibility)
  const shared = headerStr(headers, 'x-task-board-secret') || querySecret.trim()
  if (shared && secrets.some(s => safeEqual(shared, s))) {
    return true
  }

  // 2. Feishu X-Lark-Signature
  if (channel === 'feishu') {
    const sig = headerStr(headers, 'x-lark-signature')
    const ts = headerStr(headers, 'x-lark-request-timestamp')
    const nonce = headerStr(headers, 'x-lark-request-nonce')
    if (sig && ts) {
      for (const secret of secrets) {
        const expected = computeFeishuCallbackSignature(ts, nonce, secret, rawBody)
        if (safeEqual(sig.toLowerCase(), expected.toLowerCase())) return true
      }
    }
  }

  // 3. DingTalk timestamp + sign HMAC-SHA256
  if (channel === 'dingtalk') {
    const ts = headerStr(headers, 'timestamp')
    const sign = headerStr(headers, 'sign')
    if (ts && sign) {
      const tsNum = Number(ts)
      const nowMs = Date.now()
      // Allow up to 1 hour clock skew per DingTalk official spec
      if (Number.isFinite(tsNum) && Math.abs(nowMs - tsNum) <= 3600_000) {
        for (const secret of secrets) {
          const expected = computeDingTalkSignature(ts, secret)
          if (safeEqual(sign, expected)) return true
        }
      }
    }
  }

  // 4. Telegram Bot API secret token header
  if (channel === 'telegram') {
    const tgToken = headerStr(headers, 'x-telegram-bot-api-secret-token')
    if (tgToken && secrets.some(s => safeEqual(tgToken, s))) {
      return true
    }
  }

  return false
}

function extractGenericFields(body: Record<string, unknown>): {
  actionId: string
  selectedOptions: string[]
  customNote?: string | undefined
} {
  const actionId = String(body.actionId ?? body.action_id ?? body.cardId ?? '').trim()
  const selectedOptions = Array.isArray(body.selectedOptions)
    ? body.selectedOptions.map(String)
    : Array.isArray(body.selected_options)
      ? body.selected_options.map(String)
      : typeof body.optionId === 'string' && body.optionId.trim()
        ? [body.optionId.trim()]
        : typeof body.option_id === 'string' && body.option_id.trim()
          ? [body.option_id.trim()]
          : []
  const customNote = typeof body.customNote === 'string'
    ? body.customNote
    : (typeof body.note === 'string' ? body.note : undefined)
  return { actionId, selectedOptions, customNote }
}

export function verifyAndParseImCallback(
  channel: string,
  headers: IncomingHttpHeaders,
  querySecret: string,
  rawBody: string,
  body: Record<string, unknown>,
  settings: BoardSettings,
): ImCallbackParseResult {
  // Feishu URL verification handshake (allowed when token matches or signature verifies)
  if (channel === 'feishu' && body.type === 'url_verification' && typeof body.challenge === 'string') {
    const secrets = collectChannelSecrets(channel, settings)
    const bodyToken = typeof body.token === 'string' ? body.token.trim() : ''
    const ok = verifyChannelSignature(channel, headers, querySecret, rawBody, settings)
      || (bodyToken !== '' && secrets.some(s => safeEqual(bodyToken, s)))
    if (!ok) {
      return { kind: 'unauthorized', reason: 'Invalid Feishu verification token or signature' }
    }
    return { kind: 'challenge', response: { challenge: body.challenge } }
  }

  if (!verifyChannelSignature(channel, headers, querySecret, rawBody, settings)) {
    return { kind: 'unauthorized', reason: `Unauthorized ${channel} callback: invalid signature or secret` }
  }

  // Feishu Interactive Card Action Callback (v1 action.value or v2 event.action.value)
  if (channel === 'feishu') {
    const eventObj = body.event && typeof body.event === 'object' ? (body.event as Record<string, unknown>) : null
    const actionObj = (eventObj?.action && typeof eventObj.action === 'object'
      ? eventObj.action
      : body.action && typeof body.action === 'object'
        ? body.action
        : null) as Record<string, unknown> | null
    let valueObj: Record<string, unknown> | null = null
    if (actionObj?.value && typeof actionObj.value === 'object') {
      valueObj = actionObj.value as Record<string, unknown>
    }
    else if (typeof actionObj?.value === 'string' && actionObj.value.trim().startsWith('{')) {
      try {
        const parsedVal = JSON.parse(actionObj.value)
        if (parsedVal && typeof parsedVal === 'object' && !Array.isArray(parsedVal)) {
          valueObj = parsedVal as Record<string, unknown>
        }
      }
      catch (_err) {
        valueObj = null
      }
    }
    if (valueObj) {
      const parsed = extractGenericFields(valueObj)
      const formValue = actionObj?.form_value && typeof actionObj.form_value === 'object'
        ? (actionObj.form_value as Record<string, unknown>)
        : null
      const note = parsed.customNote ?? (typeof formValue?.note === 'string' ? formValue.note : undefined)
      return {
        kind: 'action',
        actionId: parsed.actionId,
        selectedOptions: parsed.selectedOptions,
        customNote: note,
        answeredBy: 'im_feishu',
      }
    }
  }

  // Telegram Inline Keyboard callback_query (`tb:<actionId>:<optionId>`)
  if (channel === 'telegram' && body.callback_query && typeof body.callback_query === 'object') {
    const cb = body.callback_query as Record<string, unknown>
    const dataStr = typeof cb.data === 'string' ? cb.data.trim() : ''
    const parts = dataStr.split(':')
    if (parts[0] === 'tb' && parts[1]) {
      const actionId = parts[1].trim()
      const optionId = parts[2]?.trim()
      const fromObj = cb.from && typeof cb.from === 'object' ? (cb.from as Record<string, unknown>) : null
      const username = typeof fromObj?.username === 'string' && fromObj.username.trim()
        ? `@${fromObj.username.trim()}`
        : ''
      return {
        kind: 'action',
        actionId,
        selectedOptions: optionId ? [optionId] : [],
        customNote: username ? `Telegram ${username}` : undefined,
        answeredBy: 'im_telegram',
      }
    }
  }

  // DingTalk interactive card or generic JSON payload
  const generic = extractGenericFields(body)
  return {
    kind: 'action',
    actionId: generic.actionId,
    selectedOptions: generic.selectedOptions,
    customNote: generic.customNote,
    answeredBy: `im_${channel}`,
  }
}

export function buildImCallbackSuccessBody(
  channel: string,
  outcome: Record<string, unknown>,
): Record<string, unknown> {
  if (channel === 'feishu') {
    return {
      ...outcome,
      toast: {
        type: 'success',
        content: '决策已提交并同步至 DSH 任务看板',
      },
    }
  }
  return outcome
}
