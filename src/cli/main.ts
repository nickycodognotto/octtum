#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { modelsOf, modelsProblem } from '../core/engines/index.ts'
import { Engine, maxSessions } from '../core/engine.ts'
import { keepAwake } from '../core/exec.ts'
import { isDirty, repoRoot } from '../core/git.ts'
import { RunLog, type RunState, type TaskState } from '../core/log.ts'
import { writeReport } from '../core/report.ts'
import { loadConfig, loadExperiment, loadTasks, matrix, ValidationError } from '../core/tasks.ts'

const HELP = `octtum - run task specs with parallel Claude Code agents and verify the results

  octtum check <folder>                   validate task files without starting anything
  octtum run <folder>                     run every task in the folder
  octtum compare <experiment.yaml> [--yes]  run the same tasks under several configurations
  octtum report <run> [--out <folder>]    write the report of a comparison
  octtum resume <run>                     continue an interrupted run
  octtum retry <run> <task> [-m "..."]    give the agent new attempts, with an optional message
  octtum verify <run> <task>              check your manual fix and continue the run
  octtum ui [--port <n>] [--no-open]      open the interface in the browser
  octtum export <run> --out <folder> [--yes]  write a recording that anyone can watch
  octtum clean <run>                      remove the worktrees of a run and keep its branches

Agents and criteria run with your user's permissions. Run only task files you trust.`

const LABEL: Record<TaskState['status'], string> = {
  queued: 'queued', preparing: 'preparing', running: 'running', verifying: 'checking', verified: 'VERIFIED',
  needs_human: 'NEEDS YOU', blocked: 'blocked', cancelled: 'cancelled',
}
const time = (ms: number) => `${Math.floor(ms / 60000)}m${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}s`
const tokens = (t: TaskState) => {
  const total = t.usage.input + t.usage.output + t.usage.cacheRead + t.usage.cacheWrite
  return total < 1000 ? String(total) : `${Math.round(total / 1000)}k`
}

/** One line per task, one mark per repetition: a comparison is too long for the full table. */
function grid(state: RunState): string {
  const configs = Object.keys(state.comparison!.harnesses)
  const mark = (t: TaskState) => t.status === 'verified' ? '+' : t.status === 'needs_human' ? (t.problem === 'criteria' ? 'x' : '!') : t.status === 'queued' ? '.' : '>'
  const rows = [['TASK', ...configs]]
  for (const task of new Set(state.definitions.map((d) => d.cell!.task)))
    rows.push([task, ...configs.map((c) => state.definitions.filter((d) => d.cell!.task === task && d.cell!.config === c)
      .sort((a, b) => a.cell!.repetition - b.cell!.repetition).map((d) => mark(state.tasks[d.id]!)).join(' '))])
  const done = Object.values(state.tasks).filter((t) => t.status === 'verified' || t.status === 'needs_human').length
  return `${align(rows)}\n${done} of ${state.definitions.length} done   + verified  x failed  ! not measured  > working  . queued`
}

function align(rows: string[][]): string {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)))
  return rows.map((r) => r.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd()).join('\n')
}

function table(state: RunState): string {
  if (state.comparison) return grid(state)
  const rows = [['TASK', 'STATE', 'ATTEMPTS', 'CRITERIA', 'WORK', 'TOKENS']]
  for (const { id } of state.definitions) {
    const t = state.tasks[id]!
    rows.push([t.id, LABEL[t.status], String(t.attempts), `${t.passed}/${t.total}`, time(t.workMs), tokens(t)])
  }
  return align(rows)
}

function summary(state: RunState): string {
  const tasks = state.definitions.map((d) => state.tasks[d.id]!)
  const lines: string[] = []
  const verified = tasks.filter((t) => t.status === 'verified')
  if (verified.length) lines.push('', 'To review:')
  for (const t of verified) {
    lines.push(`  ${t.id}: git diff ${t.startSha?.slice(0, 10)}..${t.branch}`)
    for (const w of t.warnings) lines.push(`    note: ${w}`)
  }
  const rest = tasks.filter((t) => t.status !== 'verified')
  if (rest.length) lines.push('', 'Not verified:')
  for (const t of rest) lines.push(`  ${t.id}: ${LABEL[t.status]}${t.reason ? ` - ${t.reason}` : ''}`)
  if (state.status === 'paused') lines.push('', `Paused: ${state.reason}`)
  if (tasks.some((t) => t.status === 'needs_human')) lines.push('', `Next: octtum retry ${state.id} <task> -m "...", or fix it in .worktrees/${state.id}/<task> and run octtum verify ${state.id} <task>`)
  else if (rest.some((t) => t.status !== 'cancelled')) lines.push('', `Next: octtum resume ${state.id}`)
  return lines.join('\n')
}

async function drive(engine: Engine): Promise<number> {
  const live = process.stdout.isTTY
  let drawn = 0
  const draw = () => {
    const text = table(engine.state) + (engine.state.status === 'paused' ? `\nPaused: ${engine.state.reason}${engine.state.until ? `, until ${new Date(engine.state.until).toLocaleTimeString()}` : '; stop with Ctrl+C and resume later'}` : '')
    if (drawn) process.stdout.write(`\x1b[${drawn}A\x1b[J`)
    process.stdout.write(text + '\n')
    drawn = text.split('\n').length
  }
  console.log(`Run ${engine.log.run}\n`)
  const timer = live ? setInterval(draw, 500) : undefined
  const sleepAgain = keepAwake()
  let interrupted = false
  const onSignal = () => {
    if (interrupted) return
    interrupted = true
    void engine.stop()
  }
  process.on('SIGINT', onSignal).on('SIGTERM', onSignal).on('SIGHUP', onSignal)
  try {
    const state = await engine.start()
    clearInterval(timer)
    if (live) draw()
    else console.log(table(state))
    if (state.comparison) {
      const folder = join(engine.log.dir, 'report')
      const missing = writeReport(state, engine.repo, folder).executions.filter((e) => e.outcome === 'not_measured').length
      console.log(`\nReport: ${relative(process.cwd(), join(folder, 'report.html'))}`)
      if (missing) console.log(`${missing} execution(s) not measured. Next: octtum resume ${state.id}`)
      return interrupted ? 130 : missing ? 1 : 0
    }
    console.log(summary(state))
    if (interrupted) return 130
    return Object.values(state.tasks).every((t) => t.status === 'verified') ? 0 : 1
  } finally {
    clearInterval(timer)
    sleepAgain()
    process.off('SIGINT', onSignal).off('SIGTERM', onSignal).off('SIGHUP', onSignal)
    engine.close()
  }
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, options: { message: { type: 'string', short: 'm' }, yes: { type: 'boolean', short: 'y' }, out: { type: 'string' }, port: { type: 'string' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  })
  const [command, target, task] = positionals
  if (values.help || !command) {
    console.log(HELP)
    return values.help ? 0 : 2
  }
  if (command === 'ui') return ui(Number(values.port ?? 0), !values['no-open'])
  const needsTask = command === 'retry' || command === 'verify'
  if (!['check', 'run', 'compare', 'report', 'resume', 'retry', 'verify', 'clean', 'export'].includes(command) || !target || (needsTask && !task)) {
    console.error(HELP)
    return 2
  }
  const repo = await repoRoot(process.cwd())
  if (!repo) throw new Error('This folder is not inside a git repository.')

  if (command === 'check' || command === 'run') {
    const tasks = loadTasks(resolve(target))
    const config = loadConfig(repo)
    const problem = await modelsProblem(modelsOf(config), repo)
    if (problem) throw new Error(problem)
    if (await isDirty(repo)) console.warn('Warning: you have uncommitted changes. Agents only see committed files.\n')
    if (command === 'check') {
      console.log(`${tasks.length} task${tasks.length === 1 ? '' : 's'} ready: ${tasks.map((t) => t.id).join(', ')}`)
      return 0
    }
    return drive(await Engine.create(repo, tasks, config, plainProgress()))
  }

  if (command === 'compare') {
    const experiment = loadExperiment(resolve(target))
    const loaded = loadConfig(repo)
    const config = { ...loaded, concurrency: experiment.concurrency ?? loaded.concurrency }
    const problem = await modelsProblem(modelsOf(config, { harnesses: experiment.harnesses }), repo)
    if (problem) throw new Error(problem)
    if (await isDirty(repo)) console.warn('Warning: you have uncommitted changes. Agents only see committed files.\n')
    const cells = matrix(experiment)
    const sessions = cells.reduce((n, c) => n + maxSessions(experiment.harnesses[c.cell!.config]!), 0)
    console.log(`${experiment.tasks.length} tasks x ${Object.keys(experiment.harnesses).length} configurations x ${experiment.repetitions} repetitions = ${cells.length} executions.`)
    console.log(`At most ${sessions} agent sessions, all from your plan's quota. Executions restarted after a crash or usage limit are extra.\n`)
    if (!values.yes && !(await confirm('Start?'))) {
      console.log('Nothing was started.' + (process.stdin.isTTY ? '' : ' Use --yes to start without a question.'))
      return 2
    }
    const { name, question, repetitions, harnesses } = experiment
    const inRepo = (files: string[]) => files.map((f) => relative(repo, realpathSync(f)).replaceAll('\\', '/')).filter((f) => !f.startsWith('..'))
    return drive(await Engine.create(repo, cells, config, plainProgress(), { name, question, repetitions, harnesses, hidden: inRepo(experiment.files), hiddenTests: inRepo(experiment.hiddenTests) }))
  }

  if (!existsSync(join(repo, '.octtum', 'runs', target))) {
    const dir = join(repo, '.octtum', 'runs')
    const known = existsSync(dir) ? readdirSync(dir).slice(-5) : []
    throw new Error(`Run not found: ${target}${known.length ? `. Latest: ${known.join(', ')}` : ''}`)
  }
  if (command === 'report') {
    const folder = values.out ? resolve(values.out) : join(repo, '.octtum', 'runs', target, 'report')
    writeReport(RunLog.open(repo, target).state, repo, folder)
    console.log(`Written to ${relative(process.cwd(), folder) || '.'}: report.html, report.md, results.json`)
    return 0
  }
  if (command === 'export') {
    const { CONTENTS, exportRecording } = await import('../server/recording.ts')
    if (!values.out) throw new Error('Say where to write it: octtum export <run> --out <folder>')
    const folder = resolve(values.out)
    if (existsSync(folder) && readdirSync(folder).some((f) => !['index.html', 'app.js', 'app.css', 'recording.js'].includes(f))) throw new Error(`${values.out} has other files. Choose a new folder.`)
    console.log(`${CONTENTS}\n`)
    if (!values.yes && !(await confirm(`Write the recording to ${relative(process.cwd(), folder) || '.'}?`))) {
      console.log('Nothing was written.' + (process.stdin.isTTY ? '' : ' Use --yes to write without a question.'))
      return 2
    }
    const { events } = await exportRecording(repo, target, folder)
    console.log(`Written: ${events.length} events. Open ${relative(process.cwd(), join(folder, 'index.html'))}. Nothing was published.`)
    return 0
  }
  if (command !== 'clean') {
    const saved = RunLog.open(repo, target).state
    const problem = await modelsProblem(modelsOf(saved.config, saved.comparison), repo)
    if (problem) throw new Error(problem)
  }
  const engine = Engine.open(repo, target, plainProgress())
  try {
    if (command === 'clean') {
      const { removed, kept } = await engine.clean()
      console.log(`Removed ${removed.length} worktree(s). Branches were kept.`)
      if (kept.length) console.log(`Kept because of uncommitted work: ${kept.join(', ')}`)
      return 0
    }
    if (command === 'retry') engine.retry(task!, values.message)
    if (command === 'verify' && !(await engine.verify(task!))) {
      for (const c of engine.state.tasks[task!]!.criteria.filter((c) => !c.ok)) console.error(`Failed: ${c.name}\n${c.output.trim().split('\n').slice(-15).join('\n')}\n`)
      return 1
    }
    return await drive(engine)
  } finally {
    engine.close()
  }
}

async function ui(port: number, open: boolean): Promise<number> {
  const { startServer } = await import('../server/server.ts')
  const server = await startServer({ folder: process.cwd(), port })
  console.log(`Octtum is open at:\n\n  ${server.url}\n\nKeep this terminal open. Ctrl+C stops Octtum and the agents it started; runs can be resumed later.`)
  if (open) {
    const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
    spawn(command, [server.url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
  }
  await new Promise<void>((done) => { for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(s, () => done()) })
  console.log('Stopping…')
  await server.close()
  return 0
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try { return /^y(es)?$/i.test((await prompt.question(`${question} [y/N] `)).trim()) } finally { prompt.close() }
}

/** Without a terminal to redraw, print one line per state change. */
function plainProgress() {
  if (process.stdout.isTTY) return
  return (event: import('../core/log.ts').LoggedEvent) => {
    if (event.type === 'task_status') console.log(`${event.task}: ${LABEL[event.data.status]}${event.data.reason ? ` - ${event.data.reason}` : ''}`)
    if (event.type === 'run_status' && event.data.status === 'paused') console.log(`Paused: ${event.data.reason}`)
  }
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof ValidationError ? `Nothing was started. Fix these first:\n${error.problems.map((p) => `  - ${p}`).join('\n')}` : (error as Error).message)
  process.exitCode = 2
}
