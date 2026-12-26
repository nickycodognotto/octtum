import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { exec } from '../exec.ts'
import { connectionOf, hasKey, KEY_VARIABLES, KNOWN, mask, splitModel } from '../services.ts'
import type { AgentRequest, AgentResult, Usage } from './engine-types.ts'

/** Pinned: its events and options changed between versions. See docs/OPENCODE.md. */
export const OPENCODE_VERSION = '1.19.6'
const KEY = 'OCTTUM_KEY'

/** The app says where its copy is. From source it is the package for this system. */
function program(): string {
  if (process.env.OCTTUM_OPENCODE) return process.env.OCTTUM_OPENCODE
  const system = process.platform === 'win32' ? 'windows' : process.platform
  return createRequire(import.meta.url).resolve(`opencode-${system}-${process.arch}/bin/opencode${process.platform === 'win32' ? '.exe' : ''}`)
}

const NAMES: Record<string, string> = { bash: 'Bash', read: 'Read', edit: 'Edit', write: 'Write', glob: 'Glob', grep: 'Grep' }

/** Each part of a joined command is checked on its own, so each part has to be allowed. Quotes are respected. */
export function commandParts(command: string): string[] {
  const parts = ['']
  for (const token of command.match(/"(?:\\.|[^"\\])*"|'[^']*'|&&|\|\||[;|\n]|\\.|[^"'\\;|&\n]+|[\s\S]/g) ?? []) {
    if (/^(?:&&|\|\||[;|\n])$/.test(token)) parts.push('')
    else parts[parts.length - 1] += token
  }
  return [...new Set([command, ...parts].map((p) => p.trim()).filter(Boolean))]
}

/** Claude Code's rules in OpenCode's words. Nothing is asked: what is not allowed is denied. The last match wins. */
export function permissions({ permissionMode, allowedTools, onlyTools }: Pick<AgentRequest, 'permissionMode' | 'allowedTools' | 'onlyTools'>) {
  if (permissionMode === 'bypassPermissions' && !onlyTools) return { '*': 'allow' }
  const can = (...tools: string[]) => (tools.some((t) => allowedTools.includes(t)) ? 'allow' : 'deny')
  const bash: Record<string, string> = { '*': allowedTools.includes('Bash') ? 'allow' : 'deny' }
  for (const tool of allowedTools) {
    const command = /^Bash\(([\s\S]+)\)$/.exec(tool)?.[1]
    if (command) for (const part of commandParts(command.replace(/:\*$/, ' *'))) bash[part] = 'allow'
  }
  return {
    '*': 'deny', read: can('Read'), glob: can('Glob'), grep: can('Grep'),
    edit: permissionMode === 'acceptEdits' && !onlyTools ? 'allow' : can('Edit', 'Write'),
    bash: onlyTools && !onlyTools.includes('Bash') ? 'deny' : bash, external_directory: 'deny',
  }
}

function configuration(request: AgentRequest, service: string, name: string) {
  const { address, key, name: title } = connectionOf(service)!
  const { instructions } = request
  const files: string[] = []
  if (instructions.source === 'file') {
    files.push(join(request.home, 'instructions.md'))
    writeFileSync(files[0]!, instructions.text)
  } else if (instructions.source === 'project') files.push(...['AGENTS.md', 'CLAUDE.md'].map((f) => join(request.cwd, f)).filter((f) => existsSync(f)).slice(0, 1))
  const model = `${service}/${name}`
  const options = { ...(address ? { baseURL: address } : {}), ...(key ? { apiKey: `{env:${KEY}}` } : {}) }
  return {
    // Without small_model it would pick another model of the service by itself, and the person would pay for it.
    model, small_model: model, enabled_providers: [service], autoupdate: false, share: 'disabled', snapshot: false,
    instructions: files, permission: permissions(request),
    provider: { [service]: address && !KNOWN[service]?.env ? { npm: '@ai-sdk/openai-compatible', name: title, options, models: { [name]: { name, tool_call: true } } } : { options } },
  }
}

function environment(request: AgentRequest, config: unknown, key?: string): NodeJS.ProcessEnv {
  const env = { ...process.env } as NodeJS.ProcessEnv
  for (const name of Object.keys(env)) if (KEY_VARIABLES.includes(name) || name.startsWith('OPENCODE_')) delete env[name]
  const folder = (name: string) => join(request.home, name)
  return {
    ...env, ...(key ? { [KEY]: key } : {}),
    // Its folders and its idea of the home folder are ours, so nothing of the person's OpenCode or Claude is read.
    XDG_CONFIG_HOME: folder('config'), XDG_DATA_HOME: folder('data'), XDG_CACHE_HOME: folder('cache'), XDG_STATE_HOME: folder('state'), OPENCODE_TEST_HOME: folder('home'),
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config), OPENCODE_PURE: '1',
    ...Object.fromEntries(['PROJECT_CONFIG', 'CLAUDE_CODE', 'EXTERNAL_SKILLS', 'DEFAULT_PLUGINS', 'AUTOUPDATE', 'MODELS_FETCH', 'LSP_DOWNLOAD'].map((x) => [`OPENCODE_DISABLE_${x}`, '1'])),
  }
}

type Trouble = 'key' | 'credit' | 'model' | 'busy' | 'offline'
export function troubleOf(message: string, status?: number): Trouble | undefined {
  if (status === 402 || /quota|credit|billing|insufficient.?(funds|balance)|payment/i.test(message)) return 'credit'
  if (status === 401 || status === 403 || /api.?key|unauthorized|authentication|forbidden/i.test(message)) return 'key'
  if (/ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|cannot connect|unable to connect|fetch failed|getaddrinfo/i.test(message)) return 'offline'
  if (/model.{0,80}(not found|does not exist|not supported|not exist)|ModelNotFound/i.test(message)) return 'model'
  if (status === 429 || /rate.?limit|too many requests|overloaded/i.test(message)) return 'busy'
}
/** It tries again by itself, in silence and without a limit. This is how long it may go on without progress before a person has to know. */
const PATIENCE_MS: Record<Trouble, number> = { key: 0, credit: 0, model: 0, offline: 10_000, busy: 90_000 }

const explain = (trouble: Trouble, service: string, model: string) => ({
  key: `${service} refused the key`, credit: `${service} says the account has no credit left`, model: `${service} does not have the model ${model}`,
  busy: `${service} is refusing requests because there are too many`, offline: `${service} could not be reached`,
})[trouble]

function filesIn(folder: string): string[] {
  return existsSync(folder) ? readdirSync(folder, { withFileTypes: true, recursive: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)) : []
}

export async function runOpenCode(request: AgentRequest): Promise<AgentResult> {
  const started = Date.now()
  const { service, name } = splitModel(request.model)!
  const connection = connectionOf(service)
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  if (!connection) return { outcome: 'unavailable', usage, durationMs: 0, message: `${KNOWN[service]?.name ?? service} is not connected` }
  mkdirSync(request.home, { recursive: true })

  let sessionId: string | undefined
  let cost = 0
  let answer = ''
  let failure: string | undefined
  let trouble: Trouble | undefined
  let waiting: NodeJS.Timeout | undefined
  let leaked = false
  const gaveUp = new AbortController()

  const problem = (message: string, status?: number) => {
    const kind = troubleOf(message, status)
    if (!kind) return
    waiting ??= setTimeout(() => {
      trouble = kind
      gaveUp.abort()
    }, PATIENCE_MS[kind])
  }
  const handle = (line: string) => {
    let event: any
    try { event = JSON.parse(line) } catch { return }
    if (event.sessionID && !sessionId) {
      sessionId = event.sessionID as string
      request.onEvent({ kind: 'session', sessionId, model: request.model!, version: `OpenCode ${OPENCODE_VERSION}` })
    }
    const part = event.part ?? {}
    if (event.type !== 'error') {
      clearTimeout(waiting)
      waiting = undefined
    }
    if (event.type === 'text' && part.text?.trim()) {
      answer = part.text
      request.onEvent({ kind: 'text', text: part.text.slice(0, 2000) })
    } else if (event.type === 'tool_use') {
      const input = part.state?.input ?? {}
      const tool = NAMES[part.tool] ?? String(part.tool)
      const command = typeof input.command === 'string' ? input.command.slice(0, 2000) : undefined
      request.onEvent({ kind: 'tool', tool, detail: String(command ?? input.filePath ?? input.pattern ?? '').slice(0, 500) })
      if (part.state?.status === 'error' && /^The user (has specified a rule which prevents|rejected permission)/.test(part.state.error ?? ''))
        request.onEvent({ kind: 'denied', tool, detail: 'not allowed', command })
    } else if (event.type === 'step_finish') {
      cost += part.cost ?? 0
      usage.input += part.tokens?.input ?? 0
      usage.output += (part.tokens?.output ?? 0) + (part.tokens?.reasoning ?? 0)
      usage.cacheRead += part.tokens?.cache?.read ?? 0
      usage.cacheWrite += part.tokens?.cache?.write ?? 0
    } else if (event.type === 'error') {
      failure = String(event.error?.data?.message ?? event.error?.message ?? event.error?.name ?? 'unknown error')
      trouble ??= troubleOf(failure, event.error?.data?.statusCode)
    }
  }
  /** Whole lines, so that a key cut in two by the pipe is still found. */
  const lines = (each: (line: string) => void) => {
    let pending = ''
    return {
      add(chunk: string) {
        const all = (pending + chunk).split('\n')
        pending = all.pop()!
        all.forEach(each)
      },
      end() { if (pending) each(pending) },
    }
  }
  const out = lines((line) => {
    const safe = mask(line)
    leaked ||= safe !== line
    appendFileSync(request.rawLog, safe + '\n')
    handle(safe)
  })
  const err = lines((line) => {
    const message = /message="stream error".*?error\.error="((?:\\.|[^"\\])*)"/.exec(line)?.[1]
    if (message) problem(message)
  })

  const args = ['run', '--format', 'json', '--print-logs', '--log-level', 'ERROR', '--title', 'Octtum', '--model', request.model!, '--dir', request.cwd]
  if (request.resume) args.push('--session', request.resume)
  const run = await exec(program(), args, {
    cwd: request.cwd, env: environment(request, configuration(request, service, name), connection.key), input: request.prompt,
    timeoutMs: request.timeoutMs, signal: AbortSignal.any([request.signal, gaveUp.signal]), onStdout: out.add, onStderr: err.add,
  })
  out.end()
  err.end()
  clearTimeout(waiting)

  // Its memory keeps what commands printed. If a command printed the key, that memory goes away.
  const forget = leaked || filesIn(request.home).some((file) => hasKey(readFileSync(file)))
  if (forget) rmSync(request.home, { recursive: true, force: true, maxRetries: 3 })
  const total = (request.resume === sessionId ? request.costSoFar ?? 0 : 0) + cost
  const base = { usage, durationMs: Date.now() - started, sessionId, sessionCostUsd: total || undefined, forget: forget || undefined }
  if (request.signal.aborted) return { ...base, outcome: 'aborted' }
  if (trouble) return { ...base, outcome: 'unavailable', message: explain(trouble, connection.name, name) }
  if (run.timedOut) return { ...base, outcome: 'timeout' }
  if (run.code === 0 && !failure) return { ...base, outcome: 'done', message: answer }
  return { ...base, outcome: 'error', message: mask(failure ?? run.output.trim().slice(-500)) || `OpenCode ended with code ${run.code}` }
}
