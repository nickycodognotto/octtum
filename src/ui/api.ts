import type { Section } from '../core/report.ts'

export class ApiError extends Error {
  problems: string[]
  constructor(message: string, problems: string[] = []) {
    super(message)
    this.problems = problems
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (response.status === 403) throw new ApiError(await response.text())
  const value = await response.json()
  if (!response.ok) throw new ApiError(value.error ?? response.statusText, value.problems)
  return value
}
export const act = (run: string, action: string, body: object = {}) => api(`/api/runs/${run}/actions`, { action, ...body })
export type Report = { en: Section[]; pt: Section[] }
