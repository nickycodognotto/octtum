# 005 - Desktop app

Status: Approved (2026-12-26), implemented on macOS; see Progress · Depends on: 004

## Goal
Someone downloads Octtum, installs it like any other program on macOS, Windows or Linux, opens it from an icon and
uses it without a browser, without a terminal and without installing Node. It is software, not a website.

## Shape
Electron (ADR-006): its own window, icon, menu and Dock or taskbar entry. The screens of 004 are reused inside the
window and talk to the engine through Electron's internal channel. **The app opens no browser, has no address and starts
no web server.** The engine does not change. The `octtum` command keeps working; `octtum ui`, which uses the
browser, stays only as a development tool.

- The window has no Node access: context isolation and sandbox on, navigation locked to the app's own files. Only links to
  outside pages, such as a service's page for creating a key, open in the browser.
- The interface is bundled when the installer is built, so esbuild is not shipped (amends ADR-019 for the app only).

## What changes for the user
1. **Projects**: the app opens on a list of recent projects, with "Open a folder". Today the folder comes from the terminal.
2. **What Octtum is for**: the first screen says it in one sentence and shows the three steps (describe tasks, agents
   work, Octtum checks) before asking for anything.
3. **What is missing**: git and the chosen AI engine are detected, with instructions for each system. Programs started
   from an icon do not get the terminal's `PATH`, so the usual install places are searched too.
4. **System notifications** when a run ends or needs a person.
5. **Closing the window during a run** asks: keep running in the background, or pause and quit.
6. **Settings**: language, how many agents at once, engines (006).

## Installers
Built by GitHub Actions (ADR-010): `.dmg` for macOS (Apple silicon and Intel), `.exe` for Windows, `.AppImage` and
`.deb` for Linux. Installing by terminal is also offered, starting with Homebrew on macOS (`brew install`), from
Octtum's own list (tap): Homebrew's main list was announced to refuse unsigned apps from September 2026. The first version is unsigned, and the download page says which warning each system shows and why.
Signing on macOS needs a paid Apple account; on Windows, SignPath offers free signing to accepted open source projects.

## Windows and Linux
Only macOS was ever tested. The test suite must pass on the three systems in CI before any installer is offered. Known
work: stopping a whole process tree, `caffeinate` equivalents (Electron `powerSaveBlocker`), paths, line endings, and
acceptance commands, which run in a different shell on Windows.

## Acceptance criteria
1. On a clean machine of each system, install, open and finish the sample project without a terminal, apart from
   installing git and an engine.
2. The full test suite passes in CI on macOS, Windows and Linux.
3. An automated test opens the packaged app and runs the sample with the fake engine on the three systems.
4. Quitting during a run never leaves agents running unnoticed, and the run can be resumed.
5. Pages inside the window cannot reach Node or leave the app's own files, and the app listens on no network port.

## Progress (2026-12-26)
- macOS, Apple silicon: criteria 3, 4 and 5 proven by `test/app.test.ts` on the packaged app. The sample was also run in it with
  the real Claude Code (4 of 4), opened by the system and not from a terminal. Criterion 1 still needs a clean machine.
- Not proven yet: Windows, Linux and Intel Macs. The workflow in `.github/workflows/test.yml` runs after the first push.
- Notifications are proven up to the call to the system. macOS may refuse them in an unsigned app; the Dock icon then bounces.
- Missing: the Homebrew tap, which needs a published release.

## Out of scope
Automatic updates, app stores, mobile.

## Risks
- A real Windows machine is needed to test the first installer; CI does not show what a person sees.
- Publishing installers is a manual step that the owner authorises.
