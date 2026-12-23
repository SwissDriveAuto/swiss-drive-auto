/** Places for parked cars in a fictional street: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../../lib/geometry.ts';
import type { MappedArea } from '../../osm-additions/format.ts';
import { buildRoadNetwork } from '../road-network.ts';
import { roadsOf } from '../roads.ts';
import { FIXTURE_CENTRE, fixtureHeight, gpkgLine } from '../test-helpers.ts';
import { CAR, FREE_WIDTH, parkingLine, piecesOf, placeParking, STREET_PIECE, type ParkingSources } from './parking.ts';

const { e: E, n: N } = FIXTURE_CENTRE;
type XY = readonly [number, number];
const row = (uuid: string, points: readonly XY[], more: Record<string, unknown> = {}): Record<string, unknown> => ({ uuid, geom: gpkgLine(points.map(([x, y]) => [E + x, N + y, 500] as const)), objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Falsch', kreisel: 'Falsch', verkehrsbedeutung: 'k_W', ...more });
const linesOf = (rows: Record<string, unknown>[]) => buildRoadNetwork(roadsOf(rows, { tunnels: true }).lines, { minE: E - 400, minN: N - 400, maxE: E + 400, maxN: N + 400 }, { heightAt: (e: number, n: number) => fixtureHeight(e, n) } as unknown as Parameters<typeof buildRoadNetwork>[2]).lines;
const ring = (points: readonly XY[]): Polygon => [[...points, points[0]!].map(([x, y]): [number, number] => [E + x, N + y])];
const block = (x0: number, y0: number, x1: number, y1: number): Polygon => ring([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
const parking = (osm: string, polygon: Polygon, more: Partial<MappedArea> = {}): MappedArea => ({ kind: 'parking', osm, polygons: [polygon], gravel: false, orientation: null, capacity: null, ...more });
/** A street from west to east, 7 m wide. */
const EAST = row('east', [[-150, 0], [150, 0]]);
const HALF = linesOf([EAST])[0]!.hw;
const place = (areas: MappedArea[], more: Partial<ParkingSources> = {}, rows = [EAST]) =>
  placeParking({ rect: { minE: E - 200, minN: N - 200, maxE: E + 200, maxN: N + 200 }, origin: { e0: E, n0: N }, areas, streets: [], lines: linesOf(rows), solid: [], trees: [], stops: [], ...more });
const cars = (r: ReturnType<typeof place>) => r.objects.filter((o) => o.kind === 'parking-space');
const degrees = (r: ReturnType<typeof place>): number[] => [...new Set(cars(r).map((o) => Math.round((o.heading! * 180) / Math.PI) % 360))].sort((a, b) => a - b);

test('the cars stand as the shape or the tag says: along the street on their side of it, or with the nose away from it', () => {
  // south of a street to the east the traffic drives east, north of it west
  assert.deepEqual(degrees(place([parking('w1', block(0, -HALF - 2.1, 22, -HALF))])), [90]);
  assert.deepEqual(degrees(place([parking('w1', block(0, HALF, 22, HALF + 2.1))])), [270]);
  assert.deepEqual(degrees(place([parking('w1', block(0, -HALF - 5, 25, -HALF))])), [180]);
  assert.deepEqual(degrees(place([parking('w1', block(0, HALF, 25, HALF + 5))])), [0]);
  assert.deepEqual(degrees(place([parking('w1', block(0, -HALF - 5, 25, -HALF), { orientation: 'diagonal' })])), [135]);
  // one place across the street: its longer side does not lie along it
  const one = place([parking('w1', block(0, -HALF - 5, 2.5, -HALF))]);
  assert.deepEqual([cars(one).length, degrees(one)], [1, [180]]);
  // the direction in which the line is drawn says nothing
  assert.deepEqual(degrees(place([parking('w1', block(0, -HALF - 2.1, 22, -HALF))], {}, [row('west', [[150, 0], [-150, 0]])])), [90]);
});

test('as many places as fit, or as mapped when that fits; two rows in a deep area', () => {
  const count = (area: MappedArea): number => cars(place([area])).length;
  assert.equal(count(parking('w1', block(0, -HALF - 2.1, 22, -HALF))), 4);
  assert.equal(count(parking('w1', block(0, -HALF - 5, 25, -HALF))), 10);
  assert.equal(count(parking('w1', block(0, -HALF - 5, 25, -HALF), { capacity: 8 })), 8);
  assert.equal(count(parking('w1', block(0, -HALF - 5, 25, -HALF), { capacity: 40 })), 10);
  assert.equal(count(parking('w1', block(0, -HALF - 10, 25, -HALF))), 20);
  assert.equal(count(parking('w1', block(0, -HALF - 2, 2, -HALF))), 0);
  // a car park of its own is no place beside a street
  assert.equal(count(parking('w1', block(0, 60, 25, 65))), 0);
  const all = cars(place([parking('w1', block(0, -HALF - 5, 25, -HALF))])).map((o) => o.x).sort((a, b) => a - b);
  for (let i = 1; i < all.length; i++) assert.ok(all[i]! - all[i - 1]! > CAR.width);
});

test('an area that bends with its street gives cars that turn with it', () => {
  const arc = (r: number): XY[] => Array.from({ length: 19 }, (_, i) => [r * Math.sin((i * 5 * Math.PI) / 180), r * Math.cos((i * 5 * Math.PI) / 180) - 60]);
  const area = ring([...arc(60 + HALF), ...arc(62 + HALF).reverse()]);
  assert.ok(piecesOf(area[0]!).length >= 4);
  const r = place([parking('w1', area)], {}, [row('bend', arc(60))]);
  assert.ok(cars(r).length >= 12, `${cars(r).length}`);
  for (const o of cars(r)) {
    const out = Math.hypot(o.x, -o.z + 60) - 60 - HALF;
    assert.ok(out > 0.5 && out < 1.7, `${out}`);
    assert.ok(Math.abs(Math.sin(o.heading!) * o.x + Math.cos(o.heading!) * (-o.z + 60)) / (60 + HALF) < 0.2, 'along the bend');
  }
});

test(`${FREE_WIDTH} m of the street stay free: a car moves out a little, else it goes; of two sides one stays`, () => {
  /** The widest free part of the street in every cross-section with a car. */
  const free = (r: ReturnType<typeof place>): number =>
    Math.min(...cars(r).map((o) => {
      const half = Math.abs(Math.cos(o.heading!)) > 0.5 ? CAR.length / 2 : CAR.width / 2;
      const there = cars(r).filter((q) => Math.abs(q.x - o.x) < 6).map((q) => [-q.z - half, -q.z + half] as const).sort((a, b) => a[0] - b[0]);
      let [from, best] = [-HALF, 0];
      for (const [a, b] of [...there, [HALF, HALF] as const]) [from, best] = [Math.max(from, b), Math.max(best, Math.min(a, HALF) - from)];
      return best;
    }));
  // on the carriageway, along one side: there is room
  const lane = parking('w1', block(0, -HALF, 22, -HALF + 2));
  assert.equal(cars(place([lane])).length, 4);
  // on both sides the first area stays
  const both = place([lane, parking('w2', block(0, HALF - 2, 22, HALF))]);
  assert.deepEqual([...new Set(cars(both).map((o) => o.osm))], ['w1']);
  assert.equal(both.counts.left.room, 4);
  // two metres farther along the street is no way through either, on the other end it is
  assert.equal(cars(place([lane, parking('w2', block(24, HALF - 2, 46, HALF))])).filter((o) => o.osm === 'w2').length, 3);
  // nor where the street goes on in another piece between the two
  const pieces = [row('one', [[-150, 0], [12, 0]]), row('two', [[12, 0], [150, 0]]), row('side', [[12, 0], [12, 90]])];
  assert.equal(cars(place([parking('w1', block(5, -HALF, 11, -HALF + 2)), parking('w2', block(16, HALF - 2, 22, HALF))], {}, pieces)).length, 1);
  // two rows that both begin beside the first piece and end beside the second
  assert.deepEqual([...new Set(cars(place([parking('w1', block(-40, -HALF, 30, -HALF + 2)), parking('w2', block(-40, HALF - 2, 30, HALF))], {}, pieces)).map((o) => o.osm))], ['w1']);
  // across the street, a metre into it too much: it moves; far into it: none
  const near = place([parking('w1', block(0, -HALF - 0.8, 25, -HALF + 4.2))]);
  assert.equal(cars(near).length, 10);
  assert.equal(cars(place([parking('w1', block(0, -2.5, 25, 2.5))])).length, 0);
  for (const r of [place([lane]), both, near]) assert.ok(free(r) >= FREE_WIDTH - 0.02, `${free(r)}`);
});

test('no car on a side road or a drive, in a wall, a tree or an island, nor at a bus stop on its side', () => {
  const area = parking('w1', block(0, -HALF - 2.1, 44, -HALF));
  const all = cars(place([area])).length;
  const drive = place([area], {}, [EAST, row('drive', [[20, 0], [20, -60]], { objektart: '3m Strasse' })]);
  assert.ok(cars(drive).length < all && cars(drive).every((o) => Math.abs(o.x - 20) > 1.5 + CAR.length / 2));
  assert.ok(drive.counts.left['on-road']! > 0);
  const wall = place([area], { solid: [block(18, -HALF - 9, 22, -HALF - 1)] });
  assert.ok(cars(wall).length < all && cars(wall).every((o) => Math.abs(o.x - 20) > 2 + CAR.length / 2 - 0.01));
  // an island smaller than a car
  assert.equal(cars(place([area], { solid: [block(2.4, -HALF - 1.2, 3, -HALF - 0.8)] })).length, all - 1);
  assert.equal(cars(place([area], { trees: [[E + 2.7, N - HALF - 1]] })).length, all - 1);
  const stop = cars(place([area], { stops: [[E + 20, N - HALF - 0.5]] }));
  assert.ok(stop.length > 0 && stop.every((o) => Math.abs(o.x - 20) >= 8 + CAR.length / 2));
  assert.equal(cars(place([area], { stops: [[E + 20, N + HALF + 0.5]] })).length, all);
  // nor on a bridge
  assert.equal(cars(place([area], {}, [row('deck', [[-150, 0], [150, 0]], { kunstbaute: 'Bruecke' })])).length, 0);
});

test('nothing of a car is on a drive, however narrow, nor in a gap of its area', () => {
  // between two of its corners and its middle
  for (const x of [1.2, 2.75, 3.9]) {
    const r = cars(place([parking('w1', block(0, -HALF - 2.1, 5.5, -HALF))], {}, [EAST, row('drive', [[x, 0], [x, -60]], { objektart: '2m Weg' })]));
    assert.equal(r.length, 0, `${x}`);
  }
  const strip = block(0, -HALF - 2.1, 55, -HALF);
  const all = cars(place([parking('w1', strip)]));
  // a bed over all of the depth, and one tree pit smaller than a car
  const bed = cars(place([parking('w1', [strip[0]!, block(10, -HALF - 2, 45, -HALF - 0.1)[0]!])]));
  assert.ok(bed.length > 0 && bed.every((o) => o.x < 10 - CAR.length / 2 + 0.3 || o.x > 45 + CAR.length / 2 - 0.3));
  const pit = place([parking('w1', [strip[0]!, block(7.6, -HALF - 1.4, 8.6, -HALF - 0.6)[0]!])]);
  assert.deepEqual([cars(pit).length, pit.counts.left.gap], [all.length - 1, 1]);
  // a wall thinner than the distance of the points of a car
  assert.equal(cars(place([parking('w1', strip)], { solid: [block(3.6, -HALF - 3, 3.7, -HALF)] })).length, all.length - 1);
});

test('a dense tile is quick: a place asks only what is near it', () => {
  const rows = Array.from({ length: 40 }, (_, i) => row(`r${i}`, [[-190, -190 + i * 9.5], [190, -190 + i * 9.5]], { objektart: '4m Strasse' }));
  const areas = rows.flatMap((_, i) => Array.from({ length: 12 }, (_, k) => parking(`w${i * 12 + k}`, block(-185 + k * 30, -190 + i * 9.5 + 2.5, -158 + k * 30, -190 + i * 9.5 + 4.6))));
  const t0 = performance.now();
  assert.ok(cars(place(areas, {}, rows)).length > 1500);
  assert.ok(performance.now() - t0 < 3000, `${performance.now() - t0} ms`);
});

test('two tiles find together what one finds, in any order of the areas; areas that overlap have one car in a place', () => {
  const areas = [parking('w3', block(-30, -HALF, 30, -HALF + 2)), parking('w2', block(-31, HALF - 2, 29, HALF)), parking('w1', block(5, -HALF - 1, 25, -HALF + 1)), parking('w4', block(-20, -HALF - 5, -3, -HALF))];
  const keys = (r: ReturnType<typeof place>): string[] => r.objects.map((o) => JSON.stringify(o)).sort();
  const whole = place(areas, { streets: [{ osm: 'w9', pts: [[E - 150, N], [E + 150, N]] }] });
  const half = (minE: number, maxE: number, list = areas) => place(list, { rect: { minE, maxE, minN: N - 200, maxN: N + 200 }, streets: [{ osm: 'w9', pts: [[E - 150, N], [E + 150, N]] }] });
  assert.deepEqual([...keys(half(E - 200, E + 1)), ...keys(half(E + 1, E + 200, [...areas].reverse()))].sort(), keys(whole));
  assert.ok(whole.counts.left.double! > 0);
});

test('a street with mapped parking comes in pieces without a gap', () => {
  const { objects, counts } = place([], { streets: [{ osm: 'w9', pts: [[E - 100, N], [E + 90, N], [E + 90, N + 50]] }] });
  const east = objects.filter((o) => o.heading! > 1).sort((a, b) => a.x - b.x);
  assert.ok(objects.every((o) => o.kind === 'parking-street' && o.length! <= STREET_PIECE));
  assert.ok(Math.abs(objects.reduce((s, o) => s + o.length!, 0) - 240) < 0.1);
  for (let i = 1; i < east.length; i++) assert.ok(Math.abs(east[i]!.x - east[i - 1]!.x - (east[i]!.length! + east[i - 1]!.length!) / 2) < 0.02);
  assert.equal(parkingLine([counts]), undefined);
  assert.match(parkingLine([place([parking('w1', block(0, -HALF - 2.1, 22, -HALF))]).counts])!, /4 places for cars in 1 mapped/);
});
