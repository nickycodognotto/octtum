import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { WebSocket } from 'ws'
import { reduce, type RunState } from '../src/core/state.ts'
import { cleanEvents, readEvents } from '../src/server/recording.ts'
import { startServer } from '../src/server/server.ts'
import type { Push } from '../src/server/service.ts'
import { project, until } from './helpers.ts'

type Specs = Parameters<typeof project>[1]
async function serve(t: TestContext, specs: Specs, options = {}) {
  const p = project(t, specs, options)
  process.env.OCTTUM_SAMPLE_DIR = join(p.repo, '..', 'sample')
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const origin = `http://127.0.0.1:${server.port}`
  const cookie = `octtum_${server.port}=${server.token}`
  const ask = (path: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; headers: any; text: string; json: any }>((done, fail) => {
    const req = request(`${origin}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { cookie, ...(body === undefined ? {} : { origin, 'content-type': 'application/json' }), ...headers } }, (res) => {
      let text = ''
      res.setEncoding('utf8').on('data', (c) => { text += c }).on('end', () => done({ status: res.statusCode!, headers: res.headers, text, get json() { return JSON.parse(text) } }))
    })
    req.on('error', fail).end(body === undefined ? undefined : JSON.stringify(body))
  })
  const watch = (run: string, from = 0, headers: Record<string, string> = { origin, cookie }) => {
    const seen = { events: [] as { at: number; ts: string; from: number }[], control: [] as string[], state: undefined as RunState | undefined, error: false }
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/live`, { headers })
    ws.on('open', () => ws.send(JSON.stringify({ run, from }))).on('error', () => { seen.error = true })
    ws.on('message', (data) => {
      const m = JSON.parse(String(data)) as Push
      if (m.type === 'control') seen.control.push(m.control)
      if (m.type === 'events') for (const [i, e] of m.events.entries()) { seen.events.push({ at: Date.now(), ts: e.ts, from: m.from + i }); if (from === 0) seen.state = reduce(seen.state, e) }
    })
    return seen
  }
  const begin = async (extra = {}) => (await ask('/api/runs', { kind: 'tasks', folder: 'tasks', setup: {}, concurrency: 3, ...extra })).json.run as string
  return { ...p, server, origin, cookie, ask, watch, begin }
}

test('only the page opened with the link can talk to the server', async (t) => {
  const s = await serve(t, { a: {} })
  const start = { kind: 'tasks', folder: 'tasks', setup: {}, concurrency: 1 }
  assert.equal((await s.ask('/api/status')).status, 200)
  const refused: [string, unknown, Record<string, string>][] = [
    ['/', undefined, { cookie: '' }],
    ['/api/status', undefined, { cookie: '' }],
    ['/app.js', undefined, { cookie: '' }],
    ['/?token=wrong', undefined, { cookie: '' }],
    ['/api/status', undefined, { cookie: `octtum_${s.server.port}=${'0'.repeat(64)}` }],
    ['/api/status', undefined, { host: 'evil.example' }],
    [`/?token=${s.server.token}`, undefined, { host: 'evil.example', cookie: '' }],
    ['/api/status', undefined, { origin: 'http://127.0.0.1:1' }],
    ['/api/runs', start, { origin: 'http://evil.example' }],
    ['/api/runs', start, { cookie: '' }],
    ['/api/runs', start, { 'content-type': 'text/plain' }],
  ]
  for (const [path, body, headers] of refused) assert.equal((await s.ask(path, body, headers)).status, 403, `${path} ${JSON.stringify(headers)}`)
  assert.equal(existsSync(join(s.repo, '.octtum', 'runs')), false, 'nothing was started')
  const first = await s.ask(`/?token=${s.server.token}`, undefined, { cookie: '' })
  assert.equal(first.status, 303)
  assert.match(first.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/)
  for (const headers of [{ cookie: s.cookie }, { origin: s.origin }, { origin: 'http://evil.example', cookie: s.cookie }] as Record<string, string>[]) {
    const socket = s.watch('20260101000000', 0, headers)
    await until(() => socket.error)
  }
})

test('a run started here is followed live and ends as in the log', async (t) => {
  const s = await serve(t, { a: { steps: [{ sleep: 500, write: { 'a.txt': 'x' } }] }, b: { deps: ['a'] } })
  const run = await s.begin()
  const seen = s.watch(run)
  await until(() => seen.state?.status === 'finished' && seen.control.at(-1) === 'idle')
  assert.deepEqual(seen.control, ['here', 'idle'])
  assert.deepEqual(Object.values(seen.state!.tasks).map((x) => x.status), ['verified', 'verified'])
  // The first events were written before the page asked for them.
  const late = seen.events.slice(3).map((e) => e.at - Date.parse(e.ts))
  assert.ok(Math.max(...late) < 1000, `slowest update: ${Math.max(...late)} ms`)
  const total = seen.events.length
  assert.deepEqual(seen.events.map((e) => e.from), [...Array(total).keys()])
  const again = s.watch(run, total - 2)
  await until(() => again.events.length === 2)
  assert.deepEqual(again.events.map((e) => e.from), [total - 2, total - 1])
  assert.match((await s.ask(`/api/runs/${run}/diff/a`)).json.text, /a\.txt/)
  assert.equal((await s.ask('/api/status')).json.runs[0].status, 'finished')
})

test('a person can allow a refused command, write to the agent and check a manual fix', async (t) => {
  const s = await serve(t, { a: { steps: [{ denied: 'Bash', command: 'npm install x', write: { 'other.txt': 'x' } }] }, b: { deps: ['a'] } })
  const run = await s.begin()
  const seen = s.watch(run)
  const act = (action: string, body = {}) => s.ask(`/api/runs/${run}/actions`, { action, ...body })
  await until(() => seen.state?.status === 'finished' && seen.control.at(-1) === 'idle')
  assert.deepEqual([seen.state!.tasks.a!.status, seen.state!.tasks.b!.status], ['needs_human', 'blocked'])
  assert.deepEqual(seen.state!.tasks.a!.deniedCommands, ['npm install x'])
  for (const allow of [['Bash'], ['Bash(*)'], ['Bash(a)\nEdit'], 'Bash(a)']) assert.equal((await act('retry', { task: 'a', allow })).status, 400)
  assert.equal(seen.control.at(-1), 'idle')
  assert.equal((await act('retry', { task: 'a', message: 'use tabs', allow: ['Bash(npm install x)'] })).status, 200)
  await until(() => s.calls('a').length === 6 && seen.state?.status === 'finished' && seen.control.at(-1) === 'idle')
  const call = s.calls('a')[3]!
  assert.match(call.prompt, /use tabs/)
  assert.ok(call.args.includes('Bash(npm install x)'))
  assert.ok(!s.calls('a')[0]!.args.includes('Bash(npm install x)'))
  writeFileSync(join(s.repo, '.worktrees', run, 'a', 'a.txt'), 'by hand')
  assert.equal((await act('verify', { task: 'a' })).status, 200)
  await until(() => seen.state!.tasks.b!.status === 'verified')
  assert.equal(seen.state!.tasks.a!.status, 'verified')
})

test('pause, resume, cancel and stop', async (t) => {
  const s = await serve(t, { a: { steps: [{ sleep: 700, write: { 'a.txt': 'x' } }] }, b: {}, c: { steps: [{ sleep: 60_000 }] } })
  const run = await s.begin({ concurrency: 1 })
  const seen = s.watch(run)
  const act = (action: string, body = {}) => s.ask(`/api/runs/${run}/actions`, { action, ...body })
  await until(() => seen.state?.tasks.a!.status === 'running')
  assert.equal((await s.ask('/api/project', { folder: s.repo })).status, 400, 'the project cannot change under a run')
  await act('pause')
  await until(() => seen.state!.tasks.a!.status === 'verified')
  await new Promise((r) => setTimeout(r, 200))
  assert.deepEqual([seen.state!.status, seen.state!.tasks.b!.status], ['paused', 'queued'])
  await act('resume')
  await until(() => seen.state!.tasks.c!.status === 'running' && s.calls('c').length === 1)
  await act('stop')
  await until(() => seen.control.at(-1) === 'idle')
  assert.equal(seen.state!.status, 'running', 'the log says it was cut short')
  await act('resume')
  await until(() => seen.control.at(-1) === 'here' && s.calls('c').length === 2)
  await act('cancel', { task: 'c' })
  await until(() => seen.state!.status === 'finished')
  assert.deepEqual(Object.values(seen.state!.tasks).map((x) => x.status), ['verified', 'verified', 'cancelled'])
})

test('a plan lists what will happen, and problems name their file', async (t) => {
  const s = await serve(t, { a: {}, b: {} }, { files: { 'bad/x.md': '---\nid: X!\nacceptance: []\n---\nbody\n' } })
  const setups = [{ name: 'cheap', model: 'haiku' }, { name: 'reviewed', model: 'haiku', reviewer: 'opus' }]
  const compare = { kind: 'compare', folder: 'tasks', setups, repetitions: 2, concurrency: 2 }
  const { json } = await s.ask('/api/plan', compare)
  assert.deepEqual([json.executions, json.sessions, json.tasks.length, json.configs[1].reviewer], [8, 4 * 3 + 4 * 5, 2, 'opus'])
  const bad = await s.ask('/api/plan', { kind: 'tasks', folder: 'bad', setup: {}, concurrency: 1 })
  assert.equal(bad.status, 422)
  assert.ok(bad.json.problems.every((p: string) => p.startsWith('x.md: ')))
  assert.equal((await s.ask('/api/plan', { ...compare, folder: '../..' })).status, 400)
  assert.equal((await s.ask('/api/plan', { ...compare, concurrency: 99 })).status, 400)
  assert.equal((await s.ask('/api/plan', { ...compare, setups: [setups[0], setups[0]] })).status, 422)
  const { run } = (await s.ask('/api/runs', compare)).json
  const seen = s.watch(run)
  await until(() => seen.state?.status === 'finished', 15000)
  const report = (await s.ask(`/api/runs/${run}/report`)).json
  assert.deepEqual([report.en[1].title, report.pt[1].title], ['Totals', 'Totais'])
})

test('the sample opens as a project of its own, ready to run', async (t) => {
  const s = await serve(t, { a: {} })
  assert.equal((await s.ask('/api/sample', {})).status, 200)
  const { json } = await s.ask('/api/status')
  assert.deepEqual([json.isSample, json.commits, json.dirty, json.folders], [true, true, false, [{ path: 'tasks', tasks: 4 }]])
  assert.equal((await s.ask('/api/plan', { kind: 'tasks', folder: 'tasks', setup: { model: 'haiku' }, concurrency: 3 })).json.executions, 4)
  assert.equal((await s.ask('/api/sample', {})).status, 200, 'a second time opens the same one')
})

test('a recording has no secrets, paths, names or agent text, and ends in the same states', async (t) => {
  const user = userInfo().username
  const secret = 'sk-ant-abcdefghijklmnop1234'
  const s = await serve(t, {
    a: { checks: [`echo ${secret} by ${user} in $HOME; test -f a.txt`], steps: [{ write: { 'b.txt': 'x' }, result: 'agent-words', denied: 'Bash', command: `cat ${process.env.HOME}/.ssh/id\nsecond-line` }, { write: { 'a.txt': 'x' } }] },
    b: { deps: ['a'], checks: ['false'] }, c: { deps: ['b'] },
  }, { config: `setup: "true # API_TOKEN=hunter2222"\nsettings: s.json\nreviewer: { model: big }\n`, files: { 's.json': '{"env":{"MY_KEY":"value-of-env"}}' } })
  writeFileSync(join(s.fake, 'a.review.json'), JSON.stringify([{ result: 'reviewer-words' }]))
  const run = await s.begin({ setup: { reviewer: 'big' } })
  const seen = s.watch(run)
  await until(() => seen.state?.status === 'finished', 15000)
  const original = readEvents(s.repo, run)
  const raw = readFileSync(join(s.repo, '.octtum', 'runs', run, 'events.jsonl'), 'utf8')
  for (const word of [secret, user, 'reviewer-words', 'value-of-env', 'hunter2222', 'second-line']) assert.ok(raw.includes(word), `the log should have ${word} for this test to mean something`)
  const clean = cleanEvents(original, s.repo)
  const text = JSON.stringify(clean)
  for (const word of [secret, user, process.env.HOME!, s.repo, 'reviewer-words', 'agent-words', 'value-of-env', 'hunter2222', 'second-line', 'session-a']) assert.ok(!text.toLowerCase().includes(word.toLowerCase()), `found: ${word}`)
  const end = clean.reduce<RunState | undefined>(reduce, undefined)!
  for (const [id, task] of Object.entries(seen.state!.tasks)) {
    const { status, attempts, passed, workMs, usage, branch } = end.tasks[id]!
    assert.deepEqual({ status, attempts, passed, workMs, usage, branch }, { status: task.status, attempts: task.attempts, passed: task.passed, workMs: task.workMs, usage: task.usage, branch: task.branch })
  }
})
