# 004 - Interface

Status: Approved (2026-12-26), implemented; criteria 1 to 3 need people · Depends on: 001, 002, and a small sample project bundled here · Visual reference: private mock "Cadenza Bench"
(https://claude.ai/artifact/YZcwb639sWFJ1U5cnFtD6b)

## Goal
Someone who has never seen Cadenza understands what is happening, what needs them and what to do next.
Usability is a requirement, not polish.

## Shape
`cadenza ui` starts a local server bound to 127.0.0.1 and opens the browser. It reads the event log from 001
and pushes updates over WebSocket. The CLI keeps working without it. Electron packaging comes later.
Runs started from the interface are controlled there. A run started in a terminal is shown read-only, with
the command to use instead of each action.

## Screens
1. **Start**: explains the two things you can do (run tasks, compare setups) and offers a sample project.
   Checks that `claude` is installed and logged in and that the folder is a git repository, and says how to
   fix what is missing. Says that the sample uses plan quota.
2. **New run**: three steps: pick the task folder, choose the setup, review and start. Validation errors
   appear next to the file concerned. Shows how many agent executions will happen before starting.
3. **Monitor**: progress bar, task table, a graph of the tasks and their dependencies, and the "Needs you" list with the reason and the next action.
4. **Task detail**: the attempts in order (dev, reviewer, verification), a readable activity log, acceptance criteria with their command output,
   and the branch and diff to review.
5. **Report**: the 002 report, in the language of the interface.

## Replay
A recorded run can be watched in the same Monitor and Task detail screens, read-only, with play, pause, speed
and a timeline to jump along. Someone evaluating Cadenza opens a link and sees it work, with nothing to
install and no quota used.

- `cadenza export <run> --out <folder>` writes a static site: the interface plus a cleaned copy of the events.
- The export uses an allowlist of fields. What agents and reviewers wrote and code changes are never included; local paths, user names and
  environment values are removed. It lists what it will contain and asks for confirmation.
- A permanent label says that this is a recording, with its date and the real duration. Skipped waiting time
  is marked, so the speed is not misleading.
- Actions that need the engine are absent, not disabled.
- Exporting only writes files. Publishing them is a manual step.

## Actions
Start, pause, resume, cancel a task, retry with a message to the agent, copy the branch name, open the
worktree. Approving a permission during a run is a **second slice**: it first needs a proven way to answer
Claude Code prompts from the host; until then the screen shows the denial and offers to retry with the tool
allowed.

## Usability rules
- Plain words: "Needs you", "Passed", "Failed". Any term such as worktree or harness has a one-line
  explanation where it appears.
- Each screen has one primary action.
- Every empty, loading and error state says what happened and what to do.
- State is never shown by colour alone. Full keyboard use, visible focus, AA contrast.
- Destructive actions ask for confirmation and say what will be lost.
- Visual language: neutral dark, lines instead of floating cards, small radii, no pill tags, colour only for
  state. Interface text in Portuguese and English.

## Acceptance criteria
1. From the start screen and with no documentation, a first-time user starts the sample run in under 3 minutes.
2. In the monitor, the user names what needs them and why within 10 seconds.
3. Criteria 1 and 2 are tested with at least 3 people; problems found are recorded.
4. A state change appears on screen within 1 second of the event.
5. Reloading or reopening the page restores the same state.
6. The server refuses other machines, other web origins, unexpected `Host` headers and requests without the
   random token created at start. It can start agents, so another web page must not be able to command it.
7. An exported replay works from a static host, makes no request outside its own files, and ends in the same
   states as the original run.
8. An export of a run seeded with a fake secret, a home path and a user name contains none of them.
9. Automated accessibility check with no serious violations on every screen.
