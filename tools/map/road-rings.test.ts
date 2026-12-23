import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import { footOf, type P } from '../lib/polyline.ts';
import type { RoadWidth } from '../survey/format.ts';
import { featuresInRect, parseGpkgLines } from './geopackage.ts';
import { buildRoadNetwork } from './road-network.ts';
import { hasMovedRings, readRoads, roadRowsInRect } from './road-rows.ts';
import { writeRoadsGpkg, type RoadFeature } from './test-helpers.ts';
import { NAV_FLAG } from './world/nav-format.ts';
import { readGraphLines, readMapFeatures } from './world/navmap.ts';

// fictional coordinates
const E = 2600000;
const N = 1200000;
const area: Rect = { minE: E - 200, minN: N - 200, maxE: E + 200, maxN: N + 200 };
const dir = mkdtempSync(path.join(os.tmpdir(), 'rings-'));
after(() => rmSync(dir, { recursive: true, force: true }));
let files = 0;

type Pt = readonly [number, number];
const height = (e: number, n: number): number => 500 + 0.02 * e + 0.03 * n;
const road = (id: string, points: readonly Pt[], over: Partial<RoadFeature> = {}): RoadFeature => ({ objektart: '6m Strasse', uuid: id, points: points.map(([e, n]) => [E + e, N + n, height(e, n)]), ...over });
const onCircle = (deg: number, r: number, [e, n]: Pt = [0, 0]): Pt => [e + r * Math.cos((deg * Math.PI) / 180), n + r * Math.sin((deg * Math.PI) / 180)];
/** A ring of radius 10 (the edge of its island) with a node at each of `at` (degrees, rising). */
const ring = (at: readonly number[], name = 'ring', centre: Pt = [0, 0], over: Partial<RoadFeature> = {}): RoadFeature[] =>
  at.map((from, i) => {
    const to = at[i + 1] ?? at[0]! + 360;
    const n = Math.round((to - from) / 10);
    return road(`{${name}${i}}`, Array.from({ length: n + 1 }, (_, k) => onCircle(from + ((to - from) * k) / n, 10, centre)), { kreisel: 'Wahr', richtungsgetrennt: 'Wahr', ...over });
  });
const write = (features: readonly RoadFeature[]): string => {
  const file = path.join(dir, `${files++}.gpkg`);
  writeRoadsGpkg(file, features);
  return file;
};
/** The lines as the build reads them, by their id, about the centre. */
const linesOf = (file: string, rect = area, widths?: ReadonlyMap<string, RoadWidth>): Map<string, Pt[]> =>
  new Map(roadRowsInRect(file, ['uuid'], rect, widths ? { widths } : {}).map((r) => {
    const p = parseGpkgLines(r.geom as Uint8Array)[0]!;
    return [r.uuid as string, Array.from({ length: p.length / 3 }, (_, i): Pt => [p[3 * i]! - E, p[3 * i + 1]! - N])];
  }));
const radius = ([e, n]: Pt): number => Math.hypot(e, n);
const gap = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const near = (a: Pt, b: Pt, d = 0.01): boolean => gap(a, b) < d;
const sharpest = (pts: readonly Pt[]): number =>
  Math.max(0, ...pts.slice(2).map((c, i) => {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    const t = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
    return (Math.abs(Math.atan2(Math.sin(t), Math.cos(t))) * 180) / Math.PI;
  }));

const cross = [...ring([0, 90, 180, 270]), road('{east}', [[10, 0], [120, 0]]), road('{north}', [[0, 10], [0, 120]]), road('{west}', [[-120, 5], [-10, 0]], { objektart: '4m Strasse' }), road('{south}', [[0, -10], [0, -120]])];

describe('roundabouts', () => {
  it('have the middle of their road half its width outside the line of swissTLM3D, and their roads end there', () => {
    const lines = linesOf(write(cross));
    for (const i of [0, 1, 2, 3]) for (const p of lines.get(`{ring${i}}`)!) assert.ok(Math.abs(radius(p) - 13.5) < 0.1, `ring at ${radius(p)}`);
    // each node holds the same lines as before
    const node = (deg: number): Pt => onCircle(deg, 13.5);
    for (const [id, deg] of [['east', 0], ['north', 90], ['south', 270]] as const) assert.ok(near(lines.get(`{${id}}`)![0]!, node(deg), 0.05), id);
    const west = lines.get('{west}')!;
    assert.ok(near(west[west.length - 1]!, lines.get('{ring2}')![0]!) && near(lines.get('{ring1}')!.at(-1)!, lines.get('{ring2}')![0]!));
    for (const id of ['{east}', '{north}', '{west}', '{south}']) assert.ok(sharpest(lines.get(id)!) < 30, id);
  });

  it('are the same in the road network, the route graph and the map', () => {
    const file = write(cross);
    const nodes = (all: (readonly number[])[], step: number): string[] => all.flatMap((p) => [p.slice(0, 2), p.slice(p.length - step, p.length - step + 2)]).map((p) => p.map((v) => v.toFixed(2)).join()).sort();
    const roads = readRoads(file, area, { tunnels: true }).lines.map((l) => l.points);
    assert.equal(roads.length, 8);
    assert.deepEqual(nodes(readGraphLines(file, area).map((l) => l.points), 3), nodes(roads, 3));
    assert.deepEqual(nodes(readMapFeatures(file, area).flatMap((f) => (f.kind === 'line' ? [f.points] : [])), 2), nodes(roads, 3));
  });

  it('meet their roads at one height, without a step', () => {
    const net = buildRoadNetwork(readRoads(write(cross), area, { tunnels: true }).lines, area, { heightAt: (e, n) => height(e - E, n - N) });
    const ends = new Map<number, number[]>();
    for (const l of net.lines) for (const [k, node] of l.nodes.entries()) if (node >= 0) ends.set(node, [...(ends.get(node) ?? []), l.zs[k ? l.zs.length - 1 : 0]!]);
    const joined = [...ends.values()].filter((h) => h.length === 3);
    assert.equal(joined.length, 4);
    for (const h of joined) assert.ok(Math.max(...h) - Math.min(...h) < 0.02);
  });

  it('use the width that the survey gives', () => {
    const widths = new Map([0, 1, 2, 3].map((i) => [`{ring${i}}`, { uuid: `{ring${i}}`, width: 9, share: 1, source: 'measured' } as const]));
    for (const p of linesOf(write(cross), area, widths).get('{ring1}')!) assert.ok(Math.abs(radius(p) - 14.5) < 0.1);
  });

  it('move the node of a road that meets the ring at a small angle to where it reaches the ring', () => {
    // the road comes in along the ring: straight on it would reach it far from its node
    const file = write([...ring([0, 120, 240]), road('{slant}', [[10, 0], [22, 24], [40, 60]]), road('{b}', [onCircle(120, 10), onCircle(120, 80)]), road('{c}', [onCircle(240, 10), onCircle(240, 80)])]);
    const lines = linesOf(file);
    const slant = lines.get('{slant}')!;
    assert.ok(near(slant[0]!, lines.get('{ring0}')![0]!) && near(slant[0]!, lines.get('{ring2}')!.at(-1)!));
    assert.ok(footOf([[10, 0], [22, 24], [40, 60]], slant[0] as P).d < 0.05, 'on its old line');
    assert.ok(sharpest(slant) < 5);
  });

  it('take in what lies within their road: the lines behind it end on the ring', () => {
    // a splitter island close to the ring: two short arms that meet 12.5 m from the centre
    const fork = [road('{in}', [[12.5, 0], onCircle(-10, 10)]), road('{out}', [onCircle(10, 10), [12.5, 0]]), road('{road}', [[12.5, 0], [100, 0]])];
    const lines = linesOf(write([...ring([10, 180, 350]), ...fork, road('{west}', [[-100, 0], [-10, 0]])]));
    assert.ok(!lines.has('{in}') && !lines.has('{out}'));
    const start = lines.get('{road}')![0]!;
    assert.ok(Math.abs(radius(start) - 13.5) < 0.1);
    assert.ok([...lines].some(([id, pts]) => id.startsWith('{ring') && near(pts[0]!, start)), 'at a node of the ring');
  });

  it('take in a junction on the outer half of their road too', () => {
    // 15 m from the centre: 1.5 m outside the middle of the ring road, whose edge is at 17 m
    const lines = linesOf(write([...ring([0, 120, 240]), road('{short}', [[10, 0], [15, 0]]), road('{a}', [[15, 0], [100, 30]]), road('{b}', [[100, -30], [15, 0]])]));
    assert.ok(!lines.has('{short}'));
    const node = lines.get('{ring0}')![0]!;
    assert.ok(near(lines.get('{a}')![0]!, node) && near(lines.get('{b}')!.at(-1)!, node));
    assert.ok(sharpest(lines.get('{a}')!) < 45 && sharpest(lines.get('{b}')!) < 45);
  });

  it('keep a street whose two ends are junctions on the outer half of their road, or one of them', () => {
    const shorts = [road('{s1}', [[10, 0], [15, 0]]), road('{s2}', [[0, 10], [0, 15]])];
    const street = road('{street}', [[15, 0], [100, 20], [100, 100], [20, 100], [0, 15]]);
    const lines = linesOf(write([...ring([0, 90, 180, 270]), ...shorts, road('{a1}', [[15, 0], [150, 0]]), road('{a2}', [[0, 15], [0, 150]]), street]));
    assert.ok(!lines.has('{s1}') && !lines.has('{s2}'));
    const kept = lines.get('{street}')!;
    assert.ok(near(kept[0]!, lines.get('{ring0}')![0]!) && near(kept.at(-1)!, lines.get('{ring1}')![0]!));
    assert.ok(kept.some((p) => near(p, [100, 100])));
    const loop = linesOf(write([...ring([0, 180]), shorts[0]!, road('{loop}', [[15, 0], [60, 20], [60, 60], [20, 60], [15, 0]])]));
    const round = loop.get('{loop}')!;
    assert.ok(near(round[0]!, loop.get('{ring0}')![0]!) && near(round.at(-1)!, round[0]!) && round.some((p) => near(p, [60, 60])));
  });

  it('move only the piece at the ring of a line that is cut into rows with one id', () => {
    // as in a package joined at the border
    const file = write([...ring([0, 180]), road('{arm}', [[10, 0], [60, 0]]), road('{arm}', [[60, 0], [110, 30], [150, 30]])]);
    const pieces = roadRowsInRect(file, ['uuid'], area).filter((r) => r.uuid === '{arm}').map((r) => [...parseGpkgLines(r.geom as Uint8Array)[0]!]);
    const height3 = (e: number, n: number): number[] => [E + e, N + n, height(e, n)];
    assert.equal(pieces.length, 2);
    assert.deepEqual(pieces[1], [...height3(60, 0), ...height3(110, 30), ...height3(150, 30)]);
    assert.ok(near([pieces[0]![0]! - E, pieces[0]![1]! - N], [13.5, 0], 0.05));
    assert.deepEqual(pieces[0]!.slice(-3), height3(60, 0));
    // also where a rectangle holds one piece, and the other one moves into it
    const beside: Rect = { minE: E + 13, minN: N - 1, maxE: E + 14, maxN: N + 1 };
    assert.equal(roadRowsInRect(file, ['uuid'], beside).filter((r) => r.uuid === '{arm}').length, 1);
  });

  it('keep a road between two of them, and lengthen a path on the island', () => {
    const two = linesOf(write([...ring([0, 180], 'a'), ...ring([0, 180], 'b', [25, 0]), road('{between}', [[10, 0], [15, 0]]), road('{path}', [[-10, 0], [10, 0]], { objektart: '2m Weg' })]));
    const [from, to] = [two.get('{between}')![0]!, two.get('{between}')!.at(-1)!];
    assert.ok(near(from, two.get('{a0}')![0]!) && near(to, two.get('{b1}')![0]!));
    const path = two.get('{path}')!;
    assert.ok(near(path[0]!, two.get('{a1}')![0]!) && near(path.at(-1)!, two.get('{a0}')![0]!));
  });

  /** Whether a car gets from one line to another in the route graph. */
  const drives = (file: string, from: string, to: string): boolean => {
    const lines = readGraphLines(file, area).filter((l) => l.flags & NAV_FLAG.car);
    const key = (p: readonly number[], end: boolean): string => (end ? p.slice(-3, -1) : p.slice(0, 2)).map((v) => Math.round(v * 20)).join();
    const reached = new Set(lines.filter((l) => l.id === from).flatMap((l) => [key(l.points, true), ...(l.flags & NAV_FLAG.oneway ? [] : [key(l.points, false)])]));
    for (let size = 0; size !== reached.size; ) {
      size = reached.size;
      for (const l of lines) {
        if (reached.has(key(l.points, false))) reached.add(key(l.points, true));
        if (!(l.flags & NAV_FLAG.oneway) && reached.has(key(l.points, true))) reached.add(key(l.points, false));
      }
    }
    return lines.some((l) => l.id === to && (reached.has(key(l.points, false)) || (!(l.flags & NAV_FLAG.oneway) && reached.has(key(l.points, true)))));
  };

  it('do not let a route enter through an exit that lies within their road', () => {
    const out = { richtungsgetrennt: 'Wahr' };
    const others = [road('{street}', [[15, 0], [100, 0]]), road('{west}', [[-10, 0], [-100, 0]])];
    const exit = write([...ring([0, 180]), road('{exit}', [[10, 0], [15, 0]], out), ...others]);
    assert.ok(!linesOf(exit).has('{exit}'), 'not drawn');
    assert.ok(drives(exit, '{west}', '{street}') && !drives(exit, '{street}', '{west}'));
    for (const l of readGraphLines(exit, area)) assert.ok(sharpest(Array.from({ length: l.points.length / 3 }, (_, i): Pt => [l.points[3 * i]!, l.points[3 * i + 1]!])) < 45, l.id);
    // the other way round, for a path that cars cannot use, and where the arms let everybody through
    const entry = write([...ring([0, 180]), road('{entry}', [[15, 0], [10, 0]], out), ...others]);
    assert.ok(!drives(entry, '{west}', '{street}') && drives(entry, '{street}', '{west}'));
    const path = write([...ring([0, 180]), road('{path}', [[10, 0], [15, 0]], { objektart: '2m Weg' }), ...others]);
    assert.ok(!drives(path, '{west}', '{street}') && !drives(path, '{street}', '{west}'));
    const both = write([...ring([10, 180, 350]), road('{in}', [[12.5, 0], onCircle(-10, 10)], out), road('{out}', [onCircle(10, 10), [12.5, 0]], out), road('{street}', [[12.5, 0], [100, 0]]), others[1]!]);
    assert.ok(drives(both, '{west}', '{street}') && drives(both, '{street}', '{west}'));
    assert.ok(readGraphLines(both, area).every((l) => l.id !== '{in}' && l.id !== '{out}'));
  });

  it('stay connected in the route graph where nothing is left to draw between two of them', () => {
    const file = write([...ring([0, 180], 'a'), ...ring([0, 180], 'b', [27.2, 0]), road('{between}', [[10, 0], [17.2, 0]]), road('{west}', [[-10, 0], [-100, 0]]), road('{east}', [[37.2, 0], [120, 0]])]);
    assert.ok(!linesOf(file).has('{between}'));
    assert.ok(drives(file, '{west}', '{east}') && drives(file, '{east}', '{west}'));
  });

  it('are found from every rectangle, however far the node of a wide ring moves', () => {
    // a wide road along the ring takes its node 19 m north, and the narrow one that runs east from there with it
    const big = [0, 120, 240].map((from, i) => road(`{ring${i}}`, Array.from({ length: 13 }, (_, k) => onCircle(from + k * 10, 50)), { kreisel: 'Wahr', richtungsgetrennt: 'Wahr' }));
    const file = write([...big, road('{wide}', [[50, 0], [50.3, 40], [52, 100], [60, 180]], { objektart: '10m Strasse' }), road('{narrow}', [[50, 0], [190, 0]], { objektart: '4m Strasse' })]);
    const whole = linesOf(file).get('{narrow}')!;
    const top = Math.max(...whole.map(([, n]) => n));
    assert.ok(top > 17, `${top}`);
    assert.deepEqual(linesOf(file, { minE: E, minN: N + top - 1, maxE: E + 200, maxN: N + 100 }).get('{narrow}'), whole);
  });

  it('are drawn with one width, that of most of the ring, also where a piece has another class', () => {
    const file = write([...ring([0, 60]).map((f, i) => (i ? f : { ...f, objektart: '10m Strasse' })), road('{east}', [[10, 0], [120, 0]])]);
    const lines = readRoads(file, area, { tunnels: true }).lines;
    assert.deepEqual(lines.filter((l) => l.markings === 'none').map((l) => l.width), [7, 7]);
    assert.deepEqual(lines.map((l) => l.classWidth ?? l.width).sort((a, b) => a - b), [7, 7, 11]);
  });

  it('are found from every rectangle: a line that moves into it, and the same line on both sides of an edge', () => {
    const file = write(cross);
    const whole = linesOf(file);
    // between the line of swissTLM3D (10 m) and the moved one (13.5 m)
    const beside: Rect = { minE: E + 12.5, minN: N - 3, maxE: E + 60, maxN: N + 60 };
    const part = linesOf(file, beside);
    for (const id of ['{ring0}', '{ring3}', '{east}']) assert.deepEqual(part.get(id), whole.get(id), id);
    assert.ok(!part.has('{ring1}'));
  });

  it('leave all other lines as they are, and rings that do not close or come from OpenStreetMap', () => {
    const same = (features: RoadFeature[]): void => {
      const file = write(features);
      assert.deepEqual(roadRowsInRect(file, ['uuid', 'objektart'], area), featuresInRect(file, 'tlm_strassen_strasse', ['uuid', 'objektart'], area));
    };
    same(cross.slice(1));
    const open = cross.map((f, i) => ({ ...f, uuid: `w${i + 1}` }));
    same(open);
    assert.equal(hasMovedRings(write(open)), false);
    assert.equal(hasMovedRings(write(cross)), true);
    const far = road('{far}', [[50, 100], [150, 100]]);
    const file = write([...cross, far]);
    assert.deepEqual(roadRowsInRect(file, ['uuid'], area).at(-1), featuresInRect(file, 'tlm_strassen_strasse', ['uuid'], area).at(-1));
  });
});
