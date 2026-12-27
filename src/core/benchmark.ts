import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Usage } from './engines/engine-types.ts'
import { lines, readSpend, type Planned, type Spend } from './spend.ts'
import type { LoggedEvent, RunState } from './state.ts'
import type { Config } from './tasks.ts'

export type Stage = 'architect' | 'make' | 'fix' | 'review' | 'pull'
/** One piece of what a run used. Without `costUsd` the service did not say. */
export type Part = { stage: Stage; task?: string; usage: Usage; ms: number; costUsd?: number }
export type Estimate = { from: number; to: number; tokensFrom: number; tokensTo: number; /** How many finished tasks it comes from. */ based: number }
export type BenchRun = {
  id: string
  title: string
  comparison: boolean
  status: RunState['status']
  tasks: { id: string; title: string; passed: boolean; first: boolean }[]
  /** From the beginning to the end, without the pauses. */
  elapsedMs: number
  model?: string
  reviewer?: string
  parts: Part[]
  estimate?: Estimate
}
export type Benchmark = { runs: BenchRun[]; /** Conversations from before Octtum took note of them. */ earlier?: number }

const RUN = /^\d{14}(-\d+)?$/
export const tokensOf = (u: Usage) => u.input + u.output + u.cacheRead + u.cacheWrite

function readRun(repo: string, id: string): BenchRun | undefined {
  const dir = join(repo, '.octtum', 'runs', id)
  let state: RunState
  try { state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')) } catch { return }
  const parts: Part[] = []
  const cost = new Map<string, number>()
  const made = new Set<string>()
  let elapsedMs = 0
  let since: number | undefined
  let last = 0
  for (const event of lines<LoggedEvent>(join(dir, 'events.jsonl'))) {
    last = Date.parse(event.ts)
    if (event.type === 'run_status') {
      if (since !== undefined) elapsedMs += last - since
      since = event.data.status === 'running' ? last : undefined
    }
    if (event.type !== 'agent_finished') continue
    const { role, usage, durationMs, sessionId, sessionCostUsd } = event.data
    const before = cost.get(sessionId ?? '') ?? 0
    if (sessionId && sessionCostUsd !== undefined) cost.set(sessionId, sessionCostUsd)
    const task = event.task ?? ''
    parts.push({ stage: role === 'reviewer' ? 'review' : made.has(task) ? 'fix' : 'make', task, usage, ms: durationMs, costUsd: sessionCostUsd === undefined ? undefined : Math.max(0, sessionCostUsd - before) })
    if (role !== 'reviewer') made.add(task)
  }
  if (since !== undefined) elapsedMs += last - since
  let estimate: Estimate | undefined
  try { estimate = JSON.parse(readFileSync(join(dir, 'estimate.json'), 'utf8')) } catch { /* there was nothing to compare with */ }
  const { harness } = state.config
  return {
    id, title: state.comparison?.name ?? state.definitions.map((d) => d.title).join(', '), comparison: Boolean(state.comparison), status: state.status, elapsedMs, parts, estimate,
    model: harness.model, reviewer: harness.reviewer && (harness.reviewer.model ?? 'default'),
    tasks: state.definitions.map((d) => ({ id: d.id, title: d.title, passed: state.tasks[d.id]!.status === 'verified', first: state.tasks[d.id]!.status === 'verified' && state.tasks[d.id]!.attempts === 1 })),
  }
}

export function benchmark(repo: string): Benchmark {
  const dir = join(repo, '.octtum', 'runs')
  const runs = (existsSync(dir) ? readdirSync(dir) : []).filter((id) => RUN.test(id)).sort().slice(-60).flatMap((id) => readRun(repo, id) ?? [])
  const spend = readSpend(repo)
  const talks = spend.filter((s): s is Extract<Spend, { part: 'architect' }> => s.part === 'architect')
  const plans = spend.filter((s): s is Planned => s.part === 'plan')
  // The first run of the tasks of a plan carries its conversation.
  let from = ''
  for (const plan of plans) {
    const same = (r: BenchRun) => !r.comparison && r.tasks.length === plan.tasks.length && r.tasks.every((x) => plan.tasks.includes(x.id)) && !r.parts.some((x) => x.stage === 'architect')
    const run = runs.find((r) => same(r) && stamp(r.id) >= plan.at.slice(0, 19))
    for (const s of talks) if (s.at > from && s.at <= plan.at) run?.parts.unshift({ stage: 'architect', usage: s.usage, ms: s.ms, costUsd: s.costUsd })
    from = plan.at
  }
  for (const s of spend) if (s.part === 'pull') runs.find((r) => r.id === s.run)?.parts.push({ stage: 'pull', usage: s.usage, ms: s.ms, costUsd: s.costUsd })
  const all = new Map<string, number>()
  for (const e of lines<any>(join(repo, '.octtum', 'architect', 'raw.jsonl'))) if (e.type === 'result' && typeof e.total_cost_usd === 'number') all.set(e.session_id, Math.max(e.total_cost_usd, all.get(e.session_id) ?? 0))
  const earlier = [...all.values()].reduce((a, b) => a + b, 0) - talks.reduce((n, s) => n + (s.costUsd ?? 0), 0)
  return { runs: runs.reverse(), earlier: earlier > 0.01 ? earlier : undefined }
}
/** The name of a run is its moment in UTC. */
const stamp = (id: string) => `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(8, 10)}:${id.slice(10, 12)}:${id.slice(12, 14)}`

/** What tasks like these used before in this project, with the same setup. With less than 3 of them there is nothing to say. */
export function estimate(repo: string, count: number, config: Config): Estimate | undefined {
  const { model, reviewer } = config.harness
  const past = benchmark(repo).runs.filter((r) => !r.comparison && r.model === model && r.reviewer === (reviewer && (reviewer.model ?? 'default'))).flatMap((r) => r.tasks.filter((x) => x.passed).map((x) => r.parts.filter((p) => p.task === x.id)))
    .filter((parts) => parts.length && parts.every((p) => p.costUsd !== undefined))
  if (past.length < 3) return
  const quarter = (values: number[], at: number) => { const s = values.sort((a, b) => a - b); return s[Math.round((s.length - 1) * at)]! * count }
  const cost = past.map((parts) => parts.reduce((n, p) => n + p.costUsd!, 0))
  const tokens = past.map((parts) => parts.reduce((n, p) => n + tokensOf(p.usage), 0))
  return { from: quarter(cost, 0.25), to: quarter(cost, 0.75), tokensFrom: quarter(tokens, 0.25), tokensTo: quarter(tokens, 0.75), based: past.length }
}
export function keepEstimate(dir: string, value?: Estimate) { if (value) writeFileSync(join(dir, 'estimate.json'), JSON.stringify(value)) }
