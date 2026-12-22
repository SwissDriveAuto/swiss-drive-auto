import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Polygon } from '../lib/geometry.ts';
import { boxBuilding, cityGml, zipText } from '../map/test-helpers.ts';
import { swissBuildings } from './swiss-buildings.ts';

const box = (e: number, n: number, size = 10): Polygon => [[[e, n], [e + size, n], [e + size, n + size], [e, n + size], [e, n]]];

test('a building gives way to a 3D building of the sheets, not to an outline without one', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'swiss-'));
  try {
    const sheet = path.join(dir, 'a.citygml.zip');
    const env = { minE: 2600000, minN: 1200000, maxE: 2601000, maxN: 1201000 };
    await writeFile(sheet, zipText('a.gml', cityGml([boxBuilding('a', 2600100, 1200100, 2600110, 1200110, 400, 410), boxBuilding('b', 2600800, 1200800, 2600810, 1200810, 400, 410)], env)));
    // outlines: over building a, and one without a model
    const spots = [{ minE: 2600100, minN: 1200100, maxE: 2600110, maxN: 1200110 }, { minE: 2600300, minN: 1200300, maxE: 2600310, maxN: 1200310 }];
    const has = await swissBuildings([sheet], spots);
    assert.equal(has(box(2600101, 1200101)), true);
    assert.equal(has(box(2600300, 1200300)), false);
    // wall to wall with a: a neighbour
    assert.equal(has(box(2600110, 1200100)), false);
    assert.equal((await swissBuildings([sheet], []))(box(2600101, 1200101)), false);
    // a sheet that cannot be read stops the import
    await assert.rejects(swissBuildings([path.join(dir, 'none.zip')], spots));
  } finally {
    await rm(dir, { recursive: true });
  }
});
