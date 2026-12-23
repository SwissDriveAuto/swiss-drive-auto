/**
 * Bridges that the data does not mark: a road without a structure of its own
 * that runs over another one. swissTLM3D gives the structure to the lower
 * road there (`Unterfuehrung`), or to none (a square over a street), and the
 * terrain model has no deck: it goes down to the lower road, and a road that
 * follows it would too. The line's own heights are right.
 *
 * Where two such lines cross with more than OVERPASS_GAP between their own
 * heights, the part of the upper one over the lower road becomes a piece of
 * its own, carried like a bridge. It reaches DECK_MARGIN past the lower road
 * (what the terrain under that road needs) and on as far as the terrain model
 * has a hole there. The lower road remembers where it is crossed, as it keeps
 * its own heights there too (road-heights.ts); also under a marked bridge,
 * where the terrain model has the bridge's bank instead of the road.
 *
 * A lower road under the ground is a tunnel (`coverBuried`) and the ground
 * over it carries the upper road, so nothing changes there.
 *
 * A motorway also gets a deck where it lies above the terrain model without
 * crossing anything (road-off-terrain.ts).
 */
import type { P2 } from './road-network.ts';
import { offTerrain } from './road-off-terrain.ts';
import type { RoadLine } from './roads.ts';
import { ROAD_SHOULDERS } from './types.ts';

/** A stretch of a line, from and to in metres along it. */
export type Span = [number, number];

/** A road line on its way into the network: a piece of a source line. */
export interface RawLine {
  src: RoadLine;
  pts: P2[];
  zs: number[];
  /** Whether each end lies on the network's edge, not at an end of the line. */
  cut: [boolean, boolean];
  /** How far the first and the last segment go on beyond such an edge, m. */
  beyond?: [number, number];
  /** Carried over another road though its source line is not. */
  deck?: boolean;
  /** Where it runs under such a deck. */
  under?: Span[];
  /** Where it leaves the terrain (road-off-terrain.ts). */
  off?: Span[];
}

/** A road has its own heights this far from a structure, m (road-heights.ts). */
export const OWN_REACH = 30;
/** A road between two structures at most this long keeps its own heights all the way, m. */
export const BETWEEN = 120;
/** One road runs over another when their own heights differ by more than this, m. */
export const OVERPASS_GAP = 3;
/** The terrain model has a hole under a road where it lies this far under the road's own heights at the crossing, m, and beside it. */
const HOLE = 1.5;
const HOLE_EDGE = 1;
/** A deck reaches this far past the edge of the road under it, m (the terrain is held down 1.5 posts of 2 m beside a road). */
const DECK_MARGIN = 3;
/** Most a deck goes on past that over a hole in the terrain model, m on each side. */
const HOLE_REACH = 20;
/** Shorter pieces of road between a deck and the line's end, or between two decks, are part of the deck, m. */
const SHORT_GROUND = 4;
/** A deck and the stretch under it end at most this far from the crossing, m (roads that cross at a very small angle overlap for longer). */
export const DECK_REACH = 100;
const STEP = 1;
const CELL = 50;

const distance = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const extOf = (l: RawLine): number => l.src.width / 2 + ROAD_SHOULDERS[l.src.surface];
const onGround = (l: RawLine): boolean => !l.src.tunnel && !l.src.carried && l.zs.every(Number.isFinite);
/** A road that another one may cross on a deck: on the ground, or an underpass that is a tunnel elsewhere along it. */
const canBeUnder = (l: RawLine): boolean => onGround(l) || (l.src.covered === 'underpass' && l.zs.every(Number.isFinite));

const isBridge = (l: RawLine): boolean => l.src.carried && l.zs.every(Number.isFinite);

/** Arc length at each point of a line. */
function stationsOf(pts: readonly P2[]): number[] {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + distance(pts[i]!, pts[i - 1]!));
  return cum;
}

export interface Station {
  p: P2;
  z: number;
  /** Unit direction of the line there. */
  d: P2;
}

export function stationOn(l: RawLine, cum: readonly number[], s: number): Station {
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1]! <= s) i++;
  const [a, b] = [l.pts[i]!, l.pts[i + 1]!];
  const length = cum[i + 1]! - cum[i]!;
  const t = length > 0 ? Math.max(0, Math.min(1, (s - cum[i]!) / length)) : 0;
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], z: l.zs[i]! + (l.zs[i + 1]! - l.zs[i]!) * t, d: length > 0 ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : [1, 0] };
}

/** Distance from p to a line. */
function distanceTo(l: RawLine, p: P2): number {
  let best = Infinity;
  for (let i = 0; i + 1 < l.pts.length; i++) {
    const [a, b] = [l.pts[i]!, l.pts[i + 1]!];
    const [e, n] = [b[0] - a[0], b[1] - a[1]];
    const l2 = e * e + n * n;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * e + (p[1] - a[1]) * n) / l2)) : 0;
    best = Math.min(best, distance(p, [a[0] + e * t, a[1] + n * t]));
  }
  return best;
}

interface Crossing {
  upper: number;
  lower: number;
  /** Where it lies along each line, m, and in the plane. */
  sUpper: number;
  sLower: number;
  p: P2;
}

/** Where one line runs over another with a hole in the terrain model, or over an underpass that lies open; or a marked bridge over a road that the terrain model lies above. */
function crossingsOf(lines: readonly RawLine[], cums: readonly number[][], heightAt: (e: number, n: number) => number): Crossing[] {
  const grid = new Map<string, [number, number][]>();
  lines.forEach((l, i) => {
    if (!canBeUnder(l) && !isBridge(l)) return;
    for (let k = 0; k + 1 < l.pts.length; k++) {
      const [a, b] = [l.pts[k]!, l.pts[k + 1]!];
      for (let x = Math.floor(Math.min(a[0], b[0]) / CELL); x <= Math.floor(Math.max(a[0], b[0]) / CELL); x++)
        for (let y = Math.floor(Math.min(a[1], b[1]) / CELL); y <= Math.floor(Math.max(a[1], b[1]) / CELL); y++) {
          const key = `${x},${y}`;
          const list = grid.get(key);
          if (list) list.push([i, k]);
          else grid.set(key, [[i, k]]);
        }
    }
  });
  const out: Crossing[] = [];
  const seen = new Set<string>();
  for (const list of grid.values())
    for (let x = 0; x < list.length; x++)
      for (let y = x + 1; y < list.length; y++) {
        const [[i, k], [j, m]] = [list[x]!, list[y]!];
        if (i === j) continue;
        const [a, b] = [lines[i]!, lines[j]!];
        const [a0, a1, b0, b1] = [a.pts[k]!, a.pts[k + 1]!, b.pts[m]!, b.pts[m + 1]!];
        const [ae, an, be, bn] = [a1[0] - a0[0], a1[1] - a0[1], b1[0] - b0[0], b1[1] - b0[1]];
        const den = ae * bn - an * be;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((b0[0] - a0[0]) * bn - (b0[1] - a0[1]) * be) / den;
        const u = ((b0[0] - a0[0]) * an - (b0[1] - a0[1]) * ae) / den;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const za = a.zs[k]! + (a.zs[k + 1]! - a.zs[k]!) * t;
        const zb = b.zs[m]! + (b.zs[m + 1]! - b.zs[m]!) * u;
        if (Math.abs(za - zb) <= OVERPASS_GAP) continue;
        // two lines share every grid cell their crossing's segments share
        const id = `${i},${k},${j},${m}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const sa = cums[i]![k]! + t * Math.hypot(ae, an);
        const sb = cums[j]![m]! + u * Math.hypot(be, bn);
        const [upper, lower, sUpper, sLower] = za > zb ? [i, j, sa, sb] : [j, i, sb, sa];
        const p: P2 = [a0[0] + ae * t, a0[1] + an * t];
        const terrain = heightAt(...p);
        // a bridge's bank may begin beside its middle, still under its width
        const bank = (): boolean => [-1, -0.5, 0, 0.5, 1].some((f) => {
          const at = stationOn(lines[lower]!, cums[lower]!, Math.max(0, Math.min(cums[lower]!.at(-1)!, sLower + f * extOf(lines[upper]!))));
          return heightAt(...at.p) - at.z > HOLE;
        });
        const under = lines[lower]!;
        const crossed = isBridge(lines[upper]!)
          ? onGround(under) && bank()
          : onGround(lines[upper]!) && canBeUnder(under) && (Math.max(za, zb) - terrain > HOLE || (under.src.covered === 'underpass' && !under.src.tunnel));
        if (crossed) out.push({ upper, lower, sUpper, sLower, p });
      }
  return out;
}

/** The spans sorted, and joined where they overlap or lie closer than `gap`. */
function joined(spans: readonly Span[], gap: number): Span[] {
  const out: Span[] = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a - last[1] < gap) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** The part of a line from s0 to s1. */
function piece(l: RawLine, cum: readonly number[], s0: number, s1: number, deck: boolean): RawLine {
  const length = cum[cum.length - 1]!;
  const out: RawLine = { src: l.src, pts: [], zs: [], cut: [s0 <= 0 && l.cut[0], s1 >= length && l.cut[1]] };
  const add = ({ p, z }: { p: P2; z: number }): void => {
    out.pts.push(p);
    out.zs.push(z);
  };
  if (s0 > 0) add(stationOn(l, cum, s0));
  cum.forEach((s, i) => {
    if ((s0 <= 0 ? s >= 0 : s > s0 + 0.01) && (s1 >= length ? s <= length : s < s1 - 0.01)) add({ p: l.pts[i]!, z: l.zs[i]! });
  });
  if (s1 < length) add(stationOn(l, cum, s1));
  if (deck) out.deck = true;
  for (const key of ['under', 'off'] as const) {
    const spans = (l[key] ?? []).filter(([a, b]) => b > s0 && a < s1).map(([a, b]): Span => [Math.max(a, s0) - s0, Math.min(b, s1) - s0]);
    if (spans.length) out[key] = spans;
  }
  return out;
}

/**
 * Cuts the roads that run over others without being marked as bridges into
 * their decks and the road between, and notes on the roads below where they
 * are crossed; also the motorways where they lie off the terrain, by the
 * heights of `detailedAt` (NaN where only coarse ones are known). `nodeKey` is
 * the network's key of a line end, `tapers` the lines beside each piece of a
 * taper. The other lines are returned as they are.
 */
export function splitDecks(lines: readonly RawLine[], heightAt: (e: number, n: number) => number, nodeKey: (p: P2) => string, detailedAt = heightAt, tapers: ReadonlyMap<RoadLine, readonly RoadLine[]> = new Map()): RawLine[] {
  const cums = lines.map((l) => stationsOf(l.pts));
  const crossings = crossingsOf(lines, cums, heightAt);
  const lengthOf = (i: number): number => cums[i]![cums[i]!.length - 1]!;
  const ends = new Map<string, { line: number; atStart: boolean }[]>();
  lines.forEach((l, i) => {
    if (!onGround(l)) return;
    for (const atStart of [true, false]) {
      const key = nodeKey(l.pts[atStart ? 0 : l.pts.length - 1]!);
      ends.set(key, [...(ends.get(key) ?? []), { line: i, atStart }]);
    }
  });
  const decks = new Map<number, Span[]>();
  const unders = new Map<number, Span[]>();
  const note = (to: Map<number, Span[]>, line: number, span: Span): void => {
    const list = to.get(line);
    if (list) list.push(span);
    else to.set(line, [span]);
  };
  for (const c of crossings) {
    const lower = lines[c.lower]!;
    const upper = lines[c.upper]!;
    const clear = extOf(lower) + DECK_MARGIN;
    /** Per line and direction, the most of a hole that was left on the way in: roads that part and meet again are followed once. */
    const visited = new Map<string, number>();
    /** Follows the upper road from station `from`, as long as it is over the lower one or a hole (`left` m more of that), also onto the roads that go on from its end. */
    const follow = (line: number, from: number, forward: boolean, left: number): void => {
      const way = `${line}${forward ? '+' : '-'}`;
      if ((visited.get(way) ?? -1) >= left) return;
      visited.set(way, left);
      const l = lines[line]!;
      const ext = extOf(l);
      const length = lengthOf(line);
      let s = from;
      let rest = left;
      let needed = line === c.upper;
      for (;;) {
        const next = forward ? Math.min(length, s + STEP) : Math.max(0, s - STEP);
        const { p, z, d } = stationOn(l, cums[line]!, next);
        if (distance(p, c.p) > DECK_REACH) break;
        const over = [-ext, 0, ext].some((u) => distanceTo(lower, [p[0] - d[1] * u, p[1] + d[0] * u]) < clear);
        if (over) needed = true;
        else {
          rest -= Math.abs(next - s);
          if (rest < 0 || !(z - heightAt(p[0], p[1]) > HOLE_EDGE)) break;
        }
        s = next;
        if (s > 0 && s < length) continue;
        if (l.cut[forward ? 1 : 0]) break;
        for (const e of ends.get(nodeKey(l.pts[forward ? l.pts.length - 1 : 0]!)) ?? []) if (e.line !== c.lower) follow(e.line, e.atStart ? 0 : lengthOf(e.line), e.atStart, rest);
        break;
      }
      // a metre or two of hole past a node is no deck of its own
      if (s !== from && (needed || Math.abs(s - from) >= SHORT_GROUND)) note(decks, line, forward ? [from, s] : [s, from]);
    };
    if (!isBridge(upper)) {
      follow(c.upper, c.sUpper, true, HOLE_REACH);
      follow(c.upper, c.sUpper, false, HOLE_REACH);
    }
    // the lower road, as far as it lies under the upper one's width
    const width = extOf(upper) + extOf(lower) + DECK_MARGIN;
    const underUntil = (dir: 1 | -1): number => {
      for (let s = c.sLower + dir * STEP; ; s += dir * STEP) {
        if (s <= 0 || s >= lengthOf(c.lower)) return Math.max(0, Math.min(lengthOf(c.lower), s));
        const { p } = stationOn(lower, cums[c.lower]!, s);
        if (distance(p, c.p) > DECK_REACH || distanceTo(upper, p) > width) return s;
      }
    };
    note(unders, c.lower, [underUntil(-1), underUntil(1)]);
  }
  const offs = offTerrain(lines, cums, (i) => ({ decks: decks.get(i) ?? [], under: unders.get(i) ?? [] }), detailedAt, nodeKey, tapers);
  for (const [i, stretches] of offs) for (const { deck } of stretches) if (deck) note(decks, i, deck);
  return lines.flatMap((l, i) => {
    const under = unders.get(i);
    const off = offs.get(i)?.map((o) => o.span);
    const line = { ...l, ...(under ? { under: joined(under, 0) } : {}), ...(off ? { off } : {}) };
    const spans = decks.get(i);
    if (!spans) return [line];
    const length = lengthOf(i);
    const out: RawLine[] = [];
    let at = 0;
    for (const [a, b] of joined(spans, SHORT_GROUND)) {
      const s0 = a < SHORT_GROUND ? 0 : a;
      const s1 = length - b < SHORT_GROUND ? length : b;
      if (s0 > at) out.push(piece(line, cums[i]!, at, s0, false));
      out.push(piece(line, cums[i]!, s0, s1, true));
      at = s1;
    }
    if (at < length) out.push(piece(line, cums[i]!, at, length, false));
    return out;
  });
}
