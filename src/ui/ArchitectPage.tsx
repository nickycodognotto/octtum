import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { ArchitectView, Document, PlanView } from '../core/architect.ts'
import type { Status } from '../server/session.ts'
import { api } from './api.ts'
import { OrderGraph } from './Graph.tsx'
import { plural, say, t } from './i18n.ts'
import { ModelPicker } from './NewRun.tsx'
import { Octopus } from './Octopus.tsx'
import { Icon, morph, Problem, State, useAction } from './parts.tsx'
import { Checks } from './Start.tsx'
import { describeActivity, duration, IDEA, inOrder, type Look } from './view.ts'

const POLL_MS = 800
const PROVES: Look = { label: 'provesOk', tone: 'good', icon: 'check' }
const EMPTY: Look = { label: 'provesNothing', tone: 'bad', icon: 'cross' }
const HUNG: Look = { label: 'provesHung', tone: 'bad', icon: 'cross' }

/** One conversation on the left, and the plan that comes out of it on the right. */
export function ArchitectPage({ status, documents }: { status: Status; documents: boolean }) {
  const [view, setView] = useState<ArchitectView>()
  const [error, setError] = useState<Error>()
  const [round, setRound] = useState(0)
  const working = view?.working
  useEffect(() => {
    let current = true
    const load = () => api<ArchitectView>('/api/architect').then((v) => { if (current) { setView(v); setError(undefined) } }, (e: Error) => current && setError(e))
    void load()
    const timer = working ? setInterval(load, POLL_MS) : undefined
    return () => { current = false; clearInterval(timer) }
  }, [working, round])
  const action = useAction()
  const act = (name: string, body: object = {}) => action.run(async () => { setView(await api<ArchitectView>(`/api/architect/${name}`, body)) })
  if (error && !view) return <main className="page"><h1>{t('architect')}</h1><Problem error={error} retry={() => setRound((n) => n + 1)} /></main>
  if (!view) return <main className="page"><p role="status">{t('loading')}</p></main>
  return (
    <main className="page wide architect">
      <h1>{t('architect')}</h1>
      <Checks status={status} all={false} />
      <div className="talk">
        <Chat view={view} status={status} busy={action.busy} error={action.error} act={act} documents={documents} />
        <Plan view={view} busy={action.busy} act={act} />
      </div>
    </main>
  )
}

/** How long the work has been going on. Not read aloud, or a screen reader would never stop. */
function Clock({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer) }, [])
  return <span className="clock" aria-hidden="true">{duration(Math.max(0, now - Date.parse(since)))}</span>
}

type Act = (name: string, body?: object) => Promise<boolean>

type Sent = { text: string; documents: string[]; after: number }

function Chat({ view, status, busy, error, act, documents: wanted }: { view: ArchitectView; status: Status; busy: boolean; error?: Error; act: Act; documents: boolean }) {
  const { working, activity } = view
  const [text, setText] = useState('')
  const [model, setModel] = useState(view.model ?? '')
  const [documents, setDocuments] = useState<Document[]>([])
  const [sent, setSent] = useState<Sent>()
  const flow = useRef<HTMLDivElement>(null)
  const turn = useRef<HTMLDivElement>(null)
  const files = useRef<HTMLInputElement>(null)
  // A message is on the screen at once. The server's own copy takes its place when it arrives.
  const waiting = sent?.after === view.entries.length ? sent : undefined
  const entries: ArchitectView['entries'] = waiting ? [...view.entries, { who: 'you', at: '', text: waiting.text, documents: waiting.documents }] : view.entries
  const thinking = working === 'thinking' || Boolean(waiting)
  const last = entries.at(-1)
  const answers = !thinking && !working ? (last?.options ?? (last?.suggestion ? [last.suggestion] : [])) : []
  const { plan } = view
  // Octtum asks this one itself, when the person has not said it and nothing else is being asked.
  const asks = !working && !waiting && !busy && !answers.length && Boolean(plan?.tasks.length) && !plan!.problems.length && Boolean(plan!.allTests) && plan!.allTests!.run === undefined
  const doing = activity && activity.kind !== 'text' ? describeActivity(activity) : undefined
  const from = Math.max(0, entries.findLastIndex((e) => e.who === 'you'))

  // The last message of the person goes to the top, and the answer grows under it.
  const seen = useRef<number>(undefined)
  useEffect(() => {
    if (!entries.length || seen.current === from) return
    const smooth = seen.current !== undefined && !matchMedia('(prefers-reduced-motion: reduce)').matches
    seen.current = from
    flow.current?.scrollTo({ top: turn.current!.offsetTop, behavior: smooth ? 'smooth' : 'instant' })
  }, [from, entries.length])

  const send = async (message: string, attached = documents) => {
    morph(() => { setSent({ text: message, documents: attached.map((d) => d.name), after: view.entries.length }); setText(''); setDocuments([]) })
    const ok = await act('send', { text: message, model, documents: attached })
    setSent(undefined)
    if (!ok) { setText(message); setDocuments(attached) }
  }
  useEffect(() => {
    const idea = sessionStorage.getItem(IDEA)
    sessionStorage.removeItem(IDEA)
    if (idea && !working) void send(idea)
  }, [])
  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    if ((text.trim() || documents.length) && !working && !busy) void send(text)
  }
  const keys = (event: KeyboardEvent) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit() } }
  const read = async (list: FileList | null) => {
    const next = await Promise.all([...(list ?? [])].map(async (f) => ({ name: f.name, text: await f.text() })))
    setDocuments((old) => [...old.filter((d) => !next.some((n) => n.name === d.name)), ...next])
    if (files.current) files.current.value = ''
  }
  const line = (e: (typeof entries)[number], i: number) => (
    <li key={i} className={e.who} style={{ viewTransitionName: waiting && e === last ? 'prompt' : undefined }}>
      <strong>{e.who === 'you' ? t('you') : e.who === 'architect' ? t('architect') : 'Octtum'}</strong>
      {e.approved ? <p>{t('approvedText', { folder: e.approved })} {!e.gone && <a href={`#/new?folder=${encodeURIComponent(e.approved)}&step=2`}>{t('goToRun')}</a>}</p> : e.text && <p>{e.who === 'octtum' ? say(e.text) : e.text}</p>}
      {e.documents?.map((d) => <code key={d}>{d}</code>)}
    </li>
  )
  return (
    <section className="chat" aria-label={t('conversation')}>
      <div className="flow" ref={flow} tabIndex={0} role="region" aria-label={t('messages')}>
        {entries.length === 0 && <div className="center"><Octopus size={128} busy={busy} travels /><h2>{t(wanted ? 'openingDocuments' : 'openingIdea')}</h2></div>}
        {from > 0 && <ol className="messages">{entries.slice(0, from).map(line)}</ol>}
        {entries.length > 0 && <div className="turn" ref={turn}>
          <ol className="messages" aria-live="polite" start={from + 1}>{entries.slice(from).map((e, i) => line(e, from + i))}</ol>
          {thinking && <div className="thinking" role="status"><Octopus size={64} busy travels /><span className="dim" key={doing?.text}>{doing ? `${t(doing.verb)} ${doing.text.split('\n')[0]!.slice(0, 80)}` : t('thinking')}</span>{view.since && working === 'thinking' && <Clock since={view.since} />}{working && <button type="button" className="small" onClick={() => void act('stop')}>{t('stop')}</button>}</div>}
          {!waiting && view.unanswered && <div className="notice warn"><p>{t('unanswered')}</p><button type="button" disabled={busy} onClick={() => void act('again')}>{t('tryAgain')}</button></div>}
          {answers.length > 0 && <div className="answers" role="group" aria-label={t('chooseAnswer')}>{answers.map((a, i) => <button key={a} type="button" disabled={busy} onClick={() => void send(a, [])}><span>{a}</span>{i === 0 && answers.length > 1 && <span className="dim">{t('recommended')}</span>}</button>)}</div>}
          {asks && <><ol className="messages"><li className="octtum"><strong>Octtum</strong><p>{t('whichTests')}</p></li></ol>
            <div className="answers" role="group" aria-label={t('whichTests')}>
              <button type="button" onClick={() => void act('tests', { all: true })}><span>{t('testsAll')}</span><span className="dim">{t('recommended')}</span></button>
              <button type="button" onClick={() => void act('tests', { all: false })}><span>{t('testsOwn')}</span></button>
            </div></>}
        </div>}
      </div>
      <form onSubmit={submit}>
        {error && <Problem error={error} />}
        {documents.length > 0 && <ul className="attached">{documents.map((d) => <li key={d.name}><code>{d.name}</code> <button type="button" className="small" aria-label={`${t('remove')}: ${d.name}`} onClick={() => setDocuments(documents.filter((x) => x !== d))}>{t('remove')}</button></li>)}</ul>}
        <label><span className="hidden">{t('message')}</span><textarea rows={3} style={{ viewTransitionName: waiting ? undefined : 'prompt' }} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={keys} placeholder={t(answers.length ? 'messageOwn' : entries.length ? 'messageNext' : wanted ? 'messageDocuments' : 'messageFirst')} /></label>
        <div className="row"><button type="submit" className="primary" disabled={thinking || Boolean(working) || busy || (!text.trim() && !documents.length)}>{t('sendMessage')}</button>
          <button type="button" onClick={() => files.current?.click()}>{t('addDocuments')}</button>
          <input ref={files} hidden type="file" multiple accept=".md,.markdown,.txt,text/plain,text/markdown" onChange={(e) => void read(e.target.files)} /></div>
        <details><summary>{t('whichAi')}</summary><ModelPicker services={status.services} label={t('architectModel')} value={model} onChange={setModel} /></details>
      </form>
    </section>
  )
}

function Plan({ view, busy, act }: { view: ArchitectView; busy: boolean; act: Act }) {
  const { plan, working } = view
  if (!plan) return <section className="draft" aria-label={t('plan')} tabIndex={0}><h2>{t('plan')}</h2><p className="dim">{t('planEmpty')}</p></section>
  const idle = !working && !busy
  const bad = plan.checked?.filter((c) => c.passed || c.timedOut) ?? []
  const count = plan.tasks.length
  const approve = async () => {
    if (await act('approve')) location.hash = `#/new?folder=${encodeURIComponent(plan.folder)}&step=2`
  }
  const fix = () => act('send', { model: view.model, text: `${t('fixTests')}\n${bad.map((c) => `- ${c.task}: ${c.command}`).join('\n')}` })
  return (
    <section className="draft" aria-label={t('plan')} tabIndex={0}>
      <h2>{t('plan')}{count > 0 && <span className="dim"> · {plural(count, 'taskCount1', 'tasksCount')}</span>}</h2>
      {plan.problems.length > 0 && !working && <div className="notice bad"><strong>{t('planProblems')}</strong><ul>{plan.problems.map((p) => <li key={p}>{say(p)}</li>)}</ul>
        <button type="button" disabled={!idle} onClick={() => void act('send', { model: view.model, text: `${t('fixProblems')}\n${plan.problems.map((p) => `- ${p}`).join('\n')}` })}>{t('askToFix')}</button></div>}
      {count > 1 && <OrderGraph tasks={plan.tasks} />}
      <ol className="plan">{inOrder(plan.tasks).map((task) => <TaskCard key={task.id} task={task} plan={plan} idle={idle} act={act} />)}</ol>
      {plan.notes && <details><summary>{t('planNotes')}</summary><pre className="prose" tabIndex={0}>{plan.notes}</pre></details>}
      {count > 0 && plan.problems.length === 0 && (
        <div className="approval">
          {plan.allTests && (plan.allTests.run === undefined ? <p className="notice warn">{t('testsAnswer')}</p>
            : <div className="row between"><p>{t(plan.allTests.run ? 'testsAllOn' : 'testsOwnOn')} {plan.allTests.run && <code>{plan.allTests.command}</code>}</p><button type="button" className="small" disabled={!idle} onClick={() => void act('tests', { all: !plan.allTests!.run })}>{t('change')}</button></div>)}
          {!plan.checked ? <>
            <h3>{t('checkTitle')}</h3>
            <p>{t('checkText')}</p>
            <ul>{[...new Set(plan.tasks.flatMap((x) => x.acceptance.map((c) => c.command)))].map((c) => <li key={c}><code>{c}</code></li>)}</ul>
            <div className="row"><button type="button" className="primary" disabled={!idle || (plan.allTests && plan.allTests.run === undefined)} onClick={() => void act('check')}>{t(working === 'checking' ? 'checkingPlan' : 'checkPlan')}</button>
            {working === 'checking' && <><button type="button" onClick={() => void act('stop')}>{t('stop')}</button>{view.since && <Clock since={view.since} />}</>}</div>
          </> : bad.length ? <>
            <h3>{t('checkBad')}</h3>
            <p>{t('checkBadText')}</p>
            <button type="button" className="primary" disabled={!idle} onClick={() => void fix()}>{t('askToFix')}</button>
          </> : plan.allTests?.run && !plan.allTests.today?.passed ? <>
            <h3>{t('allFailTitle')}</h3>
            <p>{t('allFailText')}</p>
            {plan.allTests.today && <details><summary>{t('output')}</summary><pre tabIndex={0}>{plan.allTests.today.output}</pre></details>}
            <button type="button" className="primary" disabled={!idle} onClick={() => void act('tests', { all: false })}>{t('testsOwn')}</button>
          </> : <>
            <h3>{t('approveTitle')}</h3>
            <p>{t('approveText', { tasks: plural(count, 'taskCount1', 'tasksCount'), sessions: plan.sessions, files: plan.files.length })}</p>
            <button type="button" className="primary" disabled={!idle} onClick={() => void approve()}>{t('approve')}</button>
          </>}
        </div>
      )}
    </section>
  )
}

function TaskCard({ task, plan, idle, act }: { task: PlanView['tasks'][number]; plan: PlanView; idle: boolean; act: Act }) {
  const [editing, setEditing] = useState<string>()
  // The name of the file is up to the Architect, so the task is found by its id.
  const own = plan.files.find((f) => f.path.startsWith(`${plan.folder}/`) && new RegExp(`^id:\\s*["']?${task.id}["']?\\s*$`, 'm').test(f.text))
  const tests = plan.files.filter((f) => !f.path.startsWith(`${plan.folder}/`) && task.protected.includes(f.path))
  return (
    <li>
      <strong>{task.title}</strong>
      {task.dependsOn.length > 0 && <div className="dim">{t('waitsFor')}: {task.dependsOn.map((d) => plan.tasks.find((x) => x.id === d)?.title ?? d).join(', ')}</div>}
      {task.acceptance.map((c) => {
        const result = plan.checked?.find((x) => x.task === task.id && x.command === c.command && x.name === c.name)
        return <div key={c.name + c.command}>
          <ul className="proves">{c.proves?.map((p) => <li key={p}>{p}</li>)}</ul>
          {result && <State look={result.passed ? EMPTY : result.timedOut ? HUNG : PROVES} />}
        </div>
      })}
      <details>
        <summary>{t('taskDetails')}</summary>
        <p className="prose">{task.body}</p>
        {task.acceptance.map((c) => <p key={c.command}><Icon look={{ label: 'passed', tone: 'idle', icon: 'play' }} /> <code>{c.command}</code></p>)}
        {tests.map((f) => <details key={f.path}><summary><code>{f.path}</code></summary><pre tabIndex={0}>{f.text}</pre></details>)}
        {own && editing === undefined && <button type="button" className="small" disabled={!idle} onClick={() => setEditing(own.text)}>{t('editTask')}</button>}
        {own && editing !== undefined && <form onSubmit={(e) => { e.preventDefault(); void act('edit', { path: own.path, text: editing }).then((ok) => ok && setEditing(undefined)) }}>
          <label>{own.path}<textarea rows={16} className="code" value={editing} onChange={(e) => setEditing(e.target.value)} spellCheck={false} /></label>
          <div className="row"><button type="submit" className="primary" disabled={!idle}>{t('save')}</button><button type="button" onClick={() => setEditing(undefined)}>{t('cancelEdit')}</button></div>
        </form>}
      </details>
    </li>
  )
}
