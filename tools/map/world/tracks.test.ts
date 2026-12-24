/** Running tracks in a fictional village: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../../lib/geometry.ts';
import type { MappedTrack } from '../../osm-additions/format.ts';
import type { NetLine } from '../road-network.ts';
import { FIXTURE_CENTRE } from '../test-helpers.ts';
import { LANE, ovalRing, STANDARD_TRACK } from './running-track.ts';
import { ovalOf, placeTracks, tracksLine, type TrackSources } from './tracks.ts';

const { e: E, n: N } = FIXTURE_CENTRE;
type XY = readonly [number, number];
const { straight, radius } = STANDARD_TRACK;
/** An oval along a direction, degrees clockwise from north. */
const oval = (r: number, turn = 0, long: number = straight): [number, number][] => {
  const a = (turn * Math.PI) / 180;
  return ovalRing(long, r).map(([x, z]) => [E + x * Math.cos(a) - z * Math.sin(a), N - z * Math.cos(a) - x * Math.sin(a)]);
};
const block = (x0: number, y0: number, x1: number, y1: number): [number, number][] => ([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] as XY[]).map(([x, y]) => [E + x, N + y]);
const track = (polygon: Polygon, more: Partial<MappedTrack> = {}): MappedTrack => ({ osm: 'w1', shape: 'area', surface: 'tartan', lanes: null, width: null, polygon, ...more });
const place = (tracks: MappedTrack[], more: Partial<TrackSources> = {}) => placeTracks({ rect: { minE: E - 300, minN: N - 300, maxE: E + 300, maxN: N + 300 }, origin: { e0: E, n0: N }, tracks, lines: [], buildings: [], ...more });

test('a ring keeps its mapped ground, and its lanes follow its two straights and half circles', () => {
  const outer = radius + 6 * LANE;
  const { objects: [o], counts } = place([track([oval(outer, 30), block(-30, -40, 30, 40)])]);
  assert.deepEqual([o!.kind, o!.round, o!.lanes, o!.surface, o!.paths!.length, o!.guessed], ['running-track', true, 6, 'tartan', 2, undefined]);
  assert.ok(Math.abs(o!.length! - (straight + 2 * outer)) < 0.5 && Math.abs(o!.width! - 2 * outer) < 0.5, `${o!.length} × ${o!.width}`);
  assert.ok(Math.abs(o!.heading! - Math.PI / 6) < 0.01 && Math.hypot(o!.x, o!.z) < 0.5);
  assert.equal(tracksLine([counts]), 'objects: 1 round running tracks, 0 straight ones, 0 without lanes');
  // the tag wins
  assert.equal(place([track([oval(outer), oval(radius)], { lanes: 5 })]).objects[0]!.lanes, 5);
});

test('the start of the sprint may stick out of the ring', () => {
  const r = radius + 6 * LANE;
  const ring = oval(r);
  const at = ring.findIndex(([e, n]) => e > E && Math.abs(n - N - straight / 2) < 1);
  const far: [number, number][] = [[E + r, N + straight / 2 + 20], [E + r - 6, N + straight / 2 + 20], [E + r - 6, N + straight / 2 + 12]];
  assert.ok(at >= 0);
  const o = ovalOf([...ring.slice(0, at + 1), ...(ring[at + 1]![1] > ring[at]![1] ? far : []), ...ring.slice(at + 1)])!;
  assert.ok(Math.abs(o.r - r) < 0.5 && Math.abs(o.straight - straight) < 2, JSON.stringify(o));
});

test('a closed line along the lanes: the length of a standard track tells which one', () => {
  // 30 cm from the inner edge, and in the middle of six lanes
  for (const r of [radius + 0.3, radius + 3 * LANE]) {
    const [o] = place([track([oval(r)], { shape: 'line', lanes: 6 })]).objects;
    assert.ok(Math.abs(o!.width! / 2 - (radius + 6 * LANE)) < 0.6, `${r}: ${o!.width}`);
    assert.deepEqual([o!.lanes, o!.paths, o!.guessed], [6, undefined, undefined]);
  }
  const [small] = place([track([oval(20, 0, 50)], { shape: 'line' })]).objects;
  assert.deepEqual([small!.lanes, small!.guessed, Math.round(small!.width!)], [4, ['width'], 45]);
});

test('a straight strip has the lanes that fit on it, and a bent one is only its ground', () => {
  const [o] = place([track([block(0, 0, 5, 110)], { surface: null })]).objects;
  assert.deepEqual([o!.heading, o!.length, o!.width, o!.lanes, o!.round, o!.paths, o!.guessed], [0, 110, 5, 4, undefined, undefined, ['surface']]);
  assert.equal(place([track([block(0, 0, 5, 110)], { lanes: 3 })]).objects[0]!.lanes, 3);
  assert.equal(place([track([block(0, 0, 3, 9)], { surface: 'sand' })]).objects[0]!.lanes, undefined);
  const bent = ([[0, 0], [80, 0], [80, 60], [75, 60], [75, 5], [0, 5], [0, 0]] as XY[]).map(([x, y]): [number, number] => [E + x, N + y]);
  const [b] = place([track([bent])]).objects;
  assert.deepEqual([b!.length, b!.lanes, b!.paths![0]!.length], [undefined, undefined, 12]);
});

test('one of two on the same ground; none on a road or in a hall; a path across it does not matter', () => {
  const ring = track([oval(44), oval(radius)], { osm: 'r1' });
  const { objects, counts } = place([ring, track([block(38, -40, 43, 40)], { osm: 'w2' }), track([block(60, -40, 65, 40)], { osm: 'w3' })]);
  assert.deepEqual([objects.map((o) => o.osm), counts.left], [['r1', 'w3'], { double: 1 }]);
  const line = (points: XY[], hw: number) => ({ pts: points.map(([x, y]) => [E + x, N + y, 0]), hw, tunnel: false, carried: false }) as unknown as NetLine;
  const strip = track([block(0, 0, 5, 110)]);
  assert.deepEqual(place([strip], { lines: [line([[2, -10], [2, 120]], 2.5)] }).counts.left, { 'on-road': 1 });
  assert.equal(place([strip], { lines: [line([[-20, 50], [20, 50]], 1.5)] }).objects.length, 1);
  assert.deepEqual(place([strip], { buildings: [[block(-10, -10, 20, 130)]] }).counts.left, { 'in-building': 1 });
});
