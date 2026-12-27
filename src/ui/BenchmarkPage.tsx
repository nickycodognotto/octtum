import type { BenchRun, Benchmark, Part, Stage } from '../core/benchmark.ts'
import { api } from './api.ts'
import { t, type Key } from './i18n.ts'
import { Problem, useLoad } from './parts.tsx'
import { compact, duration, money, runDate } from './view.ts'

const STAGES: [Stage, Key][] = [['architect', 'stArchitect'], ['make', 'stMake'], ['review', 'stReview'], ['fix', 'stFix'], ['pull', 'stPull']]
const tokensOf = (parts: Part[]) => parts.reduce((n, { usage: u }) => n + u.input + u.output + u.cacheRead + u.cacheWrite, 0)
/** Unknown when one of the pieces did not say, because half of a cost would mislead. */
const costOf = (parts: Part[]) => (parts.length && parts.every((p) => p.costUsd !== undefined) ? parts.reduce((n, p) => n + p.costUsd!, 0) : undefined)
const timeOf = (parts: Part[]) => parts.reduce((n, p) => n + p.ms, 0)
const dollars = (n?: number) => (n === undefined ? t('benchUnknown') : money(n))
const percent = (n: number) => `${Math.round(n * 100)}%`

/** What each run used, what weighed the most in it, and how two runs compare. */
export function BenchmarkPage({ run, other }: { run?: string; other: string }) {
  const { value, error, reload } = useLoad(() => api<Benchmark>('/api/benchmark'), 'benchmark')
  if (error) return <main className="page"><h1>{t('benchmark')}</h1><Problem error={error} retry={reload} /></main>
  if (!value) return <main className="page"><p role="status">{t('loading')}</p></main>
  const { runs, earlier } = value
  const one = runs.find((r) => r.id === run) ?? runs[0]
  if (!one) return <main className="page"><h1>{t('benchmark')}</h1><p>{t('benchEmpty')}</p></main>
  const two = runs.find((r) => r.id === other && r !== one)
  const top = Math.max(...runs.map((r) => costOf(r.parts) ?? 0))
  return (
    <main className="page wide">
      <h1>{t('benchmark')}</h1>
      <section>
        <h2>{one.title}</h2>
        <p className="dim">{runDate(one.id)} · <a href={`#/run/${one.id}${one.comparison ? '/report' : ''}`}>{t(one.comparison ? 'report' : 'navRun')}</a></p>
        <Facts run={one} />
        <p className="dim">{t('costNote')}</p>
      </section>
      <Weights title="benchStages" first="benchStage" parts={one.parts} rows={STAGES.map(([id, key]) => ({ name: t(key), parts: one.parts.filter((p) => p.stage === id) })).filter((r) => r.parts.length)}
        note={!one.comparison && !one.parts.some((p) => p.stage === 'architect') ? t('benchNoArchitect') : undefined} />
      <Weights title="benchTasks" first="task" parts={one.parts.filter((p) => p.task)} rows={one.tasks.map((x) => ({ name: x.title, parts: one.parts.filter((p) => p.task === x.id) }))} />
      {runs.length > 1 && <section>
        <h2>{t('benchCompare')}</h2>
        <label className="narrow"><span className="hidden">{t('benchCompare')}</span><select value={two?.id ?? ''} onChange={(e) => { location.hash = `#/benchmark/${one.id}${e.target.value && `?with=${e.target.value}`}` }}>
          <option value="">{t('benchNobody')}</option>
          {runs.filter((r) => r !== one).map((r) => <option key={r.id} value={r.id}>{runDate(r.id)} · {r.title.slice(0, 70)}</option>)}
        </select></label>
        {two && <Compared one={one} two={two} />}
      </section>}
      <section>
        <h2>{t('benchRuns')}</h2>
        <div className="scroll" tabIndex={0} role="region" aria-label={t('benchRuns')}><table className="report bench">
          <thead><tr><th scope="col">{t('navRun')}</th><th scope="col">{t('benchPassed')}</th><th scope="col">{t('benchTime')}</th><th scope="col">{t('benchTokens')}</th><th scope="col">{t('benchCost')}</th></tr></thead>
          <tbody>{runs.map((r) => {
            const cost = costOf(r.parts)
            return <tr key={r.id} aria-current={r === one ? 'true' : undefined}>
              <th scope="row"><a href={`#/benchmark/${r.id}`}>{r.title}</a><div className="dim">{runDate(r.id)}</div></th>
              <td>{passed(r)}</td><td>{duration(r.elapsedMs)}</td><td>{compact(tokensOf(r.parts))}</td>
              <td>{dollars(cost)}{cost !== undefined && top > 0 && <span className="meter" style={{ width: percent(cost / top) }} />}</td>
            </tr>
          })}</tbody>
        </table></div>
        {earlier !== undefined && <p className="dim">{t('benchEarlier', { cost: money(earlier) })}</p>}
      </section>
    </main>
  )
}

const count = (r: BenchRun, what: 'passed' | 'first') => r.tasks.filter((x) => x[what]).length
const passed = (r: BenchRun) => t('ofTasks', { done: count(r, 'passed'), total: r.tasks.length })

function Facts({ run }: { run: BenchRun }) {
  const { estimate, parts } = run
  // The forecast is only about the tasks, so it is set beside what the tasks used.
  const tasks = costOf(parts.filter((p) => p.task))
  const facts: [Key, string, string?][] = [
    ['benchCost', dollars(costOf(parts))], ['benchTokens', compact(tokensOf(parts))], ['benchTime', duration(run.elapsedMs)],
    ['benchPassed', `${count(run, 'passed')}/${run.tasks.length}`, `${t('benchFirst')}: ${count(run, 'first')}`],
  ]
  return (
    <dl className="facts">
      {facts.map(([key, value, more]) => <div key={key}><dt>{t(key)}</dt><dd><strong>{value}</strong>{more && <span className="dim">{more}</span>}</dd></div>)}
      {!run.comparison && <div><dt>{t('benchBefore')}</dt><dd>{estimate ? <><strong>{money(estimate.from)} – {money(estimate.to)}</strong><span className="dim">{t('stMake')} + {t('stReview')}: {dollars(tasks)}</span></> : <span className="dim">{t('benchNoEstimate')}</span>}</dd></div>}
    </dl>
  )
}

/** Cost says what weighs the most, because a token read from the cache is much cheaper. Without it, tokens do. */
function Weights({ title, first, parts, rows, note }: { title: Key; first: Key; parts: Part[]; rows: { name: string; parts: Part[] }[]; note?: string }) {
  const weigh = costOf(parts) ? (p: Part[]) => costOf(p) ?? 0 : tokensOf
  const all = weigh(parts) || 1
  if (!parts.length) return null
  return (
    <section>
      <h2>{t(title)}</h2>
      <div className="scroll" tabIndex={0} role="region" aria-label={t(title)}><table className="report bench">
        <thead><tr><th scope="col">{t(first)}</th><th scope="col">{t('benchShare')}</th><th scope="col">{t('benchCost')}</th><th scope="col">{t('benchTokens')}</th><th scope="col">{t('benchTime')}</th></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>
          <th scope="row">{r.name}</th><td className="weight">{percent(weigh(r.parts) / all)}<span className="meter" style={{ width: percent(weigh(r.parts) / all) }} /></td>
          <td>{dollars(costOf(r.parts))}</td><td>{compact(tokensOf(r.parts))}</td><td>{duration(timeOf(r.parts))}</td>
        </tr>)}</tbody>
      </table></div>
      {note && <p className="dim">{note}</p>}
    </section>
  )
}

function Compared({ one, two }: { one: BenchRun; two: BenchRun }) {
  const cost = [one, two].map((r) => costOf(r.parts))
  const each = [one, two].map((r) => { const c = costOf(r.parts.filter((p) => p.task)); return c !== undefined && count(r, 'passed') ? c / count(r, 'passed') : undefined })
  const rate = (r: BenchRun, what: 'passed' | 'first') => (r.tasks.length ? count(r, what) / r.tasks.length : 0)
  const rows: [Key, (number | undefined)[], (n?: number) => string, boolean?][] = [
    ['benchCost', cost, dollars], ['benchPerTask', each, dollars], ['benchTokens', [one, two].map((r) => tokensOf(r.parts)), (n) => compact(n!)], ['benchTime', [one, two].map((r) => r.elapsedMs), (n) => duration(n!)],
    ['benchPassed', [one, two].map((r) => rate(r, 'passed')), (n) => percent(n!), true], ['benchFirst', [one, two].map((r) => rate(r, 'first')), (n) => percent(n!), true],
  ]
  const change = (a?: number, b?: number, points?: boolean) => {
    if (a === undefined || b === undefined || (!points && !b)) return '–'
    const n = Math.round((points ? a - b : a / b - 1) * 100)
    return n ? `${n > 0 ? '+' : '−'}${Math.abs(n)}${points ? ' p.p.' : '%'}` : '='
  }
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label={t('benchCompare')}><table className="report bench">
      <thead><tr><td /><th scope="col">{t('benchThis')}</th><th scope="col">{runDate(two.id)}</th><th scope="col">{t('benchDifference')}</th></tr></thead>
      <tbody>{rows.map(([key, [a, b], show, points]) => <tr key={key}><th scope="row">{t(key)}</th><td>{show(a)}</td><td>{show(b)}</td><td>{change(a, b, points)}</td></tr>)}</tbody>
    </table></div>
  )
}
