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
  assert.deepEqual(gap.slice(0, 3), [0, 0, 0]);
  assert.ok(gap.every((v, i) => i % 3 !== 1 || (v >= 0 && v <= 2)) && end(gap)[1] === 2);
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

test('only the part beside the Swiss line is cut off, and the road goes on from there', () => {
  // 40 m side by side; then the Swiss line turns back into the country and the open one goes on
  const swiss = [road(flat([-50, 0, 0], [5, 0, 0], [5, 40, 0], [-50, 40, 0]))];
  const j = join(swiss, [road(flat([0, -3, 0], [8, -1, 0], [8, 40, 0], [8, 49, 0])), road(flat([8, 49, 0], [8, 200, 0]))]);
  assert.deepEqual([j.doubles, j.joined], [1, 1]);
  assert.ok(start(j.open[0])[1]! > 30, `${j.open[0]}`);
  assert.deepEqual(end(j.open[0]), start(j.open[1]));
  assert.ok([...j.split.values()].flat().some((l) => end(l).join() === start(j.open[0]).join()));
});

test('a closed line that is a double is left out like any other', () => {
  const ring = flat([0, 0, 0], [4, 3, 0], [8, 0, 0], [4, -3, 0], [0, 0, 0]);
  const j = join([road(ring), road(flat([-50, 0, 0], [0, 0, 0]))], [road([...ring])]);
  assert.deepEqual([j.open[0], j.doubles], [undefined, 1]);
});

test('a road goes on as a road, not as the path that ends nearer', () => {
  const swiss = [road(flat([-100, 0, 0], [0, 0, 0]), { width: 1.2 }), road(flat([-100, 7, 0], [0, 7, 0]))];
  assert.deepEqual(start(join(swiss, [road(flat([0, 0.2, 0], [200, 0.2, 0]))]).open[0]), [0, 7, 0]);
});

test('a bridge does not join the road under it', () => {
  const swiss = [road(flat([-3, -100, 100], [-3, 100, 100]))];
  const at = (h: number) => join(swiss, [road(flat([0, 0, h], [80, 0, h]), { own: true })]);
  assert.deepEqual([at(106).joined, at(106).loose, at(106).split.size], [0, 1, 0]);
  assert.deepEqual([at(101).joined, at(101).split.size], [1, 1]);
});

test('the ground under a road that moves sideways counts once', () => {
  // the open road lies 6 m up a side slope; where it moves to, the ground has the height of the Swiss bridge
  const ground = (_: number, n: number): number => 100 + 0.5 * n;
  const moved = join([road(flat([-50, 0, 100], [0, 0, 100]), { own: true })], [road(flat([0, 6, 103], [200, 6, 103]))], ground).open[0]!;
  for (let i = 0; i < moved.length; i += 3) assert.ok(Math.abs(moved[i + 2]! - ground(0, moved[i + 1]!)) < 1e-6);
});

test('a deck stays straight over a gap', () => {
  const j = joinRoads([road(flat([-50, 0, 105], [0, 0, 105]), { own: true })], [road(flat([8, 0, 104.6], [88, 0, 100]), { own: true }), road(flat([88, 0, 100], [200, 0, 100]))], () => 0, () => 100);
  const deck = j.open[0]!;
  assert.equal(end(deck)[2], 100);
  for (let i = 0; i < deck.length; i += 3) assert.ok(Math.abs(deck[i + 2]! - (105 - (5 * deck[i]!) / 88)) < 1e-6);
});

test('a road carried on over a gap does not take a road along that ends there', () => {
  const swiss = [road(flat([-7, -60, 100], [-7, 0, 100]))];
  const other = flat([0, 0, 110], [80, 0, 110]);
  const j = join(swiss, [road(flat([0, 8, 100], [0, 100, 100])), road([...other], { own: true })]);
  assert.deepEqual([start(j.open[0]), j.open[1]], [[-7, 0, 100], other]);
});

test('a bridge and a road on the ground side by side each find their own kind', () => {
  const swiss = [road(flat([-60, 0, 100], [0, 0, 100])), road(flat([-60, 4, 108], [0, 4, 108]), { own: true })];
  const j = join(swiss, [road(flat([0, 0, 107], [90, 0, 107]), { own: true }), road(flat([0, 4, 100], [90, 4, 100]))]);
  assert.deepEqual([start(j.open[0]), start(j.open[1])], [[0, 4, 108], [0, 0, 100]]);
});

test('two carriageways that meet head to head stay apart, a slip road still joins', () => {
  const swiss = [road(flat([-100, 0, 0], [0, 0, 0]), { oneWay: true })];
  const at = (line: number[]) => join(swiss, [road(line, { oneWay: true })]);
  assert.deepEqual([at(flat([100, 2, 0], [0, 2, 0])).joined, at(flat([100, 2, 0], [0, 2, 0])).loose], [0, 1]);
  assert.equal(at(flat([0, 2, 0], [0, 100, 0])).joined, 1);
});

test('a bridge that ends at the far shore without a road there keeps its height', () => {
  const deck = join([road(flat([-50, 0, 103], [0, 0, 103]), { own: true })], [road(flat([0, 0, 100], [80, 0, 100]), { own: true })]).open[0]!;
  assert.deepEqual([start(deck)[2], end(deck)[2]], [103, 100]);
});

test('what the joins read of a road row', () => {
  const line = flat([0, 0, 0], [1, 0, 0]);
  assert.deepEqual(joinRoadOf({ objektart: 'Autobahn', belagsart: 'Hart', kunstbaute: 'Bruecke', richtungsgetrennt: 'Wahr' }, line), { line, width: 11, oneWay: true, own: true });
  assert.deepEqual(joinRoadOf({ objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Tunnel' }, line), { line, width: 7, oneWay: false, own: true, tunnel: true });
  assert.equal(joinRoadOf({ objektart: 'Verbindung', belagsart: 'k_W' }, line), undefined);
  assert.equal(joinRoadOf({ objektart: 'Autofaehre' }, line), undefined);
});

test('a lane that starts at the border beside a carriageway leaves it there', () => {
  const swiss = [road(flat([-200, 0, 108], [0, 0, 108]), { oneWay: true, own: true, width: 11 })];
  const onward = road(flat([0, 0, 108], [200, 0, 108]), { oneWay: true, own: true, width: 11 });
  const lane = (n: number, more: Partial<JoinRoad> = {}) => road(flat([0, n, 108.4], [150, n - 10, 108]), { oneWay: true, own: true, width: 4, ...more });
  const j = join(swiss, [lane(-8), lane(-11), onward]);
  assert.deepEqual([j.joined, j.loose], [3, 0]);
  assert.deepEqual([start(j.open[0]), start(j.open[1])], [[0, 0, 108], [0, 0, 108]]);
  assert.ok(steepest(j.open[0]!) < 0.06);
  // not against its traffic, not both ways, not further away, not in another direction
  const against = road(flat([150, -8, 108], [0, -8, 108.4]), { oneWay: true, own: true, width: 4 });
  const across = road(flat([0, -8, 108.4], [40, -100, 108]), { oneWay: true, own: true, width: 4 });
  for (const other of [against, across, lane(-8, { oneWay: false }), lane(-14)]) assert.equal(join(swiss, [other, onward]).joined, 1);
});

test('a slip road goes on at the Swiss one that ends further inside', () => {
  const slip = { oneWay: true, own: true, width: 6 };
  // the traffic leaves over the border; the Swiss slip road starts 24 m inside, beside the carriageway
  const swiss = [road(flat([0, 0, 108], [-200, 0, 108]), { oneWay: true, own: true, width: 11 }), road(flat([-24, 9, 107], [-120, 30, 104]), slip)];
  const j = join(swiss, [road(flat([90, 8, 109], [0, 8, 108]), slip), road(flat([200, 0, 108], [0, 0, 108]), { oneWay: true, own: true, width: 11 })]);
  assert.equal(j.joined, 2);
  assert.deepEqual(end(j.open[1]), [0, 0, 108]);
  assert.deepEqual(end(j.open[0]), [-24, 9, 107]);
  // a road of two ways does not look that far
  assert.equal(join([road(flat([-120, 9, 107], [-24, 9, 107]))], [road(flat([0, 8, 108], [90, 8, 109]))]).joined, 0);
});

test('a street far under or over a motorway does not join it from the side', () => {
  const one = { oneWay: true };
  const swiss = [road(flat([-200, 0, 108], [0, 0, 108]), { ...one, width: 11 })];
  const onward = road(flat([0, 0, 108], [200, 0, 108]), { ...one, width: 11 });
  const street = (h: number) => road(flat([0, -9, h], [200, -9, h]), { ...one, width: 4 });
  for (const [h, joined] of [[100, 1], [116, 1], [107, 2]] as const) assert.equal(join(swiss, [onward, street(h)]).joined, joined, `${h}`);
});

test('a bridge does not join a road under it further inside the country', () => {
  const one = { oneWay: true };
  const flyover = (h: number) => road(flat([90, 2, h], [0, 2, h]), { ...one, own: true });
  const slip = (h: number, own = false) => [road(flat([-24, 0, h], [-120, 0, h]), { ...one, own })];
  assert.equal(join(slip(100), [flyover(116)]).joined, 0);
  assert.equal(join(slip(100, true), [flyover(116)]).joined, 0);
  assert.equal(join(slip(114), [flyover(116)]).joined, 1);
  // the height of an open bridge is an estimate, some metres off where it runs over other roads
  assert.equal(join(slip(110, true), [flyover(116)]).joined, 1);
});

test('a bridge does not join a tunnel further inside the country, and beside it goes on as a bridge', () => {
  const one = { oneWay: true, own: true };
  const tube = { ...one, tunnel: true };
  const flyover = road(flat([90, 2, 104], [0, 2, 104]), one);
  const inside = (h: number, kind: Partial<JoinRoad>) => road(flat([-24, 0, h], [-120, 0, h]), kind);
  assert.equal(join([inside(97, tube)], [flyover]).joined, 0);
  assert.equal(join([inside(103, tube)], [flyover]).joined, 0);
  assert.equal(join([inside(97, one)], [flyover]).joined, 1);
  // a tunnel goes on in a tunnel, whose height is an estimate as well
  assert.equal(join([inside(97, tube)], [{ ...flyover, tunnel: true }]).joined, 1);
  // at the border each finds its own kind, not the nearer one of the other
  const [bridge, tunnel] = [road(flat([0, 5, 104], [-120, 5, 104]), one), road(flat([0, 1, 97], [-120, 1, 97]), tube)];
  assert.deepEqual(end(join([tunnel, bridge], [flyover]).open[0]), [0, 5, 104]);
  // a bridge right behind the mouth of a tunnel is the same road
  assert.equal(join([road(flat([0, 1, 103], [-120, 1, 103]), tube)], [flyover]).joined, 1);
});
