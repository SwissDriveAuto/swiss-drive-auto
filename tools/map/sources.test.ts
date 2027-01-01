import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ManifestEntry } from '../swisstopo-download/manifest.ts';
import { BUILDINGS_2_COLLECTION, BUILDINGS_COLLECTION, selectFiles } from './sources.ts';

const entry = (collection: string, name: string, itemDate: string, more: Partial<ManifestEntry> = {}): ManifestEntry => ({ dataset: 'buildings', collection, item: name.replace(/_2056.*/, ''), itemDate, asset: name, size: 1, path: `${collection}/${name}`, href: '', ...more });
const dxf = (date: string, sheet: string): ManifestEntry => entry(BUILDINGS_2_COLLECTION, `swissbuildings3d_2_${date}_${sheet}_2056_5728.dxf.zip`, date);
const gml = (year: string, sheet: string, more?: Partial<ManifestEntry>): ManifestEntry => entry(BUILDINGS_COLLECTION, `swissbuildings3d_3_0_${year}_${sheet}_2056_5728.citygml.zip`, year, more);
const chosen = (...entries: ManifestEntry[]): string[] => selectFiles(entries, '/x', { minE: 0, minN: 0, maxE: 1, maxN: 1 }).buildings.map((f) => f.entry.item);

test('a DXF sheet is read in its newest edition', () => {
  assert.deepEqual(chosen(dxf('2021-09', '1264-21'), dxf('2024-05', '1264-21'), dxf('2021-09', '1264-22')), ['swissbuildings3d_2_2024-05_1264-21', 'swissbuildings3d_2_2021-09_1264-22']);
});

test('a DXF sheet is not read any more when CityGML has the whole sheet now', () => {
  const old = dxf('2021-09', '1264-21');
  assert.deepEqual(chosen(old, gml('2025', '1264-21', { partOfSheet: false })), ['swissbuildings3d_3_0_2025_1264-21']);
  assert.equal(chosen(old, gml('2025', '1264-22', { partOfSheet: false })).length, 2, 'another sheet');
  assert.equal(chosen(old, gml('2025', '1264-21', { partOfSheet: true })).length, 2, 'only a part of it');
  assert.equal(chosen(old, gml('2025', '1264-21')).length, 2, 'not known');
  assert.deepEqual(chosen(old, gml('2023', '1264-21', { partOfSheet: true }), gml('2025', '1264-21', { partOfSheet: false })), ['swissbuildings3d_3_0_2023_1264-21', 'swissbuildings3d_3_0_2025_1264-21'], 'the newest CityGML file counts');
});
