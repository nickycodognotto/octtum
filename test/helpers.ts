import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { TestContext } from 'node:test'
import { Engine } from '../src/core/engine.ts'
import type { LoggedEvent } from '../src/core/log.ts'
import { loadConfig, loadTasks } from '../src/core/tasks.ts'

export type Step = { write?: Record<string, string>; sleep?: number; meet?: number; limit?: boolean; resetsAt?: number; crash?: boolean; denied?: string; command?: string; result?: string }
type Spec = { deps?: string[]; checks?: string[]; protected?: string[]; extra?: string; steps?: Step[] }

process.env.OCTTUM_CLAUDE = join(import.meta.dirname, 'fake-claude.mjs')
// The tests never reach the person's own GitHub.
process.env.OCTTUM_GH = join(import.meta.dirname, 'no-gh')
export const CLI = join(import.meta.dirname, '..', 'src', 'cli', 'main.ts')
export const has = (file: string) => `test -f ${file}`

export function project(t: TestContext, specs: Record<string, Spec>, options: { config?: string; files?: Record<string, string> } = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'octtum-')))
  // Windows does not delete what a program still uses, so programs close first.
  const closing: (() => unknown)[] = []
  t.after(async () => {
    for (const close of closing.reverse()) await close()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  const repo = join(root, 'repo')
  const fake = join(root, 'fake')
  mkdirSync(fake)
  process.env.FAKE_DIR = fake
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true })
    writeFileSync(join(repo, file), text)
  }
  put('README.md', 'base\n')
  if (options.config) put('.octtum/config.yaml', options.config)
  for (const [file, text] of Object.entries(options.files ?? {})) put(file, text)
  for (const [id, s] of Object.entries(specs)) {
    const checks = (s.checks ?? [has(`${id}.txt`)]).map((c, i) => `  - name: check ${i + 1}\n    command: ${JSON.stringify(c)}`).join('\n')
    put(`tasks/${id}.md`, `---\nid: ${id}\ntitle: Task ${id}\ndepends_on: ${JSON.stringify(s.deps ?? [])}\nacceptance:\n${checks}\nprotected: ${JSON.stringify(s.protected ?? [])}\n${s.extra ?? ''}\n---\nDo ${id}.\n`)
    writeFileSync(join(fake, `${id}.json`), JSON.stringify(s.steps ?? [{ write: { [`${id}.txt`]: 'x' } }]))
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'user.name', 'Test')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const events: LoggedEvent[] = []
  return {
    repo, fake, git, events, put, closeFirst: (close: () => unknown) => { closing.push(close) },
    create: () => Engine.create(repo, loadTasks(join(repo, 'tasks')), loadConfig(repo), (e) => events.push(e)),
    calls: (id: string): { prompt: string; args: string[] }[] => {
      const file = join(fake, `${id}.calls`)
      // The last piece is empty, or a line that is still being written.
      return existsSync(file) ? readFileSync(file, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []
    },
    timeline: () => readFileSync(join(fake, 'timeline'), 'utf8').trim().split('\n'),
  }
}

export async function until(check: () => boolean, ms = 8000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 20))
  }
}
