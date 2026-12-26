---
id: reading-time
title: Estimate the reading time
depends_on: [word-count]
acceptance:
  - name: reading time tests
    command: node --test tests/reading-time.test.js
---
Create `src/reading-time.js` with `readingTime(text)`. It returns whole minutes at 200 words per minute, rounded up,
and 0 for an empty text. Use `wordCount` from `src/word-count.js`.
