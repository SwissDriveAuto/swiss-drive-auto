import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lv95ToWgs84 } from '../lib/lv95.ts';
import { sheetRect } from '../lib/map-sheets.ts';
import { cantonArea, rectArea } from './area.ts';
import { CANTON_API, FILES, mockApi, ROOT } from './mock-api.ts';
import { toEntry } from './manifest.ts';
import { newestPerTile, pickAsset, planDataset, tileKey } from './plan.ts';
import { BUILDINGS_2_COLLECTION, BUILDINGS_COLLECTION, PROFILES } from './profiles.ts';
import { sha256FromMultihash, type StacItem } from './stac.ts';

const noRetry = { retries: 0 };

test('tileKey drops the version token', () => {
  assert.equal(tileKey('swissalti3d_2019_2600-1200'), 'swissalti3d_2600-1200');
  assert.equal(tileKey('swissbuildings3d_3_0_2024_9999-11'), 'swissbuildings3d_3_0_9999-11');
  assert.equal(tileKey('swisstlm3d_2026-02'), 'swisstlm3d');
  assert.equal(tileKey('swissbuildings3d_2_2020-03_9999-11'), 'swissbuildings3d_2_9999-11');
});

test('newestPerTile keeps the latest dataset date per tile', () => {
  const item = (id: string, datetime: string): StacItem => ({ id, bbox: [0, 0, 1, 1], properties: { datetime }, assets: {} });
  const out = newestPerTile([
    item('x_2019_1000-2000', '2019-01-01T00:00:00Z'),
    item('x_2022_1000-2000', '2022-01-01T00:00:00Z'),
    item('x_2019_1001-2000', '2019-01-01T00:00:00Z'),
  ]);
  assert.deepEqual(out.map((i) => i.id), ['x_2019_1001-2000', 'x_2022_1000-2000']);
});

test('pickAsset matches suffix, gsd and variant', () => {
  const item: StacItem = {
    id: 'i',
    bbox: [0, 0, 1, 1],
    properties: { datetime: null },
    assets: {
      'a_0.5.tif': { href: 'h1', gsd: 0.5 },
      'a_2.tif': { href: 'h2', gsd: 2 },
      'a.gdb.zip': { href: 'h3', 'geoadmin:variant': 'fullcoverage' },
    },
  };
  assert.equal(pickAsset(item, { suffix: '.tif', gsd: 2 })?.[0], 'a_2.tif');
  assert.equal(pickAsset(item, { suffix: '.gdb.zip', variant: 'tiled' }), undefined);
});

test('sha256FromMultihash accepts only sha2-256 multihashes', () => {
  assert.equal(sha256FromMultihash(`1220${'AB'.repeat(32)}`), 'ab'.repeat(32));
  assert.equal(sha256FromMultihash(`1340${'AB'.repeat(64)}`), undefined);
  assert.equal(sha256FromMultihash(undefined), undefined);
});

test('planDataset: newest tiles inside the canton, across pages, with sizes from HEAD', async () => {
  const api = mockApi(3);
  const area = await cantonArea(api.fetch, 'XX', { apiUrl: CANTON_API, retry: noRetry });
  const terrain = PROFILES.canton!.datasets.find((d) => d.name === 'terrain-2m')!;
  const plan = await planDataset(terrain, area, { fetch: api.fetch, stacRoot: ROOT, retry: noRetry, concurrency: 2 });
  assert.equal(plan.collection, 'ch.swisstopo.swissalti3d');
  assert.equal(plan.files.length, 6, 'six tiles inside; edge neighbour and far tile excluded');
  assert.equal(plan.files.filter((f) => f.item.startsWith('swissalti3d_2022')).length, 3);
  assert.ok(plan.files.every((f) => f.asset.includes('_2_2056') && f.size > 0 && f.sha256?.length === 64));
  assert.ok(api.requests.some((r) => r.url.includes('offset=')), 'followed a next link');
});

test('planDataset falls back to the next source when a collection is missing', async () => {
  const api = mockApi();
  const area = await cantonArea(api.fetch, 'XX', { apiUrl: CANTON_API, retry: noRetry });
  const buildings = PROFILES.canton!.datasets.find((d) => d.name === 'buildings')!;
  const plan = await planDataset(buildings, area, { fetch: api.fetch, stacRoot: ROOT, retry: noRetry, concurrency: 2 });
  assert.equal(plan.collection, 'ch.swisstopo.swissbuildings3d_2');
  assert.deepEqual(plan.files.map((f) => f.asset), ['swissbuildings3d_2_2023-05_9999-11_2056_5728.dxf.zip']);
  assert.match(plan.notes.join(), /swissbuildings3d_3_0 not found/);
});

test('planDataset takes the older buildings for the sheets without CityGML, and for those beside one', async () => {
  // a row of sheets from the west: only the first two have no CityGML
  const row = ['1264-11', '1264-12', '1264-21', '1264-22', '1265-11'];
  const sheets = (collection: string, prefix: string, suffixes: (sheet: string) => string[], of = row): StacItem[] =>
    of.map((sheet) => {
      const r = sheetRect(sheet)!;
      const [a, b] = [lv95ToWgs84({ e: r.minE + 50, n: r.minN + 50 }), lv95ToWgs84({ e: r.maxE - 50, n: r.maxN - 50 })];
      const id = `${prefix}_${sheet}`;
      return { id, bbox: [a.lon, a.lat, b.lon, b.lat], properties: { datetime: '2023-01-01T00:00:00Z' }, assets: Object.fromEntries(suffixes(sheet).map((s) => [`${id}_2056_5728${s}`, { href: `${FILES}/${collection}/${id}${s}`, 'geoadmin:variant': 'tiled', 'file:size': 9 }])) };
    });
  const gml = (s: string): string[] => (row.indexOf(s) < 2 ? ['.gdb.zip'] : ['.gdb.zip', '.citygml.zip']);
  const older = { [BUILDINGS_2_COLLECTION]: sheets(BUILDINGS_2_COLLECTION, 'swissbuildings3d_2_2021-09', () => ['.dxf.zip']) };
  let api = mockApi(3, { ...older, [BUILDINGS_COLLECTION]: sheets(BUILDINGS_COLLECTION, 'swissbuildings3d_3_0_2023', gml) });
  const buildings = PROFILES.canton!.datasets.find((d) => d.name === 'buildings')!;
  const files = async (from: string, to: string) => {
    const rect = { ...sheetRect(from)!, maxE: sheetRect(to)!.maxE };
    const plan = await planDataset(buildings, rectArea('x', rect), { fetch: api.fetch, stacRoot: ROOT, retry: noRetry, concurrency: 2 });
    return plan.files.map((f) => `${f.item.slice(-7)}${f.asset.includes('dxf') ? ' dxf' : toEntry(f).partOfSheet ? ' part' : ''}`);
  };
  assert.deepEqual(await files('1264-12', '1265-11'), ['1264-21 part', '1264-22', '1265-11', '1264-12 dxf', '1264-21 dxf']);
  // what lies beside the area counts too
  assert.deepEqual(await files('1264-21', '1264-22'), ['1264-21 part', '1264-22', '1264-21 dxf']);
  assert.deepEqual(await files('1264-22', '1265-11'), ['1264-22', '1265-11']);
  // the same when the newer catalogue does not even name the sheets without CityGML
  api = mockApi(3, { ...older, [BUILDINGS_COLLECTION]: sheets(BUILDINGS_COLLECTION, 'swissbuildings3d_3_0_2023', gml, row.slice(2)) });
  assert.deepEqual(await files('1264-21', '1264-22'), ['1264-21 part', '1264-22', '1264-21 dxf']);
  assert.deepEqual(await files('1264-12', '1264-12'), ['1264-12 dxf']);
});

test('planDataset picks the newest national file', async () => {
  const api = mockApi();
  const area = await cantonArea(api.fetch, 'XX', { apiUrl: CANTON_API, retry: noRetry });
  const roads = PROFILES.canton!.datasets.find((d) => d.name === 'roads')!;
  const plan = await planDataset(roads, area, { fetch: api.fetch, stacRoot: ROOT, retry: noRetry, concurrency: 2 });
  assert.deepEqual(plan.files.map((f) => f.relPath), ['ch.swisstopo.swisstlm3d/swisstlm3d_2026-02_2056_5728.gpkg.zip']);
});
