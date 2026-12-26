# pilot-2

Can a cheap dev with a good reviewer match a more expensive dev?

## Configurations

|  | haiku | haiku-reviewed-by-opus | sonnet |
|---|---|---|---|
| Dev | haiku | haiku | sonnet |
| Reviewer | none | opus | none |
| Instructions | the project's CLAUDE.md | the project's CLAUDE.md | the project's CLAUDE.md |
| Settings | none | none | none |
| Tools | Read, Edit, Write, Glob, Grep, Bash(npm test), Bash(node --test *) | Read, Edit, Write, Glob, Grep, Bash(npm test), Bash(node --test *) | Read, Edit, Write, Glob, Grep, Bash(npm test), Bash(node --test *) |
| Permissions | acceptEdits | acceptEdits | acceptEdits |

## Totals

|  | haiku | haiku-reviewed-by-opus | sonnet |
|---|---|---|---|
| Verified | 5 of 5 (100%) | 5 of 5 (100%) | 5 of 5 (100%) |
| Verified at the first attempt | 5 of 5 (100%) | 5 of 5 (100%) | 5 of 5 (100%) |
| Median working time | 1 min 11 s | 1 min 38 s | 48 s |
| Median tokens, cache included | 358k | 439k | 182k |
| Median output tokens | 15k | 19k | 7.9k |
| Attempts that changed protected files | 0 | 0 | 0 |

## Verified, by task

| Task | haiku | haiku-reviewed-by-opus | sonnet |
|---|---|---|---|
| Give every booking an owner | 1 of 1 | 1 of 1 | 1 of 1 |
| Export a month of bookings as CSV | 1 of 1 | 1 of 1 | 1 of 1 |
| Bookings appear on the wrong day | 1 of 1 | 1 of 1 | 1 of 1 |
| Limit failed logins | 1 of 1 | 1 of 1 | 1 of 1 |
| Refuse overlapping bookings | 1 of 1 | 1 of 1 | 1 of 1 |

## Failures

None.

## Limits of this result

- 1 repetition per task and configuration. Agents vary between runs, so small differences may be chance.
- Run on 2026-12-26 with Claude Code 2.1.358. Models reported: claude-haiku-5-5, claude-opus-5-6, claude-sonnet-5-6.
- Base commit f84dc5b495, up to 3 executions at once. Working time counts agent sessions only, not queueing or the acceptance commands.
- A configuration with a reviewer also gives the dev an extra pass. Compare reviewers with each other to separate the two effects.
- The acceptance tests were not in the agents' folder; after a failed attempt the agent saw the test output. Executions that searched for them elsewhere: 0.
