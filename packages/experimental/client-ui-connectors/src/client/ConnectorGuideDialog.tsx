/** Modal overlay displaying up-to-date installation and authorization guides for all official connectors. */
import { useCallback, useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CONNECTOR_ICONS } from './connector-icons.ts'
import { CONNECTOR_GUIDES } from './connector-guides.ts'
import { CONNECTORS, type ConnectorId } from './connectors.ts'
import type { ConnectorsState } from './connectors-store.ts'
import css from './ConnectorGuideDialog.module.css'

export interface ConnectorGuideDialogFace {
  hooks: {
    guide: SnapshotStore<ConnectorId | null>
    connectors: SnapshotStore<ConnectorsState>
    locale: HostObservable<LocaleSnapshot>
  }
  closeGuide: () => void
  selectGuide: (id: ConnectorId) => void
}

export type ConnectorGuideDialogProps = PropsRuntime<'shell.overlay'>
  & PropsLocale<'connectors'>
  & InjectFace<ConnectorGuideDialogFace>

export function ConnectorGuideDialog(props: ConnectorGuideDialogProps): ReactNode {
  const { t, closeGuide, selectGuide } = props
  const activeId = props.useGuide(value => value)
  const connectorsState = props.useConnectors(value => value)
  const language = props.useLocale(snapshot => snapshot.active)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  useEffect(() => {
    setCopiedKey(null)
  }, [activeId])

  const handleCopyClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const key = event.currentTarget.dataset.copyKey
    const text = event.currentTarget.dataset.copyText
    if (key === undefined || text === undefined) return
    if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedKey(key)
      }, () => undefined)
    }
  }, [])

  if (activeId === null) return null

  const guide = CONNECTOR_GUIDES[activeId]
  const content = language === 'zh' ? guide.zh : guide.en
  const status = connectorsState.connectors[guide.packageName]
  const installTarget = connectorsState.installTargets[guide.packageName]
  const cliCommand = installTarget?.source === 'workspace'
    ? `pnpm dsh plugin --profile web add ${installTarget.spec}`
    : guide.cliCommand

  return (
    <Modal
      open
      title={t('guide.dialogTitle')}
      closeLabel={t('close')}
      onClose={closeGuide}
      className={css.dialog as string}
      contentClassName={css.dialogContent as string}
    >
      <div className={css.tabs} role="tablist" aria-label={t('guide.dialogTitle')}>
        {CONNECTORS.map((item) => {
          const selected = item.id === activeId
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`${css.tab as string} ${selected ? (css.tabActive as string) : ''}`}
              onClick={() => { selectGuide(item.id) }}
            >
              <img className={css.tabIcon} src={CONNECTOR_ICONS[item.id]} alt="" width={16} height={16} />
              <span>{t(`${item.id}.title`)}</span>
            </button>
          )
        })}
      </div>

      <div className={css.headerCard}>
        <div className={css.headerIdentity}>
          <img className={css.headerIcon} src={CONNECTOR_ICONS[activeId]} alt="" width={36} height={36} />
          <div className={css.headerMeta}>
            <div className={css.headerTitleRow}>
              <h4 className={css.headerTitle}>{t(`${activeId}.title`)}</h4>
              <span className={css.badge}>{content.badge}</span>
              <span className={css.badge}>
                {status === 'enabled' || status === 'installed' ? t('installed') : t('notInstalled')}
              </span>
            </div>
            <p className={css.summary}>{content.summary}</p>
            <div className={css.metaRow}>
              <span>{t('guide.packageLabel')}: <code>{guide.packageName}</code></span>
              <span>{content.endpointOrCliLabel}: <code>{content.endpointOrCliValue}</code></span>
            </div>
          </div>
        </div>
      </div>

      <section className={css.section}>
        <h5 className={css.sectionTitle}>{t('guide.prerequisites')}</h5>
        <ul className={css.list}>
          {content.prerequisites.map(item => <li key={item}>{item}</li>)}
        </ul>
      </section>

      <section className={css.section}>
        <h5 className={css.sectionTitle}>{t('guide.installSteps')}</h5>
        <ol className={css.orderedList}>
          {content.installSteps.map(item => <li key={item}>{item}</li>)}
        </ol>
        <div className={css.codeBox}>
          <code className={css.codeText}>{cliCommand}</code>
          <Button
            variant="ghost"
            size="sm"
            data-copy-key={`cli:${activeId}`}
            data-copy-text={cliCommand}
            onClick={handleCopyClick}
          >
            {copiedKey === `cli:${activeId}` ? t('guide.copied') : t('guide.copy')}
          </Button>
        </div>
      </section>

      <section className={css.section}>
        <h5 className={css.sectionTitle}>{t('guide.authSteps')}</h5>
        <ol className={css.orderedList}>
          {content.authSteps.map(item => <li key={item}>{item}</li>)}
        </ol>
      </section>

      <section className={css.section}>
        <h5 className={css.sectionTitle}>{t('guide.examples')}</h5>
        <div className={css.promptList}>
          {content.examplePrompts.map((prompt, index) => (
            <div key={prompt} className={css.promptRow}>
              <p className={css.promptText}>{prompt}</p>
              <Button
                variant="ghost"
                size="sm"
                data-copy-key={`prompt:${activeId}:${String(index)}`}
                data-copy-text={prompt}
                onClick={handleCopyClick}
              >
                {copiedKey === `prompt:${activeId}:${String(index)}` ? t('guide.copied') : t('guide.copy')}
              </Button>
            </div>
          ))}
        </div>
      </section>

      <section className={css.section}>
        <h5 className={css.sectionTitle}>{t('guide.troubleshooting')}</h5>
        <ul className={css.list}>
          {content.troubleshooting.map(item => <li key={item}>{item}</li>)}
        </ul>
      </section>

      <div className={css.footer}>
        <p className={css.footerHint}>
          {installTarget?.source === 'workspace' ? t('guide.workspaceHint') : t('guide.registryHint')}
        </p>
        <div className={css.footerActions}>
          <Button variant="outline" size="sm" onClick={closeGuide}>{t('close')}</Button>
        </div>
      </div>
    </Modal>
  )
}
