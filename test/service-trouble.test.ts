import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { useConnections } from '../src/core/services.ts'
import { fakeService } from './fake-service.ts'
import { project, until } from './helpers.ts'

// The real OpenCode against a service that refuses, or that is not there.
const KEY = 'sk-planted-0123456789'
const LIMIT = { timeout: 60_000 }

for (const [name, refuse, reason] of [
  ['a wrong key', { status: 401, message: 'Incorrect API key provided' }, 'Mine refused the key'],
  ['no credit', { status: 429, message: 'You exceeded your current quota' }, 'Mine says the account has no credit left'],
  ['a model that does not exist', { status: 404, message: 'The model m does not exist' }, 'Mine does not have the model m'],
  ['no connection', undefined, 'Mine could not be reached'],
] as const) test(`${name} pauses with a clear reason and uses no attempt`, LIMIT, async (t) => {
  const p = project(t, { a: {} }, { config: 'model: mine/m' })
  const engine = await p.create()
  const s = await fakeService(t, [{ tool: 'write', args: { filePath: join(engine.worktree('a'), 'a.txt'), content: 'x' } }, { text: 'ok' }])
  s.refuse = refuse
  let address = refuse ? s.address : 'http://127.0.0.1:9/v1'
  useConnections(() => ({ mine: { key: KEY, address, name: 'Mine' } }))
  const running = engine.start()
  t.after(() => engine.stop())
  await until(() => engine.state.status === 'paused', 40_000)
  assert.equal(engine.state.reason, reason)
  assert.equal(engine.state.tasks.a!.attempts, 0)
  s.refuse = undefined
  address = s.address
  engine.unpause()
  const { tasks } = await running
  assert.equal(tasks.a!.status, 'verified', tasks.a!.reason)
  assert.equal(tasks.a!.attempts, 1)
})
