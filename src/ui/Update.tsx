import { useEffect, useState, type ReactNode } from 'react'
import type { Update } from '../app/updates.ts'
import { api, desktop } from './api.ts'
import { t, type Key } from './i18n.ts'
import { Problem, useAction } from './parts.tsx'

function useUpdate() {
  const [value, setValue] = useState<Update>()
  useEffect(() => {
    if (!desktop) return
    const stop = desktop.onUpdate(setValue)
    void api<Update>('/api/app/update').then(setValue, () => {})
    return stop
  }, [])
  return value
}
const pending = (u?: Update) => u?.state === 'ready' || u?.state === 'available'

function Take({ update }: { update: Update }) {
  const { busy, error, run } = useAction()
  return <>
    <button type="button" className="primary" disabled={busy} onClick={() => void run(() => api('/api/app/update/take', {}))}>{t(update.state === 'ready' ? 'updateRestart' : 'updateDownload')}</button>
    {error && <Problem error={error} />}
  </>
}

/** Appears in the side bar only when there is something to do. Folded, the bar has room for an icon, which leads to the settings. */
export function UpdateNotice({ small, icon }: { small: boolean; icon: ReactNode }) {
  const update = useUpdate()
  if (!update || !pending(update)) return null
  if (small) {
    const says = t(update.state === 'ready' ? 'updateReady' : 'updateAvailable', { n: update.version! })
    return <a className="new-version" href="#/settings" title={says} aria-label={says}>{icon}</a>
  }
  return <div className="update" role="status"><strong>{t(update.state === 'ready' ? 'updateReady' : 'updateAvailable', { n: update.version! })}</strong><Take update={update} /></div>
}

const SAYS: Partial<Record<Update['state'], Key>> = { checking: 'updateChecking', current: 'updateCurrent', downloading: 'updateDownloading', ready: 'updateReady', available: 'updateAvailable', failed: 'updateFailed' }

export function Updates({ version, wanted }: { version: string; wanted: boolean }) {
  const update = useUpdate()
  const [on, setOn] = useState(wanted)
  const { error, run } = useAction()
  const says = update && SAYS[update.state]
  return (
    <section>
      <h2>{t('updates')}</h2>
      <p>{t('version', { n: version })}{says && <span role="status"> · {t(says, { n: update.version ?? '' })}</span>}</p>
      {update && pending(update) ? <Take update={update} /> : <button type="button" disabled={update?.state === 'checking' || update?.state === 'downloading'} onClick={() => void run(() => api('/api/app/update/look', {}))}>{t('updateLook')}</button>}
      {update?.state === 'available' && <p className="dim">{t('updateByHand')}</p>}
      <label className="check"><input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); void run(() => api('/api/app/settings', { updates: e.target.checked })) }} /> {t(update?.alone ? 'updateAlone' : 'updateTell')}</label>
      <p className="dim">{t('updatePrivate')}</p>
      {error && <Problem error={error} />}
    </section>
  )
}
