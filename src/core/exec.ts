import { spawn, spawnSync, type ChildProcess } from 'node:child_process'

export type ExecResult = { code: number | null; timedOut: boolean; aborted: boolean; output: string }
type Options = {
  cwd: string
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  signal?: AbortSignal
  input?: string
  shell?: boolean
  onStdout?: (chunk: string) => void
}

const KEEP = 20_000

/** Keeps a Mac from sleeping on its own while this process lives. Closing the lid still puts it to sleep. */
export function keepAwake(): () => void {
  if (process.platform !== 'darwin') return () => {}
  const child = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {})
  child.unref()
  return () => { child.kill() }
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
    const child = spawn(command, args, {
      cwd: options.cwd, env: options.env ?? process.env, shell: options.shell ?? false,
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
      options.signal?.removeEventListener('abort', stop)
    }
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { keep(chunk); options.onStdout?.(chunk) })
    child.stderr.setEncoding('utf8').on('data', keep)
    child.stdin.on('error', () => { /* the command did not read its input */ })
    child.stdin.end(options.input ?? '')
    child.on('error', (error) => { finish(); reject(error) })
    // Background children may keep the pipes open, so the group is stopped as soon as the command ends.
    child.on('exit', () => killTree(child, 'SIGKILL'))
    child.on('close', (code) => {
      finish()
      resolve({ code, timedOut, aborted: options.signal?.aborted ?? false, output })
    })
    if (options.signal?.aborted) stop()
    else options.signal?.addEventListener('abort', stop, { once: true })
  })
}
