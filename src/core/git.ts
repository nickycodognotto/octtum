import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, matchesGlob, relative, resolve } from 'node:path'
import { exec } from './exec.ts'

export async function tryGit(cwd: string, ...args: string[]) {
  let stdout = ''
  const result = await exec('git', args, { cwd, onStdout: (chunk) => { stdout += chunk } })
  return { ok: result.code === 0, stdout, output: result.output.trim() }
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await tryGit(cwd, ...args)
  if (!result.ok) throw new Error(`git ${args[0]} failed: ${result.output}`)
  return result.stdout.trim()
}

export async function repoRoot(cwd: string): Promise<string | undefined> {
  const result = await tryGit(cwd, 'rev-parse', '--show-toplevel')
  return result.ok ? realPath(resolve(result.stdout.trim())) : undefined
}

/** Windows can call one folder by two names (`RUNNER~1`). Only the native call always gives the same one. */
export const realPath = (path: string) => realpathSync.native(path)

/** Paths relative to the repository, with `/`. Files outside of it are left out. */
export const inRepo = (repo: string, files: string[]) => files.map((f) => relative(realPath(repo), realPath(f)).replaceAll('\\', '/')).filter((f) => !f.startsWith('..') && !isAbsolute(f))

/** On a Mac without the developer tools, "git" exists but only offers to install them. */
export async function hasGit(): Promise<boolean> {
  try { return (await tryGit(homedir(), '--version')).ok } catch { return false }
}

export const isDirty = async (cwd: string) => (await git(cwd, 'status', '--porcelain')) !== ''
export const head = (cwd: string) => git(cwd, 'rev-parse', 'HEAD')

/** Ignores Octtum's folders for this clone only, without touching the user's .gitignore. */
export async function ignoreLocally(repo: string) {
  const common = await git(repo, 'rev-parse', '--git-common-dir')
  const file = join(isAbsolute(common) ? common : join(repo, common), 'info', 'exclude')
  const current = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const missing = ['/.worktrees/', '/.octtum/runs/', '/.octtum/architect/', '/.octtum/spend.jsonl'].filter((line) => !current.split('\n').includes(line))
  if (!missing.length) return
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${current && !current.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`)
}

export async function identity(cwd: string): Promise<string[]> {
  const hasEmail = (await tryGit(cwd, 'config', 'user.email')).ok
  const base = ['-c', 'commit.gpgsign=false']
  return hasEmail ? base : [...base, '-c', 'user.name=Octtum', '-c', 'user.email=octtum@localhost']
}

export async function addWorktree(repo: string, path: string, branch: string, start: string) {
  if (existsSync(path)) return
  const exists = (await tryGit(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)).ok
  await git(repo, 'worktree', 'add', ...(exists ? [path, branch] : ['-b', branch, path, start]))
}

export const isAncestor = async (repo: string, old: string, recent: string) => (await tryGit(repo, 'merge-base', '--is-ancestor', old, recent)).ok

/** Returns an error description when the merge conflicts; the worktree is left without a pending merge. */
export async function mergeBranch(cwd: string, branch: string): Promise<string | undefined> {
  const result = await tryGit(cwd, ...(await identity(cwd)), 'merge', '--no-edit', '--no-verify', branch)
  if (result.ok) return
  await tryGit(cwd, 'merge', '--abort')
  return result.output
}

export async function commitAll(cwd: string, message: string) {
  await git(cwd, 'add', '-A')
  if ((await tryGit(cwd, 'diff', '--cached', '--quiet')).ok) return
  await git(cwd, ...(await identity(cwd)), 'commit', '--no-verify', '-m', message)
}

/** Takes new files from another commit and commits only them. What the person has staged or changed stays as it is. */
export async function commitFiles(repo: string, from: string, files: string[], message: string) {
  try {
    await git(repo, 'checkout', from, '--', ...files)
    await git(repo, ...(await identity(repo)), 'commit', '--no-verify', '--only', '-m', message, '--', ...files)
  } catch (error) {
    await tryGit(repo, 'rm', '--cached', '--quiet', '--ignore-unmatch', '--', ...files)
    for (const file of files) rmSync(join(repo, file), { force: true })
    throw error
  }
}

/** Makes an empty folder ready for agents, which start from a commit. */
export async function createRepo(folder: string) {
  if (!(await repoRoot(folder))) await git(folder, 'init', '-q', '-b', 'main')
  await git(folder, ...(await identity(folder)), 'commit', '--no-verify', '--allow-empty', '-m', 'Start')
}

/** Removes files from the branch before the agent starts. */
export async function hideFiles(cwd: string, paths: string[], names: string[]) {
  const all = (await git(cwd, 'ls-files', '-z')).split('\0').filter(Boolean)
  const hidden = all.filter((f) => names.includes(basename(f)) || paths.some((p) => f === p || f.startsWith(`${p}/`)))
  for (const file of hidden) rmSync(join(cwd, file), { force: true })
  await commitAll(cwd, 'base')
  // A commit without parents: the usual "git log" and "git show" do not lead back to the hidden files.
  const root = await git(cwd, ...(await identity(cwd)), 'commit-tree', 'HEAD^{tree}', '-m', 'base')
  await git(cwd, 'reset', '--hard', '--quiet', root)
}

/** Puts files from another commit in place for a check. discardChanges removes them again. */
export async function overlay(cwd: string, from: string, paths: string[]) {
  if (paths.length) await git(cwd, 'checkout', from, '--', ...paths)
}

/** Drops what test commands left behind. Only call it right after commitAll. */
export async function discardChanges(cwd: string) {
  await git(cwd, 'reset', '--hard', '--quiet')
  await git(cwd, 'clean', '-fdq')
}

export async function changedFiles(cwd: string, since: string): Promise<string[]> {
  const out = await git(cwd, 'diff', '--name-only', '--no-renames', '-z', since, 'HEAD')
  return out.split('\0').filter(Boolean)
}

export const matching = (files: string[], globs: string[]) => files.filter((f) => globs.some((g) => matchesGlob(f, g)))

export async function restoreFiles(cwd: string, from: string, files: string[]) {
  for (const file of files) {
    const existed = (await tryGit(cwd, 'cat-file', '-e', `${from}:${file}`)).ok
    if (existed) await git(cwd, 'checkout', from, '--', file)
    else rmSync(join(cwd, file), { force: true })
  }
  await commitAll(cwd, 'octtum: restore protected files')
}

const TEST_CONFIG = /(^|\/)((vite|vitest|jest|playwright|cypress|karma)\.config\.[^/]+|\.mocharc[^/]*|pytest\.ini|tox\.ini|conftest\.py|setup\.cfg|pyproject\.toml|Makefile)$/

/** Changed files that decide how tests run, which makes a passing criterion weaker evidence. */
export async function testSetupChanges(cwd: string, since: string, files: string[]): Promise<string[]> {
  const found = files.filter((f) => TEST_CONFIG.test(f))
  const scripts = async (ref: string, file: string) => {
    const result = await tryGit(cwd, 'show', `${ref}:${file}`)
    try { return JSON.stringify(JSON.parse(result.stdout).scripts ?? null) } catch { return result.stdout }
  }
  for (const file of files.filter((f) => /(^|\/)package\.json$/.test(f)))
    if ((await scripts(since, file)) !== (await scripts('HEAD', file))) found.push(file)
  return found
}
