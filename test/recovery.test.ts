import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { Engine } from '../src/core/engine.ts'
import { CLI, has, project, until } from './helpers.ts'

test('a usage limit pauses the queue without using an attempt', async (t) => {
  const p = project(t, { a: { steps: [{ limit: true }, { write: { 'a.txt': 'x' } }] }, b: {} }, { config: 'concurrency: 1\n' })
  const engine = await p.create()
  const run = engine.start()
  await until(() => engine.state.status === 'paused')
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(p.calls('b').length, 0)
  engine.unpause()
  const { tasks } = await run
  assert.deepEqual([tasks.a!.status, tasks.a!.attempts, tasks.b!.status], ['verified', 1, 'verified'])
})

test('one crash is retried for free; two need a human', async (t) => {
  const p = project(t, { a: { steps: [{ crash: true }, { write: { 'a.txt': 'x' } }] }, b: { steps: [{ crash: true }] } })
  const { tasks } = await (await p.create()).start()
  assert.deepEqual([tasks.a!.status, tasks.a!.attempts], ['verified', 1])
  assert.match(tasks.b!.reason!, /failed twice/)
})

test('killing the process and resuming does not repeat verified tasks', async (t) => {
  const p = project(t, { a: {}, b: { deps: ['a'], steps: [{ sleep: 60_000 }, { write: { 'b.txt': 'x' } }] } })
  const child = spawn(process.execPath, [CLI, 'run', 'tasks'], { cwd: p.repo, stdio: 'ignore' })
  await until(() => p.calls('b').length === 1)
  const exited = new Promise((r) => child.on('exit', r))
  const [run] = readdirSync(join(p.repo, '.cadenza', 'runs'))
  assert.throws(() => Engine.open(p.repo, run!), /already being worked on/)
  child.kill('SIGKILL')
  await exited
  const engine = Engine.open(p.repo, run!)
  const { tasks } = await engine.start()
  engine.close()
  assert.deepEqual([tasks.a!.status, tasks.b!.status, tasks.b!.attempts], ['verified', 'verified', 1])
  assert.equal(p.calls('a').length, 1)
})

test('stop ends the agents, keeps the state and can be resumed', async (t) => {
  const p = project(t, { a: { steps: [{ sleep: 60_000 }, { write: { 'a.txt': 'x' } }] } })
  const engine = await p.create()
  const run = engine.start()
  await until(() => p.calls('a').length === 1)
  await engine.stop()
  await run
  engine.close()
  const again = Engine.open(p.repo, engine.log.run)
  assert.equal((await again.start()).tasks.a!.status, 'verified')
})

test('a command that never ends is stopped with its children', async (t) => {
  const p = project(t, { a: { checks: ['test -f a.txt || exit 1; sleep 300 & echo $! > ../../../child.pid; wait'], extra: 'verify_timeout_minutes: 0.01' } })
  const { tasks } = await (await p.create()).start()
  assert.equal(tasks.a!.status, 'needs_human')
  assert.equal(tasks.a!.criteria[0]!.timedOut, true)
  const pid = Number(readFileSync(join(p.repo, 'child.pid'), 'utf8'))
  await until(() => { try { process.kill(pid, 0); return false } catch { return true } })
})

test('an agent that exceeds its time uses an attempt', async (t) => {
  const p = project(t, { a: { steps: [{ sleep: 60_000 }, { write: { 'a.txt': 'x' } }], extra: 'timeout_minutes: 0.02' } })
  const { tasks } = await (await p.create()).start()
  assert.deepEqual([tasks.a!.status, tasks.a!.attempts], ['verified', 2])
})

test('after a manual fix, verify releases the dependents', async (t) => {
  const p = project(t, { a: { steps: [{}] }, b: { deps: ['a'], checks: [has('b.txt'), has('a.txt')] } })
  const engine = await p.create()
  assert.equal((await engine.start()).tasks.b!.status, 'blocked')
  assert.equal(await engine.verify('a'), false)
  writeFileSync(join(engine.worktree('a'), 'a.txt'), 'by hand')
  assert.equal(await engine.verify('a'), true)
  const { tasks } = await engine.start()
  assert.deepEqual([tasks.a!.status, tasks.b!.status], ['verified', 'verified'])
})

test('retry gives new attempts and passes the message on', async (t) => {
  const p = project(t, { a: { steps: [{}, {}, {}, { write: { 'a.txt': 'x' } }] } })
  const engine = await p.create()
  await engine.start()
  engine.retry('a', 'create the file')
  assert.equal((await engine.start()).tasks.a!.status, 'verified')
  assert.match(p.calls('a')[3]!.prompt, /create the file/)
})

test('cancelling a task leaves the others running', async (t) => {
  const p = project(t, { a: { steps: [{ sleep: 60_000 }] }, b: { steps: [{ write: { 'b.txt': 'x' }, sleep: 400 }] } })
  const engine = await p.create()
  const run = engine.start()
  await until(() => p.calls('a').length === 1)
  await engine.cancel('a')
  const { tasks } = await run
  assert.deepEqual([tasks.a!.status, tasks.b!.status], ['cancelled', 'verified'])
})

test('the state can be rebuilt from the events, even with a cut last line', async (t) => {
  const p = project(t, { a: {} })
  const engine = await p.create()
  await engine.start()
  engine.close()
  const file = join(engine.log.dir, 'events.jsonl')
  assert.deepEqual(JSON.parse(readFileSync(join(engine.log.dir, 'state.json'), 'utf8')), JSON.parse(JSON.stringify(Engine.open(p.repo, engine.log.run).state)))
  writeFileSync(file, readFileSync(file, 'utf8') + '{"type":"ta')
  assert.equal(existsSync(file), true)
  engine.close()
  assert.equal(Engine.open(p.repo, engine.log.run).state.tasks.a!.status, 'verified')
})

test('time asleep does not cost an attempt', async (t) => {
  const p = project(t, { a: { steps: [{ sleep: 400, crash: true }, { write: { 'a.txt': 'x' } }] } })
  const engine = await p.create()
  const run = engine.start()
  await until(() => p.calls('a').length === 1)
  Object.assign(engine, { wokeAt: Date.now() + 100 })
  await until(() => p.calls('a').length === 2)
  Object.assign(engine, { wokeAt: 0 })
  const { tasks } = await run
  assert.deepEqual([tasks.a!.status, tasks.a!.attempts], ['verified', 1])
})
