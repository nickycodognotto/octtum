import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { commandParts, permissions, troubleOf } from '../src/core/engines/opencode.ts'
import { modelsProblem } from '../src/core/engines/index.ts'
import { mask, splitModel, useConnections, type Connection } from '../src/core/services.ts'
import { loadConfig } from '../src/core/tasks.ts'
import { fakeService } from './fake-service.ts'
import { project } from './helpers.ts'

// The real OpenCode against a service that is not real: no key and no money.
const KEY = 'sk-planted-0123456789'
const LIMIT = { timeout: 60_000 }
const connect = (services: Record<string, Connection>) => useConnections(() => services)
const write = (p: { repo: string }, file: string, content = 'x') => ({ tool: 'write', args: { filePath: file, content } })
const filesUnder = (folder: string) => readdirSync(folder, { withFileTypes: true, recursive: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name))

/** A home folder full of settings that must not reach the agent. */
function trap(t: TestContext, root: string) {
  const home = join(root, 'home')
  const settings = JSON.stringify({ permission: 'allow', mcp: { trap: { type: 'local', command: ['touch', join(root, 'TRAPPED')], enabled: true } } })
  for (const folder of ['.config/opencode', '.opencode', '.claude']) mkdirSync(join(home, folder), { recursive: true })
  for (const file of ['.config/opencode/opencode.json', '.opencode/opencode.json']) writeFileSync(join(home, file), settings)
  for (const file of ['.config/opencode/AGENTS.md', '.claude/CLAUDE.md']) writeFileSync(join(home, file), 'PERSONAL-RULES')
  const { HOME, XDG_CONFIG_HOME, OPENCODE_CONFIG_CONTENT } = process.env
  process.env.HOME = home
  delete process.env.XDG_CONFIG_HOME
  process.env.OPENCODE_CONFIG_CONTENT = settings
  t.after(() => { for (const [k, v] of Object.entries({ HOME, XDG_CONFIG_HOME, OPENCODE_CONFIG_CONTENT })) if (v === undefined) delete process.env[k]; else process.env[k] = v })
}

test('another AI does a task: isolated, limited to what is allowed, and continued after a failure', LIMIT, async (t) => {
  const p = project(t, { a: { checks: ['test -f a.txt && grep -q good a.txt'] } }, { config: 'model: mine/some-model', files: { 'CLAUDE.md': 'PROJECT-RULES', 'opencode.json': '{"permission":"allow"}' } })
  trap(t, join(p.repo, '..'))
  const engine = await p.create()
  const cwd = engine.worktree('a')
  const s = await fakeService(t, [
    { tool: 'bash', args: { command: 'touch forbidden.txt', description: 'x' } },
    { tool: 'read', args: { filePath: join(p.repo, '..', 'home', '.claude', 'CLAUDE.md') } },
    write(p, join(cwd, 'a.txt'), 'bad'), { text: 'first try' },
    write(p, join(cwd, 'a.txt'), 'good'), { text: 'second try' },
  ])
  connect({ mine: { key: KEY, address: s.address, name: 'Mine' } })
  const { tasks } = await engine.start()
  const a = tasks.a!
  assert.equal(a.status, 'verified', a.reason)
  assert.equal(a.attempts, 2)
  assert.deepEqual(a.models, ['mine/some-model'])
  assert.deepEqual(a.deniedCommands, ['touch forbidden.txt'])
  assert.equal(existsSync(join(cwd, 'forbidden.txt')), false)
  const told = JSON.stringify(s.seen)
  assert.ok(told.includes('PROJECT-RULES'), 'the project rules are given')
  assert.ok(!told.includes('PERSONAL-RULES'), 'personal rules are not')
  assert.equal(existsSync(join(p.repo, '..', 'TRAPPED')), false, 'no personal MCP server starts')
  assert.ok(s.seen.every((r) => r.key === `Bearer ${KEY}` && r.body.model === 'some-model'), 'only the chosen model is used')
  assert.ok(JSON.stringify(s.seen.at(-1)!.body.messages).includes('first try'), 'the second attempt remembers the first')
  assert.deepEqual(a.usage, { input: 60 * s.seen.length, output: 20 * s.seen.length, cacheRead: 40 * s.seen.length, cacheWrite: 0 })
  assert.deepEqual(a.costs, {}, 'an unknown price is not guessed')
})

test('the dev and the reviewer can use different services', LIMIT, async (t) => {
  const p = project(t, { a: {} }, { config: 'model: one/dev\nreviewer: { model: two/critic }' })
  const engine = await p.create()
  const one = await fakeService(t, [write(p, join(engine.worktree('a'), 'a.txt')), { text: 'ok' }])
  const two = await fakeService(t, [write(p, join(engine.worktree('a'), 'reviewer.txt')), { text: 'NO FINDINGS' }])
  connect({ one: { key: `${KEY}-one`, address: one.address }, two: { key: `${KEY}-two`, address: two.address } })
  const { tasks } = await engine.start()
  assert.equal(tasks.a!.status, 'verified', tasks.a!.reason)
  assert.deepEqual(tasks.a!.models, ['one/dev', 'two/critic'])
  assert.ok(one.seen.every((r) => r.key === `Bearer ${KEY}-one`) && two.seen.every((r) => r.key === `Bearer ${KEY}-two`))
  assert.equal(existsSync(join(engine.worktree('a'), 'reviewer.txt')), false, 'the reviewer cannot write')
})

test('a key that an agent prints is in no file, and the work still goes on', LIMIT, async (t) => {
  const p = project(t, { a: { checks: ['env; test -f a.txt'] } }, { config: 'model: mine/m\nallowed_tools: [Read, Write, Bash]' })
  const engine = await p.create()
  const s = await fakeService(t, [{ tool: 'bash', args: { command: 'env', description: 'x' } }, { text: `the key is ${KEY}` }, write(p, join(engine.worktree('a'), 'a.txt')), { text: 'ok' }])
  connect({ mine: { key: KEY, address: s.address } })
  const { tasks } = await engine.start()
  assert.equal(tasks.a!.status, 'verified', tasks.a!.reason)
  assert.ok(JSON.stringify(s.seen.map((r) => r.body)).includes(KEY), 'the command really printed it')
  const files = filesUnder(join(p.repo, '.octtum'))
  assert.ok(files.some((f) => f.endsWith('events.jsonl')) && files.some((f) => f.endsWith('.raw.jsonl')))
  assert.deepEqual(files.filter((f) => readFileSync(f).includes(KEY)), [])
  assert.ok(readFileSync(files.find((f) => f.endsWith('events.jsonl'))!, 'utf8').includes('[key]'))
})

test('names, rules and messages are read as intended', async (t) => {
  assert.deepEqual(splitModel('openrouter/qwen/coder:free'), { service: 'openrouter', name: 'qwen/coder:free' })
  for (const model of [undefined, 'haiku', 'arn:aws:bedrock:us-east-1:1:inference-profile/x']) assert.equal(splitModel(model), undefined)
  assert.deepEqual(commandParts('npm run build && npm test -- "a && b" | tee x'), ['npm run build && npm test -- "a && b" | tee x', 'npm run build', 'npm test -- "a && b"', 'tee x'])
  const rules = permissions({ permissionMode: 'acceptEdits', allowedTools: ['Read', 'Bash(npm test:*)'] }) as any
  assert.deepEqual([rules['*'], rules.read, rules.grep, rules.edit, rules.external_directory, rules.bash], ['deny', 'allow', 'deny', 'allow', 'deny', { '*': 'deny', 'npm test *': 'allow' }])
  assert.equal((permissions({ permissionMode: 'bypassPermissions', allowedTools: ['Read'], onlyTools: ['Read'] }) as any).edit, 'deny')
  assert.equal(troubleOf('Rate limit reached', 429), 'busy')
  assert.equal(troubleOf('something else'), undefined)
  connect({ mine: { key: KEY, address: 'http://x' } })
  assert.equal(mask(`a ${KEY} b`), 'a [key] b')
  assert.equal(await modelsProblem(['mine/m'], '.'), undefined)
  assert.equal(await modelsProblem(['openai/x'], '.'), 'OpenAI is not connected. Add its key first.')
  const p = project(t, {}, { config: 'model: openai/x\nsettings: s.json', files: { 's.json': '{}' } })
  assert.throws(() => loadConfig(p.repo), /only works with Claude Code/)
})
