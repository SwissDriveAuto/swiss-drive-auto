import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readNumber } from './number-field.ts';

it('a number field reads a comma and a point, and nothing that is no number', () => {
  assert.deepEqual(['12,5', '12.5', ' 40 ', '-3', '\u22123,5', '.5', '7,'].map(readNumber), [12.5, 12.5, 40, -3, -3.5, 0.5, 7]);
  for (const bad of ['', 'abc', '1e9', '1.234,5', '12 5', '-', ',']) assert.equal(readNumber(bad), undefined, bad);
});
