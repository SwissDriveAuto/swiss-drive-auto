import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creditsIn, mergeAttributions, mergeCredits } from '../../tools/lib/credits.ts';
import { COPERNICUS_DEM_CREDIT, OSM_CREDIT, sentinelCredit, termsOf, WORLDCOVER_CREDIT } from '../../tools/lib/source-terms.ts';
import { WORLD_FORMAT } from '../../tools/map/world/types.ts';
import { DEFAULT_LAYERS, sanitizeManifest } from '../../tools/blocks/publish.ts';
import { ADDRESSES_COLLECTION, BUILDINGS_COLLECTION, IMAGERY_COLLECTION, TERRAIN_COLLECTION } from '../../tools/map/sources.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { mapCredits, pictureCredits } from './credits.ts';
import { packageStamp } from './races.ts';

const manifest = (attribution: string, sources: [string, string, string][]) => ({ attribution, map: {}, sources: sources.map(([dataset, collection, date]) => ({ dataset, collection, dates: [date], tiles: 1 })) }) as unknown as WorldManifest;

test('the credits of a map: its notices, its datasets with the survey and OpenStreetMap, and the pages of its source', () => {
  const m = { ...manifest(`© swisstopo; ${OSM_CREDIT}`, [['swissALTI3D', TERRAIN_COLLECTION, '2024']]), survey: { roads: [{ canton: 'TI', date: '2026-01-02' }] }, osm: { objects: ['2026-01-03'] } };
  assert.deepEqual(mapCredits(m, { attribution: '© swisstopo; Another source', terms: ['https://a.test/x'] }), {
    attribution: `© swisstopo; ${OSM_CREDIT}; Another source`,
    datasets: [
      { dataset: 'swissALTI3D', collection: TERRAIN_COLLECTION, dates: ['2024'] },
      { dataset: 'Cadastral survey TI', collection: 'ch.geodienste.av.TI', dates: ['2026-01-02'] },
      { dataset: 'OpenStreetMap', collection: 'org.openstreetmap', dates: ['2026-01-03'] },
    ],
    terms: ['https://a.test/x'],
  });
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
  assert.equal(mapCredits(none, { attribution: '© swisstopo' }).attribution, '© swisstopo');
  assert.equal(mapCredits(none).attribution, '');
  assert.equal(mergeAttributions([undefined, 'B']), 'B');
});

const LAYERED: [string, string, string][] = [
  ['swissALTI3D', TERRAIN_COLLECTION, '2024'],
  ['SWISSIMAGE', IMAGERY_COLLECTION, '2023'],
  ['Building addresses', ADDRESSES_COLLECTION, '2026'],
  ['Sentinel-2', 'open-data', '2025'],
  ['OpenStreetMap addresses', 'open-data', '2026'],
];
const geodata = (m: WorldManifest, features?: { imagery?: boolean; addresses?: boolean }) => mapCredits(m, undefined, features).datasets!.map((d) => d.dataset);

test('the datasets of the optional layers are named only when the map has the layer and the game loads it', () => {
  const full = { ...manifest('A', LAYERED), version: 2, imagery: {}, address: {} } as unknown as WorldManifest;
  assert.deepEqual(geodata(full), LAYERED.map(([dataset]) => dataset));
  assert.deepEqual(geodata(full, { imagery: false, addresses: false }), ['swissALTI3D']);
  assert.deepEqual(geodata({ ...manifest('A', LAYERED), version: 2 }), ['swissALTI3D']);
  // the colours of the roofs are from the aerial images
  assert.deepEqual(geodata({ ...full, buildings: {} } as unknown as WorldManifest, { imagery: false, addresses: false }), ['swissALTI3D', 'SWISSIMAGE']);
  // a version 1 package has the imagery inside its terrain tiles
  assert.deepEqual(geodata({ ...manifest('A', LAYERED), version: 1 }, { imagery: false }), ['swissALTI3D', 'SWISSIMAGE', 'Sentinel-2']);
});

test('a dataset whose layers are not known is always named', () => {
  const m = { ...manifest('A', [['Other images', 'open-data', '2020'], ['swissBUILDINGS3D 3.0 Beta', BUILDINGS_COLLECTION, '2025'], ['x', 'unknown.collection', '2021']]), version: 2 } as unknown as WorldManifest;
  assert.deepEqual(geodata(m, { imagery: false, addresses: false }), ['Other images', 'swissBUILDINGS3D 3.0 Beta', 'x']);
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
  const credits = mapCredits(published);
  assert.equal(JSON.stringify(published), before);
  assert.equal(JSON.stringify(published.sources), JSON.stringify(raw.sources));
  assert.deepEqual(packageStamp(published), packageStamp(raw));
  assert.deepEqual(creditsIn(credits.attribution!), creditsIn(attribution));
  assert.deepEqual(credits.datasets!.map((d) => d.dataset), ['swissALTI3D']);
});

test('the credits in a picture: each source in its shortest form, the heights not, a notice of an unknown source word for word', () => {
  assert.deepEqual(pictureCredits({ attribution: '© swisstopo' }), ['© swisstopo']);
  assert.deepEqual(
    pictureCredits({
      attribution: ['© swisstopo', OSM_CREDIT, COPERNICUS_DEM_CREDIT, sentinelCredit(['2024']), WORLDCOVER_CREDIT, '© Somebody'].join('; '),
      datasets: [
        { dataset: 'Sentinel-2', collection: 'open-data', dates: ['2024'] },
        { dataset: 'Cadastral survey TI', collection: 'ch.geodienste.av.TI', dates: ['2026-01-02'] },
        { dataset: 'Cadastral survey GE', collection: 'ch.geodienste.av.GE', dates: ['2026-01-03'] },
      ],
    }),
    [
      '© swisstopo',
      '© OpenStreetMap (openstreetmap.org/copyright)',
      'Source : Portail des données SITG (État de Genève), extrait en date du 2026-01-03, données modifiées',
      'Fonte: Amministrazione cantonale - Canton Ticino',
      'Contains modified Copernicus Sentinel data 2024',
      '© ESA WorldCover project 2021 (CC BY 4.0)',
      '© Somebody',
    ],
  );
  assert.deepEqual(pictureCredits({ attribution: `© swisstopo; ${sentinelCredit(['2024'])}` }), ['© swisstopo'], 'aerial images that the game does not load are not in the picture');
});
