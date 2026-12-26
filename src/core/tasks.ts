import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'

export type Criterion = { name: string; command: string }
export type Task = {
  id: string
  title: string
  body: string
  dependsOn: string[]
  acceptance: Criterion[]
  protected: string[]
  timeoutMinutes: number
  verifyTimeoutMinutes: number
}
export type Config = {
  concurrency: number
  setup?: string
  base?: string
  model?: string
  permissionMode: string
  allowedTools?: string[]
  protected: string[]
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
const isPositive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

function readYaml(text: string, where: string, problems: string[]): Raw {
  try {
    const value: unknown = parse(text) ?? {}
    if (typeof value === 'object' && !Array.isArray(value)) return value as Raw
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
  if (!isText(id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) problems.push(`${where}: "id" must use only a-z, 0-9 and single hyphens`)
  if (!isText(title)) problems.push(`${where}: "title" is required`)
  if (!isTextList(deps)) problems.push(`${where}: "depends_on" must be a list of ids`)
  if (!isTextList(globs)) problems.push(`${where}: "protected" must be a list of globs`)
  if (!isPositive(time) || !isPositive(verify)) problems.push(`${where}: timeouts must be positive numbers`)
  const list = raw.acceptance
  if (!Array.isArray(list) || list.length === 0) problems.push(`${where}: "acceptance" needs at least one criterion`)
  else if (!list.every((c) => isText(c?.name) && isText(c?.command))) problems.push(`${where}: each acceptance criterion needs "name" and "command"`)
  const body = match[2]!.trim()
  if (!body) problems.push(`${where}: the description under the front matter is empty`)
  if (problems.length > before) return
  return {
    id: id as string, title: title as string, body, dependsOn: [...new Set(deps as string[])],
    acceptance: (list as Criterion[]).map(({ name, command }) => ({ name, command })),
    protected: globs as string[], timeoutMinutes: time as number, verifyTimeoutMinutes: verify as number,
  }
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

export function loadConfig(repo: string): Config {
  const file = join(repo, '.cadenza', 'config.yaml')
  const problems: string[] = []
  const where = '.cadenza/config.yaml'
  const raw = existsSync(file) ? readYaml(readFileSync(file, 'utf8'), where, problems) : {}
  unknownKeys(raw, ['concurrency', 'setup', 'base', 'model', 'permission_mode', 'allowed_tools', 'protected'], where, problems)
  const { concurrency = 3, permission_mode: mode = 'acceptEdits', allowed_tools: tools, protected: globs = [] } = raw
  if (!isPositive(concurrency) || !Number.isInteger(concurrency)) problems.push(`${where}: "concurrency" must be a whole number above 0`)
  if (!isText(mode)) problems.push(`${where}: "permission_mode" must be text`)
  if (tools !== undefined && !isTextList(tools)) problems.push(`${where}: "allowed_tools" must be a list`)
  if (!isTextList(globs)) problems.push(`${where}: "protected" must be a list of globs`)
  for (const key of ['setup', 'base', 'model']) if (raw[key] !== undefined && !isText(raw[key])) problems.push(`${where}: "${key}" must be text`)
  if (problems.length) throw new ValidationError(problems)
  return {
    concurrency: concurrency as number, permissionMode: mode as string, protected: globs as string[],
    setup: raw.setup as string | undefined, base: raw.base as string | undefined, model: raw.model as string | undefined,
    allowedTools: tools as string[] | undefined,
  }
}
