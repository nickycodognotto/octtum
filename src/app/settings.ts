import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { replaceFile } from '../core/log.ts'

export type Settings = { lang?: 'en' | 'pt'; concurrency: number; recent: string[]; /** False when the person does not want Octtum to look for new versions. */ updates?: boolean }
export type AppInfo = { version: string; updates: boolean; concurrency: number; /** The folder of the open project, or empty. */ open: string; recent: { path: string; name: string; missing: boolean }[] }

const MAX_RECENT = 12

/** Preferences of the app, in a file of its own. Nothing secret goes here. */
export class SettingsFile {
  private file: string
  value: Settings = { concurrency: 3, recent: [] }

  constructor(file: string) {
    this.file = file
    try {
      const { lang, concurrency, recent, updates } = JSON.parse(readFileSync(file, 'utf8'))
      if (lang === 'en' || lang === 'pt') this.value.lang = lang
      if (valid(concurrency)) this.value.concurrency = concurrency
      if (updates === false) this.value.updates = false
      if (Array.isArray(recent)) this.value.recent = recent.filter((r) => typeof r === 'string').slice(0, MAX_RECENT)
    } catch { /* first time, or a damaged file: start over */ }
  }

  change(part: { lang?: unknown; concurrency?: unknown; updates?: unknown }) {
    if (typeof part.updates === 'boolean') this.value.updates = part.updates ? undefined : false
    if (part.lang === 'en' || part.lang === 'pt') this.value.lang = part.lang
    if (valid(part.concurrency)) this.value.concurrency = part.concurrency
    this.save()
  }
  opened(path: string) {
    this.value.recent = [path, ...this.value.recent.filter((r) => r !== path)].slice(0, MAX_RECENT)
    this.save()
  }
  forget(path: string) {
    this.value.recent = this.value.recent.filter((r) => r !== path)
    this.save()
  }
  recent(): AppInfo['recent'] {
    return this.value.recent.map((path) => ({ path, name: basename(path), missing: !existsSync(path) }))
  }
  private save() {
    mkdirSync(dirname(this.file), { recursive: true })
    replaceFile(this.file, JSON.stringify(this.value, null, 2))
  }
}

const valid = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 10
