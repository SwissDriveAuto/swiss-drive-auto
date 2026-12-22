import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import { buildRoadNetwork, profileAt, type NetLine } from '../map/road-network.ts';
import type { RoadLine } from '../map/roads.ts';
import { buildGraph, classifyNavRoad, componentSizes } from '../map/world/navmap.ts';
import { joinRoadOf, joinRoads, type JoinRoad } from './joins.ts';

/** An invented border: the line E = 0, with the country in the west. */
const toBorder = ([e]: readonly [number, number], reach: number): number => (Math.abs(e) <= reach ? Math.abs(e) : Infinity);
const flat = (...p: [number, number, number][]): number[] => p.flat();
const road = (line: number[], more: Partial<JoinRoad> = {}): JoinRoad => ({ line, width: 7, oneWay: false, own: false, ...more });
const join = (swiss: JoinRoad[], open: JoinRoad[], ground: (e: number, n: number) => number = () => 0) => joinRoads(swiss, open, toBorder, ground);
const start = (l: number[] | undefined): number[] => l!.slice(0, 3);
const end = (l: number[] | undefined): number[] => l!.slice(-3);
/** Steepest slope between two points of a line, and its sharpest turn. */
const steepest = (l: readonly number[]): number => {
  let out = 0;
  for (let i = 3; i < l.length; i += 3) out = Math.max(out, Math.abs(l[i + 2]! - l[i - 1]!) / Math.hypot(l[i]! - l[i - 3]!, l[i + 1]! - l[i - 2]!));
  return out;
};

const AREA: Rect = { minE: -400, minN: -200, maxE: 400, maxN: 200 };
const drawn = (r: JoinRoad, line: number[]): RoadLine => ({ kind: '6m Strasse', surface: 'paved', width: r.width, carried: r.own, markings: 'none', axisOffset: 0, points: line });
/** The network the map build makes of the joined roads. */
const network = (swiss: JoinRoad[], open: JoinRoad[], ground: (e: number, n: number) => number) => {
  const j = join(swiss, open, ground);
  const lines = [...swiss.flatMap((r, i) => (j.split.get(i) ?? [r.line]).map((l) => drawn(r, l))), ...open.flatMap((r, i) => (j.open[i] ? [drawn(r, j.open[i]!)] : []))];
  return { net: buildRoadNetwork(lines, AREA, { heightAt: ground }), lines };
};
/** The road heights every metre from west to east, over lines that each run eastwards. */
const heightsAlong = (lines: readonly NetLine[]): number[] =>
  [...lines].sort((a, b) => a.pts[0]![0] - b.pts[0]![0]).flatMap((l) => Array.from({ length: Math.floor(l.length) + 1 }, (_, s) => profileAt(l.profile, s).h));

test('a road that crosses the border becomes one road, without a gap or a step', () => {
  const ground = (e: number): number => 100 + 0.02 * e;
  const swiss = [road(flat([-300, 0, 94], [-100, 0, 98], [0, 0, 100.4]))];
  const open = [road(flat([0, 3, 100], [150, 3, 103])), road(flat([150, 3, 103], [300, 3, 106]))];
  const j = join(swiss, open, ground);
  assert.deepEqual([j.joined, j.doubles, j.loose, j.split.size], [1, 0, 0, 0]);
  assert.deepEqual(start(j.open[0]), [0, 0, 100.4]);
  // the sideways move and the height fade out along the road
  assert.deepEqual(end(j.open[0]).map((v) => +v.toFixed(6)), [150, 3, 103]);
  assert.ok(steepest(j.open[0]!) < 0.06);
  assert.deepEqual(j.open[1], open[1]!.line);

  const { net, lines } = network(swiss, open, ground);
  const node = net.nodes.find((n) => n.p[0] === 0)!;
  assert.deepEqual([node.kind, node.ends.length], ['join', 2]);
  const h = heightsAlong(net.lines);
  for (let i = 1; i < h.length; i++) assert.ok(Math.abs(h[i]! - h[i - 1]!) < 0.05, `a step of ${h[i]! - h[i - 1]!} m`);
  // the route graph goes across
  const nav = classifyNavRoad({ objektart: '6m Strasse' })!;
  assert.equal(componentSizes(buildGraph(lines.map((l) => ({ ...nav, points: l.points })), { e0: 0, n0: 0, h0: 0 } as Parameters<typeof buildGraph>[1])).length, 1);
});

test('a bridge across the border goes straight from the shore to the join, whatever the ground does', () => {
  // the river bed lies 6 m under the shores; the open half was guessed from it at the border
  const ground = (e: number): number => (Math.abs(e) < 40 ? 94 : 100);
  const swiss = [road(flat([-200, 0, 100], [-45, 0, 100])), road(flat([-45, 0, 100], [0, 0, 100.3]), { own: true })];
  // with a piece of less than a metre at the border
  const open = [road(flat([0, 0.2, 95], [0.3, 0.2, 95.03]), { own: true }), road(flat([0.3, 0.2, 95.03], [45, 0.2, 100]), { own: true }), road(flat([45, 0.2, 100], [200, 0.2, 100]))];
  const j = join(swiss, open, ground);
  assert.equal(j.joined, 1);
  const deck = [...j.open[0]!, ...j.open[1]!.slice(3)];
  assert.deepEqual(start(deck), [0, 0, 100.3]);
  assert.ok(Math.abs(end(deck)[2]! - 100) < 1e-6, 'the shore keeps its height');
  for (let i = 0; i < deck.length; i += 3) assert.ok(Math.abs(deck[i + 2]! - (100.3 - (0.3 * deck[i]!) / 45)) < 0.05, `${deck[i + 2]} at ${deck[i]}`);

  const h = heightsAlong(network(swiss, open, ground).net.lines);
  assert.ok(Math.min(...h) > 99.8 && Math.max(...h) < 100.5, `${Math.min(...h)} to ${Math.max(...h)}`);
  for (let i = 1; i < h.length; i++) assert.ok(Math.abs(h[i]! - h[i - 1]!) < 0.05);
});

test('a short bridge that would get too steep takes its shore along', () => {
  const swiss = [road(flat([-50, 0, 103], [0, 0, 103]), { own: true })];
  const open = [road(flat([0, 0, 100], [10, 0, 100]), { own: true }), road(flat([10, 0, 100], [300, 0, 100]))];
  const j = join(swiss, open, () => 100);
  assert.ok(Math.abs(end(j.open[0])[2]! - 102.4) < 1e-6);
  assert.equal(start(j.open[1])[2], end(j.open[0])[2]);
  assert.ok(steepest(j.open[1]!) < 0.07);
  assert.equal(end(j.open[1])[2], 100);
});

test('the open end beside a Swiss line that runs on is cut off, a gap is closed', () => {
  const swiss = [road(flat([-100, 0, 0], [0, 0, 0]))];
  // the border runs aslant between the two lines: 12 m of overlap, then 12 m of gap
  const over = joinRoads(swiss, [road(flat([-12, 2, 0], [-4, 2, 0])), road(flat([-4, 2, 0], [200, 2, 0]))], () => 0, () => 0);
  assert.equal(over.open[0], undefined);
  assert.deepEqual(start(over.open[1]), [0, 0, 0]);
  assert.ok(over.open[1]!.every((v, i) => i % 3 !== 0 || i === 0 || v > over.open[1]![i - 3]!), 'never backwards');
  const gap = joinRoads(swiss, [road(flat([12, 2, 0], [200, 2, 0]))], () => 0, () => 0).open[0]!;
  assert.deepEqual(gap.slice(0, 6), [0, 0, 0, 12, 0, 0]);
});

test('a piece beside a Swiss line beyond the border is left out, and the road behind it joined', () => {
  // the Swiss line leaves the country for 40 m and comes back; so does the open one, with a side road
  const swiss = [road(flat([-50, 0, 0], [15, 20, 0], [-50, 40, 0]))];
  const open = [road(flat([0, 17, 0], [17, 21, 0])), road(flat([17, 21, 0], [0, 27, 0])), road(flat([17, 21, 0], [200, 21, 0]))];
  const j = join(swiss, open);
  assert.deepEqual([j.doubles, j.joined, j.open[0], j.open[1]], [2, 1, undefined, undefined]);
  // the Swiss line gets a node where the side road meets it
  const [a, b] = j.split.get(0)!;
  assert.deepEqual(end(a), start(j.open[2]));
  assert.deepEqual(start(b), start(j.open[2]));
  assert.deepEqual([start(a), end(b)], [[-50, 0, 0], [-50, 40, 0]]);
});

test('two carriageways each find their own, by the direction of travel', () => {
  const one = { oneWay: true };
  // drawn close together, and the open pair shifted towards the wrong one
  const swiss = [road(flat([-100, 0, 0], [0, 0, 0]), one), road(flat([0, 3, 0], [-100, 3, 0]), one)];
  const open = [road(flat([200, 0.5, 0], [0, 0.5, 0]), one), road(flat([0, -2.5, 0], [200, -2.5, 0]), one)];
  const j = join(swiss, open);
  assert.deepEqual(end(j.open[0]), [0, 3, 0]);
  assert.deepEqual(start(j.open[1]), [0, 0, 0]);
});

test('roads that are not the same stay apart, and a scrap between two cuts is left out', () => {
  const path = { width: 1.2 };
  const swiss = [road(flat([-100, 0, 0], [0, 0, 0]), path), road(flat([-100, 100, 0], [0, 100, 0]))];
  // a road ends beside a path; another too far away; a scrap; a longer piece
  const open = [road(flat([0, 5, 0], [40, 100, 0])), road(flat([0, 115, 0], [200, 115, 0])), road(flat([0, -50, 0], [3, -45, 0], [0, -40, 0])), road(flat([0, -190, 0], [60, -150, 0], [0, -100, 0]))];
  const j = join(swiss, open);
  assert.deepEqual([j.joined, j.doubles, j.loose], [0, 1, 4]);
  assert.deepEqual(j.open, [open[0]!.line, open[1]!.line, undefined, open[3]!.line]);
});

test('a second road at the border joins the Swiss node that has a partner already', () => {
  const j = join([road(flat([-100, 0, 5], [0, 0, 5]))], [road(flat([0, 0.5, 0], [200, 0, 0])), road(flat([0, 1, 0], [150, 150, 0]))]);
  assert.equal(j.joined, 2);
  assert.deepEqual([start(j.open[0]), start(j.open[1])], [[0, 0, 5], [0, 0, 5]]);
});

test('what the joins read of a road row', () => {
  const line = flat([0, 0, 0], [1, 0, 0]);
  assert.deepEqual(joinRoadOf({ objektart: 'Autobahn', belagsart: 'Hart', kunstbaute: 'Bruecke', richtungsgetrennt: 'Wahr' }, line), { line, width: 11, oneWay: true, own: true });
  assert.equal(joinRoadOf({ objektart: 'Verbindung', belagsart: 'k_W' }, line), undefined);
  assert.equal(joinRoadOf({ objektart: 'Autofaehre' }, line), undefined);
});
