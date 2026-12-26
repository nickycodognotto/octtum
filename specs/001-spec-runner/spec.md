# 001 - Spec runner

Status: Approved (2026-12-25) · Depends on: nothing

## Goal
`cadenza run <folder>` executes every task file in a folder with Claude Code, in parallel, and reports
which ones are **verified** and which need a human.

## User stories
1. I put several task files in my repository, start one command and come back to reviewable branches.
2. I trust "verified" because commands proved it, not because the agent said so.
3. When something is stuck I see which task, why, and where to look.

## Task file
Markdown with YAML front matter. The body is the description given to the agent.

```yaml
---
id: 003-export-csv          # unique, [a-z0-9-]
title: Export orders as CSV
depends_on: [001-orders]    # optional
acceptance:                 # at least one
  - name: exports a header row
    command: npm test -- export
protected:                  # optional globs the agent must not change
  - tests/acceptance/**
timeout_minutes: 20         # optional, agent time per attempt, default 20
verify_timeout_minutes: 5   # optional, per acceptance command, default 5
---
```

Project settings live in `.cadenza/config.yaml`: `concurrency` (default 3), `setup` (command run in each
new worktree, e.g. `npm ci`), `base` (branch, default the current one) and the harness configuration
(see 002): `model`, `permission_mode` (default `acceptEdits`), `allowed_tools` (default: file reading and
editing, plus `Bash` limited to the acceptance and setup commands) and `protected` globs for every task.

## Behaviour
- **Validate first.** Missing fields, duplicate ids, unknown or cyclic dependencies stop the run before any
  agent starts. So does a missing or logged-out `claude`, or a folder that is not a git repository.
  Uncommitted changes produce a warning, because worktrees only contain committed files.
  `cadenza check <folder>` does only this.
- **Baseline.** Before the agent starts, run the acceptance commands in the fresh worktree. If all pass,
  the criteria prove nothing: the task becomes `needs_human` ("already passes") and uses no quota.
- **Order.** A task starts when all its dependencies are verified and a concurrency slot is free. If a
  dependency ends otherwise, the dependent task is `blocked`.
- **Isolation.** One worktree per task in `.worktrees/<run>/<id>`, branch `cadenza/<run>/<id>`, created from
  `base` plus the branches of its direct dependencies. A merge conflict or a failing `setup` means
  `needs_human`. Each slot gets a `CADENZA_SLOT` number (1..concurrency) so that projects can pick
  different ports or databases. `.worktrees/` and `.cadenza/runs/` are ignored through `.git/info/exclude`,
  without editing the user's files.
- **Runner.** `claude -p --output-format stream-json --verbose` with the model, permission mode and allowed
  tools from the configuration, and `--permission-prompts none`. No API key, no token handling.
- **Clean environment.** The user's global CLAUDE.md, hooks, plugins and MCP servers are not loaded. They may
  tell an agent to write outside the worktree, and they make results differ between machines.
- **Verification.** After the agent stops, Cadenza commits everything on the task branch, then runs every
  acceptance command on that commit. The task file is read once, at the start of the run, so editing it in a
  worktree changes nothing. Any change to a `protected` path since the branch was created fails the attempt.
- **Weak proof is visible.** If the task protects nothing, or the agent changed files that decide how tests
  run (`package.json` scripts, test configuration), the result says so next to "verified".
- **Retries.** On failure, resume the same session (`--resume`) with the failing command and the last part
  of its output. At most 2 retries (3 attempts), then `needs_human`. A timeout counts as a failed attempt and
  ends the whole process tree. A crash of `claude` itself is retried once without counting.
- **Permissions.** A denied tool call is recorded. If the task then fails, the denial is shown as a reason.
- **Usage limit.** If Claude Code reports a usage or rate limit, pause the queue; do not count an attempt.
  Continue at the reset time when it is reported, otherwise on `resume`.
- **Result.** Every task leaves its work on its branch, verified or not. Cadenza never merges into `base`,
  never pushes, and deletes nothing by itself. `cadenza clean <run>` removes worktrees and keeps branches.
- **After a human steps in.** `cadenza retry <run> <task> [-m "message"]` gives the agent a new set of
  attempts. `cadenza verify <run> <task>` only re-runs the criteria, for when you fixed it by hand. Either one
  releases the blocked dependents when it passes.
- **Interrupt and resume.** Ctrl+C stops the agents and keeps the state. `cadenza resume <run>` continues
  without repeating verified tasks. A lock stops two processes from working on the same run.

## States
Task: `queued`, `preparing`, `running`, `verifying`, `verified`, `needs_human`, `blocked`, `cancelled`.
Run: `running`, `paused`, `finished`. `needs_human` always carries a reason.

## Data (the contract 004 reads)
`.cadenza/runs/<run>/events.jsonl` is append-only, one event per line (`ts`, `run`, `task`, `attempt`,
`type`, `data`), and is the source of truth. `state.json` is derived from it. Raw agent output is kept per
attempt and may contain anything the agent read, so it is never published. The scheduler is a library in
`src/core` that accepts pause, resume, cancel and retry; the CLI is one client of it and 004 is another.

## Output
A live table (task, state, attempt, criteria passed, time, tokens) and, at the end, the branches to review
and the reasons for each task that was not verified.

## Acceptance criteria
Tests use a fake `claude` executable, so they need no quota.
1. Three independent tasks with concurrency 2: never more than 2 agents at once; all end `verified`.
2. A dependency chain runs in order and the second worktree contains the first task's commit.
3. A cycle is rejected with the ids involved, and no worktree is created.
4. A task failing once and passing on retry is `verified` with 2 attempts.
5. A task failing 3 times is `needs_human`; its dependents are `blocked`; unrelated tasks still finish.
6. Editing a protected file fails the attempt even if every command passes.
7. A simulated usage limit pauses the queue without consuming an attempt.
8. Killing the process mid-run and running `resume` does not re-run verified tasks.
9. The base branch is unchanged after any run.
10. A task whose criteria already pass on the base ends as `needs_human` and starts no agent.
11. An acceptance command that never ends is stopped at its timeout, with its child processes.
12. A file that exists only as an ignored or uncommitted file in the main checkout does not reach the worktree.
13. After a manual fix, `verify` marks the task verified and its dependents start.
14. One manual smoke test with the real `claude` passes, shows that a global hook and global CLAUDE.md had no
    effect, and is described in the pull request.

## Out of scope
Reviewer role, comparison, any graphical interface, asking the user for permission during a run, merging.

## Verify before implementing
The exact shape of the stream-json events (session id, token usage, permission denials, usage limit) in the
installed Claude Code version. Capture real samples and use them as fixtures. Also which option gives the
clean environment while keeping the subscription login: `--setting-sources project` with
`--strict-mcp-config`, or `--safe-mode`. `--bare` is ruled out: its help says it needs an API key.

## Risk
Agents and acceptance commands run with your user's permissions. Run only task files you trust.
