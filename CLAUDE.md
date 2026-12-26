# Octtum — project conventions

Desktop app (macOS, Windows, Linux) that orchestrates parallel Claude Code agents on a zoomable canvas.
Status: specs 001 (runner), 002 (comparison), 004 (interface), 005 (desktop app), 006 (any AI; service simulated so far) and 007 (Architect) implemented. What is open and what comes next: `specs/README.md` (local only). Scope: ADR-012.

## Stack
- TypeScript everywhere. `src/core` (scheduler, worktree manager, agent runner), `src/server` (local server + WebSocket), `src/ui` (React + React Flow), `src/app` (Electron).
- The product is the desktop app (ADR-024, 027); `octtum ui` in the browser is a development tool. Spec Kit (`github/spec-kit`) for specs.
- Docs: `docs/ARCHITECTURE.md`, `docs/DESIGN.md` (UI mock), `docs/DECISIONS.md` (ADRs).

## Rules
- Drive only the official Claude Code (`claude` CLI headless or the official Agent SDK). Never extract or reuse OAuth tokens, never add auth bypasses.
- Every other AI runs in OpenCode, pinned (ADR-031, `docs/OPENCODE.md`).
- API keys only encrypted by the system (ADR-034), never in files, logs or the page. No telemetry by default.
- Spec Kit command names must be configurable.
- One git worktree per Dev agent, under `.worktrees/`; respect the concurrency limit.
- Code, file names and identifiers in English. Conversation and Obsidian notes in Portuguese.
- Record every architecture decision in `docs/DECISIONS.md`.
- `specs/` is private and ignored by git: never commit, quote or push a spec. When a spec is implemented, remove its folder. Keep what is still useful in `docs/` and what is still open in `specs/README.md`.

## How to run
`npm install`, `npm test` (fake Claude Code, no quota), `npm run typecheck`, `node src/cli/main.ts --help`, `node src/cli/main.ts ui`.
App: `npm run app` (window), `npm run pack` (package), `npm run dist` (installers).
Node 24.8+ runs the TypeScript directly: no build step, erasable syntax only.
