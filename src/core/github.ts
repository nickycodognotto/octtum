import { homedir } from 'node:os'
import { exec, type ExecResult } from './exec.ts'

/** The official GitHub program keeps the login. Octtum asks it to work and never sees the key. */
export const GH = () => process.env.OCTTUM_GH ?? 'gh'
/** Read each time: the app only finds out where programs are after it has loaded. */
export const QUIET = () => ({ ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' })
export const gh = (args: string[], cwd = homedir(), signal?: AbortSignal, timeoutMs = 60_000): Promise<ExecResult> => exec(GH(), args, { cwd, env: QUIET(), signal, timeoutMs })

export type GitHubInfo = {
  /** `missing`: the program is not installed. `unsure`: it could not tell, such as without internet. */
  state: 'missing' | 'out' | 'in' | 'unsure'
  account?: string
  /** A login that is waiting for the person to type this code on the page of GitHub. */
  code?: string
  error?: string
}

export async function githubState(): Promise<GitHubInfo> {
  let result: ExecResult
  try { result = await gh(['auth', 'status', '--hostname', 'github.com'], undefined, undefined, 30_000) } catch { return { state: 'missing' } }
  const account = /Logged in to \S+ (?:account|as) (\S+)/.exec(result.output)?.[1]
  if (result.code === 0) return { state: 'in', account }
  return { state: /not logged in|gh auth login|token .*(invalid|expired)|invalid.*token/i.test(result.output) ? 'out' : 'unsure' }
}

/** Logs in through the browser, one login at a time. */
export class GitHubLogin {
  private now?: { abort: AbortController; code?: string; done: Promise<unknown> }
  private error?: string

  async info(): Promise<GitHubInfo> {
    if (this.now?.code) return { state: 'out', code: this.now.code }
    return { ...(await githubState()), error: this.error }
  }

  /** Answers when there is a code to show, or when it did not work. */
  async start(): Promise<GitHubInfo> {
    if (!this.now) {
      this.error = undefined
      const abort = new AbortController()
      const login: NonNullable<GitHubLogin['now']> = { abort, done: Promise.resolve() }
      this.now = login
      await new Promise<void>((ready) => {
        let seen = ''
        const read = (chunk: string) => {
          seen += chunk
          login.code ??= /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/.exec(seen)?.[0]
          if (login.code) ready()
        }
        login.done = exec(GH(), ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web', '--skip-ssh-key'], { cwd: homedir(), env: QUIET(), signal: abort.signal, timeoutMs: 16 * 60_000, onStdout: read, onStderr: read })
          .then(({ code, output }) => { if (code !== 0 && !abort.signal.aborted) this.error = lastWords(output) }, () => { /* not installed: the state says it */ })
          .finally(() => { this.now = undefined; ready() })
      })
    }
    return this.info()
  }

  async cancel() {
    this.now?.abort.abort()
    await this.now?.done
  }
}

/** The end of what a program said, without the tips that some of them add. */
export const lastWords = (output: string) => output.trim().split('\n').filter((l) => l.trim() && !/^hint:|^\s+(gh|-) /.test(l)).slice(-3).join(' ').slice(0, 400)
