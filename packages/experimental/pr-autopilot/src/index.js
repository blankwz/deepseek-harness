/**
 * @deepseek-ai/dsh-pr-autopilot
 * Multi-repo GitHub PR review and CI-gated merge pipeline powered by octokit.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { Octokit } from 'octokit'

export const name = 'pr-autopilot'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

export function createGitHubClient(token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN) {
  return new Octokit({ auth: token || undefined })
}

export function parseRepo(repoSlug) {
  const parts = String(repoSlug || '').trim().split('/')
  if (
    parts.length !== 2
    || !parts[0]
    || !parts[1]
    || !/^[A-Za-z0-9._-]+$/u.test(parts[0])
    || !/^[A-Za-z0-9._-]+$/u.test(parts[1])
  ) {
    throw new Error(`Invalid repo format "${repoSlug}". Expected "owner/repo".`)
  }
  return { owner: parts[0], repo: parts[1] }
}

const VALID_REVIEW_EVENTS = new Set(['COMMENT', 'APPROVE', 'REQUEST_CHANGES'])
const VALID_MERGE_METHODS = new Set(['merge', 'squash', 'rebase'])

export function evaluateMergeSafety(pr, checkRuns) {
  if (pr?.draft) {
    return { safe: false, reason: 'Pull request is still a draft.' }
  }
  if (pr?.mergeable === false) {
    return { safe: false, reason: 'Pull request has merge conflicts and is not mergeable.' }
  }
  const pending = (checkRuns || []).filter((c) => c.status !== 'completed')
  if (pending.length > 0) {
    return {
      safe: false,
      reason: 'One or more CI checks are still in progress.',
      pendingChecks: pending.map((c) => ({ name: c.name, status: c.status })),
    }
  }
  const failed = (checkRuns || []).filter((c) => !['success', 'neutral', 'skipped'].includes(c.conclusion))
  if (failed.length > 0) {
    return {
      safe: false,
      reason: 'One or more CI checks failed.',
      failedChecks: failed.map((c) => ({ name: c.name, conclusion: c.conclusion })),
    }
  }
  return { safe: true }
}

export function apply(ctx) {
  const tools = [
    defineTool({
      name: 'pr_list_open',
      host: 'independent',
      description: 'List open pull requests across a GitHub repository (owner/repo) using Octokit.',
      parameters: {
        repo: { type: 'string', required: true, description: 'Repository in owner/repo format' },
        limit: { type: 'number', description: 'Max PRs to return (default 20)' },
      },
      async execute(args) {
        const { owner, repo } = parseRepo(args.repo)
        const octokit = createGitHubClient()
        const { data } = await octokit.rest.pulls.list({
          owner,
          repo,
          state: 'open',
          per_page: Math.max(1, Math.min(Math.floor(Number(args.limit) || 20), 50)),
        })
        return {
          repo: args.repo,
          count: data.length,
          pulls: data.map((p) => ({
            number: p.number,
            title: p.title,
            author: p.user?.login,
            draft: p.draft,
            head: p.head?.ref,
            base: p.base?.ref,
            updatedAt: p.updated_at,
            url: p.html_url,
          })),
        }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'pr_inspect_files',
      host: 'independent',
      description: 'Fetch changed files, additions/deletions, and patch snippets for a pull request to perform code review.',
      parameters: {
        repo: { type: 'string', required: true, description: 'Repository in owner/repo format' },
        pull_number: { type: 'number', required: true, description: 'Pull request number' },
      },
      async execute(args) {
        const { owner, repo } = parseRepo(args.repo)
        const octokit = createGitHubClient()
        const { data } = await octokit.rest.pulls.listFiles({
          owner,
          repo,
          pull_number: Number(args.pull_number),
          per_page: 50,
        })
        return {
          repo: args.repo,
          pullNumber: Number(args.pull_number),
          fileCount: data.length,
          files: data.map((f) => ({
            filename: f.filename,
            status: f.status,
            additions: f.additions,
            deletions: f.deletions,
            patch: f.patch ? f.patch.slice(0, 4000) : '',
          })),
        }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'pr_post_review',
      host: 'independent',
      description: 'Submit an automated pull request review (COMMENT, APPROVE, or REQUEST_CHANGES) via Octokit.',
      parameters: {
        repo: { type: 'string', required: true, description: 'Repository in owner/repo format' },
        pull_number: { type: 'number', required: true, description: 'Pull request number' },
        event: { type: 'string', required: true, description: 'COMMENT, APPROVE, or REQUEST_CHANGES' },
        body: { type: 'string', required: true, description: 'Review summary body' },
      },
      async execute(args) {
        if (!process.env.GITHUB_TOKEN && !process.env.GH_TOKEN) {
          return { ok: false, error: 'GITHUB_TOKEN or GH_TOKEN is required to post PR reviews.' }
        }
        const event = String(args.event || '').toUpperCase()
        if (!VALID_REVIEW_EVENTS.has(event)) {
          throw new Error(`Invalid review event "${args.event}". Expected one of: COMMENT, APPROVE, REQUEST_CHANGES`)
        }
        const { owner, repo } = parseRepo(args.repo)
        const octokit = createGitHubClient()
        const { data } = await octokit.rest.pulls.createReview({
          owner,
          repo,
          pull_number: Number(args.pull_number),
          event,
          body: args.body,
        })
        return { ok: true, reviewId: data.id, state: data.state, url: data.html_url }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'pr_merge_safe',
      host: 'independent',
      description: 'Check CI status checks on a PR and merge only if checks pass and PR is not draft.',
      parameters: {
        repo: { type: 'string', required: true, description: 'Repository in owner/repo format' },
        pull_number: { type: 'number', required: true, description: 'Pull request number' },
        merge_method: { type: 'string', description: 'merge, squash, or rebase (default: squash)' },
        dry_run: { type: 'boolean', description: 'If true, only verify merge readiness without merging' },
      },
      async execute(args) {
        if (!process.env.GITHUB_TOKEN && !process.env.GH_TOKEN) {
          return { ok: false, error: 'GITHUB_TOKEN or GH_TOKEN is required to merge pull requests.' }
        }
        const mergeMethod = String(args.merge_method || 'squash').toLowerCase()
        if (!VALID_MERGE_METHODS.has(mergeMethod)) {
          throw new Error(`Invalid merge_method "${args.merge_method}". Expected one of: merge, squash, rebase`)
        }
        const { owner, repo } = parseRepo(args.repo)
        const octokit = createGitHubClient()
        const { data: pr } = await octokit.rest.pulls.get({
          owner,
          repo,
          pull_number: Number(args.pull_number),
        })
        const { data: checks } = await octokit.rest.checks.listForRef({
          owner,
          repo,
          ref: pr.head.sha,
        })
        const safety = evaluateMergeSafety(pr, checks.check_runs)
        if (!safety.safe) {
          return { ok: false, blocked: true, ...safety }
        }
        if (args.dry_run) {
          return { ok: true, dryRun: true, mergeable: pr.mergeable, checkCount: checks.total_count }
        }
        const { data: merged } = await octokit.rest.pulls.merge({
          owner,
          repo,
          pull_number: Number(args.pull_number),
          merge_method: mergeMethod,
        })
        return { ok: true, merged: merged.merged, sha: merged.sha, message: merged.message }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `pr-autopilot: ${tool.name}`)
  }
}
