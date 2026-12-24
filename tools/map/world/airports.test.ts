/** An airport in a fictional region: x east, y north, metres from the origin. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../../lib/geometry.ts';
import type { MappedAirport } from '../../osm-additions/format.ts';
import type { NetLine } from '../road-network.ts';
import { DOOR } from './objects-format.ts';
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

test('a boarding bridge goes from the front left door of an airliner to the nearest free gate of the upper floor', () => {
  const long = runway('w1', [[-800, 900], [1800, 900]]);
  // the nose is at (300, 160) and looks north; its door is in the west
  const parked = [long, stand('w10', [[300, 100], [300, 160]])];
  const gate = (osm: string, x: number, y: number, detail: string | undefined = 'upper'): MappedAirport => ({ kind: 'gate', osm, line: at([[x, y], [x, y]]), ...(detail ? { detail } : {}) });
  const bridges = (parts: MappedAirport[], more: Partial<AirportSources> = {}) => place([...parked, ...parts], [0, 0], more).objects.filter((o) => o.kind === 'boarding-bridge');
  const [bridge, ...rest] = bridges([gate('n1', 280, 180), gate('n2', 270, 200)]);
  assert.equal(rest.length, 0);
  const { x, z, heading, length, size } = bridge!;
  const { behind, beside } = DOOR.medium;
  assert.deepEqual([x, z, size], [300 - beside, 840 + behind, 'medium']);
  // to the gate
  assert.ok(Math.hypot(x + Math.sin(heading!) * length! - 280, z - Math.cos(heading!) * length! - 820) < 0.1);
  // a gate at the ground, one too far away, and one on the other side of the aircraft
  assert.deepEqual([bridges([gate('n1', 280, 180, '')]), bridges([gate('n1', 280, 230)]), bridges([gate('n1', 325, 150)])], [[], [], []]);
  // a gate on the far side of a pier
  assert.deepEqual(bridges([gate('n1', 280, 185)], { buildings: () => [block(200, 165, 400, 187)] }), []);
  // one gate serves one aircraft
const both = [stand('w14', [[340, 100], [340, 160]]), gate('n1', 304, 168)];
  assert.deepEqual([place([long, ...both]), place([...parked, ...both])].map((t) => [t.counts.aircraft, t.counts.bridges]), [[1, 1], [2, 1]]);
});

test('nothing where there is no airport, and the counts in words', () => {
  assert.deepEqual(place([]).objects, []);
  assert.equal(airportsLine([]), undefined);
  assert.equal(airportsLine([{ runways: 1, lines: 1000, holdings: 2, aircraft: 3, bridges: 2, lights: 5, windsocks: 1, fence: 1200 }, { runways: 0, lines: 500, holdings: 0, aircraft: 1, bridges: 0, lights: 0, windsocks: 0, fence: 0 }]), 'objects: 1 runways, 1.5 km of yellow lines, 2 holding lines, 4 parked aircraft, 2 boarding bridges, 5 lights, 1 windsocks, 1.2 km of fence');
});

const light = (osm: string, x: number, y: number, detail: string, beam?: XY): MappedAirport => ({ kind: 'light', osm, line: at([[x, y], [x + (beam?.[0] ?? 0), y + (beam?.[1] ?? 0)]]), detail });
const lightsIn = (o: { objects: { kind: string; x: number; colour?: string; heading?: number; paths?: number[][]; raised?: boolean }[] }, colour: string) => o.objects.filter((p) => p.kind === 'airport-lights' && p.colour === colour);
const count = (list: { paths?: number[][] }[]): number => list.reduce((s, o) => s + o.paths![0]!.length / 2, 0);

test('mapped lights: one list for each square, colour and beam', () => {
  const { objects, counts } = place([light('n1', 100, 100, 'edge white'), light('n2', 160, 100, 'edge white'), light('n3', 160, 110, 'centre white'), light('n4', 100, 120, 'threshold green', [1, 0]), light('n5', 300, 100, 'edge white'), light('n6', 1200, 100, 'edge white')]);
  assert.deepEqual(objects, [
    { kind: 'airport-lights', x: 125, z: 875, heading: 1.5708, paths: [[-25, 5]], colour: 'green', raised: true },
    { kind: 'airport-lights', x: 125, z: 875, paths: [[35, 15]], colour: 'white' },
    { kind: 'airport-lights', x: 125, z: 875, paths: [[-25, 25, 35, 25]], colour: 'white', raised: true },
    { kind: 'airport-lights', x: 375, z: 875, paths: [[-75, 25]], colour: 'white', raised: true },
  ]);
  assert.equal(counts.lights, 5);
  // in the paving, not at its edge
  const on = place([light('n1', 150, 150, 'approach white'), light('n2', 101, 150, 'edge white')], [0, 0], { paving: [block(100, 100, 200, 200)] });
  assert.deepEqual(lightsIn(on, 'white').map((o) => [o.paths![0]![0], o.raised]), [[-24, true], [25, undefined]].reverse());
});

test('a long paved runway without mapped lights gets them: white along it, yellow near the end, green thresholds, red ends', () => {
  const r = runway('w1', [[-2000, 500], [1000, 500]], { displaced: [0, 300] });
  const tile = place([r]);
  // the threshold of the east end is 300 m before it; its beam goes to who lands from there
  // (the red ones are just beyond the end, in the next tile)
  const [green, red] = [lightsIn(tile, 'green'), lightsIn(place([r], [1, 0]), 'red')];
  assert.deepEqual([count(green), green.map((o) => [o.heading, o.x + o.paths![0]![0]!])], [14, [[1.5708, 700], [1.5708, 700]]]);
  assert.ok(red.length && red.every((o) => o.heading === 4.7124));
  // (yellow only for who comes from the west)
  assert.ok(count(lightsIn(tile, 'yellow')) >= 18 && lightsIn(tile, 'yellow').every((o) => o.heading === 4.7124));
  assert.ok(count(lightsIn(tile, 'white')) > 40);
  // none beside a short one, one of grass, and one that has its own
  assert.equal(place([runway('w1', [[-600, 500], [1000, 500]])]).counts.lights, 0);
  assert.equal(place([{ ...r, detail: 'grass' }]).counts.lights, 0);
  assert.equal(place([r, ...[100, 160, 220, 280].map((x, i) => light(`n${i}`, x, 521, 'edge white'))]).counts.lights, 4);
});

test('blue lights where the paving ends beside a taxiway of such a runway', () => {
  const r = runway('w1', [[-2000, 900], [1000, 900]]);
  const taxi: MappedAirport = { kind: 'taxiway', osm: 'w5', line: at([[100, 500], [400, 500]]) };
  const paving = [block(50, 490, 450, 510), block(200, 510, 260, 700)];
  const ys = lightsIn(place([r, taxi], [0, 0], { paving }), 'blue').flatMap((o) => (o as unknown as { z: number; paths: number[][] }).paths[0]!.flatMap((v, i) => (i % 2 ? [(o as unknown as { z: number }).z + v] : [])));
  // ten to the south; in the north none on the apron
  assert.deepEqual([ys.filter((z) => z > 500).length, ys.filter((z) => z < 500).length], [10, 8]);
  assert.equal(lightsIn(place([r, taxi, light('n1', 700, 500, 'taxiway-centre green')], [0, 0], { paving }), 'blue').length, 0);
  assert.equal(lightsIn(place([taxi], [0, 0], { paving }), 'blue').length, 0);
});

test('a windsock is in one tile, and a fence is open where a road goes through it, but not over a tunnel', () => {
  const road = (x: number, more = {}): NetLine => ({ pts: [[E + x, N], [E + x, N + 500]], cum: [0, 500], hw: 3, ext: 4, ...more }) as unknown as NetLine;
  const parts: MappedAirport[] = [{ kind: 'windsock', osm: 'n7', line: at([[600, 600], [600, 600]]) }, { kind: 'fence', osm: 'w8', line: at([[10, 100], [240, 100]]), height: 3 }];
  const { objects, counts } = place(parts, [0, 0], { roads: [road(100), road(200, { tunnel: true })] });
  assert.deepEqual(objects[0], { kind: 'windsock', osm: 'n7', x: 600, z: 400 });
  const [fence] = objects.slice(1);
  assert.deepEqual([fence!.kind, fence!.height, fence!.x, fence!.z, fence!.paths!.length], ['airport-fence', 3, 125, 875, 2]);
  const [a, b] = fence!.paths as [number[], number[]];
  assert.ok(a[0] === -115 && Math.abs(a[2]! + 30) < 1.1 && Math.abs(b[0]! + 20) < 1.1 && b[2] === 115, JSON.stringify([a, b]));
  assert.ok(Math.abs(counts.fence - 220) < 2.1, `${counts.fence}`);
  assert.equal(place(parts, [1, 0]).objects.length, 0);
});

test('a fence at the edge of a road along it stands beside the road, and does not go over it', () => {
  const road = { pts: [[E, N + 100], [E + 240, N + 100]], cum: [0, 240], hw: 3, ext: 4 } as unknown as NetLine;
  const paths = (line: XY[]) => place([{ kind: 'fence', osm: 'w8', line: at(line), height: 3 }], [0, 0], { roads: [road] }).objects.flatMap((o) => o.paths!.map((p) => p.map((v, i) => Math.round((i % 2 ? 1000 - (o.z + v) : o.x + v) * 10) / 10)));
  assert.deepEqual(paths([[10, 102], [230, 102]]), [[10, 103.4, 230, 103.4]]);
  assert.deepEqual(paths([[10, 98], [230, 98]]), [[10, 96.6, 230, 96.6]]);
  // from one side to the other at a small angle: two pieces
  const pieces = paths([[10, 90], [230, 110]]);
  assert.equal(pieces.length, 2);
  assert.ok(pieces[0]!.every((v, i) => !(i % 2) || v <= 96.7) && pieces[1]!.every((v, i) => !(i % 2) || v >= 103.3), JSON.stringify(pieces));
});
