import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { importLegacyMarkdownTasks } from '../src/migrator.ts'
import { TaskBoardStore } from '../src/store.ts'
import { TaskBoardError } from '../src/types.ts'

describe('TaskBoardStore (node:sqlite)', () => {
  let store: TaskBoardStore
  let projectId: string

  beforeEach(() => {
    store = new TaskBoardStore(':memory:')
    projectId = store.ensureProject('/tmp/dsh-demo', 'dsh-demo').id
  })

  afterEach(() => {
    store.close()
  })

  it('enforces DAG cycle detection, readiness gating, and topological depth', () => {
    const t1 = store.createTask({ projectId, title: 'Design schema', priority: 'high' })
    const t2 = store.createTask({ projectId, title: 'Implement store', dependsOn: [t1.id] })
    const t3 = store.createTask({ projectId, title: 'Build UI', dependsOn: [t2.id] })

    // Cycle detection: T-001 -> T-003 would close T-001 <- T-002 <- T-003
    expect(() => store.addDependency(t1.id, t3.id)).toThrow(TaskBoardError)
    try {
      store.addDependency(t1.id, t3.id)
    }
    catch (err) {
      expect((err as TaskBoardError).code).toBe('TASK_DEPENDENCY_CYCLE')
    }

    // Only T-001 is ready; T-002 is blocked and cannot start
    const ready = store.getReadyTasks(projectId)
    expect(ready.map(t => t.id)).toEqual([t1.id])
    expect(store.getTask(t1.id).dagDepth).toBe(0)
    expect(store.getTask(t2.id).dagDepth).toBe(1)
    expect(store.getTask(t3.id).dagDepth).toBe(2)

    expect(() => store.startTask(t2.id)).toThrow(TaskBoardError)

    // Claiming next picks T-001; completing T-001 unlocks T-002
    const claimed = store.claimNextTask(projectId, { assignee: 'agent-a' })
    expect(claimed?.id).toBe(t1.id)
    expect(claimed?.status).toBe('doing')

    store.completeTask(t1.id, { summary: 'Schema done', verificationStatus: 'passed' })
    expect(store.getReadyTasks(projectId).map(t => t.id)).toEqual([t2.id])
    expect(store.getTask(t2.id).unresolvedBlockers).toEqual([])
  })

  it('enforces Review Gate (complete -> review -> reject -> approve -> done)', () => {
    const t = store.createTask({
      projectId,
      title: 'Refactor auth middleware',
      requiresReview: true,
    })

    store.startTask(t.id, { assignee: 'agent-auth' })
    const submitted = store.completeTask(t.id, { summary: 'Refactored JWT parser' })
    expect(submitted.task.status).toBe('review')
    expect(submitted.task.reviewStatus).toBe('pending')

    // Reject requires a non-empty note
    expect(() => store.rejectTask(t.id, { note: '   ' })).toThrow(TaskBoardError)

    const rejected = store.rejectTask(t.id, { note: 'Missing token expiry check', actor: 'lead' })
    expect(rejected.status).toBe('todo')
    expect(rejected.reviewStatus).toBe('rejected')
    expect(rejected.reviewNote).toBe('Missing token expiry check')

    // Re-run and approve
    store.startTask(t.id, { assignee: 'agent-auth' })
    store.completeTask(t.id, { summary: 'Added token expiry check' })
    const approved = store.approveTask(t.id, { note: 'Looks clean', actor: 'lead' })
    expect(approved.task.status).toBe('done')
    expect(approved.task.reviewStatus).toBe('approved')

    const comments = store.listComments(t.id)
    expect(comments.some(c => c.content.includes('Rejected: Missing token expiry check'))).toBe(true)
    expect(comments.some(c => c.content.includes('Approved: Looks clean'))).toBe(true)
  })

  it('handles Auto-Retry up to maxRetries and then marks task failed until manual reset', () => {
    const t = store.createTask({
      projectId,
      title: 'Run integration suite',
      maxRetries: 2,
    })

    // Attempt 1 fails -> auto-returns to todo (retryCount = 1)
    store.startTask(t.id)
    const f1 = store.failTask(t.id, { error: 'Flaky port binding' })
    expect(f1.retried).toBe(true)
    expect(f1.task.status).toBe('todo')
    expect(f1.task.retryCount).toBe(1)

    // Attempt 2 fails -> auto-returns to todo (retryCount = 2)
    store.startTask(t.id)
    const f2 = store.failTask(t.id, { error: 'Timeout waiting for DB' })
    expect(f2.retried).toBe(true)
    expect(f2.task.status).toBe('todo')
    expect(f2.task.retryCount).toBe(2)

    // Attempt 3 fails -> retries exhausted -> stays in failed
    store.startTask(t.id)
    const f3 = store.failTask(t.id, { error: 'Persistent syntax error' })
    expect(f3.retried).toBe(false)
    expect(f3.task.status).toBe('failed')
    expect(f3.task.retryCount).toBe(2)
    expect(f3.task.lastError).toBe('Persistent syntax error')

    // Manual reset clears retry counter and moves back to todo
    const reset = store.resetFailedTask(t.id, 'operator')
    expect(reset.status).toBe('todo')
    expect(reset.retryCount).toBe(0)
    expect(reset.lastError).toBe('')
  })

  it('spawns chained downstream task with upstream summary after review approval', () => {
    const parent = store.createTask({
      projectId,
      title: 'Generate API spec',
      requiresReview: true,
      nextTaskTemplate: {
        title: 'Implement API endpoints',
        description: 'Build Express handlers from the spec.',
        priority: 'urgent',
        assignee: 'agent-backend',
      },
    })

    store.startTask(parent.id, { assignee: 'agent-arch' })
    const pending = store.completeTask(parent.id, { summary: 'OpenAPI 3.1 spec ready at docs/api.yaml' })
    expect(pending.task.status).toBe('review')
    expect(pending.chainedTask).toBeNull()

    // Approving parent triggers chaining atomically
    const approved = store.approveTask(parent.id, { note: 'Spec approved' })
    expect(approved.task.status).toBe('done')
    expect(approved.chainedTask).not.toBeNull()
    expect(approved.chainedTask?.title).toBe('Implement API endpoints')
    expect(approved.chainedTask?.description).toContain('OpenAPI 3.1 spec ready at docs/api.yaml')
    expect(approved.chainedTask?.blockedBy).toEqual([parent.id])
    expect(approved.chainedTask?.isReady).toBe(true)
    expect(approved.chainedTask?.priority).toBe('urgent')
    expect(store.getTask(parent.id).chainedTaskId).toBe(approved.chainedTask?.id)
  })

  it('supports FTS5 conversation archiving and search', () => {
    store.appendConversationArchive({
      sessionId: 'sess-1',
      workspace: '/tmp/dsh-demo',
      direction: 'user_input',
      content: 'Please implement native SQLite Kanban board with DAG gating',
    })
    store.appendConversationArchive({
      sessionId: 'sess-1',
      workspace: '/tmp/dsh-demo',
      direction: 'agent_output',
      content: 'Completed TaskBoardStore implementation and verified all unit tests',
    })

    const hits = store.searchConversationArchives({ query: 'SQLite Kanban' })
    expect(hits).toHaveLength(1)
    expect(hits[0].direction).toBe('user_input')
    expect(hits[0].sessionId).toBe('sess-1')
  })

  it('imports legacy T-NNN.md files idempotently', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'dsh-task-migrate-'))
    try {
      const legacyDir = join(tmpRoot, '.dsh', 'tasks')
      mkdirSync(legacyDir, { recursive: true })
      writeFileSync(
        join(legacyDir, 'T-001.md'),
        [
          '---',
          'id: T-001',
          'title: Legacy migration test',
          'status: in_review',
          'priority: high',
          'task_type: bug',
          'assignee: bot-1',
          '---',
          '',
          'Details from old task-ledger.',
        ].join('\n'),
        'utf8',
      )

      const first = importLegacyMarkdownTasks(store, tmpRoot)
      expect(first.importedCount).toBe(1)
      expect(first.skippedCount).toBe(0)

      const migrated = store.getTask(first.importedIds[0])
      expect(migrated.title).toBe('Legacy migration test')
      expect(migrated.status).toBe('review')
      expect(migrated.priority).toBe('high')
      expect(migrated.taskType).toBe('bug')

      // Second run skips duplicate title
      const second = importLegacyMarkdownTasks(store, tmpRoot)
      expect(second.importedCount).toBe(0)
      expect(second.skippedCount).toBe(1)
    }
    finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })
})
