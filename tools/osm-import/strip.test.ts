import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fromArrayBuffer } from 'geotiff';
import type { MultiPolygon } from '../lib/geometry.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import { surveyEntries } from '../survey/source.ts';
import type { ManifestEntry } from '../swisstopo-download/manifest.ts';
import type { Tables } from './features.ts';
import { crossesEdge } from './edges.ts';
import { MAX_GRADE } from './grades.ts';
import { lv95Area } from './area.ts';
import { hasOldImportLines } from '../map/roads.ts';
import { heightTiff, writeGeoPackage } from './package.ts';
import { Border, entriesFrom, filledHeights, joinGeoPackage, mostlyOutside, nearOutside, rowsOutside, stripCells, swissRoads } from './strip.ts';

/** An invented country: a square of 9.5 km with a hole (an enclave) of 1 km. */
const box = (a: number, b: number, c: number, d: number): [number, number][] => [[a, b], [c, b], [c, d], [a, d], [a, b]];
const country: MultiPolygon = [[box(2600000, 1200000, 2609500, 1209500), box(2604000, 1204000, 2605000, 1205000)]];
const border = new Border(country);
const flat = (...p: [number, number, number][]): number[] => p.flat();

test('the border tells inside from outside, also in an enclave', () => {
  assert.equal(border.inside([2602000, 1202000]), true);
  assert.equal(border.inside([2609400, 1209400]), true);
  assert.equal(border.inside([2609600, 1202000]), false);
  assert.equal(border.inside([2604500, 1204500]), false);
  assert.equal(border.inside([2590000, 1202000]), false);
});

test('a line is cut where it crosses the border, with its height there', () => {
  assert.deepEqual(border.outside(flat([2609000, 1202000, 100], [2610000, 1202000, 200])), [flat([2609500, 1202000, 150], [2610000, 1202000, 200])]);
  // through the enclave and out at the far side
  assert.deepEqual(border.outside(flat([2603000, 1204500, 0], [2610000, 1204500, 0])).map((l) => [l[0], l.at(-3)]), [[2604000, 2605000], [2609500, 2610000]]);
  assert.deepEqual(border.outside(flat([2601000, 1201000, 0], [2602000, 1201000, 0])), []);
  const away = flat([2611000, 1202000, 1], [2612000, 1202000, 2], [2612000, 1203000, 3]);
  assert.deepEqual(border.outside(away), [away]);
});

test('the strip holds the cells beyond the border and those it runs through, never those wholly inside', () => {
  const cells = new Set(stripCells(border, 2));
  assert.ok(cells.has('2609,1202'), 'the border runs through it');
  assert.ok(cells.has('2610,1202') && cells.has('2611,1202'));
  assert.ok(!cells.has('2612,1202'), 'too far');
  assert.ok(cells.has('2598,1202') && !cells.has('2597,1202'));
  assert.ok(cells.has('2604,1204'), 'the enclave');
  assert.ok(!cells.has('2602,1202') && !cells.has('2608,1202'));
  assert.deepEqual(stripCells(border, 2, new Set(['2610,1202', '2602,1202', '2630,1202'])), ['2610,1202']);
  assert.throws(() => stripCells(border, 0), /--width/);
});

test('rows are kept outside the country: areas by most of their ground, water by any of it', () => {
  const across = box(2609400, 1202000, 2609600, 1202100);
  const mostly = [[2609400, 1202000], [2609600, 1202000], [2609700, 1202050], [2609600, 1202100], [2609400, 1202000]] as [number, number][];
  const row = (objektart: string, polygon = [across]) => ({ values: { objektart }, polygons: [polygon] });
  assert.equal(mostlyOutside(border, [across]), false);
  assert.equal(mostlyOutside(border, [mostly]), true);
  // wherever its ring starts
  assert.equal(mostlyOutside(border, [[...mostly.slice(1), mostly[1]!]]), true);
  const out = rowsOutside({ a: [row('Wald'), row('Wald', [mostly]), row('Stehende Gewaesser')], p: [{ values: {}, point: [2602000, 1202000] }, { values: {}, point: [2611000, 1202000] }], list: [{ values: { uuid: 'x' } }] }, border);
  assert.deepEqual(out.a!.map((r) => r.values.objektart), ['Wald', 'Stehende Gewaesser']);
  assert.equal(out.p!.length, 1);
  assert.equal(out.list!.length, 1);
});

test('the joined file holds the Swiss side with its names and the open data outside', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'strip-'));
  try {
    const road = (uuid: string, line: number[]) => ({ values: { uuid, objektart: '6m Strasse', stufe: '1' }, line });
    const swiss: Tables = {
      tlm_strassen_strasse: [
        road('in', flat([2608000, 1202000, 1], [2609501, 1202000, 1])),
        road('beyond', flat([2609600, 1202000, 1], [2609700, 1202000, 1])),
        road('far', flat([2601000, 1202000, 1], [2601100, 1202000, 1])),
      ],
      tlm_strassen_strassenname: [{ values: { uuid: 'n1', name: 'Fictional Road' } }, { values: { uuid: 'n2', name: 'Far Road' } }],
      tlm_strassen_strassenname_strasse: [{ values: { tlm_strasse_uuid: 'in', tlm_strassenname_uuid: 'n1' } }, { values: { tlm_strasse_uuid: 'far', tlm_strassenname_uuid: 'n2' } }],
    };
    const tlm = path.join(dir, 'tlm.gpkg');
    writeGeoPackage(tlm, swiss);
    const open: Tables = {
      tlm_strassen_strasse: [{ values: { uuid: 'w1', objektart: '4m Strasse', extra: 'x' }, line: flat([2609500, 1202000, 1], [2611000, 1202000, 1]) }],
      tlm_strassen_strassenname: [{ values: { uuid: 's0', name: 'Via Inventata' } }],
      tlm_strassen_strassenname_strasse: [{ values: { tlm_strasse_uuid: 'w1', tlm_strassenname_uuid: 's0' } }],
    };
    const file = path.join(dir, 'joined.gpkg');
    const rect = { minE: 2607000, minN: 1200000, maxE: 2612000, maxN: 1204000 };
    // rectangles that overlap copy a feature once
    const { roads: written, ...stats } = joinGeoPackage(file, tlm, [rect, { ...rect, minE: 2608500 }], open, border, () => 1);
    // the Swiss roads near the border, for the buildings that stand on it
    assert.deepEqual(swissRoads(file, [rect, { ...rect, minE: 2608500 }], border).map((r) => [r.values.uuid, r.pass]), [['in', 'public']]);
    assert.equal(hasOldImportLines(file), false);
    assert.deepEqual(stats, { swiss: 1, open: 3, cut: 1, left: 1, joined: 1, doubles: 0, loose: 0 });
    assert.equal(written.length, 1);
    const roads = featuresInRect(file, 'tlm_strassen_strasse', ['uuid', 'stufe', 'extra'], rect);
    assert.deepEqual(roads.map((r) => [r.uuid, r.stufe, r.extra]), [['in', '1', null], ['w1', null, 'x']]);
    // both end at the border itself
    assert.equal(parseGpkg(roads[0]!.geom as Uint8Array).lines[0]!.at(-3), 2609500);
    assert.equal(parseGpkg(roads[1]!.geom as Uint8Array).lines[0]![0], 2609500);
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true });
    assert.deepEqual(db.prepare('SELECT name FROM tlm_strassen_strassenname ORDER BY name').all().map((r) => r.name), ['Fictional Road', 'Via Inventata']);
    db.close();
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('the holes of a height tile are filled and its own heights stay; a full tile is left alone', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'strip-'));
  try {
    const rect = { minE: 2609000, minN: 1202000, maxE: 2610000, maxN: 1203000 };
    const tile = async (name: string, height: (e: number, n: number) => number) => {
      const file = path.join(dir, name);
      await writeFile(file, heightTiff(rect.minE, rect.maxN, 100, 10, height, 2056));
      return { file, rect };
    };
    assert.equal(await filledHeights(await tile('full.tif', () => 400), () => 1), undefined);
    const full = (await filledHeights(await tile('part.tif', (e, n) => (e > 2609500 ? -9999 : n - 1202000)), (e, n) => e - 2609000 + (n - 1202000) / 1000))!;
    assert.deepEqual([full.gsd, full.holes], [100, 0.5]);
    const image = await (await fromArrayBuffer(full.bytes.buffer as ArrayBuffer)).getImage();
    const data = (await image.readRasters({ interleave: true })) as unknown as Float32Array;
    // the top row: its own height in the west, the other ground in the east
    assert.equal(data[0], 950);
    assert.ok(Math.abs(data[9]! - 950.95) < 0.01);
    assert.equal(data[90], 50);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('the Swiss side of a line keeps short excursions and loses the rest', () => {
  const winding = flat([2609000, 1202000, 0], [2609510, 1202000, 0], [2609510, 1202010, 0], [2609000, 1202010, 0]);
  assert.equal(border.within(winding).length, 2);
  assert.deepEqual(border.within(winding, 50).length, 1);
  assert.equal(border.within(winding, 50)[0]!.at(-3), 2609000);
  // abroad at both ends, but across a corner of the country
  assert.deepEqual(border.within(flat([2609600, 1209300, 0], [2609300, 1209600, 0]), 50).map((l) => [l[0], l.at(-3)]), [[2609500, 2609400]]);
  assert.deepEqual(border.within(flat([2610000, 1202000, 0], [2611000, 1202000, 0]), 50), []);
});

test('an enclave smaller than a cell is part of the strip', () => {
  const small = new Border([[box(2600000, 1200000, 2610000, 1210000), box(2604300, 1204300, 2604600, 1204600)]]);
  assert.deepEqual(stripCells(small, 1, new Set(['2604,1204', '2605,1204'])), ['2604,1204']);
  assert.equal(small.inside([2604400, 1204400]), false);
  assert.equal(small.inside([2604100, 1204100]), true);
});

test('the ground is kept one cell into the country, for the bridges that land there', () => {
  assert.equal(nearOutside(border, 2609, 1202), true);
  assert.equal(nearOutside(border, 2608, 1202), true);
  assert.equal(nearOutside(border, 2607, 1202), false);
});

test('a steep bridge at the border starts at the height of the Swiss road and gets the grade of its class', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'strip-'));
  try {
    const values = { objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', verkehrsbedeutung: 'Durchgangsstrasse' };
    const tlm = path.join(dir, 'tlm.gpkg');
    writeGeoPackage(tlm, { tlm_strassen_strasse: [{ values: { uuid: 'in', ...values }, line: flat([2608000, 1202000, 100], [2609500, 1202000, 100]) }] });
    // the terrain beyond the border shows a bank of 12 m under the bridge
    const ground = (e: number): number => 100 + 12 * Math.max(0, Math.min(1, (e - 2609500) / 40));
    const beyond = Array.from({ length: 47 }, (_, i): [number, number, number] => [2609540 + i * 10, 1202000, 112]);
    const open: Tables = { tlm_strassen_strasse: [
      { values: { uuid: 'bridge', ...values, kunstbaute: 'Bruecke' }, line: flat([2609500, 1202000, 100], [2609540, 1202000, 112]), layer: 1 },
      { values: { uuid: 'road', ...values }, line: flat(...beyond), layer: 0 },
    ] };
    const file = path.join(dir, 'joined.gpkg');
    const rect = { minE: 2607000, minN: 1200000, maxE: 2612000, maxN: 1204000 };
    const { roads } = joinGeoPackage(file, tlm, [rect], open, border, ground);
    const lines = new Map(featuresInRect(file, 'tlm_strassen_strasse', ['uuid'], rect).map((r) => [r.uuid, parseGpkg(r.geom as Uint8Array).lines[0]!]));
    const bridge = lines.get('bridge')!;
    assert.ok(Math.abs(bridge[2]! - 100) < 0.01, `${bridge[2]}`);
    assert.ok((bridge.at(-1)! - bridge[2]!) / 40 <= MAX_GRADE.main + 0.001, `${bridge.at(-1)}`);
    assert.ok(Math.abs(lines.get('road')![2]! - bridge.at(-1)!) < 0.01);
    assert.deepEqual(roads.map((r) => r.values.uuid), ['bridge', 'road']);
    assert.ok(Math.abs(roads[0]!.line!.at(-1)! - bridge.at(-1)!) < 0.01, 'the roads it gives back have the final heights');
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('a strip leaves a dead-end bridge over the edge of a block as its neighbour has it', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'strip-'));
  try {
    const values = { objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Bruecke' };
    const tlm = path.join(dir, 'tlm.gpkg');
    writeGeoPackage(tlm, { tlm_strassen_strasse: [{ values: { uuid: 'in', ...values, kunstbaute: 'Keine' }, line: flat([2606000, 1207900, 100], [2609400, 1207900, 100]) }] });
    // over the edge between two blocks (N 1200000 is one, 1216000 the next) beyond the border; it ends in the air 500 m further
    const [e, n] = [2612000, 1216000];
    const open: Tables = { tlm_strassen_strasse: [
      { values: { uuid: 'w1-0', ...values }, line: flat([e, n - 700, 100], [e, n - 200, 105]), layer: 1, ramp: true },
      { values: { uuid: 'w2-1', ...values }, line: flat([e, n - 200, 105], [e, n + 500, 105]), layer: 1 },
    ] };
    const kinds = (cells: string[], name: string): string[] => {
      const area = lv95Area(cells).cells;
      const isRead = (x: number, y: number): boolean => area.some((c) => x >= c.minE - 300 && x <= c.maxE + 300 && y >= c.minN - 300 && y <= c.maxN + 300);
      const rect = { minE: 2600000, minN: 1200000, maxE: 2616000, maxN: 1220000 };
      return joinGeoPackage(path.join(dir, name), tlm, [rect], open, border, () => 100, isRead, crossesEdge(area)).roads.map((r) => `${r.values.uuid} ${r.values.kunstbaute}`);
    };
    const [south, north] = [kinds(['2611,1215', '2612,1215'], 'south.gpkg'), kinds(['2611,1216', '2612,1216'], 'north.gpkg')];
    assert.deepEqual(south, ['w1-0 Bruecke', 'w2-1 Bruecke']);
    assert.deepEqual(north, south);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('a bridge to nowhere stays only where it goes on from a Swiss bridge that would end there', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'strip-'));
  try {
    const values = { objektart: '6m Strasse', belagsart: 'Hart' };
    const rect = { minE: 2607000, minN: 1200000, maxE: 2612000, maxN: 1204000 };
    const kept = (name: string, ...swiss: [string, number[]][]): boolean => {
      const tlm = path.join(dir, `tlm-${name}.gpkg`);
      writeGeoPackage(tlm, { tlm_strassen_strasse: swiss.map(([kunstbaute, line], i) => ({ values: { uuid: `in${i}`, ...values, kunstbaute }, line })) });
      const open: Tables = { tlm_strassen_strasse: [{ values: { uuid: 'w1-0', ...values, kunstbaute: 'Bruecke' }, line: flat([2609500, 1202000, 100.6], [2609600, 1202000, 105]), layer: 1 }] };
      return joinGeoPackage(path.join(dir, `${name}.gpkg`), tlm, [rect], open, border, () => 100).roads.length > 0;
    };
    const line = flat([2609300, 1202000, 100.6], [2609500, 1202000, 100.6]);
    // (surveyed roads often lie some decimetres over the terrain)
    assert.equal(kept('road', ['Keine', line]), false);
    assert.equal(kept('bridge', ['Bruecke', line]), true);
    // a Swiss bridge that runs on past the join does not need it
    assert.equal(kept('past', ['Bruecke', flat([2609499.9, 1201800, 100.6], [2609499.9, 1202200, 100.6])]), false);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('a strip lists the survey files of the Swiss data folder from its own, still as survey files', () => {
  const survey = { canton: 'TI', md5: '0', downloaded: '2026-01-02', terms: 'https://example.org/terms' };
  const entry: ManifestEntry = { dataset: 'survey', collection: 'ch.geodienste.av', item: 'av-TI', itemDate: '2026-01-01T00:00:00Z', asset: 'av.gpkg.zip', size: 1, path: 'ch.geodienste.av/TI/av.gpkg.zip', href: '', survey };
  const [listed] = surveyEntries(entriesFrom([entry], '/maps/strip/swisstopo', '/data/swisstopo'));
  assert.deepEqual(listed, { ...entry, path: '../../../data/swisstopo/ch.geodienste.av/TI/av.gpkg.zip' });
});
