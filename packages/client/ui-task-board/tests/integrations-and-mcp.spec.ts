import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { handleTaskBoardHttpRequest } from '../src/index.ts'
import { normalizeWebhookPayload, parseGitHubRepoFromRemote } from '../src/integrations.ts'
import { TaskBoardStore } from '../src/store.ts'

function asHttpType<T>(value: unknown): T {
  return value as T
}

async function invokeHttp(
  store: TaskBoardStore,
  method: string,
  url: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const payload = body !== undefined ? JSON.stringify(body) : ''
  const req = asHttpType<IncomingMessage>(Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []))
  req.method = method
  req.url = url
  req.headers = headers ?? {}

  let statusCode = 200
  let rawBody = ''
  const res = asHttpType<ServerResponse>({
    writableEnded: false,
    destroyed: false,
    setHeader() {},
    end(chunk?: string | Buffer) {
      if (chunk) rawBody += String(chunk)
      this.writableEnded = true
    },
    get statusCode() {
      return statusCode
    },
    set statusCode(code: number) {
      statusCode = code
    },
  })

  await handleTaskBoardHttpRequest(store, req, res)
  return {
    status: statusCode,
    json: rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {},
  }
}

describe('ui-task-board external MCP, webhooks, and git remote parsing', () => {
  let store: TaskBoardStore

  beforeEach(() => {
    store = new TaskBoardStore(':memory:')
  })

  afterEach(() => {
    store.close()
  })

  it('parses GitHub owner/repo from SSH and HTTPS git remotes', () => {
    expect(parseGitHubRepoFromRemote('git@github.com:blankwz/deepseek-harness.git')).toBe('blankwz/deepseek-harness')
    expect(parseGitHubRepoFromRemote('https://github.com/blankwz/Seeflow.git')).toBe('blankwz/Seeflow')
    expect(parseGitHubRepoFromRemote('https://github.com/blankwz/Seeflow/')).toBe('blankwz/Seeflow')
    expect(parseGitHubRepoFromRemote('https://gitlab.com/foo/bar.git')).toBe('')
  })

  it('normalizes webhook payloads for GitHub, Sentry, Linear, and IM channels', () => {
    const gh = normalizeWebhookPayload('github', {
      repository: { full_name: 'blankwz/dsh' },
      issue: { number: 42, title: 'Fix crash', body: 'Stack trace...', html_url: 'https://github.com/blankwz/dsh/issues/42' },
    })
    expect(gh.source).toBe('github_issue')
    expect(gh.sourceRef).toBe('github:blankwz/dsh#42')
    expect(gh.title).toBe('#42 Fix crash')

    const sentry = normalizeWebhookPayload('sentry', {
      data: { issue: { id: '9911', title: 'TypeError in auth', culprit: 'auth.ts', permalink: 'https://sentry.io/9911' } },
    })
    expect(sentry.source).toBe('sentry')
    expect(sentry.priority).toBe('urgent')
    expect(sentry.sourceRef).toBe('sentry:9911')

    const linear = normalizeWebhookPayload('linear', {
      data: { identifier: 'ENG-12', title: 'Add dark mode', description: 'Use alias tokens' },
      url: 'https://linear.app/issue/ENG-12',
    })
    expect(linear.source).toBe('linear')
    expect(linear.sourceRef).toBe('linear:ENG-12')

    const tg = normalizeWebhookPayload('telegram', {
      message: { text: '# 优化首页加载速度' },
    })
    expect(tg.source).toBe('im_telegram')
    expect(tg.title).toBe('优化首页加载速度')
  })

  it('serves standard JSON-RPC 2.0 MCP over POST /api/task-board/mcp with Bearer Token auth', async () => {
    const settings = store.getSettings()

    // Rejects missing token
    const unauth = await invokeHttp(store, 'POST', '/api/task-board/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
    })
    expect(unauth.status).toBe(401)

    const authHeaders = { authorization: `Bearer ${settings.mcpToken}` }

    const init = await invokeHttp(store, 'POST', '/api/task-board/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
    }, authHeaders)
    expect(init.status).toBe(200)
    expect((init.json.result as { serverInfo: { name: string } }).serverInfo.name).toBe('dsh-task-board')

    const toolsList = await invokeHttp(store, 'POST', '/api/task-board/mcp', {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    }, authHeaders)
    expect(toolsList.status).toBe(200)
    expect(((toolsList.json.result as { tools: unknown[] }).tools).length).toBeGreaterThanOrEqual(6)

    const created = await invokeHttp(store, 'POST', '/api/task-board/mcp', {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'task_board_create', arguments: { title: 'Task created via external MCP' } },
    }, authHeaders)
    expect(created.status).toBe(200)
    const contentText = ((created.json.result as { content: Array<{ text: string }> }).content[0]?.text) ?? '{}'
    const parsedTask = JSON.parse(contentText) as { id: string; source: string; projectId: string }
    expect(parsedTask.source).toBe('mcp')
    expect(parsedTask.projectId).toBe('proj-global')
  })

  it('ingests and deduplicates webhook tasks by source_ref with secret auth', async () => {
    const settings = store.getSettings()
    const payload = {
      data: { issue: { id: 'err-777', title: 'Redis connection refused', permalink: 'https://sentry.io/777' } },
    }

    const rejected = await invokeHttp(store, 'POST', '/api/task-board/ingest/sentry', payload)
    expect(rejected.status).toBe(401)

    const first = await invokeHttp(
      store,
      'POST',
      '/api/task-board/ingest/sentry',
      payload,
      { 'x-task-board-secret': settings.webhookSecret },
    )
    expect(first.status).toBe(201)
    expect(first.json.deduplicated).toBe(false)
    expect((first.json.task as { source: string; priority: string }).source).toBe('sentry')
    expect((first.json.task as { priority: string }).priority).toBe('urgent')

    // Replaying the exact same Sentry issue deduplicates cleanly
    const second = await invokeHttp(
      store,
      'POST',
      `/api/task-board/ingest/sentry?secret=${settings.webhookSecret}`,
      payload,
    )
    expect(second.status).toBe(200)
    expect(second.json.deduplicated).toBe(true)
  })
})
