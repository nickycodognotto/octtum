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
- Date: 2026-12-25 · Status: Accepted (2026-12-26, with spec 004)
- Decision: `.octtum/runs/<run>/events.jsonl` in the user's repository is the source of truth; no database.

## ADR-017 — Interface in the browser first
- Date: 2026-12-25 · Status: Accepted (2026-12-26, with spec 004)
- Decision: local server plus browser UI; Electron packaging later (would amend ADR-006).

## ADR-018 — Live events come from stream-json, not hooks
- Date: 2026-12-25 · Status: Accepted (2026-12-26, with spec 004)
- Decision: the runner writes what `claude -p --output-format stream-json` reports to the event log (ADR-016);
  the server pushes it over WebSocket. Would supersede ADR-009. Hooks become something a configuration under
  test may use, not Octtum's own plumbing.

## ADR-019 — Interface: React and React Flow, bundled in memory
- Date: 2026-12-26 · Status: Accepted
- Decision: `octtum ui` bundles `src/ui` with esbuild when it starts. No generated files in the repository and
  still no build step. React Flow only draws the order of the tasks; a free canvas stays deferred (ADR-012).
- The page rebuilds its state from the event log with the same reducer as the engine, so live runs, reloads and
  recordings share one path.

## ADR-020 — Local server: token in the link, then a cookie
- Date: 2026-12-26 · Status: Accepted
- Decision: bound to 127.0.0.1. The printed link carries a random token that becomes an HttpOnly, SameSite=Strict
  cookie. Every request also needs the right `Host`, and any `Origin` must be the page's own; actions need JSON.
- Reason: the server can start agents, so neither other machines nor other web pages may reach it.

## ADR-021 — Sleep is not the agent's fault
- Date: 2026-12-26 · Status: Accepted
- Decision: while a run is active on macOS, Octtum holds `caffeinate -i`. If the computer sleeps anyway, a
  comparison repeats every execution that was in progress, passed or not; a normal run gives the attempt back.
- Reason: in the first final round of the experiment a Mac slept for eight hours and ten executions "failed"
  only because sleeping used up their time limit.

## ADR-022 — Octtum is an installable app for anyone, not only a portfolio tool
- Date: 2026-12-26 · Status: Accepted (direction); details in spec 005
- Decision: ship a desktop app with installers for macOS, Windows and Linux. Electron stays (ADR-006) and reuses the
  interface of 004 (see ADR-024). Asked for by the owner. Extends ADR-012.

## ADR-023 — Any AI, by driving existing coding agents
- Date: 2026-12-26 · Status: Accepted (with spec 006)
- Decision: Claude Code for Claude and OpenCode for the other providers, behind one engine interface. No agent loop of our own.
- Changes two rules once 006 is built: "No API keys stored" becomes "keys only in the system's encrypted store", and ADR-011
  ("only the official Claude Code") becomes "Claude only through the official Claude Code; no use of its tokens".

## ADR-024 — The app is not a website
- Date: 2026-12-26 · Status: Accepted (direction, asked for by the owner); details in spec 005
- Decision: Octtum opens in its own window, with no browser, address or local web server. Supersedes ADR-017 and,
  inside the app, ADR-020, once 005 is built. `octtum ui` stays as a development tool.

## ADR-025 — One Architect chat, before the run
- Date: 2026-12-26 · Status: Accepted (with spec 007)
- Decision: Octtum asks whether the user already has specs; if not, a single chat writes the tasks and their tests. Nothing
  runs before approval.

## ADR-026 — Name: Octtum, with an octopus as the logo
- Date: 2026-12-26 · Status: Accepted · Supersedes ADR-001
- Decision: the project formerly called Cadenza is now Octtum: command `octtum`, folder `.octtum/`, branches `octtum/…`,
  variables `OCTTUM_…`. Logo: an octopus with eight arms in mint pixels, at every size (`assets/icon/`;
  the 16 and 24 px versions are drawn by hand).
- Reason: one head and eight arms working at once is what the product does. A cadenza is one musician playing alone, and
  another project that coordinates coding agents already uses that name.
- Checked on 2026-12-26: free on npm, Homebrew and GitHub. `octtum.com` belongs to someone else. No trademark search yet.
- Projects that used the old name need `.cadenza/` renamed to `.octtum/`. There is no automatic migration: nothing was released.

## ADR-027 — One service, two doors
- Date: 2026-12-26 · Status: Accepted (with spec 005)
- Decision: `server/service.ts` answers every request of the interface. The app calls it through Electron's internal channel;
  `octtum ui` calls it through the local server. The engine runs inside the app's main process.
- Reason: one set of screens and rules, and the app opens no port (ADR-024).

## ADR-028 — The app carries Node and finds programs again
- Date: 2026-12-26 · Status: Accepted (with spec 005)
- Decision: the app asks the login shell for its `PATH` and adds the usual install folders. A small `node` command that uses
  the Node inside Electron goes last, so it only serves computers without Node.
- Reason: programs opened from an icon do not get the terminal's `PATH`, and the tests of many projects need Node.
- Consequence: Electron's "run as Node" switch stays on.

## ADR-029 — On Windows, project commands run in the bash that comes with git
- Date: 2026-12-26 · Status: Accepted (with spec 005); not yet proven on Windows
- Decision: setup and acceptance commands use Git for Windows' `bash`, or the system shell if it is not found.
- Reason: git is required anyway, and the same task file then works on the three systems.

## ADR-030 — Closing the window while agents work
- Date: 2026-12-26 · Status: Accepted (with spec 005)
- Decision: Octtum asks. "Keep working" hides the window on macOS and minimizes it elsewhere, where there is no Dock to
  bring it back. "Pause and quit" stops the agents and leaves the run ready to continue. A shutdown of the system does not ask.

## ADR-031 — Two engines behind one function
- Date: 2026-12-26 · Status: Accepted (with spec 006, after the proof in `docs/OPENCODE.md`)
- Decision: a model written as `service/model` names its service. Anthropic models run in Claude Code, all others in OpenCode, which is
  pinned to one version and comes with Octtum. A name without a service is a model of Claude Code with the person's login.
- Consequence: the package grows by about 180 MB before compression. `settings` (hooks) only works with Claude Code.

## ADR-032 — Trouble with an account pauses the run
- Date: 2026-12-26 · Status: Accepted (with spec 006)
- Decision: a refused key, no credit, an unknown model or no connection pauses the run, says why and uses no attempt.
- Reason: none of them is a fault of the agent, and every other task of that service would fail in the same way.

## ADR-033 — Keys are masked where files are written
- Date: 2026-12-26 · Status: Accepted (with spec 006)
- Decision: the event log and the raw output replace every known key by `[key]`. A session whose memory holds a key is deleted.
- Reason: agents run commands, so one of them can print the key of its own engine.

## ADR-034 — Where keys are kept
- Date: 2026-12-26 · Status: Accepted (with spec 006)
- Decision: the app encrypts keys with the system's own store (Electron `safeStorage`). Where a Linux system has none, a key lasts until the
  app closes. The page can replace or remove a key and never receives it. `octtum` in a terminal reads the usual variables, such as `OPENAI_API_KEY`.
- A connection is saved only after the service lists its models with that key. This costs nothing and does not prove that there is credit.
- An old key is never sent to a new address, and only this computer can be reached without https.

## ADR-035 — The Architect works in a copy, and only its plan is taken
- Date: 2026-12-26 · Status: Accepted (with spec 007)
- Decision: the draft is a git worktree in `.worktrees/architect`. The Architect reads and writes files there and cannot run commands.
  Only new files are accepted: tasks, and tests listed under `protected`. Approval copies them into the project in one commit that leaves
  the person's own changes alone, and never replaces a file.
- Reason: tests need to sit in their real place to run, and nothing in the project may change before the approval.
- Every state of the draft is a commit kept by `refs/octtum/architect`, so the plan survives the loss of the copy.

## ADR-036 — A test of the plan has to fail before the work
- Date: 2026-12-26 · Status: Accepted (with spec 007)
- Decision: the plan can be approved only after its commands ran in the copy and all failed. The person starts this check and sees the
  commands first, because an agent wrote them.
- Limit: a test can also fail for the wrong reason, such as a typing mistake. The run shows that later, when the task cannot pass.

## ADR-037 — Each criterion says in plain words what it proves
- Date: 2026-12-26 · Status: Accepted (with spec 007)
- Decision: `acceptance` has an optional `proves`, a list of sentences. The Architect must fill it.
- Reason: a person who does not read code approves the plan by these sentences.

## ADR-038 — No sample project, a tutorial instead
- Date: 2026-12-26 · Status: Accepted (asked for by the owner)
- Decision: the app does not bring or create a sample project. A tutorial page explains the six steps with the real labels of the screens.

## ADR-039 — The run is a canvas of chats, and the app has a side bar
- Date: 2026-12-26 · Status: Accepted (design chosen by the owner)
- Decision: a run is shown as blocks joined by wires that start at the octopus. A task in progress is an open chat that names its AI and the program it runs in; the others are small. The same facts stay below as a table, for the keyboard and screen readers. Navigation is a side bar that folds.
- An idea typed on the first screen waits in the Architect's message box. Nothing is sent or spent until the person sends it. (Changed by ADR-043.)

## ADR-040 — A run ends with what to do next
- Date: 2026-12-26 · Status: Accepted (asked for by the owner)
- Decision: a finished run offers to merge into the branch it started from, to go on with the Architect, or to open a pull request. Tasks are
  joined in a throwaway copy, where the checks of all of them run together. The project changes only if that passes, and only by moving the
  branch forward, so git refuses instead of losing work that is not committed.
- A pull request goes through `git push` and the person's own `gh`. Without `gh`, the branch is sent and the page of GitHub opens the rest.
  A run that started from the main branch is sent in a new branch, and the main one does not move. Nothing is sent before the person confirms.
- Reason: tasks that pass alone can break one another, and a branch per task left the person without a next step.

## ADR-041 — A person can add to a task or interrupt it
- Date: 2026-12-26 · Status: Accepted (asked for by the owner)
- Decision: a note stops the session in progress and resumes it with the note, because `claude -p` reads its message only once. It does not
  count as an attempt. A note that arrives during the tests gives the task one more turn, even if they passed. Notes stay in the state until an
  attempt that read them ends, so closing the app does not lose them. An interrupted task waits for the person and the others go on.
- Comparisons refuse both, because help would change the result.

## ADR-042 — Suggested setups come from rules, not from an AI
- Date: 2026-12-26 · Status: Accepted (asked for by the owner)
- Decision: three setups are computed from the task files: how many tasks can go on together, their size, and whether their tests are
  protected. The limit in the settings still holds, and a setup written in the project wins.
- Limit: these are rules of thumb, not measured. A comparison (`octtum compare`) is the way to measure.

## ADR-043 — Questions come with three answers, and the first idea is sent at once
- Date: 2026-12-26 · Status: Accepted (asked for by the owner)
- Decision: the Architect ends a question with three `OPTION:` lines, its favourite first. The person can also write another answer.
  An idea typed on the first screen is sent as soon as its folder is chosen.

## ADR-044 — Removing a project only takes it off the list
- Date: 2026-12-27 · Status: Accepted (asked for by the owner)
- Decision: the right button on a project of the side bar removes it from the list. The folder, its runs and the conversation stay, so opening
  the folder again brings everything back, and there is no question before it. The open project can go too, but not while agents work in it.
- Builds go to `dist/installers.noindex`: Spotlight skips folders with that ending, so a build does not look like another installed Octtum.

## ADR-045 — Each plan of the Architect has its own session
- Date: 2026-12-27 · Status: Accepted
- Decision: approving a plan ends the session of the agent. The next message starts another one, with the whole conversation as text.
- Reason: in a real project the second plan began with about 160 thousand tokens left from the first one, and the session had to be summarised
  in the middle, which took 55 of the 425 seconds. Files are read again when needed, because the project changed in the meantime.
- The screen shows how long the Architect has been working, because a big plan takes minutes.

## ADR-046 — The task files leave the branch when they have served their purpose
- Date: 2026-12-27 · Status: Accepted (asked for by the owner)
- Decision: after a merge, the person can delete the task files, in one commit. A pull request leaves them out unless the person unticks it.
  Only the folders that the Architect made count, and only when every task in them passed or was cancelled. The tests stay.
- The commit is made beside the project and the branch only moves forward, so changes that are not committed are never lost.

## ADR-047 — The person's AI writes the pull request, and GitHub CLI opens it
- Date: 2026-12-27 · Status: Accepted (asked for by the owner)
- Decision: the AI of the run writes the title and the description, without tools, from the commits, the changes and the finished tasks of the whole
  branch. It follows the template and the earlier pull requests of the project. Without them there is a standard: summary, what changes, how it was
  verified, pending. The person reads and changes it before anything is sent.
- GitHub is connected in the settings or beside the text, with the login of GitHub CLI (`gh auth login --web`). Octtum shows the code and never sees
  the key. Git config is not changed: `gh` only answers for the push of this branch. Without it, the page of GitHub opens already filled in.
- An error is always shown. Before, the app looked for `gh` with the list of folders from before it had found the person's programs, so it was never
  found, and that was silent.

## ADR-048 — A benchmark of what each run used
- Date: 2026-12-27 · Status: Accepted (asked for by the owner)
- Decision: a page adds up cost, tokens and time of each run by stage and by task, and compares two runs. The conversation with the Architect counts in the
  first run of its plan, and so does the text of the pull request. It is all read from files in `.octtum/`, on this computer.
- Shares follow the estimated cost, because a token read from the cache is much cheaper than a written one. When a service does not say the cost, tokens do.
- The forecast before a run is the middle half of what verified tasks used in the same project with the same models. It needs 3 of them.

## ADR-049 — Every test of the project at the end is a choice
- Date: 2026-12-27 · Status: Accepted (asked for by the owner)
- Decision: the checks of each task always run. The Architect only says which command runs every test, and Octtum asks the person, with one click,
  whether it runs when the work is joined. The answer is in the README of the plan. If the person already said it to the Architect, nothing is asked.
- The command has to pass before any work, in a copy without the new tests. At the end, a failure stops the join, and the person can still go on,
  because old tests can be unstable.

## ADR-050 — Releases from a tag, unsigned
- Date: 2026-12-27 · Status: Accepted (asked for by the owner)
- Decision: a tag `v<version>` tests and packages on the three systems and publishes the installers on GitHub, with checksums. File names have no version,
  so links to the last release never change. There is no automatic update.
- Without a paid certificate macOS and Windows warn on the first opening. `docs/INSTALL.md` says how to go on.

## ADR-051 — The installed app updates itself, except on macOS
- Date: 2026-12-28 · Status: Accepted (asked for by the owner). Changes the last point of ADR-050.
- Decision: 5 seconds after opening, and every 6 hours, the app asks GitHub for the last version. On Windows and in the Linux AppImage it downloads the
  file with `electron-updater`, checks its sum and installs it when the person clicks or closes Octtum. The `.deb` only installs after a click, because the
  system asks for the password. It never installs while agents work.
- macOS only lets an app with a paid certificate replace itself, so there the app shows a notice and a button that downloads the file.
- Nothing about the person or the projects is sent, and the search can be turned off in Settings. The window still has no access to the network.
- Files are downloaded whole: names do not change between versions, and pieces of two versions could be mixed up.
- Before a release, CI installs the app on Windows and Linux and updates it for real (`test/update.ts`). The `.deb` is not covered.

## ADR-052 — Separate tasks go around the octopus
- Date: 2026-12-29 · Status: Accepted (design chosen by the owner). Completes ADR-039.
- Decision: up to 12 tasks go around the octopus, at most 5 above, 5 below and 1 sequence at each side. From 13 on, they go to its two sides. Linked tasks
  stay together, joined by wires, in levels that move away from the octopus. When every task is linked, the canvas still goes from left to right.
- Reason: 11 separate tasks in one column left most of a wide window empty, and their text was too small to read.
- Since 2026-12-30, when all the tasks wait for a single one, that base stays in the middle, under the octopus, and the same rules place the rest around it.
- The zoom keeps room for the tasks that can work at the same time, so the view stays still while chats open and close.
