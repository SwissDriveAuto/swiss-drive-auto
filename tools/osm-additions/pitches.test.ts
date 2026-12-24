/** Sports pitches of a fictional village: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../lib/geometry.ts';
import { FIXTURE_CENTRE } from '../map/test-helpers.ts';
import { LocalMap } from '../osm-import/features.ts';
import type { OsmExtract, Tags } from '../osm-import/pbf.ts';
import { pitchesOf, pitchFencesOf } from './pitches.ts';

type XY = readonly [number, number];
const { e: E, n: N } = FIXTURE_CENTRE;
const RECT = { minE: E - 200, minN: N - 200, maxE: E + 200, maxN: N + 200 };
const block = (x0: number, y0: number, x1: number, y1: number): XY[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const ring = (points: readonly XY[]): Polygon => [[...points, points[0]!].map(([x, y]): [number, number] => [E + x, N + y])];

/** An extract whose degrees are LV95 metres already. */
function osm(list: readonly { id: number; points: readonly XY[]; tags: Tags }[]): LocalMap {
  const extract: OsmExtract = {
    positions: new Map(list.flatMap(({ id, points }) => points.map(([x, y], i) => [id * 100 + i, [E + x, N + y] as [number, number]] as const))),
    nodes: [],
    ways: new Map(list.map(({ id, points, tags }) => [id, { id, refs: [...points.keys(), 0].map((i) => id * 100 + i), tags: { leisure: 'pitch', ...tags } }])),
    relations: [],
  };
  return new LocalMap(extract, { fromWgs84: ({ lon, lat }: { lon: number; lat: number }) => ({ e: lon, n: lat }) } as unknown as ConstructorParameters<typeof LocalMap>[1]);
}
const sizeOf = (r: readonly (readonly [number, number])[]): number[] => [0, 1].map((i) => Math.round(Math.max(...r.map((p) => p[i]!)) - Math.min(...r.map((p) => p[i]!))));
const brief = (map: LocalMap, tlm: Polygon[]) => pitchesOf(map, tlm, RECT).map((p) => [p.osm, p.sports, p.surface, p.shape, sizeOf(p.ring)]);

test('a pitch takes the lines of swissTLM3D where they are the same place, else its own shape', () => {
  const map = osm([
    { id: 1, points: block(0, 0, 106, 70), tags: { sport: 'soccer', surface: 'grass' } },
    { id: 2, points: block(-100, 0, -60, 25), tags: { sport: 'soccer' } },
    // a meadow with a small pitch in it is another place than the pitch
    { id: 3, points: block(-150, -150, -50, -50), tags: { sport: 'soccer' } },
  ]);
  const tlm = [ring(block(3, 3, 103, 67)), ring(block(-120, -100, -80, -80)), ring(block(150, 150, 170, 170))];
  assert.deepEqual(brief(map, tlm), [['w1', ['soccer'], 'grass', 'lines', [100, 64]], ['w2', ['soccer'], null, 'area', [40, 25]], ['w3', ['soccer'], null, 'area', [100, 100]]]);
  // open data without these shapes
  assert.deepEqual(brief(map, []).map((p) => p[3]), ['area', 'area', 'area']);
});

test('two pitches in one shape are one place with all their sports', () => {
  const map = osm([
    { id: 5, points: block(0, 0, 40, 20), tags: { sport: 'basketball; multi' } },
    { id: 4, points: block(1, 1, 40, 20), tags: { sport: 'soccer;basketball' } },
    { id: 6, points: block(1, 1, 41, 21), tags: { surface: 'asphalt' } },
  ]);
  assert.deepEqual(brief(map, [ring(block(0, 0, 40, 20))]), [['w4', ['soccer', 'basketball', 'multi'], 'asphalt', 'lines', [40, 20]]]);
});

test('not indoors, on a roof, on another floor or far away', () => {
  const tags: Tags[] = [{ indoor: 'yes' }, { building: 'yes' }, { layer: '1' }, { level: '2' }, { layer: '-1' }, { location: 'roof' }, { leisure: 'track' }, {}];
  assert.deepEqual(brief(osm([...tags.map((t, i) => ({ id: i + 1, points: block(i * 20, 0, i * 20 + 18, 30), tags: { sport: 'soccer', ...t } })), { id: 20, points: block(360, 0, 390, 20), tags: {} }]), []).map((p) => p[0]), ['w8']);
});

test('the baskets as tagged; two halves of a court count together', () => {
  const map = osm([
    { id: 1, points: block(0, 0, 28, 15), tags: { sport: 'basketball', hoops: '1' } },
    { id: 2, points: block(1, 0, 28, 15), tags: { sport: 'basketball', hoops: '1' } },
    { id: 3, points: block(50, 0, 78, 15), tags: { sport: 'basketball', hoops: 'yes' } },
  ]);
  assert.deepEqual(pitchesOf(map, [ring(block(0, 0, 28, 15))], RECT).map((p) => p.hoops), [2, null]);
});

test('fences only where they are mapped: along a court, or as its edge', () => {
  const fences = (...list: Parameters<typeof osm>[0][number][]) => pitchFencesOf(osm(list), RECT).map((f) => [f.osm, f.height]);
  const court = { id: 1, points: block(0, 0, 28, 15), tags: { sport: 'basketball' } };
  const fence = (id: number, points: XY[], tags: Tags = {}) => ({ id, points, tags: { leisure: '', barrier: 'fence', ...tags } });
  assert.deepEqual(fences(court), []);
  assert.deepEqual(fences({ ...court, tags: { sport: 'basketball', barrier: 'fence', height: '3 m' } }), [['w1', 3]]);
  assert.deepEqual(fences(court, fence(2, block(-2, -2, 30, 17)), fence(3, block(-60, -60, 60, 60)), fence(4, block(-1, -1, 29, 16), { fence_type: 'wood' })), [['w2', null]]);
  // the same one twice
  assert.deepEqual(fences(court, fence(2, block(-2, -2, 30, 17)), fence(5, block(-1.5, -1.5, 29.5, 16.5))), [['w2', null]]);
  // beside a football pitch it is a rail, unless its height says something else; other sports have none
  const football = { ...court, tags: { sport: 'soccer' } };
  assert.deepEqual([fences(football, fence(2, block(-2, -2, 30, 17))), fences(football, fence(2, block(-2, -2, 30, 17), { height: '5' })), fences({ ...court, tags: { sport: 'equestrian' } }, fence(2, block(-2, -2, 30, 17)))], [[], [['w2', 5]], []]);
});
