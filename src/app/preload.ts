import { contextBridge, ipcRenderer } from 'electron'
import type { Push, Reply } from '../server/service.ts'
import type { Update } from './updates.ts'

let next = 0
/** The only thing the page can reach. It has no access to files, programs or Node. */
const bridge = {
  request: (path: string, body?: unknown): Promise<Reply> => ipcRenderer.invoke('request', path, body),
  follow: (run: string, from: number, onPush: (message: Push) => void): (() => void) => {
    const id = ++next
    const listener = (_: unknown, to: number, message: Push) => { if (to === id) onPush(message) }
    ipcRenderer.on('push', listener)
    ipcRenderer.send('follow', id, run, from)
    return () => {
      ipcRenderer.removeListener('push', listener)
      ipcRenderer.send('unfollow', id)
    }
  },
  onUpdate: (listener: (update: Update) => void): (() => void) => {
    const on = (_: unknown, update: Update) => listener(update)
    ipcRenderer.on('update', on)
    return () => { ipcRenderer.removeListener('update', on) }
  },
  /** The app asks the page to show a screen, for example after a click on a notification. */
  onGo: (listener: (hash: string) => void) => { ipcRenderer.on('go', (_, hash: string) => listener(hash)) },
}
export type Bridge = typeof bridge
contextBridge.exposeInMainWorld('octtum', bridge)
