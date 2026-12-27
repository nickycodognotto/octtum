import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { parse } from 'yaml'
import { splitModel } from './services.ts'

export type Criterion = {
  name: string
  command: string
  /** Plain sentences on what the command checks, for people who do not read code. */
  proves?: string[]
}
export type Task = {
  id: string
  title: string
  body: string
  dependsOn: string[]
  acceptance: Criterion[]
  protected: string[]
  timeoutMinutes: number
  verifyTimeoutMinutes: number
  /** Set when this is one execution of a comparison. */
  cell?: { task: string; config: string; repetition: number; /** Neutral name for branch and folder: agents can see it. */ slug: string }
}
export type Instructions = { source: 'project' | 'none' } | { source: 'file'; name: string; text: string }
/** Everything about how the agents are run. Files are read at the start, so a run never changes midway. */
export type Harness = {
  model?: string
  permissionMode: string
  allowedTools?: string[]
  settings?: Record<string, unknown>
  instructions: Instructions
  reviewer?: { model?: string }
}
export type Config = {
  concurrency: number
  setup?: string
  base?: string
  protected: string[]
  harness: Harness
  /** Runs every test of the project when the work is joined, besides the checks of each task. */
  allTests?: string
}
export type Experiment = {
  name: string
  question?: string
  repetitions: number
  concurrency?: number
  harnesses: Record<string, Harness>
  tasks: Task[]
  /** Absolute paths that would tell an agent it is part of an experiment. */
  files: string[]
  /** Absolute paths of tests that are only present while Octtum checks the work. */
  hiddenTests: string[]
}

export class ValidationError extends Error {
  problems: string[]
  constructor(problems: string[]) {
    super(problems.join('\n'))
    this.problems = problems
  }
}

type Raw = Record<string, unknown>
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
const isTextList = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText)
const isRecord = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)
const isPositive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

function readYaml(text: string, where: string, problems: string[]): Raw {
  try {
    const value: unknown = parse(text) ?? {}
    if (isRecord(value)) return value
    problems.push(`${where}: expected key: value pairs`)
  } catch (error) {
    problems.push(`${where}: ${(error as Error).message.split('\n')[0]}`)
  }
  return {}
}

function unknownKeys(raw: Raw, known: string[], where: string, problems: string[]) {
  for (const key of Object.keys(raw)) if (!known.includes(key)) problems.push(`${where}: unknown field "${key}"`)
}

export function parseTask(text: string, where: string, problems: string[]): Task | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text)
  if (!match) {
    problems.push(`${where}: missing front matter between --- lines`)
    return
  }
  const before = problems.length
  const raw = readYaml(match[1]!, where, problems)
  if (problems.length > before) return
  unknownKeys(raw, ['id', 'title', 'depends_on', 'acceptance', 'protected', 'timeout_minutes', 'verify_timeout_minutes'], where, problems)
  const { id, title, depends_on: deps = [], protected: globs = [], timeout_minutes: time = 20, verify_timeout_minutes: verify = 5 } = raw
  if (!isText(id) || !NAME.test(id)) problems.push(`${where}: "id" must use only a-z, 0-9 and single hyphens`)
  if (!isText(title)) problems.push(`${where}: "title" is required`)
  if (!isTextList(deps)) problems.push(`${where}: "depends_on" must be a list of ids`)
  if (!isTextList(globs)) problems.push(`${where}: "protected" must be a list of globs`)
  if (!isPositive(time) || !isPositive(verify)) problems.push(`${where}: timeouts must be positive numbers`)
  const list = raw.acceptance
  if (!Array.isArray(list) || list.length === 0) problems.push(`${where}: "acceptance" needs at least one criterion`)
  else if (!list.every((c) => isText(c?.name) && isText(c?.command))) problems.push(`${where}: each acceptance criterion needs "name" and "command"`)
  else if (!list.every((c) => c.proves === undefined || isTextList(c.proves))) problems.push(`${where}: "proves" must be a list of sentences`)
  const body = match[2]!.trim()
  if (!body) problems.push(`${where}: the description under the front matter is empty`)
  if (problems.length > before) return
  return {
    id: id as string, title: title as string, body, dependsOn: [...new Set(deps as string[])],
    acceptance: (list as Criterion[]).map(({ name, command, proves }) => ({ name, command, ...(proves ? { proves } : {}) })),
    protected: globs as string[], timeoutMinutes: time as number, verifyTimeoutMinutes: verify as number,
  }
}

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
export type PlanOptions = { /** What runs every test of the project. */ command?: string; /** Whether the person wants that at the end. Absent: nobody asked yet. */ run?: boolean }
/** The README of a plan can begin with choices for the whole plan. */
export function readPlanOptions(readme: string, problems: string[] = []): PlanOptions & { text: string } {
  const match = FRONT.exec(readme)
  if (!match) return { text: readme }
  const where = 'README.md'
  const raw = readYaml(match[1]!, where, problems)
  unknownKeys(raw, ['all_tests', 'run_all_tests'], where, problems)
  const { all_tests: command, run_all_tests: run } = raw
  if (command !== undefined && !isText(command)) problems.push(`${where}: "all_tests" must be text`)
  if (run !== undefined && typeof run !== 'boolean') problems.push(`${where}: "run_all_tests" must be text, true or false`)
  return { command: isText(command) ? command : undefined, run: typeof run === 'boolean' ? run : undefined, text: readme.slice(match[0].length).trimStart() }
}
export const writePlanOptions = (readme: string, { command, run }: PlanOptions) => `---\nall_tests: ${JSON.stringify(command)}\nrun_all_tests: ${run}\n---\n${readPlanOptions(readme).text}`
/** The command for the end, when the plan of these tasks asks for it. */
export function allTestsOf(folder: string): string | undefined {
  const file = existsSync(folder) && readdirSync(folder).find((f) => f.toLowerCase() === 'readme.md')
  const { command, run } = file ? readPlanOptions(readFileSync(join(folder, file), 'utf8')) : {}
  return run ? command : undefined
}

function findCycle(tasks: Map<string, Task>): string[] | undefined {
  const done = new Set<string>()
  const visit = (id: string, path: string[]): string[] | undefined => {
    if (path.includes(id)) return [...path.slice(path.indexOf(id)), id]
    if (done.has(id)) return
    for (const dep of tasks.get(id)?.dependsOn ?? []) {
      const cycle = visit(dep, [...path, id])
      if (cycle) return cycle
    }
    done.add(id)
  }
  for (const id of tasks.keys()) {
    const cycle = visit(id, [])
    if (cycle) return cycle
  }
}

export function loadTasks(folder: string): Task[] {
  if (!existsSync(folder)) throw new ValidationError([`folder not found: ${folder}`])
  const problems: string[] = []
  const files = readdirSync(folder).filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md').sort()
  if (files.length === 0) problems.push(`no task files (*.md) in ${folder}`)
  const tasks = new Map<string, Task>()
  for (const file of files) {
    const task = parseTask(readFileSync(join(folder, file), 'utf8'), file, problems)
    if (!task) continue
    if (tasks.has(task.id)) problems.push(`${file}: duplicate id "${task.id}"`)
    tasks.set(task.id, task)
  }
  if (problems.length === 0) {
    for (const task of tasks.values())
      for (const dep of task.dependsOn) if (!tasks.has(dep)) problems.push(`${task.id}: depends on unknown task "${dep}"`)
    const cycle = findCycle(tasks)
    if (cycle) problems.push(`dependency cycle: ${cycle.join(' -> ')}`)
  }
  if (problems.length) throw new ValidationError(problems)
  return [...tasks.values()]
}

export function loadConfig(repo: string, usual = 3): Config {
  const file = join(repo, '.octtum', 'config.yaml')
  const problems: string[] = []
  const where = '.octtum/config.yaml'
  const raw = existsSync(file) ? readYaml(readFileSync(file, 'utf8'), where, problems) : {}
  unknownKeys(raw, ['concurrency', 'setup', 'base', 'protected', ...HARNESS_KEYS], where, problems)
  const { concurrency = usual, protected: globs = [] } = raw
  const harness = parseHarness(raw, repo, where, problems)
  if (!isPositive(concurrency) || !Number.isInteger(concurrency)) problems.push(`${where}: "concurrency" must be a whole number above 0`)
  if (!isTextList(globs)) problems.push(`${where}: "protected" must be a list of globs`)
  for (const key of ['setup', 'base']) if (raw[key] !== undefined && !isText(raw[key])) problems.push(`${where}: "${key}" must be text`)
  if (problems.length) throw new ValidationError(problems)
  return {
    concurrency: concurrency as number, protected: globs as string[], harness,
    setup: raw.setup as string | undefined, base: raw.base as string | undefined,
  }
}

const HARNESS_KEYS = ['model', 'permission_mode', 'allowed_tools', 'settings', 'instructions', 'reviewer']

function parseHarness(raw: Raw, folder: string, where: string, problems: string[]): Harness {
  const { model, permission_mode: mode = 'acceptEdits', allowed_tools: tools, settings: settingsFile, instructions: source = 'project', reviewer } = raw
  if (model !== undefined && !isText(model)) problems.push(`${where}: "model" must be text`)
  if (!isText(mode)) problems.push(`${where}: "permission_mode" must be text`)
  if (tools !== undefined && !isTextList(tools)) problems.push(`${where}: "allowed_tools" must be a list`)
  const read = (key: string, file: unknown): string | undefined => {
    if (!isText(file)) problems.push(`${where}: "${key}" must be a file path`)
    else if (!existsSync(resolve(folder, file))) problems.push(`${where}: "${key}" file not found: ${file}`)
    else return readFileSync(resolve(folder, file), 'utf8')
  }
  if (settingsFile !== undefined && isText(model) && (splitModel(model)?.service ?? 'anthropic') !== 'anthropic') problems.push(`${where}: "settings" only works with Claude Code`)
  let settings: Raw | undefined
  if (settingsFile !== undefined) {
    const text = read('settings', settingsFile)
    try {
      const value: unknown = text === undefined ? undefined : JSON.parse(text)
      if (isRecord(value)) settings = value
      else if (text !== undefined) problems.push(`${where}: "settings" must contain a JSON object`)
    } catch { problems.push(`${where}: "settings" is not valid JSON`) }
  }
  let instructions: Instructions = { source: 'project' }
  if (source === 'none') instructions = { source }
  else if (source !== 'project') instructions = { source: 'file', name: isText(source) ? basename(source) : '', text: read('instructions', source) ?? '' }
  if (reviewer !== undefined) {
    if (!isRecord(reviewer) || (reviewer.model !== undefined && !isText(reviewer.model))) problems.push(`${where}: "reviewer" must look like { model: opus }`)
    else unknownKeys(reviewer, ['model'], `${where} reviewer`, problems)
  }
  return {
    model: model as string | undefined, permissionMode: mode as string, allowedTools: tools as string[] | undefined,
    settings, instructions, reviewer: reviewer as Harness['reviewer'],
  }
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/

export function loadExperiment(file: string): Experiment {
  if (!existsSync(file)) throw new ValidationError([`experiment file not found: ${file}`])
  const problems: string[] = []
  const where = basename(file)
  const folder = dirname(file)
  const raw = readYaml(readFileSync(file, 'utf8'), where, problems)
  unknownKeys(raw, ['name', 'question', 'tasks', 'repetitions', 'concurrency', 'configs', 'hide', 'hidden_tests'], where, problems)
  const { name, question, tasks: taskFolder, repetitions = 3, concurrency, configs, hide = [], hidden_tests: hiddenTests = [] } = raw
  if (!isText(name)) problems.push(`${where}: "name" is required`)
  if (question !== undefined && !isText(question)) problems.push(`${where}: "question" must be text`)
  for (const [key, value] of Object.entries({ repetitions, concurrency }))
    if (value !== undefined && (!isPositive(value) || !Number.isInteger(value))) problems.push(`${where}: "${key}" must be a whole number above 0`)
  const harnesses: Record<string, Harness> = {}
  if (!isRecord(configs) || Object.keys(configs).length < 2) problems.push(`${where}: "configs" needs at least two configurations`)
  else for (const [id, value] of Object.entries(configs)) {
    const place = `${where} ${id}`
    if (!NAME.test(id)) problems.push(`${place}: names must use only a-z, 0-9 and single hyphens`)
    if (value !== null && !isRecord(value)) { problems.push(`${place}: expected key: value pairs`); continue }
    unknownKeys(value ?? {}, HARNESS_KEYS, place, problems)
    harnesses[id] = parseHarness(value ?? {}, folder, place, problems)
  }
  const files = [resolve(file)]
  const paths = (key: string, value: unknown) => {
    if (!isTextList(value)) problems.push(`${where}: "${key}" must be a list of paths`)
    else for (const path of value) if (!existsSync(resolve(folder, path))) problems.push(`${where}: "${key}" path not found: ${path}`)
    return isTextList(value) ? value.map((path) => resolve(folder, path)) : []
  }
  files.push(...paths('hide', hide))
  const tests = paths('hidden_tests', hiddenTests)
  if (isRecord(configs)) for (const c of Object.values(configs)) if (isRecord(c))
    for (const f of [c.settings, c.instructions]) if (isText(f) && f !== 'project' && f !== 'none') files.push(resolve(folder, f))
  let tasks: Task[] = []
  if (!isText(taskFolder)) problems.push(`${where}: "tasks" must be the folder with the task files`)
  else try {
    tasks = loadTasks(resolve(folder, taskFolder))
    files.push(...readdirSync(resolve(folder, taskFolder)).filter((f) => f.endsWith('.md')).map((f) => resolve(folder, taskFolder, f)))
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error
    problems.push(...error.problems)
  }
  for (const task of tasks) if (task.dependsOn.length) problems.push(`${task.id}: "depends_on" is not allowed in a comparison; tasks must be independent`)
  if (problems.length) throw new ValidationError(problems)
  return { name: name as string, question: question as string | undefined, repetitions: repetitions as number, concurrency: concurrency as number | undefined, harnesses, tasks, files, hiddenTests: tests }
}

/** One task per execution. The order of configurations rotates, so none always runs first. */
export function matrix(experiment: Pick<Experiment, 'harnesses' | 'repetitions' | 'tasks'>): Task[] {
  const configs = Object.keys(experiment.harnesses)
  const cells: Task[] = []
  for (let repetition = 1; repetition <= experiment.repetitions; repetition++)
    for (const [index, task] of experiment.tasks.entries())
      for (let i = 0; i < configs.length; i++) {
        const config = configs[(i + index + repetition) % configs.length]!
        cells.push({ ...task, id: `${task.id}--${config}--${repetition}`, cell: { task: task.id, config, repetition, slug: `${task.id}-${cells.length + 1}` } })
      }
  return cells
}
