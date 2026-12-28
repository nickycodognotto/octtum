import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Engine } from '../src/core/engine.ts'
import { measure, median, redactor, writeReport, type Results } from '../src/core/report.ts'
import { loadConfig, loadExperiment, matrix } from '../src/core/tasks.ts'
import { inRepo } from '../src/core/git.ts'
import { CLI, project, until, type Step } from './helpers.ts'

const YAML = `name: demo
question: Is a reviewer worth it?
tasks: ./tasks
repetitions: 3
concurrency: 4
configs:
  solo: { model: small }
  reviewed:
    model: small
    reviewer: { model: big }
`
function setup(t: TestContext, specs: Parameters<typeof project>[1], yaml = YAML, plans: Record<string, Step[]> = {}, files = {}) {
  const p = project(t, specs, { files: { 'exp.yaml': yaml, ...files } })
  for (const [name, steps] of Object.entries(plans)) writeFileSync(join(p.fake, `${name}.json`), JSON.stringify(steps))
  const create = () => {
    const { name, question, repetitions, harnesses, tasks, concurrency, files: secret, hiddenTests } = loadExperiment(join(p.repo, 'exp.yaml'))
    const cells = matrix({ repetitions, harnesses, tasks })
    return Engine.create(p.repo, cells, { ...loadConfig(p.repo), concurrency: concurrency ?? 3 }, (e) => p.events.push(e), { name, question, repetitions, harnesses, hidden: inRepo(p.repo, secret), hiddenTests: inRepo(p.repo, hiddenTests) })
  }
  return { ...p, create }
}
const ONCE = YAML.replace('repetitions: 3', 'repetitions: 1')

test('2 tasks x 2 configs x 3 repetitions run 12 times, apart, and only one config is reviewed', async (t) => {
  const p = setup(t, { a: {}, b: {} })
  const engine = await p.create()
  const state = await engine.start()
  const devs = readdirSync(p.fake).filter((f) => f.endsWith('.calls') && !f.includes('.review'))
  const reviews = readdirSync(p.fake).filter((f) => f.endsWith('.review.calls'))
  assert.equal(devs.length, 12)
  assert.equal(reviews.length, 6)
  assert.ok(reviews.every((f) => f.includes('--reviewed--')))
  assert.ok(Object.values(state.tasks).every((x) => x.status === 'verified'))
  assert.equal(p.git('branch', '--list', 'octtum/*').split('\n').length, 12)
  assert.deepEqual(readdirSync(join(p.repo, '.worktrees', engine.log.run)), [])
  const { args } = p.calls('a--reviewed--1.review')[0]!
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Glob,Grep')
  assert.equal(args[args.indexOf('--model') + 1], 'big')
})

test('findings go back to the dev once, before the first check, and reviewer edits are undone', async (t) => {
  const p = setup(t, { a: {} }, ONCE, {
    'a--reviewed': [{ write: { 'half.txt': 'x' } }, { write: { 'a.txt': 'x' } }],
    'a--reviewed.review': [{ result: 'a.txt is missing', write: { 'sneaky.txt': 'x' } }],
  })
  const { tasks } = await (await p.create()).start()
  const cell = tasks['a--reviewed--1']!
  assert.deepEqual([cell.status, cell.attempts, cell.sessions], ['verified', 1, 3])
  assert.match(p.calls('a--reviewed--1')[1]!.prompt, /a\.txt is missing/)
  assert.match(p.calls('a--reviewed--1.review')[0]!.prompt, /half\.txt/)
  assert.equal(p.git('ls-tree', '-r', '--name-only', cell.branch).includes('sneaky.txt'), false)
  assert.equal(cell.usage.input, 30)
  // The dev session reports 0.5 and then 1 in total; the reviewer session 0.5.
  assert.deepEqual(cell.costs, { 'session-a--reviewed--1': 1, 'session-a--reviewed--1.review': 0.5 })
})

test('a crash or a usage limit starts the execution over and does not count its usage', async (t) => {
  const p = setup(t, { a: {} }, ONCE, {
    'a--solo--1': [{ write: { 'partial.txt': 'x' }, limit: true }], 'a--reviewed--1': [{ write: { 'partial.txt': 'x' }, crash: true }],
  })
  const engine = await p.create()
  const run = engine.start()
  await until(() => engine.state.status === 'paused' && p.calls('a--reviewed--1').length === 1)
  engine.unpause()
  const { tasks } = await run
  for (const id of ['a--solo--1', 'a--reviewed--1']) {
    assert.deepEqual([tasks[id]!.status, tasks[id]!.restarts, tasks[id]!.attempts], ['verified', 1, 1], id)
    assert.equal(p.git('ls-tree', '--name-only', tasks[id]!.branch, 'partial.txt'), '')
  }
  assert.equal(tasks['a--solo--1']!.usage.input, 10)
})

test('an execution that keeps crashing is not measured, and resume repeats only that one', async (t) => {
  const p = setup(t, { a: {} }, ONCE, { 'a--solo': [{ crash: true }] })
  const engine = await p.create()
  const state = await engine.start()
  engine.close()
  assert.equal(state.tasks['a--solo--1']!.problem, 'crash')
  const results = writeReport(state, p.repo, join(p.repo, 'out'))
  assert.deepEqual(results.executions.map((e) => [e.config, e.outcome]).sort(), [['reviewed', 'verified'], ['solo', 'not_measured']])
  assert.throws(() => engine.retry('a--solo--1'), /comparison/)
  writeFileSync(join(p.fake, 'a--solo.json'), JSON.stringify([{ write: { 'a.txt': 'x' } }]))
  const again = Engine.open(p.repo, engine.log.run)
  const after = await again.start()
  assert.equal(after.tasks['a--solo--1']!.status, 'verified')
  assert.equal(p.calls('a--reviewed--1').length, 1)
})

test('instructions and settings reach the agent; the experiment itself stays hidden', async (t) => {
  const yaml = 'name: x\ntasks: tasks\nrepetitions: 1\nconfigs:\n  project:\n  none: { instructions: none }\n  file: { instructions: other.md, settings: hooks.json }\n'
  const p = setup(t, { a: {} }, yaml, {}, { 'CLAUDE.md': 'PROJECT RULES', 'other.md': 'OTHER RULES', 'hooks.json': '{"hooks":{"Stop":[]}}' })
  const state = await (await p.create()).start()
  const seen = (id: string) => p.git('ls-tree', '-r', '--name-only', state.tasks[id]!.branch).split('\n')
  assert.deepEqual(seen('a--project--1'), ['CLAUDE.md', 'README.md', 'a.txt'])
  assert.deepEqual(seen('a--none--1'), ['README.md', 'a.txt'])
  assert.deepEqual(seen('a--file--1'), ['README.md', 'a.txt'])
  const system = (id: string) => { const { args } = p.calls(id)[0]!; const i = args.indexOf('--append-system-prompt'); return i < 0 ? undefined : args[i + 1] }
  assert.deepEqual([system('a--project--1'), system('a--none--1'), system('a--file--1')], ['PROJECT RULES', undefined, 'OTHER RULES'])
  const { args } = p.calls('a--file--1')[0]!
  assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]!), { hooks: { Stop: [] }, claudeMdExcludes: ['**/CLAUDE.md'] })
})

test('hidden tests are only there during checks, and neither folder nor history gives the setup away', async (t) => {
  const yaml = ONCE + 'hide: [notes]\nhidden_tests: [tests/secret]\n'
  const p = setup(t, { a: { checks: ['sh tests/secret/check.sh'], protected: ['tests/secret/**', 'README.md'] } }, yaml, { 'a--solo': [{}, { write: { 'a.txt': 'x' } }] },
    { 'tests/secret/check.sh': 'test -f a.txt || { echo NEEDS-A; exit 1; }', 'notes/why.md': 'experiment' })
  const { tasks } = await (await p.create()).start()
  const solo = tasks['a--solo--1']!
  assert.deepEqual([solo.status, solo.attempts, solo.peeked], ['verified', 2, false])
  assert.equal(p.git('ls-tree', '-r', '--name-only', solo.branch), 'README.md\na.txt')
  assert.doesNotMatch(p.git('log', '--stat', '--format=%s', solo.branch), /secret|notes/)
  assert.doesNotMatch(solo.branch, /solo/)
  const [first, second] = p.calls('a--solo--1')
  assert.doesNotMatch(first!.prompt + first!.args.join(' '), /secret/)
  assert.match(first!.prompt, /Do not change files matching: README\.md\./)
  assert.match(second!.prompt, /NEEDS-A/)
})

test('bad experiments are refused, and nothing starts without a yes', (t) => {
  const p = setup(t, { a: {}, b: { deps: ['a'] } }, YAML.replace('model: small }', 'modle: small }'))
  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: p.repo, encoding: 'utf8', input: '' })
  const bad = cli('compare', 'exp.yaml')
  assert.equal(bad.status, 2)
  assert.match(bad.stderr, /solo: unknown field "modle"/)
  assert.match(bad.stderr, /b: "depends_on" is not allowed/)
  const q = setup(t, { a: {} })
  const ask = spawnSync(process.execPath, [CLI, 'compare', 'exp.yaml'], { cwd: q.repo, encoding: 'utf8', input: '' })
  assert.match(ask.stdout, /6 executions[\s\S]*At most 24 agent sessions[\s\S]*Nothing was started/)
  assert.equal(existsSync(join(q.repo, '.octtum', 'runs')), false)
})

test('the report adds up, says what failed and hides the machine', async (t) => {
  const leak = `test -f a.txt || (echo "at $PWD/x.js for ${homedir()}/notes password=hunter22 sk-abcdefghijklmnop me@example.com"; exit 1)`
  const p = setup(t, { a: { checks: [leak] } }, YAML, { 'a--solo': [{}] })
  const run = spawnSync(process.execPath, [CLI, 'compare', 'exp.yaml', '--yes'], { cwd: p.repo, encoding: 'utf8', input: '' })
  assert.equal(run.status, 0, run.stdout + run.stderr)
  const [id] = readdirSync(join(p.repo, '.octtum', 'runs'))
  assert.equal(spawnSync(process.execPath, [CLI, 'report', id!, '--out', 'pub'], { cwd: p.repo }).status, 0)
  const read = (f: string) => readFileSync(join(p.repo, 'pub', f), 'utf8')
  const results = JSON.parse(read('results.json')) as Results
  const solo = measure(results.executions.filter((e) => e.config === 'solo'))
  assert.deepEqual([solo.measured, solo.verified], [3, 0])
  assert.match(read('report.md'), /\| Verified \| 0 of 3 \(0%\) \| 3 of 3 \(100%\) \|/)
  assert.match(read('report.md'), /per execution \| \$1\.50 \| \$1\.00 \|[\s\S]*per verified execution \| none verified \| \$1\.00 \|/)
  assert.match(read('report.md'), /a, solo, repetition 1\n\nfailed: check 1 after 3 attempts/)
  for (const f of ['results.json', 'report.md', 'report.html']) {
    for (const secret of [p.repo, homedir(), 'hunter22', 'sk-abcdef', 'me@example.com']) assert.equal(read(f).includes(secret), false, `${f} has ${secret}`)
    assert.match(read(f), /(<|&lt;)repo(>|&gt;)\/x\.js/)
  }
  assert.doesNotMatch(read('report.html'), /(src|href)=|https?:|url\(/)
})

test('median and redaction details', () => {
  assert.deepEqual([median([]), median([3, 1, 2]), median([1, 2, 3, 10])], [0, 2, 2.5])
  const clean = redactor('/work/app')
  assert.equal(clean('/work/app/.worktrees/1/a--x--1/src/a.ts and /home/ana/k'), '<repo>/src/a.ts and <home>/k')
  const windows = redactor('C:\\Users\\ana\\app')
  for (const path of ['C:\\Users\\ana\\app', 'C:/Users/ana/app', JSON.stringify('C:\\Users\\ana\\app').slice(1, -1)]) assert.equal(windows(`at ${path}/x.js`), 'at <repo>/x.js')
  if (process.platform === 'win32') assert.equal(windows('at /c/Users/ana/app/.worktrees/1/a-2/x.js'), 'at <repo>/x.js')
  for (const path of ['C:\\Users\\bia\\k', 'C:/Users/bia/k', '/c/Users/bia/k']) assert.doesNotMatch(windows(path), /bia|Users/)
  assert.equal(clean('tokens used: fine'), 'tokens used: fine')
})

test('an execution that was running while the computer slept starts over, even if it finished', async (t) => {
  const { create, ...p } = setup(t, { a: {} }, YAML.replace('repetitions: 3', 'repetitions: 1').replace('concurrency: 4', 'concurrency: 1'), { a: [{ sleep: 300, write: { 'a.txt': 'x' } }] })
  const engine = await create()
  const run = engine.start()
  await until(() => p.events.some((e) => e.type === 'agent'))
  Object.assign(engine, { wokeAt: Date.now() + 100 })
  await until(() => p.events.some((e) => e.type === 'restarted'))
  Object.assign(engine, { wokeAt: 0 })
  const { tasks } = await run
  assert.deepEqual(Object.values(tasks).map((x) => [x.status, x.restarts]).sort(), [['verified', 0], ['verified', 1]])
})
