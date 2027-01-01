import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Mesh } from '../house/mesh.ts';
import { buildingNode } from './buildings.ts';
import { parseMember, type CityBuilding } from './citygml.ts';
import { DEPTH, EAVES, openParts, openRoofSupport, postsOf, type OpenRoofSources, type Way } from './open-roofs.ts';
import { boxBuilding } from './test-helpers.ts';

// fictional buildings near E 2'600'000 / N 1'200'000, on flat ground
const [E, N, H] = [2600000, 1200000, 400];
const origin = { e0: E, n0: N };
const ground = (): number => H;
type Box = [number, number, number, number];
/** A flat or sloped face over a box, from the height `w` at its west side to `e` at its east side. */
const face = ([e0, n0, e1, n1]: Box, w: number, e = w): number[][] => [[E + e0, N + n0, H + w, E + e1, N + n0, H + e, E + e1, N + n1, H + e], [E + e0, N + n0, H + w, E + e1, N + n1, H + e, E + e0, N + n1, H + w]];
const roofOnly = (id: string, box: Box, w: number, e = w): CityBuilding => ({ id, egids: [], surfaces: [{ type: 'roof', polygons: face(box, w, e).map((t) => [t]) }] });
/** A house with walls and a floor, and a roof of its own size or another. */
function house(id: string, [e0, n0, e1, n1]: Box, high: number, roof: Box = [e0, n0, e1, n1]): CityBuilding {
  const b = parseMember(boxBuilding(id, E + e0, N + n0, E + e1, N + n1, H, H + high))!;
  return { ...b, surfaces: [...b.surfaces.filter((s) => s.type !== 'roof'), { type: 'roof', polygons: face(roof, high).map((t) => [t]) }] };
}
const outline = ([e0, n0, e1, n1]: Box): [number, number][][] => [[[E + e0, N + n0], [E + e1, N + n0], [E + e1, N + n1], [E + e0, N + n1], [E + e0, N + n0]]];
const way = (points: [number, number][], width: number, more: Partial<Way> & { h?: number } = {}): Way => ({ points: points.flatMap(([e, n]) => [E + e, N + n, H + (more.h ?? 0)]), width, carried: more.carried ?? false });
const nothing: OpenRoofSources = { outlines: [], ways: [], water: [] };
/** The posts of all parts, from the corner of the data. */
const at = (b: CityBuilding, { near = [], open = [], ways = [] }: { near?: CityBuilding[]; open?: Box[]; ways?: Way[] } = {}) =>
  openParts(b, near, open.map(outline)).map((p) => { const r = postsOf(p, ways); return { rule: r.rule, at: r.at.map(([e, n]): [number, number] => [e - E, n - N]) }; });
/** The heights (lowest, highest) of a mesh over the ground beside a place. */
function column(mesh: Mesh, [e, n]: [number, number]): [number, number] {
  const ys: number[] = [];
  for (let i = 0; i < mesh.positions.length; i += 3) if (Math.abs(Math.abs(mesh.positions[i]! - e) - 0.2) < 1e-6 && Math.abs(Math.abs(mesh.positions[i + 2]! + n) - 0.2) < 1e-6) ys.push(mesh.positions[i + 1]! - H);
  return [Math.min(...ys), Math.max(...ys)];
}

test('a free roof stands on posts from the ground up into the roof, with an edge and an underside', () => {
  const b = roofOnly('free', [0, 0, 12, 8], 3, 5);
  const [part, ...more] = at(b);
  assert.equal(more.length, 0);
  assert.equal(part!.rule, 'free');
  for (const c of [[0.5, 0.5], [11.5, 0.5], [11.5, 7.5], [0.5, 7.5]]) assert.ok(part!.at.some((p) => Math.hypot(p[0] - c[0]!, p[1] - c[1]!) < 0.4), `a post at the corner ${c}`);
  const mesh = openRoofSupport(b, [b], nothing, ground, origin)!;
  for (const p of part!.at) {
    const [foot, top] = column(mesh, p);
    const roof = 3 + p[0] / 6;
    assert.ok(foot < 0, 'the foot is in the ground');
    assert.ok(top > roof - DEPTH && top < roof + 0.05, `${top} ends in the roof at ${roof}`);
  }
  // seen from below: the whole roof, 0.2 m lower; the edge all round
  let [under, edge] = [0, 0];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b2, c] = [0, 1, 2].map((k) => { const i = mesh.indices[t + k]! * 3; return [mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!]; }) as [number[], number[], number[]];
    const ny = mesh.normals[mesh.indices[t]! * 3 + 1]!;
    if (ny < -0.5) under += Math.abs((b2[0]! - a[0]!) * (c[2]! - a[2]!) - (c[0]! - a[0]!) * (b2[2]! - a[2]!)) / 2;
    else if (Math.max(a[1]!, b2[1]!, c[1]!) - Math.min(a[1]!, b2[1]!, c[1]!) < 2.5 && Math.min(a[1]!, b2[1]!, c[1]!) > H + 2) edge++;
  }
  assert.ok(Math.abs(under - 96) < 1e-6, `${under}`);
  assert.equal(edge, 8);
});

test('the sides of the posts and the edge face outwards', () => {
  const mesh = openRoofSupport(roofOnly('free', [0, 0, 5, 5], 3), [], nothing, ground, origin)!;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const p = [0, 1, 2].map((k) => mesh.positions.slice(mesh.indices[t + k]! * 3, mesh.indices[t + k]! * 3 + 3));
    const n = mesh.normals.slice(mesh.indices[t]! * 3, mesh.indices[t]! * 3 + 3);
    if (n[1]! < -0.5) continue;
    // (an edge: its middle is the roof's; a post: its own)
    const middle = p.every((q) => q[1]! > H + 2.7) ? [2.5, -2.5] : [0, 2].map((k) => [0.5, 4.5].map((v) => (k ? -v : v)).sort((a, b) => Math.abs(a - p[0]![k]!) - Math.abs(b - p[0]![k]!))[0]!);
    assert.ok((p[0]![0]! - middle[0]!) * n[0]! + (p[0]![2]! - middle[1]!) * n[2]! > 0);
  }
});

test('a roof on the side of a house has posts on its free sides only', () => {
  const roof: Box = [-0.5, -0.5, 13.5, 10.5];
  const b = house('lean-to', [0, 0, 10, 10], 4, roof);
  // 3.5 m: open where swissTLM3D says so, else wide eaves
  assert.deepEqual(at(b), []);
  const [part, ...more] = at(b, { open: [[10, -0.5, 13.5, 10.5]] });
  assert.equal(more.length, 0);
  assert.ok(part!.at.length >= 2, `${part!.at.length}`);
  for (const [e, n] of part!.at) assert.ok(e > 11.5 && e < 13.5 && n > -0.5 && n < 10.5, `${e}, ${n}`);
  // far enough out it is open without an outline
  const far = at(house('far', [0, 0, 10, 10], 4, [0, 0, 15, 10]));
  assert.equal(far.length, 1);
  assert.ok(far[0]!.at.every(([e]) => e > 11.5));
  // the same with the roof as a building of its own beside the house
  const beside = at(roofOnly('beside', [10, 0, 14.5, 10], 3.8), { near: [house('by', [0, 0, 10, 10], 4)] });
  assert.ok(beside[0]!.at.length >= 2 && beside[0]!.at.every(([e]) => e > 11.5));
});

test('normal houses stay as they are: without eaves, with eaves, over an outline of an open building beside it', () => {
  for (const eaves of [0, 0.6, 1.2, EAVES - 0.3]) {
    const b = house('home', [0, 0, 12, 9], 6, [-eaves, -eaves, 12 + eaves, 9 + eaves]);
    const before = JSON.stringify(buildingNode(b, origin));
    assert.equal(openRoofSupport(b, [b], { ...nothing, outlines: [{ polygon: outline([-3, -3, 15, 12]), rect: { minE: E - 3, minN: N - 3, maxE: E + 15, maxN: N + 12 } }] }, ground, origin), undefined, `${eaves}`);
    assert.equal(JSON.stringify(buildingNode(b, origin)), before);
  }
});

test('a source with walls but no floors says nothing about open roofs', () => {
  const b = house('import', [0, 0, 10, 10], 4, [0, 0, 20, 10]);
  assert.deepEqual(at({ ...b, surfaces: b.surfaces.filter((s) => s.type !== 'ground') }), []);
  // a roof beside such a house still sees it
  const walls = { ...house('by', [0, 0, 10, 10], 4), surfaces: house('by', [0, 0, 10, 10], 4).surfaces.filter((s) => s.type !== 'ground') };
  assert.ok(at(roofOnly('r', [8, 0, 18, 10], 4.2), { near: [walls] })[0]!.at.every(([e]) => e > 11.5));
});

test('a roof over another building is not open there', () => {
  const below = house('below', [0, 0, 10, 10], 3);
  assert.deepEqual(at(roofOnly('on', [0, 0, 10, 10], 5), { near: [below] }), []);
  // it is too low to hold the rest: posts close to it too, but none in it
  const [part] = at(roofOnly('over', [5, 0, 16, 10], 6), { near: [below] });
  assert.ok(part!.at.every(([e]) => e > 10) && part!.at.some(([e]) => e < 11.5));
});

test('no post stands on a road, a path or a railway, but under a bridge', () => {
  const b = roofOnly('yard', [0, 0, 24, 14], 5);
  const ways = [way([[-20, 7], [40, 7]], 6), way([[3, -20], [3, 40]], 2)];
  const [part] = at(b, { ways });
  assert.equal(part!.rule, 'free');
  assert.ok(part!.at.length >= 4);
  for (const [e, n] of part!.at) assert.ok(Math.abs(n - 7) > 3.5 && Math.abs(e - 3) > 1.5, `${e}, ${n}`);
  // the outer side of a sharp bend belongs to the road too
  const bend: [number, number][] = [[-20, 2], [20, 2], [20, 40]];
  for (const [e, n] of at(b, { ways: [way(bend, 5)] })[0]!.at) assert.ok(Math.hypot(e - 20, n - 2) > 2.5, `${e}, ${n}`);
  const all = at(b)[0]!.at;
  assert.deepEqual(at(b, { ways: [way([[-20, 7], [40, 7]], 20, { carried: true, h: 12 })] })[0]!.at, all, 'a bridge over the roof');
  assert.notDeepEqual(at(b, { ways: [way([[-20, 7], [40, 7]], 10, { carried: true, h: 1 })] })[0]!.at, all, 'a bridge under the roof');
});

test('a roof without room for posts still has something below it', () => {
  // beside the road there is 0.5 m: too little for the usual distance
  const narrow = roofOnly('narrow', [0, 0, 12, 8], 5);
  assert.equal(at(narrow, { ways: [way([[-20, 4], [40, 4]], 6.4)] })[0]!.rule, 'near');
  // only a corner is free
  const corner = at(narrow, { ways: [way([[-20, 4.5], [40, 4.5]], 8.2)] })[0]!;
  assert.deepEqual([corner.rule, corner.at.length], ['one', 1]);
  assert.ok(corner.at[0]![1] < 0.4);
  // the road is under all of it
  const covered = at(narrow, { ways: [way([[-20, 4], [40, 4]], 12)] })[0]!;
  assert.ok(covered.rule === 'on' && covered.at.length >= 4);
  // and a house holds it
  const held = at(roofOnly('held', [10, 0, 16, 10], 3.8), { near: [house('by', [0, 0, 10, 10], 4)], ways: [way([[13, -20], [13, 40]], 8)] })[0]!;
  assert.deepEqual(held, { rule: 'house', at: [] });
});

test('a very small roof has one post, a low one short posts, and one on the ground none', () => {
  const small = at(roofOnly('small', [0, 0, 0.9, 0.9], 2.4));
  assert.deepEqual(small.map((p) => p.at.length), [1]);
  assert.ok(small[0]!.at[0]!.every((v) => v > 0.1 && v < 0.8));
  const low = roofOnly('low', [0, 0, 5, 4], 0.7);
  const mesh = openRoofSupport(low, [], nothing, ground, origin)!;
  for (const p of at(low)[0]!.at) assert.ok(column(mesh, p)[0] < 0 && column(mesh, p)[1] > 0.5);
  const flat = openRoofSupport(roofOnly('flat', [0, 0, 5, 4], 0.1), [], nothing, ground, origin)!;
  assert.ok(flat.bounds().min[1] > H - DEPTH, 'no post');
  // without heights there are no posts either
  assert.ok(openRoofSupport(low, [], nothing, () => Number.NaN, origin)!.positions.every(Number.isFinite));
});
