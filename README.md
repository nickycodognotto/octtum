# Cadenza

Runs a folder of task specs with parallel Claude Code agents, and calls a task done only when its acceptance
commands pass.

> Status: the runner (001) and the harness comparison (002) work from the terminal. Next: a public experiment
> and an interface. See `specs/`.

## How it works
1. You write tasks as Markdown files with acceptance commands.
2. Each task runs in its own git worktree and branch, in dependency order, a few at a time.
3. Cadenza runs the commands itself. A failure goes back to the agent, up to 2 times; then it needs you.
4. You review the branches. Cadenza never merges or pushes.

## Use
Needs Node 24.8+, git and a logged-in Claude Code. No API key.

```sh
npm install && npm link
cd your-project
cadenza check tasks
cadenza run tasks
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
protected:
  - tests/acceptance/**
---
Add an endpoint that exports the orders of a month as CSV.
```

Optional `.cadenza/config.yaml`: `concurrency` (3), `setup` (such as `npm ci`), `base`, `model`,
`permission_mode`, `allowed_tools`, `protected`.

When a task needs you: `cadenza retry <run> <task> -m "hint"`, or fix it in its worktree and run
`cadenza verify <run> <task>`.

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
cadenza compare experiment.yaml   # shows how many agent sessions it may use, then asks
```

Add `hidden_tests: [path]` to keep acceptance tests out of the agents' sight until the check.
A configuration accepts `model`, `reviewer`, `instructions` (`project`, `none` or a file), `settings` (a Claude
Code settings file, for hooks), `allowed_tools` and `permission_mode`. Tasks must be independent. Agents are not
told that they are being compared.

**Safety.** Agents and acceptance commands run with your user's permissions. Run only task files you trust.
Your global CLAUDE.md, hooks and MCP servers are not loaded into the agents.

## Development
`npm test` uses a fake Claude Code and spends no quota. `npm run typecheck` checks types.

## License
MIT. See `LICENSE`.
