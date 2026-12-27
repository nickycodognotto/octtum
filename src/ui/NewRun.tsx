import { useEffect, useId, useRef, useState } from 'react'
import type { Advice, Option } from '../core/advice.ts'
import type { Plan, Setup, StartRequest, Status } from '../server/session.ts'
import { api } from './api.ts'
import { plural, say, t, type Key } from './i18n.ts'
import { Problem, useAction, useLoad } from './parts.tsx'
import { canRun, Checks } from './Start.tsx'
import { compact, inOrder, money } from './view.ts'

const MODELS: [string, Key][] = [['', 'defaultModel'], ['haiku', 'haiku'], ['sonnet', 'sonnet'], ['opus', 'opus']]
const EXAMPLE = `---
id: login-limit
title: Limit failed logins
acceptance:
  - name: login tests pass
    command: npm test
---
After 5 wrong passwords, refuse new logins for 15 minutes.`

type Services = Status['services']
const serviceOf = (value: string, services: Services) => services.find((s) => value.startsWith(`${s.id}/`))

export function ModelPicker({ label, value, none, services, onChange }: { label: string; value: string; none?: boolean; services: Services; onChange: (v: string) => void }) {
  const service = serviceOf(value, services)
  const known = service || MODELS.some(([id]) => id === value) || (none && value === 'default')
  return (
    <div>
      <ModelSelect {...{ label, none, services, onChange, known }} value={service ? `${service.id}/` : value} />
      {service && <ModelName key={service.id} service={service} value={value.slice(service.id.length + 1)} onChange={(name) => onChange(`${service.id}/${name}`)} />}
    </div>
  )
}
/** Suggests what the service has, and accepts any name. */
function ModelName({ service, value, onChange }: { service: Services[number]; value: string; onChange: (v: string) => void }) {
  const { value: models, error } = useLoad(() => api<string[]>('/api/models', { service: service.id }), service.id)
  const id = useId()
  return (
    <label className="under">{t('modelAt', { name: service.name })}
      <input type="text" required value={value} list={id} onChange={(e) => onChange(e.target.value.trim())} spellCheck={false} autoComplete="off" />
      <datalist id={id}>{models?.map((m) => <option key={m} value={m} />)}</datalist>
      {(error || !models) && <span className="help">{error ? say(error.message) : t('loading')}</span>}
    </label>
  )
}
function ModelSelect({ label, value, none, services, known, onChange }: { label: string; value: string; none?: boolean; services: Services; known: unknown; onChange: (v: string) => void }) {
  return (
    <label>{label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {none && <option value="">{t('noReviewer')}</option>}
        {MODELS.map(([id, text]) => <option key={id} value={none && !id ? 'default' : id}>{t(text)}</option>)}
        {services.length > 0 && <optgroup label={t('otherServices')}>{services.map((s) => <option key={s.id} value={`${s.id}/`}>{s.name}</option>)}</optgroup>}
        {!known && <option value={value}>{value}</option>}
      </select>
    </label>
  )
}
function Whole({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return <label>{label}<input type="number" min={1} max={10} step={1} value={value || ''} onChange={(e) => onChange(Number(e.target.value))} /></label>
}

export function NewRun({ status, query, reload }: { status: Status; query: URLSearchParams; reload: () => void }) {
  const compare = query.get('kind') === 'compare'
  const step = Number(query.get('step') ?? 1)
  const source = query.get('folder') ?? ''
  const isFile = compare && status.experiments.includes(source)
  const [setup, setSetup] = useState<Setup>({ model: status.config?.model ?? '', reviewer: status.config?.reviewer ?? '' })
  const [setups, setSetups] = useState<Setup[]>([{ name: 'haiku', model: 'haiku', reviewer: '' }, { name: 'sonnet', model: 'sonnet', reviewer: '' }])
  const [atOnce, setAtOnce] = useState(status.config?.concurrency ?? 3)
  const [repetitions, setRepetitions] = useState(3)
  const [question, setQuestion] = useState('')
  const go = (next: number, folder = source) => {
    const q = new URLSearchParams({ ...(compare ? { kind: 'compare' } : {}), folder, step: String(next) })
    location.hash = `#/new?${q}`
  }
  const request: StartRequest = isFile ? { kind: 'experiment', file: source }
    : compare ? { kind: 'compare', folder: source, setups, repetitions, concurrency: atOnce, question }
    : { kind: 'tasks', folder: source, setup, concurrency: atOnce }

  // Without Claude Code there is no model Octtum can name by itself.
  const suggests = !compare && step === 2 && Boolean(source) && !status.claude
  const { value: planned } = useLoad(() => (suggests ? api<Plan>('/api/plan', { kind: 'tasks', folder: source, setup: {}, concurrency: 1 }) : Promise.resolve(undefined)), `${suggests} ${source}`)
  const advice = planned?.advice
  const decided = useRef('')
  const pick = (o: Option) => { setSetup({ model: o.model, reviewer: o.reviewer }); setAtOnce(o.concurrency) }
  const change = (next: Setup) => { decided.current = source; setSetup(next) }
  // The project's own setup wins over the suggestion, and so does anything the person already changed.
  useEffect(() => {
    if (!advice || decided.current === source) return
    decided.current = source
    if (!status.config?.model && !status.config?.reviewer) pick(advice.options.find((o) => o.id === 'recommended')!)
  }, [advice, source])

  // The heading takes the focus on each step, so that keyboard and screen reader users follow along.
  useEffect(() => { document.querySelector<HTMLElement>('#step')?.focus() }, [step])
  const names: Key[] = ['stepTasks', 'stepSetup', 'stepReview']
  if (!canRun(status)) return <main className="page"><h1>{t(compare ? 'newComparison' : 'newRun')}</h1><p>{t('fixFirst')}:</p><Checks status={status} all={false} /><button type="button" className="primary" onClick={reload}>{t('lookAgain')}</button></main>
  return (
    <main className="page">
      <h1>{t(compare ? 'newComparison' : 'newRun')}</h1>
      <ol className="steps">{names.map((n, i) => <li key={n} aria-current={step === i + 1 ? 'step' : undefined}>{i + 1}. {t(n)}</li>)}</ol>
      <h2 id="step" tabIndex={-1}>{t(names[step - 1] ?? 'stepTasks')}</h2>

      {step === 1 && (status.folders.length + (compare ? status.experiments.length : 0) === 0 ? (
        <section>
          <p>{t('noFolders')}</p>
          <pre tabIndex={0}>{EXAMPLE}</pre>
          <button type="button" className="primary" onClick={reload}>{t('lookAgain')}</button>
        </section>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); go(isFile ? 3 : 2) }}>
          <fieldset>
            <legend>{t('taskFolder')}</legend>
            {status.folders.map((f) => <label key={f.path} className="pick"><input type="radio" name="folder" required checked={source === f.path} onChange={() => go(1, f.path)} /><code>{f.path}</code><span className="dim">{plural(f.tasks, 'taskCount1', 'tasksCount')}</span></label>)}
          </fieldset>
          {compare && status.experiments.length > 0 && <fieldset>
            <legend>{t('experimentFiles')}</legend>
            {status.experiments.map((f) => <label key={f} className="pick"><input type="radio" name="folder" checked={source === f} onChange={() => go(1, f)} /><code>{f}</code></label>)}
          </fieldset>}
          <div className="row"><button type="submit" className="primary" disabled={!source}>{t('next')}</button></div>
        </form>
      ))}

      {step === 2 && (
        <form onSubmit={(e) => { e.preventDefault(); go(3) }}>
          {advice && <Suggested advice={advice} setup={setup} atOnce={atOnce} onPick={(o) => { decided.current = source; pick(o) }} />}
          {!compare && <div className="fields">
            <ModelPicker services={status.services} label={t('devModel')} value={setup.model ?? ''} onChange={(model) => change({ ...setup, model })} />
            <ModelPicker services={status.services} label={t('reviewer')} none value={setup.reviewer ?? ''} onChange={(reviewer) => change({ ...setup, reviewer })} />
          </div>}
          {compare && <>
            <h3>{t('setups')}</h3>
            {setups.map((s, i) => {
              const change = (part: Setup) => setSetups(setups.map((x, j) => (j === i ? { ...x, ...part } : x)))
              return <fieldset key={i} className="fields setup">
                <legend>{t('setupN', { n: i + 1 })}</legend>
                <label>{t('setupName')}<input type="text" required pattern="[a-z0-9]+(-[a-z0-9]+)*" title={t('setupNameHelp')} value={s.name} onChange={(e) => change({ name: e.target.value })} /></label>
                <ModelPicker services={status.services} label={t('devModel')} value={s.model ?? ''} onChange={(model) => change({ model })} />
                <ModelPicker services={status.services} label={t('reviewer')} none value={s.reviewer ?? ''} onChange={(reviewer) => change({ reviewer })} />
                {setups.length > 2 && <button type="button" onClick={() => setSetups(setups.filter((_, j) => j !== i))}>{t('removeSetup', { name: s.name ?? '' })}</button>}
              </fieldset>
            })}
            {setups.length < 4 && <button type="button" onClick={() => setSetups([...setups, { name: `setup-${setups.length + 1}`, model: 'haiku', reviewer: 'opus' }])}>{t('addSetup')}</button>}
            <label>{t('question')}<input type="text" value={question} maxLength={200} onChange={(e) => setQuestion(e.target.value)} /></label>
          </>}
          <div className="fields">
            {compare && <Whole label={t('repetitions')} value={repetitions} onChange={setRepetitions} />}
            <Whole label={t('atOnce')} value={atOnce} onChange={(n) => { decided.current = source; setAtOnce(n) }} />
          </div>
          <div className="row"><button type="submit" className="primary">{t('next')}</button><button type="button" onClick={() => go(1)}>{t('back')}</button></div>
        </form>
      )}

      {step === 3 && <Review request={request} back={() => go(isFile ? 1 : 2)} status={status} />}
    </main>
  )
}

const NAMES = { light: 'setupLight', recommended: 'setupRecommended', careful: 'setupCareful' } as const
const named = (model: string) => model[0]!.toUpperCase() + model.slice(1)

/** Three setups that fit these tasks, with the reason in plain words. Every field stays open below. */
function Suggested({ advice, setup, atOnce, onPick }: { advice: Advice; setup: Setup; atOnce: number; onPick: (o: Option) => void }) {
  const why = [
    advice.tasks === 1 ? t('adviceOne') : advice.atOnce === 1 ? t('adviceChain') : t('adviceWide', { n: advice.atOnce }),
    advice.large > 0 && plural(advice.large, 'adviceLarge1', 'adviceLarge'),
    advice.unguarded > 0 && plural(advice.unguarded, 'adviceUnguarded1', 'adviceUnguarded'),
  ].filter(Boolean).join(' ')
  return (
    <fieldset className="suggested">
      <legend>{t('suggested')}</legend>
      <p>{why}</p>
      <div>{advice.options.map((o) => <label key={o.id}>
        <input type="radio" name="suggested" checked={setup.model === o.model && (setup.reviewer ?? '') === o.reviewer && atOnce === o.concurrency} onChange={() => onPick(o)} />
        <span><strong>{t(NAMES[o.id])}</strong><span>{plural(o.concurrency, 'agents1', 'agents')}, {named(o.model)}</span><span>{o.reviewer ? t('withReviewer', { name: named(o.reviewer) }) : t('noReviewer')}</span><span className="dim">{t('upTo', { n: advice.tasks * (o.reviewer ? 5 : 3) })}</span></span>
      </label>)}</div>
    </fieldset>
  )
}

function Review({ request, back, status }: { request: StartRequest; back: () => void; status: Status }) {
  const { value: plan, error, reload } = useLoad(() => api<Plan>('/api/plan', request), JSON.stringify(request))
  const start = useAction()
  const begin = () => start.run(async () => {
    const { run } = await api<{ run: string }>('/api/runs', request)
    location.hash = `#/run/${run}`
  })
  if (error) return <><Problem error={error} retry={reload} /><button type="button" onClick={back}>{t('back')}</button></>
  if (!plan) return <p role="status">{t('loading')}</p>
  const model = (m?: string) => (m && m !== 'default' ? (m.includes('/') ? m : m[0]!.toUpperCase() + m.slice(1)) : t('defaultModel'))
  return (
    <>
      <section>
        <h3>{t('willRun')}</h3>
        <p className="big">{plural(plan.executions, 'execOne', 'execMany')}</p>
        {plan.configs && <p>{t('execDetail', { tasks: plan.tasks.length, configs: plan.configs.length, reps: plan.executions / plan.tasks.length / plan.configs.length })}</p>}
        <p>{t('sessionsMax', { n: plan.sessions })} {t('parallel', { n: plan.concurrency })}</p>
        <ul>{(plan.configs ?? (request.kind === 'tasks' ? [{ name: '', model: request.setup.model, reviewer: request.setup.reviewer }] : [])).map((c) =>
          <li key={c.name}>{c.name && <strong>{c.name}: </strong>}{t('devWork')}: {model(c.model)}. {t('reviewer')}: {c.reviewer ? model(c.reviewer) : t('noReviewer')}.</li>)}</ul>
      </section>
      {request.kind === 'tasks' && <section>
        <h3>{t('expected')}</h3>
        <p>{plan.estimate ? t('expectedText', { from: money(plan.estimate.from), to: money(plan.estimate.to), a: compact(plan.estimate.tokensFrom), b: compact(plan.estimate.tokensTo), n: plan.estimate.based }) : t('expectedNone')}</p>
        {plan.estimate && <p className="dim">{t('costNote')}</p>}
      </section>}
      <Checks status={status} all={false} />
      <section>
        <h3>{t('tasks')}</h3>
        <p>{t('trust')}</p>
        {plan.setup && <p>{t('setupCommand')} <code>{plan.setup}</code></p>}
        {plan.allTests && <p>{t('allAtEnd')} <code>{plan.allTests}</code></p>}
        <ul className="plan">{inOrder(plan.tasks).map((task) => <li key={task.id}>
          <strong>{task.title}</strong>
          {task.dependsOn.length > 0 && <div className="dim">{t('waitsFor')}: {task.dependsOn.map((d) => plan.tasks.find((x) => x.id === d)?.title ?? d).join(', ')}</div>}
          {task.acceptance.map((c) => <div key={c.name + c.command}><code>{c.command}</code></div>)}
        </li>)}</ul>
      </section>
      {start.error && <Problem error={start.error} />}
      <div className="row stick"><button type="button" className="primary" disabled={start.busy} onClick={begin}>{start.busy ? t('starting') : plan.executions === 1 ? t('begin1') : t('begin', { n: plan.executions })}</button><button type="button" onClick={back}>{t('back')}</button></div>
    </>
  )
}
