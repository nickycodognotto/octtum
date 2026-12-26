---
id: slug
title: Turn a title into a web address
acceptance:
  - name: slug tests
    command: node --test tests/slug.test.js
---
Create `src/slug.js` with `slug(title)`. It returns the title in lower case, without accents, with every run of
other characters replaced by one hyphen, and no hyphen at the start or the end.
`slug('Olá, Mundo!')` is `ola-mundo`.
