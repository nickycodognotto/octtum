import { existsSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { runAgent, type AgentResult } from './engines/index.ts'
import { exec } from './exec.ts'
import {
  addWorktree, changedFiles, commitAll, discardChanges, git, head, hideFiles, ignoreLocally, isDirty, overlay, matching, mergeBranch, restoreFiles, testSetupChanges, tryGit,
} from './git.ts'
import { RunLog, type Comparison, type CriterionResult, type LoggedEvent, type Problem, type Role, type RunState, type TaskStatus } from './log.ts'
import { splitModel } from './services.ts'
import type { Config, Harness, Task } from './tasks.ts'

export const MAX_ATTEMPTS = 3
const MAX_CRASH_RESTARTS = 2
const HEARTBEAT_MS = 5000
/** A heartbeat this late means that the computer slept, not that it was busy. */
const ASLEEP_MS = 60_000
const SLEPT = 'the computer went to sleep'
/** Most agent sessions one task can use: attempts, plus the review and the pass that answers it. */
export const maxSessions = (harness: Harness) => MAX_ATTEMPTS + (harness.reviewer ? 2 : 0)
const NO_FINDINGS = 'NO FINDINGS'
const READ_ONLY = ['Read', 'Glob', 'Grep']
const INTERRUPTED = 'The work was interrupted. Check the current state of the files and finish the task.'

/** The task cannot go on without a person. The message says why. */
class NeedsHuman extends Error {
  problem: Problem
  constructor(problem: Problem, message: string) {
    super(message)
    this.problem = problem
  }
}
/** A measured execution was disturbed and has to begin again from the base commit. */
class Restart extends Error {}
/** The run is stopping, or the task was cancelled. */
class Stopped extends Error {}

const ENDED_BADLY: TaskStatus[] = ['needs_human', 'blocked', 'cancelled']
const IN_PROGRESS: TaskStatus[] = ['preparing', 'running', 'verifying']

export class Engine {
  readonly repo: string
  readonly log: RunLog
  private active = new Map<string, { slot: number; abort: AbortController; done: Promise<void> }>()
  /** Sessions in progress that a person can interrupt to add something. */
  private steering = new Map<string, AbortController>()
  private notesRead = new Map<string, number>()
  private stopping = false
  private wake: (() => void)[] = []
  private resumeTimer?: NodeJS.Timeout
  private gitQueue: Promise<unknown> = Promise.resolve()
  private finish?: () => void
  /** When the computer last woke up. Time limits and connections do not survive sleep, so work from before it is suspect. */
  private wokeAt = 0

  private constructor(repo: string, log: RunLog) {
    this.repo = repo
    this.log = log
  }

  static async create(repo: string, tasks: Task[], config: Config, onEvent?: (e: LoggedEvent) => void, comparison?: Comparison): Promise<Engine> {
    const base = config.base ?? ((await tryGit(repo, 'symbolic-ref', '--short', '-q', 'HEAD')).stdout.trim() || 'HEAD')
    const baseSha = await git(repo, 'rev-parse', '--verify', `${base}^{commit}`)
    await ignoreLocally(repo)
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
    let run = stamp
    for (let n = 2; existsSync(join(repo, '.octtum', 'runs', run)); n++) run = `${stamp}-${n}`
    const log = new RunLog(repo, run)
    log.onEvent = onEvent
    log.lock()
    log.append({ type: 'run_created', data: { tasks, config, base, baseSha, comparison } })
    return new Engine(repo, log)
  }

  /** Opens an existing run. Interrupted work goes back to the queue; in a comparison it starts over. */
  static open(repo: string, run: string, onEvent?: (e: LoggedEvent) => void): Engine {
    new RunLog(repo, run).lockIfExists()
    const log = RunLog.open(repo, run)
    log.onEvent = onEvent
    const engine = new Engine(repo, log)
    for (const { id, status, problem } of Object.values(log.state.tasks)) {
      const interrupted = IN_PROGRESS.includes(status)
      const notMeasured = status === 'needs_human' && problem !== 'criteria'
      if (log.state.comparison && (interrupted || notMeasured)) log.append({ type: 'restarted', data: { reason: 'run resumed' } }, id)
      else if (interrupted) engine.setStatus(id, 'queued')
    }
    return engine
  }

  get state(): RunState { return this.log.state }
  worktree(id: string) { return join(this.repo, '.worktrees', this.log.run, basename(this.task(id).branch)) }
  close() { this.log.unlock() }

  /** Runs until nothing else can start. */
  async start(): Promise<RunState> {
    this.log.append({ type: 'run_status', data: { status: 'running' } })
    let beat = Date.now()
    const heartbeat = setInterval(() => {
      const now = Date.now()
      if (now - beat > ASLEEP_MS) this.wokeAt = now
      beat = now
    }, HEARTBEAT_MS)
    await new Promise<void>((resolve) => {
      this.finish = resolve
      this.pump()
    })
    clearInterval(heartbeat)
    clearTimeout(this.resumeTimer)
    return this.state
  }

  pause(reason: string, until?: number) {
    if (this.state.status === 'paused') return
    this.log.append({ type: 'run_status', data: { status: 'paused', reason, until } })
    clearTimeout(this.resumeTimer)
    // Timers above 24.8 days overflow; no plan window is that long.
    if (until) this.resumeTimer = setTimeout(() => this.unpause(), Math.min(Math.max(until - Date.now(), 0), 2 ** 31 - 1))
  }

  unpause() {
    if (this.state.status !== 'paused') return
    clearTimeout(this.resumeTimer)
    this.log.append({ type: 'run_status', data: { status: 'running' } })
    this.wakeAll()
    this.pump()
  }

  /** Stops agents and keeps the state, so that the run can be resumed. */
  async stop() {
    this.stopping = true
    clearTimeout(this.resumeTimer)
    for (const { abort } of this.active.values()) abort.abort()
    this.wakeAll()
    await Promise.all([...this.active.values()].map((a) => a.done))
    this.finish?.()
  }

  async cancel(id: string) {
    const task = this.task(id)
    if (task.status === 'verified') throw new Error(`${id} is already verified`)
    const active = this.active.get(id)
    this.setStatus(id, 'cancelled', 'cancelled by you')
    active?.abort.abort()
    this.wakeAll()
    await active?.done
    this.pump()
  }

  /** Stops the agent of one task and leaves its work waiting for the person. The rest of the run goes on. */
  async hold(id: string) {
    this.refuseInComparison()
    const { status } = this.task(id)
    if (status !== 'queued' && !IN_PROGRESS.includes(status)) throw new Error(`${id} is ${status}, so there is nothing to interrupt`)
    const active = this.active.get(id)
    this.setStatus(id, 'needs_human', 'stopped by you', 'stopped')
    active?.abort.abort()
    this.wakeAll()
    await active?.done
    this.pump()
  }

  /** Something the person adds to a task that is waiting or in progress. An agent at work stops, reads it and goes on. */
  note(id: string, message: string) {
    this.refuseInComparison()
    const { status } = this.task(id)
    if (!['queued', 'blocked', ...IN_PROGRESS].includes(status)) throw new Error(`${id} is ${status}, so nobody would read this`)
    this.log.append({ type: 'noted', data: { message } }, id)
    this.steering.get(id)?.abort()
  }
  private unread(id: string) { return (this.task(id).notes?.length ?? 0) > (this.notesRead.get(id) ?? 0) }

  private refuseInComparison() {
    if (this.state.comparison) throw new Error('This is a comparison. Human help would change its result; use "octtum resume" to repeat executions that were not measured.')
  }

  retry(id: string, message?: string, allow?: string[]) {
    this.refuseInComparison()
    const task = this.task(id)
    if (task.status !== 'needs_human' && task.status !== 'cancelled') throw new Error(`${id} is ${task.status}; only a task that needs you can be retried`)
    this.log.append({ type: 'attempts_reset', data: { message, allow } }, id)
    this.setStatus(id, 'queued')
    this.pump()
  }

  /** Re-runs only the criteria, on whatever a person left in the worktree. */
  async verify(id: string): Promise<boolean> {
    this.refuseInComparison()
    const state = this.task(id)
    const task = this.definition(id)
    if (!ENDED_BADLY.includes(state.status) || !state.startSha || !existsSync(this.worktree(id)))
      throw new Error(`${id} is ${state.status} and has no finished work to verify`)
    const { reason: previous, problem } = state
    this.setStatus(id, 'verifying')
    const cwd = this.worktree(id)
    await this.onOwnBranch(id)
    await commitAll(cwd, `octtum: manual changes to ${id}`)
    const criteria = await this.runCriteria(task, cwd, 1, new AbortController().signal)
    const ok = criteria.every((c) => c.ok)
    this.log.append({ type: 'attempt_finished', data: { ok, reason: ok ? undefined : 'failed again', sha: await head(cwd), criteria } }, id)
    if (ok) await this.warn(task)
    this.setStatus(id, ok ? 'verified' : 'needs_human', ok ? undefined : previous, ok ? undefined : problem)
    return ok
  }

  // --- scheduling

  private task(id: string) {
    const task = this.state.tasks[id]
    if (!task) throw new Error(`Unknown task: ${id}`)
    return task
  }

  private definition(id: string) { return this.state.definitions.find((t) => t.id === id)! }

  private harness(task: Task): Harness {
    return (task.cell && this.state.comparison?.harnesses[task.cell.config]) ?? this.state.config.harness
  }

  private setStatus(id: string, status: TaskStatus, reason?: string, problem?: Problem) {
    this.log.append({ type: 'task_status', data: { status, reason, problem } }, id)
  }

  private wakeAll() { for (const wake of this.wake.splice(0)) wake() }

  private updateBlocked() {
    for (let changed = true; changed;) {
      changed = false
      for (const { id, dependsOn } of this.state.definitions) {
        const status = this.task(id).status
        const bad = dependsOn.find((dep) => ENDED_BADLY.includes(this.task(dep).status))
        if (status === 'queued' && bad) this.setStatus(id, 'blocked', `waits for ${bad}`)
        else if (status === 'blocked' && !bad) this.setStatus(id, 'queued')
        else continue
        changed = true
      }
    }
  }

  private pump() {
    if (!this.finish || this.stopping) return
    this.updateBlocked()
    if (this.state.status === 'running') {
      for (const task of this.state.definitions) {
        if (this.active.size >= this.state.config.concurrency) break
        if (this.task(task.id).status !== 'queued' || this.active.has(task.id)) continue
        if (task.dependsOn.every((dep) => this.task(dep).status === 'verified')) this.launch(task)
      }
    }
    const waiting = this.state.definitions.some((t) => this.task(t.id).status === 'queued')
    if (this.active.size === 0 && !waiting) {
      this.log.append({ type: 'run_status', data: { status: 'finished' } })
      this.finish()
    }
  }

  private launch(task: Task) {
    const used = new Set([...this.active.values()].map((a) => a.slot))
    let slot = 1
    while (used.has(slot)) slot++
    const abort = new AbortController()
    this.setStatus(task.id, 'preparing')
    const done = this.execute(task, slot, abort.signal)
      .catch((error: Error) => {
        if (error instanceof Stopped || abort.signal.aborted) return
        if (error instanceof Restart) {
          this.log.append({ type: 'restarted', data: { reason: error.message } }, task.id)
          return
        }
        const denied = this.task(task.id).denied
        const hint = denied.length ? ` (denied tools: ${denied.join(', ')})` : ''
        this.setStatus(task.id, 'needs_human', error.message + hint, error instanceof NeedsHuman ? error.problem : 'other')
      })
      .then(() => this.dropMeasuredWorktree(task))
      .then(() => {
        this.active.delete(task.id)
        this.pump()
      })
    this.active.set(task.id, { slot, abort, done })
  }

  /** A comparison has too many worktrees to keep. Everything in a measured one is on its branch. */
  private async dropMeasuredWorktree(task: Task) {
    const { status, problem } = this.task(task.id)
    if (!task.cell || !(status === 'verified' || (status === 'needs_human' && problem === 'criteria'))) return
    const cwd = this.worktree(task.id)
    try {
      if (!(await isDirty(cwd))) await this.exclusive(() => git(this.repo, 'worktree', 'remove', '--force', cwd))
    } catch { /* only disk space is lost; "octtum clean" can remove it later */ }
  }

  /** Git locks shared files when worktrees are created, so those steps run one at a time. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.gitQueue.then(work)
    this.gitQueue = next.catch(() => {})
    return next
  }

  // --- one task

  private async execute(task: Task, slot: number, signal: AbortSignal) {
    const cwd = this.worktree(task.id)
    const guard = () => { if (signal.aborted) throw new Stopped() }
    if (!this.task(task.id).startSha || !existsSync(cwd)) await this.prepare(task, slot, signal)
    guard()
    let resumePrompt: string | undefined
    const state = this.task(task.id)
    if (state.message) resumePrompt = `A person reviewed your work on this task and says:\n\n${state.message}\n\nContinue.`
    else if (state.sessionId) resumePrompt = INTERRUPTED

    // A new wish of the person is worth one more attempt.
    while (this.task(task.id).attemptsInSet < MAX_ATTEMPTS || this.unread(task.id)) {
      await this.whileRunning(guard)
      this.setStatus(task.id, 'running')
      this.log.append({ type: 'attempt_started', data: {} }, task.id)
      const first = this.task(task.id).attempts === 0
      let timedOut = (await this.dev(task, resumePrompt, signal, guard)) === 'timeout'
      if (first && !timedOut && this.harness(task).reviewer) {
        const findings = await this.review(task, cwd, signal, guard)
        if (findings) timedOut = (await this.dev(task, `A reviewer read your changes and says:\n\n${findings}\n\nAddress what is right, and finish.`, signal, guard)) === 'timeout'
      }

      this.setStatus(task.id, 'verifying')
      const { reason, criteria, violations } = await this.check(task, cwd, slot, signal, timedOut)
      guard()
      this.log.append({ type: 'attempt_finished', data: { ok: !reason, reason, sha: await head(cwd), criteria, violations, notes: this.notesRead.get(task.id) } }, task.id)
      this.notesRead.delete(task.id)
      if (!reason && this.unread(task.id)) {
        resumePrompt = undefined
        continue
      }
      if (!reason) {
        await this.warn(task)
        this.setStatus(task.id, 'verified')
        return
      }
      resumePrompt = `The task is not done yet: ${reason}\n${criteria.filter((c) => !c.ok).map((c) =>
        `\nCriterion "${c.name}" failed.\nCommand: ${c.command}\n${c.timedOut ? 'It did not finish in time.\n' : ''}Last output:\n${c.output.slice(-4000)}`).join('\n')}\n\nFix the cause and finish.`
      this.lastReason.set(task.id, reason)
    }
    throw new NeedsHuman('criteria', `${this.lastReason.get(task.id) ?? 'criteria not met'} after ${this.task(task.id).attemptsInSet} attempts`)
  }
  private lastReason = new Map<string, string>()

  private async prepare(task: Task, slot: number, signal: AbortSignal) {
    const cwd = this.worktree(task.id)
    const state = this.task(task.id)
    const first = !state.startSha
    await this.exclusive(async () => {
      await addWorktree(this.repo, cwd, state.branch, this.state.baseSha)
      if (!first) return
      for (const dep of task.dependsOn) {
        const conflict = await mergeBranch(cwd, this.task(dep).branch)
        if (conflict) throw new NeedsHuman('conflict', `the branches of its dependencies conflict (${dep})`)
      }
    })
    if (first && task.cell) {
      const instructions = this.harness(task).instructions.source === 'project' ? [] : ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md']
      await hideFiles(cwd, ['.octtum', ...this.state.comparison!.hidden, ...this.state.comparison!.hiddenTests], instructions)
    }
    if (signal.aborted) throw new Stopped()
    const startSha = state.startSha ?? (await head(cwd))
    const setup = this.state.config.setup
    if (setup) {
      const result = await this.shell(setup, cwd, slot, 15, signal)
      if (signal.aborted) throw new Stopped()
      if (result.code !== 0) throw new NeedsHuman('setup', `setup failed: ${lastLine(result.output)}`)
    }
    if (!first) return
    this.setStatus(task.id, 'verifying')
    const baseline = await this.runCriteria(task, cwd, slot, signal)
    if (signal.aborted) throw new Stopped()
    await discardChanges(cwd)
    this.log.append({ type: 'prepared', data: { startSha } }, task.id)
    if (baseline.every((c) => c.ok)) throw new NeedsHuman('baseline', 'the criteria already pass before any work, so they prove nothing')
  }

  private async dev(task: Task, prompt: string | undefined, signal: AbortSignal, guard: () => void) {
    const harness = this.harness(task)
    const hiddenTests = task.cell ? this.state.comparison!.hiddenTests : []
    const hidden = hiddenTests.length > 0
    // Naming a hidden path here would tell the agent where to look.
    const globs = [...task.protected, ...this.state.config.protected].filter((g) => !hiddenTests.some((h) => g === h || g.startsWith(`${h}/`)))
    const { setup } = this.state.config
    const commands = [...(hidden ? [] : task.acceptance.map((c) => c.command)), ...(setup ? [setup] : [])]
    const allowedTools = [...(harness.allowedTools ?? ['Read', 'Edit', 'Write', 'Glob', 'Grep', ...commands.map((c) => `Bash(${c})`)]), ...(this.task(task.id).allowed ?? [])]
    const result = await this.session(task, 'dev', signal, guard, (interrupted) => {
      const notes = this.task(task.id).notes ?? []
      this.notesRead.set(task.id, notes.length)
      const next = [prompt ?? (interrupted ? INTERRUPTED : undefined), notes.length ? `The person following your work adds:\n\n${notes.join('\n\n')}` : undefined].filter(Boolean).join('\n\n') || undefined
      const resume = next ? this.task(task.id).sessionId : undefined
      return {
        model: harness.model, permissionMode: harness.permissionMode, allowedTools, settings: harness.settings, resume, costSoFar: resume ? this.task(task.id).costs[resume] : undefined,
        prompt: resume ? next! : firstPrompt(task, globs, hidden) + (next ? `\n\n${next}` : ''),
      }
    })
    return result.outcome
  }

  /** A second session reads the diff. It has no tool that writes, and anything it still changed is undone. */
  private async review(task: Task, cwd: string, signal: AbortSignal, guard: () => void): Promise<string | undefined> {
    await this.onOwnBranch(task.id)
    await commitAll(cwd, `${task.title}\n\nOcttum task ${task.id}, before review`)
    const sha = await head(cwd)
    const diff = await git(cwd, 'diff', this.task(task.id).startSha!, 'HEAD')
    const shown = diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n[cut: read the files for the rest]` : diff
    const result = await this.session(task, 'reviewer', signal, guard, () => ({
      model: this.harness(task).reviewer!.model, permissionMode: 'dontAsk', allowedTools: READ_ONLY, onlyTools: READ_ONLY,
      prompt: `Review the changes made for this task. You cannot edit files.\n\n# ${task.title}\n\n${task.body}\n\n${doneMeans(task, Boolean(task.cell && this.state.comparison!.hiddenTests.length))
      }\n\n## Changes\n${shown || '(no changes)'}\n\nList only problems that make the result wrong or incomplete, each with the file and what to do. If there are none, answer exactly: ${NO_FINDINGS}`,
    }))
    if ((await isDirty(cwd)) || (await head(cwd)) !== sha) {
      await git(cwd, 'reset', '--hard', '--quiet', sha)
      await discardChanges(cwd)
    }
    const text = result.outcome === 'done' ? result.message?.trim() : undefined
    const findings = text && !text.includes(NO_FINDINGS) ? text.slice(0, 20_000) : undefined
    this.log.append({ type: 'reviewed', data: { findings } }, task.id)
    return findings
  }

  /**
   * Runs one agent session to the end of its turn. A usage limit pauses the run and does not count as an attempt;
   * neither does a first crash. In a comparison both start the execution over instead.
   */
  private async session(
    task: Task, role: Role, signal: AbortSignal, guard: () => void,
    request: (interrupted: boolean) => Pick<Parameters<typeof runAgent>[0], 'model' | 'permissionMode' | 'allowedTools' | 'onlyTools' | 'settings' | 'resume' | 'costSoFar' | 'prompt'>,
  ): Promise<AgentResult> {
    let crashed = false
    for (let interrupted = false; ; interrupted = true) {
      const began = Date.now()
      const steer = new AbortController()
      if (role === 'dev') this.steering.set(task.id, steer)
      const result = await runAgent({
        ...request(interrupted), cwd: this.worktree(task.id), instructions: this.harness(task).instructions, signal: AbortSignal.any([signal, steer.signal]),
        timeoutMs: task.timeoutMinutes * 60_000,
        rawLog: join(this.log.dir, `${basename(this.task(task.id).branch)}.${this.task(task.id).attempts + 1}.${role}.raw.jsonl`),
        home: join(this.log.dir, 'engines', `${basename(this.task(task.id).branch)}.${role}`),
        onEvent: (event) => this.log.append({ type: 'agent', data: { ...event, role } }, task.id),
      })
      this.log.append({ type: 'agent_finished', data: { role, outcome: result.outcome, usage: result.usage, durationMs: result.durationMs, message: result.message?.slice(0, 2000), sessionId: result.sessionId, sessionCostUsd: result.sessionCostUsd, forget: result.forget } }, task.id)
      this.steering.delete(task.id)
      guard()
      if (steer.signal.aborted) {
        await this.whileRunning(guard)
        continue
      }
      if (this.wokeAt >= began) {
        if (task.cell) throw new Restart(SLEPT)
        if (result.outcome === 'timeout' || result.outcome === 'error') continue
      }
      if (result.outcome === 'done' || result.outcome === 'timeout') return result
      if (result.outcome === 'limit') {
        this.pause('Claude Code usage limit reached', result.resetsAt ? result.resetsAt * 1000 + 5000 : undefined)
        await this.whileRunning(guard)
        if (task.cell) throw new Restart('usage limit')
        continue
      }
      if (result.outcome === 'unavailable') {
        this.pause(result.message!)
        await this.whileRunning(guard)
        if (task.cell) throw new Restart(result.message!)
        continue
      }
      const message = lastLine(result.message ?? '')
      const program = splitModel(this.modelOf(task, role))?.service ?? 'Claude Code'
      if (task.cell) {
        if (this.task(task.id).restarts < MAX_CRASH_RESTARTS) throw new Restart(`${program} failed: ${message}`)
        throw new NeedsHuman('crash', `${program} kept failing: ${message}`)
      }
      if (crashed) throw new NeedsHuman('crash', `${program} failed twice: ${message}`)
      crashed = true
    }
  }

  private modelOf(task: Task, role: Role) { return role === 'dev' ? this.harness(task).model : this.harness(task).reviewer?.model }

  private async whileRunning(guard: () => void) {
    guard()
    while (this.state.status === 'paused' && !this.stopping) {
      await new Promise<void>((resolve) => this.wake.push(resolve))
      guard()
    }
  }

  private async onOwnBranch(id: string) {
    const current = (await tryGit(this.worktree(id), 'symbolic-ref', '--short', '-q', 'HEAD')).stdout.trim()
    if (current !== this.task(id).branch) throw new NeedsHuman('criteria', `the worktree is no longer on its branch ${this.task(id).branch}`)
  }

  private async check(task: Task, cwd: string, slot: number, signal: AbortSignal, timedOut: boolean): Promise<{ reason?: string; criteria: CriterionResult[]; violations?: string[] }> {
    const startSha = this.task(task.id).startSha!
    await this.onOwnBranch(task.id)
    await commitAll(cwd, `${task.title}\n\nOcttum task ${task.id}`)
    const touched = matching(await changedFiles(cwd, startSha), [...task.protected, ...this.state.config.protected])
    if (touched.length) {
      // Restored so that a later check cannot pass with altered tests.
      await restoreFiles(cwd, startSha, touched)
      return { reason: `protected files were changed: ${touched.join(', ')}. They were restored; leave them as they are.`, criteria: [], violations: touched }
    }
    if (timedOut) return { reason: `the agent did not finish in ${task.timeoutMinutes} minutes`, criteria: [] }
    const began = Date.now()
    let criteria = await this.runCriteria(task, cwd, slot, signal)
    if (!signal.aborted) await discardChanges(cwd)
    if (this.wokeAt >= began && !signal.aborted) {
      if (task.cell) throw new Restart(SLEPT)
      criteria = await this.runCriteria(task, cwd, slot, signal)
      if (!signal.aborted) await discardChanges(cwd)
    }
    const failed = criteria.filter((c) => !c.ok)
    return { reason: failed.length ? `failed: ${failed.map((c) => c.name).join(', ')}` : undefined, criteria }
  }

  private async runCriteria(task: Task, cwd: string, slot: number, signal: AbortSignal): Promise<CriterionResult[]> {
    const results: CriterionResult[] = []
    if (task.cell) await overlay(cwd, this.state.baseSha, this.state.comparison!.hiddenTests)
    for (const { name, command } of task.acceptance) {
      if (signal.aborted) break
      const result = await this.shell(command, cwd, slot, task.verifyTimeoutMinutes, signal)
      results.push({ name, command, ok: result.code === 0 && !result.timedOut, timedOut: result.timedOut, output: result.output.slice(-4000) })
    }
    return results
  }

  private shell(command: string, cwd: string, slot: number, minutes: number, signal: AbortSignal) {
    return exec(command, [], { cwd, shell: true, signal, timeoutMs: minutes * 60_000, env: { ...process.env, OCTTUM_SLOT: String(slot) } })
  }

  private async warn(task: Task) {
    const cwd = this.worktree(task.id)
    const since = this.task(task.id).startSha!
    const globs = [...task.protected, ...this.state.config.protected]
    const files = await changedFiles(cwd, since)
    const warnings: string[] = []
    if (!globs.length) warnings.push('no protected files: the agent could change the tests that prove it')
    const touched = matching(files, globs)
    if (touched.length) warnings.push(`protected files changed by hand: ${touched.join(', ')}`)
    const setup = await testSetupChanges(cwd, since, files)
    if (setup.length) warnings.push(`changed how tests run: ${setup.join(', ')}`)
    this.log.append({ type: 'warnings', data: { warnings } }, task.id)
  }

  /** Removes worktrees and keeps branches. Skips any worktree with uncommitted work. */
  async clean(): Promise<{ removed: string[]; kept: string[] }> {
    const removed: string[] = []
    const kept: string[] = []
    const folder = join(this.repo, '.worktrees', this.log.run)
    for (const id of existsSync(folder) ? readdirSync(folder).sort() : []) {
      const path = join(folder, id)
      if (await isDirty(path)) { kept.push(id); continue }
      // --force is needed for ignored files such as node_modules.
      await git(this.repo, 'worktree', 'remove', '--force', path)
      removed.push(id)
    }
    return { removed, kept }
  }
}

const MAX_DIFF = 100_000
const criteriaList = (task: Task) => task.acceptance.map((c) => `- ${c.name}: \`${c.command}\``).join('\n')
const lastLine = (text: string) => text.trim().split('\n').at(-1)?.slice(0, 300) ?? ''

function doneMeans(task: Task, hidden: boolean): string {
  return hidden
    ? `## Done means\nEverything asked above works. Tests that are not in this folder check it after you finish.`
    : `## Done means\nThese commands succeed in this folder:\n${criteriaList(task)}`
}

function firstPrompt(task: Task, globs: string[], hidden: boolean): string {
  const keep = globs.length ? `\nDo not change files matching: ${globs.join(', ')}.` : ''
  return `# ${task.title}\n\n${task.body}\n\n${doneMeans(task, hidden)}\n\nWork only inside this folder. Do not create branches; your changes are committed for you.${keep}`
}
