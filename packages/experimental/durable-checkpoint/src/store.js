/**
 * XState v5 durable workflow state machine + native node:sqlite checkpoint store.
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { assign, createActor, createMachine } from 'xstate'

export const DEFAULT_CHECKPOINT_DB = join(homedir(), '.dsh', 'durable-checkpoint', 'checkpoints.db')

export const durableWorkflowMachine = createMachine({
  id: 'dshDurableWorkflow',
  initial: 'running',
  context: ({ input }) => ({
    workflowId: input?.workflowId ?? '',
    title: input?.title ?? '',
    currentStep: input?.currentStep ?? 'init',
    stepsCompleted: Array.isArray(input?.stepsCompleted) ? [...input.stepsCompleted] : [],
    data: input?.data && typeof input.data === 'object' ? { ...input.data } : {},
    pauseReason: null,
    error: null,
  }),
  states: {
    running: {
      on: {
        ADVANCE: {
          actions: assign({
            currentStep: ({ event }) => event.step,
            stepsCompleted: ({ context, event }) =>
              event.completedStep
                ? [...context.stepsCompleted, event.completedStep]
                : context.stepsCompleted,
            data: ({ context, event }) =>
              event.patch && typeof event.patch === 'object'
                ? { ...context.data, ...event.patch }
                : context.data,
          }),
        },
        PAUSE_HITL: {
          target: 'paused_hitl',
          actions: assign({
            pauseReason: ({ event }) => event.reason ?? 'Awaiting human approval',
            data: ({ context, event }) =>
              event.patch && typeof event.patch === 'object'
                ? { ...context.data, ...event.patch }
                : context.data,
          }),
        },
        COMPLETE: {
          target: 'completed',
          actions: assign({
            currentStep: 'done',
            data: ({ context, event }) =>
              event.patch && typeof event.patch === 'object'
                ? { ...context.data, ...event.patch }
                : context.data,
          }),
        },
        FAIL: {
          target: 'failed',
          actions: assign({
            error: ({ event }) => event.error ?? 'Unknown error',
          }),
        },
      },
    },
    paused_hitl: {
      on: {
        RESUME: {
          target: 'running',
          actions: assign({
            pauseReason: null,
            currentStep: ({ context, event }) => event.step ?? context.currentStep,
            data: ({ context, event }) =>
              event.patch && typeof event.patch === 'object'
                ? { ...context.data, ...event.patch }
                : context.data,
          }),
        },
        FAIL: {
          target: 'failed',
          actions: assign({ error: ({ event }) => event.error ?? 'Cancelled during pause' }),
        },
      },
    },
    completed: { type: 'final' },
    failed: {
      on: {
        RESUME: {
          target: 'running',
          actions: assign({ error: null }),
        },
      },
    },
  },
})

const VALID_ACTIONS = new Set(['ADVANCE', 'PAUSE_HITL', 'RESUME', 'COMPLETE', 'FAIL'])

export class DurableCheckpointStore {
  constructor(dbPath = DEFAULT_CHECKPOINT_DB) {
    this.dbPath = dbPath
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;')
    }
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workflows (
        workflow_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        current_step TEXT NOT NULL,
        latest_revision INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS checkpoints (
        workflow_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        current_step TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (workflow_id, revision)
      );
    `)
  }

  close() {
    this.db.close()
  }

  createWorkflow({ workflowId, title, initialStep = 'init', data = {} }) {
    const id = workflowId?.trim() || `wf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    const actor = createActor(durableWorkflowMachine, {
      input: { workflowId: id, title: title || id, currentStep: initialStep, data },
    })
    actor.start()
    const snapshot = actor.getPersistedSnapshot()
    actor.stop()

    const now = new Date().toISOString()
    const status = String(snapshot.value)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare(`
        INSERT INTO workflows (workflow_id, title, status, current_step, latest_revision, updated_at)
        VALUES (?, ?, ?, ?, 1, ?)
      `).run(id, title || id, status, initialStep, now)

      this.db.prepare(`
        INSERT INTO checkpoints (workflow_id, revision, event_type, note, status, current_step, snapshot_json, created_at)
        VALUES (?, 1, 'CREATE', 'Workflow created', ?, ?, ?, ?)
      `).run(id, status, initialStep, JSON.stringify(snapshot), now)
      this.db.exec('COMMIT')
    }
    catch (txErr) {
      this.db.exec('ROLLBACK')
      throw txErr
    }

    return { workflowId: id, revision: 1, status, currentStep: initialStep, context: snapshot.context }
  }

  transitionWorkflow(workflowId, event, note = '') {
    const actionType = String(event?.type || '').toUpperCase()
    if (!VALID_ACTIONS.has(actionType)) {
      throw new Error(`Invalid workflow action "${event?.type}". Expected one of: ${Array.from(VALID_ACTIONS).join(', ')}`)
    }
    const row = this.db.prepare(`
      SELECT revision, snapshot_json FROM checkpoints
      WHERE workflow_id = ? ORDER BY revision DESC LIMIT 1
    `).get(workflowId)
    if (!row) {
      throw new Error(`Workflow not found: ${workflowId}`)
    }

    const prevSnapshot = JSON.parse(row.snapshot_json)
    const actor = createActor(durableWorkflowMachine, { snapshot: prevSnapshot })
    actor.start()
    actor.send({ ...event, type: actionType })
    const nextSnapshot = actor.getPersistedSnapshot()
    actor.stop()

    const prevSerialized = JSON.stringify({ value: prevSnapshot.value, context: prevSnapshot.context })
    const nextSerialized = JSON.stringify({ value: nextSnapshot.value, context: nextSnapshot.context })
    if (prevSerialized === nextSerialized) {
      throw new Error(`Action "${actionType}" is not valid from current state "${prevSnapshot.value}" (no state or context change).`)
    }

    const nextRev = Number(row.revision) + 1
    const status = String(nextSnapshot.value)
    const currentStep = String(nextSnapshot.context?.currentStep ?? '')
    const now = new Date().toISOString()

    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare(`
        INSERT INTO checkpoints (workflow_id, revision, event_type, note, status, current_step, snapshot_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(workflowId, nextRev, actionType, note, status, currentStep, JSON.stringify(nextSnapshot), now)

      this.db.prepare(`
        UPDATE workflows SET status = ?, current_step = ?, latest_revision = ?, updated_at = ?
        WHERE workflow_id = ?
      `).run(status, currentStep, nextRev, now, workflowId)
      this.db.exec('COMMIT')
    }
    catch (txErr) {
      this.db.exec('ROLLBACK')
      throw txErr
    }

    return { workflowId, revision: nextRev, status, currentStep, context: nextSnapshot.context }
  }

  timeTravelToRevision(workflowId, targetRevision, note = '') {
    if (!Number.isInteger(targetRevision) || targetRevision < 1) {
      throw new Error(`targetRevision must be a positive integer (received ${targetRevision})`)
    }
    const target = this.db.prepare(`
      SELECT revision, status, current_step, snapshot_json FROM checkpoints
      WHERE workflow_id = ? AND revision = ?
    `).get(workflowId, targetRevision)
    if (!target) {
      throw new Error(`Checkpoint revision ${targetRevision} not found for workflow ${workflowId}`)
    }

    const latest = this.db.prepare(`
      SELECT latest_revision FROM workflows WHERE workflow_id = ?
    `).get(workflowId)
    const nextRev = Number(latest?.latest_revision ?? targetRevision) + 1
    const now = new Date().toISOString()

    // Rehydrate via XState to validate snapshot integrity
    const restoredSnapshot = JSON.parse(target.snapshot_json)
    const actor = createActor(durableWorkflowMachine, { snapshot: restoredSnapshot })
    actor.start()
    const verified = actor.getPersistedSnapshot()
    actor.stop()

    const status = String(verified.value)
    const currentStep = String(verified.context?.currentStep ?? target.current_step)
    const label = note || `Time-travel restored from revision ${targetRevision}`

    this.db.prepare(`
      INSERT INTO checkpoints (workflow_id, revision, event_type, note, status, current_step, snapshot_json, created_at)
      VALUES (?, ?, 'TIME_TRAVEL', ?, ?, ?, ?, ?)
    `).run(workflowId, nextRev, label, status, currentStep, JSON.stringify(verified), now)

    this.db.prepare(`
      UPDATE workflows SET status = ?, current_step = ?, latest_revision = ?, updated_at = ?
      WHERE workflow_id = ?
    `).run(status, currentStep, nextRev, now, workflowId)

    return {
      workflowId,
      restoredFromRevision: targetRevision,
      newRevision: nextRev,
      status,
      currentStep,
      context: verified.context,
    }
  }

  getHistory(workflowId) {
    const rows = this.db.prepare(`
      SELECT revision, event_type, note, status, current_step, created_at
      FROM checkpoints WHERE workflow_id = ? ORDER BY revision ASC
    `).all(workflowId)
    return rows.map((r) => ({
      revision: r.revision,
      eventType: r.event_type,
      note: r.note,
      status: r.status,
      currentStep: r.current_step,
      createdAt: r.created_at,
    }))
  }

  listWorkflows(statusFilter) {
    const rows = statusFilter && statusFilter !== 'all'
      ? this.db.prepare(`SELECT * FROM workflows WHERE status = ? ORDER BY updated_at DESC`).all(statusFilter)
      : this.db.prepare(`SELECT * FROM workflows ORDER BY updated_at DESC`).all()
    return rows.map((r) => ({
      workflowId: r.workflow_id,
      title: r.title,
      status: r.status,
      currentStep: r.current_step,
      latestRevision: r.latest_revision,
      updatedAt: r.updated_at,
    }))
  }
}
