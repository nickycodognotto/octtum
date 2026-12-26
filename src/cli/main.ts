#!/usr/bin/env node
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { claudeProblem } from '../core/claude.ts'
import { Engine } from '../core/engine.ts'
import { isDirty, repoRoot } from '../core/git.ts'
import type { RunState, TaskState } from '../core/log.ts'
import { loadConfig, loadTasks, ValidationError } from '../core/tasks.ts'

const HELP = `cadenza - run task specs with parallel Claude Code agents and verify the results

  cadenza check <folder>                   validate task files without starting anything
  cadenza run <folder>                     run every task in the folder
  cadenza resume <run>                     continue an interrupted run
  cadenza retry <run> <task> [-m "..."]    give the agent new attempts, with an optional message
  cadenza verify <run> <task>              check your manual fix and continue the run
  cadenza clean <run>                      remove the worktrees of a run and keep its branches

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

function table(state: RunState): string {
  const rows = [['TASK', 'STATE', 'ATTEMPTS', 'CRITERIA', 'WORK', 'TOKENS']]
  for (const { id } of state.definitions) {
    const t = state.tasks[id]!
    rows.push([t.id, LABEL[t.status], String(t.attempts), `${t.passed}/${t.total}`, time(t.workMs), tokens(t)])
  }
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)))
  return rows.map((r) => r.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd()).join('\n')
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
  if (tasks.some((t) => t.status === 'needs_human')) lines.push('', `Next: cadenza retry ${state.id} <task> -m "...", or fix it in .worktrees/${state.id}/<task> and run cadenza verify ${state.id} <task>`)
  else if (rest.some((t) => t.status !== 'cancelled')) lines.push('', `Next: cadenza resume ${state.id}`)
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
    console.log(summary(state))
    if (interrupted) return 130
    return Object.values(state.tasks).every((t) => t.status === 'verified') ? 0 : 1
  } finally {
    clearInterval(timer)
    process.off('SIGINT', onSignal).off('SIGTERM', onSignal).off('SIGHUP', onSignal)
    engine.close()
  }
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, options: { message: { type: 'string', short: 'm' }, help: { type: 'boolean', short: 'h' } },
  })
  const [command, target, task] = positionals
  if (values.help || !command) {
    console.log(HELP)
    return values.help ? 0 : 2
  }
  const needsTask = command === 'retry' || command === 'verify'
  if (!['check', 'run', 'resume', 'retry', 'verify', 'clean'].includes(command) || !target || (needsTask && !task)) {
    console.error(HELP)
    return 2
  }
  const repo = await repoRoot(process.cwd())
  if (!repo) throw new Error('This folder is not inside a git repository.')

  if (command === 'check' || command === 'run') {
    const tasks = loadTasks(resolve(target))
    const config = loadConfig(repo)
    const problem = await claudeProblem(repo)
    if (problem) throw new Error(problem)
    if (await isDirty(repo)) console.warn('Warning: you have uncommitted changes. Agents only see committed files.\n')
    if (command === 'check') {
      console.log(`${tasks.length} task${tasks.length === 1 ? '' : 's'} ready: ${tasks.map((t) => t.id).join(', ')}`)
      return 0
    }
    return drive(await Engine.create(repo, tasks, config, plainProgress()))
  }

  if (!existsSync(join(repo, '.cadenza', 'runs', target))) {
    const dir = join(repo, '.cadenza', 'runs')
    const known = existsSync(dir) ? readdirSync(dir).slice(-5) : []
    throw new Error(`Run not found: ${target}${known.length ? `. Latest: ${known.join(', ')}` : ''}`)
  }
  if (command !== 'clean') {
    const problem = await claudeProblem(repo)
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
