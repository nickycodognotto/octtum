import { useSyncExternalStore } from 'react'
import { reduce, type LoggedEvent, type RunState } from '../core/state.ts'
import type { Recording } from '../server/recording.ts'
import type { Push } from '../server/server.ts'
import type { Control } from '../server/session.ts'

declare global { interface Window { CADENZA_RECORDING?: Recording } }

/** One run as the screens see it. Live runs and recordings differ only in where events come from. */
export abstract class RunView {
  events: LoggedEvent[] = []
  state?: RunState
  control: Control = 'idle'
  missing = false
  /** When the session in progress of each task began. */
  openSince: Record<string, number> = {}
  private version = 0
  private listeners = new Set<() => void>()
  subscribe = (listener: () => void) => (this.listeners.add(listener), () => { this.listeners.delete(listener) })
  snapshot = () => this.version
  abstract now(): number

  protected add(event: LoggedEvent) {
    this.events.push(event)
    this.state = reduce(this.state, event)
    if (!event.task) return
    if (event.type === 'agent' && event.data.kind === 'session') this.openSince[event.task] = Date.parse(event.ts)
    if (event.type === 'agent_finished' || event.type === 'restarted') delete this.openSince[event.task]
  }
  protected clear() {
    this.events = []
    this.state = undefined
    this.openSince = {}
  }
  protected changed() {
    this.version++
    for (const l of this.listeners) l()
  }
}

export function useRun(view: RunView) {
  useSyncExternalStore(view.subscribe, view.snapshot)
  return view
}

export class LiveRun extends RunView {
  connected = true
  private run: string
  private socket?: WebSocket
  private retry?: number
  private closed = false

  constructor(run: string) {
    super()
    this.run = run
    this.connect()
  }
  now() { return Date.now() }

  private connect() {
    const socket = (this.socket = new WebSocket(`ws://${location.host}/live`))
    socket.onopen = () => {
      this.connected = true
      socket.send(JSON.stringify({ run: this.run, from: this.events.length }))
      this.changed()
    }
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data) as Push
      if (message.run !== this.run) return
      if (message.type === 'control') this.control = message.control
      if (message.type === 'missing') this.missing = true
      if (message.type === 'events') for (const event of message.events.slice(this.events.length - message.from)) this.add(event)
      this.changed()
    }
    socket.onclose = () => {
      if (this.closed) return
      this.connected = false
      this.retry = window.setTimeout(() => this.connect(), 1000)
      this.changed()
    }
  }
  close() {
    this.closed = true
    clearTimeout(this.retry)
    this.socket?.close()
  }
}

/** Longest wait shown between two events of a recording. */
export const MAX_GAP = 4000

/** Position of each event on the shortened timeline, and the places where time was cut. */
export function timeline(times: number[]) {
  const at: number[] = []
  const cuts: { at: number; skipped: number }[] = []
  let total = 0
  for (const [i, time] of times.entries()) {
    const gap = i ? Math.max(0, time - times[i - 1]!) : 0
    if (gap > MAX_GAP) cuts.push({ at: total + MAX_GAP / 2, skipped: gap - MAX_GAP })
    total += Math.min(gap, MAX_GAP)
    at.push(total)
  }
  return { at, cuts, total }
}

export class Replay extends RunView {
  readonly recording: Recording
  readonly times: number[]
  readonly at: number[]
  readonly cuts: { at: number; skipped: number }[]
  readonly total: number
  position = 0
  playing = false
  speed = 8
  private last = 0

  constructor(recording: Recording) {
    super()
    this.recording = recording
    this.times = recording.events.map((e) => Date.parse(e.ts))
    ;({ at: this.at, cuts: this.cuts, total: this.total } = timeline(this.times))
    this.seek(0)
  }
  /** The moment of the recording being shown, in the real time of the run. */
  now() {
    const i = this.events.length - 1
    const start = this.times[i] ?? 0
    const next = this.times[i + 1]
    if (next === undefined) return start
    const span = this.at[i + 1]! - this.at[i]!
    return start + (span ? ((this.position - this.at[i]!) / span) * (next - start) : 0)
  }
  seek(position: number) {
    this.position = Math.max(0, Math.min(position, this.total))
    if (this.events.length && this.at[this.events.length - 1]! > this.position) this.clear()
    while (this.events.length < this.at.length && this.at[this.events.length]! <= this.position) this.add(this.recording.events[this.events.length]!)
    if (this.position >= this.total) this.playing = false
    this.changed()
  }
  toggle() {
    this.playing = !this.playing
    if (this.playing && this.position >= this.total) this.seek(0)
    this.last = performance.now()
    if (this.playing) requestAnimationFrame(this.frame)
    this.changed()
  }
  setSpeed(speed: number) {
    this.speed = speed
    this.changed()
  }
  private frame = (time: number) => {
    if (!this.playing) return
    // Twenty updates a second are enough for the eye and leave the page responsive.
    if (time - this.last >= 50) {
      this.seek(this.position + (time - this.last) * this.speed)
      this.last = time
    }
    if (this.playing) requestAnimationFrame(this.frame)
  }
}
