/**
 * Model-first automatic task intake & classification engine ported from mcp-server-box.
 * Classifies incoming user prompts into:
 * - 'log_only': pure build/package commands or empty noise (never pollutes the board)
 * - 'short_continuation': brief confirmations/follow-ups attached to the active task
 * - 'new_task': concrete requirements/bugs/refactors that auto-create a `doing` task
 */

import type { TaskType } from './types.ts'

export type AutoInputKind = 'log_only' | 'short_continuation' | 'new_task'

const PACKAGING_KEYWORDS = [
  '打包',
  '发布包',
  '发包',
  '打个包',
  '重新打',
  '打release',
  '编译一下',
  'build release',
]

const DEV_CHANGE_KEYWORDS = [
  '修复',
  '修改',
  '新增',
  '添加',
  '优化',
  '重构',
  '删除',
  '移除',
  '排查',
  '诊断',
  '设计',
  '实现',
  '报错',
  '失败',
  'bug',
  'fix',
  'feature',
  'refactor',
  '改一下',
  '调整',
  '升级',
  '改造',
]

const SHORT_CONTINUATIONS = new Set([
  '继续',
  '继续吧',
  '继续做',
  '接着',
  '接着做',
  '接着来',
  '好的',
  '好',
  '好吧',
  '可以',
  '可以的',
  '行',
  '行吧',
  '嗯',
  '嗯嗯',
  'ok',
  'okay',
  'yes',
  'yep',
  'sure',
  'go',
  'go on',
  'continue',
  'proceed',
  '开始',
  '开始吧',
  '动手',
  '动手吧',
  '改吧',
  '做吧',
  '升级吧',
  '你来升级吧',
  '谢谢',
  '收到',
])

export function normalizePromptForClassify(raw: string): string {
  return String(raw ?? '')
    .replace(/^@\S+\s+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function classifyAutoUserInput(rawContent: string): AutoInputKind {
  const cleaned = normalizePromptForClassify(rawContent)
  if (!cleaned) return 'log_only'
  const lower = cleaned.toLowerCase()
  const charLen = [...cleaned].length

  // 1. Pure build / package / release one-liners without dev-change intent -> log_only
  const hasPackaging = PACKAGING_KEYWORDS.some(kw => lower.includes(kw))
  const hasDevChange = DEV_CHANGE_KEYWORDS.some(kw => lower.includes(kw))
  if (charLen <= 40 && hasPackaging && !hasDevChange) {
    return 'log_only'
  }

  // 2. Very short confirmations / continuations -> attach to recent active task
  const strippedPunct = lower.replace(/[。！!？?,.，、~\s]+$/g, '')
  if (SHORT_CONTINUATIONS.has(strippedPunct)) {
    return 'short_continuation'
  }
  if (charLen <= 8 && !hasDevChange) {
    return 'short_continuation'
  }

  return 'new_task'
}

export function inferTaskType(title: string, body = ''): TaskType {
  const text = `${title} ${body}`.toLowerCase()
  if (/(bug|fix|error|crash|报错|修复|失败|异常|问题|故障|缺陷|打不开|乱码)/.test(text)) {
    return 'bug'
  }
  if (/(optimi|perf|refactor|优化|重构|精简|美化|样式|css|体验|改进)/.test(text)) {
    return 'optimize'
  }
  if (/(research|study|compare|调研|分析|评估|对比|方案|找.*系统|github)/.test(text)) {
    return 'research'
  }
  if (/(chore|build|ci|release|deploy|打包|发布|配置|依赖|迁移)/.test(text)) {
    return 'chore'
  }
  return 'feature'
}

export function extractTaskTitle(rawContent: string): string {
  const cleaned = normalizePromptForClassify(rawContent)
  const firstLine = cleaned.split(/\r?\n/)[0]?.trim() || cleaned
  const stripped = firstLine.replace(/^[#*\-\d.\s]+/, '').trim()
  if (stripped.length <= 72) return stripped || 'Untitled Task'
  return `${stripped.slice(0, 69).trimEnd()}...`
}

export function extractExplicitTaskId(rawContent: string): string | null {
  const m = /\b(T-\d{1,6})\b/i.exec(String(rawContent ?? ''))
  return m && m[1] ? m[1].toUpperCase() : null
}
