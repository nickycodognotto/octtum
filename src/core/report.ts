import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import type { Usage } from './claude.ts'
import type { RunState } from './log.ts'
import type { Harness } from './tasks.ts'

export type Execution = {
  task: string
  config: string
  repetition: number
  outcome: 'verified' | 'failed' | 'not_measured'
  attempts: number
  workMs: number
  usage: Usage
  costUsd: number
  violations: number
  models: string[]
  versions: string[]
  warnings: string[]
  peeked: boolean
  reason?: string
  excerpt?: string
}
export type Results = {
  name: string
  question?: string
  run: string
  date: string
  baseSha: string
  repetitions: number
  concurrency: number
  hiddenTests: boolean
  configs: Record<string, Record<string, string>>
  tasks: { id: string; title: string }[]
  executions: Execution[]
}

/** Published files must not reveal the machine they were made on. */
export function redactor(repo: string) {
  const user = userInfo().username
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const rules: [RegExp, string][] = [
    [new RegExp(`(/private)?${escape(repo)}(/\\.worktrees/[^/\\s]+/[^/\\s:'")]+)?`, 'g'), '<repo>'],
    [new RegExp(escape(homedir()), 'g'), '<home>'],
    [/(\/Users|\/home|[A-Z]:\\Users)[/\\][^/\\\s:'")]+/g, '<home>'],
    [/(\/private)?\/(var\/folders|tmp)\/[^\s:'")]+/g, '<tmp>'],
    [/\b(sk-[\w-]{10,}|gh[pousr]_\w{10,}|github_pat_\w{10,}|AKIA\w{12,}|xox[a-z]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]+\.[\w-]+)/g, '<secret>'],
    [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 <secret>'],
    [/([\w-]*(?:password|passwd|secret|token|api_?key)[\w-]*["']?\s*[:=]\s*["']?)[^\s"',}]{4,}/gi, '$1<secret>'],
    [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>'],
  ]
  if (user.length > 2) rules.push([new RegExp(`(?<!\\w)${escape(user)}(?!\\w)`, 'gi'), '<user>'])
  const text = (s: string) => rules.reduce((out, [pattern, to]) => out.replace(pattern, to), s)
  const deep = (v: unknown): unknown => {
    if (typeof v === 'string') return text(v)
    if (Array.isArray(v)) return v.map(deep)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)]))
    return v
  }
  return <T>(value: T) => deep(value) as T
}

function describe(h: Harness): Record<string, string> {
  return {
    Dev: h.model ?? 'default model',
    Reviewer: h.reviewer ? (h.reviewer.model ?? 'default model') : 'none',
    Instructions: h.instructions.source === 'file' ? h.instructions.name : h.instructions.source === 'project' ? "the project's CLAUDE.md" : 'none',
    Settings: h.settings ? JSON.stringify(h.settings) : 'none',
    Tools: h.allowedTools?.join(', ') ?? 'files, plus the acceptance commands',
    Permissions: h.permissionMode,
  }
}

export function buildResults(state: RunState, repo: string): Results {
  const { comparison } = state
  if (!comparison) throw new Error(`Run ${state.id} is not a comparison`)
  const executions = state.definitions.map((d): Execution => {
    const t = state.tasks[d.id]!
    const outcome = t.status === 'verified' ? 'verified' : t.status === 'needs_human' && t.problem === 'criteria' ? 'failed' : 'not_measured'
    const failed = t.criteria.find((c) => !c.ok)
    return {
      task: d.cell!.task, config: d.cell!.config, repetition: d.cell!.repetition, outcome, peeked: t.peeked, attempts: t.attempts, workMs: t.workMs, usage: t.usage, costUsd: Object.values(t.costs ?? {}).reduce((a, b) => a + b, 0), violations: t.violations, models: t.models, versions: t.versions,
      warnings: t.warnings, reason: outcome === 'verified' ? undefined : (t.reason ?? t.status),
      excerpt: outcome === 'failed' && failed ? failed.output.trim().split('\n').slice(-12).join('\n').slice(-1200) : undefined,
    }
  })
  const tasks = new Map(state.definitions.map((d) => [d.cell!.task, d.title]))
  const stamp = state.id.slice(0, 8)
  return redactor(repo)({
    name: comparison.name, question: comparison.question, run: state.id, date: `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6)}`,
    baseSha: state.baseSha, repetitions: comparison.repetitions, concurrency: state.config.concurrency, hiddenTests: comparison.hiddenTests.length > 0,
    configs: Object.fromEntries(Object.entries(comparison.harnesses).map(([id, h]) => [id, describe(h)])),
    tasks: [...tasks].map(([id, title]) => ({ id, title })), executions,
  })
}

const total = (u: Usage) => u.input + u.output + u.cacheRead + u.cacheWrite
export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length ? (s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2) : 0
}

export function measure(executions: Execution[]) {
  const done = executions.filter((e) => e.outcome !== 'not_measured')
  const verified = done.filter((e) => e.outcome === 'verified')
  return {
    measured: done.length, verified: verified.length, first: verified.filter((e) => e.attempts === 1).length,
    medianMs: median(done.map((e) => e.workMs)), medianTokens: median(done.map((e) => total(e.usage))),
    cost: done.reduce((n, e) => n + e.costUsd, 0),
    medianOutput: median(done.map((e) => e.usage.output)), violations: done.reduce((n, e) => n + e.violations, 0),
  }
}

const count = (n: number, of: number) => (of ? `${n} of ${of} (${Math.round((n / of) * 100)}%)` : 'not measured')
const time = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s` }
const usd = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`
const amount = (n: number) => (n < 1000 ? String(Math.round(n)) : n < 1e6 ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k` : `${(n / 1e6).toFixed(1)}M`)

type Table = { head: string[]; rows: string[][]; bars?: (number[] | undefined)[] }
type Section = { title: string; text?: string[]; table?: Table; failures?: { title: string; reason: string; excerpt?: string }[] }

/** The report only states numbers. What they mean is for its author to write. */
function sections(r: Results): Section[] {
  const ids = Object.keys(r.configs)
  const of = (config: string, task?: string) => r.executions.filter((e) => e.config === config && (!task || e.task === task))
  const all = ids.map((id) => measure(of(id)))
  const row = (label: string, value: (m: (typeof all)[number]) => number, show: (m: (typeof all)[number]) => string) => {
    const values = all.map(value)
    const top = Math.max(...values)
    return { cells: [label, ...all.map((m) => (m.measured ? show(m) : 'not measured'))], bar: top > 0 ? values.map((v) => v / top) : undefined }
  }
  const rate = (m: (typeof all)[number], n: number) => (m.measured ? n / m.measured : 0)
  const totals = [
    { ...row('Verified', (m) => rate(m, m.verified), (m) => count(m.verified, m.measured)) },
    { ...row('Verified at the first attempt', (m) => rate(m, m.first), (m) => count(m.first, m.measured)) },
    row('Median working time', (m) => m.medianMs, (m) => time(m.medianMs)),
    row('Median tokens, cache included', (m) => m.medianTokens, (m) => amount(m.medianTokens)),
    row('Median output tokens', (m) => m.medianOutput, (m) => amount(m.medianOutput)),
    row('Estimated cost, mean per execution', (m) => m.cost / (m.measured || 1), (m) => usd(m.cost / m.measured)),
    row('Estimated cost per verified execution', (m) => (m.verified ? m.cost / m.verified : 0), (m) => (m.verified ? usd(m.cost / m.verified) : 'none verified')),
    row('Attempts that changed protected files', (m) => m.violations, (m) => String(m.violations)),
  ]
  const keys = Object.keys(r.configs[ids[0]!]!)
  const problems = r.executions.filter((e) => e.outcome === 'failed')
  const missing = r.executions.filter((e) => e.outcome === 'not_measured')
  const label = (e: Execution) => `${e.task}, ${e.config}, repetition ${e.repetition}`
  const unique = (list: string[]) => [...new Set(list)].sort().join(', ') || 'unknown'
  const limits = [
    `${r.repetitions} repetition${r.repetitions === 1 ? '' : 's'} per task and configuration. Agents vary between runs, so small differences may be chance.`,
    `Run on ${r.date} with Claude Code ${unique(r.executions.flatMap((e) => e.versions))}. Models reported: ${unique(r.executions.flatMap((e) => e.models))}.`,
    `Base commit ${r.baseSha.slice(0, 10)}, up to ${r.concurrency} executions at once. Working time counts agent sessions only, not queueing or the acceptance commands.`,
  ]
  limits.push('Cost is the estimate Claude Code gives at API list prices, reviewer included. A subscription is not billed that way. A session stopped by its time limit may be missing from it.')
  if (ids.some((id) => r.configs[id]!.Reviewer !== 'none')) limits.push('A configuration with a reviewer also gives the dev an extra pass. Compare reviewers with each other to separate the two effects.')
  if (r.hiddenTests) {
    const peeked = r.executions.filter((e) => e.peeked).length
    limits.push(`The acceptance tests were not in the agents' folder; after a failed attempt the agent saw the test output. Executions that searched for them elsewhere: ${peeked}.`)
  }
  const weak = unique(r.executions.flatMap((e) => e.warnings))
  if (weak !== 'unknown') limits.push(`Notes on the proof: ${weak}.`)
  return [
    { title: 'Configurations', table: { head: ['', ...ids], rows: keys.map((k) => [k, ...ids.map((id) => r.configs[id]![k]!)]) } },
    { title: 'Totals', table: { head: ['', ...ids], rows: totals.map((t) => t.cells), bars: totals.map((t) => t.bar) } },
    { title: 'Verified, by task', table: { head: ['Task', ...ids], rows: r.tasks.map((t) => [t.title, ...ids.map((id) => { const m = measure(of(id, t.id)); return m.measured ? `${m.verified} of ${m.measured}` : 'not measured' })]) } },
    { title: 'Failures', text: problems.length ? undefined : ['None.'], failures: problems.map((e) => ({ title: label(e), reason: e.reason ?? '', excerpt: e.excerpt })) },
    ...(missing.length ? [{ title: 'Not measured', text: ['These executions did not finish for reasons unrelated to the agent\'s work and are not counted above.'], failures: missing.map((e) => ({ title: label(e), reason: e.reason ?? '' })) }] : []),
    { title: 'Limits of this result', text: limits },
  ]
}

function markdown(r: Results): string {
  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const out = [`# ${r.name}`, '', ...(r.question ? [r.question, ''] : [])]
  for (const s of sections(r)) {
    out.push(`## ${s.title}`, '')
    if (s.table) out.push(`| ${s.table.head.map(cell).join(' | ')} |`, `|${s.table.head.map(() => '---').join('|')}|`, ...s.table.rows.map((row) => `| ${row.map(cell).join(' | ')} |`), '')
    if (s.text) out.push(...(s.text.length > 1 ? s.text.map((t) => `- ${t}`) : s.text), '')
    for (const f of s.failures ?? []) {
      out.push(`### ${f.title}`, '', f.reason, '')
      if (f.excerpt) out.push(...f.excerpt.split('\n').map((l) => `    ${l}`), '')
    }
  }
  return out.join('\n')
}

function html(r: Results): string {
  const e = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  const table = ({ head, rows, bars }: Table) => `<div class="wide"><table><thead><tr>${head.map((h) => (h ? `<th scope="col">${e(h)}</th>` : '<td></td>')).join('')}</tr></thead><tbody>${
    rows.map((row, i) => `<tr>${row.map((c, j) => j === 0 ? `<th scope="row">${e(c)}</th>` : `<td>${e(c)}${bars?.[i] ? `<span class="bar" style="width:${(bars[i]![j - 1]! * 100).toFixed(1)}%"></span>` : ''}</td>`).join('')}</tr>`).join('')
  }</tbody></table></div>`
  const body = sections(r).map((s) => `<section><h2>${e(s.title)}</h2>${s.table ? table(s.table) : ''}${
    s.text ? (s.text.length > 1 ? `<ul>${s.text.map((t) => `<li>${e(t)}</li>`).join('')}</ul>` : `<p>${e(s.text[0]!)}</p>`) : ''}${
    (s.failures ?? []).map((f) => `<h3>${e(f.title)}</h3><p>${e(f.reason)}</p>${f.excerpt ? `<pre>${e(f.excerpt)}</pre>` : ''}`).join('')}</section>`).join('\n')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(r.name)}</title>
<style>
:root{color-scheme:dark}
body{margin:0 auto;max-width:1040px;padding:40px 20px 64px;background:#0c0d0f;color:#e8e9eb;font:15px/1.5 system-ui,sans-serif}
h1{font-size:26px;line-height:1.25;margin:0 0 6px;text-wrap:balance}h2{font-size:17px;margin:40px 0 10px}h3{font-size:15px;margin:22px 0 2px}
p,li{max-width:72ch}p{margin:0 0 8px}.meta,thead th{color:#959aa3}
.wide{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;vertical-align:top;padding:10px 20px 10px 0;border-bottom:1px solid #24262b;font-weight:400;min-width:110px;overflow-wrap:anywhere}
tbody th{color:#959aa3;width:24%}td{font-variant-numeric:tabular-nums}.bar{display:block;height:6px;margin-top:6px;background:#55b6d9}
pre{overflow-x:auto;padding:12px;border:1px solid #24262b;border-radius:4px;font:12px/1.5 ui-monospace,monospace;color:#c5c8ce}
</style></head><body>
<h1>${e(r.question ?? r.name)}</h1><p class="meta">${e(r.question ? `${r.name} · ` : '')}${e(r.date)} · ${r.executions.length} executions · made with Cadenza</p>
${body}
</body></html>
`
}

export function writeReport(state: RunState, repo: string, folder: string): Results {
  const results = buildResults(state, repo)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'results.json'), JSON.stringify(results, null, 2) + '\n')
  writeFileSync(join(folder, 'report.md'), markdown(results))
  writeFileSync(join(folder, 'report.html'), html(results))
  return results
}
