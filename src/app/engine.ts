import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A Mac makes the installer of both kinds of Mac, but npm only installs the engine of its own kind. This gets the other. */
const root = join(import.meta.dirname, '..', '..')
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages
for (const arch of process.platform === 'darwin' ? ['arm64', 'x64'] : []) {
  const name = `opencode-darwin-${arch}`
  const { version, integrity } = lock[`node_modules/${name}`]
  const folder = join(root, 'node_modules', name)
  if (existsSync(join(folder, 'package.json')) && JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version === version) continue
  const temporary = mkdtempSync(join(tmpdir(), 'octtum-engine-'))
  try {
    const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', `${name}@${version}`, '--json', '--ignore-scripts'], { cwd: temporary, encoding: 'utf8' }))
    const file = join(temporary, filename)
    if (`sha512-${createHash('sha512').update(readFileSync(file)).digest('base64')}` !== integrity) throw new Error(`${name} is not the file that package-lock.json expects`)
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(folder, { recursive: true })
    execFileSync('tar', ['-xzf', file, '-C', folder, '--strip-components=1'])
  } finally { rmSync(temporary, { recursive: true, force: true }) }
}
