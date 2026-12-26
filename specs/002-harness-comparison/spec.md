# 002 - Harness comparison

Status: Draft · Depends on: 001

## Goal
`cadenza compare <experiment.yaml>` runs the same tasks under two or more harness configurations, several
times each, and produces a report that says what changed and how sure we can be.

## Experiment file
```yaml
name: is-a-reviewer-worth-it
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
(`project`, `none` or a file used as CLAUDE.md), `reviewer` (optional). Unknown keys are an error.

## Behaviour
- The matrix is tasks x configurations x repetitions. Each cell is an independent run as in 001, with its
  own worktree from the same base commit. Tasks with `depends_on` are rejected here: a failed dependency
  would change what the next task measures.
- **Reviewer** (optional): after the dev stops, a second session reads the diff and the task and returns
  findings; the dev gets one pass to address them. Then verification runs. This happens once, before the
  first verification; retries go to the dev only. The reviewer has read-only tools, and Cadenza checks that
  the worktree did not change while it ran.
- **Fairness.** Interleave configurations in the queue. Use the clean environment from 001. Record the Claude
  Code version, the base commit and the exact model each session reported, since `sonnet` is an alias that
  moves. Do not use a fallback model.
- **Cost guard.** Before starting, show the number of executions and the maximum number of agent
  sessions (retries and reviewers included), and ask for confirmation (`--yes` skips).
- Infrastructure errors (crash, usage limit, setup failure) are not task failures and are re-run.

## Metrics, per configuration and per task
Verified rate (after all attempts) and at first attempt; median working time (without queue or usage-limit
pauses); tokens (input, output, cache), reviewer included;
times a human was needed; protected-path violations.

## Report
`report.md` and a self-contained `report.html`, plus `results.json`. It contains: the question, the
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
7. The HTML report opens offline and contains no local paths, user names or secrets.

## Out of scope
Architect role, more than one dev per task, statistical tests beyond counts, hosting the report.

## Verify before implementing
That each configuration key has a real effect in headless mode: one probe run per key (for example, a hook
that writes a marker file, an instruction that changes a known answer).
