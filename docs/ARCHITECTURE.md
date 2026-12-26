# Architecture

```
browser (src/ui) <-- WebSocket, HTTP --> server (src/server) --> engine (src/core) --> claude -p, one worktree each
      |                                        |                      |
      +--- same reducer (core/state.ts) ---    reads  <--- events.jsonl (append-only)
```

- **Event log** (`core/log.ts`, ADR-016): `.cadenza/runs/<run>/events.jsonl` is the only source of truth.
  `core/state.ts` turns events into state. It has no Node imports, so the browser runs the same code.
- **Engine** (`core/engine.ts`): dependency order, concurrency, attempts, reviewer, checks, usage limits, sleep.
- **Agent** (`core/claude.ts`, ADR-013, 018): starts `claude -p` in a clean setup and translates stream-json.
- **Comparison** (`core/tasks.ts`, `core/report.ts`): tasks x setups x repetitions, hidden tests, report.
- **Server** (`server/`, ADR-020): follows log files, so it shows runs of a terminal too. It controls only the runs it
  started. `lock` in the run folder says which process owns a run.
- **Interface** (`ui/`, ADR-019): `store.ts` has live runs and recordings behind one class; `view.ts` has every rule
  that turns state into plain words; the screens only draw.
- **Recording** (`server/recording.ts`): copies events field by field from an allowlist, then redacts.
