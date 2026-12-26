import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildResults, redactor, sections, type Section } from '../core/report.ts'
import { reduce, type LoggedEvent, type RunState } from '../core/state.ts'
import type { Config, Harness, Task } from '../core/tasks.ts'

export type Recording = { run: string; events: LoggedEvent[]; report?: { en: Section[]; pt: Section[] } }

export function readEvents(repo: string, run: string): LoggedEvent[] {
  const text = readFileSync(join(repo, '.octtum', 'runs', run, 'events.jsonl'), 'utf8')
  return text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map((line) => JSON.parse(line))
}

/** What a recording says it contains, before anyone agrees to write it. */
export const CONTENTS = `The recording contains: task titles, descriptions and acceptance commands with the end of their output; file names and
the first line of commands the agents used; states, times, tokens, models and estimated cost.
It does not contain: what the agents or the reviewer wrote, code changes, settings, or the raw logs.
Paths, user names, e-mails and anything that looks like a secret are replaced. Read it before you publish it.`

/** Builds new events from named fields only. A field added to the log later stays out until it is added here. */
export function cleanEvents(events: LoggedEvent[], repo: string): LoggedEvent[] {
  const sessions = new Map<string, string>()
  const session = (id: string) => sessions.get(id) ?? (sessions.set(id, `session-${sessions.size + 1}`), sessions.get(id)!)
  const harness = (h: Harness): Harness => ({
    model: h.model, permissionMode: h.permissionMode, allowedTools: h.allowedTools, reviewer: h.reviewer && { model: h.reviewer.model },
    instructions: h.instructions.source === 'file' ? { source: 'file', name: h.instructions.name, text: '' } : { source: h.instructions.source },
  })
  const config = (c: Config): Config => ({ concurrency: c.concurrency, protected: c.protected, harness: harness(c.harness) })
  const task = (t: Task): Task => ({
    id: t.id, title: t.title, body: t.body, dependsOn: t.dependsOn, acceptance: t.acceptance.map(({ name, command }) => ({ name, command })),
    protected: t.protected, timeoutMinutes: t.timeoutMinutes, verifyTimeoutMinutes: t.verifyTimeoutMinutes,
    cell: t.cell && { task: t.cell.task, config: t.cell.config, repetition: t.cell.repetition, slug: t.cell.slug },
  })
  const firstLine = (text: string) => text.split('\n')[0]!.slice(0, 160)
  const clean = events.flatMap((e): LoggedEvent[] => {
    const base = { ts: e.ts, run: e.run, ...(e.task ? { task: e.task, attempt: e.attempt } : {}) }
    switch (e.type) {
      case 'run_created': {
        const c = e.data.comparison
        return [{ ...base, type: e.type, data: {
          tasks: e.data.tasks.map(task), config: config(e.data.config), base: e.data.base, baseSha: e.data.baseSha,
          comparison: c && { name: c.name, question: c.question, repetitions: c.repetitions, hidden: [], hiddenTests: c.hiddenTests, harnesses: Object.fromEntries(Object.entries(c.harnesses).map(([id, h]) => [id, harness(h)])) },
        } }]
      }
      case 'run_status': return [{ ...base, type: e.type, data: { status: e.data.status, reason: e.data.reason, until: e.data.until } }]
      case 'task_status': return [{ ...base, type: e.type, data: { status: e.data.status, reason: e.data.reason, problem: e.data.problem } }]
      case 'prepared': return [{ ...base, type: e.type, data: { startSha: e.data.startSha } }]
      case 'restarted': return [{ ...base, type: e.type, data: { reason: firstLine(e.data.reason) } }]
      case 'reviewed': return [{ ...base, type: e.type, data: { findings: e.data.findings ? '(not included in the recording)' : undefined } }]
      case 'attempts_reset': return [{ ...base, type: e.type, data: {} }]
      case 'attempt_started': return [{ ...base, type: e.type, data: {} }]
      case 'agent': {
        const { role } = e.data
        if (e.data.kind === 'session') return [{ ...base, type: e.type, data: { kind: 'session', role, sessionId: session(e.data.sessionId), model: e.data.model, version: e.data.version } }]
        if (e.data.kind === 'tool') return [{ ...base, type: e.type, data: { kind: 'tool', role, tool: e.data.tool, detail: firstLine(e.data.detail) } }]
        if (e.data.kind === 'denied') return [{ ...base, type: e.type, data: { kind: 'denied', role, tool: e.data.tool, detail: '', command: e.data.command && firstLine(e.data.command) } }]
        return []
      }
      case 'agent_finished': return [{ ...base, type: e.type, data: {
        role: e.data.role, outcome: e.data.outcome, usage: e.data.usage, durationMs: e.data.durationMs,
        sessionId: e.data.sessionId && session(e.data.sessionId), sessionCostUsd: e.data.sessionCostUsd,
      } }]
      case 'attempt_finished': return [{ ...base, type: e.type, data: {
        ok: e.data.ok, reason: e.data.reason, sha: e.data.sha, violations: e.data.violations,
        criteria: e.data.criteria.map((c) => ({ name: c.name, command: c.command, ok: c.ok, timedOut: c.timedOut, output: c.output.trimEnd().split('\n').slice(-25).join('\n').slice(-2000) })),
      } }]
      case 'warnings': return [{ ...base, type: e.type, data: { warnings: e.data.warnings } }]
      default: return []
    }
  })
  return redactor(repo)(clean)
}

export function buildReport(state: RunState, repo: string): Recording['report'] {
  if (!state.comparison) return
  const results = buildResults(state, repo)
  return { en: sections(results, 'en'), pt: sections(results, 'pt') }
}

/** Writes a folder that works from any static host, or by opening index.html. */
export async function exportRecording(repo: string, run: string, folder: string) {
  const original = readEvents(repo, run)
  const state = original.reduce<RunState | undefined>(reduce, undefined)
  if (!state) throw new Error(`Run ${run} has no events`)
  const recording: Recording = { run, events: cleanEvents(original, repo), report: buildReport(state, repo) }
  // Loaded only here, so that the app does not carry the bundler.
  const { bundle, page } = await import('./bundle.ts')
  const { js, css } = await bundle()
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'index.html'), page(true))
  writeFileSync(join(folder, 'app.js'), js)
  writeFileSync(join(folder, 'app.css'), css)
  // A script instead of JSON, because browsers refuse to fetch files next to a page opened from disk.
  writeFileSync(join(folder, 'recording.js'), `window.OCTTUM_RECORDING = ${JSON.stringify(recording).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ')}\n`)
  return recording
}
