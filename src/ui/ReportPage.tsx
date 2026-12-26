import type { RunState } from '../core/state.ts'
import { api, desktop, type Report } from './api.ts'
import { say, t, useLang } from './i18n.ts'
import { Copy, Problem, useLoad } from './parts.tsx'
import { runDate } from './view.ts'

export function ReportPage({ state, recorded, recording }: { state: RunState; recorded?: Report; recording: boolean }) {
  const lang = useLang()
  const finished = state.status === 'finished'
  const { value, error, reload } = useLoad<Report | undefined>(async () => (recording ? recorded : state.comparison ? api<Report>(`/api/runs/${state.id}/report`) : undefined), `${state.id}/${finished}`)
  if (error) return <main className="page"><h1>{t('report')}</h1><Problem error={error} retry={reload} /></main>
  if (!state.comparison) return <main className="page"><h1>{t('report')}</h1><p>{t('reportEmpty')}</p><a className="button primary" href={`#/run/${state.id}`}>{t('back')}</a></main>
  if (!value) return <main className="page"><p role="status">{t('loading')}</p></main>
  return (
    <main className="page wide">
      <h1>{state.comparison.question ?? state.comparison.name}</h1>
      <p className="dim">{state.comparison.name}, {runDate(state.id)}</p>
      {!finished && !recording && <p className="notice warn">{t('reportPartial')}</p>}
      {value[lang].map((s) => (
        <section key={s.title}>
          <h2>{s.title}</h2>
          {s.table && <div className="scroll" tabIndex={0} role="region" aria-label={s.title}><table className="report">
            <thead><tr>{s.table.head.map((h, i) => (h ? <th scope="col" key={i}>{h}</th> : <td key={i} />))}</tr></thead>
            <tbody>{s.table.rows.map((row, i) => <tr key={i}>{row.map((c, j) => (j === 0 ? <th scope="row" key={j}>{c}</th> : <td key={j}>{c}{s.table!.bars?.[i] && <span className="meter" style={{ width: `${(s.table!.bars[i]![j - 1] ?? 0) * 100}%` }} />}</td>))}</tr>)}</tbody>
          </table></div>}
          {s.text && (s.text.length > 1 ? <ul>{s.text.map((x) => <li key={x}>{x}</li>)}</ul> : <p>{s.text[0]}</p>)}
          {s.failures?.map((f) => <details key={f.title}><summary>{f.title}</summary><p>{say(f.reason)}</p>{f.excerpt && <pre tabIndex={0}>{f.excerpt}</pre>}</details>)}
        </section>
      ))}
      {!recording && !desktop && <p>{t('reportFile')} <Copy text={`octtum report ${state.id} --out report`} /></p>}
    </main>
  )
}
