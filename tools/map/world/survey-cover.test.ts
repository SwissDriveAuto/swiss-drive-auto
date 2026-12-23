import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { LV95_SRS, writePackage } from '../../lib/geopackage-write.ts';
import type { Polygon } from '../../lib/geometry.ts';
import { gpkgPolygon } from '../test-helpers.ts';
import { surveyCover } from './survey-cover.ts';

test('areas come in the same order from every cut, whatever the order of their rows', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cover-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const [E, N] = [2600000, 1200000];
  // two islands of two cantons that overlap: which one lies on top must not depend on the cut
  const square = (e: number, side: number): Polygon => [[[E + e, N], [E + e + side, N], [E + e + side, N + side], [E + e, N + side], [E + e, N]]];
  const areas = [square(0, 5), square(3, 20)];
  const read = (order: number[]) => {
    const file = path.join(dir, `${order.join('')}.gpkg`);
    writePackage(file, {
      rect: { minE: E, minN: N, maxE: E + 100, maxN: N + 100 },
      srs: LV95_SRS,
      features: [{ name: 'cover', columns: ['kind TEXT NOT NULL'], geometry: 'POLYGON', rows: order.map((i) => ({ values: ['island'], blob: gpkgPolygon(areas[i]!), box: [E, E + 100, N, N + 100] })) }],
      attributes: [{ name: 'coverage', create: 'CREATE TABLE coverage (min_e INTEGER, min_n INTEGER, cols INTEGER, rows INTEGER, cell INTEGER, bits BLOB)', fill: (db) => void db.prepare('INSERT INTO coverage VALUES (?, ?, 1, 1, 10, ?)').run(E, N, new Uint8Array(1)) }],
      meta: {},
    });
    return surveyCover(file, () => 0).areas({ minE: E, minN: N, maxE: E + 100, maxN: N + 100 });
  };
  const first = read([0, 1]);
  assert.equal(first.length, 2);
  assert.deepEqual(read([1, 0]), first);
});
