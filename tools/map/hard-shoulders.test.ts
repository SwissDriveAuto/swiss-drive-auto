import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldersOf } from './hard-shoulders.ts';

const places = (widths: readonly (number | null)[]): [number, number | null][] => widths.map((w, i) => [i * 10 + 5, w]);
const of = (widths: readonly (number | null)[]) => shouldersOf(0, widths.length * 10, places(widths), 0.25, 2.9);

test('one width where the survey has one, between the limits', () => {
  assert.deepEqual(of(Array(60).fill(2.1)), [{ from: 0, to: 600, width: 2 }]);
  assert.equal(of(Array(60).fill(-1))![0]!.width, 0.25, 'none: only the edge of the road');
  assert.equal(of(Array(60).fill(9))![0]!.width, 2.9, 'a rest area is no shoulder');
});

test('it changes where the survey does, and a single place does not count', () => {
  const got = of([...Array(30).fill(2.5), ...Array(30).fill(0.5)])!;
  assert.deepEqual(got.map((s) => [s.from, s.to, s.width]), [[0, 300, 2.5], [300, 600, 0.5]]);
  assert.equal(of([...Array(20).fill(2.5), 0, ...Array(20).fill(2.5)])!.length, 1);
});

test('what the survey does not know is like the road around it, else nothing is said', () => {
  const around = places([...Array(10).fill(1.5), ...Array(10).fill(null), ...Array(10).fill(1.5)]);
  assert.deepEqual(shouldersOf(100, 200, around, 0.25, 2.9), [{ from: 100, to: 200, width: 1.5 }]);
  assert.equal(of(Array(60).fill(null)), undefined);
});
