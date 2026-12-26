// Pure types: the interface imports them too.
import type { Instructions } from '../tasks.ts'

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number }
export type AgentEvent =
  | { kind: 'session'; sessionId: string; model: string; version: string }
  | { kind: 'text'; text: string }
  | { kind: 'tool'; tool: string; detail: string }
  | { kind: 'denied'; tool: string; detail: string; command?: string }
export type AgentResult = {
  /** `unavailable`: the service cannot be used until a person acts. The message says why; it is not the agent's fault. */
  outcome: 'done' | 'timeout' | 'limit' | 'unavailable' | 'error' | 'aborted'
  usage: Usage
  durationMs: number
  resetsAt?: number
  sessionId?: string
  /** The session cannot be continued: its memory was thrown away. */
  forget?: boolean
  /** Estimate of the engine at list prices, for the whole session so far. Absent when the engine does not know. */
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
  /** What the resumed session had cost, for engines that only report the new part. */
  costSoFar?: number
  timeoutMs: number
  signal: AbortSignal
  rawLog: string
  /** Where an engine without a home of its own keeps the memory of this task's sessions. */
  home: string
  onEvent: (event: AgentEvent) => void
}
