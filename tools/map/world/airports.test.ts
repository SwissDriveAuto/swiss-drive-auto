/** An airport in a fictional region: x east, y north, metres from the origin. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../../lib/geometry.ts';
import type { MappedAirport } from '../../osm-additions/format.ts';
import { airportsLine, placeAirports, type AirportSources } from './airports.ts';

type XY = readonly [number, number];
const [E, N] = [100_000, 50_000];
const at = (pts: readonly XY[]): [number, number][] => pts.map(([x, y]) => [E + x, N + y]);
const block = (x0: number, y0: number, x1: number, y1: number): Polygon => [at([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]])];
const runway = (osm: string, line: XY[], more: Partial<MappedAirport> = {}): MappedAirport => ({ kind: 'runway', osm, line: at(line), detail: 'hard', width: 40, names: '09/27', displaced: [0, 0], stopway: [0, 0], ...more });
const stand = (osm: string, line: XY[]): MappedAirport => ({ kind: 'stand', osm, line: at(line), detail: 'line' });
/** The tile whose south-west corner is (x, y) km, seen from the origin in the north-west of the first one. */
const place = (parts: MappedAirport[], [x, y] = [0, 0], more: Partial<AirportSources> = {}) =>
  placeAirports({ rect: { minE: E + x! * 1000, minN: N + y! * 1000, maxE: E + (x! + 1) * 1000, maxN: N + (y! + 1) * 1000 }, origin: { e0: E, n0: N + 1000 }, parts, buildings: () => [], ...more });

test('a runway is in each tile that it reaches into, the same each time, and counts once', () => {
  const r = runway('w1', [[200, 500], [1800, 500]], { displaced: [100, 0], stopway: [0, 250] });
  const tiles = [place([r]), place([r], [1, 0]), place([r], [2, 0]), place([r], [0, 1])];
  const object = { kind: 'runway', osm: 'w1', x: 1000, z: 500, heading: 1.5708, length: 1600, width: 40, surface: 'asphalt', names: ['09', '27'], displaced: [100, 0], stopway: [0, 250] };
  // (the third one has only paving beyond the end)
  assert.deepEqual(tiles.map((t) => t.objects), [[object], [object], [object], []]);
  assert.deepEqual(tiles.map((t) => t.counts.runways), [0, 1, 0, 0]);
});

test('where runways cross, only the longer one has its paint', () => {
  const [a, b, grass] = [runway('w1', [[100, 500], [900, 500]]), runway('w2', [[500, 200], [500, 800]], { width: 30 }), runway('w3', [[300, 200], [300, 800]], { detail: 'grass' })];
  const { objects } = place([a, b, grass]);
  assert.deepEqual(objects.map((o) => [o.osm, o.surface, o.gaps]), [['w1', 'asphalt', undefined], ['w2', 'asphalt', [[-20, 20]]], ['w3', 'grass', undefined]]);
});

test('the yellow lines are cut into squares, relative to the middle of each', () => {
  const { objects, counts } = place([{ kind: 'taxiway', osm: 'w5', line: at([[100, 100], [400, 100]]) }]);
  assert.deepEqual(objects, [
    { kind: 'taxi-lines', osm: 'w5', x: 125, z: 875, paths: [[-25, 25, 125, 25]] },
    { kind: 'taxi-lines', osm: 'w5', x: 375, z: 875, paths: [[-125, 25, 25, 25]] },
  ]);
  assert.equal(counts.lines, 300);
});

test('the paving of a square is a list of rings, holes too', () => {
  const [outer] = block(100, 100, 200, 200);
  const [hole] = block(120, 120, 140, 140);
  const { objects } = place([], [0, 0], { paving: [[outer!, hole!]] });
  assert.equal(objects.length, 1);
  assert.deepEqual([objects[0]!.kind, objects[0]!.x, objects[0]!.z, objects[0]!.paths!.length], ['paving', 125, 875, 2]);
  assert.deepEqual([...objects[0]!.paths![1]!].sort((a, b) => a - b), [-15, -15, -5, -5, 5, 5, 15, 15].sort((a, b) => a - b));
  // over an edge: in both squares
  assert.equal(place([], [0, 0], { paving: [block(200, 100, 300, 200)] }).objects.length, 2);
});

test('a holding line looks to the runway', () => {
  const { objects } = place([{ kind: 'holding', osm: 'n1', line: at([[110, 300], [90, 300]]), detail: 'runway' }]);
  // from east to west: the runway, on the left, is in the south
  assert.deepEqual(objects, [{ kind: 'holding-line', osm: 'n1', x: 100, z: 700, heading: 3.1416, width: 20, holding: 'runway' }]);
});

test('aircraft: large ones only beside a long runway, none over each other, a taxiway or a building, and one stand in four is free', () => {
  const long = runway('w1', [[-800, 900], [1800, 900]]);
  const line = (x: number, length: number): XY[] => [[x, 100], [x, 100 + length]];
  const sizes = (parts: MappedAirport[], more: Partial<AirportSources> = {}) => place(parts, [0, 0], more).objects.filter((o) => o.kind === 'aircraft').map((o) => [o.osm, o.size, o.x, o.z]);
  // the nose is at the end of the line
  assert.deepEqual(sizes([long, stand('w9', line(100, 120)), stand('w10', line(300, 60)), stand('w11', line(500, 20)), stand('w12', line(700, 60))]), [['w9', 'large', 100, 811.85], ['w10', 'medium', 300, 858.8], ['w11', 'small', 500, 884.15]]);
  assert.deepEqual(sizes([runway('w1', [[100, 900], [900, 900]]), stand('w10', line(300, 60))]).map((o) => o[1]), ['small']);
  // too near to the one before it
  assert.deepEqual(sizes([long, stand('w10', line(300, 60)), stand('w13', line(320, 59))]).map((o) => o[0]), ['w10']);
  assert.deepEqual(sizes([long, stand('w10', line(300, 60)), { kind: 'taxiway', osm: 'w20', line: at([[200, 140], [400, 140]]) }]), []);
  assert.deepEqual(sizes([long, stand('w10', line(300, 60))], { buildings: () => [block(310, 130, 330, 150)] }), []);
});

test('nothing where there is no airport, and the counts in words', () => {
  assert.deepEqual(place([]).objects, []);
  assert.equal(airportsLine([]), undefined);
  assert.equal(airportsLine([{ runways: 1, lines: 1000, holdings: 2, aircraft: 3 }, { runways: 0, lines: 500, holdings: 0, aircraft: 1 }]), 'objects: 1 runways, 1.5 km of yellow lines, 2 holding lines, 4 parked aircraft');
});
