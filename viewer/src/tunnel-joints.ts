/**
 * The bores of the road tunnels as one space. Each tube, and each mouth's
 * collar, is a closed volume; where several meet (a node with three tubes, a
 * wide tube that goes on as a narrow one, two carriageways in one mouth) the
 * open space is the union of them:
 *
 * - what of one volume's walls lies inside another is not there (`Cover`);
 * - a tube's end at such a node is closed only where no other tube goes on
 *   behind it (`endWalls`), never across another tube's bore;
 * - where tubes meet at an angle without a mitre, their ends reach a little
 *   past the node (`joinTubes`), so the outside of the bend is open too; and
 *   one that splits into two bores reaches on until they are beside its walls.
 *
 * The mesh (tunnel-mesh.ts), the collision (tunnels.ts) and the deck under
 * the wheels (roadnet.ts) all use this, so what is drawn is what stops.
 */
import { COLLAR_IN, collarOf, insideOpening, OPENING_BELOW, portalLocal, portalSection, sectionOutline, tubeSection, type OpeningBox, type TubeSection, type TunnelPortal } from '../../tools/map/tunnels.ts';
import type { RoadCentreline } from '../../tools/map/types.ts';
import type { Extent } from './roadnet.ts';
import { isFitted } from './tunnel-fittings.ts';

/** A point of a tube's line: its deck, the offset to its left (longer than 1 where the ends are mitred) and the distance along the line. */
export interface Station {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  s: number;
}

/** Segments of the arch, as it is drawn. */
export const ARCH = 10;
/** The roof over the deck by the lateral offset, as it is drawn (`roofAt` is the true arch, a little outside of its chords). */
export function drawnRoof(sec: TubeSection): (u: number) => number {
  // from the middle to the wall
  const points = sectionOutline(sec, ARCH).filter(([u, h]) => u >= -1e-9 && h > 0);
  return (u) => {
    const x = Math.abs(u);
    let k = 1;
    while (k < points.length - 1 && points[k]![0] < x) k++;
    const [a, b] = [points[k - 1]!, points[k]!];
    const w = b[0] - a[0];
    return w < 1e-9 ? b[1] : a[1] + (b[1] - a[1]) * Math.min(1, (x - a[0]) / w);
  };
}

/** The floor lies this far under the deck (the road is drawn on it), m. */
export const FLOOR = 0.05;

/** The heights (from the deck to the roof) that a volume holds over a point in plan, or undefined beside it. */
export interface Cover {
  (x: number, z: number): readonly [number, number] | undefined;
  /** The same with only what of it can be in `box`, or undefined without any. */
  within?(box: Extent): Cover | undefined;
}

/** The volumes with what of them can be in `box`. */
export const coversIn = (covers: readonly Cover[], box: Extent): Cover[] => covers.flatMap((c) => (c.within ? (c.within(box) ?? []) : c));

export interface Tube {
  /** Its line's index in the file. */
  line: number;
  sec: TubeSection;
  /** Its stations, with one past the node at each end that is lengthened. */
  stations: Station[];
  /** How far its start and its end are lengthened past the node, m. */
  past: [number, number];
  /** Whether another tube, and no open road, meets it at its start and at its end. */
  joint: [boolean, boolean];
  /** Its volume. */
  cover: Cover;
  /** Its bounds with its walls. */
  box: Extent;
  /** A tunnel for cars with walkways and what belongs on its walls (tunnel-fittings.ts): the half width of its road with the verge, and whether that goes one way. */
  fitted?: { road: number; oneWay: boolean };
}

/** A piece of wall seen from above, from (x0, z0) to (x1, z1), its lower and upper edge at both ends, and the side it faces (into the bore). */
export interface WallPiece {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  low: [number, number];
  high: [number, number];
  nx: number;
  nz: number;
}

/** Left unit normal of the direction (dx, dz) in the world frame (x east, z south). */
export const leftOf = (dx: number, dz: number): [number, number] => {
  const l = Math.hypot(dx, dz) || 1;
  return [dz / l, -dx / l];
};

/** A tube's deck follows the road's profile this closely, m. */
const DECK_FIT = 0.02;

/** The stations with those between them that the road's height profile (flat [s, h, cross-fall, …]) needs: the wheels are on the profile, not on the line from point to point. */
function alongProfile(stations: Station[], profile: readonly number[] | undefined): Station[] {
  if (!profile || profile.length < 6) return stations;
  const out: Station[] = [];
  let first = 0;
  stations.forEach((c, i) => {
    const a = stations[i - 1];
    if (a) {
      while (first < profile.length && profile[first]! <= a.s + 0.01) first += 3;
      const knots: Station[] = [];
      for (let k = first; k < profile.length && profile[k]! < c.s - 0.01; k += 3) {
        const t = (profile[k]! - a.s) / (c.s - a.s);
        knots.push({ x: a.x + (c.x - a.x) * t, y: profile[k + 1]!, z: a.z + (c.z - a.z) * t, nx: a.nx + (c.nx - a.nx) * t, nz: a.nz + (c.nz - a.nz) * t, s: profile[k]! });
      }
      // (the knot farthest from the straight deck, then the same on both sides of it)
      const fit = (p: Station, from: number, to: number, q: Station): void => {
        let far = DECK_FIT;
        let at = -1;
        for (let k = from; k < to; k++) {
          const n = knots[k]!;
          const off = Math.abs(n.y - p.y - ((q.y - p.y) * (n.s - p.s)) / (q.s - p.s));
          if (off > far) [far, at] = [off, k];
        }
        if (at < 0) return;
        fit(p, from, at, knots[at]!);
        out.push(knots[at]!);
        fit(knots[at]!, at + 1, to, q);
      };
      fit(a, 0, knots.length, c);
    }
    out.push(c);
  });
  return out;
}

/** The stations of a centreline: its points (y is the deck with a profile), left offsets mitred at bends (at most twice), the files' end offsets where given. */
function stationsOf(line: RoadCentreline): Station[] {
  const p = line.points;
  const n = p.length / 3;
  if (n < 2) return [];
  const normals = Array.from({ length: n - 1 }, (_, i) => leftOf(p[i * 3 + 3]! - p[i * 3]!, p[i * 3 + 5]! - p[i * 3 + 2]!));
  let s = 0;
  const stations = Array.from({ length: n }, (_, i) => {
    if (i > 0) s += Math.hypot(p[i * 3]! - p[i * 3 - 3]!, p[i * 3 + 2]! - p[i * 3 - 1]!);
    let o: [number, number];
    const given = i === 0 ? line.endOffsets?.[0] : i === n - 1 ? line.endOffsets?.[1] : undefined;
    if (given) o = [given[0], given[1]];
    else if (i === 0) o = normals[0]!;
    else if (i === n - 1) o = normals[n - 2]!;
    else {
      const a = normals[i - 1]!;
      const c = normals[i]!;
      const mx = a[0] + c[0];
      const mz = a[1] + c[1];
      const l = Math.hypot(mx, mz);
      const k = l < 1e-9 ? 1 : 1 / Math.max((mx * c[0] + mz * c[1]) / l, 0.5);
      o = l < 1e-9 ? c : [(mx / l) * k, (mz / l) * k];
    }
    return { x: p[i * 3]!, y: p[i * 3 + 1]!, z: p[i * 3 + 2]!, nx: o[0], nz: o[1], s };
  });
  return alongProfile(stations, line.profile);
}

/** The station `by` m past `end`, seen from the one next to it. */
function beyond(end: Station, next: Station, by: number): Station {
  const l = Math.hypot(end.x - next.x, end.z - next.z) || 1;
  const k = by / l;
  return { ...end, x: end.x + (end.x - next.x) * k, y: end.y + (end.y - next.y) * k, z: end.z + (end.z - next.z) * k, s: end.s + Math.sign(end.s - next.s) * by };
}

/** The bounds of a tube with its walls. */
function boxOf(sec: TubeSection, stations: readonly Station[]): Extent {
  const reach = sec.halfWidth * 2 + 1;
  const xs = stations.map((s) => s.x);
  const zs = stations.map((s) => s.z);
  return { minX: Math.min(...xs) - reach, maxX: Math.max(...xs) + reach, minZ: Math.min(...zs) - reach, maxZ: Math.max(...zs) + reach };
}
export const meet = (a: Extent, b: Extent, r = 0): boolean => a.minX - r <= b.maxX && a.maxX + r >= b.minX && a.minZ - r <= b.maxZ && a.maxZ + r >= b.minZ;

/** The volume of a tube along its stations; between two of them it is bounded by their offsets, so a mitred bend has no gap. */
function coverOf(sec: TubeSection, stations: readonly Station[]): Cover {
  const parts = stations.slice(1).map((c, i) => {
    const a = stations[i]!;
    const [xs, zs] = [a, c].map((s) => [s.x + s.nx * sec.halfWidth, s.x - s.nx * sec.halfWidth, s.z + s.nz * sec.halfWidth, s.z - s.nz * sec.halfWidth]).reduce<[number[], number[]]>((o, q) => [[...o[0], q[0]!, q[1]!], [...o[1], q[2]!, q[3]!]], [[], []]);
    return { a, c, box: { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) } };
  });
  const roof = drawnRoof(sec);
  const of = (list: typeof parts): Cover => {
    const cover: Cover = (x, z) => {
      let best: [number, number] | undefined;
      for (const { a, c, box } of list) {
        if (x < box.minX - 1e-3 || x > box.maxX + 1e-3 || z < box.minZ - 1e-3 || z > box.maxZ + 1e-3) continue;
        // how far behind a's offset line, and before c's, the point is
        const da = (z - a.z) * a.nx - (x - a.x) * a.nz;
        const dc = (c.z - z) * c.nx - (c.x - x) * c.nz;
        // (a hair more, so two tubes that share a mitre leave no slit)
        if (da < -1e-3 || dc < -1e-3 || da + dc < 1e-9) continue;
        const t = da / (da + dc);
        const nx = a.nx + (c.nx - a.nx) * t;
        const nz = a.nz + (c.nz - a.nz) * t;
        const u = ((x - a.x - (c.x - a.x) * t) * nx + (z - a.z - (c.z - a.z) * t) * nz) / (nx * nx + nz * nz);
        if (Math.abs(u) > sec.halfWidth) continue;
        const deck = a.y + (c.y - a.y) * t;
        const top = deck + roof(u);
        if (!best || top > best[1]) best = [deck, top];
      }
      return best;
    };
    cover.within = (box) => {
      const here = list.filter((p) => meet(p.box, box));
      return here.length === list.length ? cover : here.length ? of(here) : undefined;
    };
    return cover;
  };
  return of(parts);
}

/** Line ends closer than this, in plan and in height, are one node of the road network, m: the file gives them the same point. Just behind a fork the edge of a road tile cuts two lines nearly as close to each other; those go on in the next tile. */
const JOINT_PLAN = 0.015;
const JOINT_HEIGHT = 0.5;
/** Tubes without a mitre overlap at least this much, m. */
const OVERLAP = 0.1;
/** A tube that turns by more than this does not go on as the other (radians). */
const MAX_TURN = 1.75;
/** A tube that goes on as two bores ends where they are beside its walls, at most this far past the node, m. */
const SPLIT_REACH = 30;
/** Both turn less than this there (radians). */
const SPLIT_TURN = 0.35;

/** Where a tube that ends at `end`, in the direction (dx, dz), has the bores that it splits into at both its walls: how far on, and their deck there. Undefined where one would stand in its way for long. */
function splitEnd(end: Station, dx: number, dz: number, halfWidth: number, bores: readonly Tube[]): { past: number; y: number } | undefined {
  const covers = bores.map((b) => coverOf(b.sec, b.stations));
  const [nx, nz] = leftOf(dx, dz);
  for (let past = 1; past <= SPLIT_REACH; past++) {
    const at = (u: number) => covers.flatMap((c) => c(end.x + dx * past + nx * u, end.z + dz * past + nz * u) ?? []);
    const middle = at(0);
    if (!middle.length) return undefined;
    if (at(halfWidth).length && at(-halfWidth).length) return { past, y: middle[0]! };
  }
  return undefined;
}

/** The tubes of a file's tunnel lines, joined at the nodes where they meet. */
export function joinTubes(lines: readonly RoadCentreline[]): Tube[] {
  const tubes: Tube[] = [];
  lines.forEach((l, line) => {
    if (!l.tunnel) return;
    const stations = stationsOf(l);
    if (stations.length < 2) return;
    const sec = tubeSection(l.width, l.shoulder ?? 0, l.tunnel.roof, l.tunnel.walkway);
    // (only the bore of a carriageway has a walkway of its own)
    const oneWay = l.tunnel.walkway !== undefined || (!!l.lanes && !(l.lanes[0] && l.lanes[1]));
    tubes.push({ line, sec, ...(isFitted(l, sec) ? { fitted: { road: l.width / 2 + (l.shoulder ?? 0), oneWay } } : {}), stations, past: [0, 0], joint: [false, false], cover: () => undefined, box: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 } });
  });
  if (!tubes.length) return tubes;
  const near = (a: { x: number; y: number; z: number }, x: number, y: number, z: number) => Math.hypot(a.x - x, a.z - z) <= JOINT_PLAN && Math.abs(a.y - y) <= JOINT_HEIGHT;
  // each end: where it is and which way the tube goes from it
  const ends = tubes.flatMap((t) =>
    ([0, 1] as const).map((k) => {
      const at = t.stations[k ? t.stations.length - 1 : 0]!;
      const next = t.stations[k ? t.stations.length - 2 : 1]!;
      const l = Math.hypot(next.x - at.x, next.z - at.z) || 1;
      return { t, k, at, dx: (next.x - at.x) / l, dz: (next.z - at.z) / l, mitred: !!lines[t.line]!.endOffsets?.[k] };
    }),
  );
  const longer: { t: Tube; k: 0 | 1; at: Station }[] = [];
  for (const e of ends) {
    const others = ends.filter((o) => o !== e && o.t !== e.t && near(o.at, e.at.x, e.at.y, e.at.z));
    if (!others.length) continue;
    // where an open road leads in too the end is a mouth
    if (lines.some((l) => !l.tunnel && [0, l.points.length - 3].some((i) => near(e.at, l.points[i]!, l.points[i + 1]!, l.points[i + 2]!)))) continue;
    e.t.joint[e.k] = true;
    if (e.mitred) continue;
    // how the others turn from this one's direction out of its end; one on each side closes the bend between them
    const turns = others
      .map((o) => ({ o, turn: Math.atan2(-e.dx * o.dz + e.dz * o.dx, -(e.dx * o.dx + e.dz * o.dz)) }))
      .filter((q) => Math.abs(q.turn) < MAX_TURN)
      .sort((a, b) => Math.abs(a.turn) - Math.abs(b.turn));
    const first = turns[0];
    const open = !!first && turns.every((q) => q.turn * first.turn >= 0);
    // the tunnel of both directions splits into a bore for each: they begin inside of it, so no edge of a wall stands beside the road
    const split = turns.length > 1 && !open && turns.every((q) => Math.abs(q.turn) < SPLIT_TURN && q.o.t.sec.halfWidth < e.t.sec.halfWidth) ? splitEnd(e.at, -e.dx, -e.dz, e.t.sec.halfWidth, turns.map((q) => q.o.t)) : undefined;
    const past = split?.past ?? Math.max(OVERLAP, open ? Math.max(e.t.sec.halfWidth, first.o.t.sec.halfWidth) * Math.tan(Math.min(Math.abs(first.turn), Math.PI / 2) / 2) : 0);
    e.t.past[e.k] = past;
    longer.push({ t: e.t, k: e.k, at: { ...e.at, ...(split ? { y: split.y } : {}), x: e.at.x - e.dx * past, z: e.at.z - e.dz * past, s: e.at.s + (e.k ? past : -past) } });
  }
  for (const { t, k, at } of longer) {
    if (k) t.stations.push(at);
    else t.stations.unshift(at);
  }
  for (const t of tubes) {
    t.box = boxOf(t.sec, t.stations);
    const on = [...t.stations];
    // (the next road tile goes on at the same place)
    if (!t.joint[0]) on.unshift(beyond(on[0]!, on[1]!, OVERLAP));
    if (!t.joint[1]) on.push(beyond(on.at(-1)!, on.at(-2)!, OVERLAP));
    t.cover = coverOf(t.sec, on);
  }
  return tubes;
}

/** Points closer than this to a volume's walls are on them, not inside it, m. */
const ON_WALL = 0.05;
/** Who is in one volume goes on into another whose deck is at most this much higher than their feet, m. */
const STEP = 0.6;

/** Whether (x, y, z) is inside the space of the volumes together, off its walls. */
export function insideCover(covers: readonly Cover[], x: number, y: number, z: number): boolean {
  const open = (px: number, pz: number) =>
    covers.some((cover) => {
      const c = cover(px, pz);
      return !!c && y >= c[0] - ON_WALL && y <= c[1] - ON_WALL;
    });
  return open(x, z) && open(x + ON_WALL, z) && open(x - ON_WALL, z) && open(x, z + ON_WALL) && open(x, z - ON_WALL);
}

/**
 * The parts of an upright wall across a bore that no volume goes through. The
 * wall stands on the line p + n·u for u from `from` to `to`, from `foot(u)`
 * to `top(u)`; `covers` are asked `ahead` (the side it does not face), a
 * little behind it. `arch`: a section whose roof the wall follows from corner
 * to corner.
 */
export function wallPieces(
  p: { x: number; y: number; z: number; nx: number; nz: number }, ahead: readonly [number, number],
  from: number, to: number, foot: (u: number) => number, top: (u: number) => number, covers: readonly Cover[], arch: TubeSection,
): WallPiece[] {
  const [ax, az] = ahead;
  const r0 = Math.hypot(p.nx, p.nz) * Math.max(-from, to) + 1;
  const near = coversIn(covers, { minX: p.x - r0, maxX: p.x + r0, minZ: p.z - r0, maxZ: p.z + r0 });
  /** The wall left over at u: under and over what goes through it. */
  const left = (u: number): [number, number][] => {
    const x = p.x + p.nx * u + ax * ON_WALL;
    const z = p.z + p.nz * u + az * ON_WALL;
    const [f, t] = [foot(u), top(u)];
    let lo = Infinity;
    let hi = -Infinity;
    for (const cover of near) {
      const c = cover(x, z);
      if (!c || c[0] > t) continue;
      lo = Math.min(lo, c[0]);
      hi = Math.max(hi, c[1]);
    }
    if (hi <= f) return [[f, t], [t, t]];
    return [[f, Math.max(f, Math.min(lo, t))], [Math.min(hi, t), t]];
  };
  const steps = Math.max(8, Math.ceil((to - from) / 0.6));
  const samples = [...Array.from({ length: steps + 1 }, (_, k) => from + ((to - from) * k) / steps), ...sectionOutline(arch, ARCH).map(([u]) => u).filter((u) => u > from && u < to)].sort((a, b) => a - b);
  const cuts: number[] = [];
  const differ = (a: [number, number][], b: [number, number][]) => a.some((q, k) => Math.abs(q[0] - b[k]![0]) > 0.4 || Math.abs(q[1] - b[k]![1]) > 0.4);
  const out: WallPiece[] = [];
  const add = (u0: number, u1: number) => {
    const [a, b] = [left(u0 + (u1 - u0) * 0.01), left(u1 - (u1 - u0) * 0.01)];
    for (const k of [0, 1]) {
      if (a[k]![1] - a[k]![0] < ON_WALL * 1.2 && b[k]![1] - b[k]![0] < ON_WALL * 1.2) continue;
      out.push({ x0: p.x + p.nx * u0, z0: p.z + p.nz * u0, x1: p.x + p.nx * u1, z1: p.z + p.nz * u1, low: [a[k]![0], b[k]![0]], high: [a[k]![1], b[k]![1]], nx: -ax, nz: -az });
    }
  };
  for (const [k, u] of samples.entries()) {
    if (k) {
      // the edges of volumes between two samples
      let from0 = samples[k - 1]!;
      for (let n = 0; n < 6; n++) {
        const la = left(from0);
        if (!differ(la, left(u))) break;
        let [a, b] = [from0, u];
        for (let i = 0; i < 14; i++) {
          const m = (a + b) / 2;
          if (differ(la, left(m))) b = m;
          else a = m;
        }
        cuts.push(b);
        from0 = b;
      }
    }
    cuts.push(u);
  }
  let last = cuts[0]!;
  // (two cuts at the same corner are one)
  for (const u of cuts)
    if (u - last > 3e-3) {
      add(last, u);
      last = u;
    }
  return out;
}

/** Where a tube goes on past an end that nothing closes (its line ends there: at the edge of the loaded roads, or a dead end). */
export function openEnd(t: Tube, k: 0 | 1): Cover {
  const [end, next] = k ? [t.stations.at(-1)!, t.stations.at(-2)!] : [t.stations[0]!, t.stations[1]!];
  const past = beyond(end, next, 2);
  // (in the line's direction, as its offsets are)
  return coverOf(t.sec, k ? [end, past] : [past, end]);
}

/** Whether another tube, or one of the mouths' `collars`, goes on at an end of a tube. */
export function goesOn(t: Tube, k: 0 | 1, collars: readonly Cover[]): boolean {
  const at = t.stations[k ? t.stations.length - 1 : 0]!;
  return t.joint[k] || collars.some((c) => c(at.x, at.z));
}

/** The wall that closes an end of a tube where it meets other tubes or a mouth, as far as nothing (`others`) goes on behind it. */
export function endWall(t: Tube, k: 0 | 1, others: readonly Cover[]): WallPiece[] {
  const at = t.stations[k ? t.stations.length - 1 : 0]!;
  const roof = drawnRoof(t.sec);
  const l = Math.hypot(at.nx, at.nz) || 1;
  // out of the tube, square to its end
  const ahead: [number, number] = k ? [-at.nz / l, at.nx / l] : [at.nz / l, -at.nx / l];
  return wallPieces(at, ahead, -t.sec.halfWidth, t.sec.halfWidth, () => at.y - FLOOR, (u) => at.y + roof(u), others, t.sec);
}

/** The way into a mouth stays free this far in front of it, m: who leaves the collar is held at its sides, not stopped by its edge. */
const LANE = 10;

/** The volume of a mouth's collar; with `lane` also the way into it, which no other mouth's head wall crosses. */
export function collarCover(p: TunnelPortal, lane = false): Cover {
  const sec = portalSection(p);
  const [a0, a1] = [-collarOf(p) - (lane ? LANE : 0), COLLAR_IN + (p.reach ?? 0)];
  const roof = drawnRoof(sec);
  const cover: Cover = (x, z) => {
    const { a, u, deck } = portalLocal(p, x, z);
    return a < a0 || a > a1 || Math.abs(u) > sec.halfWidth ? undefined : [deck, deck + roof(u)];
  };
  const r = Math.hypot(Math.max(-a0, a1), sec.halfWidth);
  const own = { minX: p.x - r, maxX: p.x + r, minZ: p.z - r, maxZ: p.z + r };
  cover.within = (box) => (meet(own, box) ? cover : undefined);
  return cover;
}

/** A mouth's collar: its section, its stations by the distance into the tunnel, and the wall at its inner end around the tubes that it leads into (`others`). */
export function mouthOf(p: TunnelPortal, others: readonly Cover[]): { sec: TubeSection; at: (a: number) => Station; inner: WallPiece[] } {
  const sec = portalSection(p);
  const [nx, nz] = leftOf(p.dx, p.dz);
  const at = (a: number): Station => ({ x: p.x + p.dx * a, y: p.y + p.grade * a, z: p.z + p.dz * a, nx, nz, s: a });
  const end = at(COLLAR_IN + (p.reach ?? 0));
  const roof = drawnRoof(sec);
  // (nothing to go around until its tubes are loaded)
  const inner = others.some((c) => c(end.x, end.z)) ? wallPieces(end, [p.dx, p.dz], -sec.halfWidth, sec.halfWidth, () => end.y - FLOOR, (u) => end.y + roof(u), others, sec) : [];
  return { sec, at, inner };
}

/** Whether an upright capsule is over a volume's deck and under its roof at (x, z). */
export function inCover(cover: Cover, x: number, z: number, lo: number, radius: number): boolean {
  const c = cover(x, z);
  return !!c && c[0] <= lo - radius + STEP && c[1] >= lo - radius;
}

/** A vehicle passes where a roof is this much over its collision ball's foot, m. */
const LOW_ROOF = 0.5;
/** Directions in which a capsule looks for walls, and the closer looks around the nearest. */
const LOOKS = 24;

/**
 * The push that keeps an upright capsule (axis at x, z from `lo` to `hi`,
 * `radius`) in the space of `covers`, or undefined where it is clear of the
 * walls. `outside` when (x, z) is in none of them. `ahead`: free places next
 * to them that are no bore (in front of a mouth).
 */
export function spacePush(covers: readonly Cover[], x: number, z: number, lo: number, hi: number, radius: number, ahead: (x: number, z: number) => boolean = () => false): { x: number; z: number; deck: number } | 'outside' | undefined {
  const rooms = coversIn(covers, { minX: x - radius, maxX: x + radius, minZ: z - radius, maxZ: z + radius });
  const deckAt = (px: number, pz: number): number | undefined => {
    for (const room of rooms) {
      const c = room(px, pz);
      // (a vehicle's collision ball reaches higher than the vehicle, and than a flat roof)
      if (c && c[0] <= lo - radius + STEP && (c[1] >= hi || c[1] >= lo - radius + LOW_ROOF)) return c[0];
    }
    return undefined;
  };
  const deck = deckAt(x, z);
  if (deck === undefined) return 'outside';
  const free = (dx: number, dz: number, d: number) => deckAt(x + dx * d, z + dz * d) !== undefined || ahead(x + dx * d, z + dz * d);
  /** How far the wall is in the direction `yaw`, at most `radius`. */
  const wall = (yaw: number): number => {
    const [dx, dz] = [Math.sin(yaw), -Math.cos(yaw)];
    if (free(dx, dz, radius) && free(dx, dz, radius / 2)) return radius;
    let [a, b] = [0, radius];
    for (let i = 0; i < 10; i++) {
      const m = (a + b) / 2;
      if (free(dx, dz, m)) a = m;
      else b = m;
    }
    return a;
  };
  let best = radius;
  let yaw = 0;
  const look = (w: number) => {
    const d = wall(w);
    if (d < best - 1e-9) [best, yaw] = [d, w];
  };
  for (let i = 0; i < LOOKS; i++) look((i / LOOKS) * 2 * Math.PI);
  if (best >= radius) return undefined;
  for (let w = Math.PI / LOOKS; w > 0.005; w /= 2) {
    const y = yaw;
    look(y - w);
    look(y + w);
  }
  return { x: -Math.sin(yaw) * (radius - best), z: Math.cos(yaw) * (radius - best), deck };
}

/** The point of a tube `s` m from its start or its end (`k`), and its distance along the line. */
export function pointAt(t: Tube, k: 0 | 1, s: number): Station {
  const all = t.stations;
  const at = k ? all.at(-1)!.s - t.past[1] - s : all[0]!.s + t.past[0] + s;
  let i = 1;
  while (i < all.length - 1 && all[i]!.s < at) i++;
  const [a, b] = [all[i - 1]!, all[i]!];
  const f = Math.max(0, Math.min(1, (at - a.s) / (b.s - a.s || 1)));
  const mix = (p: number, q: number) => p + (q - p) * f;
  return { x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z), nx: mix(a.nx, b.nx), nz: mix(a.nz, b.nz), s: at };
}

/** Openings along a tube closer than this are one, m; how far they reach beside its walls. */
const PIECE = 10;
const BESIDE = 0.3;
/** They are pieces of at most this length, m, halved where they would reach this far beside a bend. */
const LONG_PIECE = 2 * PIECE;
const PIECE_BEND = 0.25;

/**
 * The openings where the ground runs through a tube, between two distances
 * from its start: behind the opening of a mouth, or far inside where a valley
 * lies lower than the roof. `open`: the openings that the mouths have already.
 */
export function openingsAlong(t: Tube, from: number, to: number, groundAt: (x: number, z: number) => number | undefined, open: readonly OpeningBox[] = []): OpeningBox[] {
  const roof = drawnRoof(t.sec);
  const hw = t.sec.halfWidth;
  const cut = (s: number) => {
    const p = pointAt(t, 0, s);
    const across = [-0.95, -0.5, 0, 0.5, 0.95].map((q) => ({ u: hw * q, x: p.x + p.nx * hw * q, z: p.z + p.nz * hw * q }));
    // (what a mouth opens beside the middle, it opens as it should be)
    if (across.some(({ x, z }) => open.some((b) => insideOpening(b, x, p.y + 1, z)))) return false;
    return across.some(({ u, x, z }) => {
      const g = groundAt(x, z);
      return g !== undefined && g > p.y && g < p.y + roof(u);
    });
  };
  const runs: [number, number][] = [];
  for (let s = from; s <= to; s += 2) {
    if (!cut(s)) continue;
    const last = runs.at(-1);
    if (last && s - last[1] <= PIECE) last[1] = Math.min(to, s + 2);
    else runs.push([Math.max(from, s - 2), Math.min(to, s + 2)]);
  }
  const out: OpeningBox[] = [];
  const add = (from: number, to: number): void => {
    const mid = (from + to) / 2;
    const [a, m, b] = [from, mid, to].map((q) => pointAt(t, 0, q)) as [Station, Station, Station];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const [dx, dz] = [(b.x - a.x) / l, (b.z - a.z) / l];
    const [x, z] = [(a.x + b.x) / 2, (a.z + b.z) / 2];
    // a bend widens the piece
    const bend = Math.abs((m.x - x) * dz - (m.z - z) * dx);
    if (bend > PIECE_BEND && to - from > PIECE) {
      add(from, mid);
      add(mid, to);
    } else out.push([x, z, dx, dz, l / 2, hw + BESIDE + bend, (a.y + b.y) / 2, (b.y - a.y) / l, OPENING_BELOW, t.sec.height]);
  };
  for (const [a, b] of runs) {
    const pieces = Math.max(1, Math.ceil((b - a) / LONG_PIECE));
    for (let i = 0; i < pieces; i++) add(a + ((b - a) * i) / pieces, a + ((b - a) * (i + 1)) / pieces);
  }
  return out;
}
