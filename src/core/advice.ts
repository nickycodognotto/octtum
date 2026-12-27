import type { Task } from './tasks.ts'

export type Option = { id: 'light' | 'recommended' | 'careful'; model: string; reviewer: string; concurrency: number }
export type Advice = {
  options: Option[]
  /** What the choice is based on, so that the screen can say it. */
  tasks: number
  atOnce: number
  large: number
  unguarded: number
}
const LARGE_TEXT = 2500
const LARGE_PROOFS = 6

/** About how many tasks can be in progress together, given what waits for what. */
export function widest(tasks: Pick<Task, 'id' | 'dependsOn'>[]): number {
  const depth = new Map<string, number>()
  const of = (id: string): number => {
    if (!depth.has(id)) depth.set(id, Math.max(-1, ...tasks.find((x) => x.id === id)!.dependsOn.map(of)) + 1)
    return depth.get(id)!
  }
  const sizes: number[] = []
  for (const { id } of tasks) sizes[of(id)] = (sizes[of(id)] ?? 0) + 1
  return Math.max(1, ...sizes)
}

/** Three setups for these tasks. Plain rules over the task files: no AI is asked, so it costs nothing. */
export function advise(tasks: Task[], limit: number): Advice {
  const proofs = (t: Task) => t.acceptance.reduce((n, c) => n + (c.proves?.length ?? 1), 0)
  const large = tasks.filter((t) => t.body.length > LARGE_TEXT || proofs(t) >= LARGE_PROOFS).length
  const unguarded = tasks.filter((t) => !t.protected.length).length
  const atOnce = widest(tasks)
  const concurrency = Math.max(1, Math.min(atOnce, limit))
  return {
    tasks: tasks.length, atOnce, large, unguarded,
    options: [
      { id: 'light', model: 'haiku', reviewer: '', concurrency },
      // Work that others build on, large work and work without protected tests is worth a second reading.
      { id: 'recommended', model: large ? 'opus' : 'sonnet', reviewer: large || unguarded || tasks.some((t) => t.dependsOn.length) ? 'sonnet' : '', concurrency },
      { id: 'careful', model: 'opus', reviewer: 'opus', concurrency },
    ],
  }
}
