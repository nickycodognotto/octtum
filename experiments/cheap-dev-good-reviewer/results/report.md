# cheap-dev-good-reviewer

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
| Verified | 15 of 15 (100%) | 15 of 15 (100%) | 15 of 15 (100%) |
| Verified at the first attempt | 12 of 15 (80%) | 15 of 15 (100%) | 15 of 15 (100%) |
| Median working time | 1 min 12 s | 1 min 28 s | 46 s |
| Median tokens, cache included | 483k | 440k | 188k |
| Median output tokens | 15k | 17k | 7.7k |
| Estimated cost, mean per execution | $0.022 | $0.183 | $0.214 |
| Estimated cost per verified execution | $0.022 | $0.183 | $0.214 |
| Attempts that changed protected files | 0 | 0 | 0 |

## Verified, by task

| Task | haiku | haiku-reviewed-by-opus | sonnet |
|---|---|---|---|
| Give every booking an owner | 3 of 3 | 3 of 3 | 3 of 3 |
| Export a month of bookings as CSV | 3 of 3 | 3 of 3 | 3 of 3 |
| Bookings appear on the wrong day | 3 of 3 | 3 of 3 | 3 of 3 |
| Limit failed logins | 3 of 3 | 3 of 3 | 3 of 3 |
| Refuse overlapping bookings | 3 of 3 | 3 of 3 | 3 of 3 |

## Failures

None.

## Limits of this result

- 3 repetitions per task and configuration. Agents vary between runs, so small differences may be chance.
- Run on 2026-12-26 with Claude Code 2.1.358. Models reported: claude-haiku-5-5, claude-opus-5-6, claude-sonnet-5-6.
- Base commit c23f955846, up to 3 executions at once. Working time counts agent sessions only, not queueing or the acceptance commands.
- Cost is the estimate Claude Code gives at API list prices, reviewer included. A subscription is not billed that way. A session stopped by its time limit may be missing from it.
- A configuration with a reviewer also gives the dev an extra pass. Compare reviewers with each other to separate the two effects.
- The acceptance tests were not in the agents' folder; after a failed attempt the agent saw the test output. Executions that searched for them elsewhere: 1.
