import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { rm } from 'node:fs/promises';
import { chooseTiles, RasterReader, sample, cellsOf } from './raster.ts';
import { readSwisstopoFiles, parseTileName, type SwisstopoFiles } from './sources.ts';
import { fixtureHeight, writeFixture, type Fixture } from './test-helpers.ts';

describe('raster', () => {
  let fx: Fixture;
  let files: SwisstopoFiles;
  const area = { minE: 2600500, minN: 1200500, maxE: 2601500, maxN: 1201500 };
  before(async () => {
    fx = await writeFixture();
    files = await readSwisstopoFiles(fx.swisstopoDir, area);
  });
  after(() => rm(fx.dataDir, { recursive: true, force: true }));

  it('parses tile names', () => {
    assert.deepEqual(parseTileName('swissalti3d_2022_2600-1200_0.5_2056_5728.tif'), { rect: { minE: 2600000, minN: 1200000, maxE: 2601000, maxN: 1201000 }, gsd: 0.5 });
    assert.equal(parseTileName('swissboundaries3d_2026-01_2056_5728.gpkg.zip'), undefined);
  });

  it('finds the fixture tiles around the area', () => {
    assert.equal(files.terrain.length, 4);
    assert.equal(files.imagery.length, 4);
    assert.equal(files.buildings.length, 1);
    assert.equal(cellsOf(area).length, 4);
  });

  it('prefers the coarsest resolution that is still fine enough', () => {
    const fine = files.terrain.map((t) => ({ ...t, gsd: 0.5 }));
    const both = [...files.terrain, ...fine];
    assert.equal(chooseTiles(both, area, 2)!.gsd, 0.5);
    assert.equal(chooseTiles(both, area, 60)!.gsd, 50);
    // a resolution that covers only part of the area loses
    assert.equal(chooseTiles([...files.terrain, fine[0]!], area, 1)!.gsd, 50);
  });

  it('mosaics heights across tiles and interpolates a plane exactly', async () => {
    const reader = new RasterReader(files.terrain, 'height');
    const { grid, info } = await reader.read(area, 50);
    await reader.close();
    assert.equal(info.res, 50);
    assert.equal(info.missingCells, 0);
    for (const [e, n] of [
      [2600700, 1200800],
      [2601000, 1201000],
      [2601234, 1200987],
    ] as const) {
      assert.ok(Math.abs(sample(grid, e, n) - fixtureHeight(e, n)) < 1e-3, `${e} ${n}`);
    }
  });

  it('reads RGB imagery', async () => {
    const reader = new RasterReader(files.imagery, 'rgb');
    const { grid } = await reader.read(area, 25);
    await reader.close();
    assert.equal(grid.bands, 3);
    // blue is constant, red grows to the east inside a tile
    assert.ok(Math.abs(sample(grid, 2600600, 1200600, 2) - 90) < 1e-6);
    assert.ok(sample(grid, 2600900, 1200600, 0) > sample(grid, 2600600, 1200600, 0));
  });
});
