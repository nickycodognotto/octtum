import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exec } from './exec.ts'
import { addWorktree, git, identity, isAncestor, mergeBranch, tryGit } from './git.ts'
import { gh, GH, githubState, lastWords, QUIET } from './github.ts'
import type { RunState } from './state.ts'

/** What can be done with the work of a run that passed. */
export type Ending = {
  /** Titles of the tasks that passed, in the order of the run. */
  tasks: string[]
  total: number
  files: number
  /** Where the work goes: the branch the run started from, or a new one if there was none. */
  target: string
  isNew: boolean
  merged: boolean
  /** The branch that is open in the project folder. */
  current?: string
  remote?: { name: string; github: boolean; main: string; /** The branch that is sent. */ branch: string }
  pr?: string
  /** Folders of agents that still exist. */
  folders: number
  /** Folders with the task files of the Architect that are still in the branch and have nothing left to run. */
  plans: string[]
}
/** Something the person can solve. The interface shows it as it is. */
export class FinishError extends Error {
  problems: string[]
  constructor(message: string, problems: string[] = []) { super(message); this.problems = problems }
}

const saved = (repo: string, run: string) => join(repo, '.octtum', 'runs', run, 'finish.json')
type Note = { pr?: string; merged?: boolean }
const note = (repo: string, run: string): Note => { try { return JSON.parse(readFileSync(saved(repo, run), 'utf8')) } catch { return {} } }

const keep = (repo: string, run: string, more: Note) => writeFileSync(saved(repo, run), JSON.stringify({ ...note(repo, run), ...more }))
const refOf = async (repo: string, name: string) => ((await tryGit(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}`)).stdout.trim() || undefined)
const passed = (state: RunState) => state.definitions.filter((d) => state.tasks[d.id]!.status === 'verified')

/** The chosen tasks that passed, with everything they were built on. */
function chosen(state: RunState, only?: string) {
  const good = passed(state)
  if (!only) return good
  const ids = new Set([only])
  for (const id of ids) for (const dep of state.definitions.find((d) => d.id === id)?.dependsOn ?? []) ids.add(dep)
  if (!good.some((d) => d.id === only)) throw new FinishError('This task has not passed yet.')
  return state.definitions.filter((d) => ids.has(d.id))
}
/** A branch already has the work of the tasks it depends on, so only the last ones have to be joined. */
const tipsOf = (state: RunState, tasks: RunState['definitions']) => tasks.filter((d) => !tasks.some((o) => o.dependsOn.includes(d.id))).map((d) => state.tasks[d.id]!)

const targetOf = async (repo: string, state: RunState) => ((await refOf(repo, state.base)) ? { target: state.base, isNew: false } : { target: `octtum-${state.id}`, isNew: !(await refOf(repo, `octtum-${state.id}`)) })

async function remoteOf(repo: string, target: string, run: string): Promise<Ending['remote']> {
  const url = (await tryGit(repo, 'remote', 'get-url', 'origin')).stdout.trim()
  if (!url) return
  // Git can be told to go elsewhere than the address says, or to expand a short one, so both forms are read.
  const written = (await tryGit(repo, 'config', '--get', 'remote.origin.url')).stdout.trim()
  const hub = [url, written].map((x) => /github\.com[:/](.+?)(?:\.git)?\/?$/.exec(x)?.[1]).find(Boolean)
  const head = (await tryGit(repo, 'symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD')).stdout.trim().replace(/^origin\//, '')
  const known = async (name: string) => (await tryGit(repo, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${name}`)).ok
  const main = head || ((await known('main')) ? 'main' : (await known('master')) ? 'master' : 'main')
  // An address can carry a password, so only the name is shown.
  return { name: hub ?? 'origin', github: Boolean(hub), main, branch: target === main ? `octtum-${run}` : target }
}

const json = <T>(file: string): T | undefined => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined } }

/**
 * The task files of a commit that served their purpose. Only of folders that the Architect made: a person's own task files
 * are never touched. A plan with a task that has not passed in any run stays whole.
 */
async function spent(repo: string, sha: string): Promise<{ folder: string; files: string[] }[]> {
  const chat = join(repo, '.octtum', 'architect', 'chat.jsonl')
  if (!existsSync(chat)) return []
  const folders = new Set<string>()
  for (const line of readFileSync(chat, 'utf8').split('\n')) try { const { approved } = JSON.parse(line); if (typeof approved === 'string' && /^tasks(-\d+)?$/.test(approved)) folders.add(approved) } catch { /* cut by a crash */ }
  const runs = join(repo, '.octtum', 'runs')
  const done = new Set<string>()
  for (const run of existsSync(runs) ? readdirSync(runs) : []) for (const x of Object.values(json<RunState>(join(runs, run, 'state.json'))?.tasks ?? {})) if (x.status === 'verified' || x.status === 'cancelled') done.add(x.id)
  const out: { folder: string; files: string[] }[] = []
  for (const folder of folders) {
    const all = (await tryGit(repo, 'ls-tree', '-r', '--name-only', '-z', sha, '--', `${folder}/`)).stdout.split('\0')
    const files = all.filter((f) => /^[^/]+\/[^/]+\.md$/.test(f))
    const ids = await Promise.all(files.filter((f) => !/\/readme\.md$/i.test(f)).map(async (f) => /^id:\s*["']?([a-z0-9-]+)["']?\s*$/m.exec((await tryGit(repo, 'show', `${sha}:${f}`)).stdout)?.[1]))
    if (ids.length && ids.every((id) => id && done.has(id))) out.push({ folder, files })
  }
  return out
}

/** What a pull request of this run would bring: everything that the branch has and the main one does not. */
export type Work = { base: string; refs: string[]; plans: string[]; tasks: RunState['definitions'] }
export async function workOf(repo: string, state: RunState): Promise<Work> {
  const { target } = await targetOf(repo, state)
  const at = await refOf(repo, target)
  const remote = await remoteOf(repo, target, state.id)
  const main = remote && (await tryGit(repo, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${remote.main}`)).stdout.trim()
  const base = main || state.baseSha
  const tips: string[] = []
  for (const { branch } of tipsOf(state, passed(state))) if ((await refOf(repo, branch)) && !(at && (await isAncestor(repo, branch, at)))) tips.push(branch)
  const refs = [...(at ? [at] : []), ...tips]
  const runs = join(repo, '.octtum', 'runs')
  const tasks: Work['tasks'] = []
  for (const run of existsSync(runs) ? readdirSync(runs).sort() : []) {
    const other = run === state.id ? state : json<RunState>(join(runs, run, 'state.json'))
    if (!other || other.comparison) continue
    for (const d of passed(other)) {
      const { branch } = other.tasks[d.id]!
      if (!(await refOf(repo, branch)) || (await isAncestor(repo, branch, base))) continue
      if ((await Promise.all(refs.map((ref) => isAncestor(repo, branch, ref)))).some(Boolean)) tasks.push(d)
    }
  }
  return { base, refs, plans: at ? (await spent(repo, at)).map((p) => p.folder) : [], tasks }
}

/** The same commit plus one that takes the task files out. Works beside the project, whose files do not change here. */
async function withoutPlans(repo: string, sha: string): Promise<string> {
  const files = (await spent(repo, sha)).flatMap((p) => p.files)
  if (!files.length) return sha
  const place = mkdtempSync(join(tmpdir(), 'octtum-'))
  try {
    const step = async (...args: string[]) => {
      const { code, output } = await exec('git', args, { cwd: repo, env: { ...QUIET(), GIT_INDEX_FILE: join(place, 'index') } })
      if (code !== 0) throw new FinishError(`The task files could not be removed: ${output.trim().split('\n').at(-1)}`)
      return output.trim()
    }
    await step('read-tree', sha)
    await step('rm', '--cached', '--quiet', '--', ...files)
    return await git(repo, ...(await identity(repo)), 'commit-tree', await step('write-tree'), '-p', sha, '-m', 'Remove the task files of finished plans')
  } finally { rmSync(place, { recursive: true, force: true }) }
}

/** Takes the task files of finished plans out of the branch, in one commit. The tests they brought stay. */
export async function dropPlans(repo: string, state: RunState): Promise<void> {
  const { target } = await targetOf(repo, state)
  const before = await refOf(repo, target)
  const sha = before && (await withoutPlans(repo, before))
  if (!sha || sha === before) throw new FinishError('There are no task files to remove.')
  await advance(repo, target, sha)
}

export async function ending(repo: string, state: RunState): Promise<Ending> {
  const tasks = passed(state)
  const { target, isNew } = await targetOf(repo, state)
  const at = await refOf(repo, target)
  const tips = tipsOf(state, tasks)
  // Remembered too, because the branches of the tasks can be deleted later.
  const merged = Boolean(note(repo, state.id).merged) || Boolean(at && tips.length) && (await Promise.all(tips.map((x) => isAncestor(repo, x.branch, at!)))).every(Boolean)
  const files = new Set<string>()
  for (const { branch } of tips) for (const f of (await tryGit(repo, 'diff', '--name-only', '-z', state.baseSha, branch, '--')).stdout.split('\0')) if (f) files.add(f)
  const folders = Object.values(state.tasks).filter((x) => existsSync(join(repo, '.worktrees', state.id, x.branch.split('/').at(-1)!))).length
  return {
    tasks: tasks.map((d) => d.title), total: state.definitions.length, files: files.size, target, isNew, merged, folders, plans: (await spent(repo, at ?? state.baseSha)).map((p) => p.folder), pr: note(repo, state.id).pr,
    current: (await tryGit(repo, 'symbolic-ref', '--short', '-q', 'HEAD')).stdout.trim() || undefined, remote: await remoteOf(repo, target, state.id),
  }
}

const ALL_FAILED = 'The checks of each task pass, but the tests of the whole project do not. Nothing in your project was changed.'

/**
 * Joins the tasks in a throwaway copy and runs the checks of all of them there. Each task passed alone; together they
 * could still break one another. Nothing in the project changes before this ends well.
 */
async function together(repo: string, state: RunState, only: string | undefined, signal: AbortSignal, skipAll = false): Promise<{ sha: string; target: string; before?: string }> {
  const tasks = chosen(state, only)
  if (!tasks.length) throw new FinishError('No task of this run has passed yet.')
  const { target } = await targetOf(repo, state)
  const before = await refOf(repo, target)
  const tips = tipsOf(state, tasks)
  if (before && (await Promise.all(tips.map((x) => isAncestor(repo, x.branch, before)))).every(Boolean)) return { sha: before, target, before }
  const copy = join(repo, '.worktrees', `finish-${state.id}`)
  const branch = `octtum-joining-${state.id}`
  const drop = async () => {
    await tryGit(repo, 'worktree', 'remove', '--force', copy)
    rmSync(copy, { recursive: true, force: true })
    await tryGit(repo, 'worktree', 'prune')
    await tryGit(repo, 'branch', '-D', branch)
  }
  await drop() // left by a crash
  try {
    await addWorktree(repo, copy, branch, before ?? state.baseSha)
    for (const tip of tips) if (await mergeBranch(copy, tip.branch)) throw new FinishError(`"${tip.title}" changed the same lines as other work, so it could not be joined.`)
    const sha = await git(copy, 'rev-parse', 'HEAD')
    const run = (command: string, minutes: number) => exec(command, [], { cwd: copy, shell: true, signal, timeoutMs: minutes * 60_000, env: { ...process.env, OCTTUM_SLOT: '1' } })
    const { setup } = state.config
    if (setup) {
      const { code, output } = await run(setup, 15)
      if (!signal.aborted && code !== 0) throw new FinishError(`The setup command failed: ${output.trim().split('\n').at(-1)?.slice(0, 300) ?? ''}`)
    }
    const failed: string[] = []
    for (const task of tasks) for (const { name, command } of task.acceptance) {
      if (signal.aborted) break
      const { code, timedOut } = await run(command, task.verifyTimeoutMinutes)
      if (code !== 0 || timedOut) failed.push(`${task.title}: ${name}`)
    }
    if (signal.aborted) throw new FinishError('Stopped before anything was joined.')
    if (failed.length) throw new FinishError('Joined, the tasks no longer pass these checks. Nothing in your project was changed.', failed)
    const { allTests } = state.config
    if (allTests && !skipAll) {
      const { code, timedOut, output } = await run(allTests, 60)
      if (signal.aborted) throw new FinishError('Stopped before anything was joined.')
      if (code !== 0 || timedOut) throw new FinishError(ALL_FAILED, [allTests, ...output.trim().split('\n').slice(-12)])
    }
    return { sha, target, before }
  } finally { await drop() }
}

/** Moves a branch forward. Git refuses when that would lose a change of the person, and then nothing happens. */
async function advance(repo: string, target: string, sha: string) {
  const current = (await tryGit(repo, 'symbolic-ref', '--short', '-q', 'HEAD')).stdout.trim()
  const result = current === target ? await tryGit(repo, 'merge', '--ff-only', sha) : await tryGit(repo, 'fetch', '--quiet', '.', `${sha}:refs/heads/${target}`)
  if (result.ok) return
  if (/would be overwritten/.test(result.output)) throw new FinishError('You have changes that are not committed in files that this work also changes. Commit them first.')
  throw new FinishError(`The branch ${target} could not be updated: ${result.output.split('\n').at(-1)}`)
}

export async function merge(repo: string, state: RunState, only: string | undefined, signal: AbortSignal, skipAll = false): Promise<void> {
  const { sha, target, before } = await together(repo, state, only, signal, skipAll)
  if (sha !== before) await advance(repo, target, sha)
  if (!only) keep(repo, state.id, { merged: true })
}

/** Joining the same work twice gives another commit. What an earlier try left in the branch is used again, or goes on from there. */
async function again(repo: string, branch: string | undefined, sha: string): Promise<string> {
  const old = branch && (await refOf(repo, branch))
  if (!old || (await isAncestor(repo, old, sha))) return sha
  const tree = await git(repo, 'rev-parse', `${sha}^{tree}`)
  if ((await git(repo, 'rev-parse', `${old}^{tree}`)) === tree) return old
  return git(repo, ...(await identity(repo)), 'commit-tree', tree, '-p', old, '-p', sha, '-m', 'Update the work')
}

/** Sends the work and opens a pull request. From the main branch it goes in a new one, and the main one stays as it is. */
export async function pullRequest(repo: string, state: RunState, text: { title: string; body: string; plans?: boolean; /** Leave the last step to the page of GitHub. */ byHand?: boolean; /** The person saw that the tests of the whole project fail. */ skipAll?: boolean }, signal: AbortSignal): Promise<{ url?: string }> {
  const { target: goal } = await targetOf(repo, state)
  const direct = !text.byHand && Boolean((await remoteOf(repo, goal, state.id))?.github)
  // Asked before anything is sent.
  if (direct && ['missing', 'out'].includes((await githubState()).state)) throw new FinishError('Connect GitHub first.')
  const { sha: joined, target, before } = await together(repo, state, undefined, signal, text.skipAll)
  const remote = await remoteOf(repo, target, state.id)
  if (!remote) throw new FinishError('This project has no "origin" to send the work to.')
  const sha = await again(repo, remote.branch === target ? undefined : remote.branch, text.plans ? joined : await withoutPlans(repo, joined))
  if (remote.branch === target && sha !== before) {
    await advance(repo, target, sha)
    keep(repo, state.id, { merged: true })
  }
  else if (remote.branch !== target) await advance(repo, remote.branch, sha)
  const push = await exec('git', [...(direct ? ['-c', `credential.https://github.com.helper=!'${GH().replaceAll('\\', '/')}' auth git-credential`] : []), 'push', 'origin', `${sha}:refs/heads/${remote.branch}`], { cwd: repo, env: QUIET(), signal, timeoutMs: 10 * 60_000 })
  if (push.code !== 0) throw new FinishError(`The branch could not be sent: ${push.output.trim().split('\n').slice(-3).join(' ').slice(0, 400)}`)
  if (!remote.github) return {}
  const page = `https://github.com/${remote.name}/compare/${encodeURIComponent(remote.main)}...${encodeURIComponent(remote.branch)}?expand=1&title=${encodeURIComponent(text.title)}&body=${encodeURIComponent(text.body.slice(0, 4000))}`
  if (!direct) return { url: page }
  const open = () => gh(['pr', 'create', '--base', remote.main, '--head', remote.branch, '--title', text.title, '--body', text.body], repo, signal)
  // When there is one already, gh names it.
  const found = (output: string) => /https:\/\/github\.com\/\S+\/pull\/\d+/.exec(output)?.[0]
  let made = await open()
  // GitHub can take a moment to know a branch that has just arrived.
  if (!found(made.output) && !signal.aborted) {
    await new Promise((r) => setTimeout(r, 3000))
    made = await open()
  }
  const pr = found(made.output)
  if (!pr) throw new FinishError(`The branch was sent, but GitHub did not open the pull request: ${lastWords(made.output)}`)
  keep(repo, state.id, { pr })
  return { url: pr }
}
