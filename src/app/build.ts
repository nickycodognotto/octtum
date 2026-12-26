import { build, type BuildOptions } from 'esbuild'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bundle, page } from '../server/bundle.ts'

/** Writes dist/app: everything the window needs, already bundled. */
const root = join(import.meta.dirname, '..', '..')
const out = join(root, 'dist', 'app')
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
// The YAML reader is CommonJS and asks for a built-in module of Node.
const REQUIRE = "import { createRequire as octtumRequire } from 'node:module'; const require = octtumRequire(import.meta.url);"
const common: BuildOptions = { bundle: true, platform: 'node', target: 'node24', external: ['electron'], logLevel: 'error' }
const [{ js, css }] = await Promise.all([
  bundle(),
  build({ ...common, entryPoints: [join(import.meta.dirname, 'main.ts')], outfile: join(out, 'main.mjs'), format: 'esm', banner: { js: REQUIRE } }),
  build({ ...common, entryPoints: [join(import.meta.dirname, 'preload.ts')], outfile: join(out, 'preload.cjs'), format: 'cjs' }),
])
writeFileSync(join(out, 'index.html'), page())
writeFileSync(join(out, 'app.js'), js)
writeFileSync(join(out, 'app.css'), css)
copyFileSync(join(root, 'assets', 'icon', 'octtum.png'), join(out, 'icon.png'))
