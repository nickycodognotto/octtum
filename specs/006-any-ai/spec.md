# 006 - Any AI

Status: Approved (2026-12-26), not started · Depends on: 005 for keeping keys; the engine part can start before

## Goal
Any AI that can write code works in Cadenza with the user's own key, saved in Cadenza. The user picks which AI does each
job: Anthropic, OpenAI, Google, OpenRouter, a local
model with Ollama, or any service compatible with the OpenAI API, by address and key. Installing Cadenza is enough: the
user never has to install or configure OpenCode, which comes with the app. Claude Code is installed by the user.

## The decision that matters
A model alone only answers text. To write code it needs a program around it that reads files, edits and runs commands.
Cadenza will **drive existing programs** and not write its own:

| Engine | Used for | Account |
|---|---|---|
| Claude Code | Claude models | The person's own login in Claude Code, or an Anthropic API key |
| OpenCode (open source, MIT) | Everyone else, local models included | The person's API key for each service |

Writing our own agent loop would mean rebuilding editing, permissions, context handling and retries for every
provider: months of work for a worse result.

## Shape
- `src/core/engines/`: one interface (`check`, `run`, `resume`, events, usage), with `claude-code.ts` (today's `claude.ts`)
  and `opencode.ts`. The scheduler, verification and event log do not know which engine ran.
- Configuration: `model: openai/<model>` or `model: haiku`. The dev and the reviewer may use different engines, and a
  comparison (002) can put engines side by side.
- Each engine runs isolated from the person's own settings, as Claude Code does today, with no permission granted
  silently: what is not allowed is denied and shown.
- When an engine does not report cost, the report says "not reported". It never guesses.

## Connections screen
One line per service: name, state, "Add key", "Test", "Remove". Testing makes the smallest possible request and says in plain
words what failed: wrong key, no credit, no internet. The model list comes from the service when it offers one.

## Keys
- Encrypted with the system's own store (Electron `safeStorage`): Keychain, Windows DPAPI, or the Linux keyring.
- On a Linux system without a keyring, Cadenza does not save the key: it lasts until the app closes, and the screen says so.
- Given only to the engine process that needs it, as an environment variable. Never on a command line, in a project file, the event
  log, the reports or the recordings. The interface can replace or remove a key but never read it back.
- **Agents run commands, so an agent could read the key of its own engine.** Acceptance and setup commands get no key,
  and the output of every process is searched for known keys and masked. The screen recommends a key with a spending limit.
- Cadenza has no server: requests go from the computer to the chosen service.

## Anthropic's rules
Checked on 2026-12-26 (https://code.claude.com/docs/en/legal-and-compliance): the person signs in inside the unmodified Claude Code. Cadenza
never offers a Claude login of its own, never reads its tokens and never uses Anthropic's names or logos as its own.

## Before building: a proof
One day with OpenCode, no interface: run the sample project, and answer in `research.md` whether it gives structured
events, can be isolated from the person's settings, can deny without hanging, can resume a session and reports usage.
Its documentation changed between major versions, so a version is pinned. **If isolation or denial does not work, stop and choose again.**

## Acceptance criteria
1. The sample project finishes with Claude Code, with one paid service through OpenCode, and with a local model that is
   able to do it, changing only the model.
2. The dev and the reviewer of one run use different services.
3. A test plants a known key and proves it is absent from every file Cadenza writes: log, raw output, report, recording.
4. A wrong key, an account without credit and no internet each give a clear message and do not use up attempts.
5. The existing tests for Claude Code pass unchanged in behaviour.

## Out of scope
Selling or sharing access to models, keys synchronised between computers, signing in to other companies' subscriptions.
