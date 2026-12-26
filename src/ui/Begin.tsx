import type { Status } from '../server/session.ts'
import { api } from './api.ts'
import { plural, t } from './i18n.ts'
import { Problem, useAction } from './parts.tsx'
import { Checks } from './Start.tsx'

/** The one question after opening a project: are the specs already written? */
export function Begin({ status, reload }: { status: Status; reload: () => void }) {
  const create = useAction()
  const tasks = status.folders.reduce((n, f) => n + f.tasks, 0)
  if (status.empty && !status.commits) return (
    <main className="page">
      <h1>{t('emptyTitle')}</h1>
      <p className="lead">{t('emptyText')}</p>
      <p><code>{status.folder}</code></p>
      {create.error && <Problem error={create.error} />}
      <button type="button" className="primary" disabled={create.busy || !status.git} onClick={() => void create.run(async () => { await api('/api/project/create', {}); reload() })}>{t('prepareFolder')}</button>
      {!status.git && <Checks status={status} all={false} tools />}
    </main>
  )
  if (!status.repo || !status.commits) return <main className="page"><h1>{t('fixFirst')}</h1><Checks status={status} all={false} /><button type="button" className="primary" onClick={reload}>{t('checkAgain')}</button></main>
  const has = tasks > 0
  return (
    <main className="page">
      <h1>{t('haveSpecs')}</h1>
      <p className="lead">{has ? plural(tasks, 'foundTask', 'foundTasks') : t('haveSpecsText')}</p>
      <div className="choices">
        <section><h2>{t('specsReady')}</h2><p>{t('specsReadyText')}</p><a className={`button${has ? ' primary' : ''}`} href="#/new">{t('chooseTasks')}</a></section>
        <section><h2>{t('specsOther')}</h2><p>{t('specsOtherText')}</p><a className="button" href="#/architect?documents=1">{t('chooseDocuments')}</a></section>
        <section><h2>{t('specsNone')}</h2><p>{t('specsNoneText')}</p><a className={`button${has ? '' : ' primary'}`} href="#/architect">{t(status.talked ? 'continueTalk' : 'talkToArchitect')}</a></section>
      </div>
      <p className="after"><a href="#/">{t('goToProject')}</a></p>
    </main>
  )
}
