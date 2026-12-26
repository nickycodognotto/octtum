# Cadenza — project conventions

Desktop app (macOS, Windows, Linux) that orchestrates parallel Claude Code agents on a zoomable canvas.
Status: specs 001 (runner), 002 (comparison) and 004 (interface, `cadenza ui`) implemented. 003 (public experiment): see its README. Scope: ADR-012.

## Stack
- TypeScript everywhere. `src/core` (scheduler, worktree manager, agent runner), `src/server` (local server + WebSocket), `src/ui` (React + React Flow).
- Browser UI served locally (ADR-017, 019, 020); Electron packaging later. Spec Kit (`github/spec-kit`) for specs.
- Docs: `docs/ARCHITECTURE.md`, `docs/DESIGN.md` (UI mock), `docs/DECISIONS.md` (ADRs).

## Rules
- Drive only the official Claude Code (`claude` CLI headless or the official Agent SDK). Never extract or reuse OAuth tokens, never add auth bypasses.
- No API keys stored. No telemetry by default.
- Spec Kit command names must be configurable.
- One git worktree per Dev agent, under `.worktrees/`; respect the concurrency limit.
- Code, file names and identifiers in English. Conversation and Obsidian notes in Portuguese.
- Record every architecture decision in `docs/DECISIONS.md`.

## How to run
`npm install`, `npm test` (fake Claude Code, no quota), `npm run typecheck`, `node src/cli/main.ts --help`, `node src/cli/main.ts ui`.
Node 24.8+ runs the TypeScript directly: no build step, erasable syntax only.
