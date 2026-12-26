import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { runAgent } from './claude.ts'
import { exec } from './exec.ts'
import {
  addWorktree, changedFiles, commitAll, discardChanges, git, head, ignoreLocally, isDirty, matching, mergeBranch, restoreFiles, testSetupChanges, tryGit,
} from './git.ts'
import { RunLog, type CriterionResult, type LoggedEvent, type RunState, type TaskStatus } from './log.ts'
import type { Config, Task } from './tasks.ts'

export const MAX_ATTEMPTS = 3

/** The task cannot go on without a person. The message says why. */
class NeedsHuman extends Error {}
/** The run is stopping, or the task was cancelled. */
class Stopped extends Error {}

const ENDED_BADLY: TaskStatus[] = ['needs_human', 'blocked', 'cancelled']
const IN_PROGRESS: TaskStatus[] = ['preparing', 'running', 'verifying']

export class Engine {
  readonly repo: string
  readonly log: RunLog
  private active = new Map<string, { slot: number; abort: AbortController; done: Promise<void> }>()
  private stopping = false
  private wake: (() => void)[] = []
  private resumeTimer?: NodeJS.Timeout
  private gitQueue: Promise<unknown> = Promise.resolve()
  private finish?: () => void

  private constructor(repo: string, log: RunLog) {
    this.repo = repo
    this.log = log
  }

  static async create(repo: string, tasks: Task[], config: Config, onEvent?: (e: LoggedEvent) => void): Promise<Engine> {
    const base = config.base ?? ((await tryGit(repo, 'symbolic-ref', '--short', '-q', 'HEAD')).stdout.trim() || 'HEAD')
    const baseSha = await git(repo, 'rev-parse', '--verify', `${base}^{commit}`)
    await ignoreLocally(repo)
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
    let run = stamp
    for (let n = 2; existsSync(join(repo, '.cadenza', 'runs', run)); n++) run = `${stamp}-${n}`
    const log = new RunLog(repo, run)
    log.onEvent = onEvent
    log.lock()
    log.append({ type: 'run_created', data: { tasks, config, base, baseSha } })
    return new Engine(repo, log)
  }

  /** Opens an existing run. Work interrupted by a crash or Ctrl+C goes back to the queue. */
  static open(repo: string, run: string, onEvent?: (e: LoggedEvent) => void): Engine {
    new RunLog(repo, run).lockIfExists()
    const log = RunLog.open(repo, run)
    log.onEvent = onEvent
    const engine = new Engine(repo, log)
    for (const task of Object.values(log.state.tasks)) if (IN_PROGRESS.includes(task.status)) engine.setStatus(task.id, 'queued')
    return engine
  }

  get state(): RunState { return this.log.state }
  worktree(id: string) { return join(this.repo, '.worktrees', this.log.run, id) }
  close() { this.log.unlock() }

  /** Runs until nothing else can start. */
  async start(): Promise<RunState> {
    this.log.append({ type: 'run_status', data: { status: 'running' } })
    await new Promise<void>((resolve) => {
      this.finish = resolve
      this.pump()
    })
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

  retry(id: string, message?: string) {
    const task = this.task(id)
    if (task.status !== 'needs_human' && task.status !== 'cancelled') throw new Error(`${id} is ${task.status}; only a task that needs you can be retried`)
    this.log.append({ type: 'attempts_reset', data: { message } }, id)
    this.setStatus(id, 'queued')
    this.pump()
  }

  /** Re-runs only the criteria, on whatever a person left in the worktree. */
  async verify(id: string): Promise<boolean> {
    const state = this.task(id)
    const task = this.definition(id)
    if (!ENDED_BADLY.includes(state.status) || !state.startSha || !existsSync(this.worktree(id)))
      throw new Error(`${id} is ${state.status} and has no finished work to verify`)
    const previous = state.reason
    this.setStatus(id, 'verifying')
    const cwd = this.worktree(id)
    await this.onOwnBranch(id)
    await commitAll(cwd, `cadenza: manual changes to ${id}`)
    const criteria = await this.runCriteria(task, cwd, 1, new AbortController().signal)
    const ok = criteria.every((c) => c.ok)
    this.log.append({ type: 'attempt_finished', data: { ok, reason: ok ? undefined : 'failed again', sha: await head(cwd), criteria } }, id)
    if (ok) await this.warn(task)
    this.setStatus(id, ok ? 'verified' : 'needs_human', ok ? undefined : previous)
    return ok
  }

  // --- scheduling

  private task(id: string) {
    const task = this.state.tasks[id]
    if (!task) throw new Error(`Unknown task: ${id}`)
    return task
  }

  private definition(id: string) { return this.state.definitions.find((t) => t.id === id)! }

  private setStatus(id: string, status: TaskStatus, reason?: string) {
    this.log.append({ type: 'task_status', data: { status, reason } }, id)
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
        const denied = this.task(task.id).denied
        const hint = denied.length ? ` (denied tools: ${denied.join(', ')})` : ''
        this.setStatus(task.id, 'needs_human', error.message + hint)
      })
      .then(() => {
        this.active.delete(task.id)
        this.pump()
      })
    this.active.set(task.id, { slot, abort, done })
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
    else if (state.sessionId) resumePrompt = 'The work was interrupted. Check the current state of the files and finish the task.'

    while (this.task(task.id).attemptsInSet < MAX_ATTEMPTS) {
      await this.whileRunning(guard)
      this.setStatus(task.id, 'running')
      this.log.append({ type: 'attempt_started', data: {} }, task.id)
      const timedOut = (await this.agent(task, resumePrompt, signal, guard)) === 'timeout'
      guard()

      this.setStatus(task.id, 'verifying')
      const { reason, criteria } = await this.check(task, cwd, slot, signal, timedOut)
      guard()
      this.log.append({ type: 'attempt_finished', data: { ok: !reason, reason, sha: await head(cwd), criteria } }, task.id)
      if (!reason) {
        await this.warn(task)
        this.setStatus(task.id, 'verified')
        return
      }
      resumePrompt = `The task is not done yet: ${reason}\n${criteria.filter((c) => !c.ok).map((c) =>
        `\nCriterion "${c.name}" failed.\nCommand: ${c.command}\n${c.timedOut ? 'It did not finish in time.\n' : ''}Last output:\n${c.output.slice(-4000)}`).join('\n')}\n\nFix the cause and finish.`
      this.lastReason.set(task.id, reason)
    }
    throw new NeedsHuman(`${this.lastReason.get(task.id) ?? 'criteria not met'} after ${this.task(task.id).attemptsInSet} attempts`)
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
        if (conflict) throw new NeedsHuman(`the branches of its dependencies conflict (${dep})`)
      }
    })
    if (signal.aborted) throw new Stopped()
    const startSha = state.startSha ?? (await head(cwd))
    const setup = this.state.config.setup
    if (setup) {
      const result = await this.shell(setup, cwd, slot, 15, signal)
      if (signal.aborted) throw new Stopped()
      if (result.code !== 0) throw new NeedsHuman(`setup failed: ${lastLine(result.output)}`)
    }
    if (!first) return
    this.setStatus(task.id, 'verifying')
    const baseline = await this.runCriteria(task, cwd, slot, signal)
    if (signal.aborted) throw new Stopped()
    await discardChanges(cwd)
    this.log.append({ type: 'prepared', data: { startSha } }, task.id)
    if (baseline.every((c) => c.ok)) throw new NeedsHuman('the criteria already pass before any work, so they prove nothing')
  }

  /** Runs the agent to the end of its turn. Usage limits and one crash do not count as attempts. */
  private async agent(task: Task, resumePrompt: string | undefined, signal: AbortSignal, guard: () => void): Promise<'done' | 'timeout'> {
    const { config } = this.state
    const commands = [...task.acceptance.map((c) => c.command), ...(config.setup ? [config.setup] : [])]
    const allowedTools = config.allowedTools ?? ['Read', 'Edit', 'Write', 'Glob', 'Grep', ...commands.map((c) => `Bash(${c})`)]
    let crashed = false
    for (let prompt = resumePrompt; ;) {
      const session = prompt ? this.task(task.id).sessionId : undefined
      const result = await runAgent({
        cwd: this.worktree(task.id), model: config.model, permissionMode: config.permissionMode, allowedTools, signal,
        prompt: session ? prompt! : firstPrompt(task) + (prompt ? `\n\n${prompt}` : ''), resume: session,
        timeoutMs: task.timeoutMinutes * 60_000, rawLog: join(this.log.dir, `${task.id}.${this.task(task.id).attempts + 1}.raw.jsonl`),
        onEvent: (event) => this.log.append({ type: 'agent', data: event }, task.id),
      })
      this.log.append({ type: 'agent_finished', data: { outcome: result.outcome, usage: result.usage, durationMs: result.durationMs, message: result.message } }, task.id)
      guard()
      if (result.outcome === 'done' || result.outcome === 'timeout') return result.outcome
      if (result.outcome === 'limit') {
        this.pause('Claude Code usage limit reached', result.resetsAt ? result.resetsAt * 1000 + 5000 : undefined)
        await this.whileRunning(guard)
      } else {
        if (crashed) throw new NeedsHuman(`Claude Code failed twice: ${lastLine(result.message ?? '')}`)
        crashed = true
      }
      prompt ??= 'The work was interrupted. Check the current state of the files and finish the task.'
    }
  }

  private async whileRunning(guard: () => void) {
    guard()
    while (this.state.status === 'paused' && !this.stopping) {
      await new Promise<void>((resolve) => this.wake.push(resolve))
      guard()
    }
  }

  private async onOwnBranch(id: string) {
    const current = (await tryGit(this.worktree(id), 'symbolic-ref', '--short', '-q', 'HEAD')).stdout.trim()
    if (current !== this.task(id).branch) throw new NeedsHuman(`the worktree is no longer on its branch ${this.task(id).branch}`)
  }

  private async check(task: Task, cwd: string, slot: number, signal: AbortSignal, timedOut: boolean): Promise<{ reason?: string; criteria: CriterionResult[] }> {
    const startSha = this.task(task.id).startSha!
    await this.onOwnBranch(task.id)
    await commitAll(cwd, `${task.title}\n\nCadenza task ${task.id}`)
    const touched = matching(await changedFiles(cwd, startSha), [...task.protected, ...this.state.config.protected])
    if (touched.length) {
      // Restored so that a later check cannot pass with altered tests.
      await restoreFiles(cwd, startSha, touched)
      return { reason: `protected files were changed: ${touched.join(', ')}. They were restored; leave them as they are.`, criteria: [] }
    }
    if (timedOut) return { reason: `the agent did not finish in ${task.timeoutMinutes} minutes`, criteria: [] }
    const criteria = await this.runCriteria(task, cwd, slot, signal)
    if (!signal.aborted) await discardChanges(cwd)
    const failed = criteria.filter((c) => !c.ok)
    return { reason: failed.length ? `failed: ${failed.map((c) => c.name).join(', ')}` : undefined, criteria }
  }

  private async runCriteria(task: Task, cwd: string, slot: number, signal: AbortSignal): Promise<CriterionResult[]> {
    const results: CriterionResult[] = []
    for (const { name, command } of task.acceptance) {
      if (signal.aborted) break
      const result = await this.shell(command, cwd, slot, task.verifyTimeoutMinutes, signal)
      results.push({ name, command, ok: result.code === 0 && !result.timedOut, timedOut: result.timedOut, output: result.output.slice(-4000) })
    }
    return results
  }

  private shell(command: string, cwd: string, slot: number, minutes: number, signal: AbortSignal) {
    return exec(command, [], { cwd, shell: true, signal, timeoutMs: minutes * 60_000, env: { ...process.env, CADENZA_SLOT: String(slot) } })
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
    for (const { id } of this.state.definitions) {
      const path = this.worktree(id)
      if (!existsSync(path)) continue
      if (await isDirty(path)) { kept.push(id); continue }
      // --force is needed for ignored files such as node_modules.
      await git(this.repo, 'worktree', 'remove', '--force', path)
      removed.push(id)
    }
    return { removed, kept }
  }
}

const lastLine = (text: string) => text.trim().split('\n').at(-1)?.slice(0, 300) ?? ''

function firstPrompt(task: Task): string {
  const globs = task.protected.length ? `\nDo not change files matching: ${task.protected.join(', ')}.` : ''
  return `# ${task.title}\n\n${task.body}\n\n## Done means\nThese commands succeed in this folder:\n${
    task.acceptance.map((c) => `- ${c.name}: \`${c.command}\``).join('\n')}\n\nWork only inside this folder. Do not create branches; your changes are committed for you.${globs}`
}
