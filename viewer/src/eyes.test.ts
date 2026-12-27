import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LastEyes, nearestEye } from './eyes.ts';

test('the nearest eye counts', () => {
  assert.equal(nearestEye([], 0, 0), Infinity);
  assert.equal(nearestEye([{ x: 3, z: 4 }], 0, 0), 5);
  assert.equal(nearestEye([{ x: 300, z: 0 }, { x: 3, z: 4 }], 0, 0), 5);
});

test('it is time for another look when an eye has moved, came or went', () => {
  const last = new LastEyes();
  const [a, b] = [{ x: 0, z: 0 }, { x: 1000, z: 0 }];
  assert.ok(last.moved([a], 20), 'never looked');
  last.take([a]);
  assert.ok(!last.moved([{ x: 12, z: 16 }], 20));
  assert.ok(last.moved([{ x: 12, z: 17 }], 20));
  assert.ok(last.moved([a, b], 20), 'one came');
  last.take([a, b]);
  assert.ok(!last.moved([a, b], 20));
  assert.ok(last.moved([a, { x: 1000, z: 21 }], 20));
  assert.ok(last.moved([a], 20), 'one went');
  last.take([b]);
  assert.ok(!last.moved([b], 20));
  last.forget();
  assert.ok(last.moved([b], 20));
});
