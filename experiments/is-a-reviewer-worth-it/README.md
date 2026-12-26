# Is a reviewer worth it?

Does a reviewer improve a Sonnet dev enough to justify its cost, and does it need to be Opus?

Status: ready for the pilot. No results yet.

- Tasks, hidden tests and `experiment/experiment.yaml` are in the `cadenza-demo` repository (a small booking API).
- `reference/` has one solution per task, kept away from the agents' repository. They prove that every task can be
  solved.

## Rehearse without quota
In a clone of `cadenza-demo`:

    CADENZA_CLAUDE=<cadenza>/experiments/is-a-reviewer-worth-it/reference-agent.mjs cadenza compare experiment/pilot.yaml --yes

Every execution must be verified.

## Run
    cadenza compare experiment/pilot.yaml        # 15 executions, 1 repetition
    cadenza compare experiment/experiment.yaml   # 45 executions, 3 repetitions

The pilot only checks the difficulty of the tasks. Its results are not part of the final ones.
