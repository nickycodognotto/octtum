import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { exec } from '../core/exec.ts'

const MARK = '__octtum_path__'

/** Folders where git, Claude Code and Node are usually installed. */
function usual(): string[] {
  const home = homedir()
  if (process.platform === 'win32') return [join(home, '.local', 'bin'), join(process.env.APPDATA ?? home, 'npm'), join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'cmd'), join(process.env.ProgramFiles ?? 'C:\\Program Files', 'nodejs')]
  const nvm = join(home, '.nvm', 'versions', 'node')
  const versions = existsSync(nvm) ? readdirSync(nvm).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((v) => join(nvm, v, 'bin')) : []
  return [join(home, '.local', 'bin'), join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin', '/home/linuxbrew/.linuxbrew/bin', join(home, '.npm-global', 'bin'), join(home, '.volta', 'bin'), join(home, '.bun', 'bin'), ...versions]
}

/** What the person's terminal would use. A shell that takes too long or fails is ignored. */
async function fromShell(): Promise<string[]> {
  if (process.platform === 'win32') return []
  try {
    const { output } = await exec(process.env.SHELL || '/bin/sh', ['-ilc', `printf '\\n${MARK}%s\\n' "$PATH"`], { cwd: homedir(), timeoutMs: 4000 })
    return new RegExp(`^${MARK}(.+)$`, 'm').exec(output)?.[1]?.trim().split(delimiter) ?? []
  } catch { return [] }
}

/** Programs opened from an icon do not get the terminal's PATH, so it is put together again. */
export async function findPrograms(fallback: string): Promise<string> {
  const all = [...(await fromShell()), ...(process.env.PATH ?? '').split(delimiter), ...usual().filter((d) => existsSync(d)), fallback]
  return [...new Set(all.filter(Boolean))].join(delimiter)
}

/** The app carries Node inside. It goes last in the PATH, for computers that do not have Node. */
export function writeNode(folder: string) {
  mkdirSync(folder, { recursive: true })
  const quoted = process.execPath.replaceAll('\\', '/').replaceAll("'", `'\\''`)
  writeFileSync(join(folder, 'node'), `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '${quoted}' "$@"\n`)
  chmodSync(join(folder, 'node'), 0o755)
  if (process.platform === 'win32') writeFileSync(join(folder, 'node.cmd'), `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${process.execPath}" %*\r\n`)
}
