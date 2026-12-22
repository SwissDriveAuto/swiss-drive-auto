import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { heightTiff } from '../../osm-import/package.ts';
import type { RasterTile } from '../sources.ts';
import { sample } from '../raster.ts';
import { roadHeights } from './jobs.ts';
import { Mosaic } from './mosaic.ts';

test('a fine tile keeps its resolution next to more, coarser neighbours of open data', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mosaic-'));
  try {
    const tiles: RasterTile[] = [];
    for (const [e, n, gsd] of [[2600000, 1200000, 2], [2601000, 1200000, 10], [2600000, 1201000, 10], [2601000, 1201000, 10]] as const) {
      const file = path.join(dir, `${e}-${n}.tif`);
      await writeFile(file, heightTiff(e, n + 1000, gsd, 1000 / gsd, () => gsd, 2056));
      tiles.push({ entry: { dataset: '', collection: '', item: '', itemDate: '', asset: '', size: 0, path: '', href: '', ...(gsd === 10 ? { open: 'all' as const } : {}) }, file, rect: { minE: e, minN: n, maxE: e + 1000, maxN: n + 1000 }, gsd });
    }
    const m = new Mosaic(tiles, 'height');
    // the corner tile of the fine cell, with a margin into the three others
    const { info } = await m.read({ minE: 2600490, minN: 1200490, maxE: 2601010, maxN: 1201010 }, 2);
    assert.equal(info.cells, 4);
    assert.equal(info.res, 2);
    await m.closeAll();
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('a road at the edge of two coarse cells gets the height of the ground there', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mosaic-'));
  try {
    const tiles: RasterTile[] = [];
    for (const e of [2600000, 2601000]) {
      const file = path.join(dir, `${e}.tif`);
      await writeFile(file, heightTiff(e, 1201000, 10, 100, (x) => 300 + 0.3 * (x - 2601000), 2056));
      tiles.push({ entry: { dataset: '', collection: '', item: '', itemDate: '', asset: '', size: 0, path: '', href: '', open: 'all' }, file, rect: { minE: e, minN: 1200000, maxE: e + 1000, maxN: 1201000 }, gsd: 10 });
    }
    const m = new Mosaic(tiles, 'height');
    for (const { rect } of tiles) assert.ok(Math.abs(sample(await roadHeights(m, rect), 2601000, 1200500) - 300) < 0.01);
    await m.closeAll();
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('a road where a coarse cell of open data meets a fine Swiss one gets one height from both', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mosaic-'));
  try {
    const tiles: RasterTile[] = [];
    for (const [e, gsd, more] of [[2600000, 2, 0], [2601000, 10, 1]] as const) {
      const file = path.join(dir, `${e}.tif`);
      await writeFile(file, heightTiff(e - more * gsd, 1201000 + more * gsd, gsd, 1000 / gsd + 2 * more, (x) => 300 + (x - 2601000), 2056));
      tiles.push({ entry: { dataset: '', collection: '', item: '', itemDate: '', asset: '', size: 0, path: '', href: '', ...(gsd === 10 ? { open: 'all' as const } : {}) }, file, rect: { minE: e, minN: 1200000, maxE: e + 1000, maxN: 1201000 }, gsd });
    }
    const m = new Mosaic(tiles, 'height');
    for (const { rect } of tiles) assert.ok(Math.abs(sample(await roadHeights(m, rect), 2601000, 1200500) - 300) < 0.01);
    await m.closeAll();
  } finally {
    await rm(dir, { recursive: true });
  }
});
