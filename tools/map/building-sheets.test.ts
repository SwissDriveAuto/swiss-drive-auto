import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BuildingPlans, isDxf, sheetName, sheetsOver } from './building-sheets.ts';
import { parseMember, type CityBuilding } from './citygml.ts';
import { boxBuilding } from './test-helpers.ts';

const [E, N] = [2600000, 1200000];
const box = (id: string, e: number, n: number, w: number, d: number): CityBuilding => parseMember(boxBuilding(id, E + e, N + n, E + e + w, N + n + d, 400, 408))!;

test('the names of the two formats', () => {
  assert.equal(sheetName('/x/swissbuildings3d_2_2024-05_1264-43_2056_5728.dxf.zip'), 'swissbuildings3d_2_2024-05_1264-43_2056_5728');
  assert.equal(sheetName('a.citygml.zip'), 'a');
  assert.deepEqual(['a.dxf.zip', 'a.dxf', 'a.citygml.zip', 'dxf.zip'].map(isDxf), [true, true, false, false]);
});

test('a building is there already when another covers it, not when one stands beside it', () => {
  const plans = new BuildingPlans([box('whole', 0, 0, 30, 10), box('far', 200, 0, 10, 10)]);
  // a part of the whole building, measured a little differently; its twin; the neighbour wall to wall, and one that shares a strip
  assert.deepEqual([box('p', 20.4, -0.3, 10, 10), box('t', 0.5, 0.5, 30, 10), box('n', 30, 0, 10, 10), box('s', 28, 0, 10, 10)].map((b) => plans.has(b)), [true, true, false, false]);
  assert.equal(plans.at(E + 205, N + 5)?.id, 'far');
  assert.equal(plans.at(E + 100, N + 5), undefined);
});

test('only a DXF sheet is compared, with the CityGML sheets that reach it', () => {
  const env = (e: number) => ({ minE: E + e, minN: N, maxE: E + e + 1000, maxN: N + 1000 });
  const [own, beside, far, other] = [{ file: 'own.citygml.zip', env: env(0) }, { file: 'beside.citygml.zip', env: env(1010) }, { file: 'far.citygml.zip', env: env(3000) }, { file: 'other.dxf.zip', env: env(0) }];
  const sheet = { file: 'x.dxf.zip', env: env(0) };
  const all = [own!, beside!, far!, other!, sheet];
  assert.deepEqual(sheetsOver(sheet, all), [own, beside]);
  assert.deepEqual(sheetsOver(own!, all), []);
});
