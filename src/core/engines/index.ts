import { serviceProblem, splitModel } from '../services.ts'
import type { Config } from '../tasks.ts'
import type { Comparison } from '../state.ts'
import { claudeProblem, runClaude } from './claude-code.ts'
import type { AgentRequest, AgentResult } from './engine-types.ts'
import { runOpenCode } from './opencode.ts'

export * from './engine-types.ts'
export { claudeProblem }

/** Claude models run in Claude Code, with the person's login or an Anthropic key. Every other service runs in OpenCode. */
const inClaudeCode = (model?: string) => (splitModel(model)?.service ?? 'anthropic') === 'anthropic'

export const runAgent = (request: AgentRequest): Promise<AgentResult> => (inClaudeCode(request.model) ? runClaude(request) : runOpenCode(request))

/** What would stop these models from working, before anything starts. */
export async function modelsProblem(models: (string | undefined)[], cwd: string): Promise<string | undefined> {
  for (const service of new Set(models.map((m) => splitModel(m)?.service))) {
    const problem = service ? serviceProblem(service) : await claudeProblem(cwd)
    if (problem) return problem
  }
  if (models.some((m) => splitModel(m)?.service === 'anthropic')) return claudeProblem(cwd, true)
}

export function modelsOf(config: Config, comparison?: Pick<Comparison, 'harnesses'>): (string | undefined)[] {
  const harnesses = comparison ? Object.values(comparison.harnesses) : [config.harness]
  return harnesses.flatMap((h) => [h.model, ...(h.reviewer ? [h.reviewer.model] : [])])
}
