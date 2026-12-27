# Installing Octtum

Download the file for your system from the [last release](https://github.com/nickycodognotto/octtum/releases/latest).
To make the installers yourself, run `npm install && npm run dist`.

You also need [git](https://git-scm.com) and [Claude Code](https://claude.com/claude-code), logged in. The first screen
of Octtum says which one is missing and how to install it. Node is not needed.

## Why the system shows a warning
The first versions are not signed with a paid certificate, so the system cannot say who made them. Install only a file
that came from this project. The names of the buttons may change between versions of each system.

| System | File | What appears | What to do |
|---|---|---|---|
| macOS | `.dmg` | "Apple could not verify…" | Drag Octtum to Applications and open it once. Then System Settings > Privacy & Security > Open Anyway |
| Windows | `.exe` | "Windows protected your PC" | More info > Run anyway |
| Linux | `.deb` | Nothing | `sudo apt install ./Octtum-linux-amd64.deb` |
| Linux | `.AppImage` | Nothing | Allow it to run as a program, then open it |
