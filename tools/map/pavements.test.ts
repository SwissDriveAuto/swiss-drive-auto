import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon, Rect } from '../lib/geometry.ts';
import { builtShare, builtShareFrom, isStreet, partsOf, PAVEMENT, pavementAreas } from './pavements.ts';

/** Fictional houses of 12 × 12 m every 40 m, 1 km around a corner of the grid. */
const E = 2_600_000;
const N = 1_200_000;
const house = (e: number, n: number): Polygon => [[[e, n], [e + 12, n], [e + 12, n + 12], [e, n + 12], [e, n]]];
const town = Array.from({ length: 50 * 50 }, (_, i) => house(E - 1000 + (i % 50) * 40, N - 1000 + Math.floor(i / 50) * 40));

test('only paved streets from 4 m on that are open to all have pavements', () => {
  const street = { objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', verkehrsbeschraenkung: 'Keine' };
  assert.ok(isStreet(street));
  for (const other of [{ objektart: 'Autobahn' }, { objektart: 'Einfahrt' }, { objektart: 'Zufahrt' }, { objektart: '3m Strasse' }, { objektart: 'Platz' }, { belagsart: 'Natur' }, { kunstbaute: 'Bruecke' }, { kunstbaute: 'Tunnel' }, { kunstbaute: 'Unterfuehrung' }, { verkehrsbeschraenkung: 'Allgemeines Fahrverbot' }]) assert.ok(!isStreet({ ...street, ...other }), JSON.stringify(other));
});

test('the built-over share is the same whether all outlines are known or they are read where they are asked for, in any order', () => {
  const read = (r: Rect): Polygon[] => town.filter((p) => p[0]!.some(([e]) => e >= r.minE) && p[0]!.some(([e]) => e <= r.maxE) && p[0]!.some(([, n]) => n >= r.minN) && p[0]!.some(([, n]) => n <= r.maxN));
  const all = builtShare(town);
  const places = [[-1, -1], [3, 995], [-995, 2], [500, 500], [1150, 0], [5000, 0]].map(([e, n]) => [E + e!, N + n!] as const);
  for (const order of [places, [...places].reverse()]) {
    const some = builtShareFrom(read);
    for (const [e, n] of order) assert.ok(Math.abs(some(e, n) - all(e, n)) < 1e-12, `${e - E}, ${n - N}`);
  }
  assert.ok(all(E, N) > 0.07 && all(E, N) < 0.12);
  assert.equal(all(E + 5000, N), 0);
});

test('a pavement starts at the edge of the street, on both sides or on the right only', () => {
  const line = [E, N, 0, E + 50, N, 0];
  const across = (areas: Polygon[]): number[] => [Math.min, Math.max].map((f) => Math.round(f(...areas.flatMap((p) => p[0]!.map(([, n]) => n - N))) * 1000) / 1000);
  assert.deepEqual(across(pavementAreas(line, 7, builtShare(town))), [-3.5 - PAVEMENT, 3.5 + PAVEMENT]);
  assert.deepEqual(across(pavementAreas(line, 7, builtShare(town), { rightOnly: true })), [-3.5 - PAVEMENT, 0]);
});

test('the areas reach beyond the ends of a line, but not into the island of a roundabout', () => {
  const along = (points: number[], stops?: (e: number, n: number) => boolean): number[] => [Math.min, Math.max].map((f) => Math.round(f(...pavementAreas(points.flatMap((e) => [E + e, N, 0]), 7, () => 1, stops ? { stops } : {}).flatMap((p) => p[0]!.map(([e]) => e - E))) * 1000) / 1000);
  assert.deepEqual(along([0, 50]), [-5.7, 55.7]);
  assert.deepEqual(along([0, 50], (e) => e === E + 50), [-5.7, 50]);
  assert.deepEqual(along([0, 45, 48, 50], (e) => e === E + 50), [-5.7, 50], 'over short segments too');
  assert.deepEqual(along([0, 50], (e) => e === E), [0, 55.7]);
});

test('a long road has pavements only where it runs through the settlement, the same whatever way it was drawn', () => {
  // a village 400 m long in the middle of a straight road of 1 km
  const village = builtShare(town.filter((p) => Math.abs(p[0]![0]![0] - E - 500) <= 200));
  const stretch = (line: number[]): number[] => {
    const es = pavementAreas(line, 7, village).flatMap((p) => p[0]!.map(([e]) => Math.round((e - E) * 1000) / 1000));
    return [Math.min(...es), Math.max(...es)];
  };
  const [from, to] = stretch([E, N + 5, 0, E + 1000, N + 5, 0]);
  assert.ok(from! >= 200 && to! <= 800 && to! - from! >= 200, `${from} to ${to}`);
  assert.deepEqual([from! % 100, to! % 100], [0, 0], 'it changes where the squares of the share do');
  assert.deepEqual(stretch([E + 1000, N + 5, 0, E, N + 5, 0]), [from, to]);
  assert.deepEqual(stretch([E, N + 5, 0, E + 430, N + 5, 0, E + 1000, N + 5, 0]), [from, to]);
});

test('no pavement along a stretch that is left out, and none reaches into it', () => {
  const areas = pavementAreas([E, N, 0, E + 40, N, 0, E + 100, N, 0], 7, () => 1, { without: [[30, 60]] });
  const inside = areas.filter((p) => p[0]!.some(([e]) => e > E + 30.001 && e < E + 59.999) || (Math.min(...p[0]!.map(([e]) => e)) < E + 31 && Math.max(...p[0]!.map(([e]) => e)) > E + 59));
  assert.deepEqual([areas.length, inside.length], [2, 0]);
});

test('a line is cut at the ends of its stretches', () => {
  const line = [E, N, 0, E + 40, N, 4, E + 100, N, 10];
  const of = (stretches: [number, number][]) => partsOf(line, stretches).map(({ points, on }) => [on, ...points.map((v, i) => Math.round((v - [E, N, 0][i % 3]!) * 1000) / 1000)]);
  assert.deepEqual(of([]), [[false, 0, 0, 0, 40, 0, 4, 100, 0, 10]]);
  assert.deepEqual(of([[30, 60]]), [[false, 0, 0, 0, 30, 0, 3], [true, 30, 0, 3, 40, 0, 4, 60, 0, 6], [false, 60, 0, 6, 100, 0, 10]]);
  assert.deepEqual(of([[0, 100]]), [[true, 0, 0, 0, 40, 0, 4, 100, 0, 10]]);
});
