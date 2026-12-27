import { useEffect } from 'react'
import type { GitHubInfo } from '../core/github.ts'
import { api } from './api.ts'
import { t } from './i18n.ts'
import { Copy, Icon, Problem, useAction, useLoad } from './parts.tsx'

const INSTALL = navigator.userAgent.includes('Windows') ? 'winget install --id GitHub.cli' : navigator.userAgent.includes('Mac') ? 'brew install gh' : undefined

/** Whether pull requests can be opened from here, and how to connect. */
export function GitHub({ onState }: { onState?: (connected: boolean) => void }) {
  const { value, error, reload } = useLoad(() => api<GitHubInfo>('/api/github'), 'github')
  const work = useAction()
  const { state, code } = value ?? {}
  useEffect(() => onState?.(state === 'in'), [state])
  useEffect(() => {
    if (!code) return
    const timer = setInterval(reload, 2000)
    return () => clearInterval(timer)
  }, [code])
  const ask = (what: 'connect' | 'cancel') => void work.run(async () => { await api(`/api/github/${what}`, {}); reload() })
  if (error) return <Problem error={error} retry={reload} />
  if (!value) return <p role="status" className="dim">{t('loading')}</p>
  const again = <button type="button" onClick={reload}>{t('checkAgain')}</button>
  if (state === 'in') return <div className="github"><span className="state"><Icon look={{ label: 'passed', tone: 'good', icon: 'check' }} />GitHub: {t('githubIn', { name: value.account ?? 'github.com' })}</span></div>
  if (state === 'unsure') return <div className="github"><p>{t('githubUnsure')}</p>{again}</div>
  if (state === 'missing') return (
    <div className="github">
      <span className="state">{t('githubMissing')}</span>
      <p className="dim">{t('githubInstall')} {INSTALL && <Copy text={INSTALL} />} <a href="https://cli.github.com" target="_blank" rel="noreferrer">cli.github.com</a></p>
      {again}
    </div>
  )
  if (code) return (
    <div className="github">
      <p>{t('githubCode')}</p>
      <p className="code"><Copy text={code} /></p>
      <p role="status" className="dim">{t('githubWaiting')}</p>
      <div className="row"><a className="button primary" href="https://github.com/login/device" target="_blank" rel="noreferrer">{t('githubPage')}</a><button type="button" onClick={() => ask('cancel')}>{t('cancelEdit')}</button></div>
    </div>
  )
  return (
    <div className="github">
      <span className="state">{t('githubOut')}</span>
      <p className="dim">{t('githubWhy')}</p>
      {value.error && <p className="warn">{t('githubFailed', { why: value.error })}</p>}
      {work.error && <Problem error={work.error} />}
      <button type="button" disabled={work.busy} onClick={() => ask('connect')}>{t('githubConnect')}</button>
    </div>
  )
}
