import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chainLines, decodeLine, encodeLine } from './overview.ts';

test('chainLines joins lines that meet end to end, in either direction', () => {
  const out = chainLines([
    [0, 0, 1, 0],
    [2, 0, 1, 0], // reversed, meets the end of the first
    [5, 5, 6, 6], // apart
    [0, 0, -1, 0], // meets the start of the first
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], [-1, 0, 0, 0, 1, 0, 2, 0]);
  assert.deepEqual(out[1], [5, 5, 6, 6]);
});

test('chainLines drops repeated points and lines of one point', () => {
  assert.deepEqual(chainLines([[3, 3, 3, 3], [0, 0, 0, 0, 1, 1]]), [[0, 0, 1, 1]]);
});

test('delta encoding round-trips', () => {
  const l = [120, 340, 125, 338, 90, 400];
  assert.deepEqual(encodeLine(l), [120, 340, 5, -2, -35, 62]);
  assert.deepEqual(decodeLine(encodeLine(l)), l);
});
