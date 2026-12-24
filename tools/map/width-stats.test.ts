import assert from 'node:assert/strict';
import { test } from 'node:test';
import { widthStats } from './width-stats.ts';

test('the carriageways of divided streets are counted on their own: with a width, and how much of them is close to it', () => {
  const kind = '6m Strasse';
  const [s] = widthStats([
    { line: { kind, width: 8, classWidth: 7, widthSource: 'measured', widthClose: 0.75, leftEdge: true }, length: 200 },
    { line: { kind, width: 8, classWidth: 7, widthSource: 'structure', leftEdge: true }, length: 50 },
    { line: { kind, width: 7, leftEdge: true }, length: 100 },
    { line: { kind, width: 7.5, classWidth: 7, widthSource: 'measured', widthClose: 0.1 }, length: 1000 },
  ]);
  assert.deepEqual(s!.divided, { length: 350, known: 250, checked: 200, close: 150 });
  assert.equal(s!.length, 1350);
  assert.equal(widthStats([{ line: { kind, width: 7 }, length: 10 }])[0]!.divided, undefined);
});
