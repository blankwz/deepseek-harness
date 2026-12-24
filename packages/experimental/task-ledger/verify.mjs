import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  appendArchive,
  claimNextTask,
  createTask,
  getTask,
  listTasks,
  resolveTasksDir,
  searchArchive,
  updateTask,
} from './src/store.js'

const workDir = mkdtempSync(join(tmpdir(), 'dsh-task-ledger-work-'))
const mcpBoxWorkDir = mkdtempSync(join(tmpdir(), 'dsh-task-ledger-mcpbox-'))
const archivePath = join(workDir, 'conversations.jsonl')

try {
  // 1. Auto-compat with .mcp-server-box/tasks vs .dsh/tasks
  mkdirSync(join(mcpBoxWorkDir, '.mcp-server-box', 'tasks'), { recursive: true })
  assert.ok(resolveTasksDir(mcpBoxWorkDir).endsWith(join('.mcp-server-box', 'tasks')))
  assert.ok(resolveTasksDir(workDir).endsWith(join('.dsh', 'tasks')))

  // 2. Task CRUD + priority claim + verification trail
  const t1 = createTask(workDir, { title: 'Low priority cleanup', priority: 'low', taskType: 'chore' })
  const t2 = createTask(workDir, { title: 'Urgent auth fix', priority: 'urgent', taskType: 'bug' })
  assert.equal(t1.id, 'T-001')
  assert.equal(t2.id, 'T-002')

  const claimed = claimNextTask(workDir, { assignee: 'bot-alpha' })
  assert.equal(claimed.id, 'T-002')
  assert.equal(claimed.status, 'in_progress')
  assert.equal(claimed.assignee, 'bot-alpha')

  const updated = updateTask(workDir, 'T-002', {
    status: 'in_review',
    progressNote: 'Fixed token refresh race condition',
    verificationCommand: 'vitest run auth.test.ts',
    verificationStatus: 'passed',
    verificationSummary: '12/12 passed',
  })
  assert.equal(updated.status, 'in_review')
  assert.equal(updated.verification_status, 'passed')
  assert.ok(updated.body.includes('Fixed token refresh race condition'))
  assert.ok(updated.body.includes('12/12 passed'))
  assert.equal(listTasks(workDir, { status: 'todo' }).length, 1)
  assert.equal(getTask(workDir, 'T-002').status, 'in_review')

  // 3. Permanent conversation archive + search
  appendArchive({ sessionId: 's-1', workspace: workDir, direction: 'user_input', content: '请修复登录超时问题' }, archivePath)
  appendArchive({ sessionId: 's-1', workspace: workDir, direction: 'agent_output', content: '已完成登录超时修复并通过单测' }, archivePath)
  const hits = searchArchive({ query: '登录超时' }, archivePath)
  assert.equal(hits.length, 2)
  assert.equal(hits[0].direction, 'agent_output')
  assert.equal(hits[1].direction, 'user_input')

  // 4. Live DSH Cordis + @deepseek-ai/dsh-tools plugin verification
  const dshRoot = process.cwd()
  const req = createRequire(join(dshRoot, 'packages/todo/tool-todo/package.json'))
  const { Context } = await import(pathToFileURL(req.resolve('@deepseek-ai/cordis')).href)
  const taskLedger = await import('./src/index.js')

  const registeredTools = new Map()
  const ctx = new Context()
  const hostCtx = Object.create(ctx)
  hostCtx.tools = { register: (t) => registeredTools.set(t.name, t) }
  hostCtx.on = ctx.on.bind(ctx)
  hostCtx.emit = ctx.emit.bind(ctx)
  hostCtx.get = () => undefined
  taskLedger.apply(hostCtx, { archivePath })

  assert.deepEqual([...registeredTools.keys()].sort(), [
    'conversation_archive_search',
    'task_claim_next',
    'task_create',
    'task_get',
    'task_list',
    'task_update',
  ])

  // Execute tool_claim_next directly via defined tool
  const claimRes = await registeredTools.get('task_claim_next').execute({ assignee: 'bot-beta', cwd: workDir }, {})
  assert.equal(claimRes.claimed, true)
  assert.equal(claimRes.task.id, 'T-001')

  // Simulate DSH session/event archiving (real SessionEvent envelope with event.data)
  ctx.emit('session/event', { id: 's-live', cwd: workDir }, {
    type: 'user/message',
    seq: 1,
    data: { id: 'm-1', content: [{ type: 'text', text: '帮我领取下一个任务并执行' }], source: { kind: 'user' } },
  })
  ctx.emit('session/event', { id: 's-live', cwd: workDir }, {
    type: 'assistant/message',
    seq: 2,
    data: { message: { role: 'assistant', content: [{ type: 'text', text: '已领取 T-001 并完成清理' }] } },
  })
  const liveHits = searchArchive({ sessionId: 's-live' }, archivePath)
  assert.equal(liveHits.length, 2)

  const searchRes = await registeredTools.get('conversation_archive_search').execute({ query: '领取下一个任务' }, {})
  assert.equal(searchRes.count, 1)

  console.log(JSON.stringify({ ok: true, tools: [...registeredTools.keys()].sort(), claimedId: claimRes.task.id, archivedLiveTurns: liveHits.length }, null, 2))
} finally {
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true })
  if (existsSync(mcpBoxWorkDir)) rmSync(mcpBoxWorkDir, { recursive: true, force: true })
}
