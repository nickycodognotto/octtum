import type { Status } from '../server/session.ts'
import { api } from './api.ts'
import { plural, t } from './i18n.ts'
import { Octopus } from './Octopus.tsx'
import { Problem, useAction } from './parts.tsx'
import { Checks } from './Start.tsx'

/** The one question after opening a project: are the specs already written? */
export function Begin({ status, reload }: { status: Status; reload: () => void }) {
  const create = useAction()
  const tasks = status.folders.reduce((n, f) => n + f.tasks, 0)
  if (status.empty && !status.commits) return (
    <main className="page center">
      <Octopus busy={create.busy} />
      <h1>{t('emptyTitle')}</h1>
      <p>{t('emptyText')}</p>
      <p><code>{status.folder}</code></p>
      {create.error && <Problem error={create.error} />}
      <button type="button" className="primary" disabled={create.busy || !status.git} onClick={() => void create.run(async () => { await api('/api/project/create', {}); reload() })}>{t('prepareFolder')}</button>
      {!status.git && <Checks status={status} all={false} tools />}
    </main>
  )
  if (!status.repo || !status.commits) return <main className="page"><h1>{t('fixFirst')}</h1><Checks status={status} all={false} /><button type="button" className="primary" onClick={reload}>{t('checkAgain')}</button></main>
  return (
    <main className="page center">
      <Octopus />
      <h1>{t('haveSpecs')}</h1>
      {tasks > 0 && <p>{plural(tasks, 'foundTask', 'foundTasks')}</p>}
      <nav className="options" aria-label={t('haveSpecs')}>
        <a href="#/new">{t('specsReady')}</a>
        <a href="#/architect?documents=1">{t('specsOther')}</a>
        <a href="#/architect">{t(status.talked ? 'continueTalk' : 'specsNone')}</a>
      </nav>
      <p><a href="#/">{t('goToProject')}</a></p>
    </main>
  )
}
