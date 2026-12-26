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

export const connected = (): { id: string; name: string }[] => Object.entries(source()).map(([id, c]) => ({ id, name: c.name ?? KNOWN[id]?.name ?? id }))

const LISTS: Record<string, { url: string; header: (key: string) => Record<string, string> }> = {
  anthropic: { url: 'https://api.anthropic.com/v1/models?limit=100', header: (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }) },
  openai: { url: 'https://api.openai.com/v1/models', header: (key) => ({ authorization: `Bearer ${key}` }) },
  google: { url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', header: (key) => ({ 'x-goog-api-key': key }) },
  openrouter: { url: 'https://openrouter.ai/api/v1/models', header: (key) => ({ authorization: `Bearer ${key}` }) },
}
/** Models that cannot work as an agent. The person can still type any name. */
const OTHER_USE = /embed|whisper|tts|audio|image|realtime|moderation|dall-e|transcribe|sora|veo|imagen|babbage|davinci|aqa/i

export class ServiceError extends Error {}

/** Asks a service which models it has. It costs nothing and proves that the key works; it does not prove that there is credit. */
export async function modelsAt(service: string, connection = connectionOf(service)): Promise<string[]> {
  if (!connection) throw new ServiceError(serviceProblem(service))
  const name = connection.name ?? service
  const list = connection.address ? { url: `${connection.address.replace(/\/+$/, '')}/models`, header: (key: string) => ({ authorization: `Bearer ${key}` }) } : LISTS[service]
  if (!list) throw new ServiceError(`${name} needs an address`)
  const get = async (url: string) => {
    const response = await fetch(url, { headers: connection.key ? list.header(connection.key) : {}, redirect: 'error', signal: AbortSignal.timeout(15_000) })
      .catch(() => { throw new ServiceError(`${name} could not be reached`) })
    // Google answers 400 to a key that is not valid.
    if ([401, 403].includes(response.status) || (response.status === 400 && service === 'google')) throw new ServiceError(`${name} refused the key`)
    if (!response.ok) throw new ServiceError(`${name} answered with error ${response.status}`)
    return response.json().catch(() => { throw new ServiceError(`${name} did not answer like an AI service. Check the address.`) }) as Promise<any>
  }
  // The list of OpenRouter is public, so its key is checked apart.
  if (service === 'openrouter') await get('https://openrouter.ai/api/v1/key')
  const value = await get(list.url)
  const found: unknown[] = Array.isArray(value?.data) ? value.data.map((m: any) => m?.id) : Array.isArray(value?.models) ? value.models.map((m: any) => m?.name) : []
  return found.filter((m) => typeof m === 'string').map((m) => m.replace(/^models\//, '')).filter((m) => !OTHER_USE.test(m)).sort()
}
