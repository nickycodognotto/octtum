import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readingTime } from '../src/reading-time.js'

test('reading time', () => {
  assert.equal(readingTime(''), 0)
  assert.equal(readingTime('one'), 1)
  assert.equal(readingTime('word '.repeat(200)), 1)
  assert.equal(readingTime('word '.repeat(201)), 2)
})
