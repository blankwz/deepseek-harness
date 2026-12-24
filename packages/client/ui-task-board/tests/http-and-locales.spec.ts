import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.ts'
import { handleTaskBoardHttpRequest } from '../src/index.ts'
import { TaskBoardStore } from '../src/store.ts'

const EMOJI_RE = /\p{Extended_Pictographic}/u

function asHttpType<T>(value: unknown): T {
  return value as T
}

async function invokeRoute(
  store: TaskBoardStore,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const payload = body !== undefined ? JSON.stringify(body) : ''
  const req = asHttpType<IncomingMessage>(Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []))
  req.method = method
  req.url = url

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

describe('ui-task-board HTTP API and locale integrity', () => {
  let store: TaskBoardStore

  beforeEach(() => {
    store = new TaskBoardStore(':memory:')
  })

  afterEach(() => {
    store.close()
  })

  it('contains zero Unicode emojis across zh and en locales', () => {
    for (const [k, v] of Object.entries(zh)) {
      expect(EMOJI_RE.test(v), `zh.${k}`).toBe(false)
    }
    for (const [k, v] of Object.entries(en)) {
      expect(EMOJI_RE.test(v), `en.${k}`).toBe(false)
    }
  })

  it('handles full task lifecycle over HTTP (create -> start -> review -> approve -> chain)', async () => {
    const snap0 = await invokeRoute(store, 'GET', '/api/task-board/snapshot?cwd=/tmp/http-demo')
    expect(snap0.status).toBe(200)
    const projectId = (snap0.json.project as { id: string }).id

    const created = await invokeRoute(store, 'POST', '/api/task-board/tasks', {
      projectId,
      title: 'Draft schema',
      requiresReview: true,
      nextTaskTemplate: { title: 'Write migration', description: 'Apply schema changes.' },
    })
    expect(created.status).toBe(201)
    const taskId = (created.json.task as { id: string }).id

    const started = await invokeRoute(store, 'POST', `/api/task-board/tasks/${taskId}/transition`, {
      action: 'start',
      assignee: 'agent-1',
    })
    expect(started.status).toBe(200)
    expect((started.json.task as { status: string }).status).toBe('doing')

    const completed = await invokeRoute(store, 'POST', `/api/task-board/tasks/${taskId}/transition`, {
      action: 'complete',
      summary: 'Schema drafted',
    })
    expect(completed.status).toBe(200)
    expect((completed.json.task as { status: string }).status).toBe('review')

    const approved = await invokeRoute(store, 'POST', `/api/task-board/tasks/${taskId}/transition`, {
      action: 'approve',
      note: 'Approved',
    })
    expect(approved.status).toBe(200)
    expect((approved.json.task as { status: string }).status).toBe('done')
    expect((approved.json.chainedTask as { title: string }).title).toBe('Write migration')

    const details = await invokeRoute(store, 'GET', `/api/task-board/tasks/${taskId}/details`)
    expect(details.status).toBe(200)
    expect((details.json.comments as unknown[]).length).toBeGreaterThanOrEqual(2)
    expect((details.json.audit as unknown[]).length).toBeGreaterThanOrEqual(4)
  })

  it('auto-intakes user requirements, ignores noise, continues active task, and auto-completes on agent reply', async () => {
    // Pure packaging one-liner -> log_only
    const noise = store.upsertFromConversationEvent({
      cwd: '/tmp/auto-demo',
      sessionId: 'sess-auto',
      direction: 'user_input',
      content: '打个包',
    })
    expect(noise.appliedMode).toBe('log_only')
    expect(noise.task).toBeNull()

    // Real bug report -> auto-creates task directly in doing with inferred type = bug
    const created = store.upsertFromConversationEvent({
      cwd: '/tmp/auto-demo',
      sessionId: 'sess-auto',
      direction: 'user_input',
      content: '修复登录接口 token 过期报错问题',
    })
    expect(created.appliedMode).toBe('new_task')
    expect(created.task?.status).toBe('doing')
    expect(created.task?.taskType).toBe('bug')

    // Short continuation -> attaches to the same active task
    const cont = store.upsertFromConversationEvent({
      cwd: '/tmp/auto-demo',
      sessionId: 'sess-auto',
      direction: 'user_input',
      content: '继续吧',
    })
    expect(cont.appliedMode).toBe('continue_task')
    expect(cont.task?.id).toBe(created.task?.id)

    // Agent output -> advances doing -> review (never prematurely marks done)
    const reviewed = store.upsertFromConversationEvent({
      cwd: '/tmp/auto-demo',
      sessionId: 'sess-auto',
      direction: 'agent_output',
      content: '已修复 token 过期校验并跑通全部单元测试。',
    })
    expect(reviewed.appliedMode).toBe('auto_complete')
    expect(reviewed.task?.status).toBe('review')
    expect(reviewed.task?.reviewStatus).toBe('pending')
    expect(reviewed.task?.resultSummary).toContain('已修复 token 过期校验')

    // Explicit task ID dispatch from Kanban board binds session & reuses task without duplicating
    const project = store.ensureProject('/tmp/auto-demo')
    const todoTask = store.createTask({ projectId: project.id, title: '重构路由中间件' })
    const beforeCount = store.listTasks(project.id).length
    const dispatched = store.upsertFromConversationEvent({
      cwd: '/tmp/auto-demo',
      sessionId: 'sess-dispatch-99',
      direction: 'user_input',
      content: `请执行任务看板中的任务 ${todoTask.id}: 重构路由中间件`,
    })
    expect(dispatched.appliedMode).toBe('continue_task')
    expect(dispatched.task?.id).toBe(todoTask.id)
    expect(dispatched.task?.status).toBe('doing')
    expect(dispatched.task?.sessionId).toBe('sess-dispatch-99')
    expect(store.listTasks(project.id).length).toBe(beforeCount)

    // Structured Model/Bot assignee endpoint returns catalog & PATCH persists assigneeType/Id/Label
    const catalogRes = await invokeRoute(store, 'GET', '/api/task-board/assignees')
    expect(catalogRes.status).toBe(200)
    expect(Array.isArray(catalogRes.json.models)).toBe(true)
    expect(Array.isArray(catalogRes.json.bots)).toBe(true)

    const patched = await invokeRoute(store, 'PATCH', `/api/task-board/tasks/${created.task?.id}`, {
      assigneeType: 'model',
      assigneeId: 'deepseek/deepseek-reasoner',
      assigneeLabel: 'deepseek-reasoner',
    })
    expect(patched.status).toBe(200)
    expect((patched.json.task as { assigneeType: string; assigneeId: string }).assigneeType).toBe('model')
    expect((patched.json.task as { assigneeType: string; assigneeId: string }).assigneeId).toBe('deepseek/deepseek-reasoner')

    // Task creation without projectId/cwd defaults cleanly to the Global project
    const globalTaskRes = await invokeRoute(store, 'POST', '/api/task-board/tasks', {
      title: 'Global task without explicit project',
    })
    expect(globalTaskRes.status).toBe(201)
    expect((globalTaskRes.json.task as { projectId: string; projectName: string }).projectId).toBe('proj-global')
    expect((globalTaskRes.json.task as { projectName: string }).projectName).toBe('全局')

    // Adding a project via POST /projects works and all-projects snapshot lists tasks across every project
    const addedProj = await invokeRoute(store, 'POST', '/api/task-board/projects', {
      path: '/tmp/ws-gamma',
      name: 'Gamma Service',
    })
    expect(addedProj.status).toBe(201)
    expect((addedProj.json.project as { name: string }).name).toBe('Gamma Service')

    // Syncing DSH workspaces persists workspaceId and exposes projects in snapshot
    const synced = store.syncWorkspaces([
      { id: 'ws-uuid-1', path: '/tmp/ws-alpha', title: 'Alpha App' },
      { id: 'ws-uuid-2', path: '/tmp/ws-beta', title: 'Beta API' },
    ])
    expect(synced).toHaveLength(2)
    expect(synced[0]?.workspaceId).toBe('ws-uuid-1')
    const snapByWs = store.getSnapshot('ws-uuid-2')
    expect(snapByWs.project?.name).toBe('Beta API')
    expect(snapByWs.project?.workspaceId).toBe('ws-uuid-2')

    const allSnap = store.getSnapshot('all')
    expect(allSnap.project).toBeNull()
    expect(allSnap.tasks.length).toBeGreaterThanOrEqual(2)
    expect(allSnap.tasks.every(t => typeof t.projectName === 'string' && t.projectName.length > 0)).toBe(true)
  })
})
