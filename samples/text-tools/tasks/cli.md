---
id: cli
title: Put the tools in a command
depends_on: [slug, reading-time]
acceptance:
  - name: command tests
    command: node --test tests/cli.test.js
---
Create `src/cli.js`, run as `node src/cli.js "<title>" "<text>"`. It prints one line of JSON with `slug` and `minutes`,
using the existing tools. Without both arguments it prints how to use it to standard error and ends with code 2.
