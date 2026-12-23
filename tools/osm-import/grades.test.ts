import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import { buildRoadNetwork, profileAt } from '../map/road-network.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from '../map/roads.ts';
import type { Row } from './features.ts';
import { limitGrades, MAX_GRADE } from './grades.ts';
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
