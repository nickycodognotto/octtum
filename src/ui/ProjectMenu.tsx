import { useEffect, useRef } from 'react'
import { t } from './i18n.ts'
import { forgetProject, Problem, useAction } from './parts.tsx'

export type Picked = { path: string; name: string; x: number; y: number; from: HTMLElement }

/** What the right button of the mouse opens on a project of the side bar. */
export function ProjectMenu({ picked, close, removed }: { picked: Picked; close: () => void; removed: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const { busy, error, run } = useAction()
  useEffect(() => {
    const menu = box.current!
    // "manual": an automatic popover would close when the same right click is released.
    menu.showPopover()
    menu.querySelector('button')!.focus()
    const outside = (event: Event) => { if (!menu.contains(event.target as Node)) close() }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close()
      picked.from.focus()
    }
    addEventListener('pointerdown', outside, true)
    addEventListener('keydown', escape, true)
    addEventListener('resize', close)
    return () => {
      removeEventListener('pointerdown', outside, true)
      removeEventListener('keydown', escape, true)
      removeEventListener('resize', close)
    }
  }, [])
  const remove = () => run(async () => { await forgetProject(picked.path); close(); removed() })
  return (
    <div ref={box} popover="manual" role="group" aria-label={picked.name} className="menu" style={{ left: Math.min(picked.x, innerWidth - 290), top: Math.min(picked.y, innerHeight - 180) }}>
      <strong>{picked.name}</strong>
      <button type="button" disabled={busy} onClick={() => void remove()}>{t('removeFromList')}</button>
      <p>{t('removeKeeps')}</p>
      {error && <Problem error={error} />}
    </div>
  )
}
