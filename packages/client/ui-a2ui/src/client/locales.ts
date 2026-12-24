/** A2UI native chat surface copy (plain text, zero emojis). */
export const zh = {
  badge: 'A2UI',
  preparing: '正在生成交互界面...',
  invalidPayload: '无法解析 A2UI 界面数据',
  showJson: '查看 JSON',
  hideJson: '收起 JSON',
  submitted: '已提交动作',
  unlockEdit: '重新修改',
  sending: '发送中...',
  submitError: '发送失败',
  emptySurface: '当前界面暂无组件',
  foldedHint: '已在回答下方保持展开交互',
  tabFallback: '标签 {index}',
} as const

export type A2uiLocaleKey = keyof typeof zh

export const en: Record<A2uiLocaleKey, string> = {
  badge: 'A2UI',
  preparing: 'Composing interactive UI...',
  invalidPayload: 'Unable to parse A2UI surface payload',
  showJson: 'View JSON',
  hideJson: 'Hide JSON',
  submitted: 'Submitted action',
  unlockEdit: 'Edit again',
  sending: 'Sending...',
  submitError: 'Failed to send',
  emptySurface: 'No components in surface',
  foldedHint: 'Interactive surface pinned below reply',
  tabFallback: 'Tab {index}',
}
