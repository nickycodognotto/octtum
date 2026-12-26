import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { exportRecording } from '../src/server/recording.ts'
import { startServer } from '../src/server/server.ts'
import { placeTasks } from '../src/ui/view.ts'
import { timeline } from '../src/ui/store.ts'
import { audit, chrome, openPage } from './browser.ts'
import { project } from './helpers.ts'

const needsChrome = { skip: chrome ? false : 'Chrome is not installed' }

test('an arrow never runs behind a task', () => {
  const at = placeTasks([{ id: 'end', dependsOn: ['mid', 'far'] }, { id: 'far', dependsOn: [] }, { id: 'near', dependsOn: [] }, { id: 'mid', dependsOn: ['near'] }])
  assert.deepEqual([at.get('near')!.x, at.get('mid')!.x, at.get('end')!.x], [0, 1, 2])
  assert.notEqual(at.get('mid')!.y, at.get('far')!.y)
  assert.equal(new Set([...at.values()].map((p) => `${p.x}/${p.y}`)).size, 4)
})

test('long waits are shortened and marked in a recording', () => {
  assert.deepEqual(timeline([0, 1000, 61_000, 62_000]), { at: [0, 1000, 5000, 6000], cuts: [{ at: 3000, skipped: 56_000 }], total: 6000 })
})

test('from the first page to a fixed task, with the keyboard and in both languages', needsChrome, async (t) => {
  const p = project(t, {
    slug: { steps: [{ sleep: 300, write: { 'slug.txt': 'x' } }] },
    count: { steps: [{ write: { 'no.txt': 'x' } }, { write: { 'no.txt': 'y' } }, { write: { 'no.txt': 'z' } }, { write: { 'count.txt': 'x' } }] },
    cli: { deps: ['slug', 'count'] },
  })
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const { page, problems } = await openPage(t)
  const check = async (screen: string) => assert.deepEqual(await audit(page), [], screen)
  await page.goto(server.url)
  assert.ok(!page.url().includes('token'), 'the token does not stay in the address')
  await page.getByRole('heading', { name: 'O que você quer fazer?' }).waitFor()
  await check('start')
  await page.getByRole('link', { name: 'Nova rodada' }).press('Enter')
  await page.getByRole('radio', { name: /tasks/ }).press('Space')
  await check('step 1')
  await page.getByRole('button', { name: 'Continuar' }).press('Enter')
  await page.getByLabel('Modelo que faz o trabalho').waitFor()
  await check('step 2')
  await page.getByRole('button', { name: 'Continuar' }).press('Enter')
  await page.getByRole('button', { name: 'Começar 3 execuções' }).waitFor()
  await check('step 3')
  await page.getByRole('button', { name: 'Começar 3 execuções' }).press('Enter')
  await page.getByRole('heading', { name: 'Precisa de você: 1' }).waitFor({ timeout: 15000 })
  await page.getByText('O agente tentou 3 vezes e isto ainda falha: check 1.').waitFor()
  assert.match(await page.title(), /^\(1\) Precisa de você/)
  await check('monitor')
  await page.reload()
  await page.getByRole('heading', { name: 'Precisa de você: 1' }).waitFor()
  await page.getByRole('button', { name: 'Switch to English' }).click()
  await page.getByRole('heading', { name: 'Needs you: 1' }).waitFor()
  await page.getByRole('link', { name: /See what happened/ }).click()
  await page.getByLabel(/Message to the agent/).fill('write count.txt')
  await check('task')
  await page.getByRole('button', { name: 'Try again' }).click()
  await page.getByText('Passed', { exact: true }).first().waitFor({ timeout: 15000 })
  await page.getByText('git merge').waitFor()
  await check('task that passed')
  await page.getByRole('link', { name: 'Progress' }).click()
  await page.getByText('All 3 tasks passed.').waitFor({ timeout: 15000 })
  assert.deepEqual(problems, [])
})

test('a recording plays from a static host and from disk, and asks for nothing else', needsChrome, async (t) => {
  const p = project(t, { a: { steps: [{ sleep: 300, write: { 'a.txt': 'x' } }] }, b: { deps: ['a'], checks: ['false'] } })
  const engine = await p.create()
  await engine.start()
  engine.close()
  const out = join(p.repo, '..', 'out')
  await exportRecording(p.repo, engine.log.run, out)
  const asked: string[] = []
  const host = createServer((req, res) => {
    asked.push(req.url!)
    const file = join(out, req.url === '/sub/' ? 'index.html' : req.url!.replace('/sub/', ''))
    if (!existsSync(file)) return void res.writeHead(404).end()
    res.writeHead(200, { 'content-type': file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(readFileSync(file))
  }).listen(0, '127.0.0.1')
  await new Promise((done) => host.once('listening', done))
  t.after(() => host.close())
  for (const url of [`http://127.0.0.1:${(host.address() as AddressInfo).port}/sub/`, pathToFileURL(join(out, 'index.html')).href]) {
    const { page, problems } = await openPage(t)
    const outside: string[] = []
    page.on('request', (r) => { if (!r.url().startsWith(url.replace(/index\.html$/, '')) && !r.url().startsWith('data:')) outside.push(r.url()) })
    await page.goto(url)
    await page.getByText('Gravação', { exact: true }).waitFor()
    await page.getByLabel('Velocidade').selectOption('32')
    await page.getByRole('button', { name: 'Reproduzir' }).click()
    await page.getByRole('heading', { name: 'Precisa de você: 1' }).waitFor({ timeout: 15000 })
    assert.deepEqual(await audit(page), [])
    for (const name of ['Parar', 'Pausar', 'Retomar']) assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, name)
    await page.getByRole('link', { name: /Ver o que aconteceu/ }).click()
    await page.getByRole('heading', { name: 'O que aconteceu' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Tentar de novo' }).count(), 0)
    assert.deepEqual(await audit(page), [])
    await page.getByRole('slider').press('Home')
    await page.getByText(/Na fila|Espera outra tarefa/).first().waitFor()
    assert.deepEqual([problems, outside], [[], []])
  }
  assert.deepEqual([...new Set(asked)].sort(), ['/sub/', '/sub/app.css', '/sub/app.js', '/sub/recording.js'])
})
