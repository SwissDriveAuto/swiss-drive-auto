/** Parks and playgrounds of a fictional village: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../lib/geometry.ts';
import { FIXTURE_CENTRE } from '../map/test-helpers.ts';
import { LocalMap } from '../osm-import/features.ts';
import type { OsmExtract, Tags } from '../osm-import/pbf.ts';
import { lengthOf } from './fences.ts';
import { SegmentIndex, type TlmLine } from './match.ts';
import { parksOf } from './parks.ts';

type XY = readonly [number, number];
const { e: E, n: N } = FIXTURE_CENTRE;
const RECT = { minE: E - 200, minN: N - 200, maxE: E + 200, maxN: N + 200 };
const block = (x0: number, y0: number, x1: number, y1: number): XY[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const polygon = (...b: Parameters<typeof block>): Polygon => [block(...b).map(([x, y]) => [E + x, N + y])];

/** An extract whose degrees are LV95 metres already. A way with one point is a node. */
function osm(things: readonly { points: readonly XY[]; tags: Tags }[]): LocalMap {
  const closed = (p: readonly XY[]): boolean => p.length > 3 && p[0]!.join() === p.at(-1)!.join();
  const id = (k: number, i: number): number => (k + 1) * 1000 + i;
  const extract: OsmExtract = {
    positions: new Map(things.flatMap(({ points }, k) => points.map(([x, y], i) => [id(k, i), [E + x, N + y] as [number, number]] as const))),
    nodes: things.flatMap(({ points, tags }, k) => (points.length === 1 ? [{ id: id(k, 0), tags, lon: E + points[0]![0], lat: N + points[0]![1] }] : [])),
    ways: new Map(things.flatMap(({ points, tags }, k) => (points.length > 1 ? [[k + 1, { id: k + 1, refs: points.map((_, i) => id(k, closed(points) && i === points.length - 1 ? 0 : i)), tags }]] : []))),
    relations: [],
  };
  return new LocalMap(extract, { fromWgs84: ({ lon, lat }: { lon: number; lat: number }) => ({ e: lon, n: lat }) } as unknown as ConstructorParameters<typeof LocalMap>[1]);
}
const lines = (...pts: XY[][]) => new SegmentIndex(pts.map((l) => ({ pts: l.map(([x, y]) => [E + x, N + y]) }) as unknown as TlmLine));
const cut = (things: Parameters<typeof osm>[0], more: { tlm?: { uuid: string; objektart: unknown; polygons: Polygon[] }[]; roads?: XY[][] } = {}) => parksOf(osm(things), more.tlm ?? [], lines(...(more.roads ?? [])), RECT);
const park = { leisure: 'park' };
const play = { leisure: 'playground' };

test('the parks of both sources, but no private ones and no gardens', () => {
  const tlm = [
    { uuid: '{A}', objektart: 'Oeffentliches Parkareal', polygons: [polygon(-100, -100, -50, -50)] },
    { uuid: '{B}', objektart: 'Friedhof', polygons: [polygon(-100, 0, -50, 50)] },
    // OpenStreetMap knows that this one is private
    { uuid: '{C}', objektart: 'Oeffentliches Parkareal', polygons: [polygon(100, 100, 150, 150)] },
  ];
  const r = cut([
    { points: block(-100, -100, -50, -50), tags: park },
    { points: block(0, 0, 40, 40), tags: { leisure: 'garden' } },
    { points: block(98, 98, 152, 152), tags: { ...park, access: 'private' } },
    { points: block(0, 60, 40, 90), tags: { ...park, access: 'no' } },
    { points: block(0, 100, 40, 130), tags: { ...park, layer: '1' } },
  ], { tlm });
  assert.deepEqual(r.parks.map((p) => p.source), ['w1', '{A}']);
});

test('a path of a park only where swissTLM3D has none, up to the one that it joins', () => {
  const footway = { highway: 'footway', surface: 'gravel' };
  const things = [
    { points: block(0, 0, 100, 100), tags: park },
    { points: [[50, 10], [50, 150]] as XY[], tags: footway },
    // the same path as the one of swissTLM3D, 2 m beside it
    { points: [[0, 12], [100, 12]] as XY[], tags: footway },
    { points: [[-90, 0], [-90, 90]] as XY[], tags: footway },
    { points: [[70, 40], [70, 90]] as XY[], tags: { ...footway, bridge: 'yes' } },
  ];
  const { paths } = cut(things, { roads: [[[0, 10], [100, 10]]] });
  assert.deepEqual(paths.map((p) => [p.osm, p.surface, p.width]), [['w2', 'gravel', 1.8]]);
  const ys = paths[0]!.line.map(([, n]) => n - N);
  assert.ok(Math.min(...ys) <= 12 && Math.max(...ys) > 98 && Math.max(...ys) <= 100, `${Math.min(...ys)} … ${Math.max(...ys)}`);
  assert.ok(lengthOf(paths[0]!.line) > 86);
});

test('flower beds in parks and streets, not in the gardens of houses', () => {
  const bed = { landuse: 'flowerbed' };
  const r = cut([
    { points: block(0, 0, 60, 60), tags: park },
    { points: block(100, 0, 140, 40), tags: { leisure: 'garden' } },
    { points: block(10, 10, 14, 12), tags: bed }, { points: block(110, 10, 114, 12), tags: bed }, { points: block(-20, 10, -16, 12), tags: bed }, { points: block(-40, 10, -36, 12), tags: { ...bed, access: 'private' } },
  ]);
  assert.deepEqual(r.beds.map((b) => b.osm), ['w3', 'w5']);
});

test('a playground knows how many items it has, also of the kinds that nobody draws; private ones are left out with all in them', () => {
  const r = cut([
    { points: block(0, 0, 20, 20), tags: play },
    { points: [[5, 5]], tags: { playground: 'slide', direction: 'E' } },
    { points: block(40, 0, 60, 20), tags: play },
    { points: [[50, 5]], tags: { playground: 'zipwire' } },
    { points: block(80, 0, 100, 20), tags: { ...play, access: 'private' } },
    { points: [[90, 5]], tags: { playground: 'swing' } },
    { points: block(120, 0, 140, 20), tags: { ...play, surface: 'sand' } },
    // a point beside an area and beside another point is the same playground
    { points: [[146, 10]], tags: play }, { points: [[-53, 4]], tags: play },
    // a point in an area that is mapped too, one alone, one in a house
    { points: [[10, 10]], tags: play }, { points: [[-50, 0]], tags: play }, { points: [[-90, 0]], tags: { ...play, indoor: 'yes' } },
  ]);
  assert.deepEqual(r.playgrounds.map((p) => [p.osm, p.items, p.surface, !!p.at]), [['n9000', 0, null, true], ['w1', 1, null, false], ['w3', 1, null, false], ['w7', 0, 'sand', false]]);
  assert.deepEqual([r.items.map((i) => [i.osm, i.item, i.direction]), r.closed, r.other], [[['n2000', 'slide', 90]], 2, 1]);
});

test('an item that is mapped as a point and as a shape is one, with the size and the direction of the shape', () => {
  const r = cut([
    { points: [[10.5, 12]], tags: { playground: 'slide' } },
    { points: [[10, 10], [10, 14]], tags: { playground: 'slide' } },
    { points: block(30, 0, 36, 3), tags: { playground: 'sandpit' } },
    // the beam of a swing runs east: it swings north
    { points: [[50, 0], [55, 0]], tags: { playground: 'swing', capacity: '3' } },
    { points: [[70, 0], [70, 60]], tags: { playground: 'slide' } },
    { points: [[-20, 0]], tags: { playground: 'swing;slide' } },
  ]);
  assert.deepEqual(r.items.map(({ osm: id, item, direction, length, width, seats }) => [id, item, direction, length, width, seats]), [
    ['n6000', 'swing', null, null, null, null],
    ['w2', 'slide', 0, 4, null, null],
    ['w3', 'sandpit', 90, 6, 3, null],
    ['w4', 'swing', 0, null, 5, 3],
  ]);
  assert.equal(r.other, 1, 'a slide down a hillside is not drawn');
});

test('an area that says what it has: one item at its middle', () => {
  const r = cut([{ points: block(0, 0, 10, 10), tags: { ...play, playground: 'springy' } }]);
  assert.deepEqual([r.playgrounds[0]!.items, r.items.map((i) => [i.osm, i.item, i.e - E, i.n - N])], [1, [['w1', 'spring-rider', 5, 5]]]);
});
