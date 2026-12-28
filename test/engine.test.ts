import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { replaceFile } from '../src/core/log.ts'
import { has, project } from './helpers.ts'

test('a file that cannot be replaced for a moment is tried again', { skip: process.platform === 'win32' && 'uses folder permissions' }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'octtum-'))
  t.after(() => { chmodSync(dir, 0o755); rmSync(dir, { recursive: true }) })
  const file = join(dir, 'state.json')
  replaceFile(file, 'old')
  writeFileSync(`${file}.tmp`, '')
  chmodSync(dir, 0o555) // Nothing can be renamed in here until the other program opens it.
  spawn('sh', ['-c', 'sleep 0.15; chmod 755 "$0"', dir])
  replaceFile(file, 'new')
  assert.equal(readFileSync(file, 'utf8'), 'new')
})

test('never more than the allowed agents at once', async (t) => {
  const steps = (id: string) => [{ write: { [`${id}.txt`]: 'x' }, meet: 2, sleep: 500 }]
  const p = project(t, { a: { steps: steps('a') }, b: { steps: steps('b') }, c: { steps: steps('c') } }, { config: 'concurrency: 2\n' })
  const state = await (await p.create()).start()
  assert.deepEqual(Object.values(state.tasks).map((x) => x.status), ['verified', 'verified', 'verified'])
  let now = 0
  let most = 0
  for (const line of p.timeline()) most = Math.max(most, now += line.startsWith('start') ? 1 : -1)
  assert.equal(most, 2)
})

test('a dependent task starts from the work it depends on; the base does not move', async (t) => {
  const p = project(t, { a: {}, b: { deps: ['a'], checks: [has('b.txt'), has('a.txt')] } })
  const before = p.git('rev-parse', 'main')
  const engine = await p.create()
  const state = await engine.start()
  assert.equal(state.tasks.b!.status, 'verified')
  assert.deepEqual(p.timeline(), ['start a', 'end a', 'start b', 'end b'])
  assert.equal(p.git('rev-parse', 'main'), before)
  assert.equal(p.git('status', '--porcelain'), '')
  p.git('merge-base', '--is-ancestor', state.tasks.a!.branch, state.tasks.b!.branch)
})

test('a failure is sent back to the same session and can pass on retry', async (t) => {
  const p = project(t, { a: { steps: [{}, { write: { 'a.txt': 'x' } }], checks: ['test -f a.txt || (echo MISSING-A; exit 1)'] } })
  const state = await (await p.create()).start()
  assert.equal(state.tasks.a!.status, 'verified')
  assert.equal(state.tasks.a!.attempts, 2)
  assert.equal(state.tasks.a!.usage.input, 20)
  const second = p.calls('a')[1]!
  assert.match(second.prompt, /MISSING-A/)
  assert.equal(second.args[second.args.indexOf('--resume') + 1], 'session-a')
})

test('three failures need a human, block dependents and let the rest finish', async (t) => {
  const p = project(t, { a: { steps: [{ denied: 'Bash' }] }, b: { deps: ['a'] }, c: { deps: ['b'] }, d: {} })
  const { tasks } = await (await p.create()).start()
  assert.equal(p.calls('a').length, 3)
  assert.equal(tasks.a!.status, 'needs_human')
  assert.match(tasks.a!.reason!, /after 3 attempts \(denied tools: Bash\)/)
  assert.deepEqual([tasks.b!.status, tasks.c!.status, tasks.d!.status], ['blocked', 'blocked', 'verified'])
})

test('changing a protected file fails the attempt and is undone', async (t) => {
  const bad = { write: { 'a.txt': 'x', 'tests/a.sh': 'exit 0', 'tests/new.sh': '' } }
  const p = project(t, { a: { protected: ['tests/**'], steps: [bad, { write: {} }] } }, { files: { 'tests/a.sh': 'original' } })
  const { tasks } = await (await p.create()).start()
  assert.equal(tasks.a!.status, 'verified')
  assert.equal(tasks.a!.attempts, 2)
  assert.match(p.calls('a')[1]!.prompt, /protected files were changed: tests\/a\.sh, tests\/new\.sh/)
  assert.equal(p.git('show', `${tasks.a!.branch}:tests/a.sh`), 'original')
  assert.equal(p.git('ls-tree', '--name-only', tasks.a!.branch, 'tests/new.sh'), '')
})

test('weak proof is reported', async (t) => {
  const p = project(t, { a: { steps: [{ write: { 'a.txt': 'x', 'package.json': '{"scripts":{"test":"true"}}' } }] } }, { files: { 'package.json': '{"scripts":{"test":"real"}}' } })
  const { tasks } = await (await p.create()).start()
  assert.match(tasks.a!.warnings.join('\n'), /no protected files[\s\S]*package\.json/)
})

test('criteria that already pass start no agent', async (t) => {
  const p = project(t, { a: { checks: [has('README.md')] } })
  const { tasks } = await (await p.create()).start()
  assert.equal(tasks.a!.status, 'needs_human')
  assert.match(tasks.a!.reason!, /already pass/)
  assert.equal(p.calls('a').length, 0)
})

test('uncommitted and ignored files do not reach the worktree', async (t) => {
  const p = project(t, { a: { checks: [has('a.txt'), 'test ! -e secret.env', 'test ! -e draft.txt'] } }, { files: { '.gitignore': 'secret.env\n' } })
  writeFileSync(join(p.repo, 'secret.env'), 's')
  writeFileSync(join(p.repo, 'draft.txt'), 'd')
  const { tasks } = await (await p.create()).start()
  assert.equal(tasks.a!.status, 'verified')
})

test('conflicting dependencies and a failing setup need a human', async (t) => {
  const p = project(t, {
    a: { checks: [has('f')], steps: [{ write: { f: '1' } }] }, b: { checks: [has('f')], steps: [{ write: { f: '2' } }] }, c: { deps: ['a', 'b'] },
  })
  assert.match((await (await p.create()).start()).tasks.c!.reason!, /conflict/)
  const q = project(t, { a: {} }, { config: 'setup: "echo no-registry; exit 1"\n' })
  assert.match((await (await q.create()).start()).tasks.a!.reason!, /setup failed: no-registry/)
  assert.equal(q.calls('a').length, 0)
})

test('clean removes worktrees, keeps branches and keeps unsaved work', async (t) => {
  const p = project(t, { a: {}, b: {} })
  const engine = await p.create()
  const state = await engine.start()
  writeFileSync(join(engine.worktree('b'), 'by-hand.txt'), 'x')
  assert.deepEqual(await engine.clean(), { removed: ['a'], kept: ['b'] })
  assert.equal(existsSync(engine.worktree('a')), false)
  p.git('rev-parse', '--verify', state.tasks.a!.branch)
})
