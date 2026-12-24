/** Running tracks of a fictional village: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIXTURE_CENTRE } from '../map/test-helpers.ts';
import { ovalRing } from '../map/world/running-track.ts';
import { LocalMap } from '../osm-import/features.ts';
import type { OsmExtract, Tags } from '../osm-import/pbf.ts';
import { pitchesOf } from './pitches.ts';
import { tracksOf } from './tracks.ts';

type XY = readonly [number, number];
const { e: E, n: N } = FIXTURE_CENTRE;
const RECT = { minE: E - 200, minN: N - 200, maxE: E + 200, maxN: N + 200 };
const block = (x0: number, y0: number, x1: number, y1: number): XY[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];

/** An extract whose degrees are LV95 metres already. A way is closed when its first point is its last one. */
function osm(ways: readonly { points: readonly XY[]; tags: Tags }[], relation?: Tags): LocalMap {
  const same = (p: readonly XY[]): boolean => p[0]!.join() === p.at(-1)!.join();
  const extract: OsmExtract = {
    positions: new Map(ways.flatMap(({ points }, k) => points.map(([x, y], i) => [(k + 1) * 1000 + i, [E + x, N + y] as [number, number]] as const))),
    nodes: [],
    ways: new Map(ways.map(({ points, tags }, k) => [k + 1, { id: k + 1, refs: points.map((_, i) => (k + 1) * 1000 + (same(points) && i === points.length - 1 ? 0 : i)), tags }])),
    relations: relation ? [{ id: 9, tags: { type: 'multipolygon', ...relation }, members: [{ type: 'way', ref: 1, role: 'outer' }, { type: 'way', ref: 2, role: 'inner' }] }] : [],
  };
  return new LocalMap(extract, { fromWgs84: ({ lon, lat }: { lon: number; lat: number }) => ({ e: lon, n: lat }) } as unknown as ConstructorParameters<typeof LocalMap>[1]);
}
const brief = (map: LocalMap) => tracksOf(map, RECT).map((t) => [t.osm, t.shape, t.surface, t.lanes, t.polygon.length]);
const run = { leisure: 'track', sport: 'running' };
const oval = ovalRing(84, 40);

test('a ring with a hole, a strip and a closed line are told apart', () => {
  assert.deepEqual(brief(osm([{ points: oval, tags: {} }, { points: ovalRing(84, 34), tags: {} }], { ...run, surface: 'tartan', lanes: '6' })), [['r9', 'area', 'tartan', 6, 2]]);
  assert.deepEqual(brief(osm([{ points: block(0, 0, 5, 110), tags: { ...run, area: 'yes' } }, { points: block(20, 0, 25, 110), tags: run }])), [['w1', 'area', null, null, 1], ['w2', 'area', null, null, 1]]);
  assert.deepEqual(brief(osm([{ points: oval, tags: { ...run, surface: 'rubber' } }])), [['w1', 'line', 'rubber', null, 1]]);
});

test('an open line gets the width of its lanes', () => {
  const line: XY[] = [[0, 0], [0, 50], [0, 100]];
  const [t] = tracksOf(osm([{ points: line, tags: { ...run, surface: 'tartan', lanes: '4' } }]), RECT);
  const xs = t!.polygon[0]!.map(([e]) => e - E);
  assert.deepEqual([t!.shape, Math.round((Math.max(...xs) - Math.min(...xs)) * 100) / 100, t!.polygon[0]!.length], ['strip', 4.88, 5]);
});

test('no trails, no tracks for others, none indoors, and no line that says nothing', () => {
  const none: Tags[] = [
    { ...run, surface: 'woodchips' }, { ...run, highway: 'path', surface: 'asphalt' }, run, { ...run, sport: 'cycling', surface: 'asphalt' }, { ...run, sport: 'horse_racing', surface: 'tartan' },
    { ...run, sport: 'running;cycling', surface: 'tartan' }, { ...run, indoor: 'yes', surface: 'tartan' }, { leisure: 'track', surface: 'tartan' },
  ];
  for (const tags of none) assert.deepEqual(brief(osm([{ points: oval, tags }])), [], JSON.stringify(tags));
});

test('a long strip for athletics that is mapped as a pitch is a track and no pitch; a pit of sand stays one', () => {
  const athletics = { leisure: 'pitch', sport: 'athletics' };
  const map = osm([{ points: block(0, 0, 5, 80), tags: athletics }, { points: block(20, 0, 23, 9), tags: { ...athletics, surface: 'sand' } }, { points: block(40, 0, 100, 60), tags: athletics }]);
  assert.deepEqual(brief(map).map((t) => t[0]), ['w1']);
  assert.deepEqual(pitchesOf(map, [], RECT).map((p) => p.osm), ['w2', 'w3']);
});

test('an ice rink is a place for sports, but not in a hall or only in winter', () => {
  const ice = { leisure: 'ice_rink' };
  const map = osm([ice, { ...ice, sport: 'ice_hockey' }, { ...ice, building: 'yes' }, { ...ice, seasonal: 'yes' }, { ...ice, covered: 'yes' }].map((tags, i) => ({ points: block(i * 40, 0, i * 40 + 30, 60), tags })));
  assert.deepEqual(pitchesOf(map, [], RECT).map((p) => [p.osm, p.sports, p.surface]), [['w1', ['ice_skating'], 'ice'], ['w2', ['ice_hockey'], 'ice']]);
});
