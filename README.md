<img src="assets/icon/octtum.svg" width="128" height="128" alt="Octtum logo: a mint pixel octopus with eight arms">

# Octtum

Runs a folder of task specs with parallel Claude Code agents, and calls a task done only when its acceptance
commands pass.

> Status: the runner (001), the harness comparison (002), the interface (004), the desktop app (005), any AI (006) and the Architect (007) work. The public experiment (003)
> is not published yet. 

## How it works
1. You write tasks as Markdown files with acceptance commands.
2. Each task runs in its own git worktree and branch, in dependency order, a few at a time.
3. Octtum runs the commands itself. A failure goes back to the agent, up to 2 times; then it needs you.
4. You review the work. At the end the app can merge it into your branch or open a pull request, only when you ask.

## The app
Octtum has its own window, for macOS, Windows and Linux. There is no public download yet: see `docs/INSTALL.md`.
From this folder: `npm install && npm run app`.

## The Architect
No specs yet? Describe the idea, or add your documents, and the Architect writes the tasks and their tests with you.
Beside the chat you see the tasks, their order and, in plain sentences, what each test checks. It works in a copy of the
project: only when you approve are the files copied into it, in one commit. Before that, Octtum runs the tests of the plan
to confirm that they fail today, because a test that already passes proves nothing.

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

**Safety.** The app opens no network port, and `octtum ui` only answers this computer, through the link that it prints. Agents and acceptance commands run with your user's permissions. Run only task files you trust.
Your global CLAUDE.md, hooks and MCP servers are not loaded into the agents.

## Development
`npm test` uses a fake Claude Code and spends no quota; the interface tests need Google Chrome.
`npm run typecheck` checks types. `octtum ui` bundles `src/ui` when it starts: restart it to see a change.
`npm run app` opens the app, `npm run pack` packages it and `npm run dist` makes the installers for your system.
`OCTTUM_APP=<program> node --test test/app.test.ts` tests a packaged app.

## License
MIT. See `LICENSE`.
