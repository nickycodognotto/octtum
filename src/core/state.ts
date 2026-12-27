// Pure: the interface runs this in the browser too, so nothing here may import from Node.
import type { AgentEvent, Usage } from './engines/engine-types.ts'
import type { Config, Harness, Task } from './tasks.ts'

export type TaskStatus = 'queued' | 'preparing' | 'running' | 'verifying' | 'verified' | 'needs_human' | 'blocked' | 'cancelled'
/** Why a task needs a person. Only 'criteria' says something about the agent's work; 'stopped' is the person's own choice. */
export type Problem = 'criteria' | 'stopped' | 'baseline' | 'setup' | 'conflict' | 'crash' | 'other'
export type Role = 'dev' | 'reviewer'
export type Comparison = { name: string; question?: string; repetitions: number; harnesses: Record<string, Harness>; hidden: string[]; hiddenTests: string[] }
export type CriterionResult = { name: string; command: string; ok: boolean; timedOut: boolean; output: string }

export type EventBody =
  | { type: 'run_created'; data: { tasks: Task[]; config: Config; base: string; baseSha: string; comparison?: Comparison } }
  | { type: 'run_status'; data: { status: 'running' | 'paused' | 'finished'; reason?: string; until?: number } }
  | { type: 'task_status'; data: { status: TaskStatus; reason?: string; problem?: Problem } }
  | { type: 'prepared'; data: { startSha: string } }
  | { type: 'restarted'; data: { reason: string } }
  | { type: 'reviewed'; data: { findings?: string } }
  | { type: 'attempts_reset'; data: { message?: string; allow?: string[] } }
  | { type: 'noted'; data: { message: string } }
  | { type: 'attempt_started'; data: Record<string, never> }
  | { type: 'agent'; data: AgentEvent & { role?: Role } }
  | { type: 'agent_finished'; data: { role?: Role; outcome: string; usage: Usage; durationMs: number; message?: string; sessionId?: string; sessionCostUsd?: number; forget?: boolean } }
  | { type: 'attempt_finished'; data: { ok: boolean; reason?: string; sha: string; criteria: CriterionResult[]; violations?: string[]; /** How many notes the agent had read by then. */ notes?: number } }
  | { type: 'warnings'; data: { warnings: string[] } }
export type LoggedEvent = EventBody & { ts: string; run: string; task?: string; attempt?: number }

export type TaskState = {
  id: string
  title: string
  status: TaskStatus
  reason?: string
  problem?: Problem
  branch: string
  startSha?: string
  sessionId?: string
  model?: string
  /** Resolved model names and versions reported by the sessions, reviewer included. */
  models: string[]
  versions: string[]
  restarts: number
  sessions: number
  /** Attempts that changed protected files. */
  violations: number
  /** The agent went looking for the hidden tests outside its folder or in the git history. */
  peeked: boolean
  /** Attempts finished in total, and in the current set (a human retry opens a new set). */
  attempts: number
  attemptsInSet: number
  message?: string
  /** What a person added while the task was going on, until an attempt that read it ends. Absent in old runs. */
  notes?: string[]
  passed: number
  criteria: CriterionResult[]
  total: number
  denied: string[]
  /** Commands refused in the current set of attempts, so that a person can allow one of them. */
  deniedCommands: string[]
  /** Tools a person allowed for this task, on top of the setup. */
  allowed: string[]
  warnings: string[]
  workMs: number
  usage: Usage
  /** Latest cost total reported by each session; see AgentResult.sessionCostUsd. */
  costs: Record<string, number>
  startedAt?: string
}

const looksOutside = (detail: string, tests: string[]) => tests.some((path) => detail.includes(path)) && /\bgit\b|\.\.\//.test(detail)

function freshTask(run: string, task: Task, restarts = 0): TaskState {
  return {
    id: task.id, title: task.title, status: 'queued', branch: `octtum/${run}/${task.cell?.slug ?? task.id}${restarts ? `--x${restarts + 1}` : ''}`,
    attempts: 0, attemptsInSet: 0, passed: 0, total: task.acceptance.length, criteria: [], denied: [], deniedCommands: [], allowed: [], warnings: [], workMs: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costs: {}, models: [], versions: [], restarts, sessions: 0, violations: 0, peeked: false,
  }
}

export type RunState = {
  id: string
  status: 'running' | 'paused' | 'finished'
  reason?: string
  until?: number
  base: string
  baseSha: string
  config: Config
  definitions: Task[]
  comparison?: Comparison
  tasks: Record<string, TaskState>
}

export function reduce(state: RunState | undefined, event: LoggedEvent): RunState {
  if (event.type === 'run_created') {
    const { tasks, config, base, baseSha, comparison } = event.data
    return {
      id: event.run, status: 'running', base, baseSha, config, comparison, definitions: tasks,
      tasks: Object.fromEntries(tasks.map((t) => [t.id, freshTask(event.run, t)])),
    }
  }
  if (!state) throw new Error('The event log does not start with run_created')
  if (event.type === 'run_status') {
    state.status = event.data.status
    state.reason = event.data.reason
    state.until = event.data.until
    return state
  }
  const task = state.tasks[event.task ?? '']
  if (!task) return state
  switch (event.type) {
    case 'task_status':
      task.status = event.data.status
      task.reason = event.data.reason
      task.problem = event.data.problem
      if (event.data.status === 'preparing') task.startedAt ??= event.ts
      break
    case 'restarted':
      state.tasks[task.id] = freshTask(event.run, state.definitions.find((d) => d.id === task.id)!, task.restarts + 1)
      break
    case 'prepared': task.startSha = event.data.startSha; break
    case 'attempts_reset':
      task.attemptsInSet = 0
      task.denied = []
      task.deniedCommands = []
      task.allowed = [...new Set([...(task.allowed ?? []), ...(event.data.allow ?? [])])]
      task.message = event.data.message
      break
    case 'agent':
      if (event.data.kind === 'session') {
        task.sessions++
        if (event.data.role !== 'reviewer') {
          task.sessionId = event.data.sessionId
          task.model = event.data.model
        }
        if (!task.models.includes(event.data.model)) task.models.push(event.data.model)
        if (!task.versions.includes(event.data.version)) task.versions.push(event.data.version)
      }
      if (event.data.kind === 'tool' && looksOutside(event.data.detail, state.comparison?.hiddenTests ?? [])) task.peeked = true
      if (event.data.kind === 'denied' && !task.denied.includes(event.data.tool)) task.denied.push(event.data.tool)
      if (event.data.kind === 'denied' && event.data.command && !task.deniedCommands.includes(event.data.command)) task.deniedCommands.push(event.data.command)
      break
    case 'agent_finished':
      if (event.data.forget && event.data.role !== 'reviewer') task.sessionId = undefined
      task.workMs += event.data.durationMs
      if (event.data.sessionId && event.data.sessionCostUsd !== undefined) task.costs[event.data.sessionId] = event.data.sessionCostUsd
      for (const key of Object.keys(task.usage) as (keyof Usage)[]) task.usage[key] += event.data.usage[key]
      break
    case 'noted': task.notes = [...(task.notes ?? []), event.data.message]; break
    case 'attempt_finished':
      task.notes = task.notes?.slice(event.data.notes ?? 0)
      task.attempts++
      task.attemptsInSet++
      task.message = undefined
      if (event.data.violations?.length) task.violations++
      task.criteria = event.data.criteria
      task.passed = event.data.criteria.filter((c) => c.ok).length
      break
    case 'warnings': task.warnings = event.data.warnings; break
  }
  return state
}
