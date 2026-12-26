import type { Bridge } from '../app/preload.ts'
import type { Section } from '../core/report.ts'
import type { Push } from '../server/service.ts'

declare global { interface Window { octtum?: Bridge } }

/** Present inside the app's own window; absent in a browser and in recordings. */
export const desktop = typeof window === 'undefined' ? undefined : window.octtum

export class ApiError extends Error {
  problems: string[]
  constructor(message: string, problems: string[] = []) {
    super(message)
    this.problems = problems
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  if (desktop) {
    const { status, value } = await desktop.request(`${body === undefined ? 'GET' : 'POST'} ${path}`, body)
    if (status !== 200) throw new ApiError(value.error, value.problems)
    return value
  }
  const response = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (response.status === 403) throw new ApiError(await response.text())
  const value = await response.json()
  if (!response.ok) throw new ApiError(value.error ?? response.statusText, value.problems)
  return value
}
export const act = (run: string, action: string, body: object = {}) => api(`/api/runs/${run}/actions`, { action, ...body })
export type Report = { en: Section[]; pt: Section[] }

/** Follows a run until the returned function is called. Only a browser can lose the connection; it tries again by itself. */
export function follow(run: string, seen: () => number, onPush: (message: Push) => void, onConnected: (connected: boolean) => void): () => void {
  if (desktop) return desktop.follow(run, seen(), onPush)
  let closed = false
  let retry: number | undefined
  let socket: WebSocket
  const connect = () => {
    socket = new WebSocket(`ws://${location.host}/live`)
    socket.onopen = () => {
      onConnected(true)
      socket.send(JSON.stringify({ run, from: seen() }))
    }
    socket.onmessage = ({ data }) => onPush(JSON.parse(data))
    socket.onclose = () => {
      if (closed) return
      onConnected(false)
      retry = window.setTimeout(connect, 1000)
    }
  }
  connect()
  return () => {
    closed = true
    clearTimeout(retry)
    socket.close()
  }
}
