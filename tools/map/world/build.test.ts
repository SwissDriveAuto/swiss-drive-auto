/**
 * A small world package built from the synthetic fixture (fictional
 * coordinates): levels, no-data tiles, buildings, roads across tile edges,
 * and the incremental rebuild.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import { deserialize } from 'node:v8';
import { zipSync } from 'fflate';
import { LV95_SRS } from '../../lib/geopackage-write.ts';
import { geometryBlob } from '../../osm-import/package.ts';
import { writeCut } from '../../survey/cut.ts';
import { CUT_VERSION, emptyCoverage, readRoadWidths, type RoadWidth } from '../../survey/format.ts';
import { readWidthStats } from '../road-report.ts';
import { readGlbInfo } from '../../house/gltf.ts';
import { fingerprint, readSwisstopoFiles } from '../sources.ts';
import { boxBuilding, cityGml, dxfBox, dxfText, FIXTURE_CENTRE, fixtureHeight, fixtureRoads, heightTiff, writeFixture, writeFootprints, writeRailway, writeRoadsGpkg, zipText, type Fixture } from '../test-helpers.ts';
import type { CityBuilding } from '../citygml.ts';
import type { RoadLinesFile } from '../types.ts';
import { buildWorld, imageryLevels, JOB_VERSIONS, type Layer, roadHeightsKey, roadsVersions, terrainKey, type WorldBuildOptions } from './build.ts';
import { releaseWorker, runJob, sheetPartFile } from './jobs.ts';
import type { RailsFile } from './rails-format.ts';
import type { BuildingTileExtras } from './types.ts';
import type { WallExtras } from './walls-format.ts';
import { decodeTerrain } from './terrain-format.ts';
import { clearanceAt, decodeGround, groundShare, type GroundChannel, type GroundTile } from './ground-format.ts';
import { tileAt, tileFile, tileRect } from './quadtree.ts';
import { TILE_FLAG_EMPTY, TILE_FLAG_GROUND, TILE_FLAG_IMAGERY_HIGH, TILE_FLAG_IMAGERY_LOW, TILE_FLAG_PARTLY_EMPTY, TILE_FLAG_REFINABLE, type WorldManifest } from './types.ts';

const c = FIXTURE_CENTRE;
// the fixture's data covers 2 km × 2 km; the area reaches 250 m beyond it on every side
const area = { minE: c.e - 1250, minN: c.n - 1250, maxE: c.e + 1250, maxN: c.n + 1250 };
const shape = { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 };

describe('world build', () => {
  let fx: Fixture;
  let out: string;
  let opts: WorldBuildOptions;
  let manifest: WorldManifest;

  before(async () => {
    fx = await writeFixture();
    out = path.join(fx.dataDir, 'world');
    const files = await readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
    opts = { files, origin: { e0: c.e, n0: c.n }, area, out, shape, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z') };
    const res = await buildWorld(opts);
    assert.deepEqual(res.run.failed, []);
    manifest = res.manifest;
  });
  after(() => rm(fx.dataDir, { recursive: true, force: true }));

  it('writes a manifest with the grid, the levels and every tile', async () => {
    const onDisk = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8')) as WorldManifest;
    assert.deepEqual(onDisk, manifest);
    assert.equal(manifest.format, 'yourmap-world');
    assert.equal(manifest.version, 2);
    assert.deepEqual(manifest.origin, { e0: c.e, n0: c.n });
    assert.equal(manifest.levels.length, 4);
    assert.deepEqual(
      manifest.levels.map((l) => l.spacing),
      [manifest.grid.rootSize / 10, manifest.grid.rootSize / 20, manifest.grid.rootSize / 40, manifest.grid.rootSize / 80],
    );
    for (const p of manifest.progress) assert.equal(p.built, p.planned, `level ${p.level} complete`);
    for (const [level, x, y, minY, maxY] of manifest.terrain.tiles) {
      const t = decodeTerrain(gunzipSync(await readFile(path.join(out, tileFile(manifest.terrain.files, { level, x, y })))));
      assert.equal(t.n, 10);
      assert.equal(t.heights.length, 121);
      assert.ok(t.skirt >= 20);
      for (const h of t.heights) assert.ok(h >= minY - 0.01 && h <= maxY + 0.01, `${h} within ${minY}…${maxY}`);
    }
    assert.equal(manifest.attribution, '© swisstopo');
  });

  it('takes other open data in LV95 as LV95 with LN02 heights, with its own credits; only a frame of its own makes a local package', async () => {
    const open = { attribution: '© OpenStreetMap contributors (ODbL)', datasets: { 'ch.swisstopo.swissalti3d': 'Copernicus DEM GLO-30' } };
    const frame = { kind: 'tmerc', lat0: 40, lon0: -30, e0: 5_500_000, n0: 5_200_000 } as const;
    const build = async (name: string, o: typeof open & { frame?: typeof frame }) => (await buildWorld({ ...opts, out: path.join(fx.dataDir, name), files: { ...opts.files, open: o }, layers: ['terrain'], levels: [0] })).manifest;
    const swiss = await build('world-open-lv95', open);
    assert.deepEqual([swiss.crs.horizontal, swiss.crs.vertical, swiss.attribution], ['EPSG:2056', 'LN02', open.attribution]);
    assert.deepEqual(swiss.sources.map((x) => x.collection), ['open-data', 'open-data', 'open-data']);
    // the terrain is fitted to the roads, so their file is a source of it too
    assert.equal(swiss.sources[0]!.dataset, 'Copernicus DEM GLO-30');
    // a folder with files of both, as a strip across the border: each under its own name
    const [first, ...rest] = opts.files.terrain;
    const terrain = [{ ...first!, entry: { ...first!.entry, open: 'all' as const } }, ...rest];
    const both = (await buildWorld({ ...opts, out: path.join(fx.dataDir, 'world-mixed'), files: { ...opts.files, terrain, open: { ...open, mixed: true } }, layers: ['terrain'], levels: [0] })).manifest;
    assert.deepEqual(both.sources.map((x) => [x.dataset, x.collection]), [['swissALTI3D', 'ch.swisstopo.swissalti3d'], ['Copernicus DEM GLO-30', 'open-data'], ['SWISSIMAGE', 'ch.swisstopo.swissimage-dop10'], ['swissTLM3D', 'ch.swisstopo.swisstlm3d']]);
    // a map alone is made from the roads file too: it is among the sources, in a Swiss package as in one across the border
    const mapOnly = async (name: string, files: typeof opts.files) => (await buildWorld({ ...opts, out: path.join(fx.dataDir, name), files, layers: ['map'], levels: [0] })).manifest.sources.map((x) => x.dataset);
    assert.deepEqual(await mapOnly('world-map-swiss', opts.files), ['swissALTI3D', 'SWISSIMAGE', 'swissTLM3D']);
    const [tlm] = opts.files.roads;
    const joined = { ...opts.files, terrain, roads: [{ ...tlm!, entry: { ...tlm!.entry, open: 'part' as const, sha256: 'f'.repeat(64) } }], open: { ...open, mixed: true, datasets: { ...open.datasets, 'ch.swisstopo.swisstlm3d': 'OpenStreetMap and ESA WorldCover' } } };
    assert.deepEqual(await mapOnly('world-map-mixed', joined), ['swissALTI3D', 'Copernicus DEM GLO-30', 'SWISSIMAGE', 'swissTLM3D', 'OpenStreetMap and ESA WorldCover']);
    // the record of the files with OpenStreetMap data, per layer: the open roads, not swisstopo's
    const record = async (files: typeof opts.files) => (await buildWorld({ ...opts, out: path.join(fx.dataDir, 'world-record'), files, layers: ['terrain'], levels: [0] })).manifest.osmFiles;
    assert.deepEqual(await record(joined), { terrain: [{ path: tlm!.entry.path, sha256: 'f'.repeat(64), size: tlm!.entry.size }] });
    assert.equal(await record(opts.files), undefined, 'built again from swisstopo data alone');
    const local = await build('world-open-local', { ...open, frame });
    assert.deepEqual([local.crs.horizontal, local.crs.vertical, 'projection' in local.crs && local.crs.projection], ['local', 'EGM2008', frame]);
  });

  it('builds the roads again when the terrain under them changes, also where only coarse terrain exists', async () => {
    const terrain = opts.files.terrain.map((t) => ({ ...t, gsd: 10 }));
    const o = { ...opts, out: path.join(fx.dataDir, 'world-coarse'), files: { ...opts.files, terrain }, layers: ['roads' as const] };
    await buildWorld(o);
    assert.deepEqual((await buildWorld({ ...o, dryRun: true })).preview!.roads, { build: 0, skip: 1 });
    const changed = terrain.map((t, i) => (i ? t : { ...t, entry: { ...t.entry, sha256: 'other' } }));
    assert.deepEqual((await buildWorld({ ...o, files: { ...o.files, terrain: changed }, dryRun: true })).preview!.roads, { build: 1, skip: 0 });
  });

  it('knows the height files beside a cell that its road heights come from, only next to open data', () => {
    const tile = (e: number, gsd: number, open?: 'all') => ({ ...opts.files.terrain[0]!, gsd, rect: { minE: e, minN: 1200000, maxE: e + 1000, maxN: 1201000 }, entry: { ...opts.files.terrain[0]!.entry, sha256: `file-${e}`, ...(open ? { open } : {}) } });
    const cell = { minE: 2601000, minN: 1200000, maxE: 2602000, maxN: 1201000 };
    // the key of Swiss maps stays as it was, so they are not built again
    assert.equal(roadHeightsKey([tile(2600000, 2), tile(2601000, 0.5)], cell), 'file-2601000');
    assert.equal(roadHeightsKey([tile(2600000, 10), tile(2601000, 10), tile(2603000, 10)], cell), 'file-2600000,file-2601000:edges');
    assert.equal(roadHeightsKey([tile(2600000, 2, 'all'), tile(2601000, 2)], cell), 'file-2600000,file-2601000:edges');
  });

  it('builds the national roads again with the other ones when the heights of imported roads change', () => {
    assert.deepEqual(roadsVersions('/x/swisstlm3d.gpkg'), { roads: `${JOB_VERSIONS.roads}`, 'roads-national': `${JOB_VERSIONS['roads-national']}` });
    const open = roadsVersions('/x/osm_1.gpkg');
    for (const k of ['roads', 'roads-national'] as const) assert.match(open[k], /^\d+\+open\d+$/);
  });

  it('builds again only the ground of cells with files of two resolutions, whose choice of file has changed', () => {
    const tile = (e: number, gsd: number) => ({ ...opts.files.terrain[0]!, gsd, rect: { minE: e, minN: 1200000, maxE: e + 1000, maxN: 1201000 }, entry: { ...opts.files.terrain[0]!.entry, sha256: `file-${e}-${gsd}` } });
    const cell = { minE: 2601000, minN: 1200000, maxE: 2602000, maxN: 1201000 };
    for (const key of [terrainKey, roadHeightsKey]) {
      assert.equal(key([tile(2601000, 0.5), tile(2601000, 2)], cell), 'file-2601000-0.5,file-2601000-2:coarser');
      // other cells, and neighbours of different resolutions, keep the key they had
      assert.equal(key([tile(2600000, 0.5), tile(2600000, 2), tile(2601000, 2)], cell), 'file-2601000-2');
      assert.equal(key([tile(2600000, 0.5), tile(2601000, 2)], { ...cell, minE: 2600000 }), 'file-2600000-0.5,file-2601000-2');
    }
  });

  it('writes the imagery as a layer of its own: every tile in the low set at these coarse levels, no high set without fine imagery', async () => {
    assert.deepEqual(imageryLevels(manifest.levels), { low: [0, 1, 2, 3], high: [] });
    const im = manifest.imagery!;
    assert.equal(im.files, 'imagery/{set}/{level}/{x}_{y}.jpg');
    assert.equal(im.sets.low.tiles, manifest.terrain.tiles.length);
    assert.equal(im.sets.high.tiles, 0);
    assert.ok(manifest.terrain.tiles.every((t) => t[5] & TILE_FLAG_IMAGERY_LOW && !(t[5] & TILE_FLAG_IMAGERY_HIGH)));
    const [level, x, y] = manifest.terrain.tiles[0]!;
    const jpg = await readFile(path.join(out, im.files.replace('{set}', 'low').replace('{level}', String(level)).replace('{x}', String(x)).replace('{y}', String(y))));
    assert.deepEqual([...jpg.subarray(0, 2)], [0xff, 0xd8], 'a JPEG');
    assert.equal(im.sets.low.bytes + im.sets.high.bytes, manifest.totals.textureBytes);
  });

  it('adds a high set at the levels finer than 2 m where imagery finer than 2 m exists', async () => {
    // the fixture's imagery is coarse; one of its tiles is passed as if it were 0.5 m
    const fine = { ...opts.files.imagery[0]!, gsd: 0.5 };
    const res = await buildWorld({ ...opts, out: path.join(fx.dataDir, 'world-high'), files: { ...opts.files, imagery: [...opts.files.imagery, fine] }, shape: { ...shape, texture: 512 }, layers: ['terrain', 'imagery'] });
    assert.deepEqual(res.run.failed, []);
    const m = res.manifest;
    assert.deepEqual(m.imagery!.sets.low.levels, [0, 1]);
    assert.deepEqual(m.imagery!.sets.high.levels, [2, 3]);
    for (const t of m.terrain.tiles) {
      const r = tileRect(m.grid, { level: t[0], x: t[1], y: t[2] });
      const overFine = r.minE < fine.rect.maxE && fine.rect.minE < r.maxE && r.minN < fine.rect.maxN && fine.rect.minN < r.maxN;
      assert.equal(!!(t[5] & TILE_FLAG_IMAGERY_LOW), t[0] <= 1, `low only at the coarse levels: ${t.join(',')}`);
      assert.equal(!!(t[5] & TILE_FLAG_IMAGERY_HIGH), t[0] >= 2 && overFine, `high only over the fine imagery: ${t.join(',')}`);
    }
  });

  it('flags refinable tiles and the children they have', () => {
    const roots = manifest.terrain.tiles.filter((t) => t[0] === 0);
    assert.ok(roots.length >= 1);
    for (const r of roots) {
      assert.ok(r[5] & TILE_FLAG_REFINABLE);
      assert.equal(r[5] & 15, 15, 'all four children built');
    }
    const leaves = manifest.terrain.tiles.filter((t) => t[0] === 3);
    assert.ok(leaves.every((t) => (t[5] & (TILE_FLAG_REFINABLE | 15)) === 0));
  });

  it('marks tiles beyond the data and gives them heights from the fill field', () => {
    const partly = manifest.terrain.tiles.filter((t) => t[5] & TILE_FLAG_PARTLY_EMPTY);
    assert.ok(partly.length > 0, 'the area reaches beyond the data');
    const empty = manifest.terrain.tiles.filter((t) => t[5] & TILE_FLAG_EMPTY);
    assert.ok(empty.length > 0, 'some leaves lie wholly beyond the data');
    for (const t of manifest.terrain.tiles) {
      assert.ok(Number.isFinite(t[3]) && Number.isFinite(t[4]), 'no-data posts are filled');
      // the fixture is a plane rising to the north-east: filled heights stay near it
      assert.ok(t[3] > fixtureHeight(area.minE, area.minN) - 60 && t[4] < fixtureHeight(area.maxE, area.maxN) + 60, JSON.stringify(t));
    }
  });

  it('builds detailed and far building tiles with the building index', async () => {
    assert.ok(manifest.buildings && manifest.buildingsFar);
    assert.equal(manifest.totals.buildings, 3, 'A, B and C (900 m east) lie in the area');
    const glbs = await Promise.all(manifest.buildings.tiles.map((t) => readFile(path.join(out, tileFile(manifest.buildings!.files, { x: t[0], y: t[1] })))));
    const extras = glbs.map((g) => JSON.parse(new TextDecoder().decode(new Uint8Array(g).subarray(20, 20 + new DataView(g.buffer, g.byteOffset).getUint32(12, true)))) as { nodes: { extras?: { buildings?: { id: string; egid?: number }[] } }[] });
    const all = extras.flatMap((j) => j.nodes.flatMap((n) => n.extras?.buildings ?? []));
    assert.deepEqual(all.map((b) => b.id).sort(), ['A', 'B', 'C']);
    assert.equal(all.find((b) => b.id === 'A')!.egid, 9000001);
    assert.ok(manifest.buildingsFar.tiles.every((t) => t[5] === t[4] * 10), 'ten triangles per far box');
  });

  it('builds the map layer: map tiles, the road graph and the places', async () => {
    const map = manifest.map!;
    assert.ok(map, 'manifest.map');
    assert.deepEqual(map.levels.map((l) => l.size), [8000, 2000, 1000]);
    assert.ok(map.levels.every((l) => l.tiles.length > 0));
    // the fixture's drawn roads (the ferry is not a road; the tunnel is part of the graph)
    assert.equal(map.counts.edges, 5);
    const graph = JSON.parse(await readFile(path.join(out, map.graph), 'utf8')) as { format: string; edges: number[] };
    assert.equal(graph.format, 'yourmap-nav');
    const l = map.levels[2]!;
    const [x, y] = l.tiles[0]!;
    const tile = JSON.parse(await readFile(path.join(out, l.files.replace('{x}', String(x)).replace('{y}', String(y))), 'utf8')) as { lines: Record<string, unknown> };
    assert.ok(Object.keys(tile.lines).length > 0);
  });

  it('builds the address layer: road names per 1 km tile, without house numbers when the directory is not downloaded', async () => {
    const address = manifest.address!;
    assert.ok(address, 'manifest.address');
    assert.equal(address.size, manifest.grid.rootSize / 2 ** manifest.roads!.level, "the tiles of the road and building layer");
    assert.ok(address.tiles.length > 0 && address.counts.roads > 0);
    assert.equal(address.counts.addresses, 0);
    const [x, y] = address.tiles[0]!;
    const tile = JSON.parse(await readFile(path.join(out, address.files.replace('{x}', String(x)).replace('{y}', String(y))), 'utf8')) as { format: string };
    assert.equal(tile.format, 'yourmap-address-tile');
    assert.ok(!manifest.sources.some((s) => s.dataset === 'Building addresses'));
  });

  it('cuts the road centrelines at tile edges with matching ends', async () => {
    assert.ok(manifest.roadLines && manifest.roads);
    const files = await Promise.all(manifest.roadLines.tiles.map(async (t) => JSON.parse(await readFile(path.join(out, tileFile(manifest.roadLines!.files, { x: t[0], y: t[1] })), 'utf8')) as RoadLinesFile));
    // the 4 m road runs across the centre from west to east, cut at the tile edges (x = 0 at the centre)
    const pieces = files.flatMap((f) => f.lines.filter((l) => l.kind === '4m Strasse' && !l.carried && l.points.length >= 6));
    const ends = (p: number[]) => [p.slice(0, 3), p.slice(-3)] as const;
    const atSeam = pieces.flatMap((p) => ends(p.points)).filter((e) => Math.abs(e[0]!) < 0.01);
    assert.equal(atSeam.length, 2, 'one piece ends and the next starts at the seam');
    assert.ok(Math.abs(atSeam[0]![1]! - atSeam[1]![1]!) < 0.01 && Math.abs(atSeam[0]![2]! - atSeam[1]![2]!) < 0.01, 'same point, same height');
    // the ends at the seam are not capped (the road goes on)
    for (const p of pieces) {
      const [first, last] = ends(p.points);
      if (Math.abs(first[0]!) < 0.01) assert.equal(p.caps?.[0], false);
      if (Math.abs(last[0]!) < 0.01) assert.equal(p.caps?.[1], false);
    }
  });

  it('paints the land cover of every terrain tile, with the single trees in the leaves', async () => {
    assert.deepEqual(manifest.ground, { files: 'ground/{level}/{x}_{y}.bin', size: 50, tiles: manifest.terrain.tiles.length });
    assert.ok(manifest.terrain.tiles.every((t) => t[5] & TILE_FLAG_GROUND));
    const leafAt = async (e: number, n: number): Promise<{ tile: GroundTile; share: (ch: GroundChannel) => number }> => {
      const t = tileAt(manifest.grid, 3, e, n)!;
      const tile = decodeGround(gunzipSync(await readFile(path.join(out, tileFile(manifest.ground!.files, t)))));
      const r = tileRect(manifest.grid, t);
      const px = Math.floor(((e - r.minE) / (r.maxE - r.minE)) * tile.size);
      const py = Math.floor(((r.maxN - n) / (r.maxN - r.minN)) * tile.size);
      return { tile, share: (ch) => groundShare(tile, ch, px, py) };
    };
    assert.equal((await leafAt(c.e + 150, c.n + 150)).share('forest'), 1, 'inside the forest');
    assert.equal((await leafAt(c.e + 250, c.n + 250)).share('forest'), 0, 'in its clearing');
    assert.equal((await leafAt(c.e - 300, c.n - 300)).share('water'), 1, 'the lake');
    const road = await leafAt(c.e - 200, c.n - 5);
    assert.ok(road.share('asphalt') > 0.5, 'the paved road');
    assert.equal(road.share('forest'), 0);
    // the leaves (5 m pixels) carry the clearance: on the road it is negative, 20 m off it about 20 m less the road's half-width
    {
      const t = tileAt(manifest.grid, 3, c.e - 200, c.n - 5)!;
      const r = tileRect(manifest.grid, t);
      const on = clearanceAt(road.tile, (c.e - 200 - r.minE) / 250, (r.maxN - (c.n - 5)) / 250, 0)!;
      assert.ok(on < 0, `on the road: ${on}`);
    }
    assert.ok((await leafAt(c.e + 16, c.n + 15)).share('gravel') > 0.5, 'the ground around building A');
    const { tile } = await leafAt(c.e - 50, c.n + 60);
    const t = tileAt(manifest.grid, 3, c.e - 50, c.n + 60)!;
    const r = tileRect(manifest.grid, t);
    const trees = [...tile.trees].reduce<[number, number][]>((list, v, i) => (i % 2 ? (list[list.length - 1]![1] = v, list) : [...list, [v, 0]]), []);
    assert.equal(trees.length, 1, 'one single tree in this leaf');
    assert.ok(Math.abs(r.minE + (trees[0]![0] / 65536) * 250 - (c.e - 50)) < 0.01 && Math.abs(r.maxN - (trees[0]![1] / 65536) * 250 - (c.n + 60)) < 0.01);
    const root = manifest.terrain.tiles.find((x) => x[0] === 0)!;
    const rootTile = decodeGround(gunzipSync(await readFile(path.join(out, tileFile(manifest.ground!.files, { level: 0, x: root[1], y: root[2] })))));
    assert.equal(rootTile.trees.length, 0, 'trees only in the leaves');
    assert.equal(rootTile.clearance, undefined, 'no clearance in coarse tiles');
  });

  it('adds the ground layer to a package built without it, leaving its tiles alone', async () => {
    const dir = path.join(fx.dataDir, 'world-add');
    const first = await buildWorld({ ...opts, out: dir, layers: ['terrain', 'buildings', 'roads', 'far'] });
    assert.equal(first.manifest.ground, undefined);
    const leaf = first.manifest.terrain.tiles.find((t) => t[0] === 3)!;
    const file = path.join(dir, tileFile(first.manifest.terrain.files, { level: leaf[0], x: leaf[1], y: leaf[2] }));
    const before = (await stat(file)).mtimeMs;
    const added = await buildWorld({ ...opts, out: dir, layers: ['ground'] });
    assert.equal(added.run.built, first.manifest.terrain.tiles.length, 'only the ground jobs');
    assert.equal((await stat(file)).mtimeMs, before);
    assert.equal(added.manifest.ground?.tiles, first.manifest.terrain.tiles.length);
    assert.deepEqual(
      added.manifest.terrain.tiles.map((t) => [...t.slice(0, 5), t[5] & ~TILE_FLAG_GROUND]),
      first.manifest.terrain.tiles,
    );
  });

  it('skips everything on a second run and rebuilds only what is missing', async () => {
    const again = await buildWorld(opts);
    assert.equal(again.run.built, 0);
    assert.ok(again.run.skipped > 20);
    const leaf = manifest.terrain.tiles.find((t) => t[0] === 3)!;
    const file = path.join(out, tileFile(manifest.terrain.files, { level: leaf[0], x: leaf[1], y: leaf[2] }));
    await rm(file);
    const third = await buildWorld(opts);
    assert.equal(third.run.built, 1);
    assert.ok((await stat(file)).size > 0);
    assert.deepEqual(third.manifest.terrain.tiles, manifest.terrain.tiles);
    // the tile built again has the same contents: a race on it is the same
    assert.deepEqual(Object.keys(manifest.raceBuild![0]!.groups), ['roads', 'tunnels', 'terrain', 'buildings', 'ground']);
    assert.deepEqual(third.manifest.raceBuild, manifest.raceBuild);
  });

  it('gives a new build of the same data the same race build, at another time and in worker threads', async () => {
    const again = await buildWorld({ ...opts, out: path.join(fx.dataDir, 'world-again'), inProcess: false, now: new Date('2021-05-06T00:00:00Z') });
    assert.deepEqual(again.run.failed, []);
    assert.deepEqual(again.manifest.raceBuild, manifest.raceBuild);
  });

  it('builds the same without its cache, or with a file of it missing, for every layer; and only what the layer needs', async () => {
    const name = 'world-no-cache';
    const copy = path.join(fx.dataDir, name);
    const filesOf = async (dir: string): Promise<Record<string, string>> => {
      const found: Record<string, string> = {};
      for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
        const f = path.relative(dir, path.join(e.parentPath, e.name));
        if (e.isFile() && !f.startsWith('.cache') && !['manifest.json', 'build-state.json'].includes(f)) found[f] = createHash('sha256').update(await readFile(path.join(dir, f))).digest('hex');
      }
      return found;
    };
    const was = await filesOf(out);
    const cases: { gone: string[]; layers: Layer[]; built: string[] }[] = [
      { gone: ['buildings'], layers: ['buildings'], built: ['buildings', 'sheet'] },
      { gone: ['buildings-far'], layers: ['far'], built: ['buildings', 'far', 'heights', 'roads', 'sheet'] },
      { gone: ['ground'], layers: ['ground'], built: ['buildings', 'ground', 'heights', 'roads', 'sheet'] },
      { gone: ['terrain'], layers: ['terrain'], built: ['fill', 'heights', 'roads', 'terrain'] },
      { gone: ['roads'], layers: ['roads'], built: ['heights', 'roads', 'roads-tile'] },
      { gone: ['terrain', 'roads', 'ground', 'map', 'nav'], layers: ['roads', 'terrain', 'map', 'ground', 'address'], built: ['address', 'buildings', 'fill', 'ground', 'heights', 'map', 'nav', 'roads', 'roads-tile', 'sheet', 'terrain'] },
    ];
    for (const { gone, layers, built } of cases) {
      await rm(copy, { recursive: true, force: true });
      await cp(out, copy, { recursive: true });
      const o = { ...opts, out: copy, layers };
      const doneBy = (p: Record<string, { build: number }>) => [...new Set(Object.entries(p).flatMap(([k, n]) => (n.build ? [k.split(':')[0]!] : [])))].sort();
      await rm(path.join(copy, '.cache'), { recursive: true });
      // (the buildings alone are another build than with the roads, which cuts tunnels out of them)
      if (layers[0] !== 'buildings') assert.deepEqual(doneBy((await buildWorld({ ...o, dryRun: true })).preview!), [], `${layers.join()}: nothing reads the cache`);
      for (const d of gone) await rm(path.join(copy, d), { recursive: true });
      const planned = (await buildWorld({ ...o, dryRun: true })).preview!;
      assert.deepEqual(doneBy(planned), built, layers.join());
      const { run, manifest: m } = await buildWorld(o);
      assert.deepEqual(run.failed, []);
      assert.equal(run.built, Object.values(planned).reduce((s, k) => s + k.build, 0), 'the dry run says the same');
      assert.deepEqual(await filesOf(copy), was, layers.join());
      assert.equal(m.totals.buildings, manifest.totals.buildings);
      assert.deepEqual(m.raceBuild, manifest.raceBuild);
      assert.equal((await buildWorld(o)).run.built, 0);
    }
    // the last copy has its whole cache again: one file of it goes, and a file made from it
    const cell = manifest.buildings!.tiles[0]!.slice(0, 2).join('_');
    await rm(path.join(copy, '.cache', 'boxes', `${cell}.v8`));
    await rm(path.join(copy, 'buildings-far'), { recursive: true });
    const { run } = await buildWorld({ ...opts, out: copy, layers: ['far'] });
    assert.equal(run.perKind.buildings!.built, 1, 'only the buildings of that cell');
    assert.equal(run.perKind.sheet?.built ?? 0, 0);
    assert.deepEqual(await filesOf(copy), was);
  });

  it('stops before it writes anything when a sheet of the package is not on the disk, or the cache cannot be made again', async () => {
    const copy = path.join(fx.dataDir, 'world-no-source');
    await cp(out, copy, { recursive: true });
    const everything = async () => Promise.all((await readdir(copy, { recursive: true })).sort().map(async (f) => [f, (await stat(path.join(copy, f))).mtimeMs]));
    const was = await everything();
    const [sheet] = opts.files.buildings;
    const none = { ...opts.files, buildings: [] };
    const o = { ...opts, out: copy };
    for (const dryRun of [true, false]) await assert.rejects(buildWorld({ ...o, files: none, layers: ['buildings'], dryRun }), /buildings of 1 files that are not on this computer.*9999-11.*blocks -- download/);
    // layers that do not build buildings, with the cache there, need no sheet
    assert.equal((await buildWorld({ ...o, files: none, layers: ['ground'], dryRun: true })).preview!.ground!.build, 0);
    // listed, but the file is gone
    const gone = { ...opts.files, buildings: [{ ...sheet!, file: `${sheet!.file}.gone` }] };
    await assert.rejects(buildWorld({ ...o, files: gone, layers: ['buildings'] }), /not on the disk: Download them again/);
    // a newer edition has another name and the same number
    const newer = path.join(path.dirname(sheet!.file), 'swissbuildings3d_3_0_2025_9999-11_2056_5728.citygml.zip');
    await cp(sheet!.file, newer);
    const edition = { ...opts.files, buildings: [{ entry: { ...sheet!.entry, itemDate: '2025-01-01T00:00:00Z' }, file: newer }] };
    assert.ok((await buildWorld({ ...o, files: edition, dryRun: true })).preview!.buildings!.build > 0);
    // an area without buildings of the sheet needs it no more than before
    const far = { minE: area.minE, minN: area.maxN - 100, maxE: area.minE + 100, maxN: area.maxN };
    await buildWorld({ ...o, files: none, layers: ['buildings'], only: far, dryRun: true });
    assert.deepEqual(await everything(), was, 'nothing was written');

    // the ground needs the buildings of the cache, which other data would not give again
    await rename(path.join(copy, '.cache'), path.join(fx.dataDir, 'cache-aside'));
    await rm(path.join(copy, 'ground'), { recursive: true });
    await assert.rejects(buildWorld({ ...o, files: edition, layers: ['ground'] }), /cannot be made again as they were.*buildings:/);
    await assert.rejects(buildWorld({ ...o, files: none, layers: ['ground'] }), /are not on this computer/);
  });

  it('has no race build until every job of a build is done', async () => {
    const o = { ...opts, out: path.join(fx.dataDir, 'world-stopped'), layers: ['terrain' as const] };
    const whole = await buildWorld(o);
    assert.ok(whole.manifest.raceBuild);
    const t = whole.manifest.terrain.tiles.find((x) => x[0] === 3)!;
    await rm(path.join(o.out, tileFile(whole.manifest.terrain.files, { level: t[0], x: t[1], y: t[2] })));
    const stopped = await buildWorld({ ...o, maxMinutes: -1 });
    assert.ok(stopped.run.left > 0);
    assert.equal(stopped.manifest.raceBuild, undefined);
    assert.deepEqual((await buildWorld(o)).manifest.raceBuild, whole.manifest.raceBuild);
  });

  it('rebuilds the roads when heights change as far out as their network reads them', async () => {
    const at = (beyond: number, gsd = 2) => ({ ...opts.files.terrain[0]!, gsd, rect: { minE: area.maxE + beyond, maxE: area.maxE + beyond + 1000, minN: c.n, maxN: c.n + 1000 } });
    const roads = async (beyond: number, gsd?: number) => (await buildWorld({ ...opts, files: { ...opts.files, terrain: [...opts.files.terrain, at(beyond, gsd)] }, dryRun: true })).preview!.roads!;
    assert.deepEqual(await roads(200), { build: 1, skip: 0 });
    // coarser heights too: they are read where there are no finer ones
    assert.deepEqual(await roads(200, 10), { build: 1, skip: 0 });
    assert.deepEqual(await roads(2000), { build: 0, skip: 1 });
  });

  it('builds the road tiles again with the tunnel portals, also in a build of the terrain only or of a part', async () => {
    const o = { ...opts, out: path.join(fx.dataDir, 'world-portals'), layers: ['terrain' as const, 'roads' as const] };
    const tiles = (await buildWorld(o)).manifest.roadLines!.tiles.length;
    // other heights far out: the roads job, which writes the portals, runs again
    const beyond = { ...opts.files.terrain[0]!, rect: { minE: area.maxE + 200, maxE: area.maxE + 1200, minN: c.n, maxN: c.n + 1000 } };
    const files = { ...opts.files, terrain: [...opts.files.terrain, beyond] };
    const part = { minE: c.e - 100, minN: c.n - 100, maxE: c.e + 100, maxN: c.n + 100 };
    for (const over of [{ layers: ['terrain' as const] }, { only: part }, { layers: ['terrain' as const], only: part }]) {
      const same = (await buildWorld({ ...o, ...over, dryRun: true })).preview!;
      assert.equal(same['roads-tile']!.build, 0, 'nothing to do while the roads stay');
      const { preview } = await buildWorld({ ...o, ...over, files, dryRun: true });
      assert.equal(preview!.roads!.build, 1);
      assert.ok(preview!['roads-tile']!.build >= tiles, `${preview!['roads-tile']!.build} of ${tiles} road tiles`);
    }
    // a package without road tiles gets none
    const bare = await buildWorld({ ...o, out: path.join(fx.dataDir, 'world-terrain-only'), layers: ['terrain'], dryRun: true });
    assert.equal(bare.preview!['roads-tile'], undefined);
  });

  it('draws the roads and the ground with the widths of a survey cut, and without it as before', async () => {
    const dir = path.join(fx.dataDir, 'world-widths');
    const o: WorldBuildOptions = { ...opts, out: dir, layers: ['terrain', 'roads', 'ground'] };
    const file = path.join(fx.dataDir, 'cut.gpkg');
    const rows: RoadWidth[] = [{ uuid: '{ROAD 1}', width: 6.4, share: 0.9, source: 'measured' }];
    writeCut(file, { features: { cover: [], wall_area: [], wall_line: [] }, coverage: emptyCoverage(area), cantons: ['XX'] }, { rows, roads: fingerprint(opts.files.roads[0]!), cantons: ['XX'] });
    assert.deepEqual([...readRoadWidths(file).values()], rows);
    const cut = { version: CUT_VERSION, cantons: ['XX', 'YY'].map((canton) => ({ canton, date: '2026-12-02', sha256: 's', terms: 't' })), tables: { road_width: 'sum', cover: 'areas', coverage: 'grid' }, widths: { roads: fingerprint(opts.files.roads[0]!), cantons: ['XX'] } };
    const contents = async () => {
      const names = (await readdir(dir, { recursive: true })).filter((f) => /^(roads|ground|terrain)\//.test(f) && /\.\w+$/.test(f)).sort();
      return new Map(await Promise.all(names.map(async (f) => [f, createHash('sha256').update(await readFile(path.join(dir, f))).digest('hex')] as const)));
    };
    const linesOf = async () => {
      const files = (await readdir(path.join(dir, 'roads', 'lines'))).map((f) => path.join(dir, 'roads', 'lines', f));
      return (await Promise.all(files.map(async (f) => (JSON.parse(await readFile(f, 'utf8')) as { lines: { kind: string; width: number; classWidth?: number }[] }).lines))).flat();
    };
    const plain = await buildWorld(o);
    const before = await contents();
    assert.equal(plain.manifest.survey, undefined);

    const wide = await buildWorld({ ...o, survey: { file, cut } });
    assert.deepEqual(wide.run.failed, []);
    assert.ok((await linesOf()).some((l) => l.kind === '4m Strasse' && l.width === 6.4 && l.classWidth === 5));
    const roadsId = (m: WorldManifest) => m.raceBuild![0]!.groups.roads;
    assert.notEqual(roadsId(wide.manifest), roadsId(plain.manifest), 'a run on it is on another build');
    const after = await contents();
    const changed = [...after].filter(([f, sum]) => before.get(f) !== sum).map(([f]) => f.split('/')[0]!);
    for (const layer of ['roads', 'ground']) assert.ok(changed.includes(layer), `the ${layer} follow the width`);
    assert.deepEqual(wide.manifest.survey, { roads: [{ canton: 'XX', date: '2026-12-02' }], ground: ['XX', 'YY'].map((canton) => ({ canton, date: '2026-12-02' })) }, 'the roads name only the canton that gave a width');
    assert.match(wide.manifest.attribution, /XX/);
    const stats = readWidthStats(dir)!.find((s) => s.kind === '4m Strasse')!;
    assert.deepEqual([stats.width, stats.limit, stats.change], [5, 0, [1.4, 1.4, 1.4, 1.4, 1.4]]);
    assert.ok(stats.measured > 590 && stats.measured < 610);
    assert.equal((await buildWorld({ ...o, survey: { file, cut } })).run.built, 0);

    for (const table of ['cover', 'coverage']) {
      const { preview } = await buildWorld({ ...o, survey: { file, cut: { ...cut, tables: { ...cut.tables, [table]: 'other' } } }, dryRun: true });
      assert.deepEqual([preview!.ground!.skip, preview!.roads!.build, preview!.terrain?.build ?? 0], [0, 0, 0], `other data in ${table} builds the ground again and nothing else`);
    }

    // the same widths from a newer extract: nothing to build, but the source is the new one
    const newer = { ...cut, cantons: cut.cantons.map((x) => ({ ...x, date: '2027-01-08' })) };
    const recut = await buildWorld({ ...o, survey: { file, cut: newer } });
    assert.equal(recut.run.built, 0);
    assert.deepEqual(recut.manifest.survey, { roads: [{ canton: 'XX', date: '2027-01-08' }], ground: ['XX', 'YY'].map((canton) => ({ canton, date: '2027-01-08' })) });

    // the terrain alone, without the survey: the road tiles are built with it (their tunnels fit its openings), so only the ground still has the widths
    const terrain = await buildWorld({ ...o, layers: ['terrain'] });
    assert.ok(!(await linesOf()).some((l) => l.width === 6.4));
    assert.deepEqual(terrain.manifest.survey, { ground: recut.manifest.survey!.ground });
    assert.match(terrain.manifest.attribution, /XX/);
    // the roads and the ground alone: then the terrain still has them
    await buildWorld({ ...o, survey: { file, cut: newer } });
    const roadsOnly = await buildWorld({ ...o, layers: ['roads', 'ground'] });
    assert.deepEqual(roadsOnly.manifest.survey, { roads: [{ canton: 'XX', date: '2027-01-08' }] }, 'the terrain');

    const again = await buildWorld(o);
    assert.deepEqual(await contents(), before);
    assert.deepEqual(again.manifest.raceBuild, plain.manifest.raceBuild);
    assert.equal(again.manifest.survey, undefined);
    assert.equal(again.manifest.attribution, plain.manifest.attribution);

    await assert.rejects(buildWorld({ ...o, survey: { file, cut: { ...cut, version: 1 } } }), /another version.*survey-cut/);
    await assert.rejects(buildWorld({ ...o, survey: { file, cut: { ...cut, widths: { roads: 'other', cantons: [] } } } }), /another swissTLM3D release.*survey-cut/);
  });

  it('builds the walls beside the roads from a survey cut, and takes them out again without it', async () => {
    const dir = path.join(fx.dataDir, 'world-walls');
    const o: WorldBuildOptions = { ...opts, out: dir, layers: ['terrain', 'roads', 'walls'] };
    const file = path.join(fx.dataDir, 'walls.gpkg');
    const wall = geometryBlob({ values: {}, line: [[c.e + 120, c.n + 28], [c.e + 180, c.n + 28]].flatMap(([e, n]) => [e!, n!, 0]) }, LV95_SRS)!;
    writeCut(file, { features: { cover: [], wall_area: [], wall_line: [{ values: ['XX'], ...wall }] }, coverage: emptyCoverage(area), cantons: ['XX'] }, { rows: [], roads: fingerprint(opts.files.roads[0]!), cantons: [] });
    const cut = { version: CUT_VERSION, cantons: [{ canton: 'XX', date: '2026-12-02', sha256: 's', terms: 't' }], tables: { road_width: 'w', cover: 'c', coverage: 'g', wall_area: 'a', wall_line: 'l' }, widths: { roads: fingerprint(opts.files.roads[0]!), cantons: [] } };
    const files = async () => (await readdir(path.join(dir, 'walls')).catch(() => [])).sort();
    const plain = await buildWorld(o);
    assert.equal(plain.manifest.walls, undefined, 'no layer without the survey');

    const built = await buildWorld({ ...o, survey: { file, cut } });
    assert.deepEqual(built.run.failed, []);
    const { tiles } = built.manifest.walls!;
    assert.equal(tiles.length, 1);
    assert.ok(Math.abs(tiles[0]![4] - 60) < 2, 'metres of wall');
    assert.deepEqual(await files(), [`${tiles[0]![0]}_${tiles[0]![1]}.glb`]);
    const { json } = readGlbInfo(new Uint8Array(await readFile(path.join(dir, 'walls', (await files())[0]!))));
    const extras = json.nodes.map((n) => n.extras).find((e) => e?.kind === 'walls') as unknown as WallExtras;
    assert.equal(extras.walls, 'wall');
    assert.ok(extras.sides >= 2);
    assert.deepEqual(built.manifest.survey, { walls: [{ canton: 'XX', date: '2026-12-02' }] });
    assert.match(built.manifest.attribution, /XX/);
    assert.ok(built.manifest.raceBuild![0]!.groups.walls);
    assert.equal(built.manifest.raceBuild![0]!.groups.roads, plain.manifest.raceBuild![0]!.groups.roads, 'the roads are the same');
    // alone, on the roads that are there: nothing changed; another table of walls builds them again
    const alone = { ...o, layers: ['walls' as const] };
    assert.equal((await buildWorld({ ...alone, survey: { file, cut } })).run.built, 0);
    const { preview } = await buildWorld({ ...alone, survey: { file, cut: { ...cut, tables: { ...cut.tables, wall_line: 'other' } } }, dryRun: true });
    assert.equal(preview!.walls!.skip, 0);
    await assert.rejects(buildWorld({ ...alone, out: path.join(fx.dataDir, 'world-no-roads'), survey: { file, cut } }), /the walls need the roads/);

    const again = await buildWorld(o);
    assert.equal(again.manifest.walls, undefined);
    assert.equal(again.manifest.survey, undefined);
    assert.deepEqual(await files(), []);
    assert.deepEqual(again.manifest.raceBuild, plain.manifest.raceBuild);
  });

  it('stops when buildings of the area are missing, and goes on when asked to', async () => {
    const roads = async (name: string, count: number) => {
      const gpkg = path.join(fx.dataDir, `${name}.gpkg`);
      writeRoadsGpkg(gpkg, fixtureRoads());
      writeFootprints(gpkg, Array.from({ length: count }, (_, i) => ({ box: [c.e + 100 + i * 20, c.n + 100, c.e + 110 + i * 20, c.n + 110] as const })));
      const file = `${gpkg}.zip`;
      await writeFile(file, zipSync({ [`${name}.gpkg`]: new Uint8Array(await readFile(gpkg)) }));
      return [{ entry: { ...opts.files.roads[0]!.entry, asset: `${name}.gpkg.zip` }, file }];
    };
    const [sheet] = opts.files.buildings;
    const named = (asset: string) => ({ file: sheet!.file, entry: { ...sheet!.entry, asset, item: asset.replace(/_2056.*/, '') } });
    const build = async (files: Partial<WorldBuildOptions['files']>, more: Partial<WorldBuildOptions> = {}) => {
      const lines: string[] = [];
      await buildWorld({ ...opts, out: path.join(fx.dataDir, 'world-missing'), files: { ...opts.files, ...files }, layers: ['buildings'], dryRun: true, log: (l) => lines.push(l), ...more });
      return lines.filter((l) => l.startsWith('warning'));
    };
    const many = await roads('many', 12);
    await assert.rejects(build({ roads: many }), /1166-24 \(12 buildings, not downloaded\).*--allow-missing-buildings. Nothing was written/);
    const gdb = named('swissbuildings3d_3_0_2024_1166-24_2056_5728.gdb.zip');
    await assert.rejects(build({ roads: many, buildingsUnread: [gdb] }), /1166-24 \(12 buildings, only as .*gdb.zip, which the build cannot read\)/);
    await assert.rejects(build({ roads: [], buildingsUnread: [gdb] }), /1166-24 \(only as/, 'without swissTLM3D too');
    assert.match((await build({ roads: many }, { allowMissingBuildings: true }))[0]!, /^warning: the buildings of 1 map sheet are missing/);
    // a few can be newer than the sheets
    assert.match((await build({ roads: await roads('few', 3) }))[0]!, /1166-24 \(3 buildings/);
    // a sheet beside one that is there as DXF only may have only a part of its buildings, unless its own DXF is there too
    const gml = named('swissbuildings3d_3_0_2024_1166-24_2056_5728.citygml.zip');
    const file = path.join(fx.dataDir, 'beside.dxf.zip');
    await writeFile(file, zipText('sheet.dxf', dxfText([dxfBox(c.e, c.n, c.e + 9, c.n + 9, 600, 606)])));
    const beside = (sheet: string) => ({ ...named(`swissbuildings3d_2_2024-05_${sheet}_2056_5728.dxf.zip`), file });
    assert.match((await build({ roads: many, buildings: [gml, beside('1166-42')] }))[0]!, /sheets 1166-24 can have only a part/);
    assert.deepEqual(await build({ roads: many, buildings: [gml, beside('1166-42'), beside('1166-24')] }), []);
    // houses in the same tile, but not on the ground that is built
    assert.deepEqual(await build({ roads: many }, { area: { ...area, maxE: c.e + 90 } }), []);
    // with its sheet, and where nothing of the buildings is built
    assert.deepEqual(await build({ roads: many, buildings: [gml] }), []);
    assert.deepEqual(await build({ roads: many }, { layers: ['terrain'] }), []);
  });

  it('builds the sheets that are there as DXF only, and no building twice where CityGML has a part of a sheet', async () => {
    const h = fixtureHeight(c.e, c.n);
    const box = (e: number, n: number) => dxfBox(c.e + e, c.n + n, c.e + e + 12, c.n + n + 10, h - 1, h + 8);
    // the twin of building A, a little beside it, and two that CityGML does not have: one wall to wall with A, one across a tile edge
    const dxf = path.join(fx.dataDir, 'swissbuildings3d_2_2024-05_1166-24_2056_5728.dxf.zip');
    await writeFile(dxf, zipText('sheet.dxf', dxfText([box(10.3, 9.8), box(22, 10), box(-6, 300)])));
    const csv = path.join(fx.dataDir, 'addresses.csv.zip');
    const address = (e: number, n: number, egid: number) => `Lane;1;9999 Testville;real;${c.e + e};${c.n + n};${egid}`;
    await writeFile(csv, zipText('a.csv', ['STN_LABEL;ADR_NUMBER;ZIP_LABEL;ADR_STATUS;ADR_EASTING;ADR_NORTHING;BDG_EGID', address(25, 15, 77), address(0, 200, 78), ''].join('\n')));
    const file = (from: string, collection: string) => ({ file: from, entry: { ...opts.files.buildings[0]!.entry, collection, asset: path.basename(from), item: path.basename(from).replace(/_2056.*/, ''), itemDate: '2024-05-01T00:00:00Z' } });
    const both = { ...opts, out: path.join(fx.dataDir, 'world-dxf'), layers: ['buildings' as const, 'far' as const], files: { ...opts.files, buildings: [file(dxf, 'ch.swisstopo.swissbuildings3d_2'), ...opts.files.buildings], addresses: [file(csv, 'x')] } };
    const res = await buildWorld(both);
    assert.deepEqual(res.run.failed, []);
    const m = res.manifest;
    const tiles = await Promise.all(
      m.buildings!.tiles.map(async ([x, y]) => {
        const { json } = readGlbInfo(new Uint8Array(await readFile(path.join(both.out, m.buildings!.files.replace('{x}', String(x)).replace('{y}', String(y))))));
        return (json.nodes as { extras?: { kind: string; buildings: { id: string; egid?: number }[] } }[]).find((n) => n.extras?.kind === 'buildings')!.extras!;
      }),
    );
    const built = tiles.flatMap((t) => t.buildings);
    assert.deepEqual(built.map((b) => b.id.replace(/^b2-.*/, 'dxf')).sort(), ['A', 'B', 'C', 'dxf', 'dxf']);
    assert.deepEqual(built.filter((b) => b.id.startsWith('b2')).map((b) => b.egid).sort(), [77, undefined]);
    assert.deepEqual(m.sources.filter((s) => s.dataset.startsWith('swissBUILDINGS3D')).map((s) => [s.dataset, s.dates]), [['swissBUILDINGS3D 3.0 Beta', ['2022']], ['swissBUILDINGS3D 2.0', ['2024']]]);
    assert.ok(m.buildingsFar!.tiles.length > 0);
    // nothing is left to build, and the sheet with CityGML has the same job as before
    assert.ok(Object.values((await buildWorld({ ...both, dryRun: true })).preview!).every((k) => k.build === 0));
  });

  it('builds a house at the edge of two areas in one of them only, also when its two files put its middle on different sides', async () => {
    const h = fixtureHeight(c.e, c.n);
    const [minE, minN] = [c.e + 300, c.n + 100];
    // the middle of the house: 1 m west of the edge at 310 in the older file, 1 m east of it in CityGML
    const dxf = path.join(fx.dataDir, 'edge', 'swissbuildings3d_2_2024-05_1166-24_2056_5728.dxf.zip');
    const gml = path.join(fx.dataDir, 'edge', 'swissbuildings3d_3_0_2022_1166-24_2056_5728.citygml.zip');
    await mkdir(path.dirname(dxf), { recursive: true });
    await writeFile(dxf, zipText('sheet.dxf', dxfText([dxfBox(minE, minN, minE + 18, minN + 12, h - 1, h + 8)])));
    const env = { minE: minE + 2, minN, maxE: minE + 20, maxN: minN + 12 };
    await writeFile(gml, zipText('sheet.gml', cityGml([boxBuilding('EDGE', env.minE, env.minN, env.maxE, env.maxN, h - 1, h + 8)], env)));
    const file = (from: string, collection: string) => ({ file: from, entry: { ...opts.files.buildings[0]!.entry, collection, asset: path.basename(from), item: path.basename(from).replace(/_2056.*/, '') } });
    const [older, newer] = [file(dxf, 'ch.swisstopo.swissbuildings3d_2'), file(gml, 'ch.swisstopo.swissbuildings3d_3_0')];
    const count = async (name: string, part: Partial<typeof area>, buildings = [older, newer]) => (await buildWorld({ ...opts, out: path.join(fx.dataDir, name), area: { ...area, ...part }, layers: ['buildings'], files: { ...opts.files, buildings } })).manifest.totals.buildings;
    const edge = c.e + 310;
    assert.equal(await count('world-west-alone', { maxE: edge }, [older]), 1, 'the older file has it in the west');
    assert.deepEqual([await count('world-west', { maxE: edge }), await count('world-east', { minE: edge })], [0, 1]);
  });

  it('stops when a DXF file is gone whose buildings the package has, unless CityGML has the whole sheet', async () => {
    const world = path.join(fx.dataDir, 'world-dxf-gone');
    const dxf = path.join(fx.dataDir, 'swissbuildings3d_2_2024-05_9999-11_2056_5728.dxf.zip');
    const h = fixtureHeight(c.e, c.n);
    await writeFile(dxf, zipText('sheet.dxf', dxfText([dxfBox(c.e + 60, c.n + 60, c.e + 72, c.n + 70, h - 1, h + 8)])));
    const [gml] = opts.files.buildings;
    const older = { file: dxf, entry: { ...gml!.entry, collection: 'ch.swisstopo.swissbuildings3d_2', asset: path.basename(dxf), item: 'swissbuildings3d_2_2024-05_9999-11' } };
    const build = (buildings: WorldBuildOptions['files']['buildings'], dryRun = true) => buildWorld({ ...opts, out: world, layers: ['buildings'], dryRun, files: { ...opts.files, buildings } });
    await build([gml!, older], false);
    await assert.rejects(build([gml!]), /buildings of 1 files that are not on this computer.*swissbuildings3d_2_2024-05_9999-11/);
    await build([{ ...gml!, entry: { ...gml!.entry, partOfSheet: false } }]);
  });

  it('needs no file of a sheet far from the area', async () => {
    const gone = (sheet: string) => ({ file: path.join(fx.dataDir, 'gone.dxf.zip'), entry: { ...opts.files.buildings[0]!.entry, collection: 'ch.swisstopo.swissbuildings3d_2', item: `swissbuildings3d_2_2024-05_${sheet}` } });
    const build = (sheet: string) => buildWorld({ ...opts, dryRun: true, files: { ...opts.files, buildings: [...opts.files.buildings, gone(sheet)] } });
    await build('1264-21');
    await assert.rejects(build('1166-24'), /gone.dxf.zip is in the manifest of the downloads, but not on the disk/);
  });

  it('reads the addresses once for all DXF sheets', async () => {
    const files = [0, 1].map((i) => path.join(fx.dataDir, `once-${i}.dxf.zip`));
    for (const [i, file] of files.entries()) await writeFile(file, zipText('sheet.dxf', dxfText([dxfBox(c.e + 100 * i, c.n + 20, c.e + 100 * i + 10, c.n + 30, 600, 608)])));
    const csv = path.join(fx.dataDir, 'once.csv.zip');
    await writeFile(csv, zipText('a.csv', `STN_LABEL;ADR_NUMBER;ZIP_LABEL;ADR_STATUS;ADR_EASTING;ADR_NORTHING;BDG_EGID\n${[0, 1].map((i) => `Lane;1;9999 Testville;real;${c.e + 100 * i + 5};${c.n + 25};${70 + i}\n`).join('')}`));
    const ctx = { out: fx.dataDir, cache: path.join(fx.dataDir, 'once'), origin: { e0: c.e, n0: c.n }, area, terrainTiles: [], imageryTiles: [], addressFile: { file: csv, entry: opts.files.buildings[0]!.entry } };
    const egids: number[][] = [];
    for (const [i, file] of files.entries()) {
      await runJob({ kind: 'sheet', file, name: `once-${i}`, layerGrid: { originE: c.e, originN: c.n + 500, size: 500, cols: 1, rows: 1 }, over: [] }, ctx);
      egids.push((deserialize(await readFile(sheetPartFile(ctx, `once-${i}`, '0_0'))) as CityBuilding[])[0]!.egids);
      await rm(csv, { force: true });
    }
    await releaseWorker();
    assert.deepEqual(egids, [[70], [71]]);
  });

  it('gives the streets of a town pavements by the rule, but not in a world of other open data', async () => {
    const gpkg = path.join(fx.dataDir, 'town.gpkg');
    writeRoadsGpkg(gpkg, fixtureRoads());
    // greenhouses in the west, houses in the east of the street and around the one that is drawn
    writeFootprints(gpkg, [-300, 50].flatMap((e0) => Array.from({ length: 16 }, (_, i) => ({ box: [c.e + e0 + (i % 4) * 50, c.n - 100 + Math.floor(i / 4) * 50, c.e + e0 + (i % 4) * 50 + 25, c.n - 75 + Math.floor(i / 4) * 50] as const, objektart: e0 < 0 ? 'Treibhaus' : 'Gebaeude' }))));
    const zip = path.join(fx.dataDir, 'town.gpkg.zip');
    await writeFile(zip, zipSync({ 'town.gpkg': new Uint8Array(await readFile(gpkg)) }));
    const roads = [{ entry: { ...opts.files.roads[0]!.entry, asset: 'town.gpkg.zip' }, file: zip }];
    const open = { attribution: 'x', datasets: {} };
    const paved = async (name: string, files: Partial<WorldBuildOptions['files']>) => {
      const dir = path.join(fx.dataDir, name);
      const { manifest: m, run } = await buildWorld({ ...opts, out: dir, files: { ...opts.files, roads, ...files }, layers: ['terrain', 'buildings', 'ground'], allowMissingBuildings: true });
      assert.deepEqual(run.failed, []);
      // the pixel (5 m) from the middle of the street to its south: the street alone covers half of it
      return Promise.all([-250, 200].map(async (e) => {
        const t = tileAt(m.grid, 3, c.e + e, c.n + (e < 0 ? -5 : 20) - 3.6)!;
        const r = tileRect(m.grid, t);
        const tile = decodeGround(gunzipSync(await readFile(path.join(dir, tileFile(m.ground!.files, t)))));
        return groundShare(tile, 'asphalt', Math.floor(((c.e + e - r.minE) / 250) * 50), Math.floor(((r.maxN - (c.n + (e < 0 ? -5 : 20) - 3.6)) / 250) * 50)) > 0.7;
      }));
    };
    assert.deepEqual(await paved('world-town', {}), [false, true]);
    assert.deepEqual(await paved('world-town-open', { open }), [false, false], 'its areas are in the data');
    assert.deepEqual(await paved('world-town-strip', { open: { ...open, mixed: true } }), [false, true], 'the Swiss side of a strip across the border');
    // nor do the yards of its houses change there: those of open data are paved in a town, as nothing else says what they are
    const ground = async (name: string): Promise<string[]> => {
      const dir = path.join(fx.dataDir, name, 'ground');
      return Promise.all((await readdir(dir, { recursive: true })).filter((f) => f.endsWith('.bin')).sort().map(async (f) => `${f} ${createHash('sha256').update(await readFile(path.join(dir, f))).digest('hex')}`));
    };
    assert.deepEqual(await ground('world-town-strip'), await ground('world-town'));
    assert.notDeepEqual(await ground('world-town-open'), await ground('world-town'));
  });

  it('makes the buildings that swissTLM3D calls churches look like churches, and counts them; a race stays the same', async () => {
    const gpkg = path.join(fx.dataDir, 'churches.gpkg');
    writeRoadsGpkg(gpkg, fixtureRoads());
    // the fixture's building A is a church; a chapel where no building stands
    writeFootprints(gpkg, [
      { box: [c.e + 10, c.n + 10, c.e + 22, c.n + 20], objektart: 'Sakrales Gebaeude' },
      { box: [c.e + 100, c.n + 100, c.e + 106, c.n + 106], objektart: 'Kapelle' },
      { box: [c.e - 200, c.n - 150, c.e - 190, c.n - 140] },
    ]);
    const zip = path.join(fx.dataDir, 'churches.gpkg.zip');
    await writeFile(zip, zipSync({ 'churches.gpkg': new Uint8Array(await readFile(gpkg)) }));
    const roads = [{ entry: { ...opts.files.roads[0]!.entry, asset: 'churches.gpkg.zip' }, file: zip }];
    const build = async (name: string, files: WorldBuildOptions['files']) => {
      const lines: string[] = [];
      const dir = path.join(fx.dataDir, name);
      const { manifest: m, run } = await buildWorld({ ...opts, out: dir, files, layers: ['buildings', 'far'], log: (l) => lines.push(l) });
      assert.deepEqual(run.failed, []);
      return { m, line: lines.find((l) => l.startsWith('churches:')), files: await Promise.all(m.buildings!.tiles.map(([x, y]) => readFile(path.join(dir, `buildings/${x}_${y}.glb`)))) };
    };
    const plain = await build('world-no-churches', opts.files);
    const churches = await build('world-churches', { ...opts.files, roads });
    assert.equal(plain.line, undefined);
    assert.equal(churches.line, 'churches: 1 churches, 0 chapels, 0 tower outlines on them; 0 clocks on the towers of 0 churches; 1 of 2 outlines on no building');
    assert.equal(churches.files.filter((f, i) => !f.equals(plain.files[i]!)).length, 1, 'only the tile with the church');
    assert.deepEqual(churches.m.raceBuild, plain.m.raceBuild);
    assert.deepEqual([plain, churches].map((x) => x.m.sources.some((s) => s.dataset === 'swissTLM3D')), [false, true], 'the outlines are a source');
  });

  it('puts posts under an open roof, as walls without windows; the other buildings and the boxes in the distance stay the same', async () => {
    const box = { minE: c.e - 400, minN: c.n - 400, maxE: c.e + 400, maxN: c.n + 400 };
    // a house, and a roof 5 m over the ground that reaches from one tile into the next, over a house there
    const roof = (e0: number, n0: number, e1: number, n1: number, h: number): string => boxBuilding('roof', e0, n0, e1, n1, h - 1, h).replace(/<bldg:boundedBy><bldg:(Wall|Ground)Surface[\s\S]*?<\/bldg:\1Surface><\/bldg:boundedBy>/g, '');
    const h = fixtureHeight(c.e, c.n);
    const homes = [boxBuilding('home', c.e - 60, c.n + 60, c.e - 50, c.n + 70, h - 3, h + 8), boxBuilding('beyond', c.e + 4, c.n + 30, c.e + 24, c.n + 40, h - 3, h + 3)];
    const build = async (name: string, members: string[]) => {
      const file = path.join(fx.dataDir, `${name}.citygml.zip`);
      await writeFile(file, zipText('sheet.gml', cityGml(members, box)));
      const lines: string[] = [];
      const dir = path.join(fx.dataDir, name);
      const { manifest: m, run } = await buildWorld({ ...opts, out: dir, files: { ...opts.files, buildings: [{ entry: opts.files.buildings[0]!.entry, file }] }, layers: ['buildings', 'far'], log: (l) => lines.push(l) });
      assert.deepEqual(run.failed, []);
      const glbs = await Promise.all(m.buildings!.tiles.map(([x, y]) => readFile(path.join(dir, `buildings/${x}_${y}.glb`))));
      const json = glbs.map((g) => JSON.parse(g.subarray(20, 20 + g.readUInt32LE(12)).toString()) as { nodes: { extras?: BuildingTileExtras }[] });
      const entries = json.flatMap((j) => j.nodes.flatMap((n) => n.extras?.buildings ?? []));
      return { m, line: lines.find((l) => l.startsWith('open roofs:')), entries, far: m.buildingsFar!.tiles.map((t) => t[5]), lowest: Math.min(...m.buildings!.tiles.map((t) => t[2])) };
    };
    const plain = await build('world-homes', homes);
    const open = await build('world-open-roof', [...homes, roof(c.e - 20, c.n + 30, c.e + 10, c.n + 40, h + 5)]);
    assert.equal(plain.line, undefined);
    assert.match(open.line!, /^open roofs: 1 on 1 buildings, with \d+ posts; 0 with posts close to a road, 0 with one post where there was room, 0 with posts in water or through another roof, 0 with posts on a road, 0 held by the house alone$/);
    const of = (r: typeof plain, id: string) => r.entries.find((b) => b.id === id)!;
    for (const id of ['home', 'beyond']) assert.deepEqual([of(open, id).walls[1], of(open, id).roofs[1]], [of(plain, id).walls[1], of(plain, id).roofs[1]]);
    const walls = of(open, 'roof').walls[1];
    // the underside has 2 triangles, each edge 2 and each post 8; the house in the next tile keeps posts away from its ground
    const posts = Number(/with (\d+) posts/.exec(open.line!)![1]);
    assert.ok(posts >= 4 && walls === 2 + 4 * 2 + posts * 8, `${walls} triangles, ${posts} posts`);
    assert.equal(of(open, 'roof').roofs[1], 2);
    assert.equal(open.far.reduce((s, n) => s + n, 0), plain.far.reduce((s, n) => s + n, 0) + 10, 'one more box of ten triangles');
  });

  it('paints no pavement under a street that the roads put on a deck, though the data does not mark a bridge', async () => {
    const gpkg = path.join(fx.dataDir, 'deck.gpkg');
    const g = (de: number, dn: number, up: number): [number, number, number] => [c.e + de, c.n + dn, fixtureHeight(c.e + de, c.n + dn) + up];
    writeRoadsGpkg(gpkg, [
      { objektart: '6m Strasse', points: [g(-200, 60, 0), g(-60, 60, 10), g(60, 60, 10), g(200, 60, 0)] },
      { objektart: '4m Strasse', kunstbaute: 'Unterfuehrung', points: [g(10, -60, 0), g(10, 180, 0)] },
    ]);
    writeFootprints(gpkg, Array.from({ length: 64 }, (_, i) => ({ box: [c.e - 200 + (i % 8) * 50, c.n - 140 + Math.floor(i / 8) * 50, c.e - 175 + (i % 8) * 50, c.n - 115 + Math.floor(i / 8) * 50] as const })));
    const zip = path.join(fx.dataDir, 'deck.gpkg.zip');
    await writeFile(zip, zipSync({ 'deck.gpkg': new Uint8Array(await readFile(gpkg)) }));
    const dir = path.join(fx.dataDir, 'world-deck');
    const { manifest: m, run } = await buildWorld({ ...opts, out: dir, files: { ...opts.files, roads: [{ entry: { ...opts.files.roads[0]!.entry, asset: 'deck.gpkg.zip' }, file: zip }] }, layers: ['terrain', 'ground'] });
    assert.deepEqual(run.failed, []);
    // the pixel (5 m) south of the edge of the street: on the way up, and beside the road under the deck
    const paved = await Promise.all([-100, 4, 16].map(async (e) => {
      const [pe, pn] = [c.e + e, c.n + 60 - 4.6];
      const t = tileAt(m.grid, 3, pe, pn)!;
      const r = tileRect(m.grid, t);
      const tile = decodeGround(gunzipSync(await readFile(path.join(dir, tileFile(m.ground!.files, t)))));
      return groundShare(tile, 'asphalt', Math.floor(((pe - r.minE) / 250) * 50), Math.floor(((r.maxN - pn) / 250) * 50));
    }));
    assert.ok(paved[0]! > paved[1]! + 0.2 && paved[0]! > paved[2]! + 0.2, paved.join());
  });

  it('adds the rail paths to a built package alone, and says in the log what they are', async () => {
    const gpkg = path.join(fx.dataDir, 'rails.gpkg');
    writeRoadsGpkg(gpkg, fixtureRoads());
    writeRailway(gpkg, [[[c.e - 2000, c.n, 520], [c.e, c.n, 530]], [[c.e, c.n, 530], [c.e + 2000, c.n, 540]]], [{ name: 'Eckdorf Bahnhof', e: c.e + 100, n: c.n + 5 }]);
    const zip = path.join(fx.dataDir, 'rails.gpkg.zip');
    await writeFile(zip, zipSync({ 'rails.gpkg': new Uint8Array(await readFile(gpkg)) }));
    const dir = path.join(fx.dataDir, 'world-rails');
    const o = { ...opts, out: dir, files: { ...opts.files, roads: [{ entry: { ...opts.files.roads[0]!.entry, asset: 'rails.gpkg.zip' }, file: zip }] } };
    const { manifest: before } = await buildWorld({ ...o, layers: ['map'] });
    const lines: string[] = [];
    const { manifest: m, run } = await buildWorld({ ...o, layers: ['rails'], log: (l) => lines.push(l) });
    assert.deepEqual([run.failed, run.built], [[], 1]);
    assert.deepEqual(m.rails, { files: ['rails/rails.json'], paths: 1, length: 2500, tunnel: 0, stations: 1 });
    assert.deepEqual(m.map, before.map);
    assert.ok(lines.some((l) => l.startsWith('rails: 1 paths, 2.5 km, 0 tunnels (0.0 km), 1 stations; steepest 100 m of a main line 0.5 %')), lines.join('\n'));
    const file = JSON.parse(await readFile(path.join(dir, 'rails', 'rails.json'), 'utf8')) as RailsFile;
    assert.deepEqual([file.x0, file.z0, file.stations[0]!.name], [-1250, -1250, 'Eckdorf Bahnhof']);
    assert.equal((await buildWorld({ ...o, layers: ['rails'] })).run.built, 0);
    // the fixture has no railway: no file, and no key
    assert.equal(manifest.rails, undefined);
    // in a package with open data, surveyed tracks only: marked so, and no file with OpenStreetMap data behind them
    const open = { attribution: '© OpenStreetMap contributors (ODbL)', datasets: {}, mixed: true };
    const [tlm] = o.files.roads;
    const joined = { ...o.files, open, roads: [{ ...tlm!, entry: { ...tlm!.entry, open: 'part' as const, sha256: 'f'.repeat(64) } }] };
    const { manifest: mixed } = await buildWorld({ ...o, files: joined, layers: ['rails'] });
    assert.deepEqual([mixed.rails!.surveyed, mixed.osmFiles?.rails], [true, undefined]);
  });

  it('gives imported railway lines the heights of the terrain of now, not those kept from an earlier build', async () => {
    const gpkg = path.join(fx.dataDir, 'open-rails.gpkg');
    writeRoadsGpkg(gpkg, fixtureRoads());
    writeRailway(gpkg, [[[c.e - 400, c.n + 300, 0], [c.e + 400, c.n + 300, 0]]], []);
    const db = new DatabaseSync(gpkg);
    db.exec('UPDATE tlm_oev_eisenbahn SET objektart = NULL');
    db.close();
    const zip = path.join(fx.dataDir, 'open-rails.gpkg.zip');
    await writeFile(zip, zipSync({ 'open-rails.gpkg': new Uint8Array(await readFile(gpkg)) }));
    const dir = path.join(fx.dataDir, 'world-open-rails');
    const files = { ...opts.files, roads: [{ entry: { ...opts.files.roads[0]!.entry, asset: 'open-rails.gpkg.zip' }, file: zip }] };
    const height = async (): Promise<number> => (JSON.parse(await readFile(path.join(dir, 'rails', 'rails.json'), 'utf8')) as RailsFile).paths[0]!.points[1]! / 100;
    await buildWorld({ ...opts, out: dir, files, layers: ['roads', 'rails'] });
    const before = await height();
    // imported tracks in a border package: the roads file they come from is recorded with the layer
    const [tlm] = files.roads;
    const joined = { ...files, open: { attribution: '© OpenStreetMap contributors (ODbL)', datasets: {}, mixed: true }, roads: [{ ...tlm!, entry: { ...tlm!.entry, open: 'part' as const, sha256: 'f'.repeat(64) } }] };
    const { manifest: open } = await buildWorld({ ...opts, out: path.join(fx.dataDir, 'world-open-rails-record'), files: joined, layers: ['roads', 'rails'] });
    assert.deepEqual([open.rails!.surveyed, open.osmFiles!.rails], [undefined, [{ path: tlm!.entry.path, sha256: 'f'.repeat(64), size: tlm!.entry.size }]]);
    const terrain = await Promise.all(files.terrain.map(async (t, i) => {
      const file = path.join(fx.dataDir, `higher-${i}.tif`);
      await writeFile(file, new Uint8Array(heightTiff(t.rect.minE, t.rect.maxN, 50, 20, (e, n) => fixtureHeight(e, n) + 23)));
      return { ...t, file, entry: { ...t.entry, sha256: `higher-${i}` } };
    }));
    const { run } = await buildWorld({ ...opts, out: dir, files: { ...files, terrain }, layers: ['rails'] });
    assert.deepEqual([run.failed, run.built], [[], 1]);
    assert.ok(Math.abs((await height()) - before - 23) < 0.05, `${before} ${await height()}`);
  });

  it('builds only a sub-area and only some levels when asked', async () => {
    const sub = await buildWorld({ ...opts, out: path.join(fx.dataDir, 'world-part'), only: { minE: c.e - 100, minN: c.n - 100, maxE: c.e + 100, maxN: c.n + 100 }, levels: [0, 1, 2, 3], layers: ['terrain'] });
    const leaves = sub.manifest.terrain.tiles.filter((t) => t[0] === 3);
    assert.equal(leaves.length, 4, 'the four leaves around the centre');
    assert.equal(sub.manifest.buildings, undefined);
    const roots = sub.manifest.terrain.tiles.filter((t) => t[0] === 0);
    assert.ok(roots.length >= 1);
    // a parent whose children are not all built cannot be refined
    const parents = sub.manifest.terrain.tiles.filter((t) => t[0] === 2);
    assert.ok(parents.every((t) => !(t[5] & TILE_FLAG_REFINABLE)));
  });
});
