import { useState, type FormEvent, type ReactNode } from 'react'
import type { Ending } from '../core/finish.ts'
import type { RunState } from '../core/state.ts'
import { api } from './api.ts'
import { plural, t } from './i18n.ts'
import { Problem, useAction, useLoad } from './parts.tsx'

/** What to do with the work when a run ends. The first way that is not done yet is the suggested one. */
export function Finish({ state }: { state: RunState }) {
  const path = `/api/runs/${state.id}/finish`
  const { value, error, reload } = useLoad(() => api<Ending>(path), `${state.id} ${Object.values(state.tasks).map((x) => x.status).join()}`)
  const [last, setLast] = useState<Ending>()
  if (value && value !== last) setLast(value)
  const [writing, setWriting] = useState(false)
  const [sent, setSent] = useState<{ url?: string }>()
  const [doing, setDoing] = useState('')
  const action = useAction()
  const go = (name: string, body = {}) => {
    setDoing(name)
    return action.run(async () => { const reply = await api<{ url?: string }>(path, { action: name, ...body }); if (name === 'pr') { setSent(reply); setWriting(false) } reload() })
  }
  const end = value ?? last
  if (error) return <Problem error={error} retry={reload} />
  if (!end) return null
  const { target, merged, remote, tasks } = end
  const { busy } = action
  const label = (name: string, text: string) => (busy && doing === name ? t('joining') : text)
  const pr = end.pr ?? sent?.url
  const real = Boolean(end.pr)
  return (
    <section className="finish" aria-label={t('whatNow')}>
      <h2>{t('whatNow')}</h2>
      {tasks.length < end.total && <p className="dim">{plural(tasks.length, 'someLeft1', 'someLeft')}</p>}
      {action.error && <Problem error={action.error} />}
      <ul className="ways">
        <Way title={t('mergeInto', { branch: target })} text={merged ? t('mergedIn', { branch: target }) : t('mergeText')} done={merged}>
          {!merged && <button type="button" className="primary" disabled={busy} onClick={() => void go('merge')}>{label('merge', t('mergeShort'))}</button>}
        </Way>
        <Way title={t('nextStep')} text={t(merged ? 'nextStepText' : 'nextStepFirst')}><a className="button" href="#/architect">{t('architect')}</a></Way>
        {remote && <Way title={t(remote.github ? 'openPr' : 'sendBranch')} done={real || Boolean(sent && !remote.github)}
          text={sent && !real ? t(remote.github ? 'finishPrText' : 'branchSent') : t(remote.github ? 'openPrText' : 'sendBranchText', { branch: remote.branch, name: remote.name, main: remote.main })}>
          {pr ? <a className="button" href={pr} target="_blank" rel="noreferrer">{t(real ? 'seePr' : 'finishPr')}</a>
            : remote.github ? !writing && <button type="button" disabled={busy} onClick={() => setWriting(true)}>{t('openPr')}</button>
            : !sent && <button type="button" disabled={busy} onClick={() => void go('pr', { plans: true })}>{label('pr', t('sendBranch'))}</button>}
        </Way>}
        {merged && end.folders > 0 && <Way title={t('cleanFolders')} text={t('cleanText')}><button type="button" disabled={busy} onClick={() => void go('clean')}>{t('remove')}</button></Way>}
        {merged && end.plans.length > 0 && <Way title={t('dropPlans')} text={t('dropPlansText', { folders: end.plans.join(', '), branch: target })}><button type="button" disabled={busy} onClick={() => void go('plans')}>{t('remove')}</button></Way>}
      </ul>
      {writing && <PrForm state={state} plans={end.plans} titles={tasks} busy={busy} send={(text) => void go('pr', text)} close={() => setWriting(false)} label={label('pr', t('prSend'))} />}
    </section>
  )
}

const Way = ({ title, text, done, children }: { title: string; text: string; done?: boolean; children?: ReactNode }) => (
  <li><div><strong className={done ? 'good' : undefined}>{done && '✓ '}{title}</strong><span className="dim">{text}</span></div>{children}</li>
)

function PrForm({ state, plans, titles, busy, send, close, label }: { state: RunState; plans: string[]; titles: string[]; busy: boolean; send: (text: { title: string; body: string; plans: boolean }) => void; close: () => void; label: string }) {
  const [title, setTitle] = useState(() => { const all = titles.join(', '); return all.length > 100 ? `${all.slice(0, 99)}…` : all })
  const [body, setBody] = useState(() => {
    const proofs = state.definitions.filter((d) => state.tasks[d.id]!.status === 'verified').flatMap((d) => d.acceptance.flatMap((c) => (c.proves?.length ? c.proves : [c.name])))
    const list = (items: string[]) => items.map((x) => `- ${x}`).join('\n')
    return `## ${t('prWhat')}\n${list(titles)}\n\n## ${t('prProof')}\n${list([...new Set(proofs)])}\n`
  })
  const [without, setWithout] = useState(true)
  const submit = (event: FormEvent) => { event.preventDefault(); send({ title, body, plans: !without }) }
  return (
    <form className="pr" onSubmit={submit}>
      <label>{t('prTitle')}<input type="text" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>{t('prBody')}<textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} /></label>
      {plans.length > 0 && <label className="inline"><input type="checkbox" checked={without} onChange={(e) => setWithout(e.target.checked)} />{t('leavePlans', { folders: plans.join(', ') })}</label>}
      <div className="row"><button type="submit" className="primary" disabled={busy}>{label}</button><button type="button" disabled={busy} onClick={close}>{t('cancelEdit')}</button></div>
    </form>
  )
}
