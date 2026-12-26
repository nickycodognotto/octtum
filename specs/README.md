# Specs

Build order. Each spec is implemented only after it is approved.

| # | Spec | Depends on | Status |
|---|---|---|---|
| 001 | [Spec runner](001-spec-runner/spec.md) | - | Implemented |
| 002 | [Harness comparison](002-harness-comparison/spec.md) | 001 | Implemented |
| 003 | [Demo repository and experiment](003-demo-experiment/spec.md) | 001, 002 | Experiment done; not published |
| 004 | [Interface](004-interface/spec.md) | 001, 002 | Implemented; needs a test with 3 people |
| 005 | [Desktop app](005-desktop-app/spec.md) | 004 | Implemented and proven on macOS; Windows and Linux wait for CI |
| 006 | [Any AI](006-any-ai/spec.md) | 005 | Approved |
| 007 | [Architect](007-architect/spec.md) | 005, 006 | Approved |
| 008 | [Team conversation](008-team-conversation/spec.md) | 004, 006 | Draft |

Later, not specified yet: several devs splitting one spec, Spec Kit import.
