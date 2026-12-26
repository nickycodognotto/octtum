# 001 - Plan

Node 24+, TypeScript run directly by Node (no build step), `node:test`. One runtime dependency: `yaml`.

| File | Responsibility |
|---|---|
| `src/core/tasks.ts` | read and validate task files and config |
| `src/core/exec.ts` | run a command with timeout; stop the whole process tree |
| `src/core/git.ts` | worktrees, commits, changed files |
| `src/core/claude.ts` | start `claude`, translate its stream |
| `src/core/log.ts` | event log, derived state, lock |
| `src/core/engine.ts` | scheduling, attempts, verification, actions |
| `src/cli/main.ts` | commands and table |

Protected files changed by an agent are restored by Cadenza after the failed attempt, so a later `verify`
cannot pass with altered tests. Changes made by verification commands are discarded: the work was
committed before they ran.
