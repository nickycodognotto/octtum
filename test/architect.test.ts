import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Architect, readAnswer } from '../src/core/architect.ts'
import { Engine } from '../src/core/engine.ts'
import { allTestsOf, loadConfig, loadTasks } from '../src/core/tasks.ts'
import { Session } from '../src/server/session.ts'
import { project, until, type Step } from './helpers.ts'

export const taskFile = (id: string, { deps = [] as string[], command = `sh tests/${id}.sh`, proves = `The file ${id} exists.` } = {}) =>
  `---\nid: ${id}\ntitle: Task ${id}\ndepends_on: ${JSON.stringify(deps)}\nacceptance:\n  - name: ${id} tests\n    command: ${command}\n    proves: [${JSON.stringify(proves)}]\nprotected: [tests/${id}.sh]\n---\nDo ${id}.\n`
const script = (id: string) => `test -f ${id}.txt\n`
const plan = (...ids: string[]) => Object.fromEntries(ids.flatMap((id) => [[`tasks/${id}.md`, taskFile(id)], [`tests/${id}.sh`, script(id)]]))

function setup(t: TestContext, steps: Step[], files: Record<string, string> = {}) {
  const p = project(t, {}, { files })
  writeFileSync(join(p.fake, 'architect.json'), JSON.stringify(steps))
  const architect = new Architect(p.repo)
  p.closeFirst(() => architect.stop())
  const idle = () => until(() => !architect.busy, 15_000)
  const say = async (text: string, ...rest: [string?, { name: string; text: string }[]?]) => { await architect.send(text, ...rest); await idle(); return architect.view() }
  const check = async () => { await architect.check(); await idle(); return architect.view() }
  return { ...p, architect, idle, say, check }
}

test('an idea becomes tasks with their tests, and nothing in the project changes before the approval', async (t) => {
  const p = setup(t, [
    { result: 'For whom is it?\nOPTION: Only for me\nOPTION: For my team\nOPTION: For anyone' },
    { write: { ...plan('a'), 'tasks/b.md': taskFile('b', { deps: ['a'] }), 'tests/b.sh': script('b'), 'tasks/README.md': 'Left out: login.' }, result: 'Two tasks.' },
  ])
  p.put('unsaved.txt', 'mine')
  const before = [p.git('rev-parse', 'HEAD'), p.git('status', '--porcelain')]
  let view = await p.say('A tool for lists')
  assert.deepEqual([view.entries.at(-1)!.text, view.entries.at(-1)!.options, view.plan], ['For whom is it?', ['Only for me', 'For my team', 'For anyone'], undefined])
  view = await p.say('Only for me')
  assert.deepEqual(view.plan!.tasks.map((x) => [x.id, x.dependsOn, x.acceptance[0]!.proves]), [['a', [], ['The file a exists.']], ['b', ['a'], ['The file b exists.']]])
  assert.deepEqual([view.plan!.problems, view.plan!.notes, view.plan!.sessions], [[], 'Left out: login.', 6])
  const [first, second] = p.calls('architect')
  assert.ok(first!.prompt.includes('You are the Architect') && first!.prompt.includes('A tool for lists'))
  assert.ok(second!.args.includes('--resume') && !second!.prompt.includes('You are the Architect'))
  assert.equal(second!.args[second!.args.indexOf('--tools') + 1], 'Read,Glob,Grep,Edit,Write', 'it cannot run commands')
  await assert.rejects(p.architect.approve(), /Check the tests/)
  view = await p.check()
  assert.deepEqual(view.plan!.checked!.map((c) => c.passed), [false, false])
  assert.deepEqual([p.git('rev-parse', 'HEAD'), p.git('status', '--porcelain')], before)

  assert.equal(await p.architect.approve(), 'tasks')
  assert.deepEqual(p.git('show', '--name-only', '--format=%s', 'HEAD').split('\n').filter(Boolean), ['Plan 2 tasks in tasks', 'tasks/README.md', 'tasks/a.md', 'tasks/b.md', 'tests/a.sh', 'tests/b.sh'])
  assert.equal(p.git('status', '--porcelain'), before[1], 'what was not committed stays as it was')
  for (const id of ['a', 'b']) writeFileSync(join(p.fake, `${id}.json`), JSON.stringify([{ write: { [`${id}.txt`]: 'x' } }]))
  const { tasks } = await (await Engine.create(p.repo, loadTasks(join(p.repo, 'tasks')), loadConfig(p.repo))).start()
  assert.deepEqual(Object.values(tasks).map((x) => x.status), ['verified', 'verified'])
})

test('a plan that cannot be used goes back to the Architect, and only tasks and new tests are taken', async (t) => {
  const p = setup(t, [
    { write: { ...plan('a'), 'src/product.js': 'code', 'README.md': 'changed' }, result: 'first' },
    { result: 'second' },
  ])
  const view = await p.say('x')
  const calls = p.calls('architect')
  assert.equal(calls.length, 3, 'it had two chances to fix it')
  assert.match(calls[1]!.prompt, /README\.md: a plan only adds files/)
  assert.equal(view.entries.filter((e) => e.who === 'architect').length, 1)
  assert.match(view.plan!.problems.join('\n'), /README\.md: a plan only adds files/)
  await assert.rejects(p.architect.check(), /not ready/)
  await assert.rejects(p.architect.approve(), /not ready/)
  assert.equal(readFileSync(join(p.repo, 'README.md'), 'utf8'), 'base\n')
})

test('product code and tasks without plain sentences are pointed out', async (t) => {
  const p = setup(t, [{ write: { ...plan('a'), 'src/product.js': 'code' } }])
  assert.match((await p.say('x')).plan!.problems.join(), /src\/product\.js: not a task/)
  const q = setup(t, [{ write: { 'tasks/a.md': taskFile('a').replace(/\n {4}proves:.*/, ''), 'tests/a.sh': 'false' } }])
  assert.match((await q.say('x')).plan!.problems.join(), /a: the criterion "a tests" needs "proves"/)
})

test('a test that already passes is pointed out and has to be fixed before the approval', async (t) => {
  const p = setup(t, [{ write: { ...plan('a'), 'tests/a.sh': 'touch junk.txt; true' } }, { write: { 'tests/a.sh': script('a') } }])
  await p.say('x')
  let view = await p.check()
  assert.deepEqual([view.plan!.checked![0]!.passed, view.plan!.files.length], [true, 2])
  await assert.rejects(p.architect.approve(), /Check the tests/)
  view = await p.say('fix it')
  assert.equal(view.plan!.checked, undefined, 'a changed plan has to be checked again')
  assert.equal((await p.check()).plan!.checked![0]!.passed, false)
  await p.architect.approve()
})

test('closing in the middle keeps the conversation and the plan, and an unanswered message can be sent again', async (t) => {
  const p = setup(t, [{ write: plan('a'), result: 'one' }, { sleep: 60_000 }, { write: plan('b'), result: 'two' }])
  await p.say('first')
  await p.architect.send('second')
  await until(() => p.calls('architect').length === 2)
  await p.architect.stop()
  p.git('worktree', 'remove', '--force', join(p.repo, '.worktrees', 'architect'))
  const again = new Architect(p.repo)
  let view = await again.view()
  assert.deepEqual([view.entries.map((e) => e.text), view.unanswered], [['first', 'one', 'second'], true])
  await again.again()
  await until(() => !again.busy)
  view = await again.view()
  assert.deepEqual([view.entries.at(-1)!.text, view.unanswered, view.plan!.tasks.map((x) => x.id)], ['two', false, ['a', 'b']])
})

test('another AI receives the conversation so far; edits by hand and documents reach the Architect', async (t) => {
  const p = setup(t, [{ write: plan('a'), result: 'one' }, { result: 'two' }])
  await p.say('from the document', 'haiku', [{ name: 'needs.md', text: 'REQUIREMENT-1' }])
  assert.ok(p.calls('architect')[0]!.prompt.includes('<document name="needs.md">\nREQUIREMENT-1'))
  await p.architect.edit('tasks/a.md', taskFile('a').replace('Task a', 'Better name'))
  assert.equal((await p.architect.view()).plan!.tasks[0]!.title, 'Better name')
  await assert.rejects(p.architect.edit('../../README.md', 'x'), /not part of the plan/)
  await p.say('go on', 'opus')
  const { prompt, args } = p.calls('architect')[1]!
  assert.ok(!args.includes('--resume') && prompt.includes('REQUIREMENT-1') && prompt.includes('You: one') && prompt.includes('edited these files by hand; read them again: tasks/a.md'))
  assert.throws(() => p.git('show', 'HEAD:tasks/a.md'))
})

test('files of the project are never replaced, and a second plan gets its own folder', async (t) => {
  const p = setup(t, [{ write: plan('a') }, { write: { 'tasks-2/b.md': taskFile('b'), 'tests/b.sh': script('b') } }])
  await p.say('x')
  await p.check()
  p.put('tests/a.sh', 'mine')
  await assert.rejects(p.architect.approve(), /already exist in the project: tests\/a\.sh/)
  assert.equal(readFileSync(join(p.repo, 'tests/a.sh'), 'utf8'), 'mine')
  const q = setup(t, [{ write: plan('a') }, { write: { 'tasks-2/b.md': taskFile('b'), 'tests/b.sh': script('b') } }])
  await q.say('x')
  await q.check()
  await q.architect.approve()
  const view = await q.say('one more')
  const { prompt, args } = q.calls('architect').at(-1)!
  assert.ok(!args.includes('--resume') && prompt.includes('You are the Architect') && prompt.includes('User: x') && prompt.includes('approved the plan in tasks/'), 'a new plan does not carry what was read for the last one')
  assert.deepEqual([view.plan!.folder, view.plan!.tasks.map((x) => x.id)], ['tasks-2', ['b']])
})

test('only an empty folder is prepared', async (t) => {
  const p = project(t, {})
  const folder = join(p.repo, '..', 'new')
  mkdirSync(folder)
  const s = new Session()
  await s.open(folder)
  assert.deepEqual([(await s.status()).empty, (await s.status()).repo], [true, undefined])
  await s.createRepo()
  assert.deepEqual([(await s.status()).commits, existsSync(join(folder, '.git'))], [true, true])
  await s.open(p.repo)
  await assert.rejects(s.createRepo(), /Only an empty folder/)
})

test('Octtum asks whether every test of the project runs at the end, and only accepts tests that pass today', async (t) => {
  const readme = '---\nall_tests: sh all.sh\n---\nLeft out: login.'
  const p = setup(t, [{ write: { ...plan('a'), 'tasks/README.md': readme }, result: 'One task.' }], { 'all.sh': 'for f in tests/*.sh; do [ -f "$f" ] && { sh $f || exit 1; }; done; test ! -f broken' })
  let view = await p.say('An idea')
  assert.deepEqual([view.plan!.problems, view.plan!.notes, view.plan!.allTests], [[], 'Left out: login.', { command: 'sh all.sh', run: undefined, today: undefined }])
  await p.check()
  await assert.rejects(p.architect.approve(), /Choose which tests/)
  await p.architect.chooseTests(true)
  await assert.rejects(p.architect.approve(), /Check the tests/, 'what was checked has changed')
  view = await p.check()
  assert.equal(view.plan!.allTests!.today!.passed, true, 'the new tests, which fail today, are not counted')
  assert.ok(!existsSync(join(p.repo, '.worktrees', 'architect-today')) && !p.git('branch').includes('today'))
  await p.architect.approve()
  assert.equal(allTestsOf(join(p.repo, 'tasks')), 'sh all.sh')
})

test('tests of the project that already fail cannot be asked for at the end', async (t) => {
  const p = setup(t, [{ write: { ...plan('a'), 'tasks/README.md': '---\nall_tests: "false"\nrun_all_tests: true\n---\nx' }, result: 'One task.' }])
  await p.say('An idea. Run everything at the end.')
  const view = await p.check()
  assert.deepEqual([view.plan!.allTests!.run, view.plan!.allTests!.today!.passed], [true, false])
  await assert.rejects(p.architect.approve(), /already fail today/)
  await p.architect.chooseTests(false)
  await p.check()
  await p.architect.approve()
  assert.equal(allTestsOf(join(p.repo, 'tasks')), undefined)
})

test('the possible answers are taken out of the message', () => {
  assert.deepEqual(readAnswer('Which one?\n\n**SUGGESTED ANSWER:** The first'), { text: 'Which one?', options: ['The first'] })
  assert.deepEqual(readAnswer('Which?\n\n- OPTION: One\n**OPTION 2:** Two\nOPTION: Three\nOPTION: Four'), { text: 'Which?', options: ['One', 'Two', 'Three'] })
  assert.deepEqual(readAnswer('Done.'), { text: 'Done.', options: undefined })
})
