/** Seeflow orchestrator sidebar entry and main page copy (zero emojis). */
export const zh = {
  panel: 'Seeflow 编排',
  title: 'Seeflow 可视化编排器',
  back: '返回 DSH',
  reload: '重新加载',
  urlLabel: '编排器地址',
  connecting: '正在连接 Seeflow 编排器...',
  offlineHint: '如页面空白，请确认 Seeflow 开发服务已在本地启动（默认 http://127.0.0.1:5173）。',
} as const

export type SeeflowLocaleKey = keyof typeof zh

export const en: Record<SeeflowLocaleKey, string> = {
  panel: 'Seeflow',
  title: 'Seeflow Agent Orchestrator',
  back: 'Back to DSH',
  reload: 'Reload',
  urlLabel: 'Orchestrator URL',
  connecting: 'Connecting to Seeflow orchestrator...',
  offlineHint: 'If the canvas does not load, make sure the local Seeflow server is running (default http://127.0.0.1:5173).',
}
