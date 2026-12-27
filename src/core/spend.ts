import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentResult, Usage } from './engines/engine-types.ts'

/** What an AI used outside the tasks of a run, which have their own log. */
export type Spend = { at: string; usage: Usage; ms: number; costUsd?: number } & ({ part: 'architect'; folder: string } | { part: 'pull'; run: string })
/** A plan that was approved, so that its conversation can be joined with the run of its tasks. */
export type Planned = { at: string; part: 'plan'; folder: string; tasks: string[] }

const file = (repo: string) => join(repo, '.octtum', 'spend.jsonl')

function add(repo: string, line: object) {
  mkdirSync(join(repo, '.octtum'), { recursive: true })
  appendFileSync(file(repo), JSON.stringify({ at: new Date().toISOString(), ...line }) + '\n')
}
/** `before` is what the session had already cost: engines report the whole session. */
export function spent(repo: string, where: { part: 'architect'; folder: string } | { part: 'pull'; run: string }, result: AgentResult, before = 0) {
  add(repo, { ...where, usage: result.usage, ms: result.durationMs, costUsd: result.sessionCostUsd === undefined ? undefined : Math.max(0, result.sessionCostUsd - before) })
}
export const planned = (repo: string, folder: string, tasks: string[]) => add(repo, { part: 'plan', folder, tasks })

export const lines = <T>(path: string): T[] => {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').split('\n').flatMap((line) => { try { return line ? [JSON.parse(line) as T] : [] } catch { return [] } })
}
export const readSpend = (repo: string) => lines<Spend | Planned>(file(repo))
