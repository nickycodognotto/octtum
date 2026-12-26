/** The AI services an agent can use, and the person's keys for them. Keys live in memory here; the app stores them encrypted. */
export type Connection = {
  key?: string
  /** Address of a service that speaks the OpenAI API. */
  address?: string
  name?: string
}
type Known = { name: string; env?: string[]; address?: string }

export const KNOWN: Record<string, Known> = {
  anthropic: { name: 'Anthropic', env: ['ANTHROPIC_API_KEY'] },
  openai: { name: 'OpenAI', env: ['OPENAI_API_KEY'] },
  google: { name: 'Google', env: ['GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'] },
  openrouter: { name: 'OpenRouter', env: ['OPENROUTER_API_KEY'] },
  ollama: { name: 'Ollama', address: 'http://127.0.0.1:11434/v1' },
}
/** Variables that hold a key. No engine receives one that it does not need. */
export const KEY_VARIABLES = [...Object.values(KNOWN).flatMap((k) => k.env ?? []), 'ANTHROPIC_AUTH_TOKEN', 'GOOGLE_API_KEY']

/** In a terminal the keys come from its variables. A model has to name its service, so none is used by accident. */
const fromTerminal = (): Record<string, Connection> => Object.fromEntries(Object.entries(KNOWN).flatMap(([id, { env = [] }]) => {
  const key = env.map((name) => process.env[name]).find(Boolean)
  return key ? [[id, { key }]] : []
}))
let source = fromTerminal
export function useConnections(read: () => Record<string, Connection>) { source = read }

/** `openai/gpt-x` names a service. Any other name, such as `haiku`, is a model of Claude Code with the person's login. */
export function splitModel(model: string | undefined): { service: string; name: string } | undefined {
  const match = /^([a-z0-9]+(?:-[a-z0-9]+)*)\/(.+)$/.exec(model ?? '')
  return match ? { service: match[1]!, name: match[2]! } : undefined
}

export function connectionOf(service: string): (Connection & { name: string }) | undefined {
  const known = KNOWN[service]
  const own = source()[service]
  if (!own && !known?.address) return
  return { ...own, address: own?.address ?? known?.address, name: own?.name ?? known?.name ?? service }
}

export function serviceProblem(service: string): string | undefined {
  if (connectionOf(service)) return
  const known = KNOWN[service]
  return known ? `${known.name} is not connected. Add its key first.` : `Unknown AI service: ${service}`
}

const keys = () => Object.values(source()).flatMap(({ key }) => (key && key.length >= 8 ? [key] : []))
export const hasKey = (text: string | Buffer) => keys().some((key) => text.includes(key))
/** Hides every known key. Whatever Octtum writes about a run goes through here. */
export const mask = (text: string) => keys().reduce((all, key) => all.replaceAll(key, '[key]'), text)
