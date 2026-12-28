import { useState } from 'react'
import type { AppInfo } from '../app/settings.ts'
import type { Status } from '../server/session.ts'
import { api } from './api.ts'
import { setLang, t, useLang, type Lang } from './i18n.ts'
import { Problem, useAction, useLoad } from './parts.tsx'
import { Connections } from './Connections.tsx'
import { GitHub } from './GitHub.tsx'
import { Checks } from './Start.tsx'
import { Updates } from './Update.tsx'

export function SettingsPage({ status, reload }: { status: Status; reload: () => void }) {
  const lang = useLang()
  const { value: app, error, reload: again } = useLoad(() => api<AppInfo>('/api/app'), 'app')
  const save = useAction()
  const [atOnce, setAtOnce] = useState<number>()
  if (error) return <main className="page"><h1>{t('settings')}</h1><Problem error={error} retry={again} /></main>
  if (!app) return <main className="page"><p role="status">{t('loading')}</p></main>
  const change = (n: number) => {
    setAtOnce(n)
    if (Number.isInteger(n) && n >= 1 && n <= 10) void save.run(() => api('/api/app/settings', { concurrency: n }))
  }
  return (
    <main className="page">
      <h1>{t('settings')}</h1>
      <div className="fields narrow">
        <label>{t('languageLabel')}
          <select value={lang} onChange={(e) => setLang(e.target.value as Lang)}><option value="en">English</option><option value="pt">Português</option></select>
        </label>
        <label>{t('atOnce')}<input type="number" min={1} max={10} step={1} value={(atOnce ?? app.concurrency) || ''} onChange={(e) => change(Number(e.target.value))} /></label>
      </div>
      {save.error && <Problem error={save.error} />}
      <Connections />
      <section>
        <h2>GitHub</h2>
        <GitHub />
      </section>
      <section>
        <h2>{t('programs')}</h2>
        <Checks status={status} all tools />
        <button type="button" onClick={reload}>{t('checkAgain')}</button>
      </section>
      <Updates version={app.version} wanted={app.updates} />
    </main>
  )
}
