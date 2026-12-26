import { spawn } from 'node:child_process'
import { cpSync, existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { claudeProblem } from '../core/claude.ts'
import { Engine, maxSessions } from '../core/engine.ts'
import { keepAwake } from '../core/exec.ts'
import { git, isDirty, repoRoot, tryGit } from '../core/git.ts'
import { lockOwner, type Comparison, type RunState } from '../core/log.ts'
import { loadConfig, loadExperiment, loadTasks, matrix, ValidationError, type Config, type Experiment, type Harness, type Task } from '../core/tasks.ts'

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
  configs?: { name: string; model?: string; reviewer?: string }[]
}
export type Status = {
  repo?: string
  name: string
  folder: string
  branch?: string
  dirty: boolean
  commits: boolean
  claude?: string
  config?: { concurrency: number; model?: string; reviewer?: string; problems: string[] }
  folders: { path: string; tasks: number }[]
  experiments: string[]
  runs: RunSummary[]
  sample: string
  isSample: boolean
}

/** An error that is the user's to fix, shown as it is. */
export class UserError extends Error {
  problems: string[]
  constructor(message: string, problems: string[] = []) {
    super(message)
    this.problems = problems
  }
}

const SAMPLE = join(import.meta.dirname, '..', '..', 'samples', 'text-tools')
export const RUN_ID = /^\d{14}(-\d+)?$/

export class Session {
  /** The folder Cadenza was started in, or the one opened later. */
  folder: string
  repo?: string
  sampleFolder = process.env.CADENZA_SAMPLE_DIR ?? join(homedir(), 'cadenza-sample')
  private engines = new Map<string, Engine>()
  private claude?: { at: number; problem?: string }

  constructor(folder: string) { this.folder = folder }

  async open(folder: string) {
    if (this.engines.size) throw new UserError('A run is in progress in this project. Stop it before opening another one.')
    const path = resolve(folder.replace(/^~(?=$|\/)/, homedir()))
    if (!existsSync(path) || !statSync(path).isDirectory()) throw new UserError(`Folder not found: ${path}`)
    this.folder = path
    this.repo = await repoRoot(path)
  }

  private get root(): string {
    if (!this.repo) throw new UserError('This folder is not a git repository.')
    return this.repo
  }

  private async claudeProblem(fresh = false) {
    if (fresh || !this.claude || Date.now() - this.claude.at > (this.claude.problem ? 3000 : 60_000))
      this.claude = { at: Date.now(), problem: await claudeProblem(this.folder) }
    return this.claude.problem
  }

  async status(): Promise<Status> {
    const { repo, folder } = this
    const status: Status = {
      repo, folder, name: basename(repo ?? folder), dirty: false, commits: false, claude: await this.claudeProblem(),
      folders: [], experiments: [], runs: [], sample: this.sampleFolder.replace(homedir(), '~'), isSample: repo !== undefined && existsSync(this.sampleFolder) && realpathSync(this.sampleFolder) === repo,
    }
    if (!repo) return status
    status.commits = (await tryGit(repo, 'rev-parse', '--verify', '--quiet', 'HEAD')).ok
    status.branch = (await tryGit(repo, 'symbolic-ref', '--short', '-q', 'HEAD')).stdout.trim() || undefined
    status.dirty = await isDirty(repo)
    try {
      const { concurrency, harness } = loadConfig(repo)
      status.config = { concurrency, model: harness.model, reviewer: harness.reviewer ? (harness.reviewer.model ?? 'default') : undefined, problems: [] }
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error
      status.config = { concurrency: 3, problems: error.problems }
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
    const dir = join(this.root, '.cadenza', 'runs')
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
    const config = loadConfig(repo)
    const harness = (s: Setup): Harness => ({ ...config.harness, model: s.model || undefined, reviewer: s.reviewer ? { model: s.reviewer === 'default' ? undefined : s.reviewer } : undefined })
    const wrap = (experiment: Experiment) => {
      const { name, question, repetitions, harnesses } = experiment
      const paths = (files: string[]) => files.map((f) => relative(repo, realpathSync(f)).replaceAll('\\', '/')).filter((f) => !f.startsWith('..'))
      return {
        tasks: matrix(experiment), source: experiment.tasks, config: { ...config, concurrency: experiment.concurrency ?? config.concurrency },
        comparison: { name, question, repetitions, harnesses, hidden: paths(experiment.files), hiddenTests: paths(experiment.hiddenTests) },
      }
    }
    if (request.kind === 'experiment') return wrap(loadExperiment(inside(request.file)))
    if (!whole(request.concurrency, 10)) throw new UserError('Choose between 1 and 10 agents at the same time.')
    const folder = inside(request.folder)
    const tasks = loadTasks(folder)
    if (request.kind === 'tasks') return { tasks, source: tasks, config: { ...config, concurrency: request.concurrency, harness: harness(request.setup) } }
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
      executions: tasks.length, concurrency: config.concurrency, setup: config.setup,
      sessions: tasks.reduce((n, t) => n + maxSessions(t.cell ? comparison!.harnesses[t.cell.config]! : config.harness), 0),
      configs: comparison && Object.entries(comparison.harnesses).map(([name, h]) => ({ name, model: h.model, reviewer: h.reviewer && (h.reviewer.model ?? 'default') })),
    }
  }

  async start(request: StartRequest): Promise<string> {
    const { tasks, config, comparison } = await this.prepare(request)
    await this.ready()
    const engine = await Engine.create(this.root, tasks, config, undefined, comparison)
    this.drive(engine)
    return engine.log.run
  }

  private async ready() {
    const problem = await this.claudeProblem(true)
    if (problem) throw new UserError(problem)
  }

  private drive(engine: Engine) {
    const run = engine.log.run
    this.engines.set(run, engine)
    const sleepAgain = keepAwake()
    engine.start().catch((error: Error) => console.error(`Run ${run} stopped: ${error.message}`)).finally(() => {
      sleepAgain()
      engine.close()
      this.engines.delete(run)
    })
  }

  // --- acting on a run

  private async reopen(run: string): Promise<Engine> {
    if (this.control(run) === 'terminal') throw new UserError('This run is controlled by a terminal. Use the command shown on the screen.')
    await this.ready()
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

  state(run: string): RunState {
    const file = join(this.root, '.cadenza', 'runs', run, 'state.json')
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

  /** Copies the bundled example to a folder of its own and opens it. */
  async openSample() {
    const target = this.sampleFolder
    if (!existsSync(target)) {
      cpSync(SAMPLE, target, { recursive: true })
      await git(target, 'init', '-q', '-b', 'main')
      await git(target, 'add', '-A')
      await git(target, '-c', 'user.name=Cadenza', '-c', 'user.email=cadenza@localhost', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Sample project')
    } else if (!existsSync(join(target, 'tasks')) || !(await repoRoot(target))) throw new UserError(`${target} already exists and is not the sample project. Move it and try again.`)
    await this.open(target)
  }

  async close() { await Promise.all([...this.engines.values()].map((e) => e.stop())) }
}

const whole = (n: unknown, max: number) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= max
