import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { heightTiff } from '../../osm-import/package.ts';
import type { RasterTile } from '../sources.ts';
import { sample } from '../raster.ts';
import { roadHeights } from './jobs.ts';
import { chooseCellTile, Mosaic } from './mosaic.ts';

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

/** A tile of the cell 2600-1200, for the choice between files. */
const cellTile = (gsd: number, file = `${gsd}.tif`): RasterTile => ({ entry: { dataset: '', collection: '', item: '', itemDate: '', asset: '', size: 0, path: '', href: '' }, file, rect: { minE: 2600000, minN: 1200000, maxE: 2601000, maxN: 1201000 }, gsd });

test('a cell with a 2 m and a 0.5 m terrain file takes the 2 m file, in any order', () => {
  const [fine, coarse] = [cellTile(0.5), cellTile(2)];
  for (const wanted of [2, 4, 8, 16]) {
    assert.equal(chooseCellTile([fine, coarse], wanted), coarse, `${wanted} m, 0.5 m file first`);
    assert.equal(chooseCellTile([coarse, fine], wanted), coarse, `${wanted} m, 2 m file first`);
    assert.equal(chooseCellTile([fine], wanted), fine, `${wanted} m, only a 0.5 m file`);
  }
  // finer than 2 m, only the 0.5 m file is fine enough
  for (const list of [[fine, coarse], [coarse, fine]]) assert.equal(chooseCellTile(list, 1), fine);
});

test('the heights come from the 2 m file, and from the 0.5 m file where it is alone', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mosaic-'));
  try {
    // each file's heights are its own resolution, so a height tells the file
    const [fine, coarse] = [cellTile(0.5, path.join(dir, 'fine.tif')), cellTile(2, path.join(dir, 'coarse.tif'))];
    for (const t of [fine, coarse]) await writeFile(t.file, heightTiff(2600000, 1201000, t.gsd, 1000 / t.gsd, () => t.gsd, 2056));
    for (const [tiles, height] of [[[fine, coarse], 2], [[coarse, fine], 2], [[fine], 0.5]] as const) {
      const m = new Mosaic(tiles, 'height');
      const { grid, info } = await m.read({ minE: 2600400, minN: 1200400, maxE: 2600500, maxN: 1200500 }, 2);
      assert.equal(info.res, 2);
      assert.equal(sample(grid, 2600450, 1200450), height);
      await m.closeAll();
    }
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('aerial images of 10 cm and 2 m never give the same level, so the coarsest fine enough wins in any order', () => {
  const [fine, coarse] = [cellTile(0.1), cellTile(2)];
  // the pixel sizes of the world build's levels: 3.9 m is 3.2 m from the 10 cm file, but only 2 m from the 2 m file
  for (const [wanted, expected] of [[0.244, fine], [0.977, fine], [2, coarse], [3.906, fine]] as const) {
    assert.equal(chooseCellTile([fine, coarse], wanted), expected, `${wanted} m`);
    assert.equal(chooseCellTile([coarse, fine], wanted), expected, `${wanted} m`);
  }
});
