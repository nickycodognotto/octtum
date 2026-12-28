import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerMonitor, powerSaveBlocker, protocol, safeStorage, session as webSession, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Engine } from '../core/engine.ts'
import type { LoggedEvent } from '../core/log.ts'
import { answer, failure, follow, type Push, type Reply } from '../server/service.ts'
import { Session, UserError } from '../server/session.ts'
import { useConnections } from '../core/services.ts'
import { Connections } from './connections.ts'
import { findPrograms, writeNode } from './places.ts'
import { SettingsFile, type AppInfo } from './settings.ts'
import { texts } from './texts.ts'
import { Updates } from './updates.ts'

const HOME = 'octtum://app'
const HERE = import.meta.dirname
const PAGE: Record<string, string> = { '/': 'text/html', '/app.js': 'text/javascript', '/app.css': 'text/css' }
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src data:; img-src 'self' data:; base-uri 'none'; form-action 'none'"

if (process.env.OCTTUM_DATA_DIR) app.setPath('userData', process.env.OCTTUM_DATA_DIR)
app.setAppUserModelId('io.github.nickycodognotto.octtum')
protocol.registerSchemesAsPrivileged([{ scheme: 'octtum', privileges: { standard: true, secure: true } }])

const settings = new SettingsFile(join(app.getPath('userData'), 'settings.json'))
// On Linux without a keyring, Electron only disguises the text. That does not count as safe.
const connections = new Connections(join(app.getPath('userData'), 'connections.json'), {
  safe: () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
  lock: (text) => safeStorage.encryptString(text),
  unlock: (data) => safeStorage.decryptString(data),
})
useConnections(connections.read)
const session = new Session()
let window: BrowserWindow | undefined
const updates = new Updates(() => settings.value.updates !== false, () => session.busy, (value) => { if (window && !window.isDestroyed()) window.webContents.send('update', value) })
let quitting = false
let asking = false

const t: ReturnType<typeof texts> = (key, values) => texts(settings.value.lang ?? (app.getLocale().startsWith('pt') ? 'pt' : 'en'))(key, values)

if (!app.requestSingleInstanceLock()) app.exit()
else {
  app.on('second-instance', show)
  app.on('activate', show)
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    void leave()
  })
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void quit())
  // Electron only becomes ready after this file has loaded, so this cannot be awaited here.
  void app.whenReady().then(start)
}

async function start() {
  const bin = join(app.getPath('userData'), 'bin')
  writeNode(bin)
  if (app.isPackaged) process.env.OCTTUM_OPENCODE = join(process.resourcesPath, 'opencode', process.platform === 'win32' ? 'opencode.exe' : 'opencode')
  const ready = findPrograms(bin).then((path) => { process.env.PATH = path })
  session.usualConcurrency = settings.value.concurrency
  session.keepAwake = () => {
    const id = powerSaveBlocker.start('prevent-app-suspension')
    return () => { powerSaveBlocker.stop(id) }
  }
  session.onEvent = tell
  // The system is shutting down: there is nobody to ask, so agents are stopped and the runs stay ready to continue.
  powerMonitor.on('shutdown', () => { updates.hold(); void quit() })

  protocol.handle('octtum', ({ url }) => {
    const { host, pathname } = new URL(url)
    const type = host === 'app' ? PAGE[pathname] : undefined
    if (!type) return new Response('Not found', { status: 404 })
    return new Response(new Uint8Array(readFileSync(join(HERE, pathname === '/' ? 'index.html' : pathname))), { headers: { 'content-type': `${type}; charset=utf-8`, 'content-security-policy': POLICY, 'x-content-type-options': 'nosniff' } })
  })
  // The window only shows the app's own files. It never talks to the network.
  webSession.defaultSession.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !(url.startsWith(`${HOME}/`) || url.startsWith('data:') || (!app.isPackaged && url.startsWith('devtools:'))) }))
  webSession.defaultSession.setPermissionRequestHandler((_, permission, done) => done(permission === 'clipboard-sanitized-write'))

  ipcMain.handle('request', async (event, path: unknown, body: unknown): Promise<Reply> => {
    if (!ours(event)) return { status: 403, value: { error: 'Refused.' } }
    await ready
    return handle(String(path), body && typeof body === 'object' ? body : {})
  })
  const following = new Map<number, () => void>()
  ipcMain.on('follow', (event, id: number, run: string, from: number) => {
    if (!ours(event)) return
    const page = event.sender
    following.set(id, follow(session, String(run), Number(from) || 0, (message: Push) => { if (!page.isDestroyed()) page.send('push', id, message) }))
  })
  ipcMain.on('unfollow', (event, id: number) => {
    if (!ours(event)) return
    following.get(id)?.()
    following.delete(id)
  })

  buildMenu()
  window = new BrowserWindow({
    width: 1280, height: 860, minWidth: 720, minHeight: 520, show: false, backgroundColor: '#0c0d0f', title: 'Octtum',
    ...(process.platform === 'linux' ? { icon: join(HERE, 'icon.png') } : {}),
    webPreferences: { preload: join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged },
  })
  const { webContents } = window
  webContents.on('will-navigate', (event) => { if (!event.url.startsWith(`${HOME}/`)) event.preventDefault() })
  webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  webContents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return
    for (const stop of following.values()) stop()
    following.clear()
  })
  window.once('ready-to-show', () => window?.show())
  window.on('focus', () => app.setBadgeCount(0))
  window.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    void leave()
  })
  window.on('session-end', () => { updates.hold(); void quit() })
  await window.loadURL(`${HOME}/`)
  updates.start()
}

/** Only the page of the app, in its main frame, may ask for anything. */
function ours(event: IpcMainEvent | IpcMainInvokeEvent) {
  const frame = event.senderFrame
  return frame !== null && frame.parent === null && event.sender === window?.webContents && frame.url.startsWith(`${HOME}/`)
}

async function handle(path: string, body: any): Promise<Reply> {
  try {
    if (path === 'GET /api/app') return { status: 200, value: info() }
    if (path === 'POST /api/app/settings') {
      settings.change(body)
      session.usualConcurrency = settings.value.concurrency
      buildMenu()
      return { status: 200, value: info() }
    }
    if (path === 'GET /api/app/update') return { status: 200, value: updates.value }
    if (path === 'POST /api/app/update/look') void updates.look()
    if (path === 'POST /api/app/update/look') return { status: 200, value: null }
    if (path === 'POST /api/app/update/take') return { status: 200, value: (await updates.take()) ?? null }
    if (path === 'POST /api/app/forget') {
      if (body.path === session.folder) session.leave()
      settings.forget(String(body.path))
      return { status: 200, value: info() }
    }
    if (path === 'POST /api/app/choose') return { status: 200, value: { opened: await choose() } }
    if (path === 'GET /api/app/connections') return { status: 200, value: connections.info() }
    if (path === 'POST /api/app/connections/save') {
      await connections.save(body)
      return { status: 200, value: connections.info() }
    }
    if (path === 'POST /api/app/connections/remove') {
      connections.remove(String(body.id))
      return { status: 200, value: connections.info() }
    }
  } catch (error) { return failure(error) }
  const reply = await answer(session, path, body)
  if (reply.status === 200 && path === 'POST /api/project') settings.opened(session.folder)
  return reply
}

const info = (): AppInfo => ({ version: app.getVersion(), updates: settings.value.updates !== false, concurrency: settings.value.concurrency, open: session.folder, recent: settings.recent() })

async function choose(): Promise<boolean> {
  if (session.busy) throw new UserError('A run is in progress in this project. Stop it before opening another one.')
  const { canceled, filePaths } = await dialog.showOpenDialog(window!, { properties: ['openDirectory', 'createDirectory'] })
  if (canceled || !filePaths[0]) return false
  await session.open(filePaths[0])
  settings.opened(session.folder)
  return true
}

function show() {
  if (!window) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}
function go(hash: string) {
  show()
  window?.webContents.send('go', hash)
}

// --- leaving

/** Agents never keep running without the person having chosen it. */
async function leave() {
  if (asking) return
  if (!session.busy) return quit()
  asking = true
  show()
  const { response } = await dialog.showMessageBox(window!, {
    type: 'question', message: t('leaveTitle'), detail: t('leaveText'), buttons: [t('keepWorking'), t('pauseAndQuit'), t('cancel')], defaultId: 0, cancelId: 2, noLink: true,
  }).finally(() => { asking = false })
  if (response === 1) return quit()
  if (response !== 0) return
  // The Dock brings a hidden window back on a Mac. Elsewhere it stays in the taskbar, where it can be seen.
  if (process.platform === 'darwin') window?.hide()
  else window?.minimize()
}

let stopped: Promise<void> | undefined
function quit() {
  return (stopped ??= session.close().catch((error) => console.error(error)).then(() => {
    quitting = true
    app.quit()
  }))
}

// --- telling

function tell({ state }: Engine, event: LoggedEvent) {
  if (window?.isFocused()) return
  if (event.type === 'task_status' && event.data.status === 'needs_human' && !state.comparison) {
    const title = state.definitions.find((d) => d.id === event.task)?.title ?? event.task ?? ''
    app.setBadgeCount(Object.values(state.tasks).filter((x) => x.status === 'needs_human').length)
    notify(t('needsYou'), title, `#/run/${state.id}/task/${event.task}`)
  }
  if (event.type === 'run_status' && event.data.status === 'finished') {
    const all = Object.values(state.tasks)
    const text = state.comparison ? t('measured') : t('finishedText', { done: all.filter((x) => x.status === 'verified').length, total: all.length })
    notify(t('finished'), text, `#/run/${state.id}`)
  }
}

const shown = new Set<Notification>()
function notify(title: string, body: string, hash: string) {
  const repo = session.repo
  const attention = () => {
    if (process.platform === 'darwin') app.dock?.bounce('critical')
    else window?.flashFrame(true)
  }
  if (!Notification.isSupported()) return attention()
  const notification = new Notification({ title, body })
  shown.add(notification) // Without a reference, a click after some time would be lost.
  notification.on('click', () => {
    shown.delete(notification)
    if (session.repo === repo) go(hash)
    else show()
  })
  notification.on('failed', attention)
  notification.show()
}

// --- menu

function buildMenu() {
  const mac = process.platform === 'darwin'
  const open = async () => {
    try { if (await choose()) go('#/') } catch (error) { dialog.showErrorBox(t('cannotOpen'), session.busy ? t('busy') : (error as Error).message) }
  }
  const preferences = { label: t('settings'), accelerator: 'CmdOrCtrl+,', click: () => go('#/settings') }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: 'Octtum', submenu: [{ role: 'about' as const }, { type: 'separator' as const }, preferences, { type: 'separator' as const }, { role: 'hide' as const }, { role: 'hideOthers' as const }, { role: 'unhide' as const }, { type: 'separator' as const }, { role: 'quit' as const }] }] : []),
    { label: t('file'), submenu: [{ label: t('openFolder'), accelerator: 'CmdOrCtrl+O', click: () => void open() }, { label: t('projects'), accelerator: 'CmdOrCtrl+Shift+P', click: () => go('#/projects') }, ...(mac ? [] : [preferences]), { type: 'separator' }, { role: mac ? 'close' : 'quit' }] },
    { label: t('edit'), submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: t('view'), submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'reload' as const }, { role: 'toggleDevTools' as const }])] },
    { label: t('window'), submenu: [{ role: 'minimize' }, { role: 'zoom' }] },
  ]))
}
