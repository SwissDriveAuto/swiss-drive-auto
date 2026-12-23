/** Rail paths from synthetic lines (fictional places): joining, heights, stations, the cut at the edge of an area. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { buildRails, joinLines, layOpenLines, readRails, type RailLine, type RailSource } from './rails.ts';
import { writeRailway } from './test-helpers.ts';
import type { RailPath, RailsFile } from './world/rails-format.ts';

const E = 2600000;
const N = 1200000;
const area = { minE: E, minN: N, maxE: E + 4000, maxN: N + 4000 };
const origin = { e0: E + 2000, n0: N + 2000 };
/** A line through points [e, n, h] beside the corner of the area. */
const line = (points: [number, number, number][], more: Partial<RailLine> = {}): RailLine => ({ points: points.flatMap(([e, n, h]) => [E + e, N + n, h]), siding: false, narrow: false, ...more });
const source = (lines: RailLine[], more: Partial<RailSource> = {}): RailSource => ({ lines, stops: [], platforms: [], roads: [], ...more });
const pts = (p: RailPath): [number, number, number][] => Array.from({ length: p.points.length / 3 }, (_, i) => [p.points[3 * i]! / 100, p.points[3 * i + 1]! / 100, p.points[3 * i + 2]! / 100]);
const lengthOf = (p: RailPath): number => pts(p).reduce((s, q, i, a) => (i ? s + Math.hypot(q[0] - a[i - 1]![0], q[2] - a[i - 1]![2]) : 0), 0);
const heightAt = (f: RailsFile, k: number, x: number): number => {
  const v = pts(f.paths[k]!).sort((a, b) => a[0] - b[0]);
  const i = Math.max(1, v.findIndex((q) => q[0] >= x));
  const [a, b] = [v[i - 1]!, v[i]!];
  return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
};

describe('the railway lines of a GeoPackage', () => {
  it('are crossed by a divided street where it is drawn, beside its line', async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'rails-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'tlm.gpkg');
    writeRailway(file, [[[E + 200, N, 500], [E + 200, N + 300, 500]], [[E, N + 100, 500], [E + 500, N + 100, 500]]], []);
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE tlm_strassen_strasse AS SELECT * FROM tlm_oev_eisenbahn WHERE id = 1; CREATE VIRTUAL TABLE rtree_tlm_strassen_strasse_geom USING rtree(id, minx, maxx, miny, maxy); INSERT INTO rtree_tlm_strassen_strasse_geom SELECT * FROM rtree_tlm_oev_eisenbahn_geom WHERE id = 1; DELETE FROM tlm_oev_eisenbahn WHERE id = 1");
    for (const [c, v] of Object.entries({ objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Wahr', kreisel: 'Falsch', verkehrsbedeutung: 'k_W', name: '', uuid: 'a' })) {
      if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get('tlm_strassen_strasse', c)) db.exec(`ALTER TABLE tlm_strassen_strasse ADD COLUMN ${c} TEXT`);
      db.prepare(`UPDATE tlm_strassen_strasse SET ${c} = ?`).run(v);
    }
    db.close();
    const [road] = readRails(file, area).roads;
    // it runs north: its middle lies to the east
    assert.ok(Math.abs(road!.points[0]! - (E + 200 + road!.width / 2)) < 0.01, `at ${road!.points[0]! - E}`);
  });

  it('are read with what carries them, their gauge, and as open data where the class is missing', async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'rails-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'tlm.gpkg');
    const rows: [string | null, string | null, string | null][] = [['Normalspur', 'Keine', 'Falsch'], ['Schmalspur', 'Bruecke', 'Wahr'], ['Normalspur', 'Gedeckte Bruecke', 'Falsch'], ['Normalspur', 'Galerie', 'Falsch'], ['Schmalspur mit Normalspur', 'Bruecke', 'Falsch'], [null, 'Tunnel', null]];
    writeRailway(file, rows.map((_, i) => [[E, N + 100 * i, 5], [E + 500, N + 100 * i, 5]]), [{ name: 'Musterwil', e: E + 200, n: N + 5 }]);
    const db = new DatabaseSync(file);
    db.exec('ALTER TABLE tlm_oev_eisenbahn ADD COLUMN kunstbaute TEXT; ALTER TABLE tlm_oev_eisenbahn ADD COLUMN auf_strasse TEXT; CREATE TABLE tlm_strassen_strasse (id INTEGER PRIMARY KEY, geom BLOB, objektart TEXT, belagsart TEXT, kunstbaute TEXT, richtungsgetrennt TEXT, kreisel TEXT, verkehrsbedeutung TEXT, name TEXT, uuid TEXT); CREATE VIRTUAL TABLE rtree_tlm_strassen_strasse_geom USING rtree(id, minx, maxx, miny, maxy)');
    rows.forEach((r, i) => db.prepare('UPDATE tlm_oev_eisenbahn SET objektart = ?, kunstbaute = ?, auf_strasse = ? WHERE id = ?').run(...r, i + 1));
    db.close();
    const src = readRails(file, area);
    assert.deepEqual(src.lines.map((l) => [l.on, l.narrow, !!l.dual, !!l.open]), [[undefined, false, false, false], ['street', true, false, false], ['bridge', false, false, false], ['tunnel', false, false, false], ['bridge', false, true, false], ['tunnel', false, false, true]]);
    assert.deepEqual(src.stops.map((s) => [s.name, s.narrow]), [['Musterwil', false]]);
    // a narrow track far under the station is nearer, but not its own
    const deep = path.join(dir, 'deep.gpkg');
    writeRailway(deep, [[[E, N + 1, 440], [E + 500, N + 1, 440]], [[E, N + 8, 501], [E + 500, N + 8, 501]]], [{ name: 'Musterwil', e: E + 200, n: N, h: 500 }]);
    const edit = new DatabaseSync(deep);
    edit.exec("UPDATE tlm_oev_eisenbahn SET objektart = 'Schmalspur' WHERE id = 1; CREATE TABLE tlm_strassen_strasse AS SELECT * FROM tlm_oev_eisenbahn WHERE 0; CREATE VIRTUAL TABLE rtree_tlm_strassen_strasse_geom USING rtree(id, minx, maxx, miny, maxy); ALTER TABLE tlm_strassen_strasse ADD COLUMN belagsart TEXT; ALTER TABLE tlm_strassen_strasse ADD COLUMN kunstbaute TEXT; ALTER TABLE tlm_strassen_strasse ADD COLUMN richtungsgetrennt TEXT; ALTER TABLE tlm_strassen_strasse ADD COLUMN kreisel TEXT; ALTER TABLE tlm_strassen_strasse ADD COLUMN verkehrsbedeutung TEXT; ALTER TABLE tlm_strassen_strasse ADD COLUMN name TEXT; ALTER TABLE tlm_strassen_strasse ADD COLUMN uuid TEXT");
    edit.close();
    assert.equal(buildRails(readRails(deep, area), { ...area, minN: N - 100 }, origin)!.file.stations[0]!.stops.length, 1);
  });
});

describe('rail paths', () => {
  it('goes straight on at a switch, whichever way the lines run, and ends the branch there', () => {
    const lines = [line([[100, 1000, 500], [1000, 1000, 500]]), line([[2000, 1000, 500], [1000, 1000, 500]]), line([[1000, 1000, 500], [1100, 1010, 500], [2000, 1200, 500]])];
    const { file } = buildRails(source(lines), area, origin)!;
    assert.deepEqual(file.paths.map((p) => Math.round(lengthOf(p) / 10)).sort((a, b) => a - b), [102, 190]);
    const main = file.paths.find((p) => lengthOf(p) > 1500)!;
    assert.equal(main.switches.length, 1);
    const branch = file.paths.find((p) => p !== main)!;
    assert.ok(branch.switches[0] === 0 || Math.abs(branch.switches[0]! - lengthOf(branch)) < 0.02);
  });

  it('stays on the track of the line where a siding goes on straighter, and does not turn back', () => {
    const main = [line([[0, 100, 500], [500, 100, 500]]), line([[500, 100, 500], [600, 106, 500], [1000, 150, 500]])];
    assert.deepEqual(joinLines([...main, line([[500, 100, 500], [900, 100, 500]], { siding: true })]).chains.map((c) => c.map((p) => p.line).sort()).sort(), [[0, 1], [2]]);
    // two tracks that come together from the same side are not one path
    assert.equal(joinLines([line([[0, 0, 5], [500, 0, 5]]), line([[0, 20, 5], [500, 0, 5]])]).chains.length, 2);
    // nor is a line on a bridge joined to the one under it
    assert.equal(joinLines([line([[0, 0, 5], [500, 0, 5]]), line([[500, 0, 15], [900, 0, 15]])]).chains.length, 2);
  });

  it('keeps the heights of the lines without a step at a portal and at the end of a bridge', () => {
    const lines = [line([[100, 500, 500], [1000, 500, 509]]), line([[1000, 500, 509], [2000, 500, 519]], { on: 'tunnel' }), line([[2000, 500, 519], [2200, 500, 519]], { on: 'bridge' }), line([[2200, 500, 519], [3900, 500, 510]])];
    const { file, counts } = buildRails(source(lines), area, origin)!;
    assert.equal(file.paths.length, 1);
    const v = pts(file.paths[0]!);
    for (let i = 1; i < v.length; i++) assert.ok(Math.abs(v[i]![1] - v[i - 1]![1]) < 0.03 * Math.abs(v[i]![0] - v[i - 1]![0]) + 0.02, `step at ${v[i]![0]}`);
    assert.ok(Math.abs(heightAt(file, 0, 1500) - 514) < 0.05);
    assert.ok(Math.abs(heightAt(file, 0, 2100) - 519) < 0.05);
    assert.deepEqual(file.paths[0]!.spans.map((s) => s[2]).sort(), ['bridge', 'tunnel']);
    for (const [from, to, on] of file.paths[0]!.spans) assert.ok(Math.abs(to - from - (on === 'tunnel' ? 1000 : 200)) < 0.05);
    assert.deepEqual([counts.tunnels, counts.steep], [1, 0]);
  });

  it('puts a curve through the corners of a line', () => {
    const r = 500;
    const arc = Array.from({ length: 11 }, (_, i): [number, number, number] => [2000 + r * Math.cos((i * Math.PI) / 40), 2000 + r * Math.sin((i * Math.PI) / 40), 400]);
    const { file } = buildRails(source([line(arc)]), area, origin)!;
    const v = pts(file.paths[0]!);
    assert.ok(v.length > 20 && v.length < 80, `${v.length} points`);
    for (const [x, , z] of v) assert.ok(Math.abs(Math.hypot(x - 2000, 4000 - z - 2000) - r) < 0.03);
  });

  it('cuts a path at the border at the same point in the blocks on both sides', () => {
    const lines = [line([[3000, 1000, 500], [3500, 1060, 504], [3900, 1150, 507], [4200, 1240, 511], [4900, 1500, 515]])];
    const west = buildRails(source(lines), area, origin)!.file;
    const east = buildRails(source(lines), { ...area, minE: E + 4000, maxE: E + 8000 }, { e0: E + 6000, n0: N + 2000 })!.file;
    const [a, b] = [pts(west.paths[0]!).at(-1)!, pts(east.paths[0]!)[0]!];
    assert.deepEqual([a[0], b[0]], [4000, 0]);
    assert.deepEqual([a[1], a[2]], [b[1], b[2]]);
  });

  it('cuts a path where the region of detail ends', () => {
    const { file } = buildRails(source([line([[0, 500, 5], [4000, 500, 5]])]), area, origin, (e) => e < E + 1000 || e > E + 3000)!;
    assert.deepEqual(file.paths.map((p) => Math.round(lengthOf(p))), [1000, 1000]);
  });

  it('puts a station on the tracks beside it, with the part that has a platform', () => {
    const lines = [line([[0, 500, 5], [3000, 500, 5]]), line([[0, 504, 5], [3000, 504, 5]]), line([[0, 520, 5], [3000, 520, 5]], { narrow: true }), line([[0, 508, 5], [3000, 508, 5]], { siding: true })];
    const platforms = [[[[E + 900, N + 495], [E + 1100, N + 495], [E + 1100, N + 498.3], [E + 900, N + 498.3], [E + 900, N + 495]] as [number, number][]]];
    const { file } = buildRails(source(lines, { stops: [{ name: 'Musterwil', number: 1, e: E + 1010, n: N + 501 }, { name: 'Nowhere', e: E + 1000, n: N + 2000 }], platforms }), area, origin)!;
    assert.deepEqual(file.stations, [{ name: 'Musterwil', number: 1, stops: [{ path: 0, at: 1010, platform: [900, 1100] }, { path: 1, at: 1010 }] }]);
  });

  it('stays on a long straight beside a short piece or an arc', () => {
    // the bend of a neighbour a third of a metre long, and an arc of 300 m radius in pieces of 20 m
    const jog = line([[100, 1000, 5], [200, 1000, 5], [200.3, 1000.05, 5], [300, 1000.05, 5]]);
    const arc = Array.from({ length: 8 }, (_, i): [number, number, number] => [2000 + 300 * Math.sin((i * 20) / 300), 2300 - 300 * Math.cos((i * 20) / 300), 5]);
    const straight = line([[1700, 2000, 5], ...arc]);
    const { file } = buildRails(source([jog, straight]), area, origin)!;
    const all = file.paths.flatMap(pts).map(([x, , z]) => [x, 4000 - z] as const);
    for (const [x, n] of all) {
      if (x <= 300) assert.ok(n > 999.95 && n < 1000.1, `${x}: ${n}`);
      else if (x <= 2000) assert.ok(Math.abs(n - 2000) < 0.05, `${x}: ${n}`);
    }
  });

  it('gives lines without heights those of the terrain, and leaves out where it is not known', () => {
    const open = (points: [number, number][], more: Partial<RailLine> = {}): RailLine => line(points.map(([e, n]) => [e, n, 0]), { open: true, ...more });
    const ground = (e: number): number => (e > E + 3500 ? Number.NaN : 300 + (e - E) / 100);
    // a surveyed line; the open one goes on from it, over a bridge of two pieces over a valley, and one far from any terrain
    const lines = [line([[0, 500, 299.9], [1000, 500, 310.2]]), open([[1000.2, 500], [2000, 500]]), open([[2000, 500], [2100, 500]], { on: 'bridge' }), open([[2100, 500], [2300, 500]], { on: 'bridge' }), open([[2300, 500], [3000, 500]]), open([[3600, 900], [3900, 900]])];
    const { lines: laid, skipped } = layOpenLines(lines, (e) => (e > E + 2010 && e < E + 2290 ? 250 : ground(e)));
    assert.equal(skipped, 1);
    const { file } = buildRails(source(laid), area, origin)!;
    assert.equal(file.paths.length, 1);
    assert.ok(Math.abs(heightAt(file, 0, 1500) - 315) < 0.1);
    assert.ok(Math.abs(heightAt(file, 0, 2100) - 321) < 0.1);
    assert.ok(pts(file.paths[0]!).every((p) => p[1] > 299));
  });

  it('gives a station near the border to the tracks on both sides', () => {
    const stops = [{ name: 'Musterwil', number: 7, e: E + 3995, n: N + 500 }];
    const lines = [line([[3990, 0, 5], [3990, 3000, 5]]), line([[4010, 0, 5], [4010, 3000, 5]])];
    const east = { area: { ...area, minE: E + 4000, maxE: E + 8000 }, origin: { e0: E + 6000, n0: N + 2000 } };
    const at = (ls: RailLine[], a = area, o = origin) => buildRails(source(ls, { stops }), a, o)?.file.stations.map((s) => [s.number, s.stops.length]);
    assert.deepEqual([at(lines), at(lines, east.area, east.origin)], [[[7, 1]], [[7, 1]]]);
    assert.deepEqual(at([lines[1]!], east.area, east.origin), [[7, 1]]);
  });

  it('gives no stop to a track that ends on the way to the station, nor to one far under it', () => {
    const lines = [line([[0, 500, 500], [1000, 500, 500]]), line([[1000, 500, 500], [2000, 500, 500]]), line([[1000, 500, 500], [1020, 502, 500], [1040, 506, 500], [1200, 530, 500]]), line([[0, 520, 440], [3000, 520, 440]], { on: 'tunnel' })];
    const { file } = buildRails(source(lines, { stops: [{ name: 'Musterwil', e: E + 970, n: N + 505, h: 501 }] }), area, origin)!;
    assert.equal(file.stations[0]!.stops.length, 1);
    assert.ok(Math.abs(lengthOf(file.paths[file.stations[0]!.stops[0]!.path]!) - 2000) < 1);
  });

  it('joins a narrow track through rails of both gauges, but never two gauges', () => {
    const [a, b, c] = [[[0, 100, 5], [1000, 100, 5]], [[1000, 100, 5], [1500, 100, 5]], [[1500, 100, 5], [3000, 100, 5]]] as [number, number, number][][];
    const both = line(b!, { dual: true });
    const one = buildRails(source([line(a!, { narrow: true }), both, line(c!, { narrow: true })]), area, origin)!.file.paths;
    assert.deepEqual([one.length, one[0]!.narrow], [1, true]);
    assert.equal(buildRails(source([line(a!, { narrow: true }), both, line(c!)]), area, origin)!.file.paths.length, 2);
  });

  it('ends a branch at the height of the track it joins', () => {
    const hump = line([[0, 500, 500], [980, 500, 500], [1000, 500, 501], [1020, 500, 500], [2000, 500, 500]].slice(0, 3) as [number, number, number][]);
    const lines = [hump, line([[1000, 500, 501], [1020, 500, 500], [2000, 500, 500]]), line([[1000, 500, 501], [1100, 506, 501], [2000, 700, 501]])];
    const { file } = buildRails(source(lines), area, origin)!;
    const at = file.paths.map((p) => pts(p).find((q) => Math.hypot(q[0] - 1000, q[2] - 3500) < 0.02)![1]);
    assert.ok(at[0]! < 500.9, 'the hump is smoothed');
    assert.ok(Math.abs(at[0]! - at[1]!) < 0.011, `${at}`);
  });

  it('keeps a short piece beyond the border, and starts a ring at the same place whatever the order of the lines', () => {
    const out = line([[3000, 1000, 5], [3995, 1000, 5], [4000.3, 1000.5, 5], [3995, 1001, 5], [3000, 1100, 5]]);
    assert.equal(buildRails(source([out]), { ...area, minE: E + 4000, maxE: E + 8000 }, origin)!.file.paths.length, 1);
    const ring = [0, 1, 2, 3].map((q) => line(Array.from({ length: 6 }, (_, i): [number, number, number] => [2000 + 100 * Math.cos(((q + i / 5) * Math.PI) / 2), 2000 + 100 * Math.sin(((q + i / 5) * Math.PI) / 2), 5])));
    const [p, q] = [[0, 1, 2, 3], [2, 3, 0, 1]].map((o) => buildRails(source(o.map((i) => ring[i]!)), area, origin)!.file.paths[0]!.points);
    assert.deepEqual(p, q);
  });

  it('leaves the ballast out where a road crosses on the level, not over or under it', () => {
    const road = (e: number, h: number, more: Partial<RailSource['roads'][number]> = {}): RailSource['roads'][number] => ({ points: [E + e, N + 400, h, E + e, N + 600, h], width: 6, carried: false, ...more });
    const slanted = { points: [E + 2900, N + 400, 5, E + 3100, N + 600, 5], width: 6, carried: false };
    const lines = [line([[0, 500, 5], [2000, 500, 5]]), line([[2000, 500, 5], [2200, 500, 5]], { on: 'bridge' }), line([[2200, 500, 5], [4000, 500, 5]])];
    const { file } = buildRails(source(lines, { roads: [road(500, 5.3), road(505, 5.3), road(1000, 11), road(1500, 5, { carried: true }), road(1600, 5, { tunnel: true }), road(2100, 5), slanted] }), area, origin)!;
    const streets = file.paths[0]!.spans.filter((s) => s[2] === 'street');
    // (the direction of the path is free)
    const at = streets.map(([a, b]) => [Math.round(pts(file.paths[0]!)[0]![0] ? 4000 - b : a), Math.round((b - a) * 10) / 10]).sort((p, q) => p[0]! - q[0]!);
    assert.deepEqual(at, [[497, 11.8], [2993, 13]]);
    assert.deepEqual(file.paths[0]!.spans.map((s) => s[0]), file.paths[0]!.spans.map((s) => s[0]).sort((a, b) => a - b));
  });

  it('brings the track to the height of the built road at a crossing, and back beside it', () => {
    const road = { points: [E + 1000, N + 400, 500.5, E + 1000, N + 600, 500.5], width: 6, carried: false };
    const src = source([line([[0, 500, 500], [4000, 500, 500]])], { roads: [road] });
    const at = (f: RailsFile): number[] => [900, 998, 1002, 1100].map((x) => Math.round(heightAt(f, 0, x) * 50) / 50);
    assert.deepEqual(at(buildRails(src, area, origin)!.file), [500, 500.5, 500.5, 500]);
    assert.deepEqual(at(buildRails({ ...src, surface: (e, _, h) => (Math.abs(e - E - 1000) < 20 ? h + 0.3 : undefined) }, area, origin)!.file), [500, 500.8, 500.8, 500]);
    // a bridge keeps its height
    assert.deepEqual(at(buildRails({ ...src, lines: [line([[0, 500, 500], [4000, 500, 500]], { on: 'bridge' })] }, area, origin)!.file), [500, 500, 500, 500]);
  });

  /** The files of the blocks on both sides of x = 2000. */
  const halves = (src: RailSource): RailsFile[] => [[0, 2000], [2000, 4000]].map(([a, b]) => buildRails(src, { ...area, minE: E + a!, maxE: E + b! }, origin)!.file);

  it('knows a crossing just beyond the border', () => {
    const src = source([line([[0, 500, 500], [4000, 500, 500]])], { roads: [{ points: [E + 1998, N + 400, 500, E + 1998, N + 600, 500], width: 8, carried: false }] });
    const [west, east] = halves(src).map((f) => f.paths[0]!.spans);
    // from 1993.6 to 2002.4, and up to 4 m beyond the end of a path
    assert.deepEqual([west, east], [[[1993.6, 2002.4, 'street']], [[-4, 2.4, 'street']]]);
  });

  it('gives both blocks their part of a platform on the border', () => {
    const platforms = [[[[E + 1986, N + 502], [E + 2014, N + 502], [E + 2014, N + 506], [E + 1986, N + 506]]]] as RailSource['platforms'];
    const src = source([line([[0, 500, 500], [4000, 500, 500]])], { platforms, stops: [{ name: 'Musterwil', e: E + 1990, n: N + 504 }] });
    const [west, east] = halves(src).map((f) => f.stations[0]!.stops[0]!);
    assert.deepEqual([west!.at, east!.at], [1990, 0]);
    assert.ok(west!.platform![1] === 2000 && east!.platform![0] === 0 && east!.platform![1] >= 10, JSON.stringify([west, east]));
  });

  it('puts a track on the edge of two blocks into one of them', () => {
    const src = source([line([[2000, 1000, 5], [2000, 1008, 5]])]);
    assert.deepEqual([[0, 2000], [2000, 4000]].map(([a, b]) => !!buildRails(src, { ...area, minE: E + a!, maxE: E + b! }, origin)), [false, true]);
  });

  it('leaves out an imported bridge of which only one end is known', () => {
    const lines = [line([[0, 500, 0], [500, 500, 0]], { open: true }), line([[500, 500, 0], [900, 500, 0]], { open: true, on: 'bridge' }), line([[900, 500, 0], [1300, 500, 0]], { open: true, on: 'bridge' })];
    const laid = layOpenLines(lines, () => 500);
    assert.deepEqual([laid.lines.length, laid.skipped], [1, 2]);
  });

  it('gives no file without a railway', () => assert.equal(buildRails(source([]), area, origin), undefined));
});
