import { useState, type FormEvent } from 'react'
import type { Status } from '../server/session.ts'
import { api } from './api.ts'
import { t } from './i18n.ts'
import { Octopus } from './Octopus.tsx'
import { forgetProject, Problem, useAction, useApp } from './parts.tsx'
import { Checks } from './Start.tsx'
import { enterProject, IDEA } from './view.ts'

/** The first screen of the app: what Octtum is for, and the projects of this person. */
export function Projects({ status, reload }: { status: Status; reload: () => void }) {
  const app = useApp('app')
  const { busy, error, run } = useAction()
  const [idea, setIdea] = useState('')
  const enterOpened = async (hash?: string) => { location.hash = hash ?? await enterProject(); reload() }
  const open = (folder: string) => run(async () => { await api('/api/project', { folder }); await enterOpened() })
  const choose = () => run(async () => { if ((await api<{ opened: boolean }>('/api/app/choose', {})).opened) await enterOpened() })
  /** The idea goes on to the Architect of the chosen folder, who starts to work on it. */
  const begin = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      if (!(await api<{ opened: boolean }>('/api/app/choose', {})).opened) return
      sessionStorage.setItem(IDEA, idea)
      await enterOpened('#/architect')
    })
  }
  const forget = (path: string) => run(async () => { await forgetProject(path); reload() })
  const recent = app?.recent ?? []
  const ready = status.git && !status.claude
  return (
    <main className="page home">
      <div className="center"><Octopus size={128} busy /><h1>{t('homeTitle')}</h1></div>
      {error && <Problem error={error} />}
      <div className="two">
        <form className="composer" onSubmit={begin}>
          <label><span className="hidden">{t('yourIdea')}</span><textarea rows={4} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder={t('messageFirst')} /></label>
          <button type="submit" className="primary" disabled={busy || !idea.trim()}>{t('chooseAndStart')}</button>
        </form>
        <section>
          <div className="row between"><h2>{t('yourProjects')}</h2><button type="button" disabled={busy} onClick={() => void choose()}>{t('chooseFolder')}</button></div>
          {recent.length === 0 ? <p className="dim">{t('noProjects')}</p> : <ul className="projects">{recent.map(({ path, name, missing }) => <li key={path}>
            <button type="button" className="plain" disabled={busy || missing} onClick={() => void open(path)}><strong>{name}</strong><code>{path}</code></button>
            {missing && <span className="warn">{t('folderGone')}</span>}
            <button type="button" className="small" disabled={busy} onClick={() => void forget(path)} aria-label={`${t('removeFromList')}: ${name}`}>{t('removeFromList')}</button>
          </li>)}</ul>}
        </section>
      </div>
      {!ready && <section>
        <h2>{t('missing')}</h2>
        <Checks status={status} all={false} tools />
        <button type="button" onClick={reload}>{t('checkAgain')}</button>
      </section>}
    </main>
  )
}
