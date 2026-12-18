import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GRID_EXTENT } from '../../tools/lib/blocks.ts';
import { encodeLine, OVERVIEW_FORMAT, type Overview } from '../../tools/blocks/overview-format.ts';
import { areasInFrame, checkOverview, outlineShapes } from './map-overview.ts';

/** A fictional overview: one square canton of 10 × 10 units of 100 m, 1 km east and north of the anchor. */
const overview: Overview = {
  format: OVERVIEW_FORMAT,
  version: 1,
  unit: 100,
  anchor: { e: GRID_EXTENT.minE, n: GRID_EXTENT.minN },
  attribution: '© test',
  sources: { boundaries: 'x', tlm: 'y' },
  cantons: [{ code: 'XX', name: 'Testkanton', area: 1, rings: [encodeLine([10, 10, 20, 10, 20, 20, 10, 20])] }],
  lakes: [],
  motorways: [encodeLine([10, 10, 20, 20])],
  mainRoads: [],
};

test('the outline in the world frame: x east, z south of the world origin', () => {
  const origin = { e0: GRID_EXTENT.minE + 1500, n0: GRID_EXTENT.minN + 1500 };
  const s = outlineShapes(checkOverview(overview), origin);
  // the canton's south-west corner (E +1000, N +1000) is 500 m west and 500 m south of the origin
  assert.deepEqual(s.cantons[0]!.slice(0, 2), [-500, 500]);
  assert.deepEqual(s.motorways[0], [-500, 500, 500, -500]);
  assert.equal(s.extent.minX, -1500);
  assert.equal(s.extent.maxZ, 1500);
  assert.equal(s.extent.minZ, origin.n0 - GRID_EXTENT.maxN);
});

test('loaded areas in the world frame', () => {
  const origin = { e0: 2600000, n0: 1200000 };
  assert.deepEqual(areasInFrame([{ minE: 2600000, minN: 1184000, maxE: 2616000, maxN: 1200000 }], origin), [[0, 0, 16000, 16000]]);
});

test('the engine\u2019s country outline file is an overview map', () => {
  const file = checkOverview(JSON.parse(readFileSync(new URL('../public/ch-overview.json', import.meta.url), 'utf8')));
  assert.ok(file.cantons.length >= 26);
  assert.throws(() => checkOverview({ format: 'other' }), /not a/);
});
