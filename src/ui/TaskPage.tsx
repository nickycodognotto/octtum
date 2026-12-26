import { useMemo, useState, type FormEvent } from 'react'
import type { TaskState } from '../core/state.ts'
import { act, api } from './api.ts'
import { plural, say, t } from './i18n.ts'
import { Confirm, Copy, Icon, Problem, State, useAction, useLoad } from './parts.tsx'
import type { RunView } from './store.ts'
import { compact, costOf, describeActivity, duration, lookOf, money, parseDiff, storyOf, tokensOf, warningText, whyOf, type Check, type Look, type Phase, type Session } from './view.ts'

const PASS: Look = { label: 'passed', tone: 'good', icon: 'check' }
const FAIL: Look = { label: 'failed', tone: 'bad', icon: 'cross' }
const NONE: Look = { label: 'notChecked', tone: 'idle', icon: 'dots' }

export function TaskPage({ view, id, phase, recording }: { view: RunView; id: string; phase: Phase; recording: boolean }) {
  const state = view.state!
  const task = state.tasks[id]
  const definition = state.definitions.find((d) => d.id === id)
  const story = useMemo(() => storyOf(view.events, id), [view.events.length, id])
  const cancel = useAction()
  if (!task || !definition) return <main className="page"><h1>{t('notFound')}</h1><a className="button primary" href={`#/run/${state.id}`}>{t('back')}</a></main>
  const why = whyOf(state, task)
  const canAct = !recording && view.control !== 'terminal'
  const active = !['verified', 'needs_human', 'cancelled'].includes(task.status)
  const cell = definition.cell
  return (
    <main className="page wide">
      <p><a href={`#/run/${state.id}`}>← {t('backToRun')}</a></p>
      <header className="run-head row between">
        <div><h1>{task.title}</h1>{cell && <p className="dim">{cell.config}, {t('repetition', { n: cell.repetition })}</p>}<State look={lookOf(state, task, phase)} /></div>
        {canAct && view.control === 'here' && active && <Confirm title="cancelTitle" text="cancelText" yes="cancelTask" no="keepTask" trigger="cancelTask" onYes={() => void cancel.run(() => act(state.id, 'cancel', { task: id }))} />}
      </header>
      {cancel.error && <Problem error={cancel.error} />}
      {why.text && (
        <section className="needs">
          <p className="big">{why.text}</p>
          {why.detail && <p className="dim">{t('detail')} {say(why.detail)}</p>}
          {task.status !== 'blocked' && (state.comparison ? <p>{t('comparisonNoHelp')}</p> : canAct ? <Help key={task.attempts} run={state.id} task={task} />
            : !recording && <Copy text={`cadenza retry ${state.id} ${id} -m "..."`} />)}
        </section>
      )}
      {task.warnings.length > 0 && <section className="notice warn"><strong>{t('notes')}</strong><ul>{task.warnings.map((w) => <li key={w}>{warningText(w)}</li>)}</ul></section>}
      <div className="columns">
        <div>
          <section>
            <h2>{t('whatHappened')}</h2>
            {story.length === 0 && <p className="dim">{t('nothingYet')}</p>}
            {recording && <p className="help">{t('textHidden')}</p>}
            <ol className="story">{story.map((step, i) => {
              const last = i === story.length - 1
              if (step.kind === 'restart') return <li key={i}><h3>{t('restarted')}</h3><p className="dim">{say(step.reason)}</p></li>
              if (step.kind === 'help') return <li key={i}><h3>{t('humanHelped')}</h3>{step.message && <blockquote>{step.message}</blockquote>}{step.allow?.map((a) => <code key={a}>{a}</code>)}</li>
              return <li key={i}>
                <h3>{t('attemptN', { n: step.n })}</h3>
                {step.sessions.map((s, j) => <Activity key={j} session={s} open={last && !step.check && j === step.sessions.length - 1} recording={recording} />)}
                {step.check && <Checked check={step.check} open={last} />}
              </li>
            })}</ol>
          </section>
          {!recording && <Changes run={state.id} id={id} task={task} />}
        </div>
        <aside>
          <section>
            <h2>{t('acceptance')}</h2>
            <ul className="criteria">{definition.acceptance.map((c) => {
              const result = task.criteria.find((x) => x.name === c.name && x.command === c.command)
              const look = !result ? NONE : result.ok ? PASS : FAIL
              return <li key={c.name + c.command}><Icon look={look} /><div>{c.name}<span className="dim"> · {t(look.label)}</span><div><code>{c.command}</code></div></div></li>
            })}</ul>
          </section>
          {!recording && task.startSha && <Work run={state.id} id={id} task={task} />}
          <section>
            <dl>
              <dt>{t('attempts')}</dt><dd>{task.attempts}</dd>
              <dt>{t('workTime')}</dt><dd>{duration(task.workMs)}</dd>
              <dt>{t('tokens')}</dt><dd>{compact(tokensOf(task.usage))}</dd>
              {costOf(task) > 0 && <><dt>{t('cost')}</dt><dd>{money(costOf(task))}</dd></>}
            </dl>
            {costOf(task) > 0 && <p className="help">{t('costHelp')}</p>}
          </section>
          <section>
            <h2>{t('description')}</h2>
            <p className="body">{definition.body}</p>
            {definition.dependsOn.length > 0 && <p className="dim">{t('waitsFor')}: {definition.dependsOn.map((d, i) => <span key={d}>{i > 0 && ', '}<a href={`#/run/${state.id}/task/${d}`}>{state.tasks[d]!.title}</a></span>)}</p>}
          </section>
        </aside>
      </div>
    </main>
  )
}

/** What a person can do about a task that stopped. */
function Help({ run, task }: { run: string; task: TaskState }) {
  const [message, setMessage] = useState('')
  const [allowed, setAllowed] = useState<string[]>([])
  const { busy, error, run: attempt } = useAction()
  const commands = task.deniedCommands ?? []
  const simple = commands.filter(canAllow)
  const send = (event: FormEvent) => {
    event.preventDefault()
    void attempt(() => act(run, 'retry', { task: task.id, message, allow: allowed.map((c) => `Bash(${c})`) }))
  }
  return (
    <form onSubmit={send}>
      {commands.length > 0 && <p>{t('whyDenied')}</p>}
      {simple.length > 0 && <fieldset><legend>{t('allow')}</legend>{simple.map((c) => <label key={c} className="pick"><input type="checkbox" checked={allowed.includes(c)} onChange={(e) => setAllowed(e.target.checked ? [...allowed, c] : allowed.filter((x) => x !== c))} /><code>{c}</code></label>)}</fieldset>}
      {simple.length < commands.length && <p className="help">{t('allowLong')}</p>}
      <label>{t('helpAgent')}<textarea rows={3} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)} /><span className="help">{t('helpAgentHint')} {t('retryNote')}</span></label>
      {error && <Problem error={error} />}
      <div className="row"><button type="submit" className="primary" disabled={busy}>{t('retry')}</button>
        {task.startSha && <button type="button" disabled={busy} onClick={() => void attempt(() => act(run, 'verify', { task: task.id }))}>{t('fixedIt')}</button>}</div>
    </form>
  )
}
/** One plain line. A star would allow more than the command shown. */
const canAllow = (command: string) => command.length <= 200 && !/[\n*()]/.test(command)

function Activity({ session, open, recording }: { session: Session; open: boolean; recording: boolean }) {
  const lines = session.activity.flatMap((a) => describeActivity(a) ?? [])
  const role = session.role === 'reviewer' ? 'reviewerWork' : session.answering ? 'devAfterReview' : 'devWork'
  return (
    <>
      <details open={open}>
        <summary>{t(role)} <span className="dim">{session.model}, {plural(lines.length, 'step1', 'steps')}{session.ms !== undefined && `, ${duration(session.ms)}`}</span></summary>
        <ul className="log" tabIndex={0} aria-label={t(role)}>{lines.map((l, i) => <li key={i} className={l.verb === 'actDenied' ? 'warn' : ''}><span className="dim">{t(l.verb)}</span> {l.code ? <code>{l.text}</code> : <span className="said">{l.text}</span>}</li>)}</ul>
      </details>
      {session.reviewed && <div className="findings">{session.findings ? <><p>{t('reviewerFound')}</p>{!recording && <blockquote tabIndex={0}>{session.findings}</blockquote>}</> : <p>{t('reviewerNone')}</p>}</div>}
    </>
  )
}

function Checked({ check, open }: { check: Check; open: boolean }) {
  return (
    <div className="checked">
      <p><Icon look={check.ok ? PASS : FAIL} /> <strong>{t('checking')}: {t(check.ok ? 'checkedOk' : 'checkedBad')}</strong></p>
      {check.violations && check.violations.length > 0 && <p>{t('protectedTouched', { files: check.violations.join(', ') })}</p>}
      {/did not finish in \d+ minutes/.test(check.reason ?? '') && <p>{t('timeUp')}</p>}
      {check.criteria.map((c, i) => <details key={i} open={open && !c.ok}>
        <summary><Icon look={c.ok ? PASS : FAIL} /> {c.name} <span className="dim">{t(c.ok ? 'passed' : c.timedOut ? 'timedOut' : 'failed')}</span></summary>
        <pre tabIndex={0}>{c.output.trim() || t('noOutput')}</pre>
      </details>)}
    </div>
  )
}

function Work({ run, id, task }: { run: string; id: string; task: TaskState }) {
  const { value } = useLoad(() => api<{ folder?: string }>(`/api/runs/${run}/diff/${id}`), `${run}/${id}/${task.status}`)
  const { busy, error, run: go } = useAction()
  return (
    <section>
      <h2>{t('work')}</h2>
      <p>Branch <Copy text={task.branch} /></p>
      <p className="help">{t('branchHelp')}</p>
      {task.status === 'verified' && <p>{t('mergeHelp')} <Copy text={`git merge ${task.branch}`} /></p>}
      {value?.folder && <><button type="button" disabled={busy} onClick={() => void go(() => act(run, 'open', { task: id }))}>{t('openFolder')}</button><p className="help">{t('worktreeHelp')}</p></>}
      {error && <Problem error={error} />}
    </section>
  )
}

function Changes({ run, id, task }: { run: string; id: string; task: TaskState }) {
  const { value, error, reload } = useLoad(() => api<{ text: string; cut: boolean }>(`/api/runs/${run}/diff/${id}`), `${run}/${id}/${task.attempts}/${task.status}`)
  const files = useMemo(() => parseDiff(value?.text ?? ''), [value])
  return (
    <section>
      <h2>{t('changes')}</h2>
      {error ? <Problem error={error} retry={reload} /> : !value ? <p role="status">{t('loading')}</p> : files.length === 0 ? <p className="dim">{t('noChanges')}</p> : files.map((f) => (
        <details key={f.name} className="diff" open={files.length <= 6}>
          <summary><code>{f.name}</code> <span className="dim">{t('lines', { a: f.added, b: f.removed })}</span></summary>
          <pre tabIndex={0} aria-label={f.name}>{f.lines.map((l, i) => <span key={i} className={l.kind}>{l.text}{'\n'}</span>)}</pre>
        </details>
      ))}
      {value?.cut && <p>{t('cut')} <Copy text={`git diff ${task.startSha?.slice(0, 10)}..${task.branch}`} /></p>}
    </section>
  )
}
