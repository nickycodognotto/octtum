import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { advise, type Advice } from '../core/advice.ts'
import { Architect } from '../core/architect.ts'
import { claudeProblem, modelsOf, modelsProblem } from '../core/engines/index.ts'
import { Engine, maxSessions } from '../core/engine.ts'
import { keepAwake } from '../core/exec.ts'
import { ending, FinishError, merge, pullRequest, dropPlans, type Ending } from '../core/finish.ts'
import { benchmark, estimate, keepEstimate, type Benchmark, type Estimate } from '../core/benchmark.ts'
import { GitHubLogin } from '../core/github.ts'
import { writePullText, type PullText } from '../core/pull-text.ts'
import { connected } from '../core/services.ts'
import { createRepo, git, hasGit, inRepo, isDirty, realPath, repoRoot, tryGit } from '../core/git.ts'
import { lockOwner, RunLog, type Comparison, type LoggedEvent, type RunState } from '../core/log.ts'
import { allTestsOf, loadConfig, loadExperiment, loadTasks, matrix, ValidationError, type Config, type Experiment, type Harness, type Task } from '../core/tasks.ts'

/** Who can act on a run: this interface, a terminal, or nobody because it is not running. */
export type Control = 'here' | 'terminal' | 'idle'
export type RunSummary = { id: string; title: string; comparison: boolean; status: RunState['status']; control: Control; counts: Record<string, number>; total: number }
export type Setup = { name?: string; model?: string; reviewer?: string }
export type StartRequest =
  | { kind: 'tasks'; folder: string; setup: Setup; concurrency: number }
  | { kind: 'compare'; folder: string; setups: Setup[]; repetitions: number; concurrency: number; question?: string }
  | { kind: 'experiment'; file: string }
export type Plan = {
  tasks: { id: string; title: string; dependsOn: string[]; acceptance: { name: string; command: string }[] }[]
  executions: number
  sessions: number
  concurrency: number
  setup?: string
  /** Runs when the work is joined. */
  allTests?: string
  /** What tasks like these used before. */
  estimate?: Estimate
  /** Setups that fit these tasks. Not for comparisons, where the setups are the question. */
  advice?: Advice
  configs?: { name: string; model?: string; reviewer?: string }[]
}
export type Status = {
  platform: NodeJS.Platform
  /** False when git itself is missing from the computer. */
  git: boolean
  repo?: string
  name: string
  folder: string
  branch?: string
  dirty: boolean
  commits: boolean
  claude?: string
  /** AI services with a key or an address, besides the login of Claude Code. */
  services: { id: string; name: string }[]
  config?: { concurrency: number; model?: string; reviewer?: string; problems: string[] }
  folders: { path: string; tasks: number }[]
  experiments: string[]
  runs: RunSummary[]
  /** An empty folder, which Octtum can prepare by itself. */
  empty: boolean
  /** There is a conversation with the Architect in this project. */
  talked: boolean
}

/** An error that is the user's to fix, shown as it is. */
export class UserError extends Error {
  problems: string[]
  constructor(message: string, problems: string[] = []) {
    super(message)
    this.problems = problems
  }
}

export const RUN_ID = /^\d{14}(-\d+)?$/

export class Session {
  /** The folder Octtum was started in, or the one opened later. Empty while the app has no project open. */
  folder: string
  repo?: string
  /** Agents at the same time, for projects that do not say. */
  usualConcurrency = 3
  keepAwake = keepAwake
  onEvent?: (engine: Engine, event: LoggedEvent) => void
  private engines = new Map<string, Engine>()
  private driving = new Set<Promise<void>>()
  private claude?: { at: number; problem?: string }

  constructor(folder = '') { this.folder = folder }

  /** The login of GitHub on this computer. */
  github = new GitHubLogin()
  private writing?: { run: string; abort: AbortController; done: Promise<PullText> }
  private finishing?: { abort: AbortController; done: Promise<unknown> }
  get busy() { return this.engines.size > 0 || Boolean(this.finishing) || Boolean(this.talk?.busy) }

  private talk?: Architect
  private talkRepo?: string
  /** The conversation of the open project. */
  get architect(): Architect {
    if (!this.talk || this.talkRepo !== this.root) {
      this.talk = new Architect(this.root, () => this.usualConcurrency)
      this.talkRepo = this.root
    }
    return this.talk
  }

  /** Only for an empty folder: committing files that the person did not choose could include secrets. */
  async createRepo() {
    if (!this.folder || !isEmpty(this.folder)) throw new UserError('Only an empty folder can be prepared here.')
    if (!(await hasGit())) throw new UserError('Git is not installed.')
    await createRepo(this.folder)
    await this.open(this.folder)
  }

  async open(folder: string) {
    if (this.busy) throw new UserError('A run is in progress in this project. Stop it before opening another one.')
    const path = resolve(folder.replace(/^~(?=$|\/)/, homedir()))
    if (!existsSync(path) || !statSync(path).isDirectory()) throw new UserError(`Folder not found: ${path}`)
    this.folder = path
    this.repo = (await hasGit()) ? await repoRoot(path) : undefined
  }

  /** Closes the project. Its files, runs and conversation stay in the folder. */
  leave() {
    if (this.busy) throw new UserError('Octtum is still working in this project. Stop it before removing the project.')
    this.folder = ''
    this.repo = undefined
  }

  private get root(): string {
    if (!this.repo) throw new UserError('This folder is not a git repository.')
    return this.repo
  }

  private async claudeProblem(fresh = false) {
    if (fresh || !this.claude || Date.now() - this.claude.at > (this.claude.problem ? 3000 : 60_000))
      this.claude = { at: Date.now(), problem: await claudeProblem(this.folder || homedir()) }
    return this.claude.problem
  }

  async status(): Promise<Status> {
    const { folder } = this
    // A folder can become a repository, or git can be installed, while Octtum is open.
    const git = this.repo !== undefined || (await hasGit())
    const repo = (this.repo ??= git && folder ? await repoRoot(folder) : undefined)
    const status: Status = {
      empty: Boolean(folder) && isEmpty(folder), talked: repo !== undefined && existsSync(join(repo, '.octtum', 'architect', 'chat.jsonl')),
      platform: process.platform, git, repo, folder, name: basename(repo ?? folder), dirty: false, commits: false, claude: await this.claudeProblem(), services: connected(),
      folders: [], experiments: [], runs: [],
    }
    if (!repo) return status
    status.commits = (await tryGit(repo, 'rev-parse', '--verify', '--quiet', 'HEAD')).ok
    status.branch = (await tryGit(repo, 'symbolic-ref', '--short', '-q', 'HEAD')).stdout.trim() || undefined
    status.dirty = await isDirty(repo)
    try {
      const { concurrency, harness } = loadConfig(repo, this.usualConcurrency)
      status.config = { concurrency, model: harness.model, reviewer: harness.reviewer ? (harness.reviewer.model ?? 'default') : undefined, problems: [] }
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error
      status.config = { concurrency: this.usualConcurrency, problems: error.problems }
    }
    this.scan(repo, '', 0, status)
    status.runs = this.runs()
    return status
  }

  /** Looks for folders with task files and for experiment files, a few levels deep. */
  private scan(repo: string, path: string, depth: number, out: Status) {
    let entries
    try { entries = readdirSync(join(repo, path), { withFileTypes: true }) } catch { return }
    let tasks = 0
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path ? `${path}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (depth < 4 && !entry.name.startsWith('.') && entry.name !== 'node_modules') this.scan(repo, file, depth + 1, out)
      } else if (/\.(md|ya?ml)$/.test(entry.name) && entry.name.toLowerCase() !== 'readme.md') {
        const start = readFileSync(join(repo, file), 'utf8').slice(0, 4000)
        if (entry.name.endsWith('.md')) { if (/^---\r?\n[\s\S]*?^acceptance:/m.test(start)) tasks++ }
        else if (/^configs:/m.test(start) && /^tasks:/m.test(start)) out.experiments.push(file)
      }
    }
    if (tasks) out.folders.push({ path: path || '.', tasks })
  }

  control(run: string): Control {
    if (this.engines.has(run)) return 'here'
    return lockOwner(this.root, run) ? 'terminal' : 'idle'
  }

  runs(): RunSummary[] {
    const dir = join(this.root, '.octtum', 'runs')
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter((id) => RUN_ID.test(id)).sort().reverse().slice(0, 30).flatMap((id) => {
      try {
        const state = JSON.parse(readFileSync(join(dir, id, 'state.json'), 'utf8')) as RunState
        const counts: Record<string, number> = {}
        for (const t of Object.values(state.tasks)) counts[t.status] = (counts[t.status] ?? 0) + 1
        const title = state.comparison?.name ?? state.definitions.map((d) => d.title).join(', ')
        return [{ id, title, comparison: Boolean(state.comparison), status: state.status, control: this.control(id), counts, total: state.definitions.length }]
      } catch { return [] }
    })
  }

  // --- starting

  private async prepare(request: StartRequest): Promise<{ tasks: Task[]; config: Config; comparison?: Comparison; source: Task[] }> {
    const repo = this.root
    const inside = (path: string) => {
      const full = resolve(repo, path)
      if (relative(repo, full).startsWith('..')) throw new UserError('Choose a folder inside this project.')
      return full
    }
    const config = loadConfig(repo, this.usualConcurrency)
    const harness = (s: Setup): Harness => ({ ...config.harness, model: s.model || undefined, reviewer: s.reviewer ? { model: s.reviewer === 'default' ? undefined : s.reviewer } : undefined })
    const wrap = (experiment: Experiment) => {
      const { name, question, repetitions, harnesses } = experiment
      return {
        tasks: matrix(experiment), source: experiment.tasks, config: { ...config, concurrency: experiment.concurrency ?? config.concurrency },
        comparison: { name, question, repetitions, harnesses, hidden: inRepo(repo, experiment.files), hiddenTests: inRepo(repo, experiment.hiddenTests) },
      }
    }
    if (request.kind === 'experiment') return wrap(loadExperiment(inside(request.file)))
    if (!whole(request.concurrency, 10)) throw new UserError('Choose between 1 and 10 agents at the same time.')
    const folder = inside(request.folder)
    const tasks = loadTasks(folder)
    if (request.kind === 'tasks') return { tasks, source: tasks, config: { ...config, concurrency: request.concurrency, harness: harness(request.setup), allTests: allTestsOf(folder) } }
    if (!whole(request.repetitions, 10)) throw new UserError('Choose between 1 and 10 repetitions.')
    const problems = tasks.filter((t) => t.dependsOn.length).map((t) => `${t.id}: "depends_on" is not allowed in a comparison; tasks must be independent`)
    const names = request.setups.map((s) => (s.name ?? '').trim())
    if (names.length < 2) problems.push('A comparison needs at least two setups.')
    if (names.some((n) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(n))) problems.push('Setup names must use only a-z, 0-9 and single hyphens.')
    if (new Set(names).size !== names.length) problems.push('Each setup needs a different name.')
    if (problems.length) throw new ValidationError(problems)
    return wrap({
      name: names.join('-vs-'), question: request.question?.trim() || undefined, repetitions: request.repetitions, concurrency: request.concurrency, tasks,
      harnesses: Object.fromEntries(request.setups.map((s, i) => [names[i]!, harness(s)])), files: [folder], hiddenTests: [],
    })
  }

  async plan(request: StartRequest): Promise<Plan> {
    const { tasks, source, config, comparison } = await this.prepare(request)
    return {
      tasks: source.map(({ id, title, dependsOn, acceptance }) => ({ id, title, dependsOn, acceptance })),
      executions: tasks.length, concurrency: config.concurrency, setup: config.setup, allTests: config.allTests, estimate: comparison ? undefined : estimate(this.root, tasks.length, config), advice: comparison ? undefined : advise(source, loadConfig(this.root, this.usualConcurrency).concurrency),
      sessions: tasks.reduce((n, t) => n + maxSessions(t.cell ? comparison!.harnesses[t.cell.config]! : config.harness), 0),
      configs: comparison && Object.entries(comparison.harnesses).map(([name, h]) => ({ name, model: h.model, reviewer: h.reviewer && (h.reviewer.model ?? 'default') })),
    }
  }

  async start(request: StartRequest): Promise<string> {
    const { tasks, config, comparison } = await this.prepare(request)
    await this.ready(modelsOf(config, comparison))
    const before = comparison ? undefined : estimate(this.root, tasks.length, config)
    const engine = await Engine.create(this.root, tasks, config, undefined, comparison)
    keepEstimate(engine.log.dir, before)
    this.drive(engine)
    return engine.log.run
  }

  private async ready(models: (string | undefined)[]) {
    const problem = await modelsProblem(models, this.root)
    if (problem) throw new UserError(problem)
  }

  private drive(engine: Engine) {
    const run = engine.log.run
    this.engines.set(run, engine)
    const sleepAgain = this.keepAwake()
    engine.log.onEvent = (event) => this.onEvent?.(engine, event)
    const driving = engine.start().then(() => {}).catch((error: Error) => console.error(`Run ${run} stopped: ${error.message}`)).finally(() => {
      sleepAgain()
      engine.close()
      this.engines.delete(run)
      this.driving.delete(driving)
    })
    this.driving.add(driving)
  }

  // --- acting on a run

  private async reopen(run: string): Promise<Engine> {
    if (this.control(run) === 'terminal') throw new UserError('This run is controlled by a terminal. Use the command shown on the screen.')
    const { config, comparison } = RunLog.open(this.root, run).state
    await this.ready(modelsOf(config, comparison))
    // Another click may have opened it while the check above was running.
    return this.engines.get(run) ?? Engine.open(this.root, run)
  }

  async act(run: string, action: string, { task = '', message, allow }: { task?: string; message?: string; allow?: string[] }) {
    const live = this.engines.get(run)
    switch (action) {
      case 'pause': live?.pause('paused by you'); return
      case 'resume': {
        if (live) return live.unpause()
        const engine = await this.reopen(run)
        if (!this.engines.has(run)) this.drive(engine)
        return
      }
      case 'stop': await live?.stop(); return
      case 'cancel':
        if (!live) throw new UserError('The run is not in progress, so there is nothing to cancel.')
        return live.cancel(task)
      case 'hold': case 'note':
        if (!live) throw new UserError('The run is not in progress. Resume it first.')
        if (action === 'note' && !message?.trim()) throw new UserError('Write a message first.')
        try { return action === 'hold' ? await live.hold(task) : live.note(task, message!.trim().slice(0, 4000)) } catch (error) { throw new UserError((error as Error).message) }
      case 'retry': case 'verify': {
        const engine = live ?? await this.reopen(run)
        const own = !this.engines.has(run)
        this.engines.set(run, engine)
        try {
          if (allow && !(Array.isArray(allow) && allow.every((a) => /^Bash\([^\n*()]{1,200}\)$/.test(a)))) throw new Error('Only a single plain command can be allowed.')
          if (action === 'retry') engine.retry(task, message?.trim() || undefined, allow)
          else await engine.verify(task)
        } catch (error) {
          if (own) {
            engine.close()
            this.engines.delete(run)
          }
          throw new UserError((error as Error).message)
        }
        if (own) this.drive(engine)
        return
      }
      case 'open': {
        const path = this.worktree(run, task)
        if (!path) throw new UserError('The folder of this task no longer exists. Its work is on its branch.')
        const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
        spawn(command, [path], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
        return
      }
      default: throw new UserError(`Unknown action: ${action}`)
    }
  }

  ending(run: string): Promise<Ending> { return ending(this.root, this.state(run)) }

  benchmark(): Benchmark { return benchmark(this.root) }

  /** Takes the work of a run into the project, or sends it. Only when the person asks, one at a time. */
  async finish(run: string, action: string, { task, title, body, plans, byHand, skipAll }: { skipAll?: unknown; task?: unknown; title?: unknown; body?: unknown; plans?: unknown; byHand?: unknown }): Promise<{ url?: string }> {
    const state = this.state(run)
    if (state.comparison) throw new UserError('The work of a comparison is not meant to be merged.')
    if (this.finishing) throw new UserError('Octtum is already joining the work of a run. Wait for it to end.')
    const repo = this.root
    const abort = new AbortController()
    const work = async () => {
      if (action === 'merge') return void (await merge(repo, state, task ? String(task) : undefined, abort.signal, skipAll === true))
      if (action === 'pr') return pullRequest(repo, state, { title: String(title ?? '').trim().slice(0, 200) || state.definitions[0]!.title, body: String(body ?? '').slice(0, 20_000), plans: plans === true, byHand: byHand === true, skipAll: skipAll === true }, abort.signal)
      if (action === 'plans') return void (await dropPlans(repo, state))
      if (action === 'clean') {
        if (this.control(run) !== 'idle') throw new UserError('The run is still in progress.')
        const engine = Engine.open(repo, run)
        try { return void (await engine.clean()) } finally { engine.close() }
      }
      throw new UserError(`Unknown action: ${action}`)
    }
    const sleepAgain = this.keepAwake()
    const done = work()
    this.finishing = { abort, done }
    try { return (await done) ?? {} } catch (error) {
      throw error instanceof FinishError ? new UserError(error.message, error.problems) : error
    } finally {
      sleepAgain()
      this.finishing = undefined
    }
  }

  /** The text of a pull request. Asking twice for the same run waits for the same text. */
  async pullText(run: string): Promise<PullText> {
    const state = this.state(run)
    if (this.writing?.run !== run) {
      this.writing?.abort.abort()
      const abort = new AbortController()
      const mine = { run, abort, done: writePullText(this.root, state, abort.signal) }
      this.writing = mine
      mine.done.catch(() => {}).finally(() => { if (this.writing === mine) this.writing = undefined })
    }
    try { return await this.writing!.done } catch (error) { throw error instanceof FinishError ? new UserError(error.message, error.problems) : error }
  }
  stopWriting(run: string) { if (this.writing?.run === run) this.writing.abort.abort() }

  state(run: string): RunState {
    const file = join(this.root, '.octtum', 'runs', run, 'state.json')
    if (!RUN_ID.test(run) || !existsSync(file)) throw new UserError('This run does not exist in this project.')
    return JSON.parse(readFileSync(file, 'utf8'))
  }

  worktree(run: string, id: string): string | undefined {
    const task = this.state(run).tasks[id]
    const path = task && join(this.root, '.worktrees', run, basename(task.branch))
    return path && existsSync(path) ? path : undefined
  }

  async diff(run: string, id: string): Promise<{ text: string; cut: boolean }> {
    const task = this.state(run).tasks[id]
    if (!task?.startSha) return { text: '', cut: false }
    const result = await tryGit(this.root, 'diff', '--no-color', '--no-ext-diff', task.startSha, task.branch, '--')
    if (!result.ok) throw new UserError('The branch of this task was not found. It may have been deleted.')
    const MAX = 400_000
    return { text: result.stdout.slice(0, MAX), cut: result.stdout.length > MAX }
  }

  /** Stops the agents and leaves every run ready to be resumed. */
  async close() {
    this.finishing?.abort.abort()
    this.writing?.abort.abort()
    await Promise.all([this.writing?.done.catch(() => {}), this.github.cancel()])
    await this.finishing?.done.catch(() => {})
    await Promise.all([...[...this.engines.values()].map((e) => e.stop()), this.talk?.stop()])
    await Promise.all(this.driving)
  }
}

const isEmpty = (folder: string) => existsSync(folder) && readdirSync(folder).every((f) => ['.git', '.DS_Store', '.octtum', '.worktrees'].includes(f))
const whole = (n: unknown, max: number) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= max
