// Installs the version of dist/installers.noindex, offers it the one of dist/next.noindex and checks that it replaces itself and opens again.
// It installs Octtum for real, so it only runs on a machine made for tests. See .github/workflows/test.yml.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, createReadStream, existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { chromium, type Browser } from 'playwright-core'

if (!process.env.CI) throw new Error('This installs Octtum on the computer. It only runs on CI.')
const windows = process.platform === 'win32'
const [now, next] = ['installers', 'next'].map((f) => join(import.meta.dirname, '..', 'dist', `${f}.noindex`)) as [string, string]
const place = mkdtempSync(join(tmpdir(), 'octtum-update-'))
const file = windows ? 'Octtum-win-x64.exe' : 'Octtum-linux-x86_64.AppImage'
const wait = async (what: string, check: () => boolean, ms = 120_000) => {
  for (const end = Date.now() + ms; !check(); await new Promise((r) => setTimeout(r, 500))) if (Date.now() > end) throw new Error(`Timed out: ${what}`)
  console.log(`ok: ${what}`)
}

const asked: string[] = []
const server = createServer((request, reply) => {
  const name = basename(new URL(request.url!, 'http://x').pathname)
  asked.push(name)
  const path = join(next, name)
  if (!existsSync(path)) return void reply.writeHead(404).end()
  reply.writeHead(200, { 'content-length': statSync(path).size })
  createReadStream(path).pipe(reply)
}).listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))

let program = join(place, 'Octtum.AppImage')
if (windows) {
  execFileSync(join(now, file), ['/S'], { timeout: 180_000 })
  const found = execFileSync('powershell', ['-NoProfile', '-Command', "(Get-ChildItem $env:LOCALAPPDATA\\Programs -Recurse -Filter Octtum.exe | Select-Object -First 1).FullName"], { encoding: 'utf8' }).trim()
  assert.ok(found, 'installed')
  program = found
} else {
  copyFileSync(join(now, file), program)
  chmodSync(program, 0o755)
}
const sum = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
const version = () => { try { return execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${program}').VersionInfo.ProductVersion`], { encoding: 'utf8' }).trim() } catch { return '' } }
const running = () => execFileSync('tasklist', ['/FI', 'IMAGENAME eq Octtum.exe'], { encoding: 'utf8' }).includes('Octtum.exe')

const env = { ...process.env, OCTTUM_DATA_DIR: join(place, 'data'), OCTTUM_UPDATES: `http://127.0.0.1:${(server.address() as AddressInfo).port}` } as Record<string, string>
// Opened as a person would, without the debugger of the usual tests, which does not let the app close.
const app = spawn(program, ['--remote-debugging-port=9333', ...(windows ? [] : ['--no-sandbox'])], { env, stdio: 'ignore' })
let closed = false
app.on('exit', () => { closed = true })
let browser: Browser | undefined
for (let i = 0; !browser; i++) {
  await new Promise((r) => setTimeout(r, 500))
  browser = await chromium.connectOverCDP('http://127.0.0.1:9333').catch((error) => { if (i > 100) throw error; return undefined })
}
const context = browser.contexts()[0]!
const page = context.pages()[0] ?? await context.waitForEvent('page')
const button = page.getByRole('complementary').getByRole('button', { name: /Restart and update|Reiniciar e atualizar/ })
await button.waitFor({ timeout: 120_000 })
assert.match(await page.locator('.update').innerText(), /99\.0\.0/)
console.log('ok: downloaded and offered')
const before = asked.length
await button.click().catch(() => {}) // The window may be gone before the answer.
await wait('the old version closed', () => closed)
if (windows) {
  await wait('the new version is installed', () => version().startsWith('99.0.0'))
  await wait('it opened again', running)
  execFileSync('taskkill', ['/IM', 'Octtum.exe', '/F', '/T'])
} else {
  await wait('the file is the new version', () => sum(program) === sum(join(next, file)))
  await wait('it opened again and looked for a newer one', () => asked.length > before)
  try { execFileSync('pkill', ['-f', 'Octtum']) } catch { /* already gone */ }
}
console.log('The installed app replaced itself.')
process.exit(0)
