import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { rectToPolygon, type Rect } from '../../lib/geometry.ts';
import { sheetRect } from '../../lib/map-sheets.ts';
import { writeFootprints } from '../test-helpers.ts';
import type { SourceFile } from '../sources.ts';
import { missingSheets, partSheets } from './missing-buildings.ts';

const SHEET = '1166-24';
const r = sheetRect(SHEET)!;
/** A 1 km cell across the east edge of the sheet. */
const across: Rect = { minE: r.maxE - 400, minN: r.minN + 1000, maxE: r.maxE + 600, maxN: r.minN + 2000 };
const file = (name: string, more: object = {}): SourceFile => ({ file: name, entry: { dataset: 'buildings', collection: 'x', item: name.replace(/_2056.*/, ''), itemDate: '', asset: name, size: 1, path: name, href: '', ...more } });
const gml = (sheet: string, more?: object): SourceFile => file(`swissbuildings3d_3_0_2024_${sheet}_2056_5728.citygml.zip`, more);

describe('missing buildings', () => {
  let dir: string;
  let gpkg: string;
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'vt-missing-'));
    gpkg = path.join(dir, 'tlm.gpkg');
    // twelve houses west of the edge of the sheet, three east of it
    const box = (e: number, n: number) => ({ box: [e, n, e + 10, n + 10] as const });
    writeFootprints(gpkg, [...Array.from({ length: 12 }, (_, i) => box(r.maxE - 300 + i * 20, across.minN + 100)), ...[50, 100, 150].map((e) => box(r.maxE + e, across.minN + 100))]);
  });
  after(() => rm(dir, { recursive: true, force: true }));

  it('counts the buildings of a cell across the edge of two sheets, each on its own sheet', async () => {
    assert.deepEqual(await missingSheets([across], [], [], gpkg), [{ sheet: SHEET, outlines: 12 }, { sheet: '1167-13', outlines: 3 }]);
    assert.deepEqual(await missingSheets([across], [gml('1167-13')], [], gpkg), [{ sheet: SHEET, outlines: 12 }]);
  });

  it('counts nothing beside the ground that is built', async () => {
    assert.deepEqual(await missingSheets([{ ...across, maxE: r.maxE - 200 }], [], [], gpkg), [{ sheet: SHEET, outlines: 5 }]);
  });

  it('takes an area that reaches beyond the south of all sheets', async () => {
    assert.deepEqual(await missingSheets([{ minE: 2720000, minN: 1061000, maxE: 2721000, maxN: 1062000 }, across], [], [], gpkg), [{ sheet: SHEET, outlines: 12 }, { sheet: '1167-13', outlines: 3 }]);
  });

  it('counts no building of another country, and asks for the border only when it is needed', async () => {
    let asked = 0;
    const nation = async () => (asked++, rectToPolygon({ ...r, maxE: r.maxE + 75 }));
    assert.deepEqual(await missingSheets([across], [], [], gpkg, nation), [{ sheet: SHEET, outlines: 12 }, { sheet: '1167-13', outlines: 1 }]);
    assert.equal(asked, 1);
    await missingSheets([across], [gml(SHEET), gml('1167-13')], [], gpkg, nation);
    assert.equal(asked, 1);
  });

  it('takes the word of the download about a sheet with only a part of its buildings', () => {
    assert.deepEqual(partSheets([across], [gml(SHEET, { partOfSheet: true }), gml('1167-13', { partOfSheet: false })], []), [SHEET]);
    assert.deepEqual(partSheets([across], [gml(SHEET)], [{ sheet: '1167-13' }]), [SHEET]);
    assert.deepEqual(partSheets([across], [gml(SHEET, { partOfSheet: false })], [{ sheet: '1167-13' }]), []);
  });
});
