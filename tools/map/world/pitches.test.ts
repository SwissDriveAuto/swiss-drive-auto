/** Sports pitches in a fictional village: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../../lib/geometry.ts';
import type { MappedPitch, MappedPitchFence } from '../../osm-additions/format.ts';
import { buildRoadNetwork } from '../road-network.ts';
import { roadsOf } from '../roads.ts';
import { FIXTURE_CENTRE, fixtureHeight, gpkgLine } from '../test-helpers.ts';
import { FIXED_COURTS, groundOf } from './courts.ts';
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
  assert.deepEqual(surface({ surface: 'concrete' }), ['concrete', undefined]);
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
  assert.deepEqual(place([pitch('w1', block(-50, 0, 50, 64))], {}, street(30)).counts.left, { 'on-road': 1 });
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
  assert.match(pitchesLine([r.counts, r.counts])!, /2 football pitches, 2 courts .*, 0 .*4 over another one/);
  assert.equal(pitchesLine([]), undefined);
});

test('a pitch over the edge of a tile is in one of them, the same as in a larger one', () => {
  const list = [pitch('w1', block(-50, 0, 60, 64)), pitch('w2', block(-60, 5, -30, 60))];
  const whole = place(list).objects;
  const west = place(list, { rect: { minE: E - 200, minN: N - 200, maxE: E, maxN: N + 200 } }).objects;
  const east = place(list, { rect: { minE: E, minN: N - 200, maxE: E + 200, maxN: N + 200 } }).objects;
  assert.deepEqual([west, east], [[], whole]);
});

test('what a place is for: from its sports and its surface', () => {
  const courts = (sports: string[], surface?: Parameters<typeof groundOf>[1], width = 15) => {
    const g = groundOf(sports, surface, width);
    return g.sort === 'court' ? g.courts.join('+') : g.sort;
  };
  assert.deepEqual([courts(['basketball']), courts(['tennis']), courts(['team_handball']), courts(['soccer'])], ['basketball', 'tennis', 'handball', 'pitch']);
  assert.equal(courts(['basketball', 'soccer', 'volleyball']), 'football+basketball+volleyball');
  // several sports that nobody names: football and basketball, but never on a lawn
  assert.deepEqual([courts(['multi'], 'asphalt'), courts(['multi'], 'grass'), courts(['multi'])], ['football+basketball', 'other', 'other']);
  assert.deepEqual([courts(['volleyball'], 'sand'), courts(['volleyball'], 'grass')], ['beachvolleyball', 'volleyball']);
  // a large ground with football is a football pitch
  assert.deepEqual([courts(['soccer', 'basketball'], 'grass', 60), courts(['multi'], 'asphalt', 40)], ['pitch', 'football+basketball']);
  assert.deepEqual([courts(['curling']), courts([]), courts(['table_tennis', 'chess'])], ['other', 'other', 'other']);
});

test('a court: its floor goes on beyond the lines, but not onto a road or beyond the mapped area', () => {
  const { length, width, free } = FIXED_COURTS.tennis;
  const court = (r: [number, number][], more: Partial<MappedPitch> = {}, rows: Record<string, unknown>[] = []) => place([pitch('w1', r, { sports: ['tennis'], surface: null, ...more })], {}, rows).objects[0]!;
  // mapped along its lines, also by OpenStreetMap: the lines stay where they are
  for (const shape of ['lines', 'area'] as const) {
    const o = court(block(0, 0, length, width), { shape });
    assert.deepEqual([o.length, o.width, o.border, o.surface, o.guessed], [length, width, free, 'clay', ['surface']], shape);
  }
  // mapped with the ground around: the floor ends at its edge
  const wide = court(block(0, 0, 36, 18), { shape: 'area' });
  assert.ok(Math.abs(wide.width! + 2 * wide.border! - 18) < 0.05 && Math.abs(wide.length! + 2 * wide.border! - 36) < 0.05, JSON.stringify(wide));
  // a street beside it: less floor, the same court
  const street = court(block(0, 0, length, width), {}, [row('a', [[-100, -half - 2.5], [100, -half - 2.5]])]);
  assert.deepEqual([street.length, street.width, street.border], [length, width, free / 2]);
});

test('the surface of a court: as mapped, else the usual one; "sand" on a tennis court is clay', () => {
  const surface = (sports: string[], mapped: string | null, w = 15) => {
    const [o] = place([pitch('w1', block(0, 0, 28, w), { sports, surface: mapped })]).objects;
    return `${o!.surface}${o!.guessed ? '?' : ''}`;
  };
  assert.deepEqual([surface(['tennis'], 'sand'), surface(['beachvolleyball'], 'sand'), surface(['basketball'], 'rubber')], ['clay', 'sand', 'tartan']);
  assert.deepEqual([surface(['basketball'], null), surface(['multi'], null), surface(['beachvolleyball'], null)], ['asphalt?', 'asphalt?', 'sand?']);
  assert.deepEqual([surface(['volleyball'], null), surface(['curling'], null), surface(['multi'], null, 60)], ['undefined', 'undefined', 'undefined']);
});

test('how many baskets are mapped goes with the court', () => {
  const baskets = (hoops: number | null) => place([pitch('w1', block(0, 0, 28, 15), { sports: ['basketball'], surface: null, hoops })]).objects[0]!.hoops;
  assert.deepEqual([baskets(1), baskets(0), baskets(null)], [1, 0, undefined]);
});

test('courts on one ground: one court of several stays, and the smaller one has no floor of its own', () => {
  const tennis = (osm: string, r: [number, number][], more: Partial<MappedPitch> = {}) => pitch(osm, r, { sports: ['tennis'], surface: 'clay', ...more });
  // the whole ground and its two courts
  assert.deepEqual(place([tennis('w1', block(0, 0, 36, 33), { shape: 'area' }), tennis('w2', block(6, 2, 30, 13)), tennis('w3', block(6, 19, 30, 30))]).objects.map((o) => o.osm), ['w2', 'w3']);
  // a basketball court on a floor for several sports: that one keeps the football
  const [large, small] = place([pitch('w1', block(0, 0, 44, 26), { sports: ['multi'], surface: 'tartan' }), pitch('w2', block(2, 2, 17, 24), { sports: ['basketball'], surface: 'asphalt' })]).objects;
  assert.deepEqual([small!.osm, small!.surface, small!.sports, large!.osm, large!.surface, large!.sports], ['w2', undefined, ['basketball'], 'w1', 'tartan', ['soccer']]);
});

test('fences: where the map has them, open for a road, and high as mapped', () => {
  const fence = (more: Partial<MappedPitchFence> = {}): MappedPitchFence => ({ osm: 'w9', height: null, line: block(0, 0, 40, 20), ...more });
  const [o] = place([], { fences: [fence()] }).objects;
  assert.deepEqual([o!.kind, o!.osm, o!.x, o!.z, o!.height, o!.guessed, o!.paths!.length], ['pitch-fence', 'w9', 20, -10, 4, ['height'], 1]);
  assert.deepEqual(o!.paths![0]!.slice(0, 2), [-20, 10]);
  assert.deepEqual([place([], { fences: [fence({ height: 3 })] }).objects[0]!.height, place([], { fences: [fence()] }, [row('a', [[20, -80], [20, 80]])]).objects[0]!.paths!.length], [3, 3]);
  // none without data
  assert.ok(!place([pitch('w1', block(0, 0, 28, 15), { sports: ['basketball'] })]).objects.some((x) => x.kind === 'pitch-fence'));
});

test('hockey is a rink to its boards, "field hockey" too on a hard floor, and none beside other sports', () => {
  const of = (sports: string[], surface: string | null, r = block(0, 0, 20, 40)) => {
    const [o] = place([pitch('w1', r, { sports, surface, shape: 'area' })]).objects;
    return [groundOf(o!.sports!, o!.surface, o!.width ?? 0), o!.length, o!.border, o!.surface];
  };
  const rink = { sort: 'court', courts: ['hockey'] };
  for (const sport of ['hockey', 'inline_hockey', 'roller_hockey', 'ice_hockey', 'field_hockey']) assert.deepEqual(of([sport], null), [rink, 40, 0, 'asphalt'], sport);
  assert.deepEqual(of(['ice_hockey'], 'ice'), [rink, 40, 0, 'ice']);
  assert.deepEqual(of(['field_hockey'], 'artificial_turf', block(0, 0, 55, 91))[0], { sort: 'other' });
  assert.deepEqual(of(['basketball', 'hockey'], 'asphalt')[0], { sort: 'court', courts: ['basketball'] });
});

test('a skatepark has a floor of asphalt where nobody says it', () => {
  assert.deepEqual([null, 'concrete'].map((surface) => place([pitch('w1', block(0, 0, 20, 40), { sports: ['skateboard'], surface, shape: 'area' })]).objects.map((o) => [o.surface, o.guessed])[0]), [['asphalt', ['surface']], ['concrete', undefined]]);
});
