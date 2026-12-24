/** Sports pitches in a fictional village: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../../lib/geometry.ts';
import type { MappedPitch } from '../../osm-additions/format.ts';
import { buildRoadNetwork } from '../road-network.ts';
import { roadsOf } from '../roads.ts';
import { FIXTURE_CENTRE, fixtureHeight, gpkgLine } from '../test-helpers.ts';
import { pitchesLine, placePitches, type PitchSources } from './pitches.ts';

const { e: E, n: N } = FIXTURE_CENTRE;
type XY = readonly [number, number];
const row = (uuid: string, points: readonly XY[], more: Record<string, unknown> = {}): Record<string, unknown> => ({ uuid, geom: gpkgLine(points.map(([x, y]) => [E + x, N + y, 500] as const)), objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Falsch', kreisel: 'Falsch', verkehrsbedeutung: 'k_W', ...more });
const linesOf = (rows: Record<string, unknown>[]) => buildRoadNetwork(roadsOf(rows, { tunnels: true }).lines, { minE: E - 400, minN: N - 400, maxE: E + 400, maxN: N + 400 }, { heightAt: (e: number, n: number) => fixtureHeight(e, n) } as unknown as Parameters<typeof buildRoadNetwork>[2]).lines;
const ring = (points: readonly XY[]): [number, number][] => [...points, points[0]!].map(([x, y]) => [E + x, N + y]);
const block = (x0: number, y0: number, x1: number, y1: number): [number, number][] => ring([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
const pitch = (osm: string, r: [number, number][], more: Partial<MappedPitch> = {}): MappedPitch => ({ osm, sports: ['soccer'], surface: 'grass', shape: 'lines', hoops: null, ring: r, ...more });
const place = (pitches: MappedPitch[], more: Partial<PitchSources> = {}, rows: Record<string, unknown>[] = []) => placePitches({ rect: { minE: E - 200, minN: N - 200, maxE: E + 200, maxN: N + 200 }, origin: { e0: E, n0: N }, pitches, lines: rows.length ? linesOf(rows) : [], buildings: [] as Polygon[], ...more });
const half = linesOf([row('a', [[-100, 0], [100, 0]])])[0]!.hw;

test('a football pitch has the size and the direction of its lines', () => {
  const wide = block(-50, 10, 50, 74);
  assert.deepEqual(place([pitch('w1', wide)]).objects, [{ kind: 'pitch', osm: 'w1', x: 0, z: -42, heading: 1.57, length: 100, width: 64, sports: ['soccer'], surface: 'grass' }]);
  const [tall] = place([pitch('w1', block(0, 0, 64, 100), { surface: 'artificial_turf' })]).objects;
  assert.deepEqual([tall!.heading, tall!.length, tall!.width, tall!.surface], [0, 100, 64, 'artificial']);
});

test('an area of OpenStreetMap has a free edge around the lines; one that is no rectangle or no size of a pitch is only an area', () => {
  const [big, small] = [block(0, 0, 70, 105), block(-60, 0, -30, 20)].map((r) => place([pitch('w1', r, { shape: 'area' })]).objects[0]!);
  assert.deepEqual([big!.length, big!.width, big!.guessed], [100, 65, ['length', 'width']]);
  assert.deepEqual([small!.length, small!.width], [28, 18]);
  const corner = place([pitch('w1', ring([[0, 0], [60, 0], [60, 30], [30, 30], [30, 90], [0, 90]]), { shape: 'area' })]).objects[0]!;
  assert.deepEqual([corner.length, corner.outline?.length, corner.surface], [undefined, 6, 'grass']);
  assert.ok(place([pitch('w1', block(0, 0, 150, 100))]).objects[0]!.outline);
  assert.ok(place([pitch('w1', block(0, 0, 14, 9))]).objects[0]!.outline);
});

test('the surface: as mapped, grass on a large football pitch without one, else unknown', () => {
  const surface = (more: Partial<MappedPitch>, r = block(0, 0, 100, 64)) => {
    const [o] = place([pitch('w1', r, more)]).objects;
    return [o!.surface, o!.guessed];
  };
  assert.deepEqual(surface({ surface: 'concrete' }), ['asphalt', undefined]);
  assert.deepEqual(surface({ surface: null }), ['grass', ['surface']]);
  assert.deepEqual(surface({ surface: null }, block(0, 0, 30, 18)), [undefined, undefined]);
  assert.deepEqual(surface({ surface: null, sports: [] }), [undefined, undefined]);
  assert.deepEqual(surface({ surface: 'moon dust' }), [undefined, undefined]);
});

test('never on a road: a side comes in a little, else the pitch goes; a bridge over it and a tunnel under it are free', () => {
  const street = (y: number, more = {}) => [row('a', [[-150, y], [150, y]], more)];
  // the edge of the street is 1 m over the lines
  const { objects: [o] } = place([pitch('w1', block(-50, 0, 50, 64))], {}, street(1 - half));
  assert.ok(Math.abs(o!.width! - 61.1) < 0.02 && Math.abs(-o!.z - o!.width! / 2 - 2.9) < 0.02, JSON.stringify(o));
  assert.equal(o!.length, 100);
  assert.deepEqual(place([pitch('w1', block(-50, 0, 50, 64))], {}, street(30)).counts, { football: 0, others: 0, areas: 0, left: { 'on-road': 1 } });
  for (const kunstbaute of ['Tunnel', 'Bruecke']) assert.equal(place([pitch('w1', block(-50, 0, 50, 64))], {}, street(30, { kunstbaute })).objects[0]?.width, 64, kunstbaute);
  // an area does not come in
  const corner = ring([[0, 0], [60, 0], [60, 30], [30, 30], [30, 90], [0, 90]]);
  assert.deepEqual([place([pitch('w1', corner)], {}, street(10)).objects.length, place([pitch('w1', corner)], {}, street(-20)).objects.length], [0, 1]);
});

test('not in a building, and not twice', () => {
  const hall: Polygon = [block(-60, -10, 60, 80)];
  assert.deepEqual(place([pitch('w1', block(-50, 0, 50, 64))], { buildings: [hall] }).counts.left, { 'in-building': 1 });
  assert.equal(place([pitch('w1', block(-50, 0, 50, 64))], { buildings: [[block(-5, 63, 5, 80)]] }).objects[0]!.width, 61.5);
  // small ones across a large one, and an area without a sport under it
  const all = [pitch('w1', block(-50, 0, -20, 60)), pitch('w2', block(-50, 0, 50, 64)), pitch('w3', block(-55, -5, 55, 70), { sports: [], shape: 'area' }), pitch('w4', block(0, 0, 28, 15), { sports: ['basketball'] })];
  const r = place(all);
  assert.deepEqual([r.objects.map((o) => o.osm), r.counts.left], [['w2', 'w4'], { double: 2 }]);
  assert.match(pitchesLine([r.counts, r.counts])!, /2 football pitches, 2 other sports pitches, 0 .*4 over another one/);
  assert.equal(pitchesLine([]), undefined);
});

test('a pitch over the edge of a tile is in one of them, the same as in a larger one', () => {
  const list = [pitch('w1', block(-50, 0, 60, 64)), pitch('w2', block(-60, 5, -30, 60))];
  const whole = place(list).objects;
  const west = place(list, { rect: { minE: E - 200, minN: N - 200, maxE: E, maxN: N + 200 } }).objects;
  const east = place(list, { rect: { minE: E, minN: N - 200, maxE: E + 200, maxN: N + 200 } }).objects;
  assert.deepEqual([west, east], [[], whole]);
});
