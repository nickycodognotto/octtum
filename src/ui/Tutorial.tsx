import { desktop } from './api.ts'
import { t, type Key } from './i18n.ts'
import { Octopus } from './Octopus.tsx'

/** Each step names the real labels of the screens, so that this page never disagrees with them. */
const STEPS: { title: Key; text: Key; labels: Key[] }[] = [
  { title: 'tut1', text: 'tut1Text', labels: ['chooseFolder'] },
  { title: 'tut2', text: 'tut2Text', labels: ['specsReady', 'specsOther', 'specsNone'] },
  { title: 'tut3', text: 'tut3Text', labels: ['checkPlan', 'approve'] },
  { title: 'tut4', text: 'tut4Text', labels: ['next', 'beginShort'] },
  { title: 'tut5', text: 'tut5Text', labels: ['stNeeds', 'addDetails', 'holdTask'] },
  { title: 'tut6', text: 'tut6Text', labels: ['mergeShort', 'openPr'] },
]

export function Tutorial({ open }: { open: boolean }) {
  return (
    <main className="page">
      <div className="center"><Octopus size={128} busy /><h1>{t('tutorial')}</h1></div>
      <ol className="tutorial">{STEPS.map(({ title, text, labels }) => <li key={title}>
        <div><h2>{t(title)}</h2><p>{t(text)}</p><p className="row">{labels.map((l) => <span key={l} className="label">{t(l)}</span>)}</p></div>
      </li>)}</ol>
      <p className="row"><a className="button primary" href={open ? '#/' : desktop ? '#/projects' : '#/'}>{t(open ? 'goToProject' : 'projects')}</a></p>
    </main>
  )
}
