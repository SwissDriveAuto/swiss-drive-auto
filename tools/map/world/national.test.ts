/** The national base's helpers: the DHM25 cache, the country's cells, the correction's fade. At fictional coordinates. */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { testZip } from '../../swisstopo-download/mock-api.ts';
import { convertDhm25, CORRECTION_FADE, correctionWeight, dhmSample, distanceField, loadDhm25, polygonCells, readDhm25 } from './national.ts';
import { roadCells, rowsAtEnds } from './national-roads.ts';
import { writeGeoPackage } from '../../osm-import/package.ts';
import { gpkgLine } from '../test-helpers.ts';

describe('national base', () => {
  let dir = '';
  after(() => rm(dir, { recursive: true, force: true }));

  it('converts the ascii grid to LV95 decimetres and samples it', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'vt-national-'));
    // 3 × 2 cells of 25 m, LV03 corner (600000, 200000); one without data
    const zip = path.join(dir, 'dhm.zip');
    await writeFile(zip, testZip('dhm.asc', 'ncols 3\r\nnrows 2\r\nxllcorner 600000\r\nyllcorner 200000\r\ncellsize 25\r\nNODATA_value -9999\r\n500 501.5 -9999\r\n510 511 512.25\r\n'));
    const out = path.join(dir, 'dhm25.bin');
    const head = await convertDhm25(zip, out);
    assert.deepEqual(head, { minE: 2600000, maxN: 1200050, res: 25, width: 3, height: 2, valid: 5 });
    const d = await loadDhm25(out);
    // cell centres: the north row at N 1200037.5, the south one at 1200012.5
    assert.equal(dhmSample(d, 2600012.5, 1200037.5), 500);
    assert.equal(dhmSample(d, 2600062.5, 1200012.5), 512.3);
    assert.ok(Math.abs(dhmSample(d, 2600025, 1200025) - (500 + 501.5 + 510 + 511) / 4) < 1e-9, 'bilinear between centres');
    assert.ok(Number.isNaN(dhmSample(d, 2600062.5, 1200037.5)), 'no data stays no data');
    const g = await readDhm25(out, { minE: 2600000, maxE: 2600050, minN: 1200000, maxN: 1200050 }, 25);
    assert.equal(g.res, 25);
    assert.ok(g.data.includes(511));
  });

  it('finds the cells of a polygon: those its edges cross and those inside', () => {
    const E = 2600000;
    const N = 1200000;
    // a 3.5 km square with a 1 km hole in the middle cell
    const cells = polygonCells([
      [
        [[E, N], [E + 3500, N], [E + 3500, N + 3500], [E, N + 3500], [E, N]],
        [[E + 1000, N + 1000], [E + 1000, N + 2000], [E + 2000, N + 2000], [E + 2000, N + 1000], [E + 1000, N + 1000]],
      ],
    ]);
    const k = (e: number, n: number) => `${E / 1000 + e},${N / 1000 + n}`;
    assert.ok(cells.includes(k(0, 0)) && cells.includes(k(3, 3)) && cells.includes(k(2, 1)));
    // the hole's edges run along the cell's borders, so the cell is listed; a cell wholly outside is not
    assert.ok(!cells.includes(k(4, 0)) && !cells.includes(k(-1, 0)));
    assert.equal(new Set(cells).size, cells.length);
  });

  it('measures the distance to the data and fades the correction out over it', () => {
    const has = new Uint8Array(5 * 1);
    has[0] = 1;
    const d = distanceField(has, 5, 1, 32);
    assert.deepEqual([...d], [0, 32, 64, 96, 128]);
    assert.equal(correctionWeight(0), 1);
    assert.equal(correctionWeight(CORRECTION_FADE), 0);
    assert.ok(Math.abs(correctionWeight(CORRECTION_FADE / 2) - 0.5) < 1e-9);
  });

  it('lists the 1 km cells a road passes near', () => {
    // a line from (500, 500) to (2500, 500) in a cell's metres; a 40 m margin reaches no other row
    const geom = gpkgLine([
      [2600500, 1200500, 0],
      [2602500, 1200500, 0],
    ]);
    const cells = roadCells([{ geom }], 40).sort();
    assert.deepEqual(cells, ['2600,1200', '2601,1200', '2602,1200']);
  });

  it('finds the roads at the ends of a carriageway, whatever their class', () => {
    const file = path.join(dir, 'roads.gpkg');
    const road = (uuid: string, line: number[]) => ({ values: { uuid, objektart: '4m Strasse' }, line });
    writeGeoPackage(file, { tlm_strassen_strasse: [road('at', [2600103, 1200000, 0, 2600200, 1200000, 0]), road('beside', [2600050, 1200020, 0, 2600050, 1200400, 0])] });
    assert.deepEqual(rowsAtEnds(file, [[2600000, 1200000, 0, 2600100, 1200000, 0]], 5).map((r) => r.uuid), ['at']);
  });
});
