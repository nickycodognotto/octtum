import { appendFileSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent, Usage } from './claude.ts'
import type { Config, Harness, Task } from './tasks.ts'

export type TaskStatus = 'queued' | 'preparing' | 'running' | 'verifying' | 'verified' | 'needs_human' | 'blocked' | 'cancelled'
/** Why a task needs a person. Only 'criteria' says something about the agent's work. */
export type Problem = 'criteria' | 'baseline' | 'setup' | 'conflict' | 'crash' | 'other'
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
  | { type: 'attempts_reset'; data: { message?: string } }
  | { type: 'attempt_started'; data: Record<string, never> }
  | { type: 'agent'; data: AgentEvent & { role?: Role } }
  | { type: 'agent_finished'; data: { role?: Role; outcome: string; usage: Usage; durationMs: number; message?: string; sessionId?: string; sessionCostUsd?: number } }
  | { type: 'attempt_finished'; data: { ok: boolean; reason?: string; sha: string; criteria: CriterionResult[]; violations?: string[] } }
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
  passed: number
  criteria: CriterionResult[]
  total: number
  denied: string[]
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
    id: task.id, title: task.title, status: 'queued', branch: `cadenza/${run}/${task.cell?.slug ?? task.id}${restarts ? `--x${restarts + 1}` : ''}`,
    attempts: 0, attemptsInSet: 0, passed: 0, total: task.acceptance.length, criteria: [], denied: [], warnings: [], workMs: 0,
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
      break
    case 'agent_finished':
      task.workMs += event.data.durationMs
      if (event.data.sessionId && event.data.sessionCostUsd !== undefined) task.costs[event.data.sessionId] = event.data.sessionCostUsd
      for (const key of Object.keys(task.usage) as (keyof Usage)[]) task.usage[key] += event.data.usage[key]
      break
    case 'attempt_finished':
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

export class RunLog {
  readonly dir: string
  readonly run: string
  state!: RunState
  onEvent?: (event: LoggedEvent) => void

  constructor(repo: string, run: string) {
    this.run = run
    this.dir = join(repo, '.cadenza', 'runs', run)
  }

  static open(repo: string, run: string): RunLog {
    const log = new RunLog(repo, run)
    const file = join(log.dir, 'events.jsonl')
    if (!existsSync(file)) throw new Error(`Run not found: ${run}`)
    const text = readFileSync(file, 'utf8')
    const complete = text.slice(0, text.lastIndexOf('\n') + 1)
    // A crash can cut the last line in half. Drop it so that later events stay readable.
    if (complete !== text) writeFileSync(file, complete)
    let state: RunState | undefined
    for (const line of complete.split('\n')) if (line) state = reduce(state, JSON.parse(line))
    if (!state) throw new Error(`Run ${run} has no events`)
    log.state = state
    return log
  }

  append(body: EventBody, task?: string) {
    mkdirSync(this.dir, { recursive: true })
    const attempt = task && this.state?.tasks[task] ? this.state.tasks[task].attempts + 1 : undefined
    const event = { ts: new Date().toISOString(), run: this.run, ...(task ? { task, attempt } : {}), ...body } as LoggedEvent
    appendFileSync(join(this.dir, 'events.jsonl'), JSON.stringify(event) + '\n')
    this.state = reduce(this.state, event)
    const file = join(this.dir, 'state.json')
    writeFileSync(`${file}.tmp`, JSON.stringify(this.state, null, 2))
    renameSync(`${file}.tmp`, file)
    this.onEvent?.(event)
  }

  lock() {
    const file = join(this.dir, 'lock')
    mkdirSync(this.dir, { recursive: true })
    for (let tries = 0; tries < 2; tries++) {
      try {
        const fd = openSync(file, 'wx')
        writeFileSync(fd, String(process.pid))
        closeSync(fd)
        return
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        const pid = Number(readFileSync(file, 'utf8'))
        if (pid && isAlive(pid)) throw new Error(`Run ${this.run} is already being worked on by process ${pid}`)
        rmSync(file, { force: true })
      }
    }
    throw new Error(`Could not lock run ${this.run}`)
  }

  /** Locks an existing run; an unknown run is reported by open(). */
  lockIfExists() {
    if (existsSync(join(this.dir, 'events.jsonl'))) this.lock()
  }

  unlock() {
    rmSync(join(this.dir, 'lock'), { force: true })
  }
}

function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
