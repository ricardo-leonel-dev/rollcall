import test from 'node:test';
import assert from 'node:assert/strict';

test('fails on purpose', () => {
  assert.fail('the fast suite must drop its databases when a file fails');
});
