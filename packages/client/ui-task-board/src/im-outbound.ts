/**
 * Outbound IM notification, interactive button card builders, cross-channel resolution
 * fan-out, and expiration reminders for Action Cards.
 *
 * Supports native interactive payloads & HMAC signing for:
 *  - Feishu:   interactive card with action buttons + optional HMAC-SHA256 `timestamp`/`sign`
 *  - DingTalk: actionCard with `btns` + optional HMAC-SHA256 URL query `timestamp`/`sign`
 *  - Telegram: sendMessage with `reply_markup.inline_keyboard` (`tb:<actionId>:<optionId>`)
 *  - WeCom / Slack / Discord / Generic Webhook
 */

import { createHmac } from 'node:crypto'
import type { ActionCardRecord, BoardSettings, ImDeliveryRecord, ImOutboundTarget } from './types.ts'

function formatCardMessage(card: ActionCardRecord, baseUrl: string): string {
  const lines = [
    `[待你处理 ${card.id}] ${card.title}`,
    card.prompt ? card.prompt : '',
    card.options.length > 0
      ? `可选项: ${card.options.map((o, i) => `${i + 1}. ${o.label}${o.recommended ? ' (推荐)' : ''}`).join(' | ')}`
      : '',
    card.expiresAt ? `截止时间: ${card.expiresAt}` : '',
    `前往看板处理: ${baseUrl}`,
  ].filter(Boolean)
  return lines.join('\n')
}

function buildFeishuSignedFields(secret: string): { timestamp: string; sign: string } {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const sign = createHmac('sha256', `${timestamp}\n${secret}`).digest('base64')
  return { timestamp, sign }
}

function buildSignedTargetUrl(target: ImOutboundTarget): string {
  if (target.channel === 'dingtalk' && target.signingSecret?.trim()) {
    const timestamp = String(Date.now())
    const secret = target.signingSecret.trim()
    const sign = encodeURIComponent(
      createHmac('sha256', secret).update(`${timestamp}\n${secret}`, 'utf8').digest('base64'),
    )
    const sep = target.url.includes('?') ? '&' : '?'
    return `${target.url}${sep}timestamp=${timestamp}&sign=${sign}`
  }
  return target.url
}

function buildOutboundPayload(
  target: ImOutboundTarget,
  text: string,
  card: ActionCardRecord,
  eventType: 'created' | 'resolved' | 'expired',
  baseUrl: string,
): Record<string, unknown> {
  switch (target.channel) {
    case 'feishu': {
      const signed = target.signingSecret?.trim()
        ? buildFeishuSignedFields(target.signingSecret.trim())
        : {}
      if (eventType === 'created' && card.options.length > 0) {
        return {
          ...signed,
          msg_type: 'interactive',
          card: {
            config: { wide_screen_mode: true },
            header: {
              title: { tag: 'plain_text', content: `[待你处理 ${card.id}] ${card.title}` },
              template: card.urgency === 'critical' ? 'red' : card.urgency === 'high' ? 'orange' : 'blue',
            },
            elements: [
              {
                tag: 'markdown',
                content: [
                  card.prompt || '请点击下方按钮完成决策处理。',
                  card.expiresAt ? `截止时间: ${card.expiresAt}` : '',
                ].filter(Boolean).join('\n'),
              },
              {
                tag: 'action',
                actions: card.options.map(opt => ({
                  tag: 'button',
                  text: { tag: 'plain_text', content: opt.recommended ? `${opt.label} (推荐)` : opt.label },
                  type: opt.style === 'primary' ? 'primary' : opt.style === 'danger' ? 'danger' : 'default',
                  value: { actionId: card.id, optionId: opt.id },
                })),
              },
            ],
          },
        }
      }
      return {
        ...signed,
        msg_type: 'text',
        content: { text },
      }
    }

    case 'dingtalk': {
      if (eventType === 'created' && card.options.length > 0) {
        return {
          msgtype: 'actionCard',
          actionCard: {
            title: `[待你处理 ${card.id}] ${card.title}`,
            text,
            btnOrientation: '1',
            btns: card.options.map(opt => ({
              title: opt.recommended ? `${opt.label} (推荐)` : opt.label,
              actionURL: `${baseUrl}?actionId=${encodeURIComponent(card.id)}&optionId=${encodeURIComponent(opt.id)}`,
            })),
          },
        }
      }
      return {
        msgtype: 'text',
        text: { content: text },
      }
    }

    case 'telegram': {
      const base: Record<string, unknown> = {
        text,
        ...(target.chatId?.trim() ? { chat_id: target.chatId.trim() } : {}),
      }
      if (eventType === 'created' && card.options.length > 0) {
        base.reply_markup = {
          inline_keyboard: [
            card.options.map(opt => ({
              text: opt.recommended ? `${opt.label} (推荐)` : opt.label,
              callback_data: `tb:${card.id}:${opt.id}`,
            })),
          ],
        }
      }
      return base
    }

    case 'wecom':
      return {
        msgtype: 'text',
        text: { content: text },
      }

    case 'slack':
      return { text }

    case 'discord':
      return { content: text }

    default:
      return {
        event: eventType === 'created'
          ? 'action_card.created'
          : eventType === 'expired'
            ? 'action_card.expired'
            : 'action_card.resolved',
        text,
        actionCard: card,
      }
  }
}

async function postJsonWithTimeout(url: string, payload: Record<string, unknown>, timeoutMs = 5000): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    return res.ok
  }
  catch (_err) {
    return false
  }
  finally {
    clearTimeout(timer)
  }
}

export async function dispatchActionCardToIm(
  settings: BoardSettings,
  card: ActionCardRecord,
  baseUrl = 'http://127.0.0.1:3080',
): Promise<ImDeliveryRecord[]> {
  const targets = settings.imOutboundTargets.filter(t => t.enabled && t.url.trim())
  if (targets.length === 0) return []

  const text = formatCardMessage(card, baseUrl)
  const results: ImDeliveryRecord[] = []
  for (const target of targets) {
    const url = buildSignedTargetUrl(target)
    const ok = await postJsonWithTimeout(url, buildOutboundPayload(target, text, card, 'created', baseUrl))
    results.push({
      targetId: target.id,
      channel: target.channel,
      label: target.label,
      status: ok ? 'sent' : 'failed',
      sentAt: new Date().toISOString(),
    })
  }
  return results
}

export async function notifyOtherChannelsResolved(
  settings: BoardSettings,
  card: ActionCardRecord,
  winnerChannel: string,
  baseUrl = 'http://127.0.0.1:3080',
): Promise<ImDeliveryRecord[]> {
  if (!settings.notifyOtherChannelsOnResolve) {
    return [...card.imDeliveries]
  }
  const targetMap = new Map(settings.imOutboundTargets.map(t => [t.id, t]))
  const selectedLabels = card.selectedOptions.map(id => card.options.find(o => o.id === id)?.label ?? id)
  const summaryText = [
    `[已处理] ${card.id} ${card.title}`,
    `处理渠道: ${winnerChannel}`,
    selectedLabels.length > 0 ? `结果: ${selectedLabels.join(', ')}` : '',
    card.customNote ? `备注: ${card.customNote}` : '',
    '其他渠道无需重复操作。',
  ].filter(Boolean).join('\n')

  const updated: ImDeliveryRecord[] = []
  for (const delivery of card.imDeliveries) {
    // Skip the winning channel itself and failed initial deliveries
    if (delivery.channel === winnerChannel || `im_${delivery.channel}` === winnerChannel || delivery.status !== 'sent') {
      updated.push(delivery)
      continue
    }
    const target = targetMap.get(delivery.targetId)
    if (!target || !target.enabled || !target.url.trim()) {
      updated.push(delivery)
      continue
    }
    const url = buildSignedTargetUrl(target)
    const ok = await postJsonWithTimeout(url, buildOutboundPayload(target, summaryText, card, 'resolved', baseUrl))
    updated.push(ok ? { ...delivery, status: 'notified_closed' } : delivery)
  }
  return updated
}

export async function notifyChannelsExpired(
  settings: BoardSettings,
  card: ActionCardRecord,
  baseUrl = 'http://127.0.0.1:3080',
): Promise<ImDeliveryRecord[]> {
  if (!settings.notifyOtherChannelsOnResolve) {
    return [...card.imDeliveries]
  }
  const targetMap = new Map(settings.imOutboundTargets.map(t => [t.id, t]))
  const expiredText = [
    `[已过期] ${card.id} ${card.title}`,
    card.expiresAt ? `截止时间: ${card.expiresAt}` : '',
    '该决策卡因超时未处理已自动过期，请前往任务看板重新发起或确认。',
  ].filter(Boolean).join('\n')

  const updated: ImDeliveryRecord[] = []
  for (const delivery of card.imDeliveries) {
    if (delivery.status !== 'sent') {
      updated.push(delivery)
      continue
    }
    const target = targetMap.get(delivery.targetId)
    if (!target || !target.enabled || !target.url.trim()) {
      updated.push(delivery)
      continue
    }
    const url = buildSignedTargetUrl(target)
    const ok = await postJsonWithTimeout(url, buildOutboundPayload(target, expiredText, card, 'expired', baseUrl))
    updated.push(ok ? { ...delivery, status: 'notified_expired' } : delivery)
  }
  return updated
}
