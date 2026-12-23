import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creditsIn, mergeAttributions, mergeCredits } from '../../tools/lib/credits.ts';
import { COPERNICUS_DEM_CREDIT, OSM_CREDIT, sentinelCredit, termsOf, WORLDCOVER_CREDIT } from '../../tools/lib/source-terms.ts';
import { WORLD_FORMAT } from '../../tools/map/world/types.ts';
import { DEFAULT_LAYERS, sanitizeManifest } from '../../tools/blocks/publish.ts';
import { ADDRESSES_COLLECTION, BUILDINGS_COLLECTION, IMAGERY_COLLECTION, TERRAIN_COLLECTION } from '../../tools/map/sources.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { mapCredits } from './credits.ts';
import { packageStamp } from './races.ts';

const manifest = (attribution: string, sources: [string, string, string][]) => ({ attribution, map: {}, sources: sources.map(([dataset, collection, date]) => ({ dataset, collection, dates: [date], tiles: 1 })) }) as unknown as WorldManifest;

test('one line per credit, word for word, then the datasets; what the source adds is said once; web links only', () => {
  const m = manifest(`© swisstopo; ${OSM_CREDIT}; ${COPERNICUS_DEM_CREDIT}; ${WORLDCOVER_CREDIT}`, [['swissALTI3D', 'c', '2024'], ['Copernicus DEM GLO-30', 'open-data', '2021']]);
  const c = mapCredits(m, { attribution: '© swisstopo; Survey 2026-01-02', terms: ['https://a.test/x', 'https://a.test/x', 'javascript:alert(1)', 'https://'] });
  assert.deepEqual(c.lines, ['© swisstopo', OSM_CREDIT, COPERNICUS_DEM_CREDIT, WORLDCOVER_CREDIT, 'Survey 2026-01-02', 'Geodata: swissALTI3D 2024, Copernicus DEM GLO-30 2021; map, roads and names: swissTLM3D and OpenStreetMap']);
  assert.deepEqual(c.terms, ['https://a.test/x']);
});

test('the map source: swissTLM3D, or OpenStreetMap when everything is open data', () => {
  assert.match(mapCredits(manifest('A', [['x', 'c', '2024']])).lines.at(-1)!, /names: swissTLM3D$/);
  assert.match(mapCredits(manifest('A', [['x', 'open-data', '2024']])).lines.at(-1)!, /names: OpenStreetMap$/);
});

test('credits of joined blocks: every credit, date, terms page and licence once; one block alone is not changed', () => {
  const one = { attribution: '© swisstopo; © swisstopo', datasets: [{ dataset: 'x', collection: 'c', dates: ['2024'] }], terms: ['https://a.test'] };
  assert.equal(mergeCredits([one]), one);
  const two = { attribution: 'B; © swisstopo', datasets: [{ dataset: 'x', collection: 'c', dates: ['2022', '2024'] }, { dataset: 'y', collection: 'c', dates: ['2026'] }], terms: ['https://b.test', 'https://a.test'], licences: [{ licence: 'ODbL-1.0', layers: ['roads'], url: 'u', note: 'n' }] };
  const m = mergeCredits([one, two as never]);
  assert.equal(m.attribution, '© swisstopo; B');
  assert.deepEqual(m.datasets, [{ dataset: 'x', collection: 'c', dates: ['2022', '2024'] }, { dataset: 'y', collection: 'c', dates: ['2026'] }]);
  assert.deepEqual(m.terms, ['https://a.test', 'https://b.test']);
  assert.deepEqual(m.licences, two.licences);
});

test('a manifest without an attribution: the credit of the block index, alone and in joined blocks', () => {
  const none = manifest('x', [['swissALTI3D', 'c', '2024']]);
  delete (none as Partial<WorldManifest>).attribution;
  assert.deepEqual(mapCredits(none, { attribution: '© swisstopo' }).lines.slice(0, -1), ['© swisstopo']);
  assert.equal(mapCredits(none).lines.length, 1);
  assert.equal(mergeAttributions([undefined, 'B']), 'B');
});

const LAYERED: [string, string, string][] = [
  ['swissALTI3D', TERRAIN_COLLECTION, '2024'],
  ['SWISSIMAGE', IMAGERY_COLLECTION, '2023'],
  ['Building addresses', ADDRESSES_COLLECTION, '2026'],
  ['Sentinel-2', 'open-data', '2025'],
  ['OpenStreetMap addresses', 'open-data', '2026'],
];
const geodata = (m: WorldManifest, features?: { imagery?: boolean; addresses?: boolean }) => mapCredits(m, undefined, features).lines.at(-1)!.split(';')[0]!;
const ALL = 'Geodata: swissALTI3D 2024, SWISSIMAGE 2023, Building addresses 2026, Sentinel-2 2025, OpenStreetMap addresses 2026';

test('the datasets of the optional layers are named only when the map has the layer and the game loads it', () => {
  const full = { ...manifest('A', LAYERED), version: 2, imagery: {}, address: {} } as unknown as WorldManifest;
  assert.equal(geodata(full), ALL);
  assert.equal(geodata(full, { imagery: false, addresses: false }), 'Geodata: swissALTI3D 2024');
  assert.equal(geodata({ ...manifest('A', LAYERED), version: 2 }), 'Geodata: swissALTI3D 2024');
  // a version 1 package has the imagery inside its terrain tiles
  assert.match(geodata({ ...manifest('A', LAYERED), version: 1 }, { imagery: false }), /SWISSIMAGE 2023, Sentinel-2 2025$/);
});

test('a dataset whose layers are not known is always named', () => {
  const m = { ...manifest('A', [['Other images', 'open-data', '2020'], ['swissBUILDINGS3D 3.0 Beta', BUILDINGS_COLLECTION, '2025'], ['x', 'unknown.collection', '2021']]), version: 2 } as unknown as WorldManifest;
  assert.equal(geodata(m, { imagery: false, addresses: false }), 'Geodata: Other images 2020, swissBUILDINGS3D 3.0 Beta 2025, x 2021');
});

test('the datasets left out are ones the publisher knows, so a renamed one is noticed', () => {
  for (const [dataset, collection] of LAYERED) assert.ok(termsOf({ dataset, collection }), dataset);
});

test('a published map without imagery and addresses: not named, every credit kept, sources and race stamp as before', () => {
  const attribution = `© swisstopo; ${OSM_CREDIT}; ${COPERNICUS_DEM_CREDIT}; ${WORLDCOVER_CREDIT}; ${sentinelCredit(['2025'])}`;
  const raw = {
    format: WORLD_FORMAT, version: 2, origin: { e0: 0, n0: 0 }, grid: {}, attribution, map: {},
    terrain: { files: 't/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 0, 1, 0, 0]] }, imagery: { files: 'i' }, address: { files: 'a' },
    sources: LAYERED.map(([dataset, collection, date]) => ({ dataset, collection, dates: [date], tiles: 1 })),
  };
  const { manifest: published } = sanitizeManifest(raw, DEFAULT_LAYERS);
  const before = JSON.stringify(published);
  const { lines } = mapCredits(published);
  assert.equal(JSON.stringify(published), before);
  assert.equal(JSON.stringify(published.sources), JSON.stringify(raw.sources));
  assert.deepEqual(packageStamp(published), packageStamp(raw));
  assert.deepEqual(lines.slice(0, -1), creditsIn(attribution));
  assert.doesNotMatch(lines.at(-1)!, /SWISSIMAGE|addresses|Sentinel-2 2025/i);
});
