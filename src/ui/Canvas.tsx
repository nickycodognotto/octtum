import { Background, BaseEdge, Controls, Handle, Position, ReactFlow, useReactFlow, ReactFlowProvider, type Edge, type EdgeProps, type Node, type NodeHandle, type NodeProps } from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { LoggedEvent, RunState, TaskState } from '../core/state.ts'
import { wirePath, wiresTo, type Placed } from './around.ts'
import { Drawer } from './Drawer.tsx'
import { t, useLang } from './i18n.ts'
import { Octopus } from './Octopus.tsx'
import { State } from './parts.tsx'
import type { RunView } from './store.ts'
import { aiOf, duration, lookOf, placeBlocks, shownLines, whyOf, type Ai, type Look, type Phase, type Shown, viewOf } from './view.ts'

type Data = { href: string; title: string; look: Look; ai?: Ai; role: 'dev' | 'reviewer'; lines: Shown; note: string; why?: string; picked: boolean }
type Block = Node<Data, 'chat' | 'small'> | Node<{ live: boolean; busy: boolean }, 'octopus'>
const In = () => <Handle type="target" position={Position.Left} isConnectable={false} />
const Out = () => <Handle type="source" position={Position.Right} isConnectable={false} />

export const AiMark = ({ ai }: { ai: Ai }) => <span className={`ai ${ai.family}`} aria-hidden="true">{ai.name.slice(0, 1).toUpperCase()}</span>

/** A task with somebody working on it, or waiting for a person, is an open chat. */
function Chat({ data: d }: NodeProps<Node<Data, 'chat'>>) {
  const needs = d.look.label === 'stNeeds'
  return (
    <article className={`block talk-block${needs ? ' needs-you' : ''}${d.picked ? ' picked' : ''}`}>
      <In />
      <header>
        <div className="what"><a href={d.href}>{d.title}</a><State look={d.role === 'reviewer' && d.look.tone === 'busy' ? { ...d.look, label: 'stReviewing' } : d.look} /></div>
        {d.ai && <><div className="who"><strong>{d.ai.name}</strong><span>{d.ai.detail}</span></div><AiMark ai={d.ai} /></>}
      </header>
      {d.why ? <p className="says">{d.why}</p> : d.lines.said && <p className="says">{d.lines.said}</p>}
      {!d.why && d.lines.did && <code className="did">{d.lines.did}</code>}
      {needs ? <a className="button attention" href={d.href}>{t('seeAndDecide')}<span className="hidden">: {d.title}</span></a>
        : d.look.tone === 'busy' && <p className="doing">{d.note}<i aria-hidden="true" /></p>}
      <Out />
    </article>
  )
}
const Small = ({ data: d }: NodeProps<Node<Data, 'small'>>) => (
  <a className={`block small-block${d.look.tone === 'good' ? '' : ' later'}${d.picked ? ' picked' : ''}`} href={d.href}><In /><strong>{d.title}</strong><State look={d.look} /><span className="dim">{d.note}</span><Out /></a>
)
const Start = ({ data }: NodeProps<Node<{ live: boolean; busy: boolean }, 'octopus'>>) => (
  <div className="origin"><Octopus size={64} busy={data.busy} />{data.live ? <a href="#/architect">{t('architect')}</a> : <span>{t('architect')}</span>}<Out /></div>
)
const TYPES = { chat: Chat, small: Small, octopus: Start }
/** Around the octopus a wire can go any way, so its path is drawn here and not by React Flow. */
const Wire = ({ data, style }: EdgeProps<Edge<{ path: string }>>) => <BaseEdge path={data!.path} style={style} />
const WIRES = { wire: Wire }

/** Where the wires meet a block. Without this, React Flow measures the page after every change, and the wires vanish until it has. */
const ends = (width: number, height: number): NodeHandle[] => [
  { type: 'target', position: Position.Left, x: 0, y: height / 2, width: 1, height: 1 },
  { type: 'source', position: Position.Right, x: width - 1, y: height / 2, width: 1, height: 1 },
]

const EDGE = { done: 'var(--good)', busy: 'var(--good)', needs: 'var(--warn)', later: 'var(--edge)' }
const isOpen = (look: Look) => look.tone === 'busy' || look.label === 'stNeeds' || look.label === 'stInterrupted'

function noteOf(state: RunState, task: TaskState, look: Look, ai: Ai | undefined, role: Data['role']) {
  if (task.status === 'verified') return [ai?.name, duration(task.workMs)].filter(Boolean).join(', ')
  if (look.tone === 'busy') {
    if (task.status === 'verifying') return t('runningChecks')
    return ai ? t(role === 'reviewer' ? 'aiReviews' : 'aiWorks', { name: ai.name }) : ''
  }
  const waits = state.definitions.find((d) => d.id === task.id)!.dependsOn.filter((d) => state.tasks[d]!.status !== 'verified')
  return waits.length ? `${t('waitsFor')}: ${waits.map((d) => state.tasks[d]!.title).join(', ')}` : ''
}

/** The session that spoke last in each task: which AI it is, and whether it does the task or reviews it. */
function sessions(events: LoggedEvent[]) {
  const last = new Map<string, { model: string; role: Data['role'] }>()
  for (const e of events) if (e.task && e.type === 'agent' && e.data.kind === 'session') last.set(e.task, { model: e.data.model, role: e.data.role ?? 'dev' })
  return last
}

type Props = { view: RunView; phase: Phase; live: boolean; picked?: string }
function Flow({ view, phase, live, picked }: Props) {
  const lang = useLang()
  const state = view.state!
  const { setViewport } = useReactFlow()
  const moved = useRef(false)
  const looks = Object.fromEntries(state.definitions.map((d) => [d.id, lookOf(state, state.tasks[d.id]!, phase)]))
  const opened = state.definitions.filter((d) => isOpen(looks[d.id]!)).map((d) => d.id).join(' ')
  const places = useMemo(() => placeBlocks(state.definitions, new Set(opened.split(' ')), state.config.concurrency), [state.definitions, opened, state.config.concurrency])
  const last = sessions(view.events)
  // The view follows the blocks and the window until the person moves the canvas.
  const frame = useRef<HTMLDivElement>(null)
  const show = useCallback((duration: number) => {
    const box = frame.current?.getBoundingClientRect()
    if (box?.width) void setViewport(viewOf(picked && places.at.has(picked) ? { ...places, open: new Set([picked]) } : places, box), { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : duration })
  }, [places, picked, setViewport])
  useEffect(() => {
    if (!moved.current) show(250)
    const watch = new ResizeObserver(() => { if (!moved.current) show(0) })
    watch.observe(frame.current!)
    return () => watch.disconnect()
  }, [show])

  const nodes: Block[] = [{ id: ' start', type: 'octopus', position: places.start, width: 72, height: 92, handles: ends(72, 92).slice(1), focusable: false, data: { live, busy: phase === 'running' } }]
  const edges: Edge[] = []
  for (const d of state.definitions) {
    const [task, look, box] = [state.tasks[d.id]!, looks[d.id]!, places.at.get(d.id)!]
    const session = last.get(d.id)
    const role = session?.role ?? 'dev'
    const model = session?.model || (role === 'dev' ? state.config.harness.model : state.config.harness.reviewer?.model)
    const ai = session || isOpen(look) ? aiOf(model) : undefined
    nodes.push({
      id: d.id, type: isOpen(look) ? 'chat' : 'small', position: { x: box.x, y: box.y }, width: box.width, height: box.height, handles: ends(box.width, box.height), focusable: false,
      data: { href: `#/run/${state.id}/look/${d.id}`, picked: picked === d.id, title: d.title, look, ai, role, lines: isOpen(look) ? shownLines(view.events, d.id) : {}, note: noteOf(state, task, look, ai, role), why: whyOf(state, task).text },
    })
    const kind = task.status === 'verified' ? 'done' : look.label === 'stNeeds' ? 'needs' : look.tone === 'busy' ? 'busy' : 'later'
    for (const dep of d.dependsOn.length ? wiresTo(d, places.base) : [' start']) {
      const from = dep === ' start' ? places.start.x + 72 : places.at.get(dep)!.x + places.at.get(dep)!.width
      const wire = dep !== ' start' && state.tasks[dep]!.status !== 'verified' ? 'later' : kind
      edges.push({
        id: `${dep}-${d.id}`, source: dep, target: d.id, focusable: false, animated: wire === 'busy', zIndex: wire === 'later' ? 0 : 1,
        // The wire turns in the gap right before its target.
        ...(box.way ? { type: 'wire', data: { path: wirePath(box as Placed, places.at.get(dep)) } } : { type: 'smoothstep', pathOptions: { borderRadius: 8, stepPosition: 1 - places.gap / 2 / (box.x - from) } }),
        style: { stroke: EDGE[wire], strokeWidth: 2, ...(wire === 'done' ? {} : { strokeDasharray: '6 6' }) },
      })
    }
  }
  return (
    <div className="frame" ref={frame}><ReactFlow key={lang} nodes={nodes} edges={edges} nodeTypes={TYPES} edgeTypes={WIRES} minZoom={0.25} maxZoom={1.5} className="dark"
      nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} zoomOnScroll={false} preventScrolling={false} onInit={() => show(0)} onMoveStart={(event) => { if (event) moved.current = true }} aria-label={t('order')}>
      <Background color="#343a42" gap={24} size={1.4} />
      <Controls showInteractive={false} onFitView={() => { moved.current = false; show(250) }} />
    </ReactFlow></div>
  )
}

/** Every task of a run and what waits for what, with the details of one of them on the right. The table below has the same information as text. */
export const Canvas = (props: Props) => <ReactFlowProvider><section className="canvas" aria-label={t('order')}><Flow {...props} /><Drawer {...props} id={props.picked} /></section></ReactFlowProvider>
