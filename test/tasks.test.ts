import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseTask } from '../src/core/tasks.ts'
import { CLI, has, project } from './helpers.ts'

const cli = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' })

test('a cycle is rejected with its ids and nothing is created', (t) => {
  const p = project(t, { a: { deps: ['c'] }, b: { deps: ['a'] }, c: { deps: ['b'] } })
  const result = cli(p.repo, 'run', 'tasks')
  assert.equal(result.status, 2)
  assert.match(result.stderr, /cycle: a -> c -> b -> a/)
  assert.equal(existsSync(join(p.repo, '.worktrees')), false)
  assert.equal(existsSync(join(p.repo, '.cadenza', 'runs')), false)
})

test('all problems are reported at once', () => {
  const problems: string[] = []
  parseTask('---\nid: Bad Id\nacceptance: []\ncolour: red\n---\n', 'x.md', problems)
  const text = problems.join('\n')
  for (const word of ['"id"', '"title"', '"acceptance"', 'colour', 'description']) assert.match(text, new RegExp(word))
})

test('unknown dependencies and bad config are rejected', (t) => {
  const p = project(t, { a: { deps: ['ghost'] } })
  assert.match(cli(p.repo, 'check', 'tasks').stderr, /unknown task "ghost"/)
  const q = project(t, { a: {} }, { config: 'concurrency: 0\n' })
  assert.match(cli(q.repo, 'check', 'tasks').stderr, /concurrency/)
})

test('the CLI runs a folder end to end and explains a logged-out Claude Code', (t) => {
  const p = project(t, { a: {}, b: { checks: [has('never')] } })
  const run = cli(p.repo, 'run', 'tasks')
  assert.equal(run.status, 1, run.stderr)
  assert.match(run.stdout, /a +VERIFIED/)
  assert.match(run.stdout, /b: NEEDS YOU - failed: check 1 after 3 attempts/)
  process.env.FAKE_LOGGED_OUT = '1'
  t.after(() => { delete process.env.FAKE_LOGGED_OUT })
  const out = cli(p.repo, 'run', 'tasks')
  assert.equal(out.status, 2)
  assert.match(out.stderr, /not logged in/)
})
