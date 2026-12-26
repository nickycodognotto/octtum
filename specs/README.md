# Specs

What comes next, in build order. Each spec is implemented only after it is approved. When it is done its file is removed:
the code, the tests, the README and `docs/` take its place, and git keeps the text.

| # | Spec | Depends on | Status |
|---|---|---|---|
| 008 | [Team conversation](008-team-conversation/spec.md) | 004, 006 | Draft |

Later, not specified yet: several devs splitting one spec, Spec Kit import.

## Done, and what is still open in each
- 001 Task runner, 002 Comparison: nothing.
- 003 Experiment (`experiments/`): publish the demo repository; hide the git history from agents in comparisons.
- 004 Interface: the test with 3 people (`docs/USABILITY-TEST.md`).
- 005 Desktop app: Intel Macs, a clean machine of each system, whether macOS shows notifications of an unsigned app, Homebrew.
- 006 Any AI: a run with a paid service and one with a local model. So far OpenCode is real but the service is simulated.
- 007 Architect: a conversation with an AI other than Claude; whether a person who does not read code understands the plan.
  That two tasks changing the same file are put in order is asked of the Architect, not checked by Octtum.
