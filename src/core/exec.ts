import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export type ExecResult = { code: number | null; timedOut: boolean; aborted: boolean; output: string }
type Options = {
  cwd: string
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  signal?: AbortSignal
  input?: string
  shell?: boolean
  onStdout?: (chunk: string) => void
  onStderr?: (chunk: string) => void
}

const KEEP = 20_000

/** Keeps a Mac from sleeping on its own while this process lives. Closing the lid still puts it to sleep. */
export function keepAwake(): () => void {
  if (process.platform !== 'darwin') return () => {}
  const child = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {})
  child.unref()
  return () => { child.kill() }
}

let bash: string | undefined

/** The shell for commands of a project. On Windows it is the one that comes with git, so that task files work on every system. */
export function projectShell(): string | true {
  if (process.platform !== 'win32') return true
  if (bash === undefined) {
    const found = join(spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim() ?? '', '..', '..', '..', 'bin', 'bash.exe')
    bash = existsSync(found) ? found : ''
  }
  return bash || true
}

/** Windows forgets the group when the parent ends, so what it left running is looked up by parent. */
function killOrphans(pid: number) {
  const script = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | ForEach-Object { taskkill /pid $_.ProcessId /T /F }`
  spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'ignore', windowsHide: true }).on('error', () => {})
}

function killTree(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'])
  else try { process.kill(-child.pid, signal) } catch { /* the group is already gone */ }
}

/** Runs a command in its own process group. Nothing it started survives it. Keeps the tail of the output. */
export function exec(command: string, args: string[], options: Options): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    let output = ''
    let timedOut = false
    let force: NodeJS.Timeout | undefined
    let leftovers: NodeJS.Timeout | undefined
    const child = spawn(command, args, {
      cwd: options.cwd, env: options.env ?? process.env, shell: options.shell ? projectShell() : false, windowsHide: true,
      detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'],
    })
    const stop = () => {
      killTree(child, 'SIGTERM')
      force ??= setTimeout(() => killTree(child, 'SIGKILL'), 2000)
    }
    const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => { timedOut = true; stop() }, options.timeoutMs)
    const keep = (chunk: string) => { output = (output + chunk).slice(-KEEP) }
    const finish = () => {
      clearTimeout(timer)
      clearTimeout(force)
      clearTimeout(leftovers)
      options.signal?.removeEventListener('abort', stop)
    }
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { keep(chunk); options.onStdout?.(chunk) })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { keep(chunk); options.onStderr?.(chunk) })
    child.stdin.on('error', () => { /* the command did not read its input */ })
    child.stdin.end(options.input ?? '')
    child.on('error', (error) => { finish(); reject(error) })
    // Background children may keep the pipes open, so the group is stopped as soon as the command ends.
    child.on('exit', () => {
      if (process.platform !== 'win32') return killTree(child, 'SIGKILL')
      leftovers = setTimeout(() => {
        killOrphans(child.pid!)
        child.stdout.destroy()
        child.stderr.destroy()
      }, 1000)
    })
    child.on('close', (code) => {
      finish()
      resolve({ code, timedOut, aborted: options.signal?.aborted ?? false, output })
    })
    if (options.signal?.aborted) stop()
    else options.signal?.addEventListener('abort', stop, { once: true })
  })
}
