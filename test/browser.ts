import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { TestContext } from 'node:test'
import { chromium, type Page } from 'playwright-core'

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const CHROME = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']
export const chrome = CHROME.find((f) => existsSync(f))

export async function openPage(t: TestContext, options: { locale?: string; width?: number; height?: number } = {}) {
  const browser = await chromium.launch({ executablePath: chrome, headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ locale: options.locale ?? 'pt-BR', viewport: { width: options.width ?? 1280, height: options.height ?? 860 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
  return { page, context, problems }
}

/** Accessibility problems that axe rates serious or critical. */
export async function audit(page: Page): Promise<string[]> {
  // Evaluated through the debugger, so the page's own security policy stays as it is.
  await page.evaluate(AXE)
  return page.evaluate(async () => {
    const { violations } = await (globalThis as any).axe.run(document, { preload: false, runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })
    return violations.filter((v: any) => ['serious', 'critical'].includes(v.impact)).map((v: any) => `${v.id}: ${v.nodes.slice(0, 3).map((n: any) => n.html.slice(0, 140)).join(' | ')}`)
  })
}
