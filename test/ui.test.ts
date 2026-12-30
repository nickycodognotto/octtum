import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { benchmark, estimate } from '../src/core/benchmark.ts'
import { loadConfig } from '../src/core/tasks.ts'
import { exportRecording } from '../src/server/recording.ts'
import { startServer } from '../src/server/server.ts'
import { wirePath, wiresTo, type Placed } from '../src/ui/around.ts'
import { aiOf, placeBlocks, placeTasks, viewOf } from '../src/ui/view.ts'
import { timeline } from '../src/ui/store.ts'
import { audit, chrome, openPage } from './browser.ts'
import { project, until } from './helpers.ts'

const needsChrome = { skip: chrome ? false : 'Chrome is not installed' }

test('an arrow never runs behind a task', () => {
  const at = placeTasks([{ id: 'end', dependsOn: ['mid', 'far'] }, { id: 'far', dependsOn: [] }, { id: 'near', dependsOn: [] }, { id: 'mid', dependsOn: ['near'] }])
  assert.deepEqual([at.get('near')!.x, at.get('mid')!.x, at.get('end')!.x], [0, 1, 2])
  assert.notEqual(at.get('mid')!.y, at.get('far')!.y)
  assert.equal(new Set([...at.values()].map((p) => `${p.x}/${p.y}`)).size, 4)
})

test('each chat says which AI works, and in which program', () => {
  const seen = (model?: string) => { const { name, detail } = aiOf(model); return `${name} / ${detail}` }
  assert.deepEqual([undefined, 'opus', 'claude-opus-5-6', 'claude-haiku-4-5-20251001', 'anthropic/claude-sonnet-5-6', 'openai/gpt-x', 'openrouter/google/gemini-y', 'ollama/coder:7b'].map(seen), [
    'Claude / Claude Code', 'Claude / Opus, Claude Code', 'Claude / Opus 5.6, Claude Code', 'Claude / Haiku 4.5, Claude Code',
    'Claude / Sonnet 5.6, OpenCode', 'GPT / gpt-x, OpenCode', 'Gemini / gemini-y, OpenCode', 'coder:7b / OpenCode'])
})

test('blocks of the canvas never touch, open or closed', () => {
  const tasks = [{ id: 'a', dependsOn: [] }, { id: 'b', dependsOn: ['a'] }, { id: 'c', dependsOn: ['a'] }, { id: 'd', dependsOn: ['b', 'c'] }]
  for (const open of [[], ['b'], ['b', 'c'], ['a', 'd']]) {
    const { at, start } = placeBlocks(tasks, new Set(open))
    const boxes = [...at.values(), { ...start, width: 72, height: 92 }]
    for (const [i, p] of boxes.entries()) for (const q of boxes.slice(i + 1)) assert.ok(p.x + p.width < q.x || q.x + q.width < p.x || p.y + p.height < q.y || q.y + q.height < p.y, `${open}`)
  }
})

test('the whole run is in view, and in a small window the open chat is', () => {
  const tasks = ['a', 'b', 'c', 'd', 'e'].map((id, i, all) => ({ id, dependsOn: i ? [all[i - 1]!] : [] }))
  const places = placeBlocks(tasks, new Set(['e']))
  const seen = (id: string, screen: { width: number; height: number }) => {
    const [v, b] = [viewOf(places, screen), places.at.get(id)!]
    return b.x * v.zoom + v.x >= 0 && (b.x + b.width) * v.zoom + v.x <= screen.width && b.y * v.zoom + v.y >= 0 && (b.y + b.height) * v.zoom + v.y <= screen.height
  }
  for (const { id } of tasks) assert.ok(seen(id, { width: 1400, height: 700 }), id)
  assert.ok(seen('e', { width: 640, height: 500 }))
  assert.ok(!seen('a', { width: 640, height: 500 }))
})

/** Tasks written as "c<a,b": c comes after a and b. */
const plan = (text: string) => text.split(' ').map((x) => ({ id: x.split('<')[0]!, dependsOn: x.split('<')[1]?.split(',') ?? [] }))
const alone = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, dependsOn: [] as string[] }))
const waysOf = (tasks: ReturnType<typeof plan>) => {
  const count: Record<string, number> = {}
  for (const { way } of placeBlocks(tasks, new Set()).at.values()) count[way ?? 'flow'] = (count[way ?? 'flow'] ?? 0) + 1
  return count
}

test('separate tasks go around the octopus, and from 13 on to its two sides', () => {
  assert.deepEqual(waysOf(alone(11)), { u: 4, r: 1, d: 5, l: 1 })
  assert.deepEqual(waysOf(alone(12)), { u: 5, r: 1, d: 5, l: 1 })
  assert.deepEqual(waysOf(alone(13)), { l: 7, r: 6 })
  assert.deepEqual(waysOf(alone(2)), { l: 1, r: 1 })
  // Everything is linked, so the order from left to right stays.
  assert.deepEqual(waysOf(plan('a b c d e<a,b,c,d')), { flow: 5 })
  assert.deepEqual(waysOf(alone(1)), { flow: 1 })
})

test('when all wait for one task, it stays with the octopus and the others go around it', () => {
  const stage = plan('base a<base b<base c<base d<base e<base f<base g<base h<base i<base j<base last<base,a,b,c,d')
  assert.deepEqual(waysOf(stage), { c: 1, u: 5, r: 1, d: 4, l: 1 })
  assert.deepEqual(waysOf(plan('base a<base b<base')), { c: 1, l: 1, r: 1 })
  assert.deepEqual(waysOf([{ id: 'base', dependsOn: [] }, ...alone(13).map((d) => ({ ...d, dependsOn: ['base'] }))]), { c: 1, l: 7, r: 6 })
  // A line of tasks, or two tasks that all the others wait for, still go from left to right.
  assert.deepEqual(waysOf(plan('a b<a c<b')), { flow: 3 })
  assert.deepEqual(waysOf(plan('a b c<a,b d<a,b')), { flow: 4 })
  const { at, start, base } = placeBlocks(stage, new Set(['base']))
  assert.equal(base, 'base')
  assert.ok(start.y + 92 < at.get('base')!.y && at.get('last')!.y < at.get('a')!.y)
  assert.deepEqual([wiresTo(stage.at(-1)!, base), wiresTo(stage[1]!, base)], [['a', 'b', 'c', 'd'], ['base']])
})

test('a sequence stays together and moves away from the octopus, the longest ones at the sides', () => {
  const { at } = placeBlocks(plan('a b c d e f g<a h<g i<b j<c,d'), new Set())
  assert.deepEqual(['a', 'g', 'h', 'b', 'i'].map((id) => at.get(id)!.way), ['r', 'r', 'r', 'l', 'l'])
  assert.ok(at.get('a')!.x < at.get('g')!.x && at.get('g')!.x < at.get('h')!.x && at.get('b')!.x > at.get('i')!.x)
  assert.equal(new Set(['c', 'd', 'j'].map((id) => at.get(id)!.way)).size, 1)
  assert.ok(Math.abs(at.get('j')!.y) > Math.abs(at.get('c')!.y))
})

test('the view stays still whichever tasks work together', () => {
  const stage = plan('z a<z b<z c<z d<z e<z f<z g<z h<z i<z j<z k<z,a,b,c,d')
  for (const [tasks, sets] of [[alone(12), ['t0 t5 t11', 't0 t1 t2', 't3 t9', 't7', '']], [stage, ['z', 'a e j', 'd f i', 'b h', 'g h k', 'k', '']]] as const) {
    const rooms = sets.map((ids) => placeBlocks([...tasks], new Set(ids.split(' ')), 3).room)
    for (const room of rooms) assert.deepEqual(room, rooms[0])
  }
  // Many tasks and agents do not make it slow.
  const from = performance.now()
  placeBlocks(alone(60), new Set(), 8)
  assert.ok(performance.now() - from < 1000)
})

test('around the octopus no block touches another, no wire runs behind one, and the view stays still', () => {
  const plans = [alone(2), alone(3), alone(4), alone(5), alone(11), alone(12), alone(13), alone(20),
    plan('a b c d e f g h i<a j<b k<c,d l<i'), plan('a b c d e f g h i j k l<a m<b n<c,d o<l p<l'), plan('a b<a c<a,b d e<d f<d g<e,f h i'), plan('a b<a c<a,b d e f g h i j k l m n'),
    plan('z a<z b<z'), plan('z a<z b<z c<z d<z e<z'), plan('z a<z b<z c<z d<z e<z f<z g<z h<z i<z j<z k<z,a,b,c,d'), [{ id: 'z', dependsOn: [] }, ...alone(14).map((d) => ({ ...d, dependsOn: ['z'] }))]]
  for (const tasks of plans) for (let i = -1; i < tasks.length; i++) {
    const open = new Set(i < 0 ? [] : tasks.slice(i, i + 3).map((d) => d.id))
    const { at, start, room, base } = placeBlocks(tasks, open, 3)
    const name = `${tasks.length} tasks, open: ${[...open]}`
    const boxes = [...at, ['octopus', { ...start, width: 72, height: 92 }] as const]
    for (const [n, [, p]] of boxes.entries()) for (const [, q] of boxes.slice(n + 1)) assert.ok(p.x + p.width < q.x || q.x + q.width < p.x || p.y + p.height < q.y || q.y + q.height < p.y, name)
    for (const d of tasks) for (const dep of d.dependsOn.length ? wiresTo(d, base) : [undefined]) {
      const path = wirePath(at.get(d.id) as Placed, dep ? at.get(dep) : undefined)
      const [x0, y0, x1, y1, ...c] = path.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number) as [number, number, number, number, ...number[]]
      const [ax, ay, bx, by, x2, y2] = c as [number, number, number, number, number, number]
      for (let k = 0; k <= 40; k++) {
        const [f, g] = [k / 40, 1 - k / 40]
        const curve = (p: number, q: number, r: number, s: number) => g ** 3 * p + 3 * g * g * f * q + 3 * g * f * f * r + f ** 3 * s
        for (const [x, y] of [[x0 + (x1 - x0) * f, y0 + (y1 - y0) * f], [curve(x1, ax, bx, x2), curve(y1, ay, by, y2)]] as const)
          for (const [id, b] of [...at, ...(dep ? [['octopus', { ...start, width: 72, height: 92 }] as const] : [])]) assert.ok(id === d.id || id === dep || x < b.x || x > b.x + b.width || y < b.y || y > b.y + b.height, `${name}: the wire of ${d.id} runs behind ${id}`)
      }
    }
    // Tasks that wait for each other never work at the same time.
    if (tasks.every((d) => !d.dependsOn.length)) assert.deepEqual(room, placeBlocks(tasks, new Set(), 3).room, name)
  }
})

test('a person adds something to a task at work, interrupts it and lets it go on, beside the canvas', needsChrome, async (t) => {
  const p = project(t, { a: { steps: [{ sleep: 60_000 }, { sleep: 60_000 }, { write: { 'a.txt': 'x' } }] } })
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const { page, problems } = await openPage(t)
  await page.goto(server.url)
  const run = await page.evaluate(async () => (await (await fetch('/api/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'tasks', folder: 'tasks', setup: {}, concurrency: 1 }) })).json()).run)
  await page.goto(`${new URL(server.url).origin}/#/run/${run}`)
  await until(() => p.calls('a').length === 1)
  await page.locator('.talk-block').click()
  const drawer = page.getByRole('complementary', { name: 'Detalhes da tarefa' })
  await drawer.getByLabel('Adicionar detalhes').fill('Use blue')
  await drawer.getByRole('button', { name: 'Enviar para o agente' }).click()
  await until(() => p.calls('a').length === 2)
  assert.ok(p.calls('a')[1]!.args.includes('--resume') && p.calls('a')[1]!.prompt.includes('Use blue'))
  await drawer.getByText('Você adicionou:').waitFor()
  assert.deepEqual(await audit(page), [])
  await drawer.getByRole('button', { name: 'Interromper' }).click()
  await drawer.getByText('Você interrompeu esta tarefa.').waitFor()
  await drawer.getByLabel(/Mensagem para o agente/).fill('Now green')
  await drawer.getByRole('button', { name: 'Continuar' }).click()
  await page.getByText('A tarefa passou.').waitFor({ timeout: 15000 })
  assert.ok(p.calls('a')[2]!.prompt.includes('Now green'))
  assert.deepEqual(problems, [])
})

test('the side bar opens by itself over the page when the mouse rests on it', needsChrome, async (t) => {
  const p = project(t, { a: {} })
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const { page } = await openPage(t)
  await page.goto(server.url)
  await page.getByRole('button', { name: 'Barra lateral' }).click()
  const width = (what: string) => page.locator(what).evaluate((e) => e.getBoundingClientRect().width)
  await page.mouse.move(700, 400)
  await page.waitForTimeout(100) // Two moves in one frame count as one, and then the mouse never left.
  assert.deepEqual([await width('.side'), await width('.sheet')], [62, 62])
  await page.mouse.move(30, 300)
  await page.waitForTimeout(150)
  assert.equal(await width('.sheet'), 62, 'passing over it is not enough')
  await page.waitForFunction(() => document.querySelector('.sheet')!.getBoundingClientRect().width === 232)
  assert.deepEqual([await width('.side'), await width('.sheet')], [62, 232], 'the page does not move')
  assert.deepEqual(await audit(page), [])
  await page.mouse.move(700, 400)
  await page.waitForTimeout(500)
  assert.equal(await width('.sheet'), 62)
})

test('the wires move while a task runs, stay solid when it passes and never vanish', needsChrome, async (t) => {
  const step = (file: string) => ({ steps: [{ sleep: 900, write: { [file]: 'x' } }] })
  const p = project(t, { a: step('a.txt'), b: { deps: ['a'], ...step('b.txt') }, c: { deps: ['b'], ...step('c.txt') } })
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const { page } = await openPage(t)
  await page.goto(server.url)
  const run = await page.evaluate(async () => (await (await fetch('/api/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'tasks', folder: 'tasks', setup: {}, concurrency: 1 }) })).json()).run)
  await page.goto(`${new URL(server.url).origin}/#/run/${run}`)
  await page.locator('.react-flow__edge.animated').first().waitFor({ state: 'attached' })
  await page.evaluate(() => {
    (globalThis as any).lost = 0
    const look = () => { if (document.querySelectorAll('.react-flow__edge').length < 3) (globalThis as any).lost++; requestAnimationFrame(look) }
    look()
  })
  await page.getByText('As 3 tarefas passaram.').waitFor({ timeout: 40_000 }) // Windows takes seconds to copy each project.
  await page.locator('a.block').first().click()
  await page.waitForTimeout(500)
  const wires = await page.locator('.react-flow__edge').evaluateAll((all) => all.map((e) => [e.classList.contains('animated'), (e.querySelector('.react-flow__edge-path') as SVGPathElement).style.strokeDasharray]))
  assert.deepEqual(wires, [[false, ''], [false, ''], [false, '']])
  assert.equal(await page.evaluate(() => (globalThis as any).lost), 0)
})

test('a merged run offers to delete the task files that the Architect wrote', needsChrome, async (t) => {
  const p = project(t, { a: {} })
  p.git('remote', 'add', 'origin', 'https://github.com/me/thing.git')
  mkdirSync(join(p.repo, '.octtum', 'architect'), { recursive: true })
  writeFileSync(join(p.repo, '.octtum', 'architect', 'chat.jsonl'), JSON.stringify({ who: 'octtum', at: '', text: '', approved: 'tasks' }) + '\n')
  const engine = await p.create()
  const { id } = await engine.start()
  engine.close()
  writeFileSync(join(p.fake, 'pull.json'), JSON.stringify([{ sleep: 1500, result: 'TITLE: feat: a\n\n## O que muda\n- Agora existe a.' }]))
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const { page, problems } = await openPage(t)
  await page.goto(server.url)
  await page.goto(`${new URL(server.url).origin}/#/run/${id}`)
  await page.getByRole('button', { name: 'Abrir PR' }).click()
  await page.getByText('A IA está escrevendo').waitFor()
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'writing.png') })
  await until(() => p.calls('pull').length === 1)
  assert.equal(await page.getByLabel('Título').inputValue(), 'feat: a')
  assert.match(await page.getByLabel('Descrição').inputValue(), /Agora existe a/)
  await page.getByText('O GitHub CLI não está instalado').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Enviar e abrir o PR' }).count(), 0)
  await page.getByRole('button', { name: 'Terminar na página do GitHub' }).waitFor()
  assert.ok(await page.getByRole('checkbox', { name: 'Deixar os arquivos das tarefas de fora (tasks)' }).isChecked())
  assert.deepEqual(await audit(page), [])
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'pr.png') })
  await page.getByRole('button', { name: 'Cancelar' }).click()
  await page.getByRole('button', { name: 'Mesclar', exact: true }).click()
  const way = page.locator('.ways li', { hasText: 'Apagar os arquivos das tarefas' })
  await way.waitFor()
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'plans.png') })
  await way.getByRole('button').click()
  await way.waitFor({ state: 'detached' })
  assert.ok(!existsSync(join(p.repo, 'tasks', 'a.md')) && existsSync(join(p.repo, 'a.txt')))
  await page.getByRole('link', { name: 'Arquiteto' }).first().click()
  await page.getByText('tasks').first().waitFor()
  assert.equal(await page.getByRole('link', { name: 'Preparar a execução' }).count(), 0)
  await page.waitForLoadState('networkidle')
  assert.deepEqual(problems, [])
})

test('the options of the open project fold under its name, and stay that way', needsChrome, async (t) => {
  const p = project(t, {})
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const { page, problems } = await openPage(t)
  await page.goto(server.url)
  const name = page.locator('.side .current')
  const architect = page.locator('.side a[href="#/architect"]')
  await architect.waitFor()
  assert.equal(await name.getAttribute('aria-expanded'), 'true')
  await name.click()
  await architect.waitFor({ state: 'detached' })
  await page.reload()
  await name.waitFor()
  assert.deepEqual([await name.getAttribute('aria-expanded'), await architect.count()], ['false', 0])
  assert.deepEqual(await audit(page), [])
  await name.press('Enter')
  await architect.waitFor()
  assert.deepEqual(problems, [])
})

test('the benchmark says what each run used, what weighed in it and how two runs compare', needsChrome, async (t) => {
  const p = project(t, { a: {}, b: { checks: ['test -f b.txt && test -f more.txt'], steps: [{ write: { 'b.txt': 'x' } }, { write: { 'b.txt': 'x', 'more.txt': 'x' } }] } }, { config: 'reviewer: { model: opus }\n' })
  const run = async () => { const engine = await p.create(); const { id } = await engine.start(); engine.close(); return id }
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const { page, problems } = await openPage(t)
  await page.goto(server.url)
  const at = (hash: string) => page.goto(`${new URL(server.url).origin}/${hash}`)
  await at('#/benchmark')
  await page.getByText('Ainda não há o que medir').waitFor()
  const first = await run()
  mkdirSync(join(p.repo, '.octtum'), { recursive: true })
  const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }
  writeFileSync(join(p.repo, '.octtum', 'spend.jsonl'), [{ at: '2026-01-01T00:00:00Z', part: 'architect', folder: 'tasks', usage, ms: 60_000, costUsd: 3 }, { at: '2026-01-01T00:01:00Z', part: 'plan', folder: 'tasks', tasks: ['a', 'b'] }, { at: '2026-01-01T00:02:00Z', part: 'pull', run: first, usage, ms: 1000, costUsd: 0.5 }].map((x) => JSON.stringify(x) + '\n').join(''))
  const second = await run()
  const { runs } = benchmark(p.repo)
  assert.deepEqual(runs.map((r) => r.id), [second, first])
  const stages = (i: number) => [...new Set(runs[i]!.parts.map((x) => x.stage))].sort()
  assert.deepEqual([stages(0), stages(1)], [['make', 'review'], ['architect', 'fix', 'make', 'pull', 'review']], 'a plan belongs to the first run of its tasks')
  assert.equal(estimate(p.repo, 2, loadConfig(p.repo))!.based, 4)
  await page.reload()
  await page.getByText('A conversa com o Arquiteto não foi medida').waitFor()
  await page.locator(`a[href="#/benchmark/${first}"]`).click()
  await page.getByText('Planejar com o Arquiteto').waitFor()
  await page.getByText('Texto do PR').waitFor()
  await page.getByLabel('Comparar com').first().selectOption(second)
  await page.getByText('Custo por tarefa').waitFor()
  assert.deepEqual(await audit(page), [])
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'bench.png'), fullPage: true })
  await at('#/new?folder=tasks&step=3')
  await page.getByText(/4 tarefas já feitas neste projeto/).waitFor()
  assert.deepEqual(problems, [])
})

test('in the chat, one click says which tests run at the end', needsChrome, async (t) => {
  const p = project(t, {}, { files: { 'all.sh': 'true' } })
  const task = '---\nid: a\ntitle: Tarefa a\nacceptance:\n  - name: testes\n    command: sh tests/a.sh\n    proves: [O arquivo a existe.]\nprotected: [tests/a.sh]\n---\nCrie a.\n'
  writeFileSync(join(p.fake, 'architect.json'), JSON.stringify([{ write: { 'tasks/a.md': task, 'tests/a.sh': 'test -f a.txt', 'tasks/README.md': '---\nall_tests: sh all.sh\n---\nNada ficou de fora.' }, result: 'Uma tarefa.' }]))
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const { page, problems } = await openPage(t)
  await page.goto(server.url)
  await page.goto(`${new URL(server.url).origin}/#/architect`)
  await page.getByLabel('Mensagem', { exact: true }).fill('Quero a')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  const yes = page.getByRole('button', { name: /Sim, todos os testes/ })
  await yes.waitFor()
  assert.ok(await page.getByRole('button', { name: 'Conferir os testes' }).isDisabled())
  assert.deepEqual(await audit(page), [])
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'ask.png') })
  await yes.click()
  await page.getByText('No final, rodam todos os testes do projeto').waitFor()
  await page.getByRole('button', { name: 'Conferir os testes' }).click()
  await page.getByRole('button', { name: 'Aprovar o plano' }).click()
  await page.getByRole('button', { name: 'Continuar' }).click()
  await page.getByText('Ao juntar o trabalho, rodam também').waitFor()
  await page.getByText('Ainda não há previsão').waitFor()
  assert.deepEqual(problems, [])
})

test('the buttons beside each other keep their distance while the plan is checked', needsChrome, async (t) => {
  const p = project(t, {})
  const task = '---\nid: a\ntitle: Task a\nacceptance:\n  - name: tests\n    command: sh tests/a.sh\n    proves: ["It works."]\nprotected: [tests/a.sh]\n---\nDo it.\n'
  writeFileSync(join(p.fake, 'architect.json'), JSON.stringify([{ write: { 'tasks/a.md': task, 'tests/a.sh': 'sleep 4; false' }, result: 'One task.' }, { sleep: 3000, result: 'Fine' }]))
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const { page, problems } = await openPage(t)
  await page.goto(server.url)
  await page.goto(`${new URL(server.url).origin}/#/architect`)
  await page.getByLabel('Mensagem', { exact: true }).fill('First idea')
  await page.getByRole('button', { name: 'Enviar' }).click()
  await page.getByRole('button', { name: 'Conferir os testes' }).click()
  const [left, right] = await Promise.all(['Conferindo…', 'Parar'].map((name) => page.locator('.approval').getByRole('button', { name }).boundingBox()))
  assert.equal(Math.round(right!.x - left!.x - left!.width), 10)
  await page.locator('.approval .clock').getByText(/^\d+ s$/).waitFor()
  assert.deepEqual(await audit(page), [])
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'checking.png') })
  await page.getByRole('button', { name: 'Aprovar o plano' }).waitFor()
  await page.getByLabel('Mensagem', { exact: true }).fill('And now this')
  await page.getByRole('button', { name: 'Enviar' }).click()
  await page.locator('.thinking .clock').getByText('1 s').waitFor()
  if (process.env.OCTTUM_SHOTS) await page.screenshot({ path: join(process.env.OCTTUM_SHOTS, 'thinking2.png') })
  assert.deepEqual(problems, [])
})

test('the conversation and the plan scroll apart, and a message goes to the top while the octopus thinks beside it', needsChrome, async (t) => {
  const p = project(t, {})
  const long = Array.from({ length: 80 }, (_, i) => `Line ${i}`).join('\n')
  writeFileSync(join(p.fake, 'architect.json'), JSON.stringify([{ result: `${long}\nOPTION: One\nOPTION: Two\nOPTION: Three` }, { sleep: 1500, result: 'Fine' }]))
  const server = await startServer({ folder: p.repo })
  t.after(() => server.close())
  const { page, problems } = await openPage(t)
  await page.goto(server.url)
  await page.goto(`${new URL(server.url).origin}/#/architect`)
  await page.getByLabel('Mensagem', { exact: true }).fill('First idea')
  await page.getByRole('button', { name: 'Enviar' }).click()
  await page.getByRole('group', { name: 'Escolha uma resposta' }).getByRole('button').nth(2).waitFor()
  assert.deepEqual(await audit(page), [])
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, 'the page itself does not scroll')
  assert.equal(await page.getByPlaceholder('Ou escreva a sua resposta').count(), 1)
  await page.getByRole('button', { name: 'Two' }).click()
  await page.locator('.thinking').waitFor()
  assert.equal(await page.locator('.octopus').count(), 1)
  const [top, message] = await page.evaluate(() => [document.querySelector('.flow')!.getBoundingClientRect().top, document.querySelector('.turn li')!.getBoundingClientRect().top])
  assert.ok(Math.abs(top! - message!) < 3, `${top} ${message}`)
  await page.getByText('Fine').waitFor()
  assert.deepEqual(problems, [])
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
  await page.getByRole('heading', { level: 1 }).waitFor()
  await check('start')
  await page.getByRole('link', { name: 'Nova execução' }).press('Enter')
  await page.getByRole('radio', { name: /tasks/ }).press('Space')
  await check('step 1')
  await page.getByRole('button', { name: 'Continuar' }).press('Enter')
  await page.getByLabel('Modelo que faz o trabalho').waitFor()
  await page.getByRole('radio', { name: /Recomendada/, checked: true }).waitFor()
  await page.getByText('2 agentes, Sonnet').waitFor()
  await check('step 2')
  await page.getByRole('button', { name: 'Continuar' }).press('Enter')
  await page.getByRole('button', { name: 'Começar', exact: true }).waitFor()
  await check('step 3')
  await page.getByRole('button', { name: 'Começar', exact: true }).press('Enter')
  await page.getByText('Precisa de você: 1').first().waitFor({ timeout: 15000 })
  await page.getByText('O agente tentou 3 vezes e isto ainda falha: check 1.').waitFor()
  assert.match(await page.title(), /^\(1\) Precisa de você/)
  await check('monitor')
  await page.reload()
  await page.getByText('Precisa de você: 1').first().waitFor()
  await page.getByRole('button', { name: 'Switch to English' }).click()
  await page.getByText('Needs you: 1').first().waitFor()
  await page.getByRole('link', { name: /See what happened/ }).click()
  const drawer = page.getByRole('complementary', { name: 'Details of the task' })
  await drawer.getByLabel(/Message to the agent/).fill('write count.txt')
  assert.equal(await page.evaluate(() => document.activeElement?.closest('.drawer') !== null), true, 'the focus follows')
  await check('drawer')
  await page.getByRole('button', { name: 'Try again' }).click()
  await page.getByText('Passed', { exact: true }).first().waitFor({ timeout: 15000 })
  await page.getByText('All 3 tasks passed.').waitFor({ timeout: 15000 })
  await drawer.getByText(/^octtum\//).waitFor()
  await check('task that passed')
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'detached' })
  await page.getByRole('table').getByRole('link', { name: 'Task cli' }).click()
  await page.getByRole('button', { name: 'Merge only this task into main' }).waitFor()
  await check('page of a task')
  await page.getByRole('link', { name: 'Run', exact: true }).click()
  await page.getByRole('region', { name: 'What now?' }).getByRole('button', { name: 'Merge', exact: true }).click()
  await page.getByText('This work is in main.').waitFor({ timeout: 15000 })
  await check('merged')
  assert.deepEqual(['slug', 'count', 'cli'].map((id) => existsSync(join(p.repo, `${id}.txt`))), [true, true, true])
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
    await page.getByText('Precisa de você: 1').first().waitFor({ timeout: 15000 })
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
