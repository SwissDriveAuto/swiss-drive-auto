import assert from 'node:assert/strict';
import { test } from 'node:test';
import { versionLines } from './hud.ts';

test('the version text of a host is one line of at most 32 characters, or none', () => {
  assert.deepEqual(versionLines(undefined), []);
  assert.deepEqual(versionLines('  \n '), []);
  assert.deepEqual(versionLines('7ca0d9d+'), ['7ca0d9d+']);
  assert.deepEqual(versionLines('<b>a</b>\nsecond line'), ['<b>a</b> second line']);
  const [long] = versionLines('🚗'.repeat(100));
  assert.equal(long, `${'🚗'.repeat(31)}…`);
});
