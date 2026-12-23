/**
 * How much wider a road can get before it reaches the road beside it. Lanes
 * are 3.5 m wide in the build, in the world often less, and the width of a
 * class is mostly more than the real one: a road that gets its lanes as well
 * would then lie on its neighbour.
 *
 * Two kinds of neighbours are in the way:
 *
 * - **Roads that cannot merge**, at any height: carriageways of opposite
 *   directions, and a carriageway beside a two-way road. Two of the same
 *   direction may be about to join, and overlap there anyway.
 * - **Every road and path at another height**, whatever its direction: the one
 *   that gets wider would end in a step on it, or hang over it. Not one that
 *   passes over or under it on a bridge or in a tunnel with room for a car
 *   (or for people, on a path), also a few metres before that begins.
 *   Nor one that it meets at a node close by: there their heights come
 *   together (tools/map/road-overlaps.ts).
 */
import { distance, footOn, placeOn, type P } from '../lib/polyline.ts';
import { laneWidth } from '../map/road-lanes.ts';
import type { RoadAttributes } from './format.ts';
import { SegmentIndex, type TlmLine } from './match.ts';

/** Roads that run within 20° of each other are side by side (cosine). */
const PARALLEL = 0.94;
/** The furthest that the middles of two roads lie apart whose edges can meet, m. */
const REACH = 30;
/** Near a node that both share, the two come together: that is their junction, m. */
const SHARED = 30;
/** Two that meet at a node have their heights brought together up to this far from it, m. */
const MERGING = 150;
/** Roads whose heights differ by more than this are not one surface, m. */
const LEVEL = 0.3;
/** A bridge at least this much higher than the road under it leaves room for a car, m; over a path, an underpass or a tunnel less is enough. */
const CLEARANCE = { car: 3.5, other: 2 } as const;
/** So close to the end of a bridge or a tunnel, m, the corner of the road before it can lie beside what passes there. */
const ABUTMENT = 20;
/** The room is measured so often along a line that no path across it is missed, m. */
const STEP = 1;
/** The places looked at beyond the edge of a road are this far apart, m. */
const PROBE = 0.25;

/** Sets `room` for the lines whose width by their lanes does not fit beside their neighbours. */
export function fitRoom(lines: readonly TlmLine[], values: ReadonlyMap<string, RoadAttributes>): void {
  // (a divided street and a ramp are drawn in the middle of their carriageway, tools/map/street-shift.ts)
  const all = lines.filter((l) => !l.connector).map((l) => (l.leftEdge ? { ...l, offset: l.width / 2 } : l));
  const index = new SegmentIndex(all);
  /** How much wider than its class each line would get. */
  const extras = new Map<TlmLine, number>();
  for (const l of all) {
    const a = values.get(l.uuid);
    const more = a ? (laneWidth(l.kind, l.width, { ...a, room: null }, l.offset > 0)?.width ?? 0) - l.width : 0;
    if (more > 0) extras.set(l, more);
  }
  /** Of it, how much reaches out on one side: a carriageway and a ramp grow on the right only. */
  const onSide = (l: TlmLine, right: boolean): number => (l.offset ? (right ? 1 : 0) : 0.5) * (extras.get(l) ?? 0);
  /** The bridges and tunnels that end at a node. */
  const structures = new Map<string, TlmLine[]>();
  const nodeOf = (p: P): string => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
  for (const l of all) if (l.level !== 'open') for (const p of [l.pts[0]!, l.pts[l.pts.length - 1]!]) structures.set(nodeOf(p), [...(structures.get(nodeOf(p)) ?? []), l]);
  /** How a line runs at a place, also as the bridge or the tunnel that it is about to go on in. */
  const levelsAt = (l: TlmLine, near: P): Set<TlmLine['level']> => new Set([l.level, ...ends(l).flatMap((p) => (distance(p, near) < ABUTMENT ? (structures.get(nodeOf(p)) ?? []) : []).map((o) => o.level))]);
  const ends = (l: TlmLine): P[] => [l.pts[0]!, l.pts[l.pts.length - 1]!];
  const meet = (a: TlmLine, b: TlmLine, near: P, reach: number): boolean => ends(a).some((p) => distance(p, near) < reach && ends(b).some((q) => distance(p, q) < 0.1));
  /** Whether one of the two passes over the other with room between them. `above`: how much higher the second is. */
  const passes = (line: TlmLine, at: P, o: TlmLine, beside: P, above: number): boolean => {
    const levels = new Set([...levelsAt(line, at), ...levelsAt(o, beside)]);
    const low = above > 0 ? line : o;
    const small = low.accepts.has('path') || levels.has('tunnel') || levels.has('covered');
    return Math.abs(above) >= (small ? CLEARANCE.other : CLEARANCE.car) && levels.size > 1;
  };
  for (const [line, extra] of extras) {
    let fits = extra;
    /** `free`: what there is between the classes of the two, on this side of the line and that side of the other. */
    const limit = (free: number, own: number, theirs: number): void => {
      fits = Math.min(fits, (extra * Math.max(0, free)) / (own + theirs));
    };
    const heightAt = heights(line);
    const n = Math.max(1, Math.round(line.length / STEP));
    for (let i = 0; i < n && fits > 0; i++) {
      const s = ((i + 0.5) * line.length) / n;
      const { at: axis, dir } = placeOn(line.pts, s);
      const z = heightAt(s);
      const near = [...index.near(axis, REACH)].filter(({ item }) => item !== line);
      for (const { item: o, i: k, at } of near) {
        if (o.way !== undefined || o.accepts.has('path') || (o.level === 'tunnel') !== (line.level === 'tunnel') || (!line.divided && !o.divided)) continue;
        const [a, b] = [o.pts[k]!, o.pts[k + 1]!];
        const along = (dir[0] * (b[0] - a[0]) + dir[1] * (b[1] - a[1])) / distance(a, b);
        // (past the end of the other line its nearest place is not beside this one)
        const [x, y] = [at[0] - axis[0], at[1] - axis[1]];
        if (!(Math.abs(along) >= PARALLEL) || (line.divided && o.divided && along > 0) || Math.abs(x * dir[0] + y * dir[1]) > 0.5 * Math.hypot(x, y)) continue;
        if (meet(line, o, axis, SHARED)) continue;
        const right = x * dir[1] - y * dir[0];
        const isRight = right > 0;
        // on the other line's right as well when it runs back
        const theirs = isRight === along < 0;
        const own = onSide(line, isRight);
        if (!own) continue;
        // (each is drawn to the right of its line: nearer when that is the side of the other one)
        const middles = Math.abs(right) + (isRight ? -1 : 1) * line.offset + (theirs ? -1 : 1) * o.offset;
        limit(middles - (line.width + o.width) / 2, own, onSide(o, theirs));
      }
      const others = near.filter(({ item: o }) => !meet(line, o, axis, MERGING));
      for (const isRight of [true, false]) {
        const own = onSide(line, isRight);
        if (!own) continue;
        const out: P = isRight ? [dir[1], -dir[0]] : [-dir[1], dir[0]];
        const edge = line.width / 2 + (isRight ? line.offset : -line.offset);
        for (const { item: o, i: k } of others) {
          const [a, b] = [o.pts[k]!, o.pts[k + 1]!];
          const length = distance(a, b);
          const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
          for (let u = 0; ; u += PROBE) {
            const reach = Math.min(u, own);
            const p: P = [axis[0] + out[0] * (edge + reach), axis[1] + out[1] * (edge + reach)];
            const { t, at, d } = footOn(p, a, b);
            // how far to the right of the middle of the other road
            const r = (p[0] - a[0]) * uy - (p[1] - a[1]) * ux - o.offset;
            const theirs = onSide(o, r > 0);
            // beside this piece of it, not past its end
            const beside = distance(p, at) - Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux) < 0.01 && d <= REACH;
            const above = o.zs[k]! + t * (o.zs[k + 1]! - o.zs[k]!) - z;
            if (beside && Math.abs(r) < o.width / 2 + theirs && Math.abs(above) > LEVEL && !passes(line, axis, o, at, above)) {
              // where the class of the other begins, seen from this edge
              limit(reach + Math.abs(r) - o.width / 2, own, theirs);
              break;
            }
            if (reach === own) break;
          }
        }
      }
    }
    if (fits < extra) {
      const a = values.get(line.uuid)!;
      a.room = Math.min(a.room ?? Infinity, Math.floor((line.width + fits) * 10 + 1e-6) / 10);
    }
  }
}

/** The height of a line at arc length s; stations are asked for in their order. */
function heights(l: TlmLine): (s: number) => number {
  let i = 0;
  let from = 0;
  return (s) => {
    let length = distance(l.pts[i]!, l.pts[i + 1]!);
    while (from + length < s && i + 2 < l.pts.length) {
      from += length;
      i++;
      length = distance(l.pts[i]!, l.pts[i + 1]!);
    }
    return l.zs[i]! + (l.zs[i + 1]! - l.zs[i]!) * Math.min(1, Math.max(0, (s - from) / length));
  };
}
