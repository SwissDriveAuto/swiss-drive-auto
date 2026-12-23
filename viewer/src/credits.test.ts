import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeAttributions, mergeCredits } from '../../tools/lib/credits.ts';
import { COPERNICUS_DEM_CREDIT, OSM_CREDIT, WORLDCOVER_CREDIT } from '../../tools/lib/source-terms.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { mapCredits } from './credits.ts';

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
