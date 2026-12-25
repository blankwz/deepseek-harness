/**
 * Lody-inspired Prompt Shortcuts management section inside Settings.
 * Allows creating, editing, copying, and deleting reusable `/command` prompt templates.
 */
import { useCallback, useState } from 'react'
import { Button, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  removePromptShortcut,
  upsertPromptShortcut,
  type PromptShortcutItem,
} from './lody-preferences.ts'
import css from './LodyPreferences.module.css'

export interface PromptShortcutsSectionInjected {
  hooks: { shortcuts: ObservableSnapshot<readonly PromptShortcutItem[]> }
}

export type PromptShortcutsSectionProps =
  PropsRuntime<'settings.section'> &
  PropsLocale<'settings'> &
  InjectFace<PromptShortcutsSectionInjected>

export function PromptShortcutsSection({ useShortcuts, t }: PromptShortcutsSectionProps) {
  const items = useShortcuts(value => value)
  const isZh = t('title') === '设置'
  const [editingId, setEditingId] = useState<string | undefined>(undefined)
  const [command, setCommand] = useState('')
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [scope, setScope] = useState<'global' | 'workspace'>('global')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const resetForm = useCallback((): void => {
    setEditingId(undefined)
    setCommand('')
    setTitle('')
    setPrompt('')
    setScope('global')
  }, [])

  const startEdit = useCallback((item: PromptShortcutItem): void => {
    setEditingId(item.id)
    setCommand(item.command)
    setTitle(item.title)
    setPrompt(item.prompt)
    setScope(item.scope)
  }, [])

  const handleSubmit = useCallback((): void => {
    if (command.trim().length === 0 || prompt.trim().length === 0) return
    upsertPromptShortcut({
      ...(editingId === undefined ? {} : { id: editingId }),
      command,
      title,
      prompt,
      scope,
    })
    resetForm()
  }, [command, editingId, prompt, resetForm, scope, title])

  const handleCopy = useCallback((item: PromptShortcutItem): void => {
    void writeClipboard(item.prompt).then((ok) => {
      if (ok) {
        setCopiedId(item.id)
        window.setTimeout(() => { setCopiedId(prev => (prev === item.id ? null : prev)) }, 1500)
      }
    })
  }, [])

  return (
    <div className={css.sectionPage}>
      <div className={css.sectionHeader}>
        <div className={css.sectionHeading}>
          <h2 className={css.sectionTitle}>{isZh ? '快捷指令' : 'Prompt Shortcuts'}</h2>
          <p className={css.sectionLead}>
            {isZh
              ? '集中管理常用 /command 提示词模板，减少重复输入。'
              : 'Manage reusable /command prompt templates across sessions and workspaces.'}
          </p>
        </div>
      </div>

      <div className={css.card}>
        <div className={css.title}>
          {editingId !== undefined
            ? (isZh ? '编辑快捷指令' : 'Edit shortcut')
            : (isZh ? '新增快捷指令' : 'New shortcut')}
        </div>
        <div className={css.entryGrid}>
          <label className={css.field}>
            <span className={css.fieldLabel}>{isZh ? '斜杠命令（不含 /）' : 'Slash command (without /)'}</span>
            <input
              type="text"
              className={`${css.input} ${css.mono}`}
              value={command}
              placeholder="review"
              onChange={(event) => { setCommand(event.target.value) }}
            />
          </label>
          <label className={css.field}>
            <span className={css.fieldLabel}>{isZh ? '显示标题' : 'Title'}</span>
            <input
              type="text"
              className={css.input}
              value={title}
              placeholder={isZh ? '代码评审' : 'Code Review'}
              onChange={(event) => { setTitle(event.target.value) }}
            />
          </label>
          <label className={css.field}>
            <span className={css.fieldLabel}>{isZh ? '作用域' : 'Scope'}</span>
            <select
              className={css.select}
              value={scope}
              onChange={(event) => { setScope(event.target.value === 'workspace' ? 'workspace' : 'global') }}
            >
              <option value="global">{isZh ? '全局可用' : 'Global'}</option>
              <option value="workspace">{isZh ? '仅当前工作区' : 'Workspace'}</option>
            </select>
          </label>
        </div>
        <label className={css.field}>
          <span className={css.fieldLabel}>{isZh ? '提示词正文' : 'Prompt template'}</span>
          <textarea
            className={css.textarea}
            value={prompt}
            placeholder={isZh ? '输入完整提示词内容...' : 'Enter the full prompt template...'}
            onChange={(event) => { setPrompt(event.target.value) }}
          />
        </label>
        <div className={css.sectionActions}>
          <Button
            variant="primary"
            disabled={command.trim().length === 0 || prompt.trim().length === 0}
            onClick={handleSubmit}
          >
            {editingId !== undefined ? (isZh ? '保存修改' : 'Save changes') : (isZh ? '添加指令' : 'Add shortcut')}
          </Button>
          {editingId !== undefined && (
            <Button variant="outline" onClick={resetForm}>{isZh ? '取消编辑' : 'Cancel'}</Button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className={css.emptyState}>
          {isZh ? '暂无快捷指令，请在上方创建。' : 'No prompt shortcuts yet.'}
        </div>
      ) : (
        items.map(item => (
          <div key={item.id} className={css.card}>
            <div className={css.entryHeader}>
              <div className={css.entryIdentity}>
                <span className={css.badge}>/{item.command}</span>
                <span className={css.title}>{item.title}</span>
                <span className={css.badge}>{item.scope === 'workspace' ? (isZh ? '工作区' : 'workspace') : (isZh ? '全局' : 'global')}</span>
              </div>
              <div className={css.sectionActions}>
                <Button variant="outline" onClick={() => { handleCopy(item) }}>
                  {copiedId === item.id ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制正文' : 'Copy')}
                </Button>
                <Button variant="outline" onClick={() => { startEdit(item) }}>
                  {isZh ? '编辑' : 'Edit'}
                </Button>
                <Button variant="outline" onClick={() => { removePromptShortcut(item.id) }}>
                  {isZh ? '删除' : 'Delete'}
                </Button>
              </div>
            </div>
            <div className={css.description}>{item.prompt}</div>
          </div>
        ))
      )}
    </div>
  )
}
