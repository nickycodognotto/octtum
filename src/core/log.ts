import { appendFileSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mask } from './services.ts'
import { reduce, type EventBody, type LoggedEvent, type RunState } from './state.ts'

export * from './state.ts'

export class RunLog {
  readonly dir: string
  readonly run: string
  state!: RunState
  onEvent?: (event: LoggedEvent) => void

  constructor(repo: string, run: string) {
    this.run = run
    this.dir = join(repo, '.octtum', 'runs', run)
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
    const event = { ts: new Date().toISOString(), run: this.run, ...(task ? { task, attempt } : {}), ...JSON.parse(mask(JSON.stringify(body))) } as LoggedEvent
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

/** The process working on a run, if it is still alive. */
export function lockOwner(repo: string, run: string): number | undefined {
  try {
    const pid = Number(readFileSync(join(repo, '.octtum', 'runs', run, 'lock'), 'utf8'))
    return pid && isAlive(pid) ? pid : undefined
  } catch { return undefined }
}

function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
