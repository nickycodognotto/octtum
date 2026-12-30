import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import mark from '../../assets/icon/mark-24.svg'
import { api, desktop } from './api.ts'
import { setLang, t, useLang } from './i18n.ts'
import { Problem, useAction, useApp } from './parts.tsx'
import { ProjectMenu, type Picked } from './ProjectMenu.tsx'
import { UpdateNotice } from './Update.tsx'
import { enterProject } from './view.ts'

const PATHS = {
  open: 'M6 3.5L10.5 8L6 12.5', download: 'M8 2.5v7.5M4.5 7L8 10.500L11.5 7M3 13.500h10',
  side: 'M2.5 3h11v10h-11zM6.5 3v10', plus: 'M8 3v10M3 8h10', home: 'M2.5 7.5L8 3l5.5 4.5M4 6.5V13h8V6.5', chat: 'M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z',
  run: 'M2 6h4v4H2zM10 2.5h3.5V6H10zM10 10h3.5v3.5H10zM6 8h2M8 4.2V12M8 4.2h2M8 12h2', report: 'M3 13.5h10M4.5 11V7M8 11V3M11.5 11V5.5',
  book: 'M8 4.5C6.5 3.4 4.5 3 2.5 3v9c2 0 4 .4 5.5 1.5C9.500 12.400 11.500 12 13.500 12V3c-2 0-4 .4-5.500 1.500zM8 4.500v9', settings: 'M2.500 5h7M12.500 5h1M2.500 11h1M6.500 11h7M11 3.400v3.200M5 9.400v3.200',
}
const Glyph = ({ name }: { name: keyof typeof PATHS }) => <svg className="glyph" viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
const Letter = ({ of }: { of: string }) => <span className="letter" aria-hidden="true">{of.slice(0, 1)}</span>
const FOLDED = 'octtum-folded'
const CLOSED = 'octtum-closed-project'
const Arrow = ({ open }: { open: boolean }) => <span className={`arrow${open ? ' open' : ''}`}><Glyph name="open" /></span>
const [HOVER_MS, LEAVE_MS] = [400, 250]
const NARROW = '(max-width: 700px)'

/** The bar on the left. Folded, it keeps the icons, and the names stay for screen readers. Resting the mouse on it shows it whole over the page. */
export function Side({ project: named, page, run, needs = 0, comparison, reload }: { project?: string; page: string; run?: string; needs?: number; comparison?: boolean; reload?: () => void }) {
  const lang = useLang()
  const [chosen, setChosen] = useState(() => localStorage.getItem(FOLDED) === '1')
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches)
  const [peek, setPeek] = useState(false)
  const timer = useRef<number>(undefined)
  useEffect(() => {
    const media = matchMedia(NARROW)
    const change = () => setNarrow(media.matches)
    media.addEventListener('change', change)
    return () => { media.removeEventListener('change', change); clearTimeout(timer.current) }
  }, [])
  const folded = chosen || narrow
  const small = folded && !peek
  const later = (value: boolean, ms: number) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => setPeek(value), ms) }
  const live = named !== undefined
  const app = useApp(`${named} ${page}`, live && Boolean(desktop))
  const project = app?.open === '' ? '' : named // The app knows at once that a project was removed; the page takes a moment.
  // Only the open project has screens. Going to another one always shows them.
  const [closed, setClosed] = useState(() => localStorage.getItem(CLOSED) ?? '')
  const close = (name: string) => { localStorage.setItem(CLOSED, name); setClosed(name) }
  const shown = !project || closed !== project
  const [picked, setPicked] = useState<Picked>()
  const pick = (path: string | undefined, name: string) => (event: MouseEvent<HTMLElement>) => {
    if (!path) return
    event.preventDefault()
    setPicked({ path, name, x: event.clientX, y: event.clientY, from: event.currentTarget })
  }
  const { busy, error, run: act } = useAction()
  const fold = () => {
    clearTimeout(timer.current)
    if (narrow) return setPeek(!peek) // A small window has no room for the whole bar beside the page.
    setPeek(false)
    localStorage.setItem(FOLDED, folded ? '0' : '1')
    setChosen(!folded)
  }
  const open = (folder: string) => act(async () => { await api('/api/project', { folder }); close(''); location.hash = await enterProject(); reload?.() })
  const link = (href: string, id: string, text: string, glyph: ReactNode, extra?: ReactNode) => <a href={href} title={small ? text : undefined} aria-current={page === id ? 'page' : undefined}>{glyph}<span className="name">{text}</span>{extra}</a>
  const badge = needs > 0 && <span className="warn badge"><span aria-hidden="true">! {needs}</span><span className="hidden">, {t('stNeeds')}: {needs}</span></span>
  const screens = <div className="screens">
    {live && link('#/', 'start', t('start'), <Glyph name="home" />)}
    {live && link('#/architect', 'architect', t('architect'), <Glyph name="chat" />)}
    {run && link(`#/run/${run}`, 'monitor', t('navRun'), <Glyph name="run" />, badge)}
    {live && link('#/benchmark', 'benchmark', t('benchmark'), <Glyph name="report" />)}
    {run && comparison && link(`#/run/${run}/report`, 'report', t('report'), <Glyph name="report" />)}
  </div>
  const others = (app?.recent ?? []).filter((r) => !r.missing && r.path !== app?.open)
  return (
    <aside className={`side${folded ? ' folded' : ''}${peek ? ' peek' : ''}`} onMouseEnter={() => { if (folded) later(true, peek ? 0 : HOVER_MS) }} onMouseLeave={() => later(false, LEAVE_MS)}>
      <div className="sheet">
      <button type="button" className="fold" aria-expanded={!small} aria-label={t('sideBar')} title={t('sideBar')} onClick={fold}><Glyph name="side" /><span className="name brand"><img src={mark} width="24" height="24" alt="" />Octtum</span></button>
      <nav aria-label="Octtum">
        {live && desktop && link('#/projects', 'projects', t('newIdea'), <Glyph name="plus" />)}
        {project && <button type="button" className="current" aria-expanded={shown} title={small ? project : undefined} onClick={() => close(shown ? project : '')} onContextMenu={pick(app?.open, project)}><Letter of={project} /><span className="name">{project}</span>{!shown && badge}<Arrow open={shown} /></button>}
        {(project || !live) && shown && screens}
        {others.map((r) => <button key={r.path} type="button" disabled={busy} title={r.path} onClick={() => void open(r.path)} onContextMenu={pick(r.path, r.name)}><Letter of={r.name} /><span className="name">{r.name}</span><Arrow open={false} /></button>)}
      </nav>
      {error && <Problem error={error} />}
      <div className="low">
        {live && desktop && <UpdateNotice small={small} icon={<Glyph name="download" />} />}
        {live && link('#/tutorial', 'tutorial', t('tutorial'), <Glyph name="book" />)}
        {live && desktop ? link('#/settings', 'settings', t('settings'), <Glyph name="settings" />)
          : <button type="button" lang={lang === 'pt' ? 'en' : 'pt-BR'} onClick={() => setLang(lang === 'pt' ? 'en' : 'pt')}><span className="letter" aria-hidden="true">{lang === 'pt' ? 'en' : 'pt'}</span><span className="name">{t('language')}</span></button>}
        {app && <p className="version"><span className="hidden">Octtum </span>{app.version}</p>}
      </div>
      </div>
      {picked && <ProjectMenu key={picked.path} picked={picked} close={() => setPicked(undefined)} removed={() => { if (picked.path === app?.open) location.hash = '#/projects'; reload?.() }} />}
    </aside>
  )
}
