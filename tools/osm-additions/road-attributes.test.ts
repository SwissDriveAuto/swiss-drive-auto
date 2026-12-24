/** Lanes, widths and directions of OpenStreetMap roads on the lines of swissTLM3D, on made-up streets. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGpkgLines } from '../map/geopackage.ts';
import { gpkgLine } from '../map/test-helpers.ts';
import { LocalMap } from '../osm-import/features.ts';
import type { OsmExtract, Tags } from '../osm-import/pbf.ts';
import { roadCutOf } from './cut.ts';
import type { RoadAttributes } from './format.ts';
import { laneCount, laneRuns, matchRoads, metres, valuesOf } from './road-attributes.ts';

type XY = readonly [number, number];
const [E, N] = [2600000, 1200000];

/** An extract whose degrees are LV95 metres already: ways by their number, points from the centre. */
function osm(ways: Record<number, readonly [Tags, readonly XY[]]>): LocalMap {
  const positions = new Map<number, [number, number]>();
  const byId = new Map(Object.entries(ways).map(([id, [tags, pts]]) => [Number(id), { id: Number(id), tags, refs: pts.map(([x, y], i) => (positions.set(Number(id) * 100 + i, [E + x, N + y]), Number(id) * 100 + i)) }]));
  return new LocalMap({ positions, nodes: [], ways: byId, relations: [] } as unknown as OsmExtract, { fromWgs84: ({ lon, lat }: { lon: number; lat: number }) => ({ e: lon, n: lat }) } as unknown as ConstructorParameters<typeof LocalMap>[1]);
}
const row = (uuid: string, points: readonly XY[], more: Record<string, unknown> = {}): Record<string, unknown> => ({ uuid, geom: gpkgLine(points.map(([x, y]) => [E + x, N + y, 500] as const)), objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Falsch', kreisel: 'Falsch', verkehrsbedeutung: 'k_W', ...more });
const MOTORWAY = { objektart: 'Autobahn', richtungsgetrennt: 'Wahr' };
const RAMP = { objektart: 'Ausfahrt', richtungsgetrennt: 'Wahr' };
const motorway = (lanes: number): Tags => ({ highway: 'motorway', oneway: 'yes', lanes: String(lanes) });
const attributes = (map: LocalMap, rows: Record<string, unknown>[]): Record<string, RoadAttributes | undefined> => Object.fromEntries(matchRoads(map, rows).lines.map((m) => [m.line.uuid, m.value]));

test('tags: only whole lanes and plausible widths, and the lanes per direction when they add up', () => {
  assert.deepEqual(['2', '2.5', '0', '2;3', undefined].map(laneCount), [2, undefined, undefined, undefined, undefined]);
  assert.deepEqual(['6.5', '7 m', '5,5', '0.5', "12'", undefined].map(metres), [6.5, 7, 5.5, undefined, undefined, undefined]);
  const three = { lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1' };
  assert.equal(valuesOf(three, 0, false).forward, 2);
  assert.equal(valuesOf(three, 0, true).forward, 1, 'drawn the other way round');
  assert.equal(valuesOf({ lanes: '3', 'lanes:backward': '1' }, 0, false).forward, 2);
  assert.equal(valuesOf({ lanes: '4', 'lanes:forward': '1', 'lanes:backward': '1' }, 0, false).forward, null, 'a middle lane for both');
  assert.deepEqual([valuesOf({ lanes: '1' }, 1, true).oneWay, valuesOf({ lane_markings: 'no' }, 0, false).painted], [-1, false]);
});

test('a carriageway takes the lanes of its own road, and a side road never those of the motorway beside it', () => {
  const map = osm({ 1: [motorway(3), [[0, -5.7], [400, -5.7]]], 2: [{ highway: 'service', lanes: '1' }, [[0, -16], [400, -16]]], 3: [motorway(2), [[400, 7.6], [0, 7.6]]] });
  const got = attributes(map, [row('east', [[0, 0], [400, 0]], MOTORWAY), row('west', [[400, 3.8], [0, 3.8]], MOTORWAY), row('side', [[0, -12], [400, -12]], { objektart: '3m Strasse' }), row('nothing', [[0, -9], [400, -9]], { objektart: '4m Strasse' })]);
  assert.deepEqual([got.east?.lanes, got.west?.lanes, got.side?.lanes, got.nothing?.lanes], [3, 2, 1, undefined]);
});

test('an interchange that is a ramp in OpenStreetMap gives its lanes, but not beside the motorway itself', () => {
  const link = { highway: 'motorway_link', oneway: 'yes', lanes: '1' };
  const pts: XY[] = [[0, -2], [300, -2]];
  const line = row('m', [[0, 0], [300, 0]], MOTORWAY);
  assert.equal(attributes(osm({ 1: [link, pts] }), [line]).m?.lanes, 1);
  assert.equal(attributes(osm({ 1: [link, pts], 2: [motorway(2), [[0, -11], [300, -11]]] }), [line]).m, undefined);
});

test('two roads that could both be the one give nothing; a street that is two roads in one source has the lanes of both', () => {
  const line = row('a', [[0, 0], [300, 0]]);
  const two = (l1: string, l2: string) => osm({ 1: [{ highway: 'residential', lanes: l1 }, [[0, 2], [300, 2]]], 2: [{ highway: 'residential', lanes: l2 }, [[0, -2.5], [300, -2.5]]] });
  assert.equal(attributes(two('2', '3'), [line]).a, undefined);
  assert.equal(attributes(two('2', '2'), [line]).a?.lanes, 2, 'the same on both');
  const carriageways = (l1: string, l2: string | undefined, y = 4) => osm({ 1: [{ highway: 'primary', oneway: 'yes', lanes: l1 }, [[0, -y], [300, -y]]], 2: [{ highway: 'primary', oneway: 'yes', ...(l2 ? { lanes: l2 } : {}) }, [[300, y], [0, y]]] });
  const both = attributes(carriageways('2', '1'), [line]).a!;
  assert.deepEqual([both.lanes, both.forward, both.oneWay], [3, 2, 0]);
  assert.equal(attributes(carriageways('2', undefined), [line]).a, undefined, 'only one of the two is counted');
  assert.equal(attributes(carriageways('2', '1', -4), [line]).a, undefined, 'not the two directions of one road: each would drive on the left');
  const half = (tags: Tags) => attributes(osm({ 1: [{ highway: 'primary', ...tags }, [[0, -2], [300, -2]]] }), [row('d', [[0, 0], [300, 0]], { richtungsgetrennt: 'Wahr' })]).d;
  assert.deepEqual([half({ lanes: '4' })!.lanes, half({ lanes: '4' })!.oneWay], [2, 1], 'one direction of a road that is one line');
  assert.equal(half({ lanes: '3', 'lanes:forward': '1', 'lanes:backward': '2' })!.lanes, 1);
  assert.equal(half({ lanes: '3' }), undefined);
  const access = attributes(osm({ 1: [{ highway: 'trunk', oneway: 'yes', lanes: '2' }, [[0, -3], [300, -3]]], 2: [{ highway: 'trunk', oneway: 'yes', lanes: '1' }, [[300, 3], [0, 3]]], 3: [{ highway: 'motorway_link', oneway: 'yes', lanes: '1' }, [[250, -8], [300, -8]]] }), [row('z', [[0, 0], [300, 0]], { objektart: 'Zufahrt', verkehrsbedeutung: 'Hochleistungsstrasse' })]).z;
  assert.equal(access?.lanes, 3, 'the access road of a motorway, also with a ramp beside a part of it');
});

test('a strip between two carriageways that have lines of their own takes none of their lanes', () => {
  const way = (lanes: string): Tags => ({ highway: 'primary', oneway: 'yes', lanes });
  const map = osm({ 1: [way('2'), [[0, -5], [300, -5]]], 2: [way('2'), [[300, 5], [0, 5]]] });
  const strip = row('strip', [[0, 0], [300, 0]]);
  assert.equal(attributes(map, [strip]).strip?.lanes, 4, 'the only line there is both of them');
  const divided = { richtungsgetrennt: 'Wahr', objektart: '6m Strasse' };
  const got = attributes(map, [strip, row('east', [[0, -2], [300, -2]], divided), row('west', [[300, 2], [0, 2]], divided)]);
  assert.deepEqual([got.strip?.lanes, got.east?.lanes, got.west?.lanes], [undefined, 2, 2]);
});

test('a line takes a value when most of it found its road; gaps and short odd pieces take that of the road on both sides', () => {
  const lanes = (n: number, a: number, b: number) => [motorway(n), [[a, -3.9], [b, -3.9]]] as const;
  const pieces = [[0, 300], [300, 340], [340, 700], [700, 1000], [1000, 1300], [1300, 1900], [1900, 2300]];
  const rows = pieces.map(([a, b], i) => row(`p${i}`, [[a!, 0], [b!, 0]], MOTORWAY));
  // p1 has one lane more for 40 m, p3 no road for 300 m, p5 none for 600 m
  const got = attributes(osm({ 1: lanes(2, 0, 300), 2: lanes(3, 300, 340), 3: lanes(2, 340, 700), 4: lanes(2, 1000, 1300), 5: lanes(2, 1900, 2300) }), rows);
  assert.deepEqual(rows.map((_, i) => got[`p${i}`]?.lanes), [2, 2, 2, 2, 2, undefined, 2]);
  assert.deepEqual([got.p0!.share > 0.9, got.p1!.share < 0.9, got.p3!.share], [true, true, 0]);
  const longer = attributes(osm({ 1: lanes(2, 0, 300), 2: lanes(3, 300, 360), 3: lanes(2, 360, 700) }), [[0, 300], [300, 360], [360, 700]].map(([a, b], i) => row(`p${i}`, [[a!, 0], [b!, 0]], MOTORWAY)));
  assert.deepEqual([0, 1, 2].map((i) => longer[`p${i}`]?.lanes), [2, 3, 2], 'on a motorway 60 m are enough for a lane');
  const half = attributes(osm({ 1: lanes(2, 0, 100) }), [rows[0]!]);
  assert.equal(half.p0, undefined, 'a third of the line');
});

test('pieces that take turns stay as they are mapped, in whatever order and direction the block sees them', () => {
  const lanes = (n: number, a: number, b: number) => [{ highway: 'primary', lanes: String(n) }, [[a, 0], [b, 0]]] as const;
  const map = osm({ 1: lanes(2, 0, 400), 2: lanes(3, 400, 480), 3: lanes(2, 480, 560), 4: lanes(3, 560, 960) });
  const rows = [[0, 400], [400, 480], [480, 560], [560, 960]].map(([a, b], i) => row(`p${i}`, [[a!, 0], [b!, 0]], { objektart: '10m Strasse' }));
  for (const order of [rows, [...rows].reverse()]) {
    const got = attributes(map, order);
    assert.deepEqual([0, 1, 2, 3].map((i) => got[`p${i}`]?.lanes), [2, 3, 2, 3]);
  }
});

test('a filled gap has the directions of the road beside it, also where its line is drawn the other way', () => {
  const pieces: [number, number][] = [[0, 300], [300, 400], [700, 400], [700, 1000]];
  const around = (tags: Tags) => {
    const road = (a: number, b: number) => [{ highway: 'primary', ...tags }, [[a, 0], [b, 0]]] as const;
    // nothing is mapped from 300 to 700
    const rows = pieces.map(([a, b], i) => row(`p${i}`, [[a, 0], [b, 0]], { objektart: '10m Strasse' }));
    return [rows, [...rows].reverse()].map((order) => {
      const got = attributes(osm({ 1: road(0, 300), 2: road(700, 1000) }), order);
      return pieces.map((_, i) => [got[`p${i}`]?.oneWay, got[`p${i}`]?.forward]);
    });
  };
  for (const got of around({ lanes: '3', oneway: 'yes' })) assert.deepEqual(got, [[1, null], [1, null], [-1, null], [1, null]]);
  for (const got of around({ lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1' })) assert.deepEqual(got, [[0, 2], [0, 2], [0, 1], [0, 2]]);
});

test('two neighbour blocks give a road at their border the same lanes and the same room', () => {
  // a road of short pieces with other lanes in turn, gaps and a wall road beside it, over the edge at 0
  const steps = [2, 2, 3, 2, 3, 0, 3, 2, 0, 2, 3, 3, 2, 2, 3, 0, 3];
  const at = (i: number) => (i - steps.length / 2) * 90;
  const map = osm(Object.fromEntries(steps.flatMap((n, i) => (n ? [[i + 1, [{ highway: 'primary', lanes: String(n), ...(n === 3 ? { 'lanes:forward': '2' } : {}) }, [[at(i), 0], [at(i + 1), 0]]] as const]] : []))));
  const all = [
    ...steps.map((_, i) => row(`p${String(i).padStart(2, '0')}`, i % 3 ? [[at(i), 0], [at(i + 1), 0]] : [[at(i + 1), 0], [at(i), 0]], { objektart: '8m Strasse' })),
    ...[-500, -40, 200].map((x) => ({ ...row(`wall${x}`, [], { objektart: '4m Strasse' }), geom: gpkgLine([[E + x, N + 7.3, 502], [E + x + 130, N + 7.3, 502]]) })),
  ];
  const reach = 700;
  const block = (from: number, to: number, turn: boolean) => {
    const rows = all.filter((r) => { const x = parseGpkgLines(r.geom as Uint8Array)[0]!; return Math.max(x[0]!, x[x.length - 3]!) >= E + from && Math.min(x[0]!, x[x.length - 3]!) <= E + to; });
    return attributes(map, turn ? [...rows].reverse() : rows);
  };
  const [west, east] = [block(-5000, reach, false), block(-reach, 5000, true)];
  // the lines that the builds of both blocks read near their border
  const both = steps.flatMap((_, i) => (at(i) >= -100 && at(i) <= 100 ? [`p${String(i).padStart(2, '0')}`] : []));
  assert.ok(both.length >= 2);
  for (const id of both) assert.deepEqual(west[id], east[id], id);
  assert.ok(Object.values(west).some((v) => v?.room));
});

test('two ramps side by side in opposite directions get no wider than there is room, one alone or beside its own direction does', () => {
  const ways = (y: number, back: boolean) => osm({ 1: [{ highway: 'motorway_link', oneway: 'yes', lanes: '2' }, [[0, 0], [300, 0]]], 2: [{ highway: 'motorway_link', oneway: 'yes', lanes: '1' }, back ? [[300, y], [0, y]] : [[0, y], [300, y]]] });
  const down = row('down', [[0, 0], [300, 0]], RAMP);
  const beside = (y: number, back: boolean) => row('beside', back ? [[300, y], [0, y]] : [[0, y], [300, y]], RAMP);
  const room = (y: number, back = true) => attributes(ways(y, back), [down, beside(y, back)]).down?.room;
  // each is 6 m wide, on the right of its line, and gets wider on that side: their outer edges are 0, 2 and 3.5 m apart
  assert.deepEqual([room(-12), room(-14), room(-15.5)], [6, 8, null]);
  assert.equal(room(7), null, 'inner edge to inner edge');
  assert.equal(room(-12, false), null, 'they can be about to merge');
  assert.equal(attributes(ways(40, true), [down]).down?.room, null);
});

test('a road gets no wider than there is room beside a road or a path at another height', () => {
  const at = (uuid: string, points: readonly (readonly [number, number, number])[], more: Record<string, unknown> = {}) => ({ ...row(uuid, [], more), geom: gpkgLine(points.map(([x, y, z]) => [E + x, N + y, z] as const)) });
  const map = osm({ 1: [{ highway: 'primary', lanes: '2' }, [[0, 0], [400, 0]]] });
  const main = at('main', [[0, 0, 500], [400, 0, 500]], { objektart: '4m Strasse' });
  // from 5 m to 6.2 m: 0.6 m on each side; the path beside it is 1.2 m wide
  const room = (y: number, z: number, more: Record<string, unknown> = { objektart: '1m Weg' }) => attributes(map, [main, at('other', [[100, y, z], [200, y, z]], more)]).main?.room;
  assert.deepEqual([room(3.4, 501), room(3.4, 499), room(-3.4, 501)], [5.6, 5.6, 5.6]);
  assert.deepEqual([room(3.4, 500.2), room(4, 501)], [null, null], 'on the same height, or far enough away');
  assert.equal(room(3, 501), 5, 'the width of its class, when they touch already');
  // over it: a wall road stands in the way at any height, a bridge only when no car fits under it
  assert.deepEqual([room(3.4, 506), room(3.4, 506, { objektart: '1m Weg', kunstbaute: 'Bruecke' }), room(3.4, 502, { objektart: '1m Weg', kunstbaute: 'Bruecke' })], [5.6, null, 5.6]);
  // across it
  const across = (z: number) => attributes(map, [main, at('other', [[200, -50, z], [200, 50, z]], { objektart: '3m Strasse', kunstbaute: 'Bruecke' })]).main?.room;
  assert.deepEqual([across(506), across(502)], [null, 5]);
  // a path under it, and a street that passes the corner of the road just before its bridge
  const under = (z: number) => attributes(map, [main, at('other', [[200, -50, z], [200, 50, z]], { objektart: '1m Weg', kunstbaute: 'Unterfuehrung' })]).main?.room;
  assert.deepEqual([under(497.5), under(498.5)], [null, 5]);
  const corner = (bridge: string) => attributes(map, [main, at('on', [[400, 0, 500], [450, 0, 500]], { objektart: '4m Strasse', kunstbaute: bridge }), at('other', [[395, -50, 494], [395, 50, 494]], { objektart: '3m Strasse' })]).main?.room;
  assert.deepEqual([corner('Bruecke'), corner('Keine')], [null, 5]);
  // one that branches off: only where it is far from their node
  const branch = (length: number) => attributes(map, [main, at('other', [[0, 0, 500], [20, 3.4, 501], [length, 3.4, 501]], { objektart: '1m Weg' })]).main?.room;
  assert.deepEqual([branch(120), branch(300)], [null, 5.6]);
});

test('two roads at different heights that both get wider share the space between them', () => {
  const at = (uuid: string, y: number, z: number) => ({ ...row(uuid, [], { objektart: '4m Strasse' }), geom: gpkgLine([[E, N + y, z], [E + 300, N + y, z]]) });
  const map = osm({ 1: [{ highway: 'primary', lanes: '2' }, [[0, 0], [300, 0]]], 2: [{ highway: 'primary', lanes: '2' }, [[0, 5.6], [300, 5.6]]] });
  const got = attributes(map, [at('a', 0, 500), at('b', 5.6, 502)]);
  assert.deepEqual([got.a?.room, got.b?.room], [5.6, 5.6]);
});

test('the pieces of one line get one row, the value of the longest, with the least room of all', () => {
  const link = { highway: 'motorway_link', oneway: 'yes' };
  const map = osm({ 1: [{ ...link, lanes: '1' }, [[0, 0], [100, 0]]], 2: [{ ...link, lanes: '2' }, [[200, 0], [500, 0]]], 3: [link, [[60, -14], [0, -14]]] });
  const rows = [row('a', [[200, 0], [500, 0]], RAMP), row('a', [[0, 0], [100, 0]], RAMP), row('back', [[60, -14], [0, -14]], RAMP)];
  const rect = { minE: E, minN: N - 50, maxE: E + 500, maxN: N + 50 };
  for (const order of [rows, [...rows].reverse()]) assert.deepEqual(roadCutOf(map, order, rect).rows.filter((r) => r.uuid === 'a').map((r) => [r.lanes, r.room]), [[2, 8]]);
});

test('no lanes for a ring, a path or a connector', () => {
  const map = osm({ 1: [{ highway: 'primary', lanes: '2' }, [[0, 0], [300, 0]]] });
  const pts: XY[] = [[0, 0], [300, 0]];
  assert.deepEqual(attributes(map, [row('ring', pts, { kreisel: 'Wahr' }), row('path', pts, { objektart: '2m Weg' }), row('tie', pts, { objektart: 'Verbindung', belagsart: 'k_W', kunstbaute: 'k_W', richtungsgetrennt: 'k_W' })]), {});
});

test('the cut lists what found no road, in both directions, and is the same in any order of the lines', () => {
  const map = osm({ 1: [{ highway: 'primary', lanes: '2' }, [[0, 0], [300, 0]]], 2: [{ highway: 'residential' }, [[0, 80], [120, 80]]], 3: [{ highway: 'service' }, [[0, 120], [90, 120]]] });
  const rows = [row('found', [[0, 0], [300, 0]]), row('alone', [[0, 40], [200, 40]], { objektart: '4m Strasse' })];
  const rect = { minE: E - 10, minN: N - 10, maxE: E + 400, maxN: N + 200 };
  const cut = roadCutOf(map, rows, rect);
  assert.deepEqual(cut.unmatched, [{ side: 'osm', id: 'w2', kind: 'residential', length: 120 }, { side: 'tlm', id: 'alone', kind: '4m Strasse', length: 200 }]);
  assert.deepEqual(cut.classes.map((c) => `${c.side} ${c.kind} ${c.foundLines}/${c.lines} ${c.foundLength}/${c.length} ${c.lanesLength}`), ['osm primary 1/1 300/300 300', 'osm residential 0/1 0/120 0', 'osm service 0/1 0/90 0', 'tlm 4m Strasse 0/1 0/200 0', 'tlm 6m Strasse 1/1 300/300 300']);
  assert.deepEqual(roadCutOf(map, rows.toReversed(), rect), cut);
});

test('a divided street and a ramp have the room for their lanes measured where they are drawn, on the right of their line', () => {
  const oneway = (lanes: string): Tags => ({ highway: 'primary', oneway: 'yes', lanes });
  const DIVIDED = { objektart: '6m Strasse', richtungsgetrennt: 'Wahr' };
  // the inner edges of the two carriageways are 2 m apart, and each has its room on the outside
  const map = osm({ 1: [oneway('3'), [[0, -4], [400, -4]]], 2: [oneway('3'), [[400, 6], [0, 6]]] });
  const got = attributes(map, [row('east', [[0, 0], [400, 0]], DIVIDED), row('west', [[400, 2], [0, 2]], DIVIDED)]);
  assert.deepEqual([got.east?.lanes, got.east?.room, got.west?.lanes, got.west?.room], [3, null, 3, null]);
  // a two-way road beside its outer edge is in the way: 7 m wide, and 0.8 m to the next
  const beside = attributes(osm({ 1: [oneway('3'), [[0, -4], [400, -4]]] }), [row('east', [[0, 0], [400, 0]], DIVIDED), row('road', [[0, -11.3], [400, -11.3]])]);
  assert.ok(beside.east?.room && beside.east.room >= 7 && beside.east.room <= 7.8, `room ${beside.east?.room}`);
});

test('a carriageway says where its lanes change along the line', () => {
  assert.deepEqual(laneRuns([2, 2, 2, 2, 2, 2, 3, 3, null, 3, 3, 3], 120), [[0, 2], [60, 3]]);
  assert.deepEqual(laneRuns([null, 2, 2, 2, 2, 3, 2, 2, 2, 2, 2, 2], 120), undefined, 'a short stretch goes to its neighbours');
  const map = osm({ 1: [motorway(2), [[0, -5.7], [600, -5.7]]], 2: [motorway(3), [[600, -5.7], [800, -5.7]]], 3: [motorway(2), [[800, -5.7], [1200, -5.7]]] });
  const got = attributes(map, [row('east', [[0, 0], [1200, 0]], MOTORWAY)]).east!;
  assert.equal(got.lanes, 2);
  assert.deepEqual(got.runs?.map(([, lanes]) => lanes), [2, 3, 2]);
  assert.ok(got.runs!.every(([at], i) => Math.abs(at - [0, 600, 800][i]!) <= 10));
});
