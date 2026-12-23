import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBlockId } from '../lib/blocks.ts';
import type { SwisstopoFiles } from '../map/sources.ts';
import { gridFor } from '../map/world/quadtree.ts';
import { blockBuildOptions, blockLayers, blockOrigin, filesRect } from './build.ts';

const NO_FILES: SwisstopoFiles = { terrain: [], imagery: [], buildings: [], roads: [], addresses: [], boundaries: [], heightsNational: [], additions: [] };
const B = parseBlockId('2592-1200');

test('a block builds as one root tile of the world grid, origin at its centre', () => {
  const o = blockBuildOptions({ block: B, cells: ['2592,1200'], files: NO_FILES, mapDir: '/maps', aerial: false });
  assert.deepEqual(o.area, { minE: 2592000, minN: 1200000, maxE: 2608000, maxN: 1216000 });
  assert.deepEqual(o.origin, blockOrigin(B));
  assert.deepEqual(o.origin, { e0: 2600000, n0: 1208000 });
  assert.equal(o.out, '/maps/2592-1200');
  assert.deepEqual(o.region, ['2592,1200']);
  assert.equal(o.national, undefined, 'the national base is its own package');
  const g = gridFor(o.area, 500, 6);
  assert.deepEqual([g.originE, g.originN, g.rootSize, g.cols, g.rows], [2592000, 1216000, 16000, 1, 1]);
});

test('the aerial imagery tiles are an extra', () => {
  assert.ok(!blockLayers(false).includes('imagery'));
  assert.ok(blockLayers(false).includes('buildings'));
  assert.ok(blockLayers(true).includes('imagery'));
});

test('a block reads the files of its square plus 2 km', () => {
  assert.deepEqual(filesRect(B), { minE: 2590000, minN: 1198000, maxE: 2610000, maxN: 1218000 });
});
