#!/usr/bin/env node
// Stands in for Claude Code: applies the reference solution of the task in the prompt. Proves that every task can be
// solved and that the whole experiment works, without using any quota.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const say = (e) => console.log(JSON.stringify(e))
if (process.argv[2] === 'auth') { say({ loggedIn: true }); process.exit() }
const titles = {
  'Refuse overlapping bookings': 'overlap', 'Limit failed logins': 'login-limit', 'Export a month of bookings as CSV': 'csv-export',
  'Give every booking an owner': 'booking-owner', 'Bookings appear on the wrong day': 'day-listing',
}
const prompt = readFileSync(0, 'utf8')
say({ type: 'system', subtype: 'init', session_id: 'reference', model: 'reference', claude_code_version: 'none' })
if (!process.argv.includes('--tools')) {
  if (/acceptance|experiment/i.test(prompt) || existsSync('tests/acceptance') || existsSync('experiment')) throw new Error('the agent can see the experiment')
  const task = Object.entries(titles).find(([title]) => prompt.includes(`# ${title}\n`))[1]
  execFileSync('git', ['apply', join(import.meta.dirname, 'reference', `${task}.patch`)])
}
say({ type: 'result', is_error: false, result: 'NO FINDINGS', usage: {} })
