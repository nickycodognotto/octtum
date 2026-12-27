import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/schibsted-grotesk/latin-400.css'
import '@fontsource/schibsted-grotesk/latin-500.css'
import '@fontsource/schibsted-grotesk/latin-600.css'
import '@fontsource/schibsted-grotesk/latin-700.css'
import '@xyflow/react/dist/style.css'
import './app.css'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Status } from '../server/session.ts'
import { ArchitectPage } from './ArchitectPage.tsx'
import { Begin } from './Begin.tsx'
import { api, desktop } from './api.ts'
import { BenchmarkPage } from './BenchmarkPage.tsx'
import { t, useLang } from './i18n.ts'
import { Monitor } from './Monitor.tsx'
import { NewRun } from './NewRun.tsx'
import { Problem, useLoad } from './parts.tsx'
import { Projects } from './Projects.tsx'
import { ReplayBar } from './ReplayBar.tsx'
import { ReportPage } from './ReportPage.tsx'
import { SettingsPage } from './SettingsPage.tsx'
import { Side } from './Side.tsx'
import { Start } from './Start.tsx'
import { LiveRun, Replay, useRun, type RunView } from './store.ts'
import { Tutorial } from './Tutorial.tsx'
import { TaskPage } from './TaskPage.tsx'
import { phaseOf } from './view.ts'

const useHash = () => useSyncExternalStore((l) => (addEventListener('hashchange', l), () => removeEventListener('hashchange', l)), () => location.hash || '#/')

function Shell({ project, run, page, needs, comparison, reload, children, below }: { project?: string; run?: string; page: string; needs?: number; comparison?: boolean; reload?: () => void; children: ReactNode; below?: ReactNode }) {
  return (
    <>
      <Side project={project} run={run} page={page} needs={needs} comparison={comparison} reload={reload} />
      <div className="screen">{children}{below}</div>
    </>
  )
}

/** The screens of one run, for live runs and recordings alike. */
function RunScreens({ view, path, project, replay }: { view: RunView; path: string[]; project?: string; replay?: Replay }) {
  useRun(view)
  const lang = useLang()
  const ticking = !replay && view.control !== 'idle'
  const [, tick] = useState(0)
  useEffect(() => {
    if (!ticking) return
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [ticking])
  const { state } = view
  const recording = Boolean(replay)
  const phase = state && phaseOf(state.status, view.control, recording)
  const needs = state && !state.comparison ? Object.values(state.tasks).filter((x) => x.status === 'needs_human').length : 0
  useEffect(() => { document.title = `${needs ? `(${needs}) ${t('stNeeds')} · ` : ''}Octtum` }, [needs, lang])
  const [kind, id] = path
  // A new screen starts at the top, with the focus on its beginning.
  const looking = kind === 'look'
  useEffect(() => { scrollTo(0, 0) }, looking ? ['', ''] : [kind ?? '', id ?? ''])
  const page = kind === 'report' ? 'report' : kind === 'task' ? 'task' : 'monitor'
  const run = state?.id ?? replay?.recording.run
  return (
    <Shell project={project} run={run} page={page} needs={needs || 0} comparison={Boolean(state?.comparison)} below={replay && <ReplayBar replay={replay} />}>
      {view instanceof LiveRun && !view.connected && <p className="notice warn banner" role="alert">{t('lost')}</p>}
      {view.missing ? <main className="page"><h1>{t('notFound')}</h1><a className="button primary" href="#/">{t('start')}</a></main>
        : !state || !phase ? <main className="page"><p role="status">{t('loading')}</p></main>
        : kind === 'task' && id ? <TaskPage view={view} id={id} phase={phase} recording={recording} />
        : kind === 'report' ? <ReportPage state={state} recorded={replay?.recording.report} recording={recording} />
        : <Monitor view={view} phase={phase} recording={recording} picked={looking ? id : undefined} />}
    </Shell>
  )
}

function Live({ run, path, project }: { run: string; path: string[]; project: string }) {
  const [view, setView] = useState<LiveRun>()
  useEffect(() => {
    const next = new LiveRun(run)
    setView(next)
    return () => next.close()
  }, [run])
  return view && <RunScreens view={view} path={path} project={project} />
}

function App() {
  const lang = useLang()
  // Menus, questions and notifications of the system follow the language of the screens.
  useEffect(() => { if (desktop) void api('/api/app/settings', { lang }).catch(() => {}) }, [lang])
  const [path = '', search] = useHash().slice(2).split('?')
  const [screen, run, ...rest] = path.split('/')
  // Start and New need fresh facts about the project; a run screen only needs its name.
  const { value: status, error, reload } = useLoad(() => api<Status>('/api/status'), screen === 'run' ? 'run' : screen || 'start')
  const [last, setLast] = useState<Status>()
  useEffect(() => { if (status) setLast(status) }, [status])
  const known = status ?? last
  if (screen === 'run' && run) return <Live run={run} path={rest} project={known?.name ?? ''} />
  const home = screen === 'projects' || (desktop && screen === '' && known && !known.folder)
  const page = home ? 'projects' : screen === 'settings' ? 'settings' : screen === 'tutorial' ? 'tutorial' : screen === 'new' ? 'new' : screen === 'architect' ? 'architect' : screen === 'benchmark' ? 'benchmark' : 'start'
  return (
    <Shell project={known?.name ?? ''} page={page} run={known?.runs[0]?.id} needs={known?.runs[0]?.comparison ? 0 : known?.runs[0]?.counts.needs_human} reload={reload}>
      {error ? <main className="page"><h1>{t('failedLoad')}</h1><Problem error={error} retry={reload} /></main>
        : !known ? <main className="page"><p role="status">{t('loading')}</p></main>
        : home ? <Projects status={known} reload={reload} />
        : screen === 'settings' && desktop ? <SettingsPage status={known} reload={reload} />
        : screen === 'tutorial' ? <Tutorial open={Boolean(known.folder)} />
        : screen === 'benchmark' && known.repo ? <BenchmarkPage key={known.repo} run={run} other={new URLSearchParams(search).get('with') ?? ''} />
        : screen === 'begin' ? <Begin status={known} reload={reload} />
        : screen === 'architect' && known.repo && known.commits ? <ArchitectPage key={known.repo} status={known} documents={new URLSearchParams(search).has('documents')} />
        : screen === 'architect' ? <Begin status={known} reload={reload} />
        : screen === 'new' ? <NewRun key={known.repo + (new URLSearchParams(search).get('kind') ?? '')} status={known} query={new URLSearchParams(search)} reload={reload} />
        : screen === '' ? <Start status={known} reload={reload} />
        : <main className="page"><h1>{t('notFound')}</h1><a className="button primary" href="#/">{t('start')}</a></main>}
    </Shell>
  )
}

function Recorded({ replay }: { replay: Replay }) {
  const [screen, , ...rest] = useHash().slice(2).split('/')
  return <RunScreens view={replay} replay={replay} path={screen === 'run' ? rest : []} />
}

const recording = window.OCTTUM_RECORDING
desktop?.onGo((hash) => {
  if (location.hash === hash) dispatchEvent(new HashChangeEvent('hashchange'))
  location.hash = hash
})
createRoot(document.getElementById('root')!).render(recording ? <Recorded replay={new Replay(recording)} /> : <App />)
