# How Octtum starts Claude Code: what was measured (Claude Code 2.1.358, macOS, 2026-12-25)

Measured with small Haiku calls in a throwaway repository and in a temporary worktree of this one.

## Clean environment
| Options | Global CLAUDE.md | Project CLAUDE.md | Hooks given in `--settings` |
|---|---|---|---|
| `--setting-sources project` | **still loaded** when the repository is under the home folder | loaded | run |
| `--safe-mode` | not loaded | not loaded | **do not run** |
| `--setting-sources project` + `claudeMdExcludes: ["**/CLAUDE.md"]` + `--append-system-prompt <project file>` | not loaded | present | run |

Chosen: the last row, plus `--strict-mcp-config` and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. User-level extra
directories are not granted either. Likely reason for the first row: `~/.claude/CLAUDE.md` is found while
walking up from the repository (inferred, not confirmed).

A repository in a temporary folder did not get its own CLAUDE.md in any normal mode. Untrusted folder is the
probable cause, not confirmed. Injecting the text ourselves avoids depending on it. Limit: `@file` imports
inside CLAUDE.md are not expanded.

## Events used from stream-json
- `system/init`: `session_id`, `model` (resolved name), `claude_code_version`.
- `assistant` / `user`: text, `tool_use`, `tool_result`.
- `system/permission_denied`: `tool_name`, `message`. Also `permission_denials` in the result.
- `rate_limit_event`: `rate_limit_info.status` (`allowed` seen), `resetsAt` (epoch seconds).
- `result`: `is_error`, `usage`, `total_cost_usd`, `duration_ms`.

After `--resume`, `usage` covers only that call, while `modelUsage` and `total_cost_usd` accumulate over the
session. Sum `usage` across attempts; never sum the other two.

## Not observed
The event of an exhausted usage limit. The code treats `status: "rejected"`, or an error result that mentions
a usage or rate limit, as the limit. Confirm when it first happens and save the sample.

## Smoke test with the real Claude Code
Three Haiku tasks, one depending on another, in a repository inside the home folder: all verified at the first
attempt. The project's CLAUDE.md was followed. An agent asked to quote known global instructions found none.
No MCP server, extra directory or auto memory was loaded. A command outside the allow list was denied.
The global `PreToolUse` hook was checked separately with `--include-hook-events` (see the pull request).

## Known limits
- `kill -9` on Octtum leaves its running agents alive until they finish; Ctrl+C and closing the terminal stop
  them. Wait before resuming after a forced kill.
- Developed and tested on macOS only.
