import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { zipSync } from 'fflate';
import { boundingRect, type Polygon } from '../../lib/geometry.ts';
import { readSwisstopoFiles } from '../sources.ts';
import { gpkgLine, gpkgPolygon, writeFixture, writeRoadsGpkg } from '../test-helpers.ts';
import { buildWorld } from './build.ts';
import { decodeGround, DIRECTIONS, groundShare, rowAt, withoutLooks } from './ground-format.ts';
import { groundTile } from './ground.ts';
import { STATE_FILE } from './schedule.ts';
import { plotsOf, readSurveyWalls, readVineyards, rowDirection, rowsAt, Vineyards, type Divider, type PlotMap, type Vineyard } from './vineyards.ts';

// an invented slope that rises to the north
const E = 2600000;
const N = 1200000;
const box = (e0: number, n0: number, e1: number, n1: number): Polygon => [[[E + e0, N + n0], [E + e1, N + n0], [E + e1, N + n1], [E + e0, N + n1], [E + e0, N + n0]]];
/** A vineyard on a plane that rises by `rise` m per m to the north. */
const vineyard = (polygon: Polygon, rise = 0.2): Vineyard => ({ id: JSON.stringify(polygon), source: 'tlm', polygon, box: boundingRect([polygon]), outlines: polygon.map((r) => r.flatMap(([e, n]) => [e, n, 500 + (n - N) * rise])) });
const degrees = (m: PlotMap, e: number, n: number): number | undefined => {
  const d = rowsAt(m, E + e, N + n);
  return d === undefined ? undefined : (d * 180) / DIRECTIONS;
};
/** Adds areas to a table of a GeoPackage, which is made when it is not there. */
function writeAreas(file: string, table: string, column: string, areas: readonly { value: string; polygon: Polygon }[]): void {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB, ${column} TEXT); CREATE VIRTUAL TABLE IF NOT EXISTS rtree_${table}_geom USING rtree(id, minx, maxx, miny, maxy);`);
  for (const { value, polygon } of areas) {
    const b = boundingRect([polygon]);
    const { lastInsertRowid } = db.prepare(`INSERT INTO ${table} (geom, ${column}) VALUES (?, ?)`).run(gpkgPolygon(polygon), value);
    db.prepare(`INSERT INTO rtree_${table}_geom VALUES (?, ?, ?, ?, ?)`).run(lastInsertRowid, b.minE, b.maxE, b.minN, b.maxN);
  }
  db.close();
}

describe('the rows of a vineyard', () => {
  it('run down a gentle slope and along a steep one, by the edges where these are near', () => {
    const edge = (angle: number, length = 100) => [{ angle, length }];
    assert.equal(rowDirection({ e: 0, n: 0.2 }, [], false), 90, 'down');
    assert.equal(rowDirection({ e: 0, n: 0.5 }, [], false), 0, 'along');
    assert.equal(rowDirection({ e: 0, n: 0.2 }, [], true), 0, 'along, south of the alps');
    assert.equal(rowDirection({ e: 0, n: 0.2 }, edge(80), false), 80);
    assert.equal(rowDirection({ e: 0, n: 0.2 }, edge(170), false), 80, 'square to its long edges');
    assert.equal(rowDirection({ e: 0, n: 0.2 }, edge(80, 10), false), 90, 'too little of an edge');
    assert.equal(rowDirection({ e: 0, n: 0.2 }, edge(45), false), 90, 'too far from every edge');
    assert.equal(rowDirection({ e: 0, n: 0.01 }, edge(30), false), 30, 'flat ground');
    assert.equal(rowDirection(undefined, edge(30), false), 30, 'no heights');
  });

  it('are found for the whole vineyard: plots of a natural size, with ways between them, none on a road or at a wall', () => {
    const road: Divider = { points: [E - 50, N + 60, 512, E + 450, N + 60, 512], half: 4 };
    const wall: Divider = { points: [E + 100, N + 60, 512, E + 100, N + 200, 540], half: 1 };
    const m = plotsOf(vineyard(box(0, 0, 400, 200)), [road, wall]);
    assert.ok(m.direction.length - 1 >= 6, `${m.direction.length - 1} plots`);
    let planted = 0;
    for (let e = 0.5; e < 400; e++)
      for (let n = 0.5; n < 200; n++) {
        const d = degrees(m, e, n);
        if (d === undefined) continue;
        planted++;
        assert.equal(d, 90);
        assert.ok(Math.abs(n - 60) > 3.4 && (n < 60 || Math.abs(e - 100) > 0.4) && e > 0.9 && e < 399.1, `${e} ${n}`);
      }
    assert.ok(planted > 0.85 * 400 * 200 && planted < 0.97 * 400 * 200, `${planted}`);
    for (const id of m.direction.keys()) {
      if (!id) continue;
      const cells = [...m.plot.keys()].filter((k) => m.plot[k] === id);
      const [cs, rs] = [cells.map((k) => k % m.cols), cells.map((k) => Math.floor(k / m.cols))];
      for (const x of [cs, rs]) assert.ok(x.reduce((a, b) => Math.max(a, b)) - x.reduce((a, b) => Math.min(a, b)) <= 131);
    }
    // the same whatever asks for it, and a steep one runs along the hillside
    assert.deepEqual(plotsOf(vineyard(box(0, 0, 400, 200)), [road, wall]), m);
    assert.equal(degrees(plotsOf(vineyard(box(0, 0, 100, 100), 0.6), []), 50, 50), 0);
  });

  it('of the survey only cover the ground that swissTLM3D does not have', async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vines-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const [tlm, survey] = [path.join(dir, 'tlm.gpkg'), path.join(dir, 'cut.gpkg')];
    writeRoadsGpkg(tlm, []);
    assert.deepEqual(readVineyards(tlm, undefined, { minE: E, minN: N, maxE: E + 100, maxN: N + 100 }), [], 'data without such areas');
    writeAreas(tlm, 'tlm_areale_nutzungsareal', 'objektart', [{ value: 'Reben', polygon: box(0, 0, 60, 60) }, { value: 'Baumschule', polygon: box(100, 0, 160, 60) }]);
    writeAreas(survey, 'cover', 'kind', [{ value: 'vineyard', polygon: box(30, 0, 90, 60) }, { value: 'vineyard', polygon: box(0, 80, 40, 110) }, { value: 'paved', polygon: box(100, 80, 140, 110) }]);
    const rect = { minE: E - 10, minN: N - 10, maxE: E + 200, maxN: N + 200 };
    const count = (maps: readonly PlotMap[], e: number, n: number): number => maps.filter((m) => rowsAt(m, E + e, N + n) !== undefined).length;
    const places = [[20, 30], [45, 30], [75, 30], [20, 95], [120, 30], [120, 95]] as const;
    const both = new Vineyards(tlm, survey).in(rect);
    assert.deepEqual(places.map(([e, n]) => count(both, e, n)), [1, 1, 1, 1, 0, 0]);
    assert.deepEqual(places.map(([e, n]) => count(new Vineyards(tlm).in(rect), e, n)), [1, 1, 0, 0, 0, 0]);
    // a block that ends in the middle of it finds the same
    const west = new Vineyards(tlm, survey).in({ ...rect, maxE: E + 45 });
    for (let e = 0; e < 45; e++) for (let n = 0; n < 60; n++) assert.equal(rowsAt(west[0]!, E + e + 0.5, N + n + 0.5), rowsAt(both[0]!, E + e + 0.5, N + n + 0.5));
  });

  it('are planted on grass only, and go on over the edges of tiles and levels', async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vines-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'tlm.gpkg');
    writeRoadsGpkg(file, [{ objektart: '4m Strasse', points: [[E - 50, N + 50, 510], [E + 250, N + 50, 510]] }, { objektart: '1m Weg', belagsart: 'Natur', points: [[E + 20, N + 50, 510], [E + 20, N + 150, 530]] }]);
    writeAreas(file, 'tlm_bb_bodenbedeckung', 'objektart', [{ value: 'Stehende Gewaesser', polygon: box(120, 60, 140, 80) }, { value: 'Wald', polygon: box(150, 0, 170, 30) }]);
    writeAreas(file, 'tlm_areale_nutzungsareal', 'objektart', [{ value: 'Reben', polygon: box(0, 0, 200, 100) }]);
    const house = { c: [E + 60, N + 70, E + 70, N + 70, E + 70, N + 80, E + 60, N + 80] };
    const plots = new Vineyards(file);
    const tile = (e0: number, side: number) => {
      const rect = { minE: E + e0, minN: N, maxE: E + e0 + side, maxN: N + side };
      const src = { gpkg: file, buildings: [house], trees: false };
      const made = groundTile(rect, 100, { ...src, vineyards: plots.in(rect) }).tile;
      const { vines, ...rest } = made;
      assert.deepEqual(rest, groundTile(rect, 100, src).tile, 'nothing else changes');
      const at = (e: number, n: number): [share: number, direction: number] => {
        const k = Math.floor((side - n) / (side / 100)) * 100 + Math.floor((e - e0) / (side / 100));
        return [vines![k]! / 255, vines![10_000 + k]!];
      };
      for (let k = 0; k < 10_000; k++) if (vines![k]) for (const c of ['asphalt', 'water', 'gravel', 'forest'] as const) assert.ok(vines![k]! / 255 <= 1 - groundShare(made, c, k % 100, Math.floor(k / 100)) + 0.01);
      return at;
    };
    const [west, east, both] = [tile(0, 100), tile(100, 100), tile(0, 200)];
    const direction = west(40, 30)[1];
    assert.deepEqual([[40, 30], [40, 90], [80, 60]].map(([e, n]) => west(e!, n!)), [[1, direction], [1, direction], [1, direction]]);
    assert.deepEqual([[40, 50], [40, 53], [20, 80], [21, 80], [65, 75], [58, 75], [0.5, 30]].map(([e, n]) => west(e!, n!)[0]), [0, 0, 0, 0, 0, 0, 0], 'the road and its edge, the path and its edge, the house and beside it, the edge of the vineyard');
    assert.deepEqual([[130, 70], [160, 15], [180, 30]].map(([e, n]) => east(e!, n!)[0]), [0, 0, 1], 'the pond, the wood, beside them');
    for (let e = 1; e < 200; e += 2)
      for (let n = 1; n < 100; n += 2) {
        const [share, d] = both(e, n);
        if (share === 1) assert.deepEqual((e < 100 ? west : east)(e, n), [1, d], `${e} ${n}`);
      }
  });

  it('stay off the walls of the survey, which do not divide the plots', async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vines-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const [tlm, survey] = [path.join(dir, 'tlm.gpkg'), path.join(dir, 'cut.gpkg')];
    writeRoadsGpkg(tlm, []);
    writeAreas(tlm, 'tlm_areale_nutzungsareal', 'objektart', [{ value: 'Reben', polygon: box(0, 0, 100, 100) }]);
    writeAreas(survey, 'wall_area', 'canton', [{ value: 'XX', polygon: box(70, 20, 70.5, 60) }]);
    const db = new DatabaseSync(survey);
    db.exec('CREATE TABLE wall_line (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB, canton TEXT); CREATE VIRTUAL TABLE rtree_wall_line_geom USING rtree(id, minx, maxx, miny, maxy)');
    const { lastInsertRowid } = db.prepare("INSERT INTO wall_line (geom, canton) VALUES (?, 'XX')").run(gpkgLine([[E + 10, N + 40, 0], [E + 60, N + 40, 0]]));
    db.prepare('INSERT INTO rtree_wall_line_geom VALUES (?, ?, ?, ?, ?)').run(lastInsertRowid, E + 10, E + 60, N + 40, N + 40);
    db.close();
    const rect = { minE: E, minN: N, maxE: E + 100, maxN: N + 100 };
    const [plain, walled] = [undefined, readSurveyWalls(survey, rect)].map((walls) => groundTile(rect, 200, { gpkg: tlm, buildings: [], trees: false, vineyards: new Vineyards(tlm, survey).in(rect), ...(walls ? { walls } : {}) }).tile.vines!);
    const share = (v: Uint8Array, e: number, n: number): number => v[(199 - Math.floor(n * 2)) * 200 + Math.floor(e * 2)]! / 255;
    const at = [[30, 40.2], [30, 39.7], [70.2, 40], [30, 42], [73, 40], [65, 40]] as const;
    assert.deepEqual(at.map(([e, n]) => share(plain!, e, n)), [1, 1, 1, 1, 1, 1]);
    assert.deepEqual(at.map(([e, n]) => share(walled!, e, n)), [0, 0, 0, 1, 1, 1]);
    assert.deepEqual(new Set(walled!.slice(40_000).filter(Boolean)), new Set(plain!.slice(40_000).filter(Boolean)));
  });

  it('lie on lines of the national grid, two metres apart', () => {
    for (const d of [0, 37, 128, 255]) {
      const a = (d * Math.PI) / DIRECTIONS;
      const here = rowAt(d, E, N);
      assert.ok(Math.abs(rowAt(d, E + 16_000 * Math.cos(a), N + 16_000 * Math.sin(a)) - here) < 1e-6, 'along a row');
      assert.ok(Math.abs(rowAt(d, E - 2 * Math.sin(a), N + 2 * Math.cos(a)) - here - 1) < 1e-6, 'to the next one');
    }
  });
});

it('a map with a vineyard: only the ground tiles that it touches are built again, and the race id stays', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const c = fx.centre;
  const area = { minE: c.e - 1250, minN: c.n - 1250, maxE: c.e + 1250, maxN: c.n + 1250 };
  const files = await readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
  const out = path.join(fx.dataDir, 'world');
  const build = async () => {
    const { manifest } = await buildWorld({ files, origin: { e0: c.e, n0: c.n }, area, out, shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z') });
    const { jobs } = JSON.parse(await readFile(path.join(out, STATE_FILE), 'utf8')) as { jobs: Record<string, { hash: string }> };
    const names = (await readdir(out, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.relative(out, path.join(f.parentPath, f.name))).filter((f) => f.includes('/') && !/^(cache|\.)/.test(f)).sort();
    const planted: string[] = [];
    const bytes = Object.fromEntries(names.map((f) => {
      let b: Uint8Array = readFileSync(path.join(out, f));
      if (f.startsWith('ground/')) {
        b = new Uint8Array(gunzipSync(b));
        if (decodeGround(b).vines) planted.push(`ground:${f.slice('ground/'.length, -'.bin'.length)}`);
        b = withoutLooks(b);
      }
      return [f, createHash('sha256').update(b).digest('hex')];
    }));
    return { race: manifest.raceBuild![0]!.groups, keys: Object.fromEntries(Object.entries(jobs).map(([id, j]) => [id, j.hash])), bytes, planted };
  };
  const before = await build();
  assert.deepEqual(before.planted, []);
  // the same release of swissTLM3D by its name, date and size, so only the vineyard itself can change a key
  const zip = files.roads[0]!.file;
  const gpkg = path.join(path.dirname(zip), 'SWISSTLM3D_2024.gpkg');
  const next = path.join(fx.dataDir, 'next.gpkg');
  await writeFile(next, await readFile(gpkg));
  writeAreas(next, 'tlm_areale_nutzungsareal', 'objektart', [{ value: 'Reben', polygon: [[[c.e - 230, c.n + 20], [c.e - 130, c.n + 20], [c.e - 130, c.n + 120], [c.e - 230, c.n + 120], [c.e - 230, c.n + 20]]] }]);
  await writeFile(zip, zipSync({ 'SWISSTLM3D_2024.gpkg': new Uint8Array(await readFile(next)) }));
  const after = await build();
  const changed = Object.keys(before.keys).filter((id) => before.keys[id] !== after.keys[id]);
  assert.ok(changed.length > 0 && changed.length < 8, changed.join());
  assert.deepEqual(changed.sort(), after.planted.sort());
  // the roads, the network of the routes, the heights and the ground without the vines are the same bytes
  assert.ok(['roads/', 'nav/', 'terrain/', 'ground/'].every((l) => Object.keys(after.bytes).some((f) => f.startsWith(l))));
  assert.deepEqual(after.bytes, before.bytes);
  assert.deepEqual(after.race, before.race);
});
