import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ArchitectError } from '../core/architect.ts'
import type { LoggedEvent } from '../core/log.ts'
import { modelsAt } from '../core/services.ts'
import { ValidationError } from '../core/tasks.ts'
import { buildReport } from './recording.ts'
import { RUN_ID, UserError, type Control, type Session } from './session.ts'

/** What the interface receives. `from` is the index of the first event, so that a page can tell a gap from a repeat. */
export type Push = { type: 'events'; run: string; from: number; events: LoggedEvent[] } | { type: 'control'; run: string; control: Control } | { type: 'missing'; run: string }
export type Reply = { status: number; value: any }

const POLL_MS = 200

export function failure(error: unknown): Reply {
  if (error instanceof ValidationError) return { status: 422, value: { error: 'Fix these files first.', problems: error.problems } }
  if (error instanceof ArchitectError) return { status: 400, value: { error: error.message, problems: [] } }
  if (error instanceof UserError) return { status: 400, value: { error: error.message, problems: error.problems } }
  console.error(error)
  return { status: 500, value: { error: (error as Error).message } }
}

/** Answers one request of the interface, such as "POST /api/runs", whichever way it arrived. */
export async function answer(session: Session, path: string, body: any): Promise<Reply> {
  try { return { status: 200, value: (await route(session, path, body)) ?? {} } } catch (error) { return failure(error) }
}

async function route(session: Session, path: string, body: any): Promise<unknown> {
  if (path === 'GET /api/status') return session.status()
  if (path === 'POST /api/project') { await session.open(String(body.folder ?? '')); return }
  if (path === 'POST /api/project/create') return session.createRepo()
  if (path === 'GET /api/architect') return session.architect.view()
  const talk = /^POST \/api\/architect\/(\w+)$/.exec(path)?.[1]
  if (talk) return architect(session, talk, body)
  if (path === 'GET /api/benchmark') return session.benchmark()
  if (path === 'GET /api/github') return session.github.info()
  if (path === 'POST /api/github/connect') return session.github.start()
  if (path === 'POST /api/github/cancel') { await session.github.cancel(); return session.github.info() }
  if (path === 'POST /api/plan') return session.plan(body)
  if (path === 'POST /api/models') return modelsAt(String(body.service)).catch((error: Error) => { throw new UserError(error.message) })
  if (path === 'POST /api/runs') return { run: await session.start(body) }
  const [, method, run = '', kind, task] = /^(GET|POST) \/api\/runs\/([\d-]+)\/(\w+)(?:\/([a-z0-9-]+))?$/.exec(path) ?? []
  if (method && !RUN_ID.test(run)) throw new UserError('This run does not exist in this project.')
  if (method === 'GET' && kind === 'report') return buildReport(session.state(run), session.repo!)
  if (method === 'GET' && kind === 'finish') return session.ending(run)
  if (method === 'POST' && kind === 'finish') return session.finish(run, String(body.action), body)
  if (method === 'POST' && kind === 'pulltext') return body.stop === true ? session.stopWriting(run) : session.pullText(run)
  if (method === 'GET' && kind === 'diff' && task) return { ...(await session.diff(run, task)), folder: session.worktree(run, task) }
  if (method === 'POST' && kind === 'actions') return session.act(run, String(body.action), body)
  throw new UserError('Not found.')
}

async function architect(session: Session, action: string, body: any): Promise<unknown> {
  const { architect } = session
  switch (action) {
    case 'send': {
      const documents = (Array.isArray(body.documents) ? body.documents : []).map((d: any) => ({ name: String(d?.name).slice(0, 200), text: String(d?.text) }))
      await architect.send(String(body.text ?? ''), typeof body.model === 'string' ? body.model : undefined, documents)
      break
    }
    case 'again': await architect.again(); break
    case 'stop': await architect.stop(); break
    case 'edit': await architect.edit(String(body.path), String(body.text)); break
    case 'tests': await architect.chooseTests(body.all === true); break
    case 'check': await architect.check(); break
    case 'approve': await architect.approve(); break
    default: throw new UserError('Not found.')
  }
  return architect.view()
}

/** Follows a run through its log file, whoever writes it, and pushes what is new. */
export function follow(session: Session, run: string, skip: number, push: (message: Push) => void): () => void {
  const repo = session.repo
  let offset = 0
  let index = 0
  let rest: Buffer = Buffer.alloc(0)
  let control: Control | undefined
  let timer: NodeJS.Timeout | undefined
  const stop = () => clearInterval(timer)
  const poll = () => {
    if (!repo || repo !== session.repo) return
    const file = join(repo, '.octtum', 'runs', run, 'events.jsonl')
    if (!RUN_ID.test(run) || !existsSync(file)) {
      push({ type: 'missing', run })
      return stop()
    }
    const size = statSync(file).size
    if (size > offset) {
      const chunk = Buffer.alloc(size - offset)
      const fd = openSync(file, 'r')
      try { readSync(fd, chunk, 0, chunk.length, offset) } finally { closeSync(fd) }
      offset = size
      rest = Buffer.concat([rest, chunk])
      const end = rest.lastIndexOf(10) + 1
      const events = rest.subarray(0, end).toString('utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as LoggedEvent)
      rest = rest.subarray(end)
      const fresh = events.slice(Math.max(0, skip - index))
      const from = index + events.length - fresh.length
      index += events.length
      if (fresh.length) push({ type: 'events', run, from, events: fresh })
    }
    const now = session.control(run)
    if (now !== control) push({ type: 'control', run, control: (control = now) })
  }
  const safely = () => { try { poll() } catch (error) { console.error(error); stop() } }
  timer = setInterval(safely, POLL_MS)
  safely()
  return stop
}
