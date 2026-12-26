# Can a cheap dev with a good reviewer match a more expensive dev?

Haiku alone, Haiku reviewed by Opus, and Sonnet alone, on the same five tasks.

Status: pilots done, ready for the final run. No final results yet.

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
