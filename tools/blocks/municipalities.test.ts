import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { PlacesFile } from '../map/world/nav-format.ts';
import { CANTONS } from '../map/world/region.ts';
import { MUNICIPALITIES } from '../../viewer/src/municipalities-data.ts';
import { countryAt, municipalityAt } from '../../viewer/src/municipality-at.ts';
import { packBorders, sharedBorders } from './municipalities.ts';

/** A closed square from a corner, with its side. */
const square = (e: number, n: number, side: number) => [[e, n], [e + side, n], [e + side, n + side], [e, n + side], [e, n]];

test('two neighbours share one line; an enclave is a line of its own', () => {
  const areas = [{ polygons: [[square(0, 0, 1000), square(400, 400, 100)]] }, { polygons: [[square(1000, 0, 1000)]] }, { polygons: [[square(400, 400, 100)]] }];
  const borders = sharedBorders(areas);
  assert.deepEqual(borders.map(({ left, right }) => [left, right]).sort(), [[0, -1], [0, 1], [0, 2], [1, -1]]);
  const between = borders.find((b) => b.left === 0 && b.right === 1)!;
  assert.deepEqual(between.line, [1000, 0, 1000, 1000], 'area 0 is on the left on the way north');
  assert.equal(borders.find((b) => b.right === 2)!.line.length, 10, 'the enclave keeps its corners');
});

test('the direction of the rings in the source does not matter', () => {
  const [a, b] = [square(0, 0, 1000), square(1000, 0, 1000)];
  const lines = (x: number[][], y: number[][]) => sharedBorders([{ polygons: [[x]] }, { polygons: [[y]] }]).map((l) => `${l.left} ${l.right}`).sort();
  assert.deepEqual(lines([...a].reverse(), b), lines(a, b));
});

test('a line that becomes one point is left out', () => {
  assert.equal(packBorders([{ left: 0, right: -1, line: [2_600_000, 1_200_000, 2_600_001, 1_200_001] }]).length, 0);
});

test('every canton is there, and both countries and their enclaves', () => {
  const regions = new Set(MUNICIPALITIES.split('\n').map((row) => row.split('|')[1]!));
  assert.deepEqual([...regions].sort(), [...Object.keys(CANTONS), 'de', 'it', 'li'].sort());
});

test('the towns of the country lie in the municipality of their name', () => {
  const file = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../viewer/public/ch-places.json'), 'utf8')) as Required<PlacesFile>;
  const names = new Map(MUNICIPALITIES.split('\n').map((row) => row.split('|') as [string, string]));
  let found = 0;
  const wrong: string[] = [];
  // (the towns with the name of a municipality; the point of a few stands in the next one, or is another place of that name)
  for (const [name, kind, x, z, rank] of file.places) {
    if (kind !== 0 || rank < 5 || !names.has(name)) continue;
    const at = municipalityAt({ e: file.origin.e0 + x, n: file.origin.n0 - z });
    if (at?.name === name && (at.canton ?? at.country.toLowerCase()) === names.get(name)) found++;
    else wrong.push(`${name}: ${at?.name}`);
  }
  assert.ok(found > 500, String(found));
  assert.ok(wrong.length < found / 50, wrong.join(', '));
});

test('no municipality: undefined, never the nearest', () => {
  assert.equal(municipalityAt({ e: 2_686_600, n: 1_237_700 }), undefined, 'the middle of a large lake');
  assert.equal(municipalityAt({ e: 2_680_000, n: 1_060_000 }), undefined, 'abroad, south');
  assert.equal(municipalityAt({ e: 2_900_000, n: 1_200_000 }), undefined, 'abroad, east of all borders');
  assert.equal(municipalityAt({ e: 0, n: 0 }), undefined);
  assert.equal(municipalityAt({ e: Number.NaN, n: Number.NaN }), undefined);
});

test('Liechtenstein has a country and no canton', () => {
  assert.deepEqual(municipalityAt({ e: 2_758_000, n: 1_223_000 }), { name: 'Vaduz', country: 'LI' });
});

test('the country: also on a lake and abroad; none where two are too near to tell', () => {
  const at = (e: number, n: number) => countryAt({ e, n });
  assert.equal(at(2_600_000, 1_200_000), 'CH');
  assert.equal(at(2_686_600, 1_237_700), 'CH', 'the middle of a large lake');
  assert.equal(at(2_758_000, 1_223_000), 'LI');
  assert.equal(at(2_680_000, 1_060_000), 'IT');
  assert.equal(at(2_607_000, 1_275_000), undefined, 'France and Germany at the Rhine');
  assert.equal(at(0, 0), undefined);
});
