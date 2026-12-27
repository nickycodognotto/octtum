import type { RunState, TaskState } from '../core/state.ts'
import { Canvas } from './Canvas.tsx'
import { Finish } from './Finish.tsx'
import { t } from './i18n.ts'
import { Icon, State } from './parts.tsx'
import { RunHeader } from './RunHeader.tsx'
import type { RunView } from './store.ts'
import { compact, costOf, doneCount, duration, inOrder, isMissing, latestActivity, lookOf, money, tokensOf, type Phase, type Tone } from './view.ts'

const working = (view: RunView, task: TaskState, phase: Phase) => (task.workMs + (view.openSince[task.id] && phase === 'running' ? Math.max(0, view.now() - view.openSince[task.id]!) : 0))

export function Monitor({ view, phase, recording, picked }: { view: RunView; phase: Phase; recording: boolean; picked?: string }) {
  const state = view.state!
  const tasks = state.definitions.map((d) => state.tasks[d.id]!)
  const needs = state.comparison ? [] : tasks.filter((x) => x.status === 'needs_human')
  const missing = state.comparison ? tasks.filter(isMissing).length : 0
  const passed = tasks.filter((x) => x.status === 'verified').length
  const reportReady = Boolean(state.comparison) && phase === 'finished'
  const calm = needs.length === 0 && phase !== 'interrupted' && (
    phase !== 'finished' ? !state.comparison && t('nothingNeeds')
      : state.comparison ? (missing > 0 ? t('comparisonMissing', { n: missing }) : t('comparisonDone'))
      : passed === tasks.length ? (tasks.length === 1 ? t('onePassed') : t('allPassed', { n: tasks.length })) : t('nothingNeeds'))
  const header = <RunHeader view={view} phase={phase} recording={recording} primary={needs.length === 0} />
  if (!state.comparison) return (
    <main className="page board">
      <div className="over">{header}
        <p className="calm">{t('ofTasks', { done: tasks.filter((x) => x.status === 'verified' || x.status === 'cancelled').length, total: tasks.length })}. {needs.length > 0 ? <strong className="warn">{t('stNeeds')}: {needs.length}</strong> : calm}</p>
        {!recording && phase === 'finished' && passed > 0 && <Finish state={state} />}
      </div>
      <Canvas view={view} phase={phase} live={!recording} picked={picked} />
      <div className="under-canvas"><Progress state={state} phase={phase} /><Table view={view} phase={phase} /></div>
    </main>
  )
  return (
    <main className="page wide">
      {header}
      {calm && <p className="calm">{calm}</p>}
      <p><a className={`button${reportReady ? ' primary' : ''}`} href={`#/run/${state.id}/report`}>{t('seeReport')}</a></p>
      <Progress state={state} phase={phase} />
      <Matrix state={state} phase={phase} />
    </main>
  )
}

function Progress({ state, phase }: { state: RunState; phase: Phase }) {
  const tasks = Object.values(state.tasks)
  const groups = new Map<string, { label: string; tone: Tone; n: number }>()
  for (const task of tasks) {
    const look = lookOf(state, task, phase)
    const key = look.tone === 'busy' ? 'busy' : look.label
    const group = groups.get(key) ?? { label: look.tone === 'busy' ? t('phaseRunning') : t(look.label), tone: look.tone, n: 0 }
    group.n++
    groups.set(key, group)
  }
  const order: Tone[] = ['good', 'bad', 'warn', 'busy', 'idle']
  const parts = [...groups.values()].sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone))
  const counts: Partial<Record<TaskState['status'], number>> = {}
  for (const x of tasks) counts[x.status] = (counts[x.status] ?? 0) + 1
  const done = doneCount(counts, Boolean(state.comparison))
  const cost = tasks.reduce((n, x) => n + costOf(x), 0)
  return (
    <section aria-label={t('progress')}>
      <div className="bar" role="progressbar" aria-label={t('progress')} aria-valuemin={0} aria-valuemax={tasks.length} aria-valuenow={done}>{parts.map((p) => <span key={p.label} className={p.tone} style={{ flexGrow: p.n }} />)}</div>
      <p className="legend"><strong>{t('ofTasks', { done, total: tasks.length })}</strong>{parts.map((p) => <span key={p.label}><i className={p.tone} aria-hidden="true" />{p.label}: {p.n}</span>)}
        {cost > 0 && <span className="dim" title={t('costHelp')}>{t('cost')}: {money(cost)}</span>}</p>
    </section>
  )
}

function Table({ view, phase }: { view: RunView; phase: Phase }) {
  const state = view.state!
  const busy = new Set(Object.values(state.tasks).filter((x) => x.status === 'running').map((x) => x.id))
  const latest = latestActivity(view.events, busy)
  return (
    <section>
      <h2>{t('tasks')}</h2>
      <div className="scroll" tabIndex={0} role="region" aria-label={t('tasks')}>
        <table>
          <thead><tr><th scope="col">{t('task')}</th><th scope="col">{t('state')}</th><th scope="col">{t('now')}</th><th scope="col">{t('attempts')}</th><th scope="col">{t('criteria')}</th><th scope="col">{t('workTime')}</th><th scope="col">{t('tokens')}</th></tr></thead>
          <tbody>{inOrder(state.definitions).map((d) => {
            const task = state.tasks[d.id]!
            const waiting = d.dependsOn.filter((x) => state.tasks[x]!.status !== 'verified').map((x) => state.tasks[x]!.title)
            return <tr key={d.id}>
              <th scope="row"><a href={`#/run/${state.id}/task/${d.id}`}>{d.title}</a></th>
              <td><State look={lookOf(state, task, phase)} /></td>
              <td className="now">{busy.has(d.id) && phase !== 'interrupted' ? latest[d.id] : task.status === 'queued' && waiting.length ? `${t('waitsFor')}: ${waiting.join(', ')}` : ''}</td>
              <td className="num">{task.attempts}</td>
              <td className="num">{task.passed}/{task.total}</td>
              <td className="num">{duration(working(view, task, phase))}</td>
              <td className="num">{compact(tokensOf(task.usage))}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
    </section>
  )
}

function Matrix({ state, phase }: { state: RunState; phase: Phase }) {
  const configs = Object.keys(state.comparison!.harnesses)
  const ids = [...new Set(state.definitions.map((d) => d.cell!.task))]
  return (
    <section>
      <h2>{t('tasks')}</h2>
      <div className="scroll" tabIndex={0} role="region" aria-label={t('tasks')}>
        <table>
          <thead><tr><th scope="col">{t('task')}</th>{configs.map((c) => <th scope="col" key={c}>{c}</th>)}</tr></thead>
          <tbody>{ids.map((id) => {
            const cells = state.definitions.filter((d) => d.cell!.task === id).sort((a, b) => a.cell!.repetition - b.cell!.repetition)
            return <tr key={id}>
              <th scope="row">{cells[0]!.title}</th>
              {configs.map((c) => <td key={c}><div className="marks">{cells.filter((d) => d.cell!.config === c).map((d) => {
                const look = lookOf(state, state.tasks[d.id]!, phase)
                const name = `${d.title}, ${c}, ${t('repetition', { n: d.cell!.repetition })}: ${t(look.label)}`
                return <a key={d.id} href={`#/run/${state.id}/task/${d.id}`} aria-label={name} title={name}><Icon look={look} /></a>
              })}</div></td>)}
            </tr>
          })}</tbody>
        </table>
      </div>
      <p className="legend">{(['stVerified', 'stFailed', 'stNotMeasured', 'stRunning', 'stQueued'] as const).map((label) => <span key={label}><Icon look={({ stVerified: { label, tone: 'good', icon: 'check' }, stFailed: { label, tone: 'bad', icon: 'cross' }, stNotMeasured: { label, tone: 'warn', icon: 'alert' }, stRunning: { label, tone: 'busy', icon: 'play' }, stQueued: { label, tone: 'idle', icon: 'dots' } } as const)[label]} />{t(label)}</span>)}</p>
    </section>
  )
}
