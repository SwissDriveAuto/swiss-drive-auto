/**
 * The national base on the synthetic fixture (fictional coordinates): a
 * package built without it, then again with it into the same folder. The
 * area's tiles that do not change are skipped; the country around gets
 * coarse tiles from the national heights, bent onto the detailed ones, and
 * road tiles of its motorway.
 */
import assert from 'node:assert/strict';
import { cp, readdir, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { after, before, describe, it } from 'node:test';
import { zipSync } from 'fflate';
import { testZip } from '../../swisstopo-download/mock-api.ts';
import type { ManifestEntry } from '../../swisstopo-download/manifest.ts';
import { fingerprint, readSwisstopoFiles, type SourceFile, type SwisstopoFiles } from '../sources.ts';
import { FIXTURE_CENTRE, fixtureHeight, fixtureRoads, gpkgPolygon, writeFixture, writeLandCover, writeRoadsGpkg, type Fixture } from '../test-helpers.ts';
import { buildWorld, nationalRoadCells, type WorldBuildOptions, type WorldBuildResult } from './build.ts';
import type { MapTileFile } from './nav-format.ts';
import { readState, type BuildState } from './schedule.ts';
import { tileFile, tileRect } from './quadtree.ts';
import { decodeTerrain } from './terrain-format.ts';
import { TILE_FLAG_NO_IMAGERY, TILE_FLAG_ROADS_FITTED, type WorldManifest } from './types.ts';

const c = FIXTURE_CENTRE;
const area = { minE: c.e - 1000, minN: c.n - 1000, maxE: c.e + 1000, maxN: c.n + 1000 };
// 1 km road tiles (as the national base needs); 2 km roots, 500 m tiles with about 16 m posts at the national level 2
const shape = { leafSize: 250, levels: 4, posts: 32, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 1000, farSize: 2000, ground: 32 };
/** The national heights are 3 m above the detailed ones: the correction must bend them down next to the data. */
const DHM_OFFSET = 3;

function sourceFile(file: string, collection: string): SourceFile {
  const entry: ManifestEntry = { dataset: 'test', collection, item: path.basename(file), itemDate: '2021-01-01T00:00:00Z', asset: path.basename(file), size: 1, path: file, href: 'https://example.invalid/' };
  return { entry, file };
}

describe('world build with the national base', () => {
  let fx: Fixture;
  let out: string;
  let files: SwisstopoFiles;
  let national: NonNullable<WorldBuildOptions['national']>;
  let first: WorldBuildResult;
  let stateBefore: BuildState;
  let stateAfter: BuildState;
  let second: WorldBuildResult;
  let manifest: WorldManifest;

  before(async () => {
    fx = await writeFixture();
    out = path.join(fx.dataDir, 'world');
    files = await readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
    // the roads: the fixture's and a motorway from the area 3 km east
    const g = (de: number, dn: number): [number, number, number] => [c.e + de, c.n + dn, fixtureHeight(c.e + de, c.n + dn)];
    const roads = path.join(fx.dataDir, 'national-roads.gpkg');
    writeRoadsGpkg(roads, [...fixtureRoads(), { objektart: 'Autobahn', verkehrsbedeutung: 'Hochleistungsstrasse', points: [g(-300, 400), g(1000, 420), g(2000, 440), g(3500, 460)] }]);
    writeLandCover(roads);
    const roadsZip = path.join(fx.dataDir, 'national-roads.gpkg.zip');
    await writeFile(roadsZip, zipSync({ 'roads.gpkg': new Uint8Array(await readFile(roads)) }));
    files = { ...files, roads: [sourceFile(roadsZip, 'ch.swisstopo.swisstlm3d')] };
    // the country: a square 4 km around the centre
    const bounds = path.join(fx.dataDir, 'boundaries.gpkg');
    const db = new DatabaseSync(bounds);
    db.exec('CREATE TABLE tlm_landesgebiet (id INTEGER PRIMARY KEY, geom BLOB, icc TEXT)');
    const r = 4000;
    db.prepare('INSERT INTO tlm_landesgebiet (geom, icc) VALUES (?, ?)').run(gpkgPolygon([[[c.e - r, c.n - r], [c.e + r, c.n - r], [c.e + r, c.n + r], [c.e - r, c.n + r], [c.e - r, c.n - r]]]), 'CH');
    db.close();
    const boundsZip = path.join(fx.dataDir, 'boundaries.gpkg.zip');
    await writeFile(boundsZip, zipSync({ 'boundaries.gpkg': new Uint8Array(await readFile(bounds)) }));
    // the national heights: 25 m cells over the country and a little beyond (LV03)
    const half = 4500;
    const n = (2 * half) / 25;
    const rows: string[] = [];
    for (let j = 0; j < n; j++) {
      const row: number[] = [];
      for (let i = 0; i < n; i++) row.push(Math.round((fixtureHeight(c.e - half + (i + 0.5) * 25, c.n + half - (j + 0.5) * 25) + DHM_OFFSET) * 10) / 10);
      rows.push(row.join(' '));
    }
    const dhmZip = path.join(fx.dataDir, 'dhm25.zip');
    await writeFile(dhmZip, testZip('dhm.asc', `ncols ${n}\nnrows ${n}\nxllcorner ${c.e - half - 2_000_000}\nyllcorner ${c.n - half - 1_000_000}\ncellsize 25\nNODATA_value -9999\n${rows.join('\n')}\n`));
    national = { heights: sourceFile(dhmZip, 'ch.swisstopo.digitales-hoehenmodell_25'), boundaries: sourceFile(boundsZip, 'ch.swisstopo.swissboundaries3d') };

    const opts: WorldBuildOptions = { files, origin: { e0: c.e, n0: c.n }, area, out, shape, jobs: 1, inProcess: true, now: new Date('2020-01-02T00:00:00Z') };
    first = await buildWorld(opts);
    assert.deepEqual(first.run.failed, []);
    stateBefore = await readState(out);
    // the first build had no boundaries
    files = { ...files, boundaries: [national.boundaries] };
    second = await buildWorld({ ...opts, files, national });
    assert.deepEqual(second.run.failed, []);
    manifest = second.manifest;
    stateAfter = await readState(out);
  });
  after(() => rm(fx.dataDir, { recursive: true, force: true }));

  it('extends the grid and the extent over the country without renumbering the area', () => {
    const g = manifest.grid;
    assert.deepEqual([g.x0, g.y0, g.originE, g.originN], [-2, -2, first.manifest.grid.originE, first.manifest.grid.originN]);
    assert.equal(manifest.area.minX, -4000);
    assert.equal(manifest.area.maxZ, 4000);
    const ids = new Set(manifest.terrain.tiles.map(([l, x, y]) => `${l}/${x}_${y}`));
    for (const [l, x, y] of first.manifest.terrain.tiles) assert.ok(ids.has(`${l}/${x}_${y}`));
  });

  it('builds the same without its cache: the national heights, the fill and the correction are made again', async () => {
    const copy = path.join(fx.dataDir, 'world-no-cache');
    await cp(out, copy, { recursive: true });
    for (const d of ['.cache', 'terrain', 'roads']) await rm(path.join(copy, d), { recursive: true });
    const again = await buildWorld({ files, origin: { e0: c.e, n0: c.n }, area, out: copy, shape, jobs: 1, inProcess: true, now: new Date('2020-01-02T00:00:00Z'), national, layers: ['terrain', 'roads'] });
    assert.deepEqual(again.run.failed, []);
    for (const k of ['dhm25', 'fill', 'heights', 'roads', 'roads-national']) assert.equal(again.run.perKind[k]!.built > 0, true, k);
    for (const d of ['terrain', 'roads'])
      for (const e of await readdir(path.join(out, d), { recursive: true, withFileTypes: true })) {
        if (!e.isFile()) continue;
        const f = path.relative(out, path.join(e.parentPath, e.name));
        assert.ok((await readFile(path.join(copy, f))).equals(await readFile(path.join(out, f))), f);
      }
  });

  it('skips the area tiles that do not change', () => {
    const same = (id: string) => stateAfter.jobs[id]?.at === stateBefore.jobs[id]?.at;
    const ids = Object.keys(stateBefore.jobs);
    // the images, buildings and land cover of the area, and the terrain tiles inside the data
    for (const id of ids.filter((k) => /^(imagery|buildings|ground|sheet|far|address):/.test(k) || k === 'address')) assert.ok(same(id), id);
    const inner = ids.filter((k) => k.startsWith('terrain:3/') && stateBefore.jobs[k]!.hash === stateAfter.jobs[k]!.hash);
    assert.ok(inner.length > 0 && inner.every(same), 'full leaf tiles are not rebuilt');
    // tiles that meet the country beyond the data are rebuilt (their fill is now the national heights)
    assert.ok(ids.some((k) => k.startsWith('terrain:') && !same(k)));
  });

  it('gives the national tiles the national heights, bent onto the detailed ones next to them', async () => {
    const level = 2;
    const tile = manifest.terrain.tiles.find(([l, x, y]) => l === level && tileRect(manifest.grid, { level, x, y }).minE === area.maxE + 1500)!;
    assert.ok(tile, 'a level-2 tile 1.5 km east of the area');
    assert.ok(tile[5] & TILE_FLAG_NO_IMAGERY);
    const [, x, y] = tile;
    const t = decodeTerrain(gunzipSync(await readFile(path.join(out, tileFile(manifest.terrain.files, { level, x, y })))));
    const rect = tileRect(manifest.grid, { level, x, y });
    // far from the data (beyond the fade) the national heights hold, 3 m above the detailed model; the motorway's strip aside
    const s = t.n + 1;
    const at = (i: number, j: number) => t.heights[j * s + i]!;
    const e = rect.minE + (s - 1) * ((rect.maxE - rect.minE) / t.n);
    const nn = rect.maxN - 2 * ((rect.maxN - rect.minN) / t.n);
    assert.ok(Math.abs(at(s - 1, 2) - (fixtureHeight(e, nn) + DHM_OFFSET)) < 0.3, `${at(s - 1, 2)} vs ${fixtureHeight(e, nn) + DHM_OFFSET}`);
    // next to the area the national heights meet the detailed ones
    const near = manifest.terrain.tiles.find(([l, x2, y2]) => {
      const r2 = tileRect(manifest.grid, { level: l, x: x2, y: y2 });
      return l === level && r2.minE === area.maxE && r2.minN <= c.n - 500 && r2.maxN > c.n - 500;
    })!;
    const tn = decodeTerrain(gunzipSync(await readFile(path.join(out, tileFile(manifest.terrain.files, { level, x: near[1], y: near[2] })))));
    const rn = tileRect(manifest.grid, { level, x: near[1], y: near[2] });
    const h0 = tn.heights[(tn.n + 1) * Math.round(tn.n / 2)]!;
    assert.ok(Math.abs(h0 - fixtureHeight(rn.minE, (rn.minN + rn.maxN) / 2)) < 0.5, `${h0} at the area's edge`);
  });

  it('builds road tiles of the motorway beyond the area, and fits the terrain under it', () => {
    const roads = manifest.roads!.tiles.map(([x, y]) => tileRect(manifest.grid, { level: manifest.roads!.level, x, y }));
    assert.ok(roads.some((r) => r.minE >= area.maxE + 1000), 'a road tile 1 km beyond the area');
    assert.ok(manifest.roadLines!.tiles.length >= manifest.roads!.tiles.length);
    assert.ok(manifest.terrain.tiles.some((t) => t[5] & TILE_FLAG_ROADS_FITTED));
  });

  it('draws the national border on the map and in a file for the minimap, only with the boundaries', async () => {
    const lines = async (level: number) => {
      const l = manifest.map!.levels[level]!;
      const tiles = await Promise.all(l.tiles.map(async ([x, y]) => JSON.parse(await readFile(path.join(out, l.files.replace('{x}', String(x)).replace('{y}', String(y))), 'utf8')) as MapTileFile));
      return tiles.flatMap((t) => t.lines.border ?? []);
    };
    assert.ok((await lines(0)).length > 0, 'on the country overview');
    assert.deepEqual(manifest.map!.border, ['nav/border.json']);
    const tile = JSON.parse(await readFile(path.join(out, 'nav/border.json'), 'utf8')) as MapTileFile;
    assert.deepEqual(Object.keys(tile.lines), ['border']);
    assert.ok(manifest.sources.some((s) => s.dataset === 'swissBOUNDARIES3D'));
    // the first build had none
    assert.equal(first.manifest.map!.border, undefined);
    assert.ok(!first.manifest.sources.some((s) => s.dataset === 'swissBOUNDARIES3D'));
  });

  it('selects the cells of the national roads again when only the place of the roundabouts changes', async () => {
    const cache = path.join(fx.dataDir, 'cells');
    await mkdir(cache);
    // as an earlier version left it, whose key had only the source file
    await writeFile(path.join(cache, 'national-road-cells.json'), JSON.stringify({ key: fingerprint(files.roads[0]!), cells: ['1,1'] }));
    const cells = await nationalRoadCells(files.roads[0]!, cache, () => undefined);
    assert.ok(cells.length > 1 && !cells.includes('1,1'));
    assert.deepEqual(await nationalRoadCells(files.roads[0]!, cache, () => assert.fail()), cells);
  });

  it('skips everything on a third run', async () => {
    const third = await buildWorld({ files, origin: { e0: c.e, n0: c.n }, area, out, shape, jobs: 1, inProcess: true, now: new Date('2020-01-02T00:00:00Z'), national });
    assert.equal(third.run.built, 0);
  });
});
