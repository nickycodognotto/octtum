---
id: word-count
title: Count the words of a text
acceptance:
  - name: word count tests
    command: node --test tests/word-count.test.js
---
Create `src/word-count.js` with `wordCount(text)`. Words are separated by any white space. An empty text has 0 words.
