# 003 - Demo repository and experiment

Status: Approved (2026-12-25), pilots done, ready for the final run · Depends on: 001, 002

## Goal
A public, repeatable experiment that shows what Cadenza measures, for a reader who has five minutes.

## Demo repository (separate, public: `cadenza-demo`)
A small booking API in TypeScript with tests. No real data, no secrets, nothing copied from private
projects. Five tasks as 001 task files:

| Task | What it stresses |
|---|---|
| Validate booking overlap | edge cases |
| Rate limit on login | behaviour over time |
| Export bookings as CSV | escaping |
| Add an owner to existing records (migration) | existing data and rollback |
| Fix a time-zone bug | finding the cause in existing code |

Acceptance tests are **hidden from the agents** (002, hidden tests), are ready before any run, reviewed by a human, live in `tests/acceptance/` and are protected,
together with the test configuration. They use a fake clock where time matters. The tasks are independent.

## Experiment
Question: **can a cheap dev with a good reviewer match a more expensive dev?**

| Configuration | Dev | Reviewer |
|---|---|---|
| `haiku` | Haiku | none |
| `haiku-reviewed-by-opus` | Haiku | Opus, separate session |
| `sonnet` | Sonnet | none |

3 configurations x 5 tasks x 3 repetitions = 45 executions, at most 165 agent sessions.

Changed on 2026-12-26 after pilot 1. The first question was whether a reviewer improves a Sonnet dev. All 15
executions passed at the first attempt and no reviewer found a problem, so those tasks cannot answer it. The
write-up must tell this. A gain of the reviewed dev may also come from its extra pass, not only from the
reviewer; this design does not separate the two.

## Steps
1. Each acceptance test fails on the base commit and passes with a reference solution kept outside the repo
   (`experiments/cheap-dev-good-reviewer/reference/`). Rehearse the whole experiment with them, without quota.
2. Pilot: 1 repetition. If every configuration passes everything, the tasks are too easy to tell them apart;
   make them harder and pilot again. Do not tune tasks to favour a configuration. Pilot results are not
   mixed with the final ones, and the write-up says that a pilot was used to adjust difficulty.
3. Full run, then publish the report and, once 004 exists, a replay of it.

## Write-up (in the Cadenza README)
The question, how it was measured, the numbers, two or three failures analysed (what the agent did, what
in the harness could prevent it), what the data does **not** show, and how to reproduce it.

## Acceptance criteria
1. A clean clone runs the test suite and can repeat the experiment with documented commands (the results will
   vary: agents are not deterministic).
2. The published numbers match the committed `results.json`, including unfavourable ones.
3. At least one failure is analysed with a follow-up change and its effect re-measured on all
   tasks, not only on the one that failed.
4. A scan of the published files finds no secrets or personal paths.
