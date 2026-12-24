/** Parks and playgrounds on the drawn map of a fictional village: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pointInPolygon } from '../../house/geometry.ts';
import { pieceArea, piecesMeet, stripOf, type Piece } from '../../lib/convex.ts';
import type { MappedPlayground, MappedPlayItem } from '../../osm-additions/format.ts';
import type { NetLine } from '../road-network.ts';
import { FIXTURE_CENTRE } from '../test-helpers.ts';
import { PLAY_SIZES, type MapObject } from './objects-format.ts';
import { parksLine, placeParks, type ParkSources } from './park-objects.ts';

const { e: E, n: N } = FIXTURE_CENTRE;
type XY = readonly [number, number];
const block = (x0: number, y0: number, x1: number, y1: number): [number, number][] => ([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] as XY[]).map(([x, y]) => [E + x, N + y]);
const line = (points: XY[], hw: number): NetLine => ({ pts: points.map(([x, y]) => [E + x, N + y, 0]), hw, tunnel: false, carried: false }) as unknown as NetLine;
const playground = (ring: [number, number][], more: Partial<MappedPlayground> = {}): MappedPlayground => ({ osm: 'w1', surface: null, items: 0, polygons: [[ring]], ...more });
const item = (x: number, y: number, more: Partial<MappedPlayItem> = {}): MappedPlayItem => ({ osm: 'n1', item: 'slide', e: E + x, n: N + y, direction: 0, length: null, width: null, seats: null, ...more });
const place = (more: Partial<ParkSources> = {}) => placeParks({ rect: { minE: E - 300, minN: N - 300, maxE: E + 300, maxN: N + 300 }, origin: { e0: E, n0: N }, paths: [], beds: [], playgrounds: [], items: [], lines: [], buildings: [], water: [], streams: [], courts: [], standing: [], ...more });

const items = (all: readonly MapObject[]): MapObject[] => all.filter((o) => o.kind === 'play-item');
/** The pieces of ground of a surface, x east and y north. */
const ground = (all: readonly MapObject[], surface?: string): Piece[] =>
  all.flatMap((o) => (o.grounds ?? []).filter((g) => !surface || g.surface === surface).flatMap((g) => g.pieces.map((p) => Array.from({ length: p.length / 2 }, (_, i): [number, number] => [o.x + p[2 * i]!, -(o.z + p[2 * i + 1]!)]))));
const size = (pieces: readonly Piece[]): number => Math.round(pieces.reduce((s, p) => s + pieceArea(p), 0));

test('a playground without items gets a few usual ones, the same every time, and none that stands out', () => {
  const small = place({ playgrounds: [playground(block(0, 0, 14, 12))] });
  assert.equal(items(small.objects).length, 2);
  assert.deepEqual(small.objects, place({ playgrounds: [playground(block(0, 0, 14, 12))] }).objects);
  const kinds = new Set<string>();
  for (let k = 1; k < 40; k++) {
    const { objects } = place({ playgrounds: [playground(block(0, 0, 40, 30), { osm: `w${k}` })] });
    const list = items(objects);
    assert.ok(list.length <= 4 && list.every((o) => o.osm === undefined && o.x > 0 && o.x < 40 && o.z < 0 && o.z > -30), `w${k}`);
    for (const o of list) kinds.add(o.item!);
  }
  assert.deepEqual([...kinds].sort(), ['sandpit', 'slide', 'spring-rider', 'swing']);
});

test('made-up items stand with their whole size in the mapped area, and on no path or road of it', () => {
  const ring = ([[0, 0], [38, 6], [30, 34], [16, 22], [2, 30], [0, 0]] as XY[]).map(([x, y]): [number, number] => [E + x, N + y]);
  const path = { osm: 'w5', surface: null, width: 1.8, line: [[E - 5, N + 12], [E + 45, N + 20]] as [number, number][] };
  const road = line([[20, -10], [22, 50]], 1.5);
  const strip = ([a, b]: readonly (readonly number[])[], half: number) => stripOf([a![0]!, a![1]!], [b![0]!, b![1]!], half);
  let n = 0;
  for (let k = 1; k <= 60; k++)
    for (const o of items(place({ playgrounds: [playground(ring, { osm: `w${k}` })], paths: [path], lines: [road] }).objects)) {
      const [w, l] = [o.width ?? PLAY_SIZES[o.item!][0], o.length ?? PLAY_SIZES[o.item!][1]];
      const [s, c] = [Math.sin(o.heading!), Math.cos(o.heading!)];
      const foot = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]): [number, number] => [E + o.x + (c * a * w) / 2 + (s * b * l) / 2, N - o.z - (s * a * w) / 2 + (c * b * l) / 2]);
      assert.ok(foot.every((p) => pointInPolygon(p, ring)), `w${k}: ${o.item} sticks out`);
      assert.ok(!piecesMeet(foot, strip(path.line, 0.9)) && !piecesMeet(foot, strip(road.pts, 1.5)), `w${k}: ${o.item} on a path`);
      n++;
    }
  assert.ok(n > 100, `${n}`);
});

test('one with items gets no others, also when nobody draws those that it has', () => {
  assert.deepEqual(items(place({ playgrounds: [playground(block(0, 0, 14, 12), { items: 1 })] }).objects), []);
  const { objects, counts } = place({ playgrounds: [playground(block(0, 0, 14, 12), { items: 1 })], items: [item(5, 5)] });
  assert.deepEqual([items(objects).map((o) => [o.osm, o.item, o.x, o.z, o.heading]), counts.guessed], [[['n1', 'slide', 5, -5, 0]], 0]);
});

test('a small playground is soft all over, a large one is a lawn with soft ground under its items, and a tag wins', () => {
  assert.equal(size(ground(place({ playgrounds: [playground(block(0, 0, 14, 12), { items: 1 })] }).objects, 'chips')), 14 * 12);
  const large = (surface: string | null) => place({ playgrounds: [playground(block(0, 0, 40, 40), { items: 1, surface })], items: [item(20, 20)] }).objects;
  const patch = size(ground(large(null), 'chips'));
  assert.ok(patch > 10 && patch < 30, `${patch}`);
  assert.equal(size(ground(large('tartan'), 'rubber')), 1600);
  assert.deepEqual(ground(large('grass')), []);
  assert.equal(large(null).find((o) => o.grounds)!.grounds![0]!.guessed, true);
  assert.equal(large('tartan').find((o) => o.grounds)!.grounds![0]!.guessed, undefined);
});

test('no ground lies on a road, on water or in a building, and none on other ground', () => {
  const area = playground(block(0, 0, 20, 10), { surface: 'sand', items: 1 });
  const { objects } = place({ playgrounds: [area], lines: [line([[10, -20], [10, 30]], 1.7)], buildings: [[block(16, 0, 20, 10)]], water: [[block(0, 0, 3, 10)]], paths: [{ osm: 'w5', surface: 'asphalt', width: 1, line: [[E - 5, N + 5], [E + 25, N + 5]] }] });
  const sand = ground(objects, 'sand');
  // 20 m less 4 m of road with its edges, 4 m of the house and 3 m of water; the path takes 1 m across
  assert.equal(size(sand), 81);
  for (const p of [...sand, ...ground(objects, 'asphalt')]) for (const [x] of p) assert.ok((x <= 8.01 || x >= 11.99) && (x <= 3.01 ? x <= 0.01 || x >= 2.99 : true), `${x}`);
  // the path goes through all the same
  assert.ok(ground(objects, 'asphalt').some((p) => p.some(([x]) => x > 3.5 && x < 8.1)));
});

test('an item on a road or a path moves a little beside it, or is left out', () => {
  const beside = place({ items: [item(1.5, 0)], lines: [line([[0, -20], [0, 20]], 1)] });
  const [moved] = items(beside.objects);
  assert.ok(moved!.x > 1.6 && Math.hypot(moved!.x - 1.5, moved!.z) <= 3, `${moved!.x}`);
  const path = { osm: 'w5', surface: null, width: 2, line: [[E, N - 20], [E, N + 20]] as [number, number][] };
  assert.ok(Math.abs(items(place({ items: [item(0.5, 0)], paths: [path] }).objects)[0]!.x) >= 1.3);
  const { objects, counts } = place({ items: [item(0, 0), item(50, 0, { osm: 'n2' }), item(100, 0, { osm: 'n3' })], lines: [line([[0, -20], [0, 20]], 6)], buildings: [[block(40, -10, 60, 10)]], water: [[block(90, -10, 110, 10)]] });
  assert.deepEqual([items(objects), counts.left], [[], { 'on-road': 1, 'in-building': 1, 'in-water': 1 }]);
});

test('made-up items keep off trees, benches, pitches and flower beds', () => {
  const ring = block(0, 0, 12, 12);
  // a bench every 2 m leaves no room
  const standing = Array.from({ length: 49 }, (_, i): XY => [E + (i % 7) * 2, N + Math.floor(i / 7) * 2]);
  assert.deepEqual(items(place({ playgrounds: [playground(ring)], standing }).objects), []);
  assert.deepEqual(items(place({ playgrounds: [playground(ring)], courts: [[ring]] }).objects), []);
  assert.deepEqual(items(place({ playgrounds: [playground(ring)], beds: [{ osm: 'w9', polygons: [[ring]] }] }).objects), []);
});

test('a point is a small round of soft ground, but not in a street', () => {
  const point = { osm: 'n7', surface: null, items: 0, polygons: [], at: [E, N] as XY };
  const { objects } = place({ playgrounds: [point] });
  assert.ok(size(ground(objects)) > 55 && size(ground(objects)) < 64 && items(objects).length === 1);
  assert.deepEqual(place({ playgrounds: [point], lines: [line([[0, -20], [0, 20]], 3)] }).objects, []);
});

test('two tiles have each thing once', () => {
  const all: Partial<ParkSources> = { playgrounds: [playground(block(-10, 0, 10, 12)), playground(block(-40, 40, 30, 70), { osm: 'w2' })], items: [item(0.1, -30)], paths: [{ osm: 'w5', surface: null, width: 2, line: [[E - 90, N - 60], [E + 90, N - 50]] }], beds: [{ osm: 'w9', polygons: [[block(-3, 100, 4, 104)]] }] };
  const whole = place(all);
  const [west, east] = [{ minE: E - 300, maxE: E }, { minE: E, maxE: E + 300 }].map((r) => place({ ...all, rect: { ...r, minN: N - 300, maxN: N + 300 } }));
  const both = [...west!.objects, ...east!.objects];
  const key = (o: MapObject): string => JSON.stringify([o.kind, o.item, o.x, o.z, o.heading]);
  const things = (list: readonly MapObject[]): string[] => list.filter((o) => o.kind !== 'park-ground').map(key).sort();
  assert.deepEqual(things(both), things(whole.objects));
  assert.equal(size(ground(both)), size(ground(whole.objects)));
  assert.match(parksLine([west!.counts, east!.counts])!, /1 flower beds, .* 1 pieces of equipment as mapped/);
});
