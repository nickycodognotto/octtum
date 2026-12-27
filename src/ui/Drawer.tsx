import { useEffect, useRef, useState } from 'react'
import { t } from './i18n.ts'
import { State } from './parts.tsx'
import type { RunView } from './store.ts'
import { Changes, Criteria, Steer, Story, Why, Work } from './TaskPage.tsx'
import { lookOf, type Phase } from './view.ts'

const CLOSING_MS = 340

/** One task beside the canvas: what is happening in it, and what the person can do about it. */
export function Drawer({ view, phase, live, id }: { view: RunView; phase: Phase; live: boolean; id?: string }) {
  const state = view.state!
  // What was open stays on the screen while the drawer slides away.
  const [kept, setKept] = useState(id)
  useEffect(() => {
    if (id) return setKept(id)
    const timer = setTimeout(() => setKept(undefined), CLOSING_MS)
    return () => clearTimeout(timer)
  }, [id])
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (id) title.current?.focus({ preventScroll: true }) }, [id])
  const close = () => {
    location.hash = `#/run/${state.id}`
    document.querySelector<HTMLElement>(`.block a[href$="/look/${id}"], a.block[href$="/look/${id}"]`)?.focus({ preventScroll: true })
  }
  // Heard anywhere: a button that did its work leaves the page, and the focus with it.
  useEffect(() => {
    if (!id) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  const shown = id ?? kept
  const task = shown ? state.tasks[shown] : undefined
  const definition = state.definitions.find((d) => d.id === shown)
  if (!shown || !task || !definition) return null
  const recording = !live
  return (
    <aside className={`drawer${id ? '' : ' closing'}`} aria-label={t('details')} inert={!id}>
      <div className="inside" key={shown}>
        <header>
          <div><h2 ref={title} tabIndex={-1}>{task.title}</h2><State look={lookOf(state, task, phase)} /></div>
          <button type="button" className="small" onClick={close}>{t('close')}</button>
        </header>
        <Why view={view} id={shown} recording={recording} />
        <Steer view={view} id={shown} recording={recording} />
        <section><Story view={view} id={shown} recording={recording} /></section>
        <section><Criteria task={task} definition={definition} /></section>
        {live && task.startSha && <Work run={state.id} id={shown} task={task} />}
        {live && task.startSha && <Changes run={state.id} id={shown} task={task} folded />}
        <p><a href={`#/run/${state.id}/task/${shown}`}>{t('fullPage')}</a></p>
      </div>
    </aside>
  )
}
