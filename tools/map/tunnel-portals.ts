/**
 * The portals of a road network's tunnel lines and the terrain to open at
 * each (spec v0.24; the format and the tube in tunnels.ts).
 *
 * A portal is where a tunnel line meets a road outside it (or ends on its
 * own). Each says where the tunnel starts, which way it goes, its deck height
 * and grade, and the boxes of terrain the viewer must not draw (the terrain is
 * a height field, so the hill covers the mouth): from the head wall along the
 * tunnel as far as the terrain stays lower than the tube's roof plus a
 * margin, at most `MAX_OPEN` m. A tunnel line that ends deep under ground (a
 * dead end far below the terrain) has a closed portal: no mouth, no opening.
 * At a low tunnel (`NetLine.roof`, tunnel-roofs.ts) the boxes stay inside the
 * concrete of its walls and roof, so the ground closes against them, and they
 * run through the whole tunnel: the viewer's coarser terrain levels may cut
 * through the tube also where the finest one lies over the roof.
 */
import type { Rect } from '../lib/geometry.ts';
import { BRIDGE_DECK, pointAt, profileAt, stationAt, surfaceAt, tubeOf, type NetLine, type P2, type RoadNetwork } from './road-network.ts';
import { toWorld, type Origin } from './terrain.ts';
import { BOX_PARAPET, BOX_SLAB, BOX_WALL, CLOSED_DEPTH, collarOf, HEAD_WALL_TOP, HEAD_WALL_WING, MAX_OPEN, MIN_OPEN, OPENING_ABOVE, OPENING_BELOW, OPENING_PIECE, OPENING_SIDE, TUBE_COLLAR, TUNNELS_FORMAT, type OpeningBox, type TubeSection, type TunnelPortal, type TunnelsFile } from './tunnels.ts';

export interface PortalOptions {
  /** Terrain height at (E, N), NaN where unknown. */
  heightAt: (e: number, n: number) => number;
  origin: Origin;
  /** Only portals at points for which this is true (the network's own road tiles). */
  include?: (p: P2) => boolean;
  /** The terrain counts as covering the tube only this far above its roof, m (more on coarse terrain). */
  margin?: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Point and direction of a line at distance s from one end, measured into the line (s < 0: straight on beyond that end). */
export function along(line: NetLine, atStart: boolean, s: number): { p: P2; d: P2; h: number } {
  const L = line.length;
  const at = atStart ? s : L - s;
  const clamped = Math.max(0, Math.min(L, at));
  const p0 = pointAt(line, clamped);
  // direction into the line from that end, over a short base
  const a = Math.max(0, Math.min(L, clamped - 1));
  const b = Math.max(0, Math.min(L, clamped + 1));
  const pa = pointAt(line, a);
  const pb = pointAt(line, b);
  let d: P2 = [pb[0] - pa[0], pb[1] - pa[1]];
  const l = Math.hypot(d[0], d[1]) || 1;
  d = atStart ? [d[0] / l, d[1] / l] : [-d[0] / l, -d[1] / l];
  const beyond = s < 0 ? s : 0;
  const p: P2 = [p0[0] + d[0] * beyond, p0[1] + d[1] * beyond];
  // beyond the end the deck continues with its grade
  const h0 = profileAt(line.profile, clamped).h;
  const g = (profileAt(line.profile, atStart ? Math.min(L, 2) : Math.max(0, L - 2)).h - profileAt(line.profile, atStart ? 0 : L).h) / Math.min(2, L || 1);
  return { p, d, h: h0 + (s < 0 ? g * s : 0) };
}

/** A stretch of an open road near a tunnel. */
interface Piece {
  line: NetLine;
  a: P2;
  b: P2;
  s: number;
  length: number;
}

/** The roof slab lies this far under the surface of the road above, m (the terrain is a few centimetres under it). */
export const ROAD_COVER = 0.1;
/** A road this far over a tunnel's deck passes over it, m (less is the road into its mouth). */
const PASSES_OVER = 1.5;

export interface RoadOver {
  h: number;
  line: NetLine;
}
/** The lowest open road that passes over a point of a tunnel whose deck is at `deck` (only one of `among`, if given), and its surface there. */
export type RoadsOver = (p: P2, deck: number, among?: ReadonlySet<NetLine>) => RoadOver | undefined;

export function roadsOver(net: RoadNetwork): RoadsOver {
  const CELL = 50;
  const grid = new Map<string, Piece[]>();
  for (const line of net.lines) {
    if (line.tunnel) continue;
    for (let i = 0; i + 1 < line.pts.length; i++) {
      const [a, b] = [line.pts[i]!, line.pts[i + 1]!];
      const piece = { line, a, b, s: line.cum[i]!, length: line.cum[i + 1]! - line.cum[i]! };
      if (piece.length === 0) continue;
      for (let x = Math.floor((Math.min(a[0], b[0]) - line.ext) / CELL); x <= Math.floor((Math.max(a[0], b[0]) + line.ext) / CELL); x++)
        for (let y = Math.floor((Math.min(a[1], b[1]) - line.ext) / CELL); y <= Math.floor((Math.max(a[1], b[1]) + line.ext) / CELL); y++) {
          const key = `${x},${y}`;
          const list = grid.get(key);
          if (list) list.push(piece);
          else grid.set(key, [piece]);
        }
    }
  }
  return (p, deck, among) => {
    let best: RoadOver | undefined;
    for (const { line, a, b, s, length } of grid.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? []) {
      if (among && !among.has(line)) continue;
      const [e, n] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const [qe, qn] = [p[0] - a[0], p[1] - a[1]];
      const t = Math.max(0, Math.min(length, qe * e + qn * n));
      if (Math.hypot(qe - e * t, qn - n * t) > line.ext) continue;
      const h = surfaceAt(line, s + t, e * qn - n * qe);
      if (h > deck + PASSES_OVER && (!best || h < best.h)) best = { h, line };
    }
    return best;
  };
}

/** Bounding boxes of the network's open lines, for `wallTopAt`. */
function openBoxes(net: RoadNetwork): { line: NetLine; minE: number; maxE: number; minN: number; maxN: number }[] {
  return net.lines
    .filter((l) => !l.tunnel)
    .map((line) => {
      let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
      for (const [e, n] of line.pts) {
        minE = Math.min(minE, e);
        maxE = Math.max(maxE, e);
        minN = Math.min(minN, n);
        maxN = Math.max(maxN, n);
      }
      return { line, minE, maxE, minN, maxN };
    });
}

/**
 * How high the head wall may rise above the tube's crown at a portal: the
 * full HEAD_WALL_TOP, or less where another road passes over the mouth (an
 * underpass under an embankment, v0.34), so the wall stays 1 m under that
 * road's surface instead of standing up through it. 0 at least. At a low
 * tunnel: the parapet over the roof slab, or none under such a road.
 */
function wallTopAt(boxes: ReturnType<typeof openBoxes>, start: { p: P2; d: P2; h: number }, grade: number, sec: { halfWidth: number; height: number }, self: NetLine): number {
  const reachA = TUBE_COLLAR + HEAD_WALL_DEPTH_REACH;
  const reachU = sec.halfWidth + HEAD_WALL_WING + 1;
  const r = Math.hypot(reachA, reachU);
  const low = self.roof !== undefined;
  let top = low ? BOX_SLAB + BOX_PARAPET : HEAD_WALL_TOP;
  for (const b of boxes) {
    if (b.line === self || b.maxE < start.p[0] - r || b.minE > start.p[0] + r || b.maxN < start.p[1] - r || b.minN > start.p[1] + r) continue;
    for (let s = 0; s <= b.line.length; s += 1) {
      const q = pointAt(b.line, s);
      const qe = q[0] - start.p[0];
      const qn = q[1] - start.p[1];
      const a = qe * start.d[0] + qn * start.d[1];
      const u = -qe * start.d[1] + qn * start.d[0];
      if (a < -reachA || a > 1 || Math.abs(u) > reachU) continue;
      const h = profileAt(b.line.profile, s).h;
      const crown = start.h + grade * a + sec.height;
      // a road at the mouth's own level is the one leading in, not one passing over
      if (h < start.h + grade * a + 2) continue;
      top = Math.min(top, h - (low ? ROAD_COVER : 1) - crown);
    }
  }
  return Math.max(low ? BOX_SLAB : 0, top);
}
/** The head wall is this thick plus the car's reach: roads that far in front of the mouth count, m. */
const HEAD_WALL_DEPTH_REACH = 3;

/** An end of a tunnel line that is a portal: its line, and where and which way it goes in. */
export interface TunnelMouth {
  line: number;
  atStart: boolean;
  start: { p: P2; d: P2; h: number };
  at: Pick<TunnelPortal, 'x' | 'y' | 'z' | 'dx' | 'dz' | 'grade' | 'width' | 'shoulder' | 'walkway' | 'closed'>;
}

/** The ends of the network's tunnel lines that are portals, in the frame of `origin` (default: world coordinates, z south). */
export function tunnelMouths(net: RoadNetwork, heightAt: PortalOptions['heightAt'], origin: Origin = { e0: 0, n0: 0 }, include?: (p: P2) => boolean): TunnelMouth[] {
  const out: TunnelMouth[] = [];
  for (const [li, line] of net.lines.entries()) {
    if (!line.tunnel) continue;
    for (const atStart of [true, false]) {
      const node = net.nodes[line.nodes[atStart ? 0 : 1]];
      if (!node) continue; // cut by the network's area: the tunnel goes on
      const others = node.ends.filter((e) => e.line >= 0 && !(e.line === li && e.atStart === atStart)).map((e) => net.lines[e.line]!);
      const outside = others.some((o) => !o.tunnel);
      const deadEnd = others.length === 0 && node.ends.length === 1;
      if (!outside && !deadEnd) continue;
      if (include && !include(node.p)) continue;
      const start = along(line, atStart, 0);
      const ahead = along(line, atStart, Math.min(2, line.length));
      const grade = (ahead.h - start.h) / Math.max(1e-6, Math.min(2, line.length));
      const t0 = heightAt(start.p[0], start.p[1]);
      const closed = deadEnd && Number.isFinite(t0) && t0 > start.h + tubeOf(line).height + CLOSED_DEPTH;
      const [x, y, z] = toWorld(origin, start.p[0], start.p[1], start.h);
      out.push({ line: li, atStart, start, at: { x, y, z, dx: start.d[0], dz: -start.d[1], grade, width: line.width, shoulder: line.ext - line.hw, ...(line.walkway !== undefined ? { walkway: line.walkway } : {}), ...(closed ? { closed: true } : {}) } });
    }
  }
  return out;
}

/**
 * The terrain of a low tunnel is opened this far beside the inside of its
 * walls and over its flat roof, and the line may leave the middle of a piece
 * by less than that: so a piece covers the whole inside, and stays in the
 * concrete (BOX_WALL, BOX_SLAB).
 */
const BOX_SIDE = 0.2;
const BOX_BEND = 0.18;
const BOX_ABOVE = 0.15;
const BOX_BOW = 0.1;

/** For each low tunnel line without a mouth of its own (a stretch between tunnel lines): the line with a mouth that opens it too. */
function innerLines(net: RoadNetwork, mouths: readonly TunnelMouth[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const owner = new Map<number, number>();
  for (const { line } of mouths) if (net.lines[line]!.roof !== undefined) owner.set(line, line);
  const queue = [...owner.keys()];
  for (const li of queue)
    for (const n of net.lines[li]!.nodes)
      for (const { line } of net.nodes[n]?.ends ?? []) {
        if (line < 0 || owner.has(line) || net.lines[line]!.roof === undefined) continue;
        const own = owner.get(li)!;
        owner.set(line, own);
        out.set(own, [...(out.get(own) ?? []), line]);
        queue.push(line);
      }
  return out;
}

/** The chord of a line between two distances from one end, and how far the line leaves it to its left and upwards: the least and the most, 0 at the ends. */
function chordOf(line: NetLine, atStart: boolean, s0: number, s1: number) {
  const a = along(line, atStart, s0);
  const b = along(line, atStart, s1);
  const cd: P2 = [b.p[0] - a.p[0], b.p[1] - a.p[1]];
  const length = Math.hypot(cd[0], cd[1]) || 1;
  const u: P2 = [cd[0] / length, cd[1] / length];
  const side: P2 = [0, 0];
  const rise: P2 = [0, 0];
  for (let j = 1; j < 8; j++) {
    const m = along(line, atStart, s0 + ((s1 - s0) * j) / 8);
    const v = (m.p[1] - a.p[1]) * u[0] - (m.p[0] - a.p[0]) * u[1];
    const w = m.h - (a.h + ((b.h - a.h) * j) / 8);
    side[0] = Math.min(side[0], v);
    side[1] = Math.max(side[1], v);
    rise[0] = Math.min(rise[0], w);
    rise[1] = Math.max(rise[1], w);
  }
  return { a, b, u, length, side, rise };
}

/** Where a line turns by more than this (cosine of 15°), a piece of the opening of a low tunnel ends. */
const PIECE_COS = 0.966;

/** The distances from one end at which a line turns sharply. */
function sharpBends(line: NetLine, atStart: boolean): number[] {
  const out: number[] = [];
  for (let i = 1; i + 1 < line.pts.length; i++) {
    const [a, b, c] = [line.pts[i - 1]!, line.pts[i]!, line.pts[i + 1]!];
    const [u, v]: P2[] = [[b[0] - a[0], b[1] - a[1]], [c[0] - b[0], c[1] - b[1]]];
    if (u![0] * v![0] + u![1] * v![1] < PIECE_COS * Math.hypot(...u!) * Math.hypot(...v!)) out.push(atStart ? line.cum[i]! : line.length - line.cum[i]!);
  }
  return out.sort((p, q) => p - q);
}

/** The direction in which the tunnel goes on past one end of a tunnel line, where exactly one other tunnel line joins it there. */
function onward(net: RoadNetwork, li: number, atStart: boolean): P2 | undefined {
  const node = net.nodes[net.lines[li]!.nodes[atStart ? 0 : 1]];
  if (node?.ends.length !== 2) return undefined;
  const e = node.ends.find((o) => o.line !== li || o.atStart !== atStart);
  const next = e && e.line >= 0 ? net.lines[e.line]! : undefined;
  return next?.tunnel ? along(next, e!.atStart, 0).d : undefined;
}

const reverse = (d: P2 | undefined): P2 | undefined => d && [-d[0], -d[1]];

/** How far a piece reaches past its end to the outer corner of the mitred box, where the tunnel turns from u to v: its far edge stays inside the next piece. */
function mitre(u: P2, v: P2 | undefined, half: number): number {
  if (!v) return 0;
  const cos = Math.min(1, u[0] * v[0] + u[1] * v[1]);
  // (over 60° the lines are not mitred)
  return cos < 0.499 ? 0 : half * Math.sqrt((1 - cos) / (1 + cos));
}

/** The boxes along a line from `from` to `to` (measured from one end), each along its chord. `before`, `after`: the directions in which a low tunnel comes to its start and goes on past its end. */
function openingBoxes(line: NetLine, atStart: boolean, from: number, to: number, origin: Origin, sec: TubeSection, before?: P2, after?: P2): OpeningBox[] {
  const out: OpeningBox[] = [];
  const add = ({ a, b, u, length }: ReturnType<typeof chordOf>, left: number, up: number, half: number, below: number, above: number) => {
    const c = toWorld(origin, (a.p[0] + b.p[0]) / 2 - u[1] * left, (a.p[1] + b.p[1]) / 2 + u[0] * left, (a.h + b.h) / 2 + up);
    out.push([r2(c[0]), r2(c[2]), r4(u[0]), r4(-u[1]), r2(length / 2), r2(half), r2(c[1]), r4((b.h - a.h) / length), r2(below), r2(above)]);
  };
  if (line.roof !== undefined) {
    // pieces as long as they stay in the concrete, each in the middle of its bend
    const bends = sharpBends(line, atStart);
    const pieces: ReturnType<typeof chordOf>[] = [];
    for (let s = from; s < to - 0.01; ) {
      let step = Math.min(OPENING_PIECE, to - s, (bends.find((b) => b > s + 0.01) ?? Infinity) - s);
      let c = chordOf(line, atStart, s, s + step);
      while (step > 2 && (c.side[1] - c.side[0] > 2 * BOX_BEND || c.rise[1] - c.rise[0] > 2 * BOX_BOW)) c = chordOf(line, atStart, s, s + (step = Math.max(2, step - 1)));
      pieces.push(c);
      s += step;
    }
    const half = sec.halfWidth + BOX_SIDE;
    pieces.forEach((c, k) => {
      // to the mitred corners outside of the bends
      const [back, on] = [mitre(c.u, k ? pieces[k - 1]!.u : before, half), mitre(c.u, pieces[k + 1]?.u ?? after, half)];
      const grade = (c.b.h - c.a.h) / c.length;
      const end = (at: typeof c.a, by: number) => ({ ...at, p: [at.p[0] + c.u[0] * by, at.p[1] + c.u[1] * by] as P2, h: at.h + grade * by });
      add({ ...c, a: end(c.a, -back), b: end(c.b, on), length: c.length + back + on }, (c.side[0] + c.side[1]) / 2, (c.rise[0] + c.rise[1]) / 2, half, OPENING_BELOW, sec.height + BOX_ABOVE);
    });
    return out;
  }
  // pieces from the head wall (the collar's outer end) to the end of the opening; a bend in the line or its deck widens the box
  const pieces = Math.max(1, Math.ceil((to - from) / OPENING_PIECE));
  for (let k = 0; k < pieces; k++) {
    const c = chordOf(line, atStart, from + ((to - from) * k) / pieces, from + ((to - from) * (k + 1)) / pieces);
    const sag = Math.max(-c.side[0], c.side[1]);
    const bow = Math.max(-c.rise[0], c.rise[1]);
    add(c, 0, 0, sec.halfWidth + OPENING_SIDE + sag, OPENING_BELOW + bow, sec.height + OPENING_ABOVE + bow);
  }
  return out;
}

/**
 * The portals of the network's tunnel lines, with the terrain to open at
 * each. A tunnel end is a portal where a line outside the tunnel meets it,
 * or where it ends on its own; where only tunnel lines meet (a bend or a
 * junction inside the tunnel) it is not.
 */
export function tunnelPortals(net: RoadNetwork, opts: PortalOptions): TunnelsFile {
  const margin = opts.margin ?? 2;
  const boxes = openBoxes(net);
  const portals: TunnelPortal[] = [];
  const tunnels = net.lines.filter((l) => l.tunnel);
  // all mouths, also those of the next block's roads, so that both blocks open a tunnel in the same way
  const mouths = tunnelMouths(net, opts.heightAt, opts.origin);
  const inner = innerLines(net, mouths);
  const twoMouths = new Set(mouths.filter((m) => !m.atStart && mouths.some((o) => o.atStart && o.line === m.line)).map((m) => m.line));
  for (const { line: li, atStart, start, at } of mouths) {
    if (opts.include && !opts.include(net.nodes[net.lines[li]!.nodes[atStart ? 0 : 1]]!.p)) continue;
    const line = net.lines[li]!;
    const { closed, grade } = at;
    const sec = tubeOf(line);
    // how far the terrain stays below the roof (plus the margin) from the mouth on
    const covered = (s: number): boolean => {
      const a = along(line, atStart, s);
      const t = opts.heightAt(a.p[0], a.p[1]);
      return Number.isFinite(t) && t > a.h + sec.height + margin;
    };
    let open = 0;
    if (!closed && line.roof !== undefined) open = twoMouths.has(li) ? line.length / 2 : line.length;
    else if (!closed) {
      let run = 0;
      const reach = Math.min(MAX_OPEN, line.length);
      for (let s = 0; s <= reach; s += 2) {
        if (covered(s)) {
          run += 2;
          if (run >= 10) break;
        } else {
          run = 0;
          open = s;
        }
      }
      open = Math.min(line.length, MAX_OPEN, Math.max(MIN_OPEN, open + 4));
    }
    const fullTop = line.roof === undefined ? HEAD_WALL_TOP : BOX_SLAB + BOX_PARAPET;
    const wallTop = closed ? fullTop : r2(wallTopAt(boxes, start, grade, sec, line));
    const openings = closed ? [] : openingBoxes(line, atStart, -collarOf(line), open, opts.origin, sec, undefined, open < line.length ? along(line, atStart, open + 1).d : onward(net, li, !atStart));
    if (!closed && (atStart || !twoMouths.has(li)))
      for (const k of inner.get(li) ?? []) {
        const l = net.lines[k]!;
        openings.push(...openingBoxes(l, true, 0, l.length, opts.origin, tubeOf(l), reverse(onward(net, k, true)), onward(net, k, false)));
      }
    portals.push({
      x: r2(at.x),
      y: r2(at.y),
      z: r2(at.z),
      dx: r4(at.dx),
      dz: r4(at.dz),
      grade: r4(grade),
      width: line.width,
      shoulder: r2(at.shoulder),
      ...(line.name ? { name: line.name } : {}),
      ...(line.roof !== undefined ? { roof: line.roof } : {}),
      ...(line.walkway !== undefined ? { walkway: line.walkway } : {}),
      ...(closed ? { closed: true } : {}),
      ...(wallTop < fullTop ? { wallTop } : {}),
      open: r2(open),
      openings,
    });
  }
  return { format: TUNNELS_FORMAT, version: 1, portals, lines: tunnels.length, length: Math.round(tunnels.reduce((sum, l) => sum + l.length, 0)) };
}

/** Whether a point lies in one of the rectangles. */
export const inRects = (rects: readonly Rect[]) => (p: P2): boolean => rects.some((r) => p[0] >= r.minE && p[0] < r.maxE && p[1] > r.minN && p[1] <= r.maxN);

