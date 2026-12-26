# Decision log

Short ADRs. Newest at the bottom. Status: Accepted | Proposed | Superseded.

## ADR-001 — Name: Cadenza
- Date: 2026-12-08 · Status: Accepted
- Decision: the project is called **Cadenza**.
- Pending: check that the name is available on GitHub and npm.

## ADR-002 — License: MIT
- Date: 2026-12-08 · Status: Accepted
- Decision: MIT license, "Copyright (c) 2026 Cadenza contributors".

## ADR-003 — Platforms: macOS, Windows, Linux
- Date: 2026-12-08 · Status: Accepted
- Decision: desktop app for all three systems from v1.

## ADR-004 — Core in TypeScript
- Date: 2026-12-08 · Status: Accepted
- Decision: scheduler, worktree manager and agent runner in TypeScript.

## ADR-005 — UI: React + React Flow
- Date: 2026-12-08 · Status: Accepted
- Decision: canvas with zoom, minimap and edges built on React Flow.

## ADR-006 — Desktop shell: Electron for v1
- Date: 2026-12-08 · Status: Accepted
- Decision: Electron in v1. Tauri may be evaluated later.

## ADR-007 — Specs via Spec Kit
- Date: 2026-12-08 · Status: Accepted
- Decision: use Spec Kit (`github/spec-kit`, MIT). Command names are configurable because they have changed between versions.

## ADR-008 — Parallelism with git worktrees
- Date: 2026-12-08 · Status: Accepted
- Decision: one `git worktree` per Dev, with a configurable limit of simultaneous agents.

## ADR-009 — Events: hooks -> local server -> WebSocket
- Date: 2026-12-08 · Status: Accepted
- Decision: Claude Code hooks send events to a local server, which pushes them to the UI over WebSocket.

## ADR-010 — Releases via GitHub Actions
- Date: 2026-12-08 · Status: Accepted
- Decision: GitHub Actions builds installers for the three systems.

## ADR-011 — Only the official Claude Code
- Date: 2026-12-08 · Status: Accepted
- Decision: drive only the official Claude Code (`claude` CLI headless or the official Agent SDK). No OAuth token extraction or reuse, no bypass patches (prohibited by Anthropic for third-party apps).
- Pending: check Anthropic's current terms on Agent SDK / `claude -p` with subscription plans before distributing.

## ADR-012 — Scope: spec runner and harness comparison
- Date: 2026-12-25 · Status: Accepted
- Decision: the first versions execute task specs in parallel with verification (001) and compare harness
  configurations (002), with a public experiment (003), then the interface (004). Portfolio goal.
- Deferred: architect chat, several devs per spec, agent conversation, other coding CLIs, free canvas.
  Spec Kit (ADR-007) is deferred too: v1 reads its own task files.

## ADR-013 — Runner: Claude Code CLI in headless mode
- Date: 2026-12-25 · Status: Accepted
- Decision: `claude -p` with stream-json, using the installed and logged-in Claude Code. No Agent SDK keys.
- Note: check Anthropic's terms before distributing to third parties (see ADR-011).

## ADR-014 — Failed acceptance criteria: two retries, then a human
- Date: 2026-12-25 · Status: Accepted
- Decision: resume the session with the failure up to 2 times, then mark `needs_human`; other tasks continue.

## ADR-015 — Public experiment runs on a demo repository
- Date: 2026-12-25 · Status: Accepted
- Decision: a purpose-built public repository, so anyone can inspect and reproduce the results.

## ADR-016 — State as an append-only event log
- Date: 2026-12-25 · Status: Proposed
- Decision: `.cadenza/runs/<run>/events.jsonl` in the user's repository is the source of truth; no database.

## ADR-017 — Interface in the browser first
- Date: 2026-12-25 · Status: Proposed
- Decision: local server plus browser UI; Electron packaging later (would amend ADR-006).

## ADR-018 — Live events come from stream-json, not hooks
- Date: 2026-12-25 · Status: Proposed
- Decision: the runner writes what `claude -p --output-format stream-json` reports to the event log (ADR-016);
  the server pushes it over WebSocket. Would supersede ADR-009. Hooks become something a configuration under
  test may use, not Cadenza's own plumbing.
