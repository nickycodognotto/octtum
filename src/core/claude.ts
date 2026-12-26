import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { exec } from './exec.ts'
import type { Instructions } from './tasks.ts'

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number }
export type AgentEvent =
  | { kind: 'session'; sessionId: string; model: string; version: string }
  | { kind: 'text'; text: string }
  | { kind: 'tool'; tool: string; detail: string }
  | { kind: 'denied'; tool: string; detail: string; command?: string }
export type AgentResult = {
  outcome: 'done' | 'timeout' | 'limit' | 'error' | 'aborted'
  usage: Usage
  durationMs: number
  resetsAt?: number
  sessionId?: string
  /** Estimate by Claude Code at list prices, for the whole session so far: resuming continues the same total. */
  sessionCostUsd?: number
  /** The agent's final answer, or what went wrong. */
  message?: string
}
export type AgentRequest = {
  cwd: string
  prompt: string
  model?: string
  permissionMode: string
  allowedTools: string[]
  /** Limits which tools exist at all, for a read-only session. */
  onlyTools?: string[]
  settings?: Record<string, unknown>
  instructions: Instructions
  resume?: string
  timeoutMs: number
  signal: AbortSignal
  rawLog: string
  onEvent: (event: AgentEvent) => void
}

/** The program to start and what comes before its arguments. A script stands in for Claude Code in the tests. */
function program(): [string, string[]] {
  const other = process.env.OCTTUM_CLAUDE
  return other?.endsWith('.mjs') ? [process.execPath, [other]] : [other ?? 'claude', []]
}

/** Uses the installed, logged-in Claude Code. An API key in the shell would silently bill the API instead. */
function agentEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } as NodeJS.ProcessEnv
  if (process.versions.electron && process.env.OCTTUM_CLAUDE) env.ELECTRON_RUN_AS_NODE = '1'
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID']) delete env[key]
  return env
}

export async function claudeProblem(cwd: string): Promise<string | undefined> {
  let stdout = ''
  const [file, before] = program()
  try {
    await exec(file, [...before, 'auth', 'status'], { cwd, env: agentEnv(), timeoutMs: 20_000, onStdout: (c) => { stdout += c } })
  } catch {
    return 'Claude Code was not found. Install it and make sure "claude" runs in this terminal.'
  }
  try {
    if (JSON.parse(stdout).loggedIn === true) return
  } catch { /* handled below */ }
  return 'Claude Code is not logged in. Run "claude auth login" and try again.'
}

/** See specs/001-spec-runner/research.md for why these options are combined. */
export function claudeArgs(request: Pick<AgentRequest, 'cwd' | 'model' | 'permissionMode' | 'allowedTools' | 'onlyTools' | 'settings' | 'instructions' | 'resume'>): string[] {
  const args = [
    '-p', '--output-format', 'stream-json', '--verbose', '--permission-prompts', 'none',
    '--setting-sources', 'project', '--strict-mcp-config', '--settings', JSON.stringify({ ...request.settings, claudeMdExcludes: ['**/CLAUDE.md'] }),
    '--permission-mode', request.permissionMode,
  ]
  if (request.onlyTools) args.push('--tools', request.onlyTools.join(','))
  if (request.allowedTools.length) args.push('--allowedTools', ...request.allowedTools)
  if (request.model) args.push('--model', request.model)
  if (request.resume) args.push('--resume', request.resume)
  const { instructions } = request
  const projectFile = join(request.cwd, 'CLAUDE.md')
  if (instructions.source === 'file') args.push('--append-system-prompt', instructions.text)
  else if (instructions.source === 'project' && existsSync(projectFile)) args.push('--append-system-prompt', readFileSync(projectFile, 'utf8'))
  return args
}

const LIMIT = /\b(usage|rate|session|weekly) limit\b|limit reached/i

export async function runAgent(request: AgentRequest): Promise<AgentResult> {
  const started = Date.now()
  let pending = ''
  let result: { isError: boolean; text: string } | undefined
  let limited = false
  const commands = new Map<string, string>()
  let sessionId: string | undefined
  let sessionCostUsd: number | undefined
  let resetsAt: number | undefined
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

  const handle = (line: string) => {
    let event: any
    try { event = JSON.parse(line) } catch { return }
    if (event.type === 'system' && event.subtype === 'init') {
      sessionId = event.session_id
      request.onEvent({ kind: 'session', sessionId: event.session_id, model: event.model ?? '', version: event.claude_code_version ?? '' })
    } else if (event.type === 'system' && event.subtype === 'permission_denied')
      request.onEvent({ kind: 'denied', tool: event.tool_name ?? 'tool', detail: String(event.decision_reason ?? ''), command: commands.get(event.tool_use_id) })
    else if (event.type === 'assistant' && Array.isArray(event.message?.content)) {
      for (const block of event.message.content) {
        if (block.type === 'text' && block.text?.trim()) request.onEvent({ kind: 'text', text: block.text.slice(0, 2000) })
        if (block.type === 'tool_use') {
          const input = block.input ?? {}
          if (typeof input.command === 'string') commands.set(block.id, input.command.slice(0, 2000))
          request.onEvent({ kind: 'tool', tool: block.name, detail: String(input.command ?? input.file_path ?? input.pattern ?? '').slice(0, 500) })
        }
      }
    } else if (event.type === 'rate_limit_event') {
      limited = event.rate_limit_info?.status === 'rejected'
      if (limited) resetsAt = event.rate_limit_info.resetsAt
    } else if (event.type === 'result') {
      result = { isError: Boolean(event.is_error), text: String(event.result ?? event.errors ?? event.subtype ?? '') }
      if (typeof event.total_cost_usd === 'number') sessionCostUsd = event.total_cost_usd
      usage.input = event.usage?.input_tokens ?? 0
      usage.output = event.usage?.output_tokens ?? 0
      usage.cacheRead = event.usage?.cache_read_input_tokens ?? 0
      usage.cacheWrite = event.usage?.cache_creation_input_tokens ?? 0
    }
  }

  const [file, before] = program()
  const run = await exec(file, [...before, ...claudeArgs(request)], {
    cwd: request.cwd, env: agentEnv(), input: request.prompt, timeoutMs: request.timeoutMs, signal: request.signal,
    onStdout: (chunk) => {
      appendFileSync(request.rawLog, chunk)
      const lines = (pending + chunk).split('\n')
      pending = lines.pop()!
      lines.forEach(handle)
    },
  })
  if (pending) handle(pending)

  const base = { usage, durationMs: Date.now() - started, sessionId, sessionCostUsd }
  if (run.aborted) return { ...base, outcome: 'aborted' }
  if (run.timedOut) return { ...base, outcome: 'timeout' }
  if (result && !result.isError) return { ...base, outcome: 'done', message: result.text }
  const message = (result?.text || run.output).trim().slice(-500)
  if (limited || LIMIT.test(message)) return { ...base, outcome: 'limit', resetsAt, message }
  return { ...base, outcome: 'error', message: message || `claude ended with code ${run.code}` }
}
