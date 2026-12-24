/**
 * External integrations for @deepseek-ai/dsh-client-ui-task-board:
 * 1. Automatic Git remote detection (`git remote get-url origin`) + GitHub repo parsing.
 * 2. Local `gh` CLI probing, GitHub Issues pull (idempotent via source_ref), and writeback (comment/close).
 * 3. Multi-channel Webhook normalizer (IM: Feishu/DingTalk/Telegram/WeCom/Slack/Discord; Tools: GitHub/Linear/Jira/Sentry/Email/Generic).
 */

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { inferTaskType } from './auto-intake.ts'
import type { TaskBoardStore } from './store.ts'
import { TaskBoardError, type ProjectRecord, type TaskPriority, type TaskSource, type TaskView } from './types.ts'

export interface GhCliStatus {
  readonly available: boolean
  readonly authenticated: boolean
  readonly account: string
  readonly detail: string
}

export interface GitHubSyncResult {
  readonly repo: string
  readonly importedCount: number
  readonly skippedCount: number
  readonly importedIds: readonly string[]
}

export interface NormalizedIngestTask {
  readonly title: string
  readonly description: string
  readonly source: TaskSource
  readonly sourceRef: string
  readonly sourceUrl: string
  readonly priority: TaskPriority
}

export function parseGitHubRepoFromRemote(remoteUrl: string): string {
  const raw = String(remoteUrl ?? '').trim()
  if (!raw) return ''
  // Matches git@github.com:owner/repo.git, https://github.com/owner/repo.git, ssh://git@github.com/owner/repo
  const m = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(raw)
  return m && m[1] ? m[1] : ''
}

export function detectProjectGitInfo(cwd: string): { gitRemote: string; githubRepo: string } {
  if (!cwd || cwd === '__global__' || !existsSync(cwd)) {
    return { gitRemote: '', githubRepo: '' }
  }
  try {
    const out = execFileSync('git', ['-C', cwd, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      timeout: 2500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return {
      gitRemote: out,
      githubRepo: parseGitHubRepoFromRemote(out),
    }
  }
  catch (_err) {
    return { gitRemote: '', githubRepo: '' }
  }
}

export function checkGhCliStatus(): GhCliStatus {
  try {
    const out = execFileSync('gh', ['auth', 'status'], {
      encoding: 'utf8',
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const acctMatch = /Logged in to [^\s]+ account ([^\s(]+)/i.exec(out)
    return {
      available: true,
      authenticated: true,
      account: acctMatch && acctMatch[1] ? acctMatch[1] : 'authenticated',
      detail: out.trim().slice(0, 240),
    }
  }
  catch (err: unknown) {
    const e = err as { code?: string; stderr?: string | Buffer; stdout?: string | Buffer; message?: string }
    if (e.code === 'ENOENT') {
      return { available: false, authenticated: false, account: '', detail: 'gh CLI not installed in PATH' }
    }
    const combined = `${String(e.stdout ?? '')}\n${String(e.stderr ?? '')}`.trim()
    const acctMatch = /Logged in to [^\s]+ account ([^\s(]+)/i.exec(combined)
    if (acctMatch && acctMatch[1]) {
      return { available: true, authenticated: true, account: acctMatch[1], detail: combined.slice(0, 240) }
    }
    return {
      available: true,
      authenticated: false,
      account: '',
      detail: (combined || e.message || 'gh auth status failed').slice(0, 240),
    }
  }
}

function priorityFromLabels(labels: readonly string[]): TaskPriority {
  const joined = labels.join(' ').toLowerCase()
  if (/(p0|urgent|critical|blocker|sev0|sev1|紧急)/.test(joined)) return 'urgent'
  if (/(p1|high|important|高)/.test(joined)) return 'high'
  if (/(p3|low|minor|低)/.test(joined)) return 'low'
  return 'medium'
}

export function syncGitHubIssuesForProject(store: TaskBoardStore, project: ProjectRecord): GitHubSyncResult {
  let repo = project.githubRepo
  if (!repo && project.cwd && project.cwd !== '__global__') {
    const detected = detectProjectGitInfo(project.cwd)
    if (detected.githubRepo) {
      store.updateProjectGitInfo(project.id, detected.gitRemote, detected.githubRepo)
      repo = detected.githubRepo
    }
  }
  if (!repo) {
    throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Project "${project.name}" has no GitHub remote repository configured`)
  }

  let rawJson: string
  try {
    rawJson = execFileSync(
      'gh',
      ['issue', 'list', '--repo', repo, '--state', 'open', '--limit', '50', '--json', 'number,title,body,url,labels'],
      { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] },
    )
  }
  catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new TaskBoardError('TASK_INVALID_ARGUMENT', `gh issue list failed for ${repo}: ${msg}`)
  }

  const parsed = JSON.parse(rawJson || '[]') as Array<{
    number: number
    title: string
    body?: string
    url?: string
    labels?: Array<{ name?: string }>
  }>

  const importedIds: string[] = []
  let skippedCount = 0

  for (const issue of parsed) {
    const ref = `github:${repo}#${issue.number}`
    if (store.findTaskBySourceRef(ref)) {
      skippedCount++
      continue
    }
    const labelNames = (issue.labels ?? []).map(l => String(l.name ?? '')).filter(Boolean)
    const created = store.createTask({
      projectId: project.id,
      title: `#${issue.number} ${issue.title}`.trim(),
      description: String(issue.body ?? '').trim(),
      priority: priorityFromLabels(labelNames),
      taskType: inferTaskType(issue.title, `${labelNames.join(' ')} ${issue.body ?? ''}`),
      source: 'github_issue',
      sourceRef: ref,
      sourceUrl: String(issue.url ?? ''),
      actor: 'github-sync',
    })
    importedIds.push(created.id)
  }

  return {
    repo,
    importedCount: importedIds.length,
    skippedCount,
    importedIds,
  }
}

export function writeBackGitHubIssue(
  project: ProjectRecord,
  task: TaskView,
  opts?: { comment?: string | undefined; close?: boolean | undefined },
): { repo: string; issueNumber: number; commented: boolean; closed: boolean } {
  const m = /^github:([^#]+)#(\d+)$/i.exec(task.sourceRef)
  if (!m || !m[1] || !m[2]) {
    throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Task ${task.id} is not linked to a GitHub issue (sourceRef="${task.sourceRef}")`)
  }
  const repo = m[1] || project.githubRepo
  const issueNumber = Number.parseInt(m[2], 10)
  const commentText = (opts?.comment ?? task.resultSummary ?? '').trim()

  let commented = false
  let closed = false

  if (commentText) {
    execFileSync('gh', ['issue', 'comment', String(issueNumber), '--repo', repo, '--body', commentText], {
      encoding: 'utf8',
      timeout: 15000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    commented = true
  }

  if (opts?.close) {
    execFileSync('gh', ['issue', 'close', String(issueNumber), '--repo', repo], {
      encoding: 'utf8',
      timeout: 15000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    closed = true
  }

  return { repo, issueNumber, commented, closed }
}

const CHANNEL_SOURCE_MAP: Record<string, TaskSource> = {
  github: 'github_issue',
  github_issue: 'github_issue',
  feishu: 'im_feishu',
  im_feishu: 'im_feishu',
  dingtalk: 'im_dingtalk',
  im_dingtalk: 'im_dingtalk',
  telegram: 'im_telegram',
  im_telegram: 'im_telegram',
  wecom: 'im_wecom',
  im_wecom: 'im_wecom',
  slack: 'im_slack',
  im_slack: 'im_slack',
  discord: 'im_discord',
  im_discord: 'im_discord',
  linear: 'linear',
  jira: 'jira',
  sentry: 'sentry',
  email: 'email',
  webhook: 'webhook',
}

export function normalizeWebhookPayload(channelRaw: string, body: Record<string, unknown>): NormalizedIngestTask {
  const key = String(channelRaw ?? 'webhook').trim().toLowerCase()
  const source: TaskSource = CHANNEL_SOURCE_MAP[key] ?? 'webhook'

  // 1. GitHub Issue webhook
  if (source === 'github_issue' && body.issue && typeof body.issue === 'object') {
    const issue = body.issue as Record<string, unknown>
    const repoObj = body.repository as Record<string, unknown> | undefined
    const repo = String(repoObj?.full_name ?? '')
    const num = String(issue.number ?? '')
    const title = String(issue.title ?? '').trim()
    return {
      title: num ? `#${num} ${title}` : title,
      description: String(issue.body ?? '').trim(),
      source: 'github_issue',
      sourceRef: repo && num ? `github:${repo}#${num}` : '',
      sourceUrl: String(issue.html_url ?? issue.url ?? ''),
      priority: 'medium',
    }
  }

  // 2. Sentry alert webhook
  if (source === 'sentry') {
    const data = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : body
    const issue = data.issue && typeof data.issue === 'object' ? (data.issue as Record<string, unknown>) : data
    const title = String(issue.title ?? body.message ?? 'Sentry Alert').trim()
    const culprit = String(issue.culprit ?? '').trim()
    const id = String(issue.id ?? issue.shortId ?? '')
    return {
      title: `[Sentry] ${title}`,
      description: [culprit ? `Location: ${culprit}` : '', String(body.message ?? '')].filter(Boolean).join('\n'),
      source: 'sentry',
      sourceRef: id ? `sentry:${id}` : '',
      sourceUrl: String(issue.permalink ?? body.url ?? ''),
      priority: 'urgent',
    }
  }

  // 3. Linear webhook
  if (source === 'linear' && body.data && typeof body.data === 'object') {
    const d = body.data as Record<string, unknown>
    const ident = String(d.identifier ?? '')
    const title = String(d.title ?? 'Linear Issue').trim()
    return {
      title: ident ? `${ident} ${title}` : title,
      description: String(d.description ?? '').trim(),
      source: 'linear',
      sourceRef: ident ? `linear:${ident}` : '',
      sourceUrl: String(body.url ?? d.url ?? ''),
      priority: 'medium',
    }
  }

  // 4. Jira webhook
  if (source === 'jira' && body.issue && typeof body.issue === 'object') {
    const issue = body.issue as Record<string, unknown>
    const fields = issue.fields && typeof issue.fields === 'object' ? (issue.fields as Record<string, unknown>) : {}
    const issueKey = String(issue.key ?? '')
    const title = String(fields.summary ?? 'Jira Issue').trim()
    return {
      title: issueKey ? `${issueKey} ${title}` : title,
      description: String(fields.description ?? '').trim(),
      source: 'jira',
      sourceRef: issueKey ? `jira:${issueKey}` : '',
      sourceUrl: String(issue.self ?? ''),
      priority: 'medium',
    }
  }

  // 5. IM channels (Telegram / Feishu / DingTalk / Slack / Discord / WeCom)
  const msgObj = body.message && typeof body.message === 'object' ? (body.message as Record<string, unknown>) : null
  const eventObj = body.event && typeof body.event === 'object' ? (body.event as Record<string, unknown>) : null
  const textObj = body.text && typeof body.text === 'object' ? (body.text as Record<string, unknown>) : null

  const imText = String(
    body.title
    ?? body.subject
    ?? msgObj?.text
    ?? eventObj?.text
    ?? textObj?.content
    ?? body.content
    ?? body.text
    ?? '',
  ).trim()

  if (!imText) {
    throw new TaskBoardError('TASK_INVALID_ARGUMENT', `Webhook payload for "${channelRaw}" missing title/text/content`)
  }

  const firstLine = imText.split(/\r?\n/)[0]?.replace(/^#\s*/, '').trim() || imText
  const title = firstLine.length <= 72 ? firstLine : `${firstLine.slice(0, 69)}...`
  const description = typeof body.description === 'string'
    ? body.description
    : typeof body.body === 'string'
      ? body.body
      : imText
  const rawPriority = String(body.priority ?? 'medium').toLowerCase()
  const priority: TaskPriority = rawPriority === 'urgent' || rawPriority === 'high' || rawPriority === 'low'
    ? rawPriority
    : 'medium'

  return {
    title,
    description,
    source,
    sourceRef: typeof body.ref === 'string' ? body.ref.trim() : (typeof body.sourceRef === 'string' ? body.sourceRef.trim() : ''),
    sourceUrl: typeof body.url === 'string' ? body.url.trim() : (typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : ''),
    priority,
  }
}
