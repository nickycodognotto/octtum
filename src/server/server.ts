import { randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import type { LoggedEvent } from '../core/log.ts'
import { ValidationError } from '../core/tasks.ts'
import { bundle, page } from './bundle.ts'
import { buildReport } from './recording.ts'
import { RUN_ID, Session, UserError, type Control } from './session.ts'

/** What the server pushes. `from` is the index of the first event, so that a page can tell a gap from a repeat. */
export type Push = { type: 'events'; run: string; from: number; events: LoggedEvent[] } | { type: 'control'; run: string; control: Control } | { type: 'missing'; run: string }

const POLL_MS = 200
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src data:; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
}

export async function startServer(options: { folder: string; port?: number }) {
  const session = new Session(options.folder)
  await session.open(options.folder)
  const token = randomBytes(32).toString('hex')
  const server = createServer((req, res) => { void handle(req, res) })
  await new Promise<void>((done, fail) => server.once('error', fail).listen(options.port ?? 0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  const origins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`]
  // Cookies ignore the port, so the name keeps two running servers apart.
  const cookie = `cadenza_${port}`

  const same = (value: string | null | undefined) => {
    const [a, b] = [Buffer.from(value ?? ''), Buffer.from(token)]
    return a.length === b.length && timingSafeEqual(a, b)
  }
  const cookieOf = (req: IncomingMessage) => req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${cookie}=`))?.slice(cookie.length + 1)

  /** This server can start agents, so other machines, other pages and other local programs must not reach it. */
  function refusal(req: IncomingMessage): string | undefined {
    if (!origins.includes(`http://${req.headers.host}`)) return 'Unexpected Host header.'
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return 'Requests from other pages are refused.'
    if (!same(cookieOf(req))) return 'This address needs the link that "cadenza ui" printed in the terminal. If Cadenza was restarted, use the new link.'
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const send = (status: number, type: string, body: string, headers: Record<string, string> = {}) => res.writeHead(status, { ...HEADERS, 'content-type': `${type}; charset=utf-8`, ...headers }).end(body)
    const json = (status: number, value: unknown) => send(status, 'application/json', JSON.stringify(value ?? {}))
    try {
      const url = new URL(req.url ?? '/', origins[0])
      if (req.method === 'GET' && url.pathname === '/' && origins.includes(`http://${req.headers.host}`) && same(url.searchParams.get('token')))
        return void res.writeHead(303, { ...HEADERS, location: '/', 'set-cookie': `${cookie}=${token}; HttpOnly; SameSite=Strict; Path=/` }).end()
      const refused = refusal(req)
      if (refused) return void send(403, 'text/plain', refused)
      if (req.method === 'GET' && url.pathname === '/') return void send(200, 'text/html', page())
      if (req.method === 'GET' && url.pathname === '/app.js') return void send(200, 'text/javascript', (await bundle()).js)
      if (req.method === 'GET' && url.pathname === '/app.css') return void send(200, 'text/css', (await bundle()).css)
      if (req.method === 'POST' && (req.headers.origin === undefined || !req.headers['content-type']?.startsWith('application/json'))) return void json(403, { error: 'Requests must come from the Cadenza page.' })
      const body = req.method === 'POST' ? await readJson(req) : {}
      json(200, await route(`${req.method} ${url.pathname}`, body))
    } catch (error) {
      if (error instanceof ValidationError) return void json(422, { error: 'Fix these files first.', problems: error.problems })
      if (error instanceof UserError) return void json(400, { error: error.message, problems: error.problems })
      console.error(error)
      json(500, { error: (error as Error).message })
    }
  }

  async function route(path: string, body: any): Promise<unknown> {
    if (path === 'GET /api/status') return session.status()
    if (path === 'POST /api/project') { await session.open(String(body.folder ?? '')); return }
    if (path === 'POST /api/sample') return session.openSample()
    if (path === 'POST /api/plan') return session.plan(body)
    if (path === 'POST /api/runs') return { run: await session.start(body) }
    const [, method, run = '', kind, task] = /^(GET|POST) \/api\/runs\/([\d-]+)\/(\w+)(?:\/([a-z0-9-]+))?$/.exec(path) ?? []
    if (method && !RUN_ID.test(run)) throw new UserError('This run does not exist in this project.')
    if (method === 'GET' && kind === 'report') return buildReport(session.state(run), session.repo!)
    if (method === 'GET' && kind === 'diff' && task) return { ...(await session.diff(run, task)), folder: session.worktree(run, task) }
    if (method === 'POST' && kind === 'actions') return session.act(run, String(body.action), body)
    throw new UserError('Not found.')
  }

  // --- live events: every run is followed through its log file, whoever writes it.

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 10_000 })
  server.on('upgrade', (req, socket, head) => {
    if (refusal(req) || req.headers.origin === undefined || req.url !== '/live') return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    sockets.handleUpgrade(req, socket, head, follow)
  })

  function follow(ws: WebSocket) {
    let run: string | undefined
    let repo: string | undefined
    let offset = 0
    let index = 0
    let skip = 0
    let rest = Buffer.alloc(0)
    let control: Control | undefined
    const push = (message: Push) => ws.send(JSON.stringify(message))
    const poll = () => {
      if (!run || !repo || ws.readyState !== ws.OPEN || repo !== session.repo) return
      const file = join(repo, '.cadenza', 'runs', run, 'events.jsonl')
      if (!existsSync(file)) {
        push({ type: 'missing', run })
        run = undefined
        return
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
    const safely = () => { try { poll() } catch (error) { console.error(error); ws.close() } }
    const timer = setInterval(safely, POLL_MS)
    ws.on('close', () => clearInterval(timer)).on('error', () => ws.terminate())
    ws.on('message', (data) => {
      let ask: { run?: unknown; from?: unknown }
      try { ask = JSON.parse(String(data)) } catch { return }
      if (typeof ask?.run !== 'string') return
      if (!RUN_ID.test(ask.run)) return push({ type: 'missing', run: ask.run })
      run = ask.run
      repo = session.repo
      offset = index = 0
      skip = Number(ask.from) || 0
      rest = Buffer.alloc(0)
      control = undefined
      safely()
    })
  }

  return {
    port, token, session, url: `${origins[0]}/?token=${token}`,
    close: async () => {
      await session.close()
      for (const ws of sockets.clients) ws.terminate()
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    },
  }
}

async function readJson(req: IncomingMessage): Promise<any> {
  let text = ''
  for await (const chunk of req.setEncoding('utf8')) if ((text += chunk).length > 100_000) throw new UserError('The request is too large.')
  try {
    const value = JSON.parse(text || '{}')
    if (value && typeof value === 'object') return value
  } catch { /* reported below */ }
  throw new UserError('The request is not valid JSON.')
}
