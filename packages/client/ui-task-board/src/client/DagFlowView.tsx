/** Topological DAG Flow view grouped by dependency depth (zero emojis). */

import { useMemo, useState, type ReactNode } from 'react'
import type { TaskView } from '../types.ts'
import type { TaskBoardLocaleKey } from './locales.ts'
import styles from './TaskBoardPage.module.css'

export interface DagFlowViewProps {
  tasks: readonly TaskView[]
  t: Record<TaskBoardLocaleKey, string>
  onSelectTask: (taskId: string) => void
  onDispatchTask: (task: TaskView) => void
}

const STATUS_BORDER: Record<string, string> = {
  todo: '#64748b',
  doing: '#3b82f6',
  review: '#f59e0b',
  failed: '#ef4444',
  done: '#10b981',
}

export function DagFlowView({ tasks, t, onSelectTask, onDispatchTask }: DagFlowViewProps): ReactNode {
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  const columns = useMemo(() => {
    const map = new Map<number, TaskView[]>()
    for (const task of tasks) {
      const list = map.get(task.dagDepth) ?? []
      list.push(task)
      map.set(task.dagDepth, list)
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0])
  }, [tasks])

  const relatedSet = useMemo(() => {
    if (!hoveredId) return null
    const target = tasks.find(x => x.id === hoveredId)
    if (!target) return null
    return new Set<string>([target.id, ...target.blockedBy, ...target.unblocks])
  }, [hoveredId, tasks])

  if (tasks.length === 0) {
    return <div className={styles.emptyColumn}>{t.emptyColumn}</div>
  }

  return (
    <div className={styles.dagContainer}>
      {columns.map(([depth, list]) => (
        <div key={depth} className={styles.dagColumn}>
          <div className={styles.columnHeader}>
            <span>{`${t.stepLabel} ${depth}`}</span>
            <span className={styles.columnCount}>{list.length}</span>
          </div>

          <div className={styles.cardList}>
            {list.map((task) => {
              const dimmed = relatedSet !== null && !relatedSet.has(task.id)
              const highlighted = relatedSet !== null && relatedSet.has(task.id) && task.id !== hoveredId
              const className = [
                styles.dagCard,
                highlighted ? styles.dagCardHighlighted : '',
                dimmed ? styles.dagCardDimmed : '',
              ].filter(Boolean).join(' ')

              return (
                <div
                  key={task.id}
                  className={className}
                  style={{ borderLeftColor: STATUS_BORDER[task.status] ?? '#64748b' }}
                  onMouseEnter={() => setHoveredId(task.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onSelectTask(task.id)}
                >
                  <div className={styles.cardMeta}>
                    <span className={styles.cardId}>{task.id}</span>
                    <span>{task.status.toUpperCase()}</span>
                  </div>
                  <div className={styles.cardTitle}>{task.title}</div>

                  {task.blockedBy.length > 0 && (
                    <div className={styles.dagRelText}>
                      {`${t.blockedBy}: ${task.blockedBy.join(', ')}`}
                    </div>
                  )}
                  {task.unblocks.length > 0 && (
                    <div className={styles.dagRelText}>
                      {`${t.unblocks}: ${task.unblocks.join(', ')}`}
                    </div>
                  )}

                  {task.isReady && (
                    <button
                      type="button"
                      className={styles.dispatchBtn}
                      onClick={(e) => {
                        e.stopPropagation()
                        onDispatchTask(task)
                      }}
                    >
                      {t.dispatchToAgent}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
