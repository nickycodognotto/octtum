import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type Node, type NodeProps } from '@xyflow/react'
import { useMemo, type ReactNode } from 'react'
import type { RunState } from '../core/state.ts'
import { t, useLang } from './i18n.ts'
import { State } from './parts.tsx'
import { lookOf, placeTasks, type Look, type Phase } from './view.ts'

type TaskNode = Node<{ title: string; look?: Look; href?: string }, 'task'>
const Task = ({ data }: NodeProps<TaskNode>) => (
  <Box href={data.href} tone={data.look?.tone}>
    <Handle type="target" position={Position.Left} isConnectable={false} />
    <strong>{data.title}</strong>{data.look && <State look={data.look} />}
    <Handle type="source" position={Position.Right} isConnectable={false} />
  </Box>
)
const Box = ({ href, tone = 'idle', children }: { href?: string; tone?: string; children: ReactNode }) => (href ? <a className={`node ${tone}`} href={href}>{children}</a> : <div className={`node ${tone}`}>{children}</div>)
const TYPES = { task: Task }
const [WIDTH, COLUMN, ROW] = [220, 290, 92]

/** Shows the order of the tasks. The table above has the same information as text. */
export const Graph = ({ state, phase }: { state: RunState; phase: Phase }) => (
  <OrderGraph tasks={state.definitions} look={(id) => lookOf(state, state.tasks[id]!, phase)} href={(id) => `#/run/${state.id}/task/${id}`} />
)

type Item = { id: string; title: string; dependsOn: string[] }
/** The same picture for a run and for a plan, which has no states yet. */
export function OrderGraph({ tasks, look, href }: { tasks: Item[]; look?: (id: string) => Look; href?: (id: string) => string }) {
  const lang = useLang()
  const places = useMemo(() => placeTasks(tasks), [tasks])
  const height = (Math.max(...[...places.values()].map((p) => p.y)) + 1) * ROW
  const nodes: TaskNode[] = tasks.map((d) => ({
    id: d.id, type: 'task', position: { x: places.get(d.id)!.x * COLUMN, y: places.get(d.id)!.y * ROW }, width: WIDTH, focusable: false,
    data: { title: d.title, look: look?.(d.id), href: href?.(d.id) },
  }))
  const edges = useMemo(() => tasks.flatMap((d) => d.dependsOn.map((dep) => {
    // The arrow turns in the gap right before its target.
    const length = (places.get(d.id)!.x - places.get(dep)!.x) * COLUMN - WIDTH
    return {
    id: `${dep}-${d.id}`, source: dep, target: d.id, type: 'smoothstep', pathOptions: { stepPosition: 1 - (COLUMN - WIDTH) / 2 / length }, focusable: false, markerEnd: { type: MarkerType.ArrowClosed, color: '#959aa3', width: 18, height: 18 }, style: { stroke: '#7d838d' },
    }
  })), [tasks, places])
  return (
    <section>
      <h2>{t('order')}</h2>
      <p className="help">{t('orderHelp')}</p>
      <div className="graph" style={{ height: Math.min(520, height + 70) }}>
        <ReactFlow key={`${lang} ${tasks.map((x) => x.id)}`} nodes={nodes} edges={edges} nodeTypes={TYPES} fitView fitViewOptions={{ maxZoom: 1, padding: 0.12 }} minZoom={0.3} maxZoom={1.5} className="dark"
          nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} zoomOnScroll={false} preventScrolling={false} aria-label={t('order')}>
          <Background color="#1b1d21" gap={24} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </section>
  )
}
