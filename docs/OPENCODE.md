# How Octtum starts OpenCode: what was measured (OpenCode 1.19.6, macOS, 2026-12-26)

Measured with the real program against a simulated service, so with no key and no cost. The website already describes a
newer format of settings, so what counts here is what this version did. `test/services.test.ts` and
`test/service-trouble.test.ts` repeat these checks.

| Question | Answer |
|---|---|
| Structured events? | Yes: `run --format json`, one event per line. Tools arrive when they end |
| Isolated from the person's settings? | Yes, with its folders moved (`XDG_*`), `OPENCODE_TEST_HOME` and the `OPENCODE_DISABLE_*` variables |
| Denies without hanging? | Yes. A denied tool returns an error to the agent. A question is refused by itself |
| Continues a session? | Yes: `--session`, with the same data folder |
| Reports usage? | Tokens always. Cost only for models in its catalog, otherwise 0, which Octtum shows as "not reported" |
| Needs a download to start? | No. The catalog of models comes inside |

## What needs care
- **It chooses a second model** for small jobs, such as the title of a session, and the person pays for it. `small_model` is
  set to the chosen model and `--title` is given.
- **It retries for ever and in silence** without credit or connection. The reason only appears in its error log
  (`--print-logs`), and sometimes it stops trying without saying so. Octtum reads that log and gives up by time.
- **Its database keeps what commands print.** If a known key is found there, Octtum deletes that memory and the next
  attempt starts a new session.
- **Joined commands are checked part by part**: `a && b` needs both `a` and `b` allowed.
- `OPENCODE_TEST_HOME` is not documented. A test fails if a new version stops respecting it.

## Known limits
- A key printed by an agent is hidden from the files Octtum writes about the run, but an agent could still write it in a file of
  the project. Use a key with a spending limit and review the changes.
- Not tried yet with a paid service or a local model.
