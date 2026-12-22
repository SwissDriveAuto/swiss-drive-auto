import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseTileName, type RasterTile } from '../map/sources.ts';
import { Mosaic } from '../map/world/mosaic.ts';
import { heightTiff } from './package.ts';
import { sampleRaster, type Raster } from './rasters.ts';
import { GROUND_GSD, joinHeights, SEAM_BLEND, shareAround, stillWater, SwissGround, type OpenGround } from './seam.ts';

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

/** Open data of 10 m over two cells: the Swiss one in the west, and the one beyond its eastern edge. */
const EDGE = 2610000;
const [WIDTH, HEIGHT] = [200, 100];
function openGround(height: Heights, trees: (e: number, n: number) => boolean = () => false, lake: (e: number, n: number) => boolean = () => false): OpenGround {
  const heights: Raster = { x0: 2609000, y0: 1203000, dx: 10, dy: 10, width: WIDTH, height: HEIGHT, bands: 1, data: new Float32Array(WIDTH * HEIGHT) };
  const [wooded, lakes] = [new Uint8Array(WIDTH * HEIGHT), new Float32Array(WIDTH * HEIGHT)];
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const [e, n] = [heights.x0 + ((i % WIDTH) + 0.5) * 10, heights.y0 - (Math.floor(i / WIDTH) + 0.5) * 10];
    heights.data[i] = height(e, n);
    wooded[i] = Number(trees(e, n));
    lakes[i] = Number(lake(e, n));
  }
  return { heights, trees: shareAround(wooded, WIDTH, HEIGHT), lakes };
}

const COVERED = new Set(['2609,1202']);
/** A hillside, 20% to the east and a little to the north. */
const hill: Heights = (e, n) => 400 + (e - 2609000) / 5 + (n - 1202000) / 20;
const near = (value: number, wanted: number, within: number, what = ''): void => assert.ok(Math.abs(value - wanted) <= within, `${what} ${value}, not ${wanted} ± ${within}`);

test('two height grids with a known offset join without a step, and the Swiss side stays as it is', async () => {
  await withTiles(async (tile) => {
    const swissTile = await tile('2609-1202', 2, hill);
    const swiss = await SwissGround.read([swissTile]);
    // 7 m too high, and a wave of ±4 m along the edge on top, which no offset can take away
    const wave = (n: number): number => 4 * Math.sin(((n - 1202000) * 2 * Math.PI) / 250);
    const seam = joinHeights(openGround((e, n) => hill(e, n) + 7 + wave(n)), swiss, COVERED);
    // the cells round the only Swiss one, also across its corners
    assert.deepEqual([...seam.fine].sort(), ['2608,1201', '2608,1202', '2608,1203', '2609,1201', '2609,1203', '2610,1201', '2610,1202', '2610,1203']);
    near(seam.offset.open![0], -7, 0.6, 'offset');
    assert.equal(seam.offset.forest, undefined);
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
    near(seam.open(far, 1202505), hill(far, 1202505) + 7 + wave(1202505) + seam.offset.open![0], 0.6, 'far away');
  });
});

test('forest and open ground each get their own offset', async () => {
  await withTiles(async (tile) => {
    const swiss = await SwissGround.read([await tile('2609-1202', 2, hill)]);
    // the southern half is wooded on both sides: the open data shows the tree tops
    const wooded = (_e: number, n: number): boolean => n < 1202500;
    const seam = joinHeights(openGround((e, n) => hill(e, n) + (wooded(e, n) ? 15 : 1), wooded), swiss, COVERED);
    near(seam.offset.open![0], -1, 0.1, 'open ground');
    near(seam.offset.forest![0], -15, 0.1, 'forest');
    for (const n of [1202205, 1202805]) near(seam.open(EDGE + 600, n), hill(EDGE + 600, n), 0.1, `beyond the blend at ${n}:`);
  });
});

test('a lake stays level where its shore is moved', async () => {
  await withTiles(async (tile) => {
    // the lake lies beyond the edge only; along the edge the open data is 12 m too high in the north
    const lake = (e: number): boolean => e > EDGE + 40;
    const swiss = await SwissGround.read([await tile('2609-1202', 2, () => 300)]);
    const seam = joinHeights(openGround((e, n) => (lake(e) ? 300 : n > 1202700 ? 312 : 300), undefined, lake), swiss, COVERED);
    for (let n = 1202055; n < 1202950; n += 50) near(seam.open(EDGE + 65, n), 300, 0.01, `the lake at ${n}:`);
    near(seam.open(EDGE + 1, 1202850), 300, 0.2, 'the shore');
  });
});

test('the edge runs round the holes of a file, and not along a cell whose file was not read', async () => {
  await withTiles(async (tile) => {
    const swiss = await SwissGround.read([await tile('2609-1202', 10, (e, n) => (e > 2609400 && e < 2609600 && n > 1202400 && n < 1202600 ? -9999 : 5))]);
    const all = new Set(['2608,1202', '2610,1202', '2609,1201', '2609,1203', '2609,1202']);
    const edge = swiss.edge(all);
    assert.equal(edge.length, 400);
    assert.ok(edge.every(([e, n, h]) => h === 5 && e > 2609390 && e < 2609610 && n > 1202390 && n < 1202610));
    // the eastern neighbour has none
    assert.equal(swiss.edge(new Set([...all].filter((c) => c !== '2610,1202'))).length, 900);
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
  assert.deepEqual([3, 4, 5, 11].map((c) => lakes.data[5 * width + c]), [0, 1, 1, 1]);
  assert.equal(sampleRaster(lakes, 1.5, -5.5), 0);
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
