import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SplitQuestion } from './split-question.ts';

test('it counts 5 4 3 2 1 0, and at 0 it is a no', () => {
  const q = new SplitQuestion();
  assert.equal(q.open, false);
  q.ask();
  const seen: number[] = [];
  let answered = 0;
  while (q.open) {
    if (seen.at(-1) !== q.count) seen.push(q.count);
    if (q.answerable) answered += 0.1;
    q.update(0.1);
  }
  assert.deepEqual(seen, [5, 4, 3, 2, 1, 0]);
  assert.ok(Math.abs(answered - 5) < 0.15, 'five seconds to answer');
});

test('a new question begins again, and one that is dropped is gone', () => {
  const q = new SplitQuestion();
  q.ask();
  q.update(3);
  assert.equal(q.count, 2);
  q.ask();
  assert.equal(q.count, 5);
  q.drop();
  q.update(1);
  assert.deepEqual([q.open, q.answerable], [false, false]);
});
