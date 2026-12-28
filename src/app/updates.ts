import { app, session, shell } from 'electron'
import { AppImageUpdater, DebUpdater, NsisUpdater } from 'electron-updater'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { UserError } from '../server/session.ts'

const PROJECT = 'https://github.com/nickycodognotto/octtum'
const LAST = 'https://api.github.com/repos/nickycodognotto/octtum/releases/latest'
const [FIRST_MS, EVERY_MS] = [5_000, 6 * 3600_000]

/** `ready`: downloaded, waiting for a restart. `available`: the person downloads and installs it. */
export type Update = { state: 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'available' | 'failed'; version?: string; /** False when this copy cannot replace itself. */ alone: boolean }

/** The tests use a server of this computer. Any other value turns the search off, so that no test reaches GitHub. */
const TEST = process.env.OCTTUM_UPDATES
const LOCAL = TEST && /^http:\/\/127\.0\.0\.1:\d+$/.test(TEST) ? TEST : undefined
const WANTED = LOCAL ? true : TEST === undefined && app.isPackaged

export function newer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number))
  if (!a || !b) return false
  const at = a.findIndex((n, i) => n !== b[i])
  return at >= 0 && a[at]! > b[at]!
}

/** Only a copy that was installed can be replaced. macOS also asks for a paid certificate, so there the person installs it. */
function installer() {
  if (process.platform === 'win32' && existsSync(join(dirname(process.execPath), 'Uninstall Octtum.exe'))) return new NsisUpdater()
  if (process.platform !== 'linux') return
  if (process.env.APPIMAGE) return new AppImageUpdater()
  const kind = join(process.resourcesPath, 'package-type')
  if (process.execPath.startsWith('/opt/') && existsSync(kind) && readFileSync(kind, 'utf8').trim() === 'deb') return new DebUpdater()
}

/** Looks for a new version on GitHub. It sends nothing about the person, the computer or the projects. */
export class Updates {
  value: Update
  private updater = WANTED ? installer() : undefined
  private wanted: () => boolean
  private busy: () => boolean
  private changed: (value: Update) => void

  constructor(wanted: () => boolean, busy: () => boolean, changed: (value: Update) => void) {
    this.wanted = wanted
    this.busy = busy
    this.changed = changed
    this.value = { state: 'idle', alone: Boolean(this.updater) }
    const { updater } = this
    if (!updater) return
    updater.logger = null
    // A package of the system asks for the password, which cannot come up by surprise while the app closes.
    updater.autoInstallOnAppQuit = !(updater instanceof DebUpdater)
    // The files keep their names between versions, so the pieces of two versions could be mixed up.
    updater.disableDifferentialDownload = true
    if (LOCAL) updater.setFeedURL({ provider: 'generic', url: LOCAL })
    updater.on('update-available', ({ version }) => this.set('downloading', version))
    updater.on('update-not-available', () => this.set('current'))
    updater.on('update-downloaded', ({ version }) => this.set('ready', version))
    updater.on('error', (error) => { console.error(error); app.requestSingleInstanceLock(); this.set('failed', this.value.version) })
  }

  private set(state: Update['state'], version?: string) {
    this.value = { state, version, alone: this.value.alone }
    this.changed(this.value)
  }

  start() {
    const look = () => { if (this.wanted()) void this.look() }
    if (!WANTED) return
    setTimeout(look, LOCAL ? 0 : FIRST_MS)
    setInterval(look, EVERY_MS)
  }

  async look() {
    if (!WANTED || ['checking', 'downloading', 'ready'].includes(this.value.state)) return
    this.set('checking', this.value.version)
    try {
      if (this.updater) return void (await this.updater.checkForUpdates())
      // Apart from the session of the window, which never talks to the network.
      const reply = await session.fromPartition('updates').fetch(LOCAL ? `${LOCAL}/latest` : LAST, { signal: AbortSignal.timeout(20_000), cache: 'no-store' })
      if (!reply.ok) throw new Error(`GitHub answered ${reply.status}`)
      const tag = String((await reply.json()).tag_name)
      if (newer(tag, app.getVersion())) this.set('available', tag.replace(/^v/, ''))
      else this.set('current')
    } catch (error) {
      console.error(error)
      this.set('failed')
    }
  }

  /** Installs what was downloaded and opens again, or takes the person to the file. */
  async take() {
    if (this.value.state === 'available') {
      const arch = process.arch === 'arm64' || app.runningUnderARM64Translation ? 'arm64' : 'x64'
      return shell.openExternal(process.platform === 'darwin' ? `${PROJECT}/releases/latest/download/Octtum-mac-${arch}.dmg` : `${PROJECT}/releases/latest`)
    }
    if (this.value.state !== 'ready' || !this.updater) return
    if (this.busy()) throw new UserError('Agents are working. Update when they finish.')
    app.releaseSingleInstanceLock() // The new version opens while this one closes.
    this.updater.quitAndInstall(true, true)
  }

  /** The system is shutting down and would cut the installation in half. */
  hold() { if (this.updater) this.updater.autoInstallOnAppQuit = false }
}
