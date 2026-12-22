import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Converter } from '../lib/crs.ts';
import { parseTileName, type RasterTile } from '../map/sources.ts';
import { Mosaic } from '../map/world/mosaic.ts';
import { heightTiff } from './package.ts';
import { BUILT_UP, TREES, type Raster } from './rasters.ts';
import { GROUND_GSD, joinHeights, lakeAt, measureOffsets, NO_LAKE, SEAM_BLEND, stillWater, SwissGround, treeShare, type Offsets, type Seam } from './seam.ts';

type Heights = (e: number, n: number) => number;

/** Runs a test with a function that writes height tiles of invented 1 km cells; `more`: pixels beyond each side. */
async function withTiles(run: (tile: (cell: string, gsd: number, height: Heights, more?: number) => Promise<RasterTile>) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'seam-'));
  try {
    await run(async (cell, gsd, height, more = 0) => {
      const [e, n] = cell.split('-').map((v) => Number(v) * 1000) as [number, number];
      const asset = `swissalti3d_2024_${cell}_${gsd}_2056_5728.tif`;
      const file = path.join(dir, `${more}_${asset}`);
      await writeFile(file, heightTiff(e - more * gsd, n + 1000 + more * gsd, gsd, 1000 / gsd + 2 * more, height, 2056));
      return { ...parseTileName(asset)!, file, entry: { dataset: 'terrain', collection: '', item: '', asset, itemDate: '2024', size: 0, sha256: '', path: '', href: '', ...(more ? { open: 'all' as const } : {}) } };
    });
  } finally {
    await rm(dir, { recursive: true });
  }
}

/** The Swiss cell ends here in the east. */
const EDGE = 2610000;
/** Degrees that are the metres of the grid, so the surface model can be written in them. */
const crs: Converter = { id: 'test', fromWgs84: (g) => ({ e: g.lon, n: g.lat }), toWgs84: (p) => ({ lon: p.e, lat: p.n }) };

/** A raster round the middle cell, 3 km a side. */
function raster(height: Heights, gsd = 10): Raster {
  const side = 3000 / gsd;
  const data = Float32Array.from({ length: side * side }, (_, i) => height(2608000 + ((i % side) + 0.5) * gsd, 1204000 - (Math.floor(i / side) + 0.5) * gsd));
  return { x0: 2608000, y0: 1204000, dx: gsd, dy: gsd, width: side, height: side, bands: 1, data };
}

/** As the import does it: the offset measured, the open heights moved by it and joined. */
async function join(tiles: RasterTile[], height: Heights, cover: Heights = () => 0): Promise<{ seam: Seam; offsets: Offsets }> {
  const surface = raster(height);
  const lakes = stillWater(surface);
  const offsets = await measureOffsets(tiles, { crs, surface, lakes, lift: 0, cover });
  const { width, height: rows } = surface;
  const share = treeShare(Uint8Array.from(raster((e, n) => (cover(e, n) === TREES ? 1 : 0)).data), width, rows, 10);
  const lake = new Uint8Array(width * rows);
  const moved = raster(offsets.raw);
  for (let i = 0; i < lake.length; i++) {
    const [e, n] = [moved.x0 + ((i % width) + 0.5) * 10, moved.y0 - (Math.floor(i / width) + 0.5) * 10];
    const at = lakeAt(lakes, e, n);
    lake[i] = at.share * 255;
    moved.data[i]! += offsets.at(e, n, share[i]! / 255, at);
  }
  return { offsets, seam: joinHeights(moved, lake, offsets.raw, await SwissGround.read(tiles), BEYOND) };
}

/** The cells round the only Swiss one. */
const BEYOND = new Set(['2608,1201', '2608,1202', '2608,1203', '2609,1201', '2609,1203', '2610,1201', '2610,1202', '2610,1203']);
/** A hillside, 20% to the east and a little to the north. */
const hill: Heights = (e, n) => 400 + (e - 2609000) / 5 + (n - 1202000) / 20;
const near = (value: number, wanted: number, within: number, what = ''): void => assert.ok(Math.abs(value - wanted) <= within, `${what} ${value}, not ${wanted} ± ${within}`);

test('two height grids with a known offset join without a step, and the Swiss side stays as it is', async () => {
  await withTiles(async (tile) => {
    const swissTile = await tile('2609-1202', 2, hill);
    // 7 m too high, and a wave of ±4 m along the edge on top, which no offset can take away
    const wave = (n: number): number => 4 * Math.sin(((n - 1202000) * 2 * Math.PI) / 250);
    const { seam, offsets } = await join([swissTile], (e, n) => hill(e, n) + 7 + wave(n));
    // also across the corners
    assert.deepEqual([...seam.fine].sort(), [...BEYOND]);
    near(offsets.range('open')![0], -7, 0.6, 'offset');
    assert.equal(offsets.range('forest'), undefined);
    assert.ok(seam.difference[1] < seam.difference[0]);

    // as the map build reads it: the Swiss file, and beside it the open data as fine
    const mosaic = new Mosaic([swissTile, await tile('2610-1202', GROUND_GSD, seam.open, 1)], 'height');
    const { grid } = await mosaic.read({ minE: EDGE - 400, minN: 1202100, maxE: EDGE + 400, maxN: 1202900 }, 2);
    await mosaic.closeAll();
    const row = (n: number): number => Math.floor((grid.maxN - n) / grid.res);
    const at = (e: number, n: number): number => grid.data[row(n) * grid.width + Math.floor((e - grid.minE) / grid.res)]!;
    for (let n = 1202101; n < 1202900; n += 2) {
      for (let e = EDGE - 399; e < EDGE; e += 2) near(at(e, n), hill(e, n), 1e-3, `the Swiss side at ${e},${n}:`);
      // the hill rises by 0.4 m from one pixel to the next, also across the edge
      near(at(EDGE + 1, n) - at(EDGE - 1, n), 0.4, 0.1, `the step at the edge, ${n}:`);
      for (let e = EDGE + 1; e < EDGE + 399; e += 2) near(at(e + 2, n) - at(e, n), 0.4, 0.15, `the step at ${e},${n}:`);
    }
    // farther away only the offset is left
    const far = EDGE + SEAM_BLEND + 5;
    near(seam.open(far, 1202505), hill(far, 1202505) + 7 + wave(1202505) + offsets.range('open')![0], 0.6, 'far away');
  });
});

test('forest and open ground each get their own offset', async () => {
  await withTiles(async (tile) => {
    // the southern half is wooded on both sides: the open data shows the tree tops
    const wooded = (_e: number, n: number): boolean => n < 1202500;
    const cover: Heights = (e, n) => (wooded(e, n) ? TREES : e > 2609700 && e < 2609900 ? BUILT_UP : 0);
    // the roofs of built-up ground do not count
    const { seam, offsets } = await join([await tile('2609-1202', 2, hill)], (e, n) => hill(e, n) + (wooded(e, n) ? 15 : cover(e, n) === BUILT_UP ? 9 : 1), cover);
    near(offsets.range('open')![0], -1, 0.1, 'open ground');
    near(offsets.range('forest')![0], -15, 0.1, 'forest');
    for (const n of [1202205, 1202805]) near(seam.open(EDGE + 600, n), hill(EDGE + 600, n), 0.1, `beyond the blend at ${n}:`);
  });
});

test('a lake stays level and joins its Swiss part, whatever the ground round it does', async () => {
  await withTiles(async (tile) => {
    // a lake across the edge, 0.4 m lower in the open data, with a hillside to its north that the open data shows 12 m too high
    const lake = (n: number): boolean => n < 1202600;
    const land: Heights = (e, n) => 300 + (n - 1202600) / 4 + (e - 2609000) / 50;
    const { seam } = await join([await tile('2609-1202', 2, (e, n) => (lake(n) ? 300.4 : land(e, n)))], (e, n) => (lake(n) ? 300 : land(e, n) + 12));
    for (const e of [EDGE + 1, EDGE + 151, EDGE + 501, EDGE + 901]) for (let n = 1202055; n < 1202450; n += 50) near(seam.open(e, n), 300.4, 0.05, `the lake at ${e},${n}:`);
    near(seam.open(EDGE + 1, 1202850), land(EDGE + 1, 1202850), 0.3, 'the hillside');
  });
});

test('between two lakes close together the ground goes from one offset to the other without a step', async () => {
  await withTiles(async (tile) => {
    // the same height in the open data, one pixel of land between them, and 1.5 m apart in the Swiss heights
    const land = (e: number): boolean => e > 2609500 && e < 2609510;
    const height: Heights = (e) => (land(e) ? 305 : 300);
    const lakes = stillWater(raster(height));
    const offsets = await measureOffsets([await tile('2609-1202', 2, (e) => (land(e) ? 305 : e < 2609500 ? 300.8 : 299.3))], { crs, surface: raster(height), lakes, lift: 0, cover: () => 0 });
    const at = (e: number): number => offsets.at(e, 1202500, 0, lakeAt(lakes, e, 1202500));
    near(at(2609400), 0.8, 0.01, 'the western lake');
    near(at(2609600), -0.7, 0.01, 'the eastern lake');
    for (let e = 2609480; e < 2609530; e += 0.5) near(at(e + 0.5) - at(e), 0, 0.1, `the step at ${e}:`);
  });
});

test('the offset of a place does not change with the cells imported', async () => {
  await withTiles(async (tile) => {
    // eastward ever higher, so another choice of files would give another median
    const cells = Array.from({ length: 12 }, (_, i) => 2600 + i);
    const tiles = await Promise.all(cells.map((c) => tile(`${c}-1202`, 10, () => 500)));
    const surface: Raster = { x0: 2600000, y0: 1203000, dx: 50, dy: 50, width: 240, height: 20, bands: 1, data: Float32Array.from({ length: 4800 }, (_, i) => 500 + (i % 240) / 10 + (i % 7) / 100) };
    const measure = (files: RasterTile[]) => measureOffsets(files, { crs, surface, lakes: stillWater(surface), lift: 0, cover: () => 0 });
    const [all, west] = [await measure(tiles), await measure(tiles.slice(0, 8))];
    const at = (o: Offsets, e: number): number => o.at(e, 1202500, 0, NO_LAKE);
    // nothing farther away than the margin counts
    assert.equal(at(all, 2603200), at(west, 2603200));
    assert.notEqual(at(all, 2606900), at(west, 2606900));
  });
});

test('the edge runs round the holes of a file, and not along a cell whose file was not read', async () => {
  await withTiles(async (tile) => {
    const swiss = await SwissGround.read([await tile('2609-1202', 10, (e, n) => (e > 2609400 && e < 2609600 && n > 1202400 && n < 1202600 ? -9999 : 5))]);
    const edge = swiss.edge(new Set());
    assert.equal(edge.length, 400);
    assert.ok(edge.every(([e, n, h]) => h === 5 && e > 2609390 && e < 2609610 && n > 1202390 && n < 1202610));
    // open data in the cell to the east
    assert.equal(swiss.edge(new Set(['2610,1202'])).length, 900);
  });
});

test('coarse files with a pixel more on each side join without a step', async () => {
  await withTiles(async (tile) => {
    const steps = async (more: number): Promise<number> => {
      const m = new Mosaic([await tile('2609-1202', 10, hill, more), await tile('2610-1202', 10, hill, more), await tile('2609-1203', 2, hill), await tile('2610-1203', 2, hill)], 'height');
      const { grid } = await m.read({ minE: EDGE - 50, minN: 1202980, maxE: EDGE + 50, maxN: 1203100 }, 2);
      await m.closeAll();
      let most = 0;
      const r = Math.floor((grid.maxN - 1202985) / grid.res);
      for (let c = 1; c < grid.width; c++) most = Math.max(most, Math.abs(grid.data[r * grid.width + c]! - grid.data[r * grid.width + c - 1]!));
      return most;
    };
    near(await steps(1), 0.4, 0.01);
    // what it is for
    assert.ok((await steps(0)) > 1.5);
  });
});

test('still water is found by its one height', () => {
  const [width, height] = [12, 10];
  const data = Float32Array.from({ length: width * height }, (_, i) => (i % width >= 5 ? 270.5 : 280 + i / 7));
  const lakes = stillWater({ x0: 0, y0: 0, dx: 1, dy: 1, width, height, bands: 1, data });
  // from one pixel of the shore on
  assert.deepEqual([3, 4, 5, 11].map((c) => lakes.raster.data[5 * width + c]), [0, 1, 1, 1]);
  assert.deepEqual(lakeAt(lakes, 7.5, -5.5), { share: 1, of: new Map([[1, 1]]) });
  assert.equal(lakes.levels[1], 270.5);
  assert.equal(lakeAt(lakes, 4, -5.5).share, 0.5);
  assert.equal(lakeAt(lakes, 2, -5.5).share, 0);
  // two lakes of the same height are two
  const two = stillWater({ x0: 0, y0: 0, dx: 1, dy: 1, width, height, bands: 1, data: data.map((_, i) => (i % width < 4 || i % width > 7 ? 270.5 : 300 + i)) });
  assert.deepEqual([two.raster.data[5 * width], two.raster.data[5 * width + 11]], [1, 2]);
});

test('the share of trees is that of the square round a pixel, also at the edge', () => {
  const [width, height] = [9, 8];
  const mask = Uint8Array.from({ length: width * height }, (_, i) => Number(i % 3 === 0 || i > 50));
  const share = treeShare(mask, width, height, 10);
  for (let r = 0; r < height; r++)
    for (let c = 0; c < width; c++) {
      let [set, all] = [0, 0];
      for (let y = Math.max(0, r - 3); y <= Math.min(height - 1, r + 3); y++) for (let x = Math.max(0, c - 3); x <= Math.min(width - 1, c + 3); x++, all++) set += mask[y * width + x]!;
      assert.equal(share[r * width + c], Math.round((255 * set) / all), `${c},${r}`);
    }
});

test('an open height that is missing does not spread along the edge', async () => {
  await withTiles(async (tile) => {
    const heights = raster(() => 300);
    const gap = 150 * 300 + 200;
    heights.data[gap] = NaN;
    const seam = joinHeights(heights, new Uint8Array(heights.data.length), () => 300, await SwissGround.read([await tile('2609-1202', 2, () => 303)]), BEYOND);
    near(seam.open(EDGE + 60, 1202495), 303, 0.6);
    near(seam.open(EDGE + 1, 1202700), 303, 0.01);
  });
});

test('buildings and roads abroad stand on the swisstopo ground where the map shows it', async () => {
  await withTiles(async (tile) => {
    // a slope to the east, with a hole in its north; beside it finer ground
    const swiss = await SwissGround.read([await tile('2609-1202', 2, (e, n) => (n > 1202700 ? -9999 : (e - 2609000) / 10)), await tile('2610-1202', 0.5, () => 200)]);
    const ground = swiss.joined(() => 480);
    near(ground(2609701, 1202301), 70.1, 0.01);
    near(ground(2609700, 1202900), 480, 0.01);
    // on the edge of the hole, and on that of the next cell: halfway, as the terrain is drawn
    near(ground(2609701, 1202700), (480 + 70.1) / 2, 0.01);
    near(ground(2610000, 1202301), (200 + 99.9) / 2, 0.01);
    near(ground(2610500, 1202301), 200, 0.01);
    // no file
    near(ground(2611500, 1202300), 480, 0.01);
  });
});
