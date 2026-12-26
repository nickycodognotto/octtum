import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const run = (...args) => spawnSync(process.execPath, ['src/cli.js', ...args], { encoding: 'utf8' })

test('prints the result as JSON', () => {
  const { status, stdout } = run('Hello World', 'word '.repeat(201))
  assert.equal(status, 0)
  assert.deepEqual(JSON.parse(stdout), { slug: 'hello-world', minutes: 2 })
})

test('explains how to use it', () => {
  const { status, stderr } = run('only a title')
  assert.equal(status, 2)
  assert.notEqual(stderr.trim(), '')
})
