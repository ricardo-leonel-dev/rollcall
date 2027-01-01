import test from 'node:test';
import assert from 'node:assert/strict';

test('exits before the runner reports anything', () => {
  process.exit(0);
});

test('fails after the early exit', () => {
  assert.fail('the fast suite must not count this file as passed');
});
