#!/usr/bin/env node
// Stands in for Claude Code. $FAKE_DIR/<task>.json lists what each call does, in order; the last one repeats.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
const args = process.argv.slice(2)
const say = (e) => process.stdout.write(JSON.stringify(e) + '\n')
if (args[0] === 'auth') { say({ loggedIn: !process.env.FAKE_LOGGED_OUT }); process.exit(0) }
const dir = process.env.FAKE_DIR
const task = basename(process.cwd())
const prompt = readFileSync(0, 'utf8')
const calls = join(dir, `${task}.calls`)
const n = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').length : 0
appendFileSync(calls, JSON.stringify({ prompt, args }) + '\n')
const plan = JSON.parse(readFileSync(join(dir, `${task}.json`), 'utf8'))
const step = plan[Math.min(n, plan.length - 1)]
const mark = (what) => appendFileSync(join(dir, 'timeline'), `${what} ${task}\n`)
mark('start')
const session_id = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : `session-${task}`
say({ type: 'system', subtype: 'init', session_id, model: 'fake-1', claude_code_version: '0' })
if (step.denied) say({ type: 'system', subtype: 'permission_denied', tool_name: step.denied, decision_reason: 'no approval surface' })
for (const [file, text] of Object.entries(step.write ?? {})) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }
await new Promise((r) => setTimeout(r, step.sleep ?? 50))
mark('end')
if (step.limit) {
  say({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: step.resetsAt } })
  say({ type: 'result', is_error: true, result: 'limit' })
  process.exit(1)
}
if (step.crash) process.exit(3)
say({ type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } })
