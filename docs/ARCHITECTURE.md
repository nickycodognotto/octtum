# Architecture

```
window (src/ui) <-- Electron channel --> app (src/app) ----+
                                                          +--> service (src/server) --> engine (src/core) --> claude -p, one worktree each
browser (src/ui) <-- WebSocket, HTTP --> local server ----+          |                       |
      +--- same reducer (core/state.ts)                             reads <--- events.jsonl (append-only)
```

- **Event log** (`core/log.ts`, ADR-016): `.octtum/runs/<run>/events.jsonl` is the only source of truth.
  `core/state.ts` turns events into state. It has no Node imports, so the browser runs the same code.
- **Engine** (`core/engine.ts`): dependency order, concurrency, attempts, reviewer, checks, usage limits, sleep.
- **Agents** (`core/engines/`, ADR-013, 018, 031): `claude-code.ts` and `opencode.ts` start a program in a clean setup and translate its
  events into the same ones. `index.ts` chooses by the name of the model.
- **Services** (`core/services.ts`, `app/connections.ts`, ADR-033, 034): which AI can be used, the keys and their masking.
- **Comparison** (`core/tasks.ts`, `core/report.ts`): tasks x setups x repetitions, hidden tests, report.
- **App** (`app/`, ADR-024, 027, 028, 030): window, menu, notifications, recent projects, leaving during a run. `preload.ts` is the
  only thing the page can reach. `build.ts` writes `dist/app`; `electron-builder.yml` makes the installers.
- **Service** (`server/service.ts`, `session.ts`): what the interface can ask, whichever way it asks.
- **Local server** (`server/server.ts`, ADR-020), for development only. The service follows log files, so it shows runs of a terminal too. It controls only the runs it
  started. `lock` in the run folder says which process owns a run.
- **Interface** (`ui/`, ADR-019): `store.ts` has live runs and recordings behind one class; `view.ts` has every rule
  that turns state into plain words; the screens only draw.
- **Recording** (`server/recording.ts`): copies events field by field from an allowlist, then redacts.
