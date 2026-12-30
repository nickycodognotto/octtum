import type { AgentEvent, Usage } from '../core/engines/engine-types.ts'
import type { CriterionResult, LoggedEvent, Role, RunState, TaskState } from '../core/state.ts'
import type { Control, Status } from '../server/session.ts'
import { api } from './api.ts'
import { placeAround, type Way } from './around.ts'
import { locale, say, t, type Key } from './i18n.ts'

export type Tone = 'good' | 'busy' | 'warn' | 'bad' | 'idle'
export type Look = { label: Key; tone: Tone; icon: 'check' | 'play' | 'alert' | 'cross' | 'dots' | 'dash' }
export type Phase = 'running' | 'paused' | 'finished' | 'interrupted'

export const PHASE: Record<Phase, Look> = {
  running: { label: 'phaseRunning', tone: 'busy', icon: 'play' },
  paused: { label: 'phasePaused', tone: 'warn', icon: 'dash' },
  finished: { label: 'phaseFinished', tone: 'good', icon: 'check' },
  interrupted: { label: 'phaseInterrupted', tone: 'warn', icon: 'dash' },
}
export const phaseOf = (status: RunState['status'], control: Control, recording = false): Phase => (status === 'finished' || recording || control !== 'idle' ? status : 'interrupted')

export const isMissing = (task: TaskState) => task.status === 'needs_human' && task.problem !== 'criteria'

export function lookOf(state: RunState, task: TaskState, phase: Phase): Look {
  switch (task.status) {
    case 'verified': return { label: 'stVerified', tone: 'good', icon: 'check' }
    case 'needs_human':
      if (!state.comparison) return { label: 'stNeeds', tone: 'warn', icon: 'alert' }
      return isMissing(task) ? { label: 'stNotMeasured', tone: 'warn', icon: 'alert' } : { label: 'stFailed', tone: 'bad', icon: 'cross' }
    case 'blocked': return { label: 'stBlocked', tone: 'idle', icon: 'dash' }
    case 'cancelled': return { label: 'stCancelled', tone: 'idle', icon: 'dash' }
    case 'queued': {
      const deps = state.definitions.find((d) => d.id === task.id)!.dependsOn
      return { label: deps.some((d) => state.tasks[d]!.status !== 'verified') ? 'stWaiting' : 'stQueued', tone: 'idle', icon: 'dots' }
    }
  }
  if (phase === 'interrupted') return { label: 'stInterrupted', tone: 'warn', icon: 'dash' }
  return { label: ({ preparing: 'stPreparing', running: 'stRunning', verifying: 'stVerifying' } as const)[task.status], tone: 'busy', icon: 'play' }
}

/** Why a task stopped, in plain words. The engine's own words follow as a detail when they add something. */
export function whyOf(state: RunState, task: TaskState): { text: string; detail?: string } {
  if (task.status === 'blocked') {
    const dep = state.definitions.find((d) => d.id === task.id)!.dependsOn.find((d) => ['needs_human', 'blocked', 'cancelled'].includes(state.tasks[d]!.status))
    return { text: t('whyBlocked', { name: dep ? state.tasks[dep]!.title : '' }) }
  }
  if (task.status === 'cancelled') return { text: t('whyCancelled') }
  if (task.status !== 'needs_human') return { text: '' }
  switch (task.problem) {
    case 'criteria': {
      const failed = task.criteria.filter((c) => !c.ok).map((c) => c.name)
      const n = task.attemptsInSet || task.attempts
      return failed.length ? { text: t('whyCriteria', { n, names: failed.join(', ') }) } : { text: t('whyCriteriaOther', { n }), detail: task.reason }
    }
    case 'stopped': return { text: t('whyStopped') }
    case 'baseline': return { text: t('whyBaseline') }
    case 'setup': return { text: t('whySetup'), detail: task.reason }
    case 'conflict': return { text: t('whyConflict'), detail: task.reason }
    case 'crash': return { text: t('whyCrash'), detail: task.reason }
    default: return { text: t('whyOther'), detail: task.reason }
  }
}

export function warningText(warning: string): string {
  const files = warning.split(': ').slice(1).join(': ')
  if (warning.startsWith('no protected files')) return t('warnNoProtected')
  if (warning.startsWith('changed how tests run')) return t('warnSetup', { files })
  if (warning.startsWith('protected files changed')) return t('warnProtected', { files })
  return warning
}

export type Session = { role: Role; model: string; activity: AgentEvent[]; findings?: string; reviewed: boolean; ms?: number; answering: boolean; /** What the person added right before this session. */ added?: string[] }
export type Check = { ok: boolean; reason?: string; criteria: CriterionResult[]; violations?: string[] }
export type Step =
  | { kind: 'attempt'; n: number; sessions: Session[]; check?: Check }
  | { kind: 'help'; message?: string; allow?: string[] }
  | { kind: 'restart'; reason: string }
  | { kind: 'note'; messages: string[] }

/** Turns the events of one task into the story shown on its page. */
export function storyOf(events: LoggedEvent[], id: string): Step[] {
  const steps: Step[] = []
  let current: Extract<Step, { kind: 'attempt' }> | undefined
  let added: string[] = []
  const attempt = (n: number) => {
    if (!current) steps.push((current = { kind: 'attempt', n, sessions: [] }))
    return current
  }
  for (const e of events) {
    if (e.task !== id) continue
    if (e.type === 'noted') added.push(e.data.message)
    if (e.type === 'attempt_started' && !current) attempt(e.attempt ?? 1)
    if (e.type === 'agent') {
      const { sessions } = attempt(e.attempt ?? 1)
      const role = e.data.role ?? 'dev'
      if (e.data.kind === 'session') {
        sessions.push({ role, model: e.data.model, activity: [], reviewed: false, answering: role === 'dev' && sessions.some((s) => s.role === 'reviewer'), added: role === 'dev' && added.length ? added : undefined })
        if (role === 'dev') added = []
      }
      else sessions.at(-1)?.activity.push(e.data)
    }
    if (e.type === 'agent_finished') { const s = current?.sessions.at(-1); if (s) s.ms = e.data.durationMs }
    if (e.type === 'reviewed') { const s = current?.sessions.findLast((x) => x.role === 'reviewer'); if (s) { s.reviewed = true; s.findings = e.data.findings } }
    if (e.type === 'attempt_finished') {
      attempt(e.attempt ?? 1).check = e.data
      current = undefined
    }
    if (e.type === 'attempts_reset') { steps.push({ kind: 'help', message: e.data.message, allow: e.data.allow }); current = undefined }
    if (e.type === 'restarted') { steps.push({ kind: 'restart', reason: e.data.reason }); current = undefined }
  }
  if (added.length) steps.push({ kind: 'note', messages: added })
  return steps
}

/** Paths as the reader knows them, without the agent's private copy of the project in front. */
export const shortPath = (text: string) => text.replace(/[^\s'"]*\/\.worktrees\/[^/\s]+\/[^/\s'"]+\/?/g, '').replace(/<repo>\/?/g, '')

export function describeActivity(a: AgentEvent): { verb: Key; text: string; code: boolean } | undefined {
  if (a.kind === 'text') return { verb: 'actSay', text: a.text, code: false }
  if (a.kind === 'denied') return { verb: 'actDenied', text: a.command ?? a.tool, code: true }
  if (a.kind !== 'tool') return
  const verb = ({ Read: 'actRead', Edit: 'actEdit', MultiEdit: 'actEdit', Write: 'actWrite', Bash: 'actRun', Glob: 'actSearch', Grep: 'actSearch' } as Record<string, Key>)[a.tool]
  return { verb: verb ?? 'actRun', text: shortPath(verb ? a.detail : `${a.tool} ${a.detail}`), code: true }
}

/** What each task is doing at this moment, from its last event worth showing. */
export function latestActivity(events: LoggedEvent[], ids: Set<string>): Record<string, string> {
  const found: Record<string, string> = {}
  for (let i = events.length - 1, left = ids.size; i >= 0 && left > 0; i--) {
    const e = events[i]!
    if (!e.task || !ids.has(e.task) || found[e.task] !== undefined || e.type !== 'agent') continue
    const d = describeActivity(e.data)
    if (!d) continue
    found[e.task] = `${t(d.verb)} ${d.text.split('\n')[0]!.slice(0, 90)}`
    left--
  }
  return found
}

export type FileDiff = { name: string; added: number; removed: number; lines: { kind: 'add' | 'del' | 'at' | 'same'; text: string }[] }
export function parseDiff(text: string): FileDiff[] {
  const files: FileDiff[] = []
  let header = true
  for (const line of text.replace(/\n$/, '').split('\n')) {
    if (line.startsWith('diff --git ')) {
      files.push({ name: / b\/(.*)$/.exec(line)?.[1] ?? line, added: 0, removed: 0, lines: [] })
      header = true
      continue
    }
    const file = files.at(-1)
    if (!file) continue
    if (line.startsWith('@@')) header = false
    if (header) { if (line.startsWith('Binary')) file.lines.push({ kind: 'at', text: line }); continue }
    const kind = line.startsWith('@@') ? 'at' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : 'same'
    if (kind === 'add') file.added++
    if (kind === 'del') file.removed++
    file.lines.push({ kind, text: line })
  }
  return files
}

export type Dependent = { id: string; dependsOn: string[] }
/** Tasks in columns: each one to the right of everything it needs. */
export function layers<T extends Dependent>(tasks: T[]): T[][] {
  const depth = new Map<string, number>()
  const of = (id: string): number => {
    if (!depth.has(id)) depth.set(id, Math.max(-1, ...tasks.find((x) => x.id === id)!.dependsOn.map(of)) + 1)
    return depth.get(id)!
  }
  const out: T[][] = []
  for (const task of tasks) (out[of(task.id)] ??= []).push(task)
  return out
}
export const inOrder = <T extends Dependent>(tasks: T[]) => layers(tasks).flat()

/** Column and row of each task. An arrow that skips columns keeps its row free, so that it never runs behind a task. */
export function placeTasks(tasks: Dependent[]): Map<string, { x: number; y: number }> {
  const columns = layers(tasks)
  const column = new Map(columns.flatMap((list, x) => list.map((task) => [task.id, x] as const)))
  const taken = new Set<string>()
  const at = new Map<string, { x: number; y: number }>()
  for (const [x, list] of columns.entries()) {
    for (const { id, dependsOn } of list) {
      const until = Math.max(x, ...tasks.filter((other) => other.dependsOn.includes(id)).map((other) => column.get(other.id)! - 1))
      const free = (y: number) => { for (let c = x; c <= until; c++) if (taken.has(`${c}/${y}`)) return false; return true }
      let y = Math.min(...dependsOn.map((d) => at.get(d)!.y), dependsOn.length ? Infinity : 0)
      while (!free(y)) y++
      at.set(id, { x, y })
      for (let c = x; c <= until; c++) taken.add(`${c}/${y}`)
    }
  }
  return at
}

/** A blocked task, or one that needs a person, can still go on. */
export const doneCount = (counts: Partial<Record<TaskState['status'], number>>, comparison: boolean) => (counts.verified ?? 0) + (counts.cancelled ?? 0) + (comparison ? (counts.needs_human ?? 0) : 0)

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`
  return `${Math.floor(s / 3600)} h ${Math.floor(s / 60) % 60} min`
}
export const costOf = (task: TaskState) => Object.values(task.costs ?? {}).reduce((a, b) => a + b, 0)
export const money = (n: number) => (n ? `US$ ${n.toLocaleString(locale(), { minimumFractionDigits: n < 1 ? 3 : 2, maximumFractionDigits: n < 1 ? 3 : 2 })}` : '–')
export const tokensOf = (u: Usage) => u.input + u.output + u.cacheRead + u.cacheWrite
export const compact = (n: number) => new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(n)
export const runDate = (id: string) => {
  const [, y, mo, d, h, mi] = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)/.exec(id) ?? []
  return y ? new Date(Date.UTC(+y, +mo! - 1, +d!, +h!, +mi!)).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : id
}
export { say }

/** Which AI does a task, in the words people use. `service/model` runs in OpenCode; any other name is Claude Code. */
export type Ai = { name: string; detail: string; family: 'claude' | 'gpt' | 'gemini' | 'other' }
export function aiOf(model = ''): Ai {
  const service = /^[a-z0-9-]+\/(.+)$/.exec(model)
  const own = (service?.[1] ?? model).split('/').at(-1)!
  const program = service ? 'OpenCode' : 'Claude Code'
  const family = !service || /claude/i.test(own) ? 'claude' : /gpt|codex|^o\d/i.test(own) ? 'gpt' : /gemini/i.test(own) ? 'gemini' : 'other'
  const [, kind, version] = /^(?:claude-)?(opus|sonnet|haiku|fable)(?:-(\d{1,2}(?:-\d{1,2})?)(?!\d))?/.exec(own) ?? []
  const short = kind ? `${kind[0]!.toUpperCase()}${kind.slice(1)}${version ? ` ${version.replace('-', '.')}` : ''}` : own
  const name = { claude: 'Claude', gpt: 'GPT', gemini: 'Gemini', other: own || program }[family]
  return { name, family, detail: family === 'other' || !short ? program : `${short}, ${program}` }
}

export type Shown = { said?: string; did?: string }
/** The last thing an agent said and the last thing it did, in the attempt in progress. */
export function shownLines(events: LoggedEvent[], id: string): Shown {
  const out: Shown = {}
  for (let i = events.length - 1; i >= 0 && !(out.said && out.did); i--) {
    const e = events[i]!
    if (e.task !== id) continue
    if (e.type === 'attempt_started') break
    const d = e.type === 'agent' && describeActivity(e.data)
    if (!d) continue
    if (d.code) out.did ??= `${t(d.verb)} ${d.text.split('\n')[0]!.slice(0, 120)}`
    else out.said ??= d.text.trim().slice(0, 240)
  }
  return out
}

export type Box = { x: number; y: number; width: number; height: number }
const [CHAT, SMALL] = [{ width: 364, height: 212 }, { width: 216, height: 84 }]
export type Blocks = { at: Map<string, Box & { way?: Way }>; gap: number; open: Set<string>; start: { x: number; y: number }; /** The task that all the others wait for, drawn under the octopus. */ base?: string; /** Room for any tasks that work at the same time, so that the view stays still. */ room?: Edges }
type Edges = { left: number; top: number; right: number; bottom: number }
const START = { width: 72, height: 92 }
const edgesOf = (list: Box[]): Edges => ({ left: Math.min(...list.map((b) => b.x)), top: Math.min(...list.map((b) => b.y)), right: Math.max(...list.map((b) => b.x + b.width)), bottom: Math.max(...list.map((b) => b.y + b.height)) })
/** The tasks that may be open together. Those that wait for each other never are. In a plan with too many combinations, only neighbours in the order count. */
function momentsOf(tasks: Dependent[], together: number): string[][] {
  const before = new Map<string, Set<string>>()
  const order = inOrder(tasks)
  for (const { id, dependsOn } of order) before.set(id, new Set(dependsOn.flatMap((dep) => [dep, ...before.get(dep)!])))
  const ids = order.map((d) => d.id)
  let sets: string[][] = [[]]
  for (let n = 0; n < Math.min(together, ids.length); n++) {
    const more = sets.flatMap((set) => ids.slice(set.length ? ids.indexOf(set.at(-1)!) + 1 : 0).filter((id) => !set.some((other) => before.get(id)!.has(other))).map((id) => [...set, id]))
    if (more.length > 400) return [...ids.map((_, i) => ids.slice(i, i + together).filter((id, _, list) => !list.some((other) => before.get(id)!.has(other)))), ...sets]
    if (!more.length) break
    sets = n ? [...sets.filter((set) => !more.some((m) => set.every((id) => m.includes(id)))), ...more] : more
  }
  return sets
}
/** Room for each task: an open chat is large, the others are small. Separate tasks go around the octopus, or around the base they all wait for. Linked ones go from left to right, in columns and rows as big as their biggest block. */
export function placeBlocks(tasks: Dependent[], open: Set<string>, together = 1): Blocks {
  const around = placeAround(tasks)
  if (around) {
    const { base, place } = around
    const using = (busy: Set<string>) => place((id) => (busy.has(id) ? CHAT : SMALL))
    const now = using(open)
    const moments = momentsOf(tasks, together).map((ids) => using(new Set(ids)))
    return { ...now, base, gap: 0, open, room: edgesOf([now, ...moments].flatMap((m) => [{ ...m.start, ...START }, ...m.at.values()])) }
  }
  const [gap, space] = [60, 28]
  const cells = placeTasks(tasks)
  const [widths, heights]: [number[], number[]] = [[], []]
  for (const { id } of tasks) {
    const { x, y } = cells.get(id)!
    const size = open.has(id) ? CHAT : SMALL
    widths[x] = Math.max(widths[x] ?? 0, size.width)
    heights[y] = Math.max(heights[y] ?? 0, size.height)
  }
  const before = (list: number[], n: number, between: number) => { let sum = 0; for (let i = 0; i < n; i++) sum += (list[i] ?? 0) + between; return sum }
  const at = new Map<string, Box>(tasks.map(({ id }) => {
    const { x, y } = cells.get(id)!
    const size = open.has(id) ? CHAT : SMALL
    return [id, { x: before(widths, x, gap), y: before(heights, y, space) + ((heights[y] ?? 0) - size.height) / 2, ...size }]
  }))
  const roots = tasks.filter((d) => !d.dependsOn.length).map((d) => at.get(d.id)!)
  const middle = roots.length ? (Math.min(...roots.map((b) => b.y + b.height / 2)) + Math.max(...roots.map((b) => b.y + b.height / 2))) / 2 : 0
  return { at, gap, open, start: { x: -72 - gap, y: middle - 46 } }
}

/** Everything in view if it stays readable. If not, the open chats are, as far as they fit. */
export function viewOf({ at, open, start, room }: Blocks, screen: { width: number; height: number }) {
  const PAD = 28
  const all = room ?? edgesOf([...at.values(), { ...start, ...START }])
  const chats = [...at].filter(([id]) => open.has(id)).map(([, b]) => b)
  const focus = chats.length ? edgesOf(chats) : all
  const [width, height] = [screen.width - PAD * 2, screen.height - PAD * 2]
  const zoom = Math.min(1, Math.max(room ? 0.5 : 0.7, Math.min(width / (all.right - all.left), height / (all.bottom - all.top))))
  const place = (from: number, to: number, middle: number, space: number) => {
    if ((to - from) * zoom <= space) return PAD + (space - (to - from) * zoom) / 2 - from * zoom
    return Math.min(PAD - from * zoom, Math.max(PAD + space - to * zoom, PAD + space / 2 - middle * zoom))
  }
  return { zoom, x: place(all.left, all.right, (focus.left + focus.right) / 2, width), y: place(all.top, all.bottom, (focus.top + focus.bottom) / 2, height) }
}

/** An idea typed on the first screen, on its way to the Architect of the project that was chosen with it. */
export const IDEA = 'octtum-idea'

/** Where to go after a project opens. A project where nothing has happened yet starts with a question. */
export async function enterProject() {
  sessionStorage.removeItem(IDEA)
  const s = await api<Status>('/api/status')
  return s.runs.length ? '#/' : s.talked ? '#/architect' : '#/begin'
}
