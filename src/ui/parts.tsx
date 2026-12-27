import { useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import type { AppInfo } from '../app/settings.ts'
import { api, ApiError } from './api.ts'
import { say, t, type Key } from './i18n.ts'
import type { Look } from './view.ts'

const PATHS: Record<Look['icon'], ReactNode> = {
  check: <path d="M3 8.5l3.2 3.2L13 4.8" />, cross: <path d="M4 4l8 8M12 4l-8 8" />, alert: <path d="M8 3v6M8 11.6v1.4" />,
  play: <path d="M5.5 3.5l6.5 4.5-6.5 4.5z" fill="currentColor" />, dash: <path d="M3.5 8h9" />, dots: <path d="M3 8h.01M8 8h.01M13 8h.01" />,
}
/** State is always a shape and a word; colour only repeats it. */
export const Icon = ({ look }: { look: Look }) => (
  <svg className={`icon ${look.tone}`} viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[look.icon]}</svg>
)
export const State = ({ look }: { look: Look }) => <span className="state"><Icon look={look} />{t(look.label)}</span>

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  const code = useRef<HTMLElement>(null)
  const copy = async () => {
    try { await navigator.clipboard.writeText(text) } catch { getSelection()?.selectAllChildren(code.current!); return }
    setDone(true)
    setTimeout(() => setDone(false), 1500)
  }
  return <span className="copy"><code ref={code}>{text}</code><button type="button" className="small" onClick={copy} aria-label={`${t('copy')}: ${text}`}><span aria-live="polite">{t(done ? 'copied' : 'copy')}</span></button></span>
}

export function Problem({ error, retry }: { error: Error; retry?: () => void }) {
  const problems = error instanceof ApiError ? error.problems : []
  return (
    <div className="notice bad" role="alert">
      <strong>{say(error.message)}</strong>
      {problems.length > 0 && <ul>{problems.map((p) => <li key={p}>{say(p)}</li>)}</ul>}
      {retry && <button type="button" onClick={retry}>{t('tryAgain')}</button>}
    </div>
  )
}

/** Loads once per key and offers to try again when it fails. */
export function useLoad<T>(load: () => Promise<T>, key: string) {
  const [result, setResult] = useState<{ key: string; value?: T; error?: Error }>()
  const [round, setRound] = useState(0)
  useEffect(() => {
    let current = true
    load().then((value) => current && setResult({ key, value }), (error: Error) => current && setResult({ key, error }))
    return () => { current = false }
  }, [key, round])
  const fresh = result?.key === key ? result : undefined
  return { value: fresh?.value, error: fresh?.error, reload: () => setRound((n) => n + 1) }
}

const FORGOTTEN = 'octtum-forgotten'
/** The app and its projects. Asks again when `moment` changes, and every list on the screen follows when a project is removed. */
export function useApp(moment: string, wanted = true) {
  const { value, reload } = useLoad(() => (wanted ? api<AppInfo>('/api/app') : Promise.resolve(undefined)), `app ${wanted}`)
  const first = useRef(true)
  useEffect(() => {
    if (!first.current) reload()
    first.current = false
  }, [moment])
  useEffect(() => {
    addEventListener(FORGOTTEN, reload)
    return () => removeEventListener(FORGOTTEN, reload)
  }, [])
  return value
}
export async function forgetProject(path: string) {
  await api('/api/app/forget', { path })
  dispatchEvent(new Event(FORGOTTEN))
}

/** Changes the screen and lets what has a name travel from the old place to the new one. */
export function morph(change: () => void) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return change()
  const { ready, finished } = document.startViewTransition(() => flushSync(change))
  for (const p of [ready, finished]) p.catch(() => {}) // Skipped when the window is hidden; the change happens anyway.
}

/** Runs one action at a time and keeps its error for the screen. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Error>()
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return false
    setBusy(true)
    setError(undefined)
    try {
      await work()
      return true
    } catch (e) {
      setError(e as Error)
      return false
    } finally { setBusy(false) }
  }
  return { busy, error, run }
}

export function Confirm({ title, text, yes, no, onYes, trigger }: { title: Key; text: Key; yes: Key; no: Key; onYes: () => void; trigger: Key }) {
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()}>{t(trigger)}</button>
      <dialog ref={dialog} aria-label={t(title)}>
        <h2>{t(title)}</h2>
        <p>{t(text)}</p>
        <div className="row end">
          <button type="button" autoFocus onClick={() => dialog.current?.close()}>{t(no)}</button>
          <button type="button" className="danger" onClick={() => { dialog.current?.close(); onYes() }}>{t(yes)}</button>
        </div>
      </dialog>
    </>
  )
}
