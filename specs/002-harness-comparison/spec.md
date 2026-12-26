# 002 - Harness comparison

Status: Approved (2026-12-25) · Depends on: 001

## Goal
`cadenza compare <experiment.yaml>` runs the same tasks under two or more harness configurations, several
times each, and produces a report that says what changed and how sure we can be.

## Experiment file
```yaml
name: is-a-reviewer-worth-it
question: Does a reviewer improve a Sonnet dev enough to justify its cost?   # optional
tasks: ./specs
repetitions: 3
concurrency: 3
configs:
  solo:
    model: sonnet
  reviewed-sonnet:
    model: sonnet
    reviewer: { model: sonnet }
  reviewed-opus:
    model: sonnet
    reviewer: { model: opus }
```
Per configuration: `model`, `permission_mode`, `allowed_tools`, `settings` (hooks file), `instructions`
(`project`, `none` or a file used as CLAUDE.md), `reviewer` (optional). Unknown keys are an error. Paths are relative
to the experiment file. `setup`, `base` and `protected` still come from `.cadenza/config.yaml`; its harness
keys do not apply here, so that each configuration is fully described in the experiment.

## Behaviour
- The matrix is tasks x configurations x repetitions. Each cell is an independent run as in 001, with its
  own worktree from the same base commit. Tasks with `depends_on` are rejected here: a failed dependency
  would change what the next task measures.
- **Reviewer** (optional): after the dev stops, a second session reads the diff and the task and returns
  findings; the dev gets one pass to address them (none if there are no findings). Then verification runs. This happens once, before the
  first verification; retries go to the dev only. The reviewer has read-only tools, and Cadenza checks that
  the worktree did not change while it ran.
- **Fairness.** Interleave configurations in the queue. Use the clean environment from 001. Record the Claude
  Code version, the base commit and the exact model each session reported, since `sonnet` is an alias that
  moves. Do not use a fallback model.
- **Hidden tests** (`hidden_tests: [paths]`). These files are absent from the agent's copy and put in place only while
  Cadenza checks the work. The agent is told that unseen tests exist; it sees their output after a failed attempt.
  Without this an agent can repeat until the tests pass, and a reviewer has nothing left to show. The report
  counts executions that searched for them in the git history or outside the folder.
- **Blind.** Folders and branches have neutral names, and the copy starts from a commit without history. `hide:
  [paths]` removes anything else that would reveal the experiment. The experiment file, the task files, `.cadenza/` and the files named by a configuration are removed from
  the agent's copy, so it does not know that it is being compared. With `instructions` other than `project`,
  CLAUDE.md and AGENTS.md are removed too: an agent opens them by itself otherwise (seen in a real run). The
  original branch still exists in the same repository, so an agent that goes looking for it can read them.
- **Cost guard.** Before starting, show the number of executions and the maximum number of agent
  sessions (retries and reviewers included), and ask for confirmation (`--yes` skips).
- **Only whole executions count.** A crash, a usage limit or an interruption discards the execution and starts
  it again from the base commit; continuing half-done work would change what is measured. After 2 restarts by
  crash, or when setup fails or the criteria already pass, the execution is "not measured": it is listed
  apart, never counted as a failure, and tried again by `resume`.
- `retry` and `verify` are refused in a comparison: human help would change the result.
- The worktree of a measured execution is removed to save disk; its branch stays.

## Metrics, per configuration and per task
Verified rate (after all attempts) and at first attempt; median working time (without queue or usage-limit
pauses); tokens (input, output, cache), reviewer included;
cost estimated by Claude Code at list prices, per execution and per verified execution;
attempts that changed protected files. (Needing a human is the same as not verified here.)

## Report
Written at the end and by `cadenza report <run> [--out <folder>]`. `report.md` and a self-contained `report.html`, plus `results.json`. It contains: the question, the
configurations side by side, totals, a per-task table, every failure with its reason and a short excerpt
with paths removed, and the limits of the result (sample size, versions, date). Rates are shown as counts
("13 of 15"), not only as percentages. The report states numbers and never writes a conclusion: that is the author's job.

## Acceptance criteria
1. 2 tasks x 2 configs x 3 repetitions yields exactly 12 executions with distinct worktrees.
2. Every number in the report can be recomputed from `results.json`.
3. A configuration without reviewer starts no reviewer session.
4. A reviewer attempt to modify files is rejected.
5. A task file with `depends_on` is rejected before anything starts.
6. `resume` completes a partial experiment without repeating finished cells.
7. An execution interrupted by a crash or usage limit restarts from the base commit, and its partial usage is not
   counted.
8. The HTML report opens offline and contains no local paths, user names or secrets.

## Out of scope
Architect role, more than one dev per task, statistical tests beyond counts, hosting the report.

## Verify before implementing
Done on 2026-12-25 with Haiku: `settings` (a hook ran only in its configuration), `instructions`, `reviewer` (no
writing tools) and `model` have a real effect in headless mode.
