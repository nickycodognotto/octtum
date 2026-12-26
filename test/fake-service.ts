import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { TestContext } from 'node:test'

export type Turn = { tool?: string; args?: Record<string, unknown>; text?: string }
type Seen = { path: string; key?: string; body: any }

/** Stands in for an AI service that speaks the OpenAI API. `plan` lists its answers in order; then it says "done". */
export async function fakeService(t: TestContext, plan: Turn[]) {
  const seen: Seen[] = []
  const service = { seen, plan, refuse: undefined as { status: number; message: string } | undefined, address: '' }
  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const body = text ? JSON.parse(text) : {}
    seen.push({ path: request.url!, key: request.headers.authorization, body })
    if (service.refuse) {
      response.writeHead(service.refuse.status, { 'content-type': 'application/json' })
      return response.end(JSON.stringify({ error: { message: service.refuse.message } }))
    }
    if (request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      return response.end(JSON.stringify({ data: [{ id: 'coder-small' }, { id: 'coder-large' }, { id: 'text-embedding-1' }] }))
    }
    const turn = plan.shift() ?? { text: 'done' }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (choices: unknown[], usage?: unknown) => response.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: body.model, choices, usage })}\n\n`)
    const call = turn.tool && { index: 0, id: `call-${seen.length}`, type: 'function', function: { name: turn.tool, arguments: JSON.stringify(turn.args) } }
    send([{ index: 0, delta: call ? { role: 'assistant', tool_calls: [call] } : { role: 'assistant', content: turn.text }, finish_reason: null }])
    send([{ index: 0, delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }])
    send([], { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_tokens_details: { cached_tokens: 40 } })
    response.end('data: [DONE]\n\n')
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  service.address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  t.after(() => { server.closeAllConnections(); server.close() })
  return service
}
