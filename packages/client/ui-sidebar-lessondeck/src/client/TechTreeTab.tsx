/**
 * Tech Tree tab for LessonDeck:
 * - Quick tree switcher with progress bar
 * - Responsive 1-col / 2-col node grid with 1-click cartridge mount into active chat
 */

import type { ReactNode } from 'react'
import {
  buildMountTechNodePrompt,
  type DeckTechTreeDetail,
  type DeckTechTreeSummary,
} from '../shared/contract.ts'
import { IconSend } from './icons.tsx'
import type { SidebarLessonDeckKey } from './locales.ts'
import css from './LessonDeckBody.module.css'

type TranslateFn = (key: SidebarLessonDeckKey, params?: Record<string, string>) => string

export interface TechTreeTabProps {
  readonly t: TranslateFn
  readonly online: boolean
  readonly cwd: string
  readonly gateCmd: string
  readonly trees: readonly DeckTechTreeSummary[]
  readonly treeIndex: number
  readonly treeDetail: DeckTechTreeDetail | null
  readonly busy: string | null
  readonly onSelectTree: (nextIndex: number) => void
  readonly onSendToChat: (promptText: string) => Promise<void>
}

export function TechTreeTab({
  t,
  online,
  cwd,
  gateCmd,
  trees,
  treeIndex,
  treeDetail,
  busy,
  onSelectTree,
  onSendToChat,
}: TechTreeTabProps): ReactNode {
  if (!online || trees.length === 0) {
    return <div className={css.emptyBox}>{t('tree.empty')}</div>
  }

  const currentTree = trees[treeIndex] ?? trees[0]
  const pct = currentTree && currentTree.totalNodes > 0
    ? Math.round((currentTree.litNodes / currentTree.totalNodes) * 100)
    : 0

  return (
    <div className={css.stack}>
      <section className={css.card}>
        <div className={css.treeSwitcherRow}>
          <button
            type="button"
            className={css.btn}
            onClick={() => { onSelectTree((treeIndex - 1 + trees.length) % trees.length) }}
          >
            {t('tree.prev')}
          </button>
          <select
            className={`${css.select} ${css.flexOne}`}
            value={treeIndex}
            onChange={(e) => { onSelectTree(Number(e.target.value)) }}
          >
            {trees.map((tr, idx) => (
              <option key={tr.treeId} value={idx}>
                {tr.name} ({tr.litNodes}/{tr.totalNodes})
              </option>
            ))}
          </select>
          <button
            type="button"
            className={css.btn}
            onClick={() => { onSelectTree((treeIndex + 1) % trees.length) }}
          >
            {t('tree.next')}
          </button>
        </div>

        {currentTree && (
          <>
            <div className={css.progressTrack}>
              <div className={css.progressFill} style={{ width: `${pct}%` }} />
            </div>
            <div className={css.rowBetween}>
              <span className={css.muted}>
                {t('tree.litStats', {
                  lit: String(currentTree.litNodes),
                  total: String(currentTree.totalNodes),
                  carts: String(currentTree.cartridgeCount),
                })}
              </span>
              <span className={`${css.muted} ${css.mono}`}>{currentTree.treeId}</span>
            </div>
          </>
        )}
      </section>

      {treeDetail && (
        <div className={css.nodeGrid}>
          {treeDetail.nodes.map(node => (
            <article key={node.nodeId} className={css.deckCard}>
              <div className={css.rowBetween}>
                <span className={css.cardTitle}>{node.title}</span>
                <span className={`${css.badge} ${node.lit ? css.badgeOk : ''}`}>
                  {node.lit ? t('tree.litBadge') : t('tree.pendingBadge')}
                </span>
              </div>
              <p className={css.cardSummary}>{node.summary}</p>
              <div className={css.rowBetween}>
                <span className={`${css.muted} ${css.mono}`}>
                  {node.languages.length > 0 ? node.languages.join(' / ') : node.nodeId}
                </span>
                <button
                  type="button"
                  disabled={busy === 'send'}
                  className={`${css.btn} ${css.btnSoft}`}
                  onClick={() => {
                    const prompt = buildMountTechNodePrompt(
                      treeDetail.treeId,
                      node.nodeId,
                      node.title,
                      node.languages[0] ?? '',
                      cwd,
                      gateCmd,
                    )
                    void onSendToChat(prompt)
                  }}
                >
                  <IconSend />
                  {t('tree.mountToChat')}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
