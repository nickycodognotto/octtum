import type { AgentEvent, Usage } from '../core/engines/engine-types.ts'
import type { CriterionResult, LoggedEvent, Role, RunState, TaskState } from '../core/state.ts'
import type { Control } from '../server/session.ts'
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

export type Session = { role: Role; model: string; activity: AgentEvent[]; findings?: string; reviewed: boolean; ms?: number; answering: boolean }
export type Check = { ok: boolean; reason?: string; criteria: CriterionResult[]; violations?: string[] }
export type Step =
  | { kind: 'attempt'; n: number; sessions: Session[]; check?: Check }
  | { kind: 'help'; message?: string; allow?: string[] }
  | { kind: 'restart'; reason: string }

/** Turns the events of one task into the story shown on its page. */
export function storyOf(events: LoggedEvent[], id: string): Step[] {
  const steps: Step[] = []
  let current: Extract<Step, { kind: 'attempt' }> | undefined
  const attempt = (n: number) => {
    if (!current) steps.push((current = { kind: 'attempt', n, sessions: [] }))
    return current
  }
  for (const e of events) {
    if (e.task !== id) continue
    if (e.type === 'attempt_started' && !current) attempt(e.attempt ?? 1)
    if (e.type === 'agent') {
      const { sessions } = attempt(e.attempt ?? 1)
      const role = e.data.role ?? 'dev'
      if (e.data.kind === 'session') sessions.push({ role, model: e.data.model, activity: [], reviewed: false, answering: role === 'dev' && sessions.some((s) => s.role === 'reviewer') })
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

type Dependent = { id: string; dependsOn: string[] }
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
