import type { AppInfo } from '../app/settings.ts'
import type { Status } from '../server/session.ts'
import { api } from './api.ts'
import { t } from './i18n.ts'
import { Octopus } from './Octopus.tsx'
import { Problem, useAction, useLoad } from './parts.tsx'
import { Checks } from './Start.tsx'

/** The first screen of the app: what Octtum is for, and the projects of this person. */
export function Projects({ status, reload }: { status: Status; reload: () => void }) {
  const { value: app, reload: reloadApp } = useLoad(() => api<AppInfo>('/api/app'), 'app')
  const { busy, error, run } = useAction()
  const enter = (hash = '#/') => {
    reload()
    location.hash = hash
  }
  /** A project where nothing has happened yet starts with a question. */
  const enterProject = async () => {
    const s = await api<Status>('/api/status')
    enter(s.runs.length ? '#/' : s.talked ? '#/architect' : '#/begin')
  }
  const open = (folder: string) => run(async () => { await api('/api/project', { folder }); await enterProject() })
  const choose = () => run(async () => { if ((await api<{ opened: boolean }>('/api/app/choose', {})).opened) await enterProject() })
  const sample = () => run(async () => { await api('/api/sample', {}); enter('#/new?folder=tasks&step=3') })
  const forget = (path: string) => run(async () => { await api('/api/app/forget', { path }); reloadApp() })
  const recent = app?.recent ?? []
  const ready = status.git && !status.claude
  return (
    <main className="page">
      <div className="center">
        <Octopus busy={busy} />
        <h1>{t('homeTitle')}</h1>
        <div className="row">
          <button type="button" className={recent.length || !ready ? 'primary' : ''} disabled={busy} onClick={() => void choose()}>{t('chooseFolder')}</button>
          <button type="button" className={recent.length || !ready ? '' : 'primary'} disabled={busy || !ready} onClick={() => void sample()}>{t('sample')}</button>
        </div>
        {error && <Problem error={error} />}
      </div>
      {!ready && <section>
        <h2>{t('missing')}</h2>
        <Checks status={status} all={false} tools />
        <button type="button" onClick={reload}>{t('checkAgain')}</button>
      </section>}
      {recent.length > 0 && <section>
        <h2>{t('yourProjects')}</h2>
        <ul className="projects">{recent.map(({ path, name, missing }) => <li key={path}>
            <button type="button" className="plain" disabled={busy || missing} onClick={() => void open(path)}><strong>{name}</strong><code>{path}</code></button>
            {missing && <><span className="warn">{t('folderGone')}</span><button type="button" className="small" onClick={() => void forget(path)} aria-label={`${t('removeFromList')}: ${name}`}>{t('removeFromList')}</button></>}
          </li>)}</ul>
      </section>}
    </main>
  )
}
