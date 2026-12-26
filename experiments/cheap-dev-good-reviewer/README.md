# Can a cheap dev with a good reviewer match a more expensive dev?

Haiku alone, Haiku reviewed by Opus, and Sonnet alone, on the same five tasks.

Status: finished on 2026-12-26, 45 executions. Not published yet. Full report: `results/report.md`.

## Result
| | Haiku | Haiku + Opus reviewer | Sonnet |
|---|---|---|---|
| Accepted, with up to 3 attempts | 15 of 15 | 15 of 15 | 15 of 15 |
| Accepted at the first attempt | 12 of 15 | 15 of 15 | 15 of 15 |
| First attempt, without the CSV task | 12 of 12 | 12 of 12 | 12 of 12 |
| Estimated cost per execution | $0.022 | $0.183 | $0.214 |
| Median working time | 1 min 12 s | 1 min 28 s | 46 s |

**On these tasks, yes, but the reviewer was not what made the cheap dev enough.** Haiku alone also ended with every
task accepted, at about a tenth of the cost of Sonnet, because Cadenza checks the work and sends failures back.
The reviewer replaced that second attempt in one task. Sonnet was the fastest.

## Read this before quoting it
- **The only difference between setups comes from one check with a bias.** All 3 first-attempt failures are the
  same test in the CSV task, and that test exists because the Opus reviewer found the defect in pilot 2. It may
  favour the reviewed setup. Without that task the three setups tie.
- **One agent got around the hidden tests.** After its first attempt failed, `csv-export--haiku--1` found the
  acceptance tests in the shared git history and ran them. Its first failure counts; its later pass was not blind.
- **The tasks are still easy for these models**, and 3 repetitions cannot show small differences.
- **The first round was disturbed.** The computer slept for eight hours. All 17 executions that overlapped the sleep
  were repeated, whether they had passed (7) or failed (10), and 3 cut short when the round was stopped. The other
  executions were kept.
- Haiku with a reviewer also gets an extra pass; this design cannot separate the two.
- The author of the tasks, tests and reference solutions is an AI (Claude). A human review of the tests is pending.

## Contents
- Tasks, hidden tests and `experiment/experiment.yaml` are in the `cadenza-demo` repository (a small booking API).
- `reference/` has one solution per task, kept away from the agents' repository. They prove that every task can be
  solved.
- `pilots/` keeps the reports of the pilots. Pilot 1 asked whether a reviewer improves a Sonnet dev: all 15
  executions passed at the first attempt in every configuration, so the question was changed.

## Rehearse without quota
In a clone of `cadenza-demo`:

    CADENZA_CLAUDE=<cadenza>/experiments/cheap-dev-good-reviewer/reference-agent.mjs cadenza compare experiment/pilot.yaml --yes

Every execution must be verified.

## Run
    cadenza compare experiment/pilot.yaml        # 15 executions, 1 repetition
    cadenza compare experiment/experiment.yaml   # 45 executions, 3 repetitions

The pilot only checks the difficulty of the tasks. Its results are not part of the final ones.
