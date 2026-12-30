<img src="assets/icon/octtum.svg" width="128" height="128" alt="Octtum logo: a mint pixel octopus with eight arms">

# Octtum

Several AI agents work on your project at the same time, and a task is done only when its tests pass.
A desktop app for macOS, Windows and Linux. Free and open source.

https://github.com/user-attachments/assets/b8ae87cf-de9a-4fd1-8c9e-3a7d2a2c0fc1

A real project from idea to merge, in 75 seconds. The screens are in Portuguese; the app also speaks English. [Full quality](https://github.com/nickycodognotto/octtum/releases/download/video/octtum-video.mp4)

## Download
| System | File |
|---|---|
| macOS, Apple chip | [Octtum-mac-arm64.dmg](https://github.com/nickycodognotto/octtum/releases/latest/download/Octtum-mac-arm64.dmg) |
| macOS, Intel | [Octtum-mac-x64.dmg](https://github.com/nickycodognotto/octtum/releases/latest/download/Octtum-mac-x64.dmg) |
| Windows | [Octtum-win-x64.exe](https://github.com/nickycodognotto/octtum/releases/latest/download/Octtum-win-x64.exe) |
| Linux, Debian or Ubuntu | [Octtum-linux-amd64.deb](https://github.com/nickycodognotto/octtum/releases/latest/download/Octtum-linux-amd64.deb) |
| Linux, others | [Octtum-linux-x86_64.AppImage](https://github.com/nickycodognotto/octtum/releases/latest/download/Octtum-linux-x86_64.AppImage) |

The system shows a warning the first time, because there is no paid certificate yet: [how to open it](docs/INSTALL.md).
You also need [git](https://git-scm.com) and [Claude Code](https://claude.com/claude-code), logged in. The first screen says what is missing.

> Early version. It was used on real projects on a Mac with Claude. On Windows and Linux only the automatic tests have run, and
> other AIs were tested with a simulated service.

## How it works
1. You tell the Architect your idea. It writes the tasks and the tests that prove them, and you approve the plan.
2. Each task runs in its own copy of the project (a git worktree and branch), in order of dependency, a few at a time.
3. Octtum runs the tests itself. A failure goes back to the agent, up to 2 times; then it needs you.
4. You review the work. Merging it or opening a pull request happens only when you ask, after the tests run on everything together.

## The Architect
No specs yet? Describe the idea, or add your documents, and the Architect writes the tasks and their tests with you.
Beside the chat you see the tasks, their order and, in plain sentences, what each test checks. It works in a copy of the
project: only when you approve are the files copied into it, in one commit. Before that, Octtum runs the tests of the plan
to confirm that they fail today, because a test that already passes proves nothing.

The tests of each task always run. If your project has more tests, Octtum asks whether all of them should run too when the work is joined.

## Benchmark
What each run used: estimated cost, tokens and time, split by stage (planning, doing, reviewing, fixing, pull request) and by task. Two runs can be
compared side by side. After 3 tasks in a project, Octtum also says before a run how much it should use.

## Which AI
Claude models use your login in Claude Code. In Settings you can also connect Anthropic, OpenAI, Google, OpenRouter, Ollama or any
service that speaks the OpenAI API, with your own key. Those run in [OpenCode](https://opencode.ai), which comes with Octtum
and does not use your own OpenCode settings. A model is written `service/model`, such as `openai/<model>`; the worker and the
reviewer can be different. So far this was tested with a simulated service (see `docs/OPENCODE.md`).

Keys are encrypted by your system. Agents run commands and could read the key they work with: use one with a spending limit.

## Use from the terminal
Needs Node 24.8+, git and a logged-in Claude Code. No API key.

```sh
npm install && npm link
cd your-project
octtum ui            # everything below, in the browser
octtum check tasks   # or from the terminal
octtum run tasks
```

A task file:

```markdown
---
id: export-csv
title: Export orders as CSV
depends_on: [orders]
acceptance:
  - name: export tests
    command: npm test -- export
    proves: [A month without orders gives a file with only the header.]  # optional, for people
protected:
  - tests/acceptance/**
---
Add an endpoint that exports the orders of a month as CSV.
```

The `README.md` of the folder can begin with `all_tests: <command>` and `run_all_tests: true`, between `---` lines, to run every test
of the project when the work is joined.

Optional `.octtum/config.yaml`: `concurrency` (3), `setup` (such as `npm ci`), `base`, `model`,
`permission_mode`, `allowed_tools`, `protected`.

When a task needs you: `octtum retry <run> <task> -m "hint"`, or fix it in its worktree and run
`octtum verify <run> <task>`.

## Compare setups
Run the same tasks under several configurations and get a report with verified rate, time, tokens and failures.

```yaml
# experiment.yaml
name: is-a-reviewer-worth-it
tasks: ./tasks
repetitions: 3
configs:
  solo: { model: sonnet }
  reviewed: { model: sonnet, reviewer: { model: opus } }
```

```sh
octtum compare experiment.yaml   # shows how many agent sessions it may use, then asks
```

Add `hidden_tests: [path]` to keep acceptance tests out of the agents' sight until the check.
A configuration accepts `model`, `reviewer`, `instructions` (`project`, `none` or a file), `settings` (a Claude
Code settings file, for hooks), `allowed_tools` and `permission_mode`. Tasks must be independent. Agents are not
told that they are being compared.

## Show a run to someone
`octtum export <run> --out <folder>` writes a recording: a static page that replays the run, with nothing to
install and no quota used. What agents wrote, code changes, paths, names and secrets are left out. It only writes
files; publishing them is up to you, after reading them.

**Updates.** On Windows and Linux the app downloads new versions by itself; on a Mac it tells you and gives you the file. It only asks GitHub for the last
version, and Settings can turn that off.

**Safety.** The app opens no network port, and `octtum ui` only answers this computer, through the link that it prints. Agents and acceptance commands run with your user's permissions. Run only task files you trust.
Your global CLAUDE.md, hooks and MCP servers are not loaded into the agents.

## Development
`npm test` uses a fake Claude Code and spends no quota; the interface tests need Google Chrome.
`npm run typecheck` checks types. `octtum ui` bundles `src/ui` when it starts: restart it to see a change.
`npm install && npm run app` opens the app, `npm run pack` packages it and `npm run dist` makes the installers for your system.
To publish a version, change it in `package.json` and push the tag `v<version>`.
`OCTTUM_APP=<program> node --test test/app.test.ts` tests a packaged app.

## License
MIT. See `LICENSE`.
