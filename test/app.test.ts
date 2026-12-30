import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { before, test, type TestContext } from 'node:test'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import { findPrograms } from '../src/app/places.ts'
import { audit } from './browser.ts'
import { fakeService } from './fake-service.ts'
import { project, until } from './helpers.ts'

const root = join(import.meta.dirname, '..')
/** OCTTUM_APP points to a packaged app. Without it, the app runs from this folder. */
const packaged = process.env.OCTTUM_APP
const program = packaged ?? (createRequire(import.meta.url)('electron') as unknown as string)
const args = packaged ? [] : [root]
// Containers and CI machines do not allow Chromium's own sandbox on Linux.
if (process.platform === 'linux' && process.env.CI) args.push('--no-sandbox')

const LIMIT = { timeout: 60_000 }
before(() => { if (!packaged) execFileSync(process.execPath, [join(root, 'src', 'app', 'build.ts')]) })

function environment(p: ReturnType<typeof project>, extra: Record<string, string> = {}) {
  const env = { ...process.env, OCTTUM_DATA_DIR: join(p.repo, '..', 'data'), OCTTUM_UPDATES: 'off', ...extra } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_TEST_CONTEXT // Node skips tests that are started by other tests.
  return env
}

async function open(t: TestContext, specs: Parameters<typeof project>[1], extra: Record<string, string> = {}) {
  const p = project(t, specs)
  const app = await _electron.launch({ executablePath: program, args: [...args, '--lang=pt-BR', '--use-mock-keychain'], env: environment(p, extra), timeout: 20_000 })
  let closed = false
  app.on('close', () => { closed = true })
  p.closeFirst(async () => { if (!closed) { await stub(app, 1).catch(() => {}); await app.close().catch(() => {}) } })
  const page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
  await page.getByRole('heading', { level: 1 }).waitFor()
  await page.evaluate(() => { localStorage.setItem('octtum-lang', 'pt'); location.reload() })
  await page.getByRole('heading', { name: 'O que vamos construir?' }).waitFor()
  return { ...p, app, page, problems, closed: () => closed }
}

/** Answers the system's windows, which a test cannot click, and counts the questions. */
const stub = (app: ElectronApplication, response: number, folder = '') => app.evaluate(({ dialog }, { response, folder }) => {
  const seen = ((globalThis as any).asked ??= [])
  dialog.showMessageBox = (async (...a: any[]) => { seen.push(a.at(-1).message); return { response, checkboxChecked: false } }) as any
  dialog.showOpenDialog = (async () => ({ canceled: !folder, filePaths: folder ? [folder] : [] })) as any
}, { response, folder })
const asked = (app: ElectronApplication) => app.evaluate(() => (globalThis as any).asked as string[])

async function begin(page: Page, app: ElectronApplication, folder: string) {
  await stub(app, 1, folder)
  await page.getByRole('button', { name: 'Abrir uma pasta' }).click()
  await page.getByRole('link', { name: 'Sim, prontas para o Octtum' }).click()
  await page.getByRole('radio', { name: /tasks/ }).click()
  await page.getByRole('button', { name: 'Continuar' }).click()
  await page.getByRole('button', { name: 'Continuar' }).click()
  await page.getByRole('button', { name: /^Começar/ }).click()
  await page.getByRole('heading', { name: 'Tarefas' }).or(page.getByText('Em andamento').first()).first().waitFor()
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

test('the tutorial, a run without a terminal and the settings', LIMIT, async (t) => {
  const s = await open(t, { a: {}, b: { deps: ['a'] } })
  const { page, app } = s
  assert.deepEqual(await audit(page), [], 'projects')
  assert.equal(await page.getByText(/exemplo/i).count(), 0)
  await page.getByRole('link', { name: 'Tutorial' }).click()
  await page.getByRole('heading', { name: 'Pegue o trabalho' }).waitFor()
  assert.deepEqual(await audit(page), [], 'tutorial')
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'tutorial.png'), fullPage: true })
  await page.getByRole('main').getByRole('link', { name: 'Projetos' }).click()
  await begin(page, app, s.repo)
  await page.getByText('As 2 tarefas passaram.').waitFor({ timeout: 40_000 })
  await page.getByRole('link', { name: 'Ajustes' }).click()
  await page.getByText('O git está instalado').waitFor()
  assert.deepEqual(await audit(page), [], 'settings')
  await page.getByLabel(/Agentes ao mesmo tempo/).fill('5')
  await page.getByRole('link', { name: 'Nova ideia' }).click()
  await page.getByRole('main').getByRole('button', { name: /^repo/ }).waitFor()
  const data = join(s.repo, '..', 'data', 'settings.json')
  await until(() => JSON.parse(readFileSync(data, 'utf8')).concurrency === 5)
  assert.deepEqual(JSON.parse(readFileSync(data, 'utf8')), { concurrency: 5, recent: [realpathSync.native(s.repo)], lang: 'pt' })
  assert.deepEqual(s.problems, [])
  await app.close()
})

test('a copy that cannot replace itself tells about a new version and takes to the file', LIMIT, async (t) => {
  let tag = 'v99.0.0'
  const asks: string[] = []
  const server = createServer((request, reply) => { asks.push(request.url!); reply.end(JSON.stringify({ tag_name: tag })) }).listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  t.after(() => server.close())
  const { page, app, problems, repo } = await open(t, {}, { OCTTUM_UPDATES: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, APPIMAGE: '' })
  await app.evaluate(({ shell }) => { const seen: string[] = ((globalThis as any).opened = []); shell.openExternal = async (url: string) => { seen.push(url) } })
  const side = page.getByRole('complementary')
  await side.getByText('A versão 99.0.0 está disponível').waitFor()
  assert.deepEqual(await audit(page), [])
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'update.png') })
  // Folded, the bar still tells, and always shows the version in use.
  const version = await app.evaluate(({ app }) => app.getVersion())
  await side.getByText(`Octtum ${version}`, { exact: true }).waitFor()
  await page.mouse.move(900, 400)
  await side.getByRole('button', { name: 'Barra lateral' }).press('Enter')
  const told = side.getByRole('link', { name: 'A versão 99.0.0 está disponível' })
  await told.waitFor()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.side .low .name')!).opacity === '0') // The names finish fading.
  assert.ok(await side.getByText(`Octtum ${version}`, { exact: true }).isVisible())
  assert.deepEqual(await audit(page), [])
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'update-folded.png') })
  await side.getByRole('button', { name: 'Barra lateral' }).press('Enter')
  await side.getByRole('button', { name: 'Baixar' }).click()
  await page.waitForTimeout(300)
  assert.match((await app.evaluate(() => (globalThis as any).opened))[0], process.platform === 'darwin' ? /^https:\/\/github\.com\/nickycodognotto\/octtum\/releases\/latest\/download\/Octtum-mac-(arm64|x64)\.dmg$/ : /octtum\/releases\/latest$/)
  tag = 'v0.0.1'
  await page.getByRole('link', { name: 'Ajustes' }).click()
  await page.getByText('Abra o arquivo baixado').waitFor()
  assert.deepEqual(await audit(page), [])
  await page.getByLabel('Avisar quando houver versão nova').uncheck()
  await until(() => JSON.parse(readFileSync(join(repo, '..', 'data', 'settings.json'), 'utf8')).updates === false)
  assert.deepEqual([asks, problems], [['/latest'], []])
})

test('the page has no way to Node, to other pages or to the network', LIMIT, async (t) => {
  const { page, app } = await open(t, { a: {} })
  assert.deepEqual(await page.evaluate(() => [typeof (globalThis as any).require, typeof (globalThis as any).process, typeof (globalThis as any).module]), ['undefined', 'undefined', 'undefined'])
  assert.deepEqual(await page.evaluate(() => Object.keys(window.octtum!).sort()), ['follow', 'onGo', 'onUpdate', 'request'])
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    const p = (BrowserWindow.getAllWindows()[0]!.webContents as any).getLastWebPreferences()
    return [p.sandbox, p.contextIsolation, p.nodeIntegration, p.webSecurity]
  })
  assert.deepEqual(prefs, [true, true, false, true])
  const opened = await app.evaluate(({ shell }) => { const seen: string[] = ((globalThis as any).opened = []); shell.openExternal = async (url: string) => { seen.push(url) }; return seen })
  assert.deepEqual(opened, [])
  const before = page.url()
  await page.evaluate(() => { location.href = 'https://example.com/' })
  await page.evaluate(() => { location.href = 'file:///etc/hosts' })
  await page.evaluate(() => { window.open('file:///etc/hosts'); window.open('https://example.com/key') })
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(page.url(), before)
  assert.deepEqual(await app.evaluate(() => (globalThis as any).opened), ['https://example.com/key'])
  assert.equal(app.windows().length, 1)
  for (const url of ['https://example.com/', 'octtum://app/../main.mjs', 'octtum://app/main.mjs', 'octtum://other/']) assert.equal(await page.evaluate((u) => fetch(u).then((r) => r.ok, () => false), url), false, url)
})

test('leaving during a run asks first, and never leaves an agent behind', LIMIT, async (t) => {
  const s = await open(t, { a: { steps: [{ sleep: 60_000 }, { write: { 'a.txt': 'x' } }] } })
  await begin(s.page, s.app, s.repo)
  await until(() => s.calls('a').length === 1 && existsSync(join(s.fake, 'pid')))
  const agent = Number(readFileSync(join(s.fake, 'pid'), 'utf8'))
  assert.ok(alive(agent))

  const close = () => s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await stub(s.app, 2)
  await close()
  assert.equal(await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible()), true, 'cancel changes nothing')
  await stub(s.app, 0)
  await close()
  await new Promise((r) => setTimeout(r, 700))
  assert.equal(await s.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; return w.isVisible() && !w.isMinimized() }), false, 'the window went away')
  assert.ok(alive(agent), 'the agent keeps working')
  assert.deepEqual(await asked(s.app), ['Os agentes ainda estão trabalhando', 'Os agentes ainda estão trabalhando'])
  await stub(s.app, 1)
  await close().catch(() => {})
  await until(s.closed)
  await until(() => !alive(agent))

  // The same run continues when the app opens again.
  const again = await _electron.launch({ executablePath: program, args: [...args, '--lang=pt-BR', '--use-mock-keychain'], env: environment(s), timeout: 20_000 })
  s.closeFirst(() => again.close().catch(() => {}))
  const page = await again.firstWindow()
  page.setDefaultTimeout(10_000)
  await page.getByRole('main').getByRole('button', { name: /^repo/ }).click()
  await page.locator('.runs a').first().click()
  await page.getByRole('button', { name: 'Continuar', exact: true }).or(page.getByRole('button', { name: 'Retomar' })).first().click()
  await until(() => s.calls('a').length === 2)
  await page.getByText('Passou', { exact: true }).or(page.getByText(/passou/i)).first().waitFor({ timeout: 15_000 })
})

test('another AI is connected with a key, does a task, and the key stays out of the page and the files', LIMIT, async (t) => {
  const key = 'sk-planted-0123456789'
  const s = await open(t, { a: {} })
  const service = await fakeService(t, [{ tool: 'write', args: { filePath: 'a.txt', content: 'x' } }, { text: 'ok' }])
  await s.page.getByRole('link', { name: 'Ajustes' }).click()
  await s.page.getByRole('button', { name: 'Adicionar outro serviço' }).click()
  await s.page.getByLabel('Nome').fill('Minha IA')
  await s.page.getByLabel('Endereço').fill(service.address)
  await s.page.getByLabel('Chave').fill(key)
  if (process.env.OCTTUM_SHOTS) await s.page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'form.png'), fullPage: true })
  await s.page.getByRole('button', { name: 'Testar e salvar' }).click()
  await s.page.getByRole('button', { name: 'Testar: Minha IA' }).click()
  await s.page.getByText('Funciona: 2 modelos').waitFor()
  assert.ok(!(await s.page.content()).includes(key))
  if (process.env.OCTTUM_SHOTS) await s.page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'connections.png'), fullPage: true })

  await s.page.getByRole('link', { name: 'Nova ideia' }).click()
  await stub(s.app, 1, s.repo)
  await s.page.getByRole('button', { name: 'Abrir uma pasta' }).click()
  await s.page.getByRole('link', { name: 'Sim, prontas para o Octtum' }).click()
  await s.page.getByRole('radio', { name: /tasks/ }).click()
  await s.page.getByRole('button', { name: 'Continuar' }).click()
  await s.page.getByLabel('Modelo que faz o trabalho').selectOption('minha-ia/')
  await s.page.getByLabel('Modelo em Minha IA').fill('coder-small')
  if (process.env.OCTTUM_SHOTS) await s.page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'model.png'), fullPage: true })
  await s.page.getByRole('button', { name: 'Continuar' }).click()
  await s.page.getByRole('button', { name: /^Começar/ }).click()
  await s.page.getByText('A tarefa passou').or(s.page.getByText(/tarefas? pass(ou|aram)/)).first().waitFor({ timeout: 30_000 })
  assert.deepEqual(new Set(service.seen.filter((r) => r.path.endsWith('completions')).map((r) => r.body.model)), new Set(['coder-small']))
  const found = [join(s.repo, '.octtum'), join(s.repo, '..', 'data')].flatMap((folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)))
  assert.deepEqual(found.filter((f) => { try { return readFileSync(f).includes(key) } catch { return false } }), [])
  assert.deepEqual(s.problems, [])
})

test('from an empty folder and an idea to a finished run, in a conversation', LIMIT, async (t) => {
  const s = await open(t, {})
  const shot = async (name: string) => { if (process.env.OCTTUM_SHOTS) await s.page.screenshot({ path: join(process.env.OCTTUM_SHOTS, `${name}.png`), fullPage: true }) }
  const folder = join(s.repo, '..', 'new')
  mkdirSync(folder)
  const file = (id: string, deps: string[] = []) => `---\nid: ${id}\ntitle: Tarefa ${id}\ndepends_on: ${JSON.stringify(deps)}\nacceptance:\n  - name: testes\n    command: sh tests/${id}.sh\n    proves: [O arquivo ${id} existe.]\nprotected: [tests/${id}.sh]\n---\nCrie ${id}.\n`
  const write = Object.fromEntries([['a', []], ['b', ['a']], ['c', ['a']]].flatMap(([id, deps]) => [[`tasks/${id}.md`, file(id as string, deps as string[])], [`tests/${id}.sh`, `test -f ${id}.txt`]]))
  writeFileSync(join(s.fake, 'architect.json'), JSON.stringify([{ result: 'Quem vai usar?\nOPTION: Só eu\nOPTION: Minha família\nOPTION: Qualquer pessoa' }, { sleep: 1200, write, result: 'Montei três tarefas.' }]))
  for (const id of ['a', 'b', 'c']) writeFileSync(join(s.fake, `${id}.json`), JSON.stringify([{ write: { [`${id}.txt`]: 'x' } }]))
  await stub(s.app, 1, folder)
  await shot('home')
  await s.page.getByLabel('Sua ideia').fill('Quero uma lista de compras simples.\nSó para mim.')
  await s.page.getByRole('button', { name: 'Escolher a pasta e enviar' }).click()
  await s.page.getByRole('button', { name: 'Preparar esta pasta' }).click()
  await s.page.getByRole('button', { name: 'Minha família' }).waitFor()
  assert.equal(await s.page.getByText('Só para mim.').count(), 1, 'the idea was sent once, by itself')
  assert.equal(await s.page.getByLabel('Mensagem', { exact: true }).inputValue(), '')
  await shot('chat')
  await s.page.getByRole('button', { name: /Só eu/ }).click()
  await s.page.getByText('Pensando…').or(s.page.getByRole('button', { name: 'Parar' })).first().waitFor()
  await shot('thinking')
  await s.page.getByRole('button', { name: 'Conferir os testes' }).waitFor()
  await shot('plan')
  await s.page.getByRole('button', { name: 'Conferir os testes' }).click()
  await s.page.getByRole('button', { name: 'Aprovar o plano' }).waitFor()
  await shot('approve')
  const scrolls = (what: string) => s.page.locator(what).evaluate((e) => e.scrollHeight > e.clientHeight + 1)
  assert.deepEqual([await scrolls('html'), await scrolls('.draft')], [false, true], 'the plan scrolls and the page does not')
  await s.page.reload()
  await s.page.getByText('Montei três tarefas.').waitFor()
  await s.page.getByRole('button', { name: 'Aprovar o plano' }).click()
  await s.page.getByRole('button', { name: 'Continuar' }).click()
  await s.page.getByRole('button', { name: /^Começar/ }).click()
  await s.page.getByText('As 3 tarefas passaram').waitFor({ timeout: 30_000 })
  await shot('finished')
  await s.page.getByRole('button', { name: 'Mesclar', exact: true }).click()
  await s.page.getByText('Este trabalho está em main.').waitFor()
  assert.deepEqual(['a', 'b', 'c'].map((id) => existsSync(join(folder, `${id}.txt`))), [true, true, true])
  await shot('merged')
  assert.deepEqual(s.problems, [])
})

test('a project that has tasks offers them first', LIMIT, async (t) => {
  const s = await open(t, { a: {} })
  await stub(s.app, 1, s.repo)
  await s.page.getByRole('button', { name: 'Abrir uma pasta' }).click()
  await s.page.getByText('já tem 1 tarefa pronta').waitFor()
  await s.page.getByRole('link', { name: 'Sim, prontas para o Octtum' }).click()
  await s.page.getByRole('radio', { name: /tasks/ }).waitFor()
})

test('the right button removes a project from the side bar and keeps its files', LIMIT, async (t) => {
  const s = await open(t, { a: { steps: [{ sleep: 60_000 }] } })
  const { page } = s
  // The same name in another place: both must be listed.
  const other = join(s.repo, '..', 'other', 'repo')
  mkdirSync(other, { recursive: true })
  await page.evaluate((folder) => window.octtum!.request('POST /api/project', { folder }), other)
  await begin(page, s.app, s.repo)
  const stop = page.getByRole('button', { name: 'Parar', exact: true })
  await stop.waitFor() // The screen of the run is there, so nothing else moves.
  const side = page.getByRole('complementary')
  const menu = page.getByRole('group', { name: 'repo' })
  const remove = menu.getByRole('button', { name: 'Remover da lista' })
  const listed = () => JSON.parse(readFileSync(join(s.repo, '..', 'data', 'settings.json'), 'utf8')).recent.length

  await side.locator('nav > button:not(.current)').click({ button: 'right' })
  await remove.waitFor()
  assert.deepEqual(await audit(page), [], 'menu')
  assert.ok(await remove.isVisible())
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'menu.png') })
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  assert.equal(listed(), 2)
  await side.locator('nav > button:not(.current)').click({ button: 'right' })
  await remove.click()
  await side.locator('nav > button:not(.current)').waitFor({ state: 'detached' })
  assert.equal(listed(), 1)
  assert.ok(existsSync(other))

  // The open project cannot go while agents work in it.
  await until(() => s.calls('a').length === 1)
  if (process.env.OCTTUM_SHOTS) await side.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'side.png') })
  await side.locator('.current').click({ button: 'right' })
  await remove.click()
  await menu.getByText('O Octtum ainda está trabalhando neste projeto').waitFor()
  assert.equal(listed(), 1)
  await page.keyboard.press('Escape')
  await stop.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Parar', exact: true }).click()
  await stop.waitFor({ state: 'detached' })
  await side.locator('.current').click({ button: 'right' })
  await remove.click()
  await page.getByText('Nenhum projeto ainda.').waitFor()
  assert.equal(await side.locator('.current').count(), 0)
  assert.equal(listed(), 0)
  assert.ok(existsSync(join(s.repo, 'tasks')))
  assert.deepEqual(s.problems, [])
})

test('the system is told when a run needs a person and when it ends', LIMIT, async (t) => {
  const s = await open(t, { a: { steps: [{ sleep: 900, write: { 'no.txt': 'x' } }, { write: { 'no.txt': 'y' } }, { write: { 'no.txt': 'z' } }] } })
  await s.app.evaluate(({ Notification, BrowserWindow }) => {
    const seen = ((globalThis as any).told = [] as any[])
    Notification.isSupported = () => true // A test computer may have no notification service.
    ;(Notification.prototype as any).show = function (this: any) { seen.push({ title: this.title, body: this.body, click: () => this.emit('click') }) }
    BrowserWindow.getAllWindows()[0]!.isFocused = () => false
  })
  await begin(s.page, s.app, s.repo)
  const told = () => s.app.evaluate(() => (globalThis as any).told.map((n: any) => [n.title, n.body]))
  for (let i = 0; i < 100 && (await told()).length < 2; i++) await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(await told(), [['Uma tarefa precisa de você', 'Task a'], ['A execução terminou', '0 de 1 tarefas passaram.']])
  await s.app.evaluate(() => (globalThis as any).told[0].click())
  await s.page.getByRole('heading', { name: 'O que aconteceu' }).waitFor()
})

test('programs are searched where the terminal finds them, and Node of the app comes last', { skip: process.platform === 'win32' ? 'has no login shell' : false }, async (t) => {
  const p = project(t, {})
  const shell = join(p.fake, 'shell')
  const { PATH, SHELL } = process.env
  t.after(() => { Object.assign(process.env, { PATH, SHELL }) })
  process.env.PATH = '/usr/bin:/bin'
  for (const [script, first] of [['PATH=/from/the/terminal:/usr/bin; echo welcome; eval "$2"', '/from/the/terminal'], ['exit 1', '/usr/bin']]) {
    writeFileSync(shell, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    process.env.SHELL = shell
    const found = (await findPrograms('/inside/the/app')).split(':')
    assert.deepEqual([found[0], found.at(-1), new Set(found).size], [first, '/inside/the/app', found.length])
  }
})

test('opened from an icon, it starts, listens on no port and closes in order', { ...LIMIT, skip: process.platform === 'win32' ? 'uses lsof' : false }, async (t) => {
  const p = project(t, { a: {} })
  // What a program gets when it is opened from the Dock: no PATH from the terminal and no debugging port.
  const child = spawn(program, args, { env: { ...environment(p), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }, stdio: 'ignore', detached: true })
  t.after(() => { try { process.kill(-child.pid!, 'SIGKILL') } catch { /* already closed */ } })
  await until(() => existsSync(join(p.repo, '..', 'data', 'settings.json')), 20_000) // the page saves its language when it is ready
  const pids = execFileSync('ps', ['-A', '-o', 'pid=,pgid='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().split(/\s+/)).filter(([, g]) => g === String(child.pid)).map(([pid]) => pid)
  assert.ok(pids.length > 1, 'the helpers of the window are checked too')
  let open = ''
  try { open = execFileSync('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', pids.join(',')], { encoding: 'utf8' }) } catch { /* lsof fails when there is nothing to list */ }
  assert.equal(open, '')
  process.kill(child.pid!, 'SIGTERM')
  await until(() => child.exitCode !== null || child.signalCode !== null)
  assert.equal(child.exitCode, 0, 'it closes in order')
  const node = join(p.repo, '..', 'data', 'bin', 'node')
  assert.match(execFileSync(node, ['-p', 'process.versions.node'], { encoding: 'utf8' }), /^24\./)
})
