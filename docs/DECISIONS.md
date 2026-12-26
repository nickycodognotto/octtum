# Decision log

Short ADRs. Newest at the bottom. Status: Accepted | Proposed | Superseded.

## ADR-001 — Name: Cadenza
- Date: 2026-12-08 · Status: Superseded by ADR-026
- Decision: the project is called **Cadenza**.
- Pending: check that the name is available on GitHub and npm.

## ADR-002 — License: MIT
- Date: 2026-12-08 · Status: Accepted
- Decision: MIT license, "Copyright (c) 2026 Octtum contributors".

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

## ADR-026 — Name: Octtum, with an octopus as the logo
- Date: 2026-12-26 · Status: Accepted · Supersedes ADR-001
- Decision: the project formerly called Cadenza is now Octtum: command `octtum`, folder `.octtum/`, branches `octtum/…`,
  variables `OCTTUM_…`. Logo: an octopus with eight arms in mint pixels, at every size (`assets/icon/`;
  the 16 and 24 px versions are drawn by hand).
- Reason: one head and eight arms working at once is what the product does. A cadenza is one musician playing alone, and
  another project that coordinates coding agents already uses that name.
- Checked on 2026-12-26: free on npm, Homebrew and GitHub. `octtum.com` belongs to someone else. No trademark search yet.
- Projects that used the old name need `.cadenza/` renamed to `.octtum/`. There is no automatic migration: nothing was released.
