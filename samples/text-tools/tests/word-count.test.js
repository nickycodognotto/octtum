import assert from 'node:assert/strict'
import { test } from 'node:test'
import { wordCount } from '../src/word-count.js'

test('word count', () => {
  assert.equal(wordCount('one two\n three\tfour '), 4)
  assert.equal(wordCount(''), 0)
  assert.equal(wordCount('   '), 0)
})
