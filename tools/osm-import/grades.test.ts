import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import { buildRoadNetwork, profileAt, projectOnLine } from '../map/road-network.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from '../map/roads.ts';
import type { Row } from './features.ts';
import { dugGround, landEnds, limitGrades, MAX_GRADE } from './grades.ts';
import { keyOf } from './joins.ts';

type Point = [number, number, number];
type Ground = (e: number, n: number) => number;

const row = (line: number[], values: Record<string, string> = {}, more: Partial<Row> = {}): Row => ({
  values: { objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', verkehrsbedeutung: 'Durchgangsstrasse', ...values },
  line,
  layer: values.kunstbaute === 'Bruecke' ? 1 : 0,
  ...more,
});
/** A road on the ground from a to b, a point every 10 m. */
const onGround = (a: [number, number], b: [number, number], ground: Ground): number[] => {
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10));
  return Array.from({ length: n + 1 }, (_, i): Point => {
    const [e, m] = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
    return [e, m, ground(e, m)];
  }).flat();
};
const steepest = (l: readonly number[]): number => {
  let out = 0;
  for (let i = 3; i < l.length; i += 3) out = Math.max(out, Math.abs(l[i + 2]! - l[i - 1]!) / Math.hypot(l[i]! - l[i - 3]!, l[i + 1]! - l[i - 2]!));
  return out;
};
const BRIDGE = { kunstbaute: 'Bruecke' };
const MOTORWAY = { objektart: 'Autobahn' };

test('a bridge between two banks the terrain shows at different heights gets no steeper than its road may be', () => {
  // the terrain rises by 8 m within the 20 m of the bridge; the road is level on both sides
  const ground: Ground = (e) => 100 + 8 * Math.max(0, Math.min(1, (e + 10) / 20));
  const rows = [row(onGround([-300, 0], [-10, 0], ground)), row([-10, 0, 100, 10, 0, 108], BRIDGE), row(onGround([10, 0], [300, 0], ground))];
  const out = limitGrades(rows, [], ground);
  for (const r of out) assert.ok(steepest(r.line!) <= MAX_GRADE.main + 1e-6, `${steepest(r.line!)}`);
  const [west, bridge, east] = out.map((r) => r.line!) as [number[], number[], number[]];
  assert.deepEqual([west.at(-1), east[2]], [bridge[2], bridge.at(-1)], 'the roads still meet');
  assert.ok(Math.abs((bridge[2]! + bridge.at(-1)!) / 2 - 104) < 1e-6, 'one end goes up as much as the other goes down');
  assert.deepEqual([west[2], east.at(-1)], [100, 108]);

  // and so does the road the map build makes of them
  const area: Rect = { minE: -400, minN: -100, maxE: 400, maxN: 100 };
  const lines = out.map((r): RoadLine => ({ ...(classifyRoad(r.values as unknown as RoadAttributes) as Omit<RoadLine, 'points'>), points: r.line! }));
  const deck = buildRoadNetwork(lines, area, { heightAt: ground }).lines.find((l) => l.carried)!;
  assert.ok(Math.abs(profileAt(deck.profile, deck.length).h - profileAt(deck.profile, 0).h) / deck.length < MAX_GRADE.main + 0.01);
});

test('a bridge and roads that are not too steep stay as they are', () => {
  const ground: Ground = (e) => 100 + 0.04 * e;
  const rows = [row(onGround([-300, 0], [-10, 0], ground)), row([-10, 0, 99.6, 10, 0, 100.4], BRIDGE), row(onGround([10, 0], [300, 0], ground)), row(onGround([-300, 50], [300, 50], (e) => 100 + e))];
  limitGrades(rows, [], ground).forEach((r, i) => assert.equal(r, rows[i]));
});

test('a motorway goes on from the height of the Swiss one, and the road under it is lowered to stay clear', () => {
  // the terrain model has the motorway's own bank at the crossing, so the import put the bridge over that
  const ground: Ground = (e) => (e > 20 ? 104 : 100);
  const over = row([0, 0, 101, 60, 0, 109.5], { ...MOTORWAY, ...BRIDGE });
  const on = row([60, 0, 109.5, 160, 0, 104], { ...MOTORWAY, ...BRIDGE }, { ramp: true });
  const under = row([40, -300, 104, 40, 300, 104], { objektart: '4m Strasse', verkehrsbedeutung: 'k_W' });
  const [deck, ramp, road] = limitGrades([over, on, under], [], ground, (node) => node === keyOf(0, 0)).map((r) => r.line!) as [number[], number[], number[]];
  assert.equal(deck[2], 101, 'the join keeps its height');
  assert.ok(steepest(deck) <= MAX_GRADE.motorway + 1e-6 && steepest(ramp) <= MAX_GRADE.motorway + 1e-6);
  const above = deck[2]! + ((deck.at(-1)! - deck[2]!) * 40) / 60;
  const below = Math.min(...road.filter((_, i) => i % 3 === 2));
  assert.ok(above - below > 5.4, `${above - below} m free`);
  assert.ok(steepest(road) <= MAX_GRADE.minor + 1e-6);
  assert.deepEqual([road[2], road.at(-1)], [104, 104], 'only near the bridge');
});

test('a bridge that is brought down stays clear of a railway', () => {
  const ground: Ground = () => 100;
  // 6.5 m over the railway in its middle, but with one end far too high
  const rows = [row([-30, 0, 104, 30, 0, 118], BRIDGE)];
  const rail: Row = { values: { kunstbaute: 'Keine' }, line: [0, -100, 0, 0, 100, 0], layer: 0 };
  const [deck] = limitGrades(rows, [rail], ground).map((r) => r.line!) as [number[]];
  assert.ok(steepest(deck) <= MAX_GRADE.main + 1e-6);
  assert.ok((deck[2]! + deck.at(-1)!) / 2 >= 106.5 - 0.02);
});

test('between two heights that cannot change a road is evenly as steep as it must be', () => {
  // 10 m of climb over 40 m of road
  const ground: Ground = () => 0;
  const rows = [row([0, 0, 0, 10, 0, 9], BRIDGE), row([10, 0, 9, 40, 0, 10], BRIDGE)];
  const [a, b] = limitGrades(rows, [], ground, (node) => node === keyOf(0, 0) || node === keyOf(40, 0)).map((r) => r.line!) as [number[], number[]];
  assert.deepEqual([a[2], b.at(-1)], [0, 10]);
  assert.ok(Math.abs(a.at(-1)! - 2.5) < 0.01, `${a.at(-1)}`);
});

/** The height of a line where it is nearest to a place. */
const heightAt = (l: readonly number[], e: number, n: number): number => {
  let [least, h] = [Infinity, NaN];
  for (let i = 0; i < l.length; i += 3) if (Math.hypot(l[i]! - e, l[i + 1]! - n) < least) [least, h] = [Math.hypot(l[i]! - e, l[i + 1]! - n), l[i + 2]!];
  return h;
};

test('two bridges of one layer that cross without a node have one height there', () => {
  // the lanes of a customs yard on one wide bridge; one of them starts 2 m higher
  const ground: Ground = () => 90;
  const rows = [row([0, 0, 100, 100, 0, 100], { ...MOTORWAY, ...BRIDGE }), row([0, -20, 102, 100, 20, 102], { ...MOTORWAY, ...BRIDGE })];
  const [a, b] = limitGrades(rows, [], ground).map((r) => r.line!) as [number[], number[]];
  assert.ok(Math.abs(heightAt(a, 50, 0) - heightAt(b, 50, 0)) < 0.2, `${heightAt(a, 50, 0)} and ${heightAt(b, 50, 0)}`);
  assert.ok(steepest(a) <= MAX_GRADE.motorway + 1e-6 && steepest(b) <= MAX_GRADE.motorway + 1e-6);
  // over each other, they stay as they are
  const over = [rows[0]!, { ...rows[1]!, layer: 2, line: [0, -20, 106, 100, 20, 106] }];
  limitGrades(over, [], ground).forEach((r, i) => assert.equal(r, over[i]));
});

test('an exit leaves a motorway bridge at the height of the motorway', () => {
  // the motorway goes down to a fixed height, the exit goes up over a road; they part slowly
  const ground: Ground = () => 94;
  const motorway = row([0, 0, 101, 60, 0, 98], { ...MOTORWAY, ...BRIDGE });
  const exit = row([0, 0, 101, 60, 20, 103], { ...MOTORWAY, objektart: 'Ausfahrt', ...BRIDGE });
  const [a, b] = limitGrades([motorway, exit], [], ground, (node) => node === keyOf(0, 0) || node === keyOf(60, 0)).map((r) => r.line!) as [number[], number[]];
  // 15 m from the fork the exit is 5 m beside the motorway
  assert.ok(Math.abs(heightAt(a, 15, 0) - heightAt(b, 15, 5)) < 0.4, `${heightAt(a, 15, 0)} and ${heightAt(b, 15, 5)}`);
  assert.deepEqual([a[2], a.at(-1)], [101, 98]);
  assert.ok(steepest(b) <= MAX_GRADE.motorway + 1e-6);
});

/** The height of a line at the place on it that is nearest to a point. */
const between = (l: readonly number[], e: number, n: number): number => {
  let [least, h] = [Infinity, NaN];
  for (let i = 0; i + 3 < l.length; i += 3) {
    const [de, dn] = [l[i + 3]! - l[i]!, l[i + 4]! - l[i + 1]!];
    const t = Math.max(0, Math.min(1, ((e - l[i]!) * de + (n - l[i + 1]!) * dn) / (de * de + dn * dn)));
    const d = Math.hypot(e - l[i]! - de * t, n - l[i + 1]! - dn * t);
    if (d < least) [least, h] = [d, l[i + 2]! + (l[i + 5]! - l[i + 2]!) * t];
  }
  return h;
};
const lines = (rows: readonly Row[]): number[][] => rows.map((r) => [...r.line!]);

test('an exit that leaves on the ground before a bridge stays beside its motorway, also in the built map', () => {
  for (const rise of [3, 6]) for (const fork of [80, 60]) {
    // the terrain climbs to the bridge in the last 30 m; the exit leaves before that
    const ground: Ground = (e) => 100 + rise * Math.max(0, Math.min(1, (e + 30) / 30));
    const exit = [...onGround([-fork, 0], [0, -9], ground), ...onGround([0, -9], [100, -60], ground).slice(3)];
    const rows = [
      row(onGround([-300, 0], [-fork, 0], ground), MOTORWAY),
      row(onGround([-fork, 0], [0, 0], ground), MOTORWAY),
      row([0, 0, 100 + rise, 40, 0, 100 + rise], { ...MOTORWAY, ...BRIDGE }),
      row(onGround([40, 0], [300, 0], ground), MOTORWAY),
      row(exit, { objektart: 'Ausfahrt' }),
    ];
    const net = buildRoadNetwork(limitGrades(rows, [], ground).map((r): RoadLine => ({ ...(classifyRoad(r.values as unknown as RoadAttributes) as Omit<RoadLine, 'points'>), points: r.line! })), { minE: -400, minN: -200, maxE: 400, maxN: 200 }, { heightAt: ground });
    const built = (kind: string, e: number, n: number): number => {
      const near = net.lines.filter((l) => l.kind === kind).map((l) => ({ l, p: projectOnLine(l, [e, n]) })).sort((a, b) => a.p.d - b.p.d)[0]!;
      return profileAt(near.l.profile, near.p.s).h;
    };
    // while their lanes overlap
    for (let e = -fork + 10; e <= -fork / 4; e += 5) {
      const n = (-9 * (e + fork)) / fork;
      const step = Math.abs(built('Autobahn', e, n / 2) - built('Ausfahrt', e, n / 2));
      assert.ok(step < 0.35, `${step} m at ${e}, a climb of ${rise} m and the fork ${fork} m before the bridge`);
    }
  }
});

test('the heights do not depend on the order of the roads', () => {
  // the motorway and a side road at one node are pulled down from two fixed ends
  const rows = [row([0, 0, 109, 40, 0, 116], { ...MOTORWAY, ...BRIDGE }), row([40, 0, 116, 80, 0, 119], MOTORWAY), row([40, 0, 116, 40, 40, 101], BRIDGE)];
  const graded = (list: readonly Row[]): number[][] => lines(limitGrades(list, [], () => 100, (node) => node === keyOf(0, 0) || node === keyOf(40, 40)));
  const [a, b] = [graded(rows), graded([...rows].reverse()).reverse()];
  a.forEach((l, i) => l.forEach((v, k) => assert.ok(Math.abs(v - b[i]![k]!) < 0.01, `road ${i}: ${v} and ${b[i]![k]}`)));
  for (const l of [a, b]) assert.ok(steepest(l[1]!) < 0.08, `${steepest(l[1]!)}`);
});

test('a ramp under a bridge is lowered, but not the bridge it leads to', () => {
  const ground: Ground = () => 100;
  const fixed = (node: string): boolean => node === keyOf(-20, 0) || node === keyOf(20, 0);
  const above = row([-20, 0, 103, 20, 0, 103], BRIDGE);
  const [, ramp] = lines(limitGrades([above, row(onGround([0, -100], [0, 100], () => 100.3), BRIDGE, { layer: 0, ramp: true })], [], ground, fixed)) as [number[], number[]];
  assert.ok(103 - between(ramp, 0, 0) > 5.4, `${103 - between(ramp, 0, 0)} m free`);

  // from under a bridge up to another one, over a railway
  const climb: Ground = (_, n) => 100 + 6.5 * Math.max(0, Math.min(1, (n + 40) / 70));
  const minor = { verkehrsbedeutung: 'k_W' };
  const rows = [row([-20, 0, 102, 20, 0, 102], BRIDGE), row(onGround([0, -150], [0, 30], climb), minor), row([0, 30, 106.5, 0, 60, 106.5], { ...BRIDGE, ...minor }), row(onGround([0, 60], [0, 200], ground), minor)];
  const rail: Row = { values: { kunstbaute: 'Keine' }, line: [-100, 45, 0, 100, 45, 0], layer: 0 };
  const deck = lines(limitGrades(rows, [rail], ground, fixed))[2]!;
  assert.ok(between(deck, 0, 45) >= 106.5 - 0.05, `${between(deck, 0, 45)}`);
});

test('a road under a short bridge is lowered, however near it passes to the road at the end of the bridge', () => {
  const ground: Ground = (e) => (Math.abs(e) > 5.9 ? 105 : 103);
  const rows = [row(onGround([-300, 0], [-6, 0], () => 105), MOTORWAY), row([-6, 0, 105, 6, 0, 105], { ...MOTORWAY, ...BRIDGE }), row(onGround([6, 0], [300, 0], () => 105), MOTORWAY), row(onGround([0, -150], [0, 150], ground), { objektart: '4m Strasse', verkehrsbedeutung: 'k_W' })];
  const road = lines(limitGrades(rows, [], ground, (node) => node === keyOf(-6, 0) || node === keyOf(6, 0)))[3]!;
  assert.ok(105 - between(road, 0, 0) > 5.4, `${105 - between(road, 0, 0)} m free`);
});

test('a bridge beside the ramp of another layer keeps its height there', () => {
  const ground: Ground = () => 100;
  const exit = { ...MOTORWAY, objektart: 'Ausfahrt', ...BRIDGE };
  const ramp = Array.from({ length: 9 }, (_, i) => [40 + i * 10, -6 - i / 8, 106.6 + i * 0.3]).flat();
  const rows = [row([0, 0, 106, 120, 0, 106], { ...MOTORWAY, ...BRIDGE }), row([0, 0, 106, 40, -6, 106.6], exit), row(ramp, exit, { layer: 0, ramp: true })];
  const [deck, , beside] = lines(limitGrades(rows, [], ground, (node) => node === keyOf(0, 0) || node === keyOf(120, 0))) as [number[], number[], number[]];
  for (const e of [60, 80, 100]) assert.ok(Math.abs(between(deck, e, 0) - between(beside, e, -6.5)) < 0.3, `${between(beside, e, -6.5)} beside ${between(deck, e, 0)}`);
});

test('a bridge that is too low over a railway goes up, a storey more over a railway bridge', () => {
  const ground: Ground = () => 100;
  const deckOver = (layer: number): number => {
    const rail: Row = { values: { kunstbaute: layer ? 'Bruecke' : 'Keine' }, line: [0, -100, 0, 0, 100, 0], layer };
    const [deck] = lines(limitGrades([row([-30, 0, 104, 30, 0, 104], BRIDGE, { layer: layer + 1 })], [rail], ground)) as [number[]];
    return between(deck, 0, 0);
  };
  assert.ok(Math.abs(deckOver(0) - 106.5) < 0.05, `${deckOver(0)}`);
  // (at most 8 m from where it was)
  assert.ok(deckOver(1) > 111.9, `${deckOver(1)}`);
});

test('the ground is dug down to a lowered road, with a slope beside it', () => {
  const ground: Ground = () => 100;
  const dug = dugGround([row([0, -50, 96, 0, 50, 96]), row([40, -50, 100, 40, 50, 100]), row([200, -50, 103, 200, 50, 103], BRIDGE)], ground);
  assert.equal(dug(0, 0), 96);
  assert.ok(dug(9, 0) > 96 && dug(9, 0) < 100);
  assert.deepEqual([dug(16, 0), dug(40, 0), dug(200, 0), dug(0, 80)], [100, 100, 100, 100]);
});

test('a road does not end in the air: a ramp comes to the ground, a bridge to nowhere is left out', () => {
  const ground: Ground = () => 100;
  const ramp = { ramp: true };
  // a bridge on ramps, with a side road from the ramp that ends 4 m up, and two decks in a row that lead nowhere
  const rows = [
    row([-60, 0, 100, -20, 0, 105.5], BRIDGE, ramp), row([-20, 0, 105.5, 20, 0, 105.5], BRIDGE), row([20, 0, 105.5, 60, 0, 104], BRIDGE, ramp),
    row([60, 0, 104, 60, 60, 104], BRIDGE, ramp), row([60, 0, 104, 160, 0, 100], BRIDGE, ramp),
    row([20, 0, 105.5, 20, 30, 106], BRIDGE), row([20, 30, 106, 20, 60, 107], BRIDGE), row([-300, 0, 100, -60, 0, 100]),
    row([-20, 0, 105.5, -20, 20, 105.5], { kunstbaute: 'Steg', objektart: '2m Weg' }),
  ];
  const out = landEnds(rows, ground);
  assert.deepEqual(out.map((r) => rows.findIndex((o) => o.line === r.line)), [0, 1, 2, 3, 4, 7, 8]);
  assert.deepEqual([out[3]!.values.kunstbaute, out[3]!.ramp], ['Keine', undefined]);
  for (const i of [0, 1, 2, 4, 5, 6]) assert.ok(rows.includes(out[i]!));
  // where a road of the country goes on, nothing changes
  assert.equal(landEnds(rows, ground, (k) => k === keyOf(20, 60)).length, 9);
  // the map build has the side road up on the ramp at one end and on the ground at the other
  const long = landEnds([row([20, 0, 105.5, 20, 200, 104], BRIDGE, ramp)], ground, (k) => k === keyOf(20, 0))[0]!;
  const lines = [rows[1]!, long].map((r): RoadLine => ({ ...(classifyRoad(r.values as unknown as RoadAttributes) as Omit<RoadLine, 'points'>), points: r.line! }));
  const side = buildRoadNetwork(lines, { minE: -400, minN: -400, maxE: 400, maxN: 400 }, { heightAt: ground }).lines.find((l) => !l.carried)!;
  assert.ok(Math.abs(profileAt(side.profile, 0).h - 105.5) < 0.1);
  assert.ok(Math.abs(profileAt(side.profile, side.length).h - 100) < 0.1);
});
