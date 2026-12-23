/** Rail paths from synthetic lines (fictional places): joining, heights, stations, the cut at the edge of an area. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRails, joinLines, type RailLine, type RailSource } from './rails.ts';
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

  it('gives no file without a railway', () => assert.equal(buildRails(source([]), area, origin), undefined));
});
