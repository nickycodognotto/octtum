import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import { bundle, page } from './bundle.ts'
import { answer, failure, follow, type Push } from './service.ts'
import { Session, UserError } from './session.ts'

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
  const cookie = `octtum_${port}`

  const same = (value: string | null | undefined) => {
    const [a, b] = [Buffer.from(value ?? ''), Buffer.from(token)]
    return a.length === b.length && timingSafeEqual(a, b)
  }
  const cookieOf = (req: IncomingMessage) => req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${cookie}=`))?.slice(cookie.length + 1)

  /** This server can start agents, so other machines, other pages and other local programs must not reach it. */
  function refusal(req: IncomingMessage): string | undefined {
    if (!origins.includes(`http://${req.headers.host}`)) return 'Unexpected Host header.'
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return 'Requests from other pages are refused.'
    if (!same(cookieOf(req))) return 'This address needs the link that "octtum ui" printed in the terminal. If Octtum was restarted, use the new link.'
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
      if (req.method === 'POST' && (req.headers.origin === undefined || !req.headers['content-type']?.startsWith('application/json'))) return void json(403, { error: 'Requests must come from the Octtum page.' })
      const body = req.method === 'POST' ? await readJson(req) : {}
      const { status, value } = await answer(session, `${req.method} ${url.pathname}`, body)
      json(status, value)
    } catch (error) {
      const { status, value } = failure(error)
      json(status, value)
    }
  }

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 10_000 })
  server.on('upgrade', (req, socket, head) => {
    if (refusal(req) || req.headers.origin === undefined || req.url !== '/live') return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    sockets.handleUpgrade(req, socket, head, live)
  })

  function live(ws: WebSocket) {
    let stop = () => {}
    const push = (message: Push) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message)) }
    ws.on('close', () => stop()).on('error', () => ws.terminate())
    ws.on('message', (data) => {
      let ask: { run?: unknown; from?: unknown }
      try { ask = JSON.parse(String(data)) } catch { return }
      if (typeof ask?.run !== 'string') return
      stop()
      stop = follow(session, ask.run, Number(ask.from) || 0, push)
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
  for await (const chunk of req.setEncoding('utf8')) if ((text += chunk).length > 1_000_000) throw new UserError('The request is too large.')
  try {
    const value = JSON.parse(text || '{}')
    if (value && typeof value === 'object') return value
  } catch { /* reported below */ }
  throw new UserError('The request is not valid JSON.')
}
