import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { advise } from '../src/core/advice.ts'
import { dropPlans, ending, merge, pullRequest } from '../src/core/finish.ts'
import type { Task } from '../src/core/tasks.ts'
import { GitHubLogin, githubState } from '../src/core/github.ts'
import { readPullText, writePullText } from '../src/core/pull-text.ts'
import { Session } from '../src/server/session.ts'
import { project, until } from './helpers.ts'

const signal = new AbortController().signal
async function finished(t: TestContext, specs: Parameters<typeof project>[1]) {
  const p = project(t, specs)
  const engine = await p.create()
  const state = await engine.start()
  engine.close()
  return { ...p, state }
}

/** The Architect of this project wrote these folders. */
function approved(p: { repo: string }, ...folders: string[]) {
  mkdirSync(join(p.repo, '.octtum', 'architect'), { recursive: true })
  writeFileSync(join(p.repo, '.octtum', 'architect', 'chat.jsonl'), folders.map((f) => JSON.stringify({ who: 'octtum', text: '', approved: f }) + '\n').join(''))
}

test('the task files of a finished plan leave the branch, and nothing else does', async (t) => {
  const p = await finished(t, { a: {}, b: {} })
  p.put('tasks/notes.txt', 'mine')
  p.put('tasks/README.md', 'the plan')
  p.put('tasks-2/later.md', '---\nid: later\n---\n')
  p.git('add', '-A'); p.git('commit', '-qm', 'files')
  await merge(p.repo, p.state, undefined, signal)
  assert.deepEqual((await ending(p.repo, p.state)).plans, [], 'files that a person wrote are not offered')
  approved(p, 'tasks', 'tasks-2')
  assert.deepEqual((await ending(p.repo, p.state)).plans, ['tasks'], 'a plan that did not run yet stays')
  p.put('tasks/a.md', 'changed and not committed')
  await assert.rejects(dropPlans(p.repo, p.state), /not committed/)
  assert.equal(readFileSync(join(p.repo, 'tasks', 'a.md'), 'utf8'), 'changed and not committed')
  p.git('checkout', '--', 'tasks/a.md')
  p.put('unsaved.txt', 'mine')
  await dropPlans(p.repo, p.state)
  assert.deepEqual(['tasks/a.md', 'tasks/b.md', 'tasks/README.md', 'tasks/notes.txt', 'tasks-2/later.md', 'a.txt', 'b.txt'].map((f) => existsSync(join(p.repo, f))), [false, false, false, true, true, true, true])
  assert.equal(p.git('status', '--porcelain'), '?? unsaved.txt')
  assert.deepEqual((await ending(p.repo, p.state)).plans, [])
  await assert.rejects(dropPlans(p.repo, p.state), /no task files/)
})

test('tasks that ran apart are joined, checked together and brought into the branch', async (t) => {
  const p = await finished(t, { a: {}, b: {}, c: { deps: ['a'] }, d: { checks: ['false'] } })
  const before = await ending(p.repo, p.state)
  assert.deepEqual([before.tasks, before.total, before.target, before.merged, before.files, before.remote], [['Task a', 'Task b', 'Task c'], 4, 'main', false, 3, undefined])
  p.put('unsaved.txt', 'mine')
  await merge(p.repo, p.state, undefined, signal)
  assert.deepEqual(['a', 'b', 'c'].map((id) => existsSync(join(p.repo, `${id}.txt`))), [true, true, true])
  assert.equal(p.git('status', '--porcelain'), '?? unsaved.txt')
  assert.equal((await ending(p.repo, p.state)).merged, true)
  assert.ok(!existsSync(join(p.repo, '.worktrees', `finish-${p.state.id}`)) && !p.git('branch').includes('joining'))
})

test('every test of the project runs when the work is joined, if the plan asks for it', async (t) => {
  const p = await finished(t, { a: {} })
  const state = { ...p.state, config: { ...p.state.config, allTests: 'echo old test broke; test ! -f a.txt' } }
  const head = p.git('rev-parse', 'HEAD')
  await assert.rejects(merge(p.repo, state, undefined, signal), (e: any) => /tests of the whole project do not/.test(e.message) && e.problems.includes('old test broke'))
  assert.equal(p.git('rev-parse', 'HEAD'), head)
  await merge(p.repo, state, undefined, signal, true)
  assert.ok(existsSync(join(p.repo, 'a.txt')))
})

test('one task can be taken alone, with what it was built on', async (t) => {
  const p = await finished(t, { a: {}, b: {}, c: { deps: ['a'] } })
  await merge(p.repo, p.state, 'c', signal)
  assert.deepEqual(['a', 'b', 'c'].map((id) => existsSync(join(p.repo, `${id}.txt`))), [true, false, true])
  assert.equal((await ending(p.repo, p.state)).merged, false)
})

test('nothing changes when the tasks break one another, touch the same lines or meet work that is not committed', async (t) => {
  const p = await finished(t, { a: { checks: ['test -f a.txt && ! test -f b.txt'] }, b: {} })
  const head = p.git('rev-parse', 'HEAD')
  await assert.rejects(merge(p.repo, p.state, undefined, signal), (e: any) => /no longer pass/.test(e.message) && e.problems[0] === 'Task a: check 1')
  const q = await finished(t, { a: { steps: [{ write: { 'a.txt': '1', same: 'x' } }] }, b: { steps: [{ write: { 'b.txt': '1', same: 'y' } }] } })
  await assert.rejects(merge(q.repo, q.state, undefined, signal), /"Task b" changed the same lines/)
  q.put('a.txt', 'mine')
  await assert.rejects(merge(q.repo, q.state, 'a', signal), /not committed/)
  assert.equal(readFileSync(join(q.repo, 'a.txt'), 'utf8'), 'mine')
  assert.equal(p.git('rev-parse', 'HEAD'), head)
})

test('a branch that is not open moves too, and work done meanwhile stays', async (t) => {
  const p = await finished(t, { a: {} })
  p.git('commit', '--allow-empty', '-qm', 'later')
  p.git('switch', '-qc', 'other')
  await merge(p.repo, p.state, undefined, signal)
  assert.ok(!existsSync(join(p.repo, 'a.txt')))
  assert.match(p.git('log', '--format=%s', 'main'), /later/)
  assert.equal(p.git('show', 'main:a.txt'), 'x')
})

test('a pull request sends one branch, and never moves the main one', { skip: process.platform === 'win32' ? 'uses a shell script' : false }, async (t) => {
  const p = await finished(t, { a: {} })
  const remote = join(p.repo, '..', 'hub')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  // The name says GitHub and git goes to the folder.
  p.git('config', `url.${remote}.insteadOf`, 'https://github.com/me/thing.git')
  p.git('remote', 'add', 'origin', 'https://github.com/me/thing.git')
  p.git('push', '-q', 'origin', 'main')
  const gh = join(p.fake, 'gh')
  writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "$@" > ${p.fake}/gh.args\necho https://github.com/me/thing/pull/7\n`, { mode: 0o755 })
  process.env.OCTTUM_GH = gh
  const none = join(p.fake, 'missing')
  t.after(() => { process.env.OCTTUM_GH = none })
  const main = p.git('rev-parse', 'main')
  const hub = (...args: string[]) => execFileSync('git', args, { cwd: remote, encoding: 'utf8' }).trim()
  const { remote: to } = await ending(p.repo, p.state)
  assert.deepEqual(to, { name: 'me/thing', github: true, main: 'main', branch: `octtum-${p.state.id}` })
  assert.deepEqual(await pullRequest(p.repo, p.state, { title: 'T', body: 'B' }, signal), { url: 'https://github.com/me/thing/pull/7' })
  assert.deepEqual([p.git('rev-parse', 'main'), hub('rev-parse', 'main')], [main, main])
  assert.equal(hub('show', `octtum-${p.state.id}:a.txt`), 'x')
  assert.ok(hub('ls-tree', '-r', '--name-only', `octtum-${p.state.id}`).includes('tasks/a.md'), 'files that a person wrote are sent')
  approved(p, 'tasks')
  await pullRequest(p.repo, p.state, { title: 'T', body: 'B', plans: true }, signal)
  assert.ok(hub('ls-tree', '-r', '--name-only', `octtum-${p.state.id}`).includes('tasks/a.md'))
  await pullRequest(p.repo, p.state, { title: 'T', body: 'B' }, signal)
  assert.ok(!hub('ls-tree', '-r', '--name-only', `octtum-${p.state.id}`).includes('tasks/a.md'))
  assert.ok(existsSync(join(p.repo, 'tasks', 'a.md')), 'the project keeps them')
  const sent = hub('rev-parse', `octtum-${p.state.id}`)
  await new Promise((r) => setTimeout(r, 1100)) // Git dates commits by the second.
  await pullRequest(p.repo, p.state, { title: 'T', body: 'B' }, signal)
  assert.equal(hub('rev-parse', `octtum-${p.state.id}`), sent, 'trying again sends the same')
  await pullRequest(p.repo, p.state, { title: 'T', body: 'B', plans: true }, signal)
  assert.ok(hub('ls-tree', '-r', '--name-only', `octtum-${p.state.id}`).includes('tasks/a.md'), 'and another choice goes on from there')
  assert.deepEqual(readFileSync(join(p.fake, 'gh.args'), 'utf8').trim().split('\n'), ['pr', 'create', '--base', 'main', '--head', `octtum-${p.state.id}`, '--title', 'T', '--body', 'B'])
  assert.equal((await ending(p.repo, p.state)).pr, 'https://github.com/me/thing/pull/7')
  process.env.OCTTUM_GH = none
  const at = hub('rev-parse', `octtum-${p.state.id}`)
  await assert.rejects(pullRequest(p.repo, p.state, { title: 'T', body: 'B' }, signal), /Connect GitHub first/)
  assert.equal(hub('rev-parse', `octtum-${p.state.id}`), at, 'nothing is sent before it is connected')
  assert.match((await pullRequest(p.repo, p.state, { title: 'A & B', body: 'x\ny', byHand: true }, signal)).url!, /compare\/main\.\.\.octtum-.*&title=A%20%26%20B&body=x%0Ay$/)
  writeFileSync(gh, '#!/bin/sh\n[ "$1" = auth ] && exit 0\necho "GraphQL: it is not possible" >&2\nexit 1\n')
  process.env.OCTTUM_GH = gh
  await assert.rejects(pullRequest(p.repo, p.state, { title: 'T', body: 'B' }, signal), /did not open the pull request: GraphQL: it is not possible/)
})

test('a note reaches an agent at work, a waiting task and one whose tests are running, and is not lost', async (t) => {
  const p = project(t, { a: { steps: [{ sleep: 60_000 }, { write: { 'a.txt': 'x' } }] }, b: { deps: ['a'] }, c: { checks: ['test -f c.txt && sleep 1'] } })
  const session = new Session()
  await session.open(p.repo)
  p.closeFirst(() => session.close())
  const run = await session.start({ kind: 'tasks', folder: 'tasks', setup: {}, concurrency: 2 })
  const task = (id: string) => session.state(run).tasks[id]!
  await until(() => p.calls('a').length === 1 && task('c').status === 'verifying' && p.calls('c').length === 1, 15_000)
  for (const id of ['a', 'b', 'c']) await session.act(run, 'note', { task: id, message: `NOTE-${id}` })
  await until(() => session.state(run).status === 'finished', 20_000)
  assert.deepEqual(['a', 'b', 'c'].map((id) => [task(id).status, task(id).notes]), [['verified', []], ['verified', []], ['verified', []]])
  assert.ok(p.calls('a')[1]!.args.includes('--resume') && p.calls('a')[1]!.prompt.includes('NOTE-a'))
  assert.ok(p.calls('b')[0]!.prompt.includes('NOTE-b') && p.calls('b')[0]!.prompt.includes('Do b.'))
  assert.equal(p.calls('c').length, 2, 'the tests had passed, and the note is still worth another turn')
  await assert.rejects(session.act(run, 'note', { task: 'a', message: 'x' }), /not in progress/)
})

test('an interrupted task waits for the person while the others go on', async (t) => {
  const p = project(t, { a: { steps: [{ sleep: 60_000 }, { write: { 'a.txt': 'x' } }] }, b: { steps: [{ sleep: 700, write: { 'b.txt': 'x' } }] }, c: { deps: ['a'] } })
  const session = new Session()
  await session.open(p.repo)
  p.closeFirst(() => session.close())
  const run = await session.start({ kind: 'tasks', folder: 'tasks', setup: {}, concurrency: 2 })
  await until(() => p.calls('a').length === 1 && p.calls('b').length === 1)
  await session.act(run, 'hold', { task: 'a' })
  assert.deepEqual([session.state(run).tasks.a!.status, session.state(run).tasks.a!.problem], ['needs_human', 'stopped'])
  await until(() => session.control(run) === 'idle')
  assert.deepEqual(Object.values(session.state(run).tasks).map((x) => x.status), ['needs_human', 'verified', 'blocked'])
  await session.act(run, 'retry', { task: 'a', message: 'go on' })
  await until(() => session.control(run) === 'idle')
  assert.deepEqual(Object.values(session.state(run).tasks).map((x) => x.status), ['verified', 'verified', 'verified'])
  assert.deepEqual((await session.finish(run, 'merge', {})), {})
  await session.finish(run, 'clean', {})
  assert.equal((await session.ending(run)).folders, 0)
})

test('the suggested setup follows the tasks', () => {
  const task = (id: string, dependsOn: string[] = [], more: Partial<Task> = {}) => ({ id, title: id, body: 'x', dependsOn, acceptance: [{ name: 'n', command: 'c' }], protected: ['t'], timeoutMinutes: 1, verifyTimeoutMinutes: 1, ...more }) as Task
  const pick = (tasks: Task[], limit = 3) => { const { model, reviewer, concurrency } = advise(tasks, limit).options.find((o) => o.id === 'recommended')!; return [concurrency, model, reviewer] }
  assert.deepEqual(pick([task('a')]), [1, 'sonnet', ''])
  assert.deepEqual(pick([task('a'), task('b', ['a'])]), [1, 'sonnet', 'sonnet'])
  assert.deepEqual(pick([task('a'), task('b'), task('c', [], { protected: [] })]), [3, 'sonnet', 'sonnet'])
  assert.deepEqual(pick(['a', 'b', 'c', 'd', 'e'].map((x) => task(x)), 4), [4, 'sonnet', ''])
  assert.deepEqual(pick([task('a', [], { body: 'x'.repeat(3000) })]), [1, 'opus', 'sonnet'])
})

test('the GitHub program is found where the app learns that programs are', { skip: process.platform === 'win32' ? 'uses a shell script' : false }, async (t) => {
  const p = project(t, { a: {} })
  const before = [process.env.PATH, process.env.OCTTUM_GH] as const
  t.after(() => { [process.env.PATH, process.env.OCTTUM_GH] = before })
  process.env.OCTTUM_GH = 'octtum-test-gh'
  assert.deepEqual(await githubState(), { state: 'missing' })
  writeFileSync(join(p.fake, 'octtum-test-gh'), '#!/bin/sh\necho "Logged in to github.com account someone (keyring)"\n', { mode: 0o755 })
  process.env.PATH = `${p.fake}:${process.env.PATH}`
  assert.deepEqual(await githubState(), { state: 'in', account: 'someone' })
})

test('the login of GitHub shows a code, waits for the person and can be left', { skip: process.platform === 'win32' ? 'uses a shell script' : false }, async (t) => {
  const p = project(t, { a: {} })
  const before = process.env.OCTTUM_GH
  t.after(() => { process.env.OCTTUM_GH = before })
  const gh = join(p.fake, 'gh')
  const at = (name: string) => join(p.fake, name)
  writeFileSync(gh, `#!/bin/sh
if [ "$2" = status ]; then [ -f '${at('in')}' ] && echo "Logged in to github.com account someone (keyring)" && exit 0; echo "You are not logged into any GitHub hosts." >&2; exit 1; fi
echo "! One-time code (AB12-CD34)" >&2
while [ ! -f '${at('in')}' ]; do [ -f '${at('no')}' ] && echo "access denied" >&2 && exit 1; sleep 0.05; done
`, { mode: 0o755 })
  process.env.OCTTUM_GH = gh
  const login = new GitHubLogin()
  assert.equal((await login.info()).state, 'out')
  assert.equal((await login.start()).code, 'AB12-CD34')
  await login.cancel()
  assert.deepEqual(await login.info(), { state: 'out', error: undefined })
  await login.start()
  writeFileSync(at('no'), '')
  for (let i = 0; i < 100 && (await login.info()).code; i++) await new Promise((r) => setTimeout(r, 50))
  assert.match((await login.info()).error!, /access denied/)
  rmSync(at('no'))
  await login.start()
  writeFileSync(at('in'), '')
  for (let i = 0; i < 100 && (await login.info()).code; i++) await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual(await login.info(), { state: 'in', account: 'someone', error: undefined })
})

test('the text of a pull request is about the whole branch, without tools and in the form of the project', async (t) => {
  const p = project(t, { a: {}, b: { checks: ['false'] } }, { files: { '.github/PULL_REQUEST_TEMPLATE.md': '## Why' } })
  p.git('remote', 'add', 'origin', 'https://github.com/me/thing.git')
  p.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  const run = async () => { const engine = await p.create(); const state = await engine.start(); engine.close(); return state }
  const first = await run()
  await merge(p.repo, first, undefined, signal)
  p.git('rm', '-q', 'tasks/a.md', 'tasks/b.md')
  p.put('tasks/c.md', '---\nid: c\ntitle: Task c\nacceptance:\n  - name: check\n    command: test -f c.txt\n    proves: [C is there]\n---\nDo c.\n')
  p.git('add', '-A'); p.git('commit', '-qm', 'next plan')
  writeFileSync(join(p.fake, 'c.json'), JSON.stringify([{ write: { 'c.txt': 'x' } }]))
  const state = await run()
  writeFileSync(join(p.fake, 'pull.json'), JSON.stringify([{ result: 'Here it is:\n\nTITLE: feat(x): both\n\n## Why\nBecause.' }, { result: 'sorry' }]))
  assert.deepEqual(await writePullText(p.repo, state, signal), { title: 'feat(x): both', body: '## Why\nBecause.' })
  const [{ prompt, args }] = p.calls('pull') as [{ prompt: string; args: string[] }]
  for (const part of ['## Why', '## Task a', '## Task c', '- C is there', 'c.txt']) assert.ok(prompt.includes(part), part)
  assert.ok(!prompt.includes('## Task b'))
  assert.equal(args[args.indexOf('--tools') + 1], '')
  await assert.rejects(writePullText(p.repo, state, signal), /could not write the description/)
  assert.deepEqual(readPullText('**TITLE:** one\n\ntwo'), { title: 'one', body: 'two' })
})
