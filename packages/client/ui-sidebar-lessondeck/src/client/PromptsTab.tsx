/**
 * Prompts tab for LessonDeck:
 * - Featured library: quick Giant dispatch bar + searchable sanitized cards with 1-click send/copy/save
 * - Mine: personal saved prompts with tag filters, pin/edit/delete, and 1-click send/copy
 */

import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { buildGiantConsultPrompt, type DeckCleanCard } from '../shared/contract.ts'
import {
  IconCheck,
  IconCopy,
  IconEdit,
  IconPlus,
  IconSearch,
  IconSend,
  IconStar,
  IconTrash,
} from './icons.tsx'
import {
  loadSavedPrompts,
  saveSavedPrompts,
  type SavedPrompt,
} from './local-deck-store.ts'
import type { SidebarLessonDeckKey } from './locales.ts'
import css from './LessonDeckBody.module.css'

type TranslateFn = (key: SidebarLessonDeckKey, params?: Record<string, string>) => string
type PromptsSubTab = 'featured' | 'mine'
type TrustFilter = 'all' | 'pure' | 'review'

export interface PromptsTabProps {
  readonly t: TranslateFn
  readonly cwd: string
  readonly gateCmd: string
  readonly projectStacks: readonly string[]
  readonly cards: readonly DeckCleanCard[]
  readonly busy: string | null
  readonly onSendToChat: (promptText: string) => Promise<void>
  readonly onCopy: (text: string) => Promise<void>
}

function PromptForm({
  t,
  initial,
  onSave,
  onCancel,
}: {
  readonly t: TranslateFn
  readonly initial?: SavedPrompt
  readonly onSave: (data: { title: string; tag: string; content: string }) => void
  readonly onCancel: () => void
}): ReactNode {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [tag, setTag] = useState(initial?.tag ?? t('prompts.tagDefault'))
  const [content, setContent] = useState(initial?.content ?? '')

  const handleSubmit = (e: FormEvent): void => {
    e.preventDefault()
    if (!title.trim() || !content.trim()) return
    onSave({
      title: title.trim(),
      tag: tag.trim() || t('prompts.tagDefault'),
      content: content.trim(),
    })
  }

  return (
    <form onSubmit={handleSubmit} className={css.card}>
      <div className={css.rowBetween}>
        <span className={css.sectionTitle}>
          {initial ? t('prompts.formEdit') : t('prompts.formNew')}
        </span>
      </div>
      <div className={css.formSplitRow}>
        <input
          className={css.input}
          value={title}
          onChange={(e) => { setTitle(e.target.value) }}
          placeholder={t('prompts.titlePlaceholder')}
          autoFocus
        />
        <input
          className={`${css.input} ${css.tagInput}`}
          value={tag}
          onChange={(e) => { setTag(e.target.value) }}
          placeholder={t('prompts.tagPlaceholder')}
        />
      </div>
      <textarea
        className={`${css.textarea} ${css.mono}`}
        rows={4}
        value={content}
        onChange={(e) => { setContent(e.target.value) }}
        placeholder={t('prompts.contentPlaceholder')}
      />
      <div className={css.formFooter}>
        <button type="button" className={css.btn} onClick={onCancel}>
          {t('prompts.cancel')}
        </button>
        <button
          type="submit"
          disabled={!title.trim() || !content.trim()}
          className={`${css.btn} ${css.btnPrimary}`}
        >
          {t('prompts.save')}
        </button>
      </div>
    </form>
  )
}

export function PromptsTab({
  t,
  cwd,
  gateCmd,
  projectStacks,
  cards,
  busy,
  onSendToChat,
  onCopy,
}: PromptsTabProps): ReactNode {
  const [subTab, setSubTab] = useState<PromptsSubTab>('featured')
  const [giantGoal, setGiantGoal] = useState('')
  const [cardQuery, setCardQuery] = useState('')
  const [trustFilter, setTrustFilter] = useState<TrustFilter>('all')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Personal prompts state (localStorage backed)
  const [savedPrompts, setSavedPrompts] = useState<SavedPrompt[]>(() => loadSavedPrompts())
  const [mineQuery, setMineQuery] = useState('')
  const [mineTag, setMineTag] = useState('all')
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)

  const persistPrompts = (next: SavedPrompt[]): void => {
    setSavedPrompts(next)
    saveSavedPrompts(next)
  }

  const savedTitles = useMemo(
    () => new Set(savedPrompts.map(p => p.title)),
    [savedPrompts],
  )

  const filteredCards = useMemo(() => {
    const q = cardQuery.trim().toLowerCase()
    return cards
      .filter((c) => {
        if (trustFilter === 'pure' && c.trustBadge !== 'pure_knowledge') return false
        if (trustFilter === 'review' && c.trustBadge === 'pure_knowledge') return false
        if (!q) return true
        return `${c.title} ${c.summary} ${c.copyText}`.toLowerCase().includes(q)
      })
      .slice(0, 14)
  }, [cardQuery, cards, trustFilter])

  const mineTags = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of savedPrompts) {
      map.set(p.tag, (map.get(p.tag) ?? 0) + 1)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [savedPrompts])

  const filteredMine = useMemo(() => {
    const q = mineQuery.trim().toLowerCase()
    return savedPrompts
      .filter((p) => {
        if (mineTag !== 'all' && p.tag !== mineTag) return false
        if (!q) return true
        return `${p.title} ${p.tag} ${p.content}`.toLowerCase().includes(q)
      })
      .sort((a, b) => Number(b.starred) - Number(a.starred) || b.updatedAt - a.updatedAt)
  }, [mineQuery, mineTag, savedPrompts])

  const markCopied = (id: string, text: string): void => {
    void onCopy(text)
    setCopiedId(id)
    setTimeout(() => { setCopiedId(prev => (prev === id ? null : prev)) }, 1400)
  }

  const handleSaveCardToMine = (card: DeckCleanCard): void => {
    if (savedTitles.has(card.title)) return
    const next: SavedPrompt[] = [
      {
        id: `prompt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: card.title,
        tag: card.kind || t('prompts.tagDefault'),
        content: card.copyText || `${card.title}\n${card.summary}`,
        starred: false,
        updatedAt: Date.now(),
      },
      ...savedPrompts,
    ]
    persistPrompts(next)
  }

  return (
    <div className={css.stack}>
      {/* Sub-switcher: Featured | Mine */}
      <div className={css.subSwitcher} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'featured'}
          onClick={() => { setSubTab('featured') }}
          className={`${css.subSwitchBtn} ${subTab === 'featured' ? css.subSwitchBtnActive : ''}`}
        >
          <span>{t('prompts.subFeatured')}</span>
          <span className={css.countBadge}>{cards.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'mine'}
          onClick={() => { setSubTab('mine') }}
          className={`${css.subSwitchBtn} ${subTab === 'mine' ? css.subSwitchBtnActive : ''}`}
        >
          <span>{t('prompts.subMine')}</span>
          <span className={css.countBadge}>{savedPrompts.length}</span>
        </button>
      </div>

      {subTab === 'featured' ? (
        <>
          {/* Compact Giant quick dispatch */}
          <section className={css.card}>
            <div className={css.rowBetween}>
              <span className={css.sectionTitle}>{t('giant.title')}</span>
              {projectStacks.length > 0 && (
                <span className={`${css.muted} ${css.mono}`}>
                  {projectStacks.slice(0, 3).join(' · ')}
                </span>
              )}
            </div>
            <textarea
              className={css.textarea}
              rows={2}
              value={giantGoal}
              onChange={(e) => { setGiantGoal(e.target.value) }}
              placeholder={t('giant.placeholder')}
            />
            <div className={css.formFooter}>
              <button
                type="button"
                className={css.btn}
                onClick={() => { markCopied('giant-quick', buildGiantConsultPrompt(giantGoal, cwd, gateCmd)) }}
              >
                {copiedId === 'giant-quick' ? <IconCheck /> : <IconCopy />}
                {copiedId === 'giant-quick' ? t('prompts.copiedBadge') : t('giant.copy')}
              </button>
              <button
                type="button"
                disabled={busy === 'send'}
                className={`${css.btn} ${css.btnPrimary}`}
                onClick={() => {
                  const prompt = buildGiantConsultPrompt(giantGoal, cwd, gateCmd)
                  void onSendToChat(prompt)
                  setGiantGoal('')
                }}
              >
                <IconSend />
                {t('giant.send')}
              </button>
            </div>
          </section>

          {/* Search & trust filters */}
          <div className={css.searchWrap}>
            <span className={css.searchIcon}><IconSearch /></span>
            <input
              className={`${css.input} ${css.searchInput}`}
              value={cardQuery}
              onChange={(e) => { setCardQuery(e.target.value) }}
              placeholder={t('prompts.searchPlaceholder')}
            />
          </div>

          <div className={css.chipRow}>
            {([
              ['all', t('prompts.filterAll')],
              ['pure', t('prompts.filterPure')],
              ['review', t('prompts.filterReview')],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => { setTrustFilter(key) }}
                className={`${css.filterChip} ${trustFilter === key ? css.filterChipActive : ''}`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Clean card deck */}
          {filteredCards.length === 0 ? (
            <div className={css.emptyBox}>{t('cards.empty')}</div>
          ) : (
            <div className={css.cardList}>
              {filteredCards.map((c) => {
                const isCopied = copiedId === c.id
                const isSaved = savedTitles.has(c.title)
                const text = c.copyText || `${c.title}\n${c.summary}`
                return (
                  <article key={c.id} className={css.deckCard}>
                    <div className={css.rowBetween}>
                      <span className={css.cardTitle}>{c.title}</span>
                      <span className={`${css.badge} ${c.trustBadge === 'pure_knowledge' ? css.badgeOk : css.badgeWarn}`}>
                        {c.trustBadge === 'pure_knowledge'
                          ? t('trust.pure')
                          : c.trustBadge === 'external_links'
                            ? t('trust.links')
                            : t('trust.scripts')}
                      </span>
                    </div>
                    <p className={css.cardSummary}>{c.summary}</p>
                    <div className={css.cardActions}>
                      <button
                        type="button"
                        disabled={busy === 'send'}
                        className={`${css.btn} ${css.btnSoft}`}
                        onClick={() => { void onSendToChat(text) }}
                      >
                        <IconSend />
                        {t('prompts.clickSend')}
                      </button>
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => { markCopied(c.id, text) }}
                      >
                        {isCopied ? <IconCheck /> : <IconCopy />}
                        {isCopied ? t('prompts.copiedBadge') : t('giant.copy')}
                      </button>
                      <button
                        type="button"
                        disabled={isSaved}
                        className={css.btnGhost}
                        onClick={() => { handleSaveCardToMine(c) }}
                      >
                        {isSaved ? t('prompts.savedToMine') : t('prompts.saveToMine')}
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </>
      ) : (
        <>
          {/* Mine: search + New button */}
          <div className={css.toolbarRow}>
            <div className={`${css.searchWrap} ${css.flexOne}`}>
              <span className={css.searchIcon}><IconSearch /></span>
              <input
                className={`${css.input} ${css.searchInput}`}
                value={mineQuery}
                onChange={(e) => { setMineQuery(e.target.value) }}
                placeholder={t('prompts.mineSearchPlaceholder')}
              />
            </div>
            <button
              type="button"
              className={`${css.btn} ${css.btnPrimary}`}
              onClick={() => {
                setAdding(v => !v)
                setEditingId(null)
              }}
            >
              <IconPlus />
              {t('prompts.add')}
            </button>
          </div>

          {mineTags.length > 0 && (
            <div className={css.chipRow}>
              <button
                type="button"
                onClick={() => { setMineTag('all') }}
                className={`${css.filterChip} ${mineTag === 'all' ? css.filterChipActive : ''}`}
              >
                {t('prompts.filterAll')} {savedPrompts.length}
              </button>
              {mineTags.map(([tagLabel, count]) => (
                <button
                  key={tagLabel}
                  type="button"
                  onClick={() => { setMineTag(tagLabel) }}
                  className={`${css.filterChip} ${mineTag === tagLabel ? css.filterChipActive : ''}`}
                >
                  {tagLabel} {count}
                </button>
              ))}
            </div>
          )}

          {adding && (
            <PromptForm
              t={t}
              onSave={(data) => {
                const next: SavedPrompt[] = [
                  {
                    id: `prompt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    ...data,
                    starred: false,
                    updatedAt: Date.now(),
                  },
                  ...savedPrompts,
                ]
                persistPrompts(next)
                setAdding(false)
              }}
              onCancel={() => { setAdding(false) }}
            />
          )}

          {filteredMine.length === 0 ? (
            <div className={css.emptyBox}>{t('prompts.emptyMine')}</div>
          ) : (
            <div className={css.cardList}>
              {filteredMine.map(item => (
                editingId === item.id ? (
                  <PromptForm
                    key={item.id}
                    t={t}
                    initial={item}
                    onSave={(data) => {
                      persistPrompts(savedPrompts.map(p => (
                        p.id === item.id ? { ...p, ...data, updatedAt: Date.now() } : p
                      )))
                      setEditingId(null)
                    }}
                    onCancel={() => { setEditingId(null) }}
                  />
                ) : (
                  <article key={item.id} className={css.deckCard}>
                    <div className={css.rowBetween}>
                      <div className={css.titleGroup}>
                        <span className={css.cardTitle}>{item.title}</span>
                        <span className={css.tagPill}>{item.tag}</span>
                      </div>
                      <div className={css.iconActionGroup}>
                        <button
                          type="button"
                          title={item.starred ? t('prompts.unpin') : t('prompts.pin')}
                          onClick={() => {
                            persistPrompts(savedPrompts.map(p => (
                              p.id === item.id ? { ...p, starred: !p.starred } : p
                            )))
                          }}
                          className={`${css.iconBtn} ${item.starred ? css.iconBtnWarn : ''}`}
                        >
                          <IconStar filled={item.starred} />
                        </button>
                        <button
                          type="button"
                          title={t('prompts.edit')}
                          onClick={() => {
                            setEditingId(item.id)
                            setAdding(false)
                          }}
                          className={css.iconBtn}
                        >
                          <IconEdit />
                        </button>
                        <button
                          type="button"
                          title={t('prompts.delete')}
                          onClick={() => {
                            persistPrompts(savedPrompts.filter(p => p.id !== item.id))
                          }}
                          className={`${css.iconBtn} ${css.iconBtnDanger}`}
                        >
                          <IconTrash />
                        </button>
                      </div>
                    </div>
                    <p className={css.cardSummary}>{item.content}</p>
                    <div className={css.cardActions}>
                      <button
                        type="button"
                        disabled={busy === 'send'}
                        className={`${css.btn} ${css.btnSoft}`}
                        onClick={() => { void onSendToChat(item.content) }}
                      >
                        <IconSend />
                        {t('prompts.clickSend')}
                      </button>
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => { markCopied(item.id, item.content) }}
                      >
                        {copiedId === item.id ? <IconCheck /> : <IconCopy />}
                        {copiedId === item.id ? t('prompts.copiedBadge') : t('giant.copy')}
                      </button>
                    </div>
                  </article>
                )
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
