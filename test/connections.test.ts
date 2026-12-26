import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Connections, type Vault } from '../src/app/connections.ts'
import { fakeService } from './fake-service.ts'

const KEY = 'sk-planted-0123456789'
const vault = (safe = true): Vault => ({ safe: () => safe, lock: (text) => Buffer.from([...text].reverse().join('')), unlock: (data) => [...data.toString()].reverse().join('') })
function place(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'octtum-keys-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return join(folder, 'connections.json')
}

test('a key is saved locked, only after the service accepts it, and never shown again', async (t) => {
  const file = place(t)
  const s = await fakeService(t, [])
  const c = new Connections(file, vault())
  s.refuse = { status: 401, message: 'no' }
  await assert.rejects(c.save({ name: 'My AI', address: s.address, key: KEY }), /My AI refused the key/)
  assert.equal(c.info().list.some((x) => x.own), false)
  s.refuse = undefined
  await c.save({ name: 'My AI', address: s.address, key: ` ${KEY}\n` })
  assert.ok(!readFileSync(file, 'utf8').includes(KEY))
  assert.ok(!JSON.stringify(c.info()).includes(KEY))
  const again = new Connections(file, vault())
  assert.deepEqual(again.read()['my-ai'], { key: KEY, address: s.address, name: 'My AI' })
  assert.equal(again.info().list.find((x) => x.own)?.state, 'saved')
  again.remove('my-ai')
  assert.deepEqual(new Connections(file, vault()).read(), {})
})

test('an old key is not sent to a new address, and keys do not cross the network in the open', async (t) => {
  const c = new Connections(place(t), vault())
  const [first, second] = [await fakeService(t, []), await fakeService(t, [])]
  await c.save({ name: 'mine', address: first.address, key: KEY })
  await c.save({ id: 'mine', address: second.address })
  assert.deepEqual([first.seen[0]!.key, second.seen[0]!.key], [`Bearer ${KEY}`, undefined])
  await assert.rejects(c.save({ name: 'far', address: 'http://example.com/v1', key: KEY }), /starts with https/)
  await assert.rejects(c.save({ name: 'OpenAI', address: first.address, key: KEY }), /another name/)
  await assert.rejects(c.save({ id: 'openai' }), /Paste the key/)
})

test('without a safe place, a key lasts until the app closes', async (t) => {
  const file = place(t)
  const s = await fakeService(t, [])
  const c = new Connections(file, vault(false))
  await c.save({ name: 'mine', address: s.address, key: KEY })
  assert.equal(c.info().canSave, false)
  assert.equal(c.info().list.find((x) => x.own)?.state, 'until-closed')
  assert.deepEqual(new Connections(file, vault(false)).read(), {})
})
