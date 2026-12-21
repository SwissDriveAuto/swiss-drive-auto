import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MultiPolygon } from '../lib/geometry.ts';
import { cantonsOfBlock, mergeCells, resolveSelection, withMargin } from './select.ts';
import { parseBlockId } from '../lib/blocks.ts';

// A fictional canton: a 3 × 2 km rectangle whose east edge lies on the border of two blocks (E 2 608 km).
const SQUARE: MultiPolygon = [[[[2605000, 1203000], [2608000, 1203000], [2608000, 1205000], [2605000, 1205000], [2605000, 1203000]]]];

test('a block id selects the whole block', () => {
  const sel = resolveSelection({ blocks: ['2592-1200'] });
  assert.equal(sel.length, 1);
  assert.equal(sel[0]!.cells.length, 256);
});

test('a canton selects its cells plus the margin, split over the blocks they fall in', () => {
  const sel = resolveSelection({ cantons: [{ code: 'XX', polygon: SQUARE }] });
  assert.deepEqual(sel.map((s) => s.block.id), ['2592-1200', '2608-1200']);
  // 3 × 2 cells plus a ring of 1: 5 × 4 = 20 cells, 4 of them (one column) east of the block border
  assert.equal(sel[0]!.cells.length, 16);
  assert.deepEqual(sel[1]!.cells, ['2608,1202', '2608,1203', '2608,1204', '2608,1205']);
});

test('margin 0 keeps only the canton cells', () => {
  const sel = resolveSelection({ cantons: [{ code: 'XX', polygon: SQUARE }], margin: 0 });
  assert.deepEqual(sel.map((s) => s.cells.length), [6]);
});

test('blocks and cantons merge into one list of blocks', () => {
  const sel = resolveSelection({ cantons: [{ code: 'XX', polygon: SQUARE }], blocks: ['2592-1200'] });
  assert.deepEqual(sel.map((s) => [s.block.id, s.cells.length]), [['2592-1200', 256], ['2608-1200', 4]]);
});

test('around a point takes the blocks of the square', () => {
  assert.deepEqual(resolveSelection({ around: [{ e: 2600000, n: 1208000, radius: 9000 }] }).map((s) => s.block.id), ['2576-1184', '2576-1200', '2576-1216', '2592-1184', '2592-1200', '2592-1216', '2608-1184', '2608-1200', '2608-1216']);
});

test('withMargin adds the square ring; mergeCells only grows', () => {
  assert.equal(withMargin(['0,0'], 1).length, 9);
  assert.equal(withMargin(['0,0'], 0).length, 1);
  assert.deepEqual(mergeCells(['1,0', '0,0'], ['0,0', '0,1']), ['0,0', '1,0', '0,1']);
});

test('cantonsOfBlock lists the cantons a block meets', () => {
  assert.deepEqual(cantonsOfBlock(parseBlockId('2608-1200'), [{ code: 'XX', polygon: SQUARE }]), [], 'only touching the border');
  assert.deepEqual(cantonsOfBlock(parseBlockId('2592-1200'), [{ code: 'XX', polygon: SQUARE }]), ['XX']);
});

test('single cells select only themselves, in the blocks that hold them', () => {
  const sel = resolveSelection({ cells: ['2608,1203', '2607,1203', '2607,1202'] });
  assert.deepEqual(sel.map((s) => [s.block.id, s.cells]), [['2592-1200', ['2607,1202', '2607,1203']], ['2608-1200', ['2608,1203']]]);
});
