import { placeTasks, type Box, type Dependent } from './view.ts'

/** Where a wire goes when it leaves the middle: up, down, left or right. The base, `c`, is in the middle, under the octopus. */
export type Way = 'u' | 'd' | 'l' | 'r' | 'c'
export type Placed = Box & { way: Way }
type Size = { width: number; height: number }
type Cell = { id: string; level: number; row: number }
/** Tasks linked to each other. They stay together, in levels that move away from the octopus. */
type Unit = { cells: Cell[]; levels: number; wide: number; /** A wire skips a level, so its row is kept free. */ grid: boolean }

const [MOST, ROW, SPACE] = [12, 5, 28]
/** From the octopus to the first blocks, and between two levels. */
const [NEAR, STEP] = [{ side: 150, wing: 114, line: 64 }, { u: 52, d: 52, l: 60, r: 60, c: 0 }]
/** The octopus is 92 high, and this much above the base. */
const [OCTOPUS, LINK] = [{ width: 72, height: 92 }, 18]
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0) + SPACE * Math.max(0, list.length - 1)
const wideOf = (units: Unit[]) => units.reduce((n, u) => n + u.wide, 0)

function unitsOf(tasks: Dependent[]): Unit[] {
  const group = new Map(tasks.map((d) => [d.id, d.id]))
  const root = (id: string): string => (group.get(id) === id ? id : root(group.get(id)!))
  for (const d of tasks) for (const dep of d.dependsOn) group.set(root(d.id), root(dep))
  return [...Map.groupBy(tasks, (d) => root(d.id)).values()].map((list) => {
    const places = placeTasks(list)
    const grid = list.some((d) => d.dependsOn.some((dep) => places.get(d.id)!.x - places.get(dep)!.x > 1))
    const count: number[] = []
    const cells = list.map(({ id }) => {
      const { x: level, y } = places.get(id)!
      const row = (count[level] = (count[level] ?? 0) + 1) - 1
      return { id, level, row: grid ? y : row }
    })
    return { cells, grid, levels: count.length, wide: Math.max(...cells.map((c) => c.row)) + 1 }
  })
}

/** Who goes where. Nothing when all the tasks are linked: then the order from left to right says more. */
function share(tasks: Dependent[]): Partial<Record<Way, Unit[]>> | undefined {
  const units = unitsOf(tasks)
  if (units.length < 2) return
  if (tasks.length <= MOST) {
    // The longest sequences go to the sides, where a wide window has room. Without them, the order follows the clock.
    const lines = units.filter((u) => u.wide === 1)
    const [long, next] = lines.toSorted((a, b) => b.levels - a.levels)
    let sides: Unit[] = []
    if (lines.length > 1 && (units.length > 4 || units.length === 2)) sides = long!.levels > 1 ? [long!, next!] : [units[Math.floor((units.length - 2) / 2)]!, units.at(-1)!]
    const rest = units.filter((u) => !sides.includes(u))
    const [u, d]: [Unit[], Unit[]] = [[], []]
    for (const unit of rest) if (!d.length && (!u.length || wideOf([...u, unit]) <= Math.floor(wideOf(rest) / 2))) u.push(unit); else d.unshift(unit)
    if (wideOf(u) <= ROW && wideOf(d) <= ROW) return { u, d, r: sides.slice(0, 1), l: sides.slice(1) }
  }
  const [l, r]: [Unit[], Unit[]] = [[], []]
  for (const unit of units) if (!r.length && (!l.length || wideOf([...l, unit]) <= Math.ceil(wideOf(units) / 2))) l.push(unit); else r.push(unit)
  return { l, r }
}

/** The one task that all the others wait for, if what comes after it splits into separate parts. */
function shareAfterBase(tasks: Dependent[]) {
  const [first, ...more] = tasks.filter((d) => !d.dependsOn.length)
  if (!first || more.length) return
  const parts = share(tasks.filter((d) => d !== first).map((d) => ({ id: d.id, dependsOn: d.dependsOn.filter((dep) => dep !== first.id) })))
  return parts && { parts, base: first.id }
}

type Around = { base?: string; place: (sizeOf: (id: string) => Size) => { at: Map<string, Placed>; start: { x: number; y: number } } }
/** Blocks around the octopus, or around the base with the octopus on top of it. The middle is at 0, 0. */
export function placeAround(tasks: Dependent[]): Around | undefined {
  const all = share(tasks)
  const { parts, base } = all ? { parts: all, base: undefined } : shareAfterBase(tasks) ?? {}
  if (!parts) return
  const place: Around['place'] = (sizeOf) => {
    const at = new Map<string, Placed>()
    const middle = base === undefined ? undefined : sizeOf(base)
    if (middle) at.set(base!, { ...middle, x: -middle.width / 2, y: -middle.height / 2, way: 'c' })
    const start = { x: -OCTOPUS.width / 2, y: middle ? -middle.height / 2 - LINK - OCTOPUS.height : -OCTOPUS.height / 2 }
    const lay = (way: Way, from: number) => {
      const units = parts[way] ?? []
      const upright = way === 'u' || way === 'd'
      const sign = way === 'u' || way === 'l' ? -1 : 1
      const along = (id: string) => sizeOf(id)[upright ? 'height' : 'width']
      const across = (id: string) => sizeOf(id)[upright ? 'width' : 'height']
      const deep = Array.from({ length: Math.max(0, ...units.map((u) => u.levels)) }, (_, k) => Math.max(...units.flatMap((u) => u.cells.filter((c) => c.level === k).map((c) => along(c.id)))))
      const starts = deep.map((_, k) => from + deep.slice(0, k).reduce((n, size) => n + size + STEP[way], 0))
      // The rows of a grid are the same in every level. Without one, each level is centered.
      const rows = units.map((u) => Array.from({ length: u.levels }, (_, k) => Array.from({ length: u.wide }, (_, row) => Math.max(0, ...u.cells.filter((c) => c.row === row && (u.grid || c.level === k)).map((c) => across(c.id)))).filter((size) => size)))
      const room = rows.map((levels) => Math.max(...levels.map(sum)))
      let edge = -sum(room) / 2
      for (const [n, unit] of units.entries()) {
        for (const { id, level, row } of unit.cells) {
          const sizes = rows[n]![level]!
          const middle = edge + (room[n]! - sum(sizes)) / 2 + sum(sizes.slice(0, row)) + (row ? SPACE : 0) + sizes[row]! / 2
          const size = sizeOf(id)
          const far = sign * (starts[level]! + along(id) / 2)
          const [x, y] = upright ? [middle, far] : [far, middle]
          at.set(id, { ...size, x: x - size.width / 2, y: y - size.height / 2, way })
        }
        edge += room[n]! + SPACE
      }
    }
    const beside = [...(parts.l ?? []), ...(parts.r ?? [])].flatMap((u) => u.cells.map((c) => sizeOf(c.id).height / 2))
    const ring = Boolean(parts.u)
    for (const way of ['l', 'r'] as const) lay(way, middle ? middle.width / 2 + NEAR.wing + 10 : 36 + (ring ? NEAR.side : NEAR.wing))
    // Above and below everything beside the middle.
    const reach = { u: -start.y, d: middle ? middle.height / 2 : 46 }
    for (const way of ['u', 'd'] as const) lay(way, Math.max(reach[way], ...(ring ? beside : [])) + NEAR.line)
    return { at, start }
  }
  return { base, place }
}

/** The tasks a wire comes from. The one from the base is left out when the task also waits for others, which already hang from it. */
export const wiresTo = (task: Dependent, base?: string) => (task.dependsOn.length > 1 ? task.dependsOn.filter((dep) => dep !== base) : task.dependsOn)

/** A wire that turns only in the gap right before its block, so that it never runs behind another. It starts at the octopus if there is no `from`. */
export function wirePath(to: Placed, from?: Box & { way?: Way }): string {
  if (to.way === 'c') return `M0 ${to.y - LINK}L0 ${to.y - LINK / 2}C0 ${to.y - LINK / 2} 0 ${to.y} 0 ${to.y}`
  const upright = to.way === 'u' || to.way === 'd'
  const sign = to.way === 'u' || to.way === 'l' ? -1 : 1
  const [cx, cy] = [to.x + to.width / 2, to.y + to.height / 2]
  const lean = (n: number, most: number) => Math.max(-most, Math.min(most, n * 0.05))
  const base = from?.way === 'c' ? from : undefined
  const [x, y] = base
    // Upwards, the wires pass at both sides of the octopus.
    ? to.way === 'u' ? [(cx < 0 ? -1 : 1) * (46 + Math.min(54, Math.abs(cx) * 0.08)), base.y] : upright ? [lean(cx, 60), base.y + base.height] : [(sign * base.width) / 2, lean(cy, 26)]
    : from ? upright ? [from.x + from.width / 2, sign < 0 ? from.y : from.y + from.height] : [sign < 0 ? from.x : from.x + from.width, from.y + from.height / 2]
    : upright ? [lean(cx, 26), sign < 0 ? -44 : 48] : [sign * 38, lean(cy, 20)]
  const gap = from && !base ? STEP[to.way] - 4 : upright ? NEAR.line - 4 : NEAR.wing - 4
  const [start, end] = upright ? [y, cy - (sign * to.height) / 2] : [x, cx - (sign * to.width) / 2]
  const turn = sign * Math.max(sign * start, sign * end - gap)
  const bend = (end - turn) * 0.6
  return upright ? `M${x} ${y}L${x} ${turn}C${x} ${turn + bend} ${cx} ${end - bend} ${cx} ${end}` : `M${x} ${y}L${turn} ${y}C${turn + bend} ${y} ${end - bend} ${cy} ${end} ${cy}`
}
