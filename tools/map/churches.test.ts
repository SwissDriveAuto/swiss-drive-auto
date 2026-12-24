import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boundingRect, type Polygon } from '../lib/geometry.ts';
import { churchOf, outlinesOf, type ChurchOutline } from './churches.ts';
import { parseMember } from './citygml.ts';
import { boxBuilding } from './test-helpers.ts';

/** A fictional building of 20 × 10 m at (1000, 2000). */
const building = parseMember(boxBuilding('fictional', 1000, 2000, 1020, 2010, 500, 508))!;
const outline = (kind: ChurchOutline['kind'], e0: number, n0: number, e1: number, n1: number): ChurchOutline => {
  const polygon: Polygon = [[[e0, n0], [e1, n0], [e1, n1], [e0, n1], [e0, n0]]];
  return { kind, polygon, rect: boundingRect([polygon]) };
};

test('the parts of a church in the outlines make one building a church, with its tower', () => {
  const parts = [outline('church', 1000, 2000, 1009, 2010), outline('church', 1009, 2000, 1016, 2010), outline('tower', 1016, 2000, 1020, 2004)];
  const { church, on } = churchOf(building, [...parts, outline('chapel', 1100, 2000, 1110, 2010)]);
  assert.equal(church?.kind, 'church');
  assert.deepEqual(church?.towers, [parts[2]!.polygon[0]]);
  assert.deepEqual(on, parts);
});

test('a chapel is a chapel, also with a tower; a tower that stands alone belongs to a church', () => {
  assert.equal(churchOf(building, [outline('chapel', 1000, 2000, 1015, 2010), outline('tower', 1015, 2000, 1020, 2010)]).church?.kind, 'chapel');
  assert.equal(churchOf(building, [outline('tower', 1000, 2000, 1020, 2010)]).church?.kind, 'church');
});

test('a house beside a church stays a house: with a wall in common, a little shared area, or none', () => {
  assert.deepEqual(churchOf(building, [outline('church', 1020, 2000, 1040, 2010)]), { on: [] });
  assert.deepEqual(churchOf(building, [outline('church', 1018, 2000, 1040, 2010)]), { on: [] });
  assert.deepEqual(churchOf(building, []), { on: [] });
  assert.ok(churchOf(building, [outline('church', 1008, 2000, 1040, 2010)]).church, 'more than half of it');
});

test('an outline counts in one tile', () => {
  const o = [outline('church', 990, 2000, 1012, 2010)];
  assert.equal(outlinesOf(o, { minE: 0, minN: 1000, maxE: 1000, maxN: 3000 }).length, 0);
  assert.equal(outlinesOf(o, { minE: 1000, minN: 1000, maxE: 2000, maxN: 3000 }).length, 1);
});
