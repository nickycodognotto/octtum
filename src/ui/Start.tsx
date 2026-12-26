import { useState, type FormEvent } from 'react'
import type { Status } from '../server/session.ts'
import { api, desktop } from './api.ts'
import { say, t } from './i18n.ts'
import { Copy, Problem, State, useAction } from './parts.tsx'
import { doneCount, PHASE, phaseOf, runDate, type Look } from './view.ts'

const GOOD: Look = { label: 'passed', tone: 'good', icon: 'check' }
const BAD: Look = { label: 'failed', tone: 'bad', icon: 'cross' }
const WARN: Look = { label: 'stNeeds', tone: 'warn', icon: 'alert' }

const Out = ({ to, children }: { to: string; children: string }) => <a href={to} target="_blank" rel="noreferrer">{children}</a>
const CLAUDE_INSTALL = { win32: 'irm https://claude.ai/install.ps1 | iex', other: 'curl -fsSL https://claude.ai/install.sh | bash' }

/** What a run needs. `tools` leaves out what depends on the project that is open. */
export function Checks({ status, all, tools = false }: { status: Status; all: boolean; tools?: boolean }) {
  const rows: { look: Look; title: string; fix?: React.ReactNode }[] = []
  const claude = status.claude
  const missing = status.services.length ? WARN : BAD
  if (!claude) rows.push({ look: GOOD, title: t('claudeOk') })
  else if (/not logged in/.test(claude)) rows.push({ look: missing, title: t('claudeOut'), fix: <>{t('claudeOutFix')} <Copy text="claude auth login" /></> })
  else rows.push({ look: missing, title: t('claudeMissing'), fix: <>{t('claudeMissingFix')} <Copy text={status.platform === 'win32' ? CLAUDE_INSTALL.win32 : CLAUDE_INSTALL.other} /> <Out to="https://claude.com/claude-code">claude.com/claude-code</Out></> })
  if (!status.git) rows.push({ look: BAD, title: t('noGit'), fix: status.platform === 'darwin' ? <>{t('noGitMac')} <Copy text="xcode-select --install" /></> : status.platform === 'win32' ? <>{t('noGitWindows')} <Out to="https://git-scm.com/downloads/win">git-scm.com</Out></> : <>{t('noGitLinux')} <Copy text="sudo apt install git" /></> })
  else if (tools) rows.push({ look: GOOD, title: t('gitInstalled') })
  if (tools || !status.git) { /* the project cannot be checked */ }
  else if (!status.repo) rows.push({ look: BAD, title: t('gitMissing'), fix: <>{t('gitMissingFix')} <Copy text="git init" /></> })
  else {
    rows.push({ look: GOOD, title: t('gitOk') })
    if (!status.commits) rows.push({ look: BAD, title: t('commitMissing'), fix: <>{t('commitMissingFix')} <Copy text='git add -A && git commit -m "First commit"' /></> })
    if (status.dirty) rows.push({ look: WARN, title: t('dirty'), fix: t('dirtyFix') })
    if (status.config?.problems.length) rows.push({ look: BAD, title: t('configBad'), fix: <ul>{status.config.problems.map((p) => <li key={p}>{say(p)}</li>)}</ul> })
  }
  if (tools || all) for (const s of status.services) rows.push({ look: GOOD, title: t('serviceOk', { name: s.name }) })
  const shown = all ? rows : rows.filter((r) => r.look !== GOOD)
  if (!shown.length) return null
  return <ul className="checks">{shown.map(({ look, title, fix }) => <li key={title}><svg className={`icon ${look.tone}`} viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d={look === GOOD ? 'M3 8.5l3.2 3.2L13 4.8' : look === BAD ? 'M4 4l8 8M12 4l-8 8' : 'M8 3v6M8 11.6v1.4'} /></svg><div><strong>{title}</strong>{fix && <div className="dim">{fix}</div>}</div></li>)}</ul>
}

export const canRun = (s: Status) => Boolean(s.repo && s.commits && (!s.claude || s.services.length) && !s.config?.problems.length)

export function Start({ status, reload }: { status: Status; reload: () => void }) {
  const sample = useAction()
  const project = useAction()
  const [folder, setFolder] = useState('')
  const ok = canRun(status)
  const openSample = () => sample.run(async () => {
    if (!status.isSample) await api('/api/sample', {})
    reload()
    location.hash = '#/new?folder=tasks&step=3'
  })
  const openProject = (event: FormEvent) => {
    event.preventDefault()
    void project.run(async () => { await api('/api/project', { folder }); setFolder(''); reload() })
  }
  return (
    <main className="page">
      <h1>{t('startTitle')}</h1>
      <p className="lead">{t('startIntro')}</p>
      <div className="choices">
        <section>
          <h2>{t('architect')}</h2>
          <p>{t('architectText')}</p>
          {(ok || status.empty) && <a className="button" href="#/architect">{t(status.talked ? 'continueTalk' : 'talkToArchitect')}</a>}
        </section>
        <section>
          <h2>{t('runTasks')}</h2>
          <p>{t('runTasksText')}</p>
          {ok && <a className={`button${status.isSample ? '' : ' primary'}`} href="#/new">{t('newRun')}</a>}
        </section>
        <section>
          <h2>{t('compare')}</h2>
          <p>{t('compareText')}</p>
          {ok && <a className="button" href="#/new?kind=compare">{t('newComparison')}</a>}
        </section>
        <section>
          <h2>{t('sample')}</h2>
          <p>{status.isSample ? t('sampleOpen') : t('sampleText', { path: status.sample })}</p>
          <button type="button" className={status.isSample || !ok ? 'primary' : ''} disabled={sample.busy || Boolean(status.claude)} onClick={openSample}>{t(status.isSample ? 'runSample' : 'sample')}</button>
          {sample.error && <Problem error={sample.error} />}
        </section>
      </div>
      <section>
        <h2>{t('ready')}</h2>
        <Checks status={status} all />
        {!ok && <button type="button" onClick={reload}>{t('checkAgain')}</button>}
      </section>
      <section>
        <h2>{t('runs')}</h2>
        {status.runs.length === 0 ? <p className="dim">{t('noRuns')}</p> : (
          <ul className="runs">{status.runs.map((r) => {
            const done = doneCount(r.counts, r.comparison)
            const needs = r.comparison ? 0 : (r.counts.needs_human ?? 0)
            return <li key={r.id}>
              <a href={`#/run/${r.id}`}>{r.title}</a>
              <span className="dim">{runDate(r.id)}</span>
              <State look={PHASE[phaseOf(r.status, r.control)]} />
              <span>{t('ofTasks', { done, total: r.total })}{needs > 0 && <>, <span className="warn">{t('stNeeds')}: {needs}</span></>}</span>
            </li>
          })}</ul>
        )}
      </section>
      <section>
        <h2>{t('project')}</h2>
        <p><code>{status.repo ?? status.folder}</code>{status.branch && <span className="dim"> · branch {status.branch}</span>}</p>
        {desktop ? <a className="button" href="#/projects">{t('openProject')}</a> : <form className="row" onSubmit={openProject}>
          <label className="grow">{t('openProject')}<input type="text" required value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="~/projetos/…" spellCheck={false} /></label>
          <button type="submit" disabled={project.busy}>{t('open')}</button>
        </form>}
        {project.error && <Problem error={project.error} />}
      </section>
    </main>
  )
}
