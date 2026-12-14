import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLOCK_SIZE, blockAt, blockCells, blockOf, blockOfCell, blockRect, blocksAround, blocksForPolygon, blocksInRect, parseBlockId } from './blocks.ts';
import type { MultiPolygon } from './geometry.ts';

test('block ids are the south-west corner in km', () => {
  assert.deepEqual(parseBlockId('2592-1200'), { id: '2592-1200', e: 2592000, n: 1200000 });
  assert.deepEqual(blockRect(parseBlockId('2592-1200')), { minE: 2592000, minN: 1200000, maxE: 2608000, maxN: 1216000 });
  assert.throws(() => parseBlockId('2593-1200'), /not a block corner/);
  assert.throws(() => parseBlockId('ti'), /not a block id/);
});

test('blockOf snaps a point to its block, edges belong to the block east and north', () => {
  assert.equal(blockOf(2592000, 1200000).id, '2592-1200');
  assert.equal(blockOf(2607999, 1215999).id, '2592-1200');
  assert.equal(blockOf(2608000, 1216000).id, '2608-1216');
  assert.equal(blockOf(2463000, 1055000).id, '2448-1040', 'west and south of the anchor too');
});

test('blocksInRect lists the blocks a rectangle meets, not the ones it only touches', () => {
  assert.deepEqual(blocksInRect({ minE: 2592000, minN: 1200000, maxE: 2608000, maxN: 1216000 }).map((b) => b.id), ['2592-1200']);
  assert.deepEqual(blocksInRect({ minE: 2600000, minN: 1204000, maxE: 2610000, maxN: 1217000 }).map((b) => b.id), ['2592-1200', '2608-1200', '2592-1216', '2608-1216']);
});

test('blocksAround takes the square of the radius', () => {
  assert.equal(blocksAround(2600000, 1208000, 1000).length, 1);
  assert.equal(blocksAround(2600000, 1208000, BLOCK_SIZE).length, 9);
});

test('blocksForPolygon leaves out the blocks of the bounding box the polygon misses', () => {
  // a thin diagonal triangle across three blocks of a 2 × 2 box
  const tri: MultiPolygon = [[[[2592500, 1200500], [2623000, 1231000], [2592500, 1201500], [2592500, 1200500]]]];
  assert.deepEqual(blocksForPolygon(tri).map((b) => b.id).sort(), ['2592-1200', '2592-1216', '2608-1216'].sort());
});

test('a block has 256 cells of 1 km, each mapping back to it', () => {
  const b = blockAt(2592000, 1200000);
  const cells = blockCells(b);
  assert.equal(cells.length, 256);
  assert.equal(cells[0], '2592,1200');
  assert.equal(cells.at(-1), '2607,1215');
  assert.ok(cells.every((c) => blockOfCell(c).id === b.id));
});
