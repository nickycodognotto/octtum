import assert from 'node:assert/strict'
import { test } from 'node:test'
import { slug } from '../src/slug.js'

test('slug', () => {
  assert.equal(slug('Olá, Mundo!'), 'ola-mundo')
  assert.equal(slug('  Node 24 -- what is new?  '), 'node-24-what-is-new')
  assert.equal(slug('***'), '')
})
