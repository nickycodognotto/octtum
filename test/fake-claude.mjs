#!/usr/bin/env node
// Stands in for Claude Code. $FAKE_DIR/<task>.json lists what each call does, in order; the last one repeats.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
const args = process.argv.slice(2)
const say = (e) => process.stdout.write(JSON.stringify(e) + '\n')
if (args[0] === 'auth') { say({ loggedIn: !process.env.FAKE_LOGGED_OUT }); process.exit(0) }
const dir = process.env.FAKE_DIR
const talking = basename(process.cwd()) === 'architect'
const pulling = existsSync('.octtum/runs')
const reviewing = !talking && !pulling && args.includes('--tools')
// Folders in a comparison have neutral names, so the saved state says which execution this is.
const folder = basename(process.cwd())
const state = pulling ? { tasks: { pull: { id: 'pull', branch: folder } } } : talking ? { tasks: { architect: { id: 'architect', branch: 'architect' } } } : JSON.parse(readFileSync(join('../../../.octtum/runs', basename(dirname(process.cwd())), 'state.json'), 'utf8'))
const self = Object.values(state.tasks).find((t) => basename(t.branch) === folder)
const cwd = self.id + (self.restarts ? `--x${self.restarts + 1}` : '')
const task = reviewing ? `${cwd}.review` : cwd
const prompt = readFileSync(0, 'utf8')
const calls = join(dir, `${task}.calls`)
const n = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').length : 0
appendFileSync(calls, JSON.stringify({ prompt, args }) + '\n')
// A comparison names executions <task>--<config>--<n>; the most specific plan wins.
const names = [cwd, cwd.split('--').slice(0, 2).join('--'), cwd.split('--')[0]].map((x) => join(dir, `${x}${reviewing ? '.review' : ''}.json`))
const found = names.find((f) => existsSync(f))
const plan = found ? JSON.parse(readFileSync(found, 'utf8')) : [{ result: 'NO FINDINGS' }]
const step = plan[Math.min(n, plan.length - 1)]
const mark = (what) => appendFileSync(join(dir, 'timeline'), `${what} ${task}\n`)
mark('start')
writeFileSync(join(dir, 'pid'), String(process.pid))
const session_id = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : `session-${task}`
const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : '1'
say({ type: 'system', subtype: 'init', session_id, model: `fake-${model}`, claude_code_version: '0' })
if (step.denied && step.command) say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tool-1', name: step.denied, input: { command: step.command } }] } })
if (step.denied) say({ tool_use_id: 'tool-1', type: 'system', subtype: 'permission_denied', tool_name: step.denied, decision_reason: 'no approval surface' })
for (const [file, text] of Object.entries(step.write ?? {})) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }
// Waits for others to start, however slow the computer is.
const started = () => readFileSync(join(dir, 'timeline'), 'utf8').split('\n').filter((l) => l.startsWith('start')).length
for (let i = 0; step.meet && started() < step.meet && i < 400; i++) await new Promise((r) => setTimeout(r, 50))
await new Promise((r) => setTimeout(r, step.sleep ?? 50))
mark('end')
if (step.limit) {
  say({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: step.resetsAt } })
  say({ type: 'result', is_error: true, result: 'limit' })
  process.exit(1)
}
if (step.crash) process.exit(3)
say({ type: 'result', subtype: 'success', is_error: false, result: step.result ?? 'ok', total_cost_usd: 0.5 * (n + 1), usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } })
