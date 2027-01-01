/**
 * An underground garage as numbers: floors, ramps and stairs below the ground of a map in Swiss coordinates.
 * `garage-mesh.ts` builds it, `garages.ts` opens the ground over it and lets people and vehicles in.
 *
 * All places are metres in the garage's own frame, seen from above: x along its long side, y to the left of it, from
 * the point `at`, turned by `heading`. Heights are depths below `height`, downwards positive. The top of a ramp or a
 * stair meets the ground of the map where it really is, so `height` may be off by some decimetres.
 *
 * This is not the public format: people write the field `garage` of the object standard (tools/object/garage-format.ts), and
 * `object-garage.ts` makes these numbers from it.
 */
import type { Vec2 } from '../../tools/house/types.ts';

/** A corner, or an arc around a point (degrees against the clock from the x axis; with the clock when `to` is less than `from`). */
export type OutlinePart = Vec2 | { around: Vec2; radius: number; from: number; to: number };

/** Places side by side: their open end lies on the line, and they go `depth` to the left of its direction. */
export interface PlaceRow {
  from: Vec2;
  to: Vec2;
  count: number;
  depth: number;
  /** A round pillar at the open end after each so many places (none without). */
  pillarEvery?: number;
}

export interface GarageFloor {
  depth: number;
  /** Free height, m. */
  clear: number;
  outline: readonly OutlinePart[];
  rows?: readonly PlaceRow[];
  /** Rows of long lamps along x: their y. */
  lamps?: readonly number[];
}

/** One lane or more in a line, from the ground down to a floor: its foot must lie on the outline of that floor. */
export interface StraightRamp {
  kind: 'straight';
  from: Vec2;
  to: Vec2;
  width: number;
  floor: number;
}

/**
 * A level way in, as wide as a road: from the open ground beside a hill to the edge of a hall that lies behind it. Its floor is as high as
 * that of the hall, and it is open to the sky: the ground of the map goes away over it, up to the wall over the door.
 */
export interface LevelWay {
  kind: 'level';
  from: Vec2;
  to: Vec2;
  width: number;
  floor: number;
}

/** A straight ramp inside the halls, from the floor above down to `floor`: it lies in both, with a hole between them and low walls (`RAIL`) around it. */
export interface InnerRamp {
  /** On the floor above, and on `floor`. */
  from: Vec2;
  to: Vec2;
  width: number;
  floor: number;
}

/**
 * A round ramp with two lanes on one spiral, down against the clock: from the ground to each floor in turn. It fills a
 * disc of its own, that the outline of each floor goes around with an arc.
 */
export interface RoundRamp {
  kind: 'round';
  around: Vec2;
  /** The wall in the middle, the line between the lanes, and the outer wall: radii. */
  core: number;
  divider: number;
  outside: number;
  /** Degrees, against the clock from the x axis: the flat part at the ground, and the part where the lanes go flat into every floor. */
  top: Vec2;
  landing: Vec2;
  /** One for each floor, when their halls lie on different sides of the ramp (then `landing` does not count). */
  landings?: readonly Vec2[];
  /** The ground stays closed over the part of the disc to the left of this line. */
  street?: { from: Vec2; to: Vec2 };
  /**
   * A flat rim around the hole, so many metres wide, but not at the way in: the ground of a map sinks into a real ramp
   * already some metres before its wall. Its height is that of the ground at its outer edge.
   */
  rim?: number;
}

/** Flights of steps between walls, one beside the other: the first from the ground to floor 0, the next from there to floor 1. */
export interface Stair {
  /** The corner, and the size along x and y. */
  at: Vec2;
  size: Vec2;
  /** Turned half around its middle: the way in is at the end of y, not at its beginning. */
  turned?: boolean;
}

/** From the frame of a stair (as if it were not turned) to that of the garage. */
export const stairFrame = (s: Stair) => ([x, y]: Vec2): Vec2 => (s.turned ? [2 * s.at[0] + s.size[0] - x, 2 * s.at[1] + s.size[1] - y] : [x, y]);

export interface Garage {
  id: string;
  /** Who knows the numbers. */
  credit?: string;
  /** LV95 east and north. */
  at: Vec2;
  /** Direction of the x axis, degrees from east to north. */
  heading: number;
  /** The ground there, m above sea level. */
  height: number;
  floors: readonly GarageFloor[];
  ramps: readonly (StraightRamp | LevelWay | RoundRamp)[];
  inner?: readonly InnerRamp[];
  stairs?: readonly Stair[];
  /**
   * Areas where walls of the map are gone: each a ring of corners. A survey can have the wall of the garage itself, deep in the ground,
   * and the map then shows it on the street. (In the openings there are never walls of the map.)
   */
  noWalls?: readonly (readonly Vec2[])[];
  /** Low walls around the openings, m high (0: the place has its own). */
  parapet: number;
}

/** Degrees between two corners of an arc. */
export const ARC_STEP = 5;
/** The ceiling over a ramp and the floor of the turn above it are this thick, m. */
export const SLAB = 0.3;
/** Where the ground of the map is lower than the ceiling of a hall with a level way in, the hall has a roof, so thick: a little less than `SLAB`, never in the floor above. */
export const ROOF = 0.28;
/** The street over a garage is this thick, m. */
export const STREET = 0.5;
/** The low walls around a ramp inside the halls, m: they stand beside its width. */
export const RAIL = { height: 1, thick: 0.2 } as const;
/** Edges of openings that the terrain's shader tests, for one garage. */
export const MAX_EDGES = 96;
/** Edges of the outlines of the halls that the shaders test, for one garage with a level way in; halls with the same outline count once. */
export const MAX_WALLS = 48;
/** Rows of lamps that the shader of a garage has, for all its floors together. */
export const MAX_LAMPS = 4;
const rad = Math.PI / 180;

export const onCircle = (around: Vec2, radius: number, degrees: number): Vec2 => [around[0] + radius * Math.cos(degrees * rad), around[1] + radius * Math.sin(degrees * rad)];

/** The points of an arc, both ends included. */
export function arc(around: Vec2, radius: number, from: number, to: number, step = ARC_STEP): Vec2[] {
  const n = Math.max(1, Math.ceil(Math.abs(to - from) / step - 1e-9));
  return Array.from({ length: n + 1 }, (_, i) => onCircle(around, radius, from + ((to - from) * i) / n));
}

/** The whole steps of a circle from `from` on and before `to`. */
export function arcSteps(from: number, to: number): number[] {
  const out: number[] = [];
  for (let d = Math.ceil(from / ARC_STEP) * ARC_STEP; d < to; d += ARC_STEP) out.push(d);
  return out;
}

/** A point of the circle as it is built: on the straight line between two whole steps. */
export function onSteps(around: Vec2, radius: number, degrees: number): Vec2 {
  const low = Math.floor(degrees / ARC_STEP) * ARC_STEP;
  const [p, q] = [onCircle(around, radius, low), onCircle(around, radius, low + ARC_STEP)];
  const t = (degrees - low) / ARC_STEP;
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
}

/** An outline as corners, against the clock. */
export function ringOf(parts: readonly OutlinePart[]): Vec2[] {
  const ring = parts.flatMap((p): Vec2[] => (Array.isArray(p) ? [p as Vec2] : arc(p.around, p.radius, p.from, p.to)));
  const clean = ring.filter((p, i) => Math.hypot(p[0] - ring[(i + 1) % ring.length]![0], p[1] - ring[(i + 1) % ring.length]![1]) > 1e-6);
  return areaOf(clean) < 0 ? clean.reverse() : clean;
}

export function areaOf(ring: readonly Vec2[]): number {
  let a = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  });
  return a / 2;
}

/** Whether a point is inside the ring (or in an odd number of rings together). */
export function insideRings(rings: readonly (readonly Vec2[])[], x: number, y: number): boolean {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i]!;
      const [bx, by] = ring[j]!;
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
  return inside;
}

/** The part of a convex ring to the right of the line from `a` to `b` (`left`: the other part). */
export function clip(ring: readonly Vec2[], a: Vec2, b: Vec2, left = false): Vec2[] {
  const side = (p: Vec2) => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) * (left ? 1 : -1);
  const out: Vec2[] = [];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    const [s, t] = [side(p), side(q)];
    if (s >= 0) out.push(p);
    if ((s > 0 && t < 0) || (s < 0 && t > 0)) out.push([p[0] + ((q[0] - p[0]) * s) / (s - t), p[1] + ((q[1] - p[1]) * s) / (s - t)]);
  });
  return out;
}

/** A depth along a way, from `knots` [way, depth], with every bend rounded over `round` before and after it. */
export function profile(knots: readonly Vec2[], round: number): (s: number) => number {
  const at = (s: number): number => {
    if (s <= knots[0]![0]) return knots[0]![1];
    for (let i = 1; i < knots.length; i++) {
      const [s1, d1] = knots[i]!;
      const [s0, d0] = knots[i - 1]!;
      if (s <= s1) return d0 + ((d1 - d0) * (s - s0)) / (s1 - s0);
    }
    return knots.at(-1)![1];
  };
  const N = 8;
  return (s) => {
    let sum = 0;
    for (let i = 0; i < N; i++) sum += at(s + round * ((2 * i + 1) / N - 1));
    return sum / N;
  };
}

/** The spiral of a round ramp: degrees that go on growing downwards. */
export interface Spiral {
  start: number;
  end: number;
  depthAt(degrees: number): number;
  /** For each floor the degrees of its flat part. */
  landings: Vec2[];
}

/** Degrees over which a bend of the spiral is rounded, and metres on a straight ramp. */
export const ROUND = 6;
export const ROUND_STRAIGHT = 1.5;

/** Where the lanes are flat at this floor, and open to it. */
export const landingOf = (r: RoundRamp, floor: number): Vec2 => r.landings?.[floor] ?? r.landing;

export function spiralOf(r: RoundRamp, floors: readonly GarageFloor[]): Spiral {
  const knots: Vec2[] = [[r.top[1], 0]];
  const landings = floors.map((f, i): Vec2 => {
    const [from, to] = landingOf(r, i);
    const l: Vec2 = [from + 360 * (i + 1), to + 360 * (i + 1)];
    knots.push([l[0], f.depth], [l[1], f.depth]);
    return l;
  });
  return { start: r.top[0], end: landings.at(-1)![1], depthAt: profile(knots, ROUND), landings };
}

/** How far a ramp inside the halls goes down, m. */
export const dropOf = (r: InnerRamp, floors: readonly GarageFloor[]): number => floors[r.floor]!.depth - floors[r.floor - 1]!.depth;

/** Where a straight ramp still has the sky above it (or the hall above, with the depth between the two): metres from its top, and its whole length. */
export function openLength(r: Pick<StraightRamp, 'from' | 'to'>, floor: Pick<GarageFloor, 'depth'>): { open: number; length: number; depthAt: (s: number) => number } {
  const length = Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1]);
  const depthAt = profile([[ROUND_STRAIGHT, 0], [length - ROUND_STRAIGHT, floor.depth]], ROUND_STRAIGHT);
  let open = 0;
  while (open < length && depthAt(open) < floor.depth - 0.1) open += 0.25;
  return { open: Math.min(open, length), length, depthAt };
}

/** The place of a flight: every second one runs the other way, so one turns on each floor. */
export interface Flight {
  /** The rectangle of the steps [x0, y0, x1, y1]; the steps go down along y, upwards in y when `down` is 1. */
  box: [number, number, number, number];
  down: 1 | -1;
  from: number;
  to: number;
}

/** The free landing before and after a flight, m. */
export const LANDING = 1.6;

export function flightsOf(s: Stair, floors: readonly GarageFloor[]): Flight[] {
  const width = s.size[0] / floors.length;
  return floors.map((f, i) => {
    const x0 = s.at[0] + i * width;
    const down = i % 2 ? -1 : 1;
    // (the first one begins at the wall: there is the way in from the ground)
    const y0 = s.at[1] + (i === 0 ? 0 : LANDING);
    return { box: [x0, y0, x0 + width, s.at[1] + s.size[1] - LANDING], down, from: i ? floors[i - 1]!.depth : 0, to: f.depth };
  });
}

/** Whether the ground of the map can be lower than the ceilings: it comes down to a hall, at least to one. */
export const hasLevelWay = (g: Garage): boolean => g.ramps.some((r) => r.kind === 'level');

/** The outlines of the halls, each only once, and for each floor which one it has. */
export function outlinesOf(g: Garage): { rings: Vec2[][]; of: number[] } {
  const rings = g.floors.map((f) => ringOf(f.outline));
  const texts = rings.map((r) => JSON.stringify(r));
  const once = [...new Set(texts)];
  return { rings: once.map((t) => rings[texts.indexOf(t)]!), of: texts.map((t) => once.indexOf(t)) };
}

/** What is open to the sky, in the garage's frame: rings that do not overlap. */
export function openingsOf(g: Garage): Vec2[][] {
  const rings: Vec2[][] = [];
  for (const r of g.ramps) {
    if (r.kind === 'round') {
      rings.push(roundOpening(r).hole);
    } else {
      const { open: end, length } = openLength(r, g.floors[r.floor]!);
      const open = r.kind === 'level' ? length : end;
      const [ux, uy] = [(r.to[0] - r.from[0]) / length, (r.to[1] - r.from[1]) / length];
      const [nx, ny] = [(-uy * r.width) / 2, (ux * r.width) / 2];
      const [ex, ey] = [r.from[0] + ux * open, r.from[1] + uy * open];
      rings.push([[r.from[0] - nx, r.from[1] - ny], [ex - nx, ey - ny], [ex + nx, ey + ny], [r.from[0] + nx, r.from[1] + ny]]);
    }
  }
  for (const s of g.stairs ?? []) {
    const [x0, y0, x1, y1] = flightsOf(s, g.floors)[0]!.box;
    rings.push(([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Vec2[]).map(stairFrame(s)));
  }
  return rings;
}

/** The hole of a round ramp with its rim, and the parts of the rim: each from the inner to the outer edge, against the clock. */
export function roundOpening(r: RoundRamp): { hole: Vec2[]; rim: [inner: Vec2, outer: Vec2][] } {
  const disc = arc(r.around, r.outside, 0, 360).slice(1);
  const hole = r.street ? clip(disc, r.street.from, r.street.to) : disc;
  if (!r.rim) return { hole, rim: [] };
  // from a little after the way in around to the street, and along the street to where the lanes come up
  const first = Math.ceil(r.top[1] / ARC_STEP + 2) * ARC_STEP;
  if (!r.street) {
    // (the corners of the lanes and of the outer wall: with others the ground ends a little beside them)
    const rim = pairs(r, first, r.top[0] + 360);
    return { hole: [...[r.top[0], ...arcSteps(r.top[0] + 1e-6, first)].map((d) => onSteps(r.around, r.outside, d)), rim[0]![0], ...rim.map((p) => p[1])], rim };
  }
  const { from, to } = r.street;
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  const onLine = ([x, y]: Vec2): number => (x - r.around[0]) * ux + (y - r.around[1]) * uy;
  // the street's line seen from the middle of the disc: how far it is, and its direction
  const away = (from[0] - r.around[0]) * -uy + (from[1] - r.around[1]) * ux;
  const turn = Math.atan2(uy, ux) / rad;
  const last = Math.floor((Math.asin((away + r.rim) / (r.outside + r.rim)) / rad + turn) / ARC_STEP) * ARC_STEP + 360;
  const at = (along: number, left: number): Vec2 => [r.around[0] + ux * along - uy * left, r.around[1] + uy * along + ux * left];
  const east = Math.sqrt(r.outside ** 2 - away ** 2);
  const lane = away / Math.tan((r.top[0] - turn) * rad);
  const outer = onLine(onCircle(r.around, r.outside + r.rim, last));
  const n = 8;
  const street = Array.from({ length: n + 1 }, (_, i): [Vec2, Vec2] => [at(east + ((lane - east) * i) / n, away), at(outer + ((lane - outer) * i) / n, away + r.rim!)]);
  const round = pairs(r, first, last);
  const west: Vec2 = at(-east, away);
  const start = Math.ceil((Math.atan2(west[1] - r.around[1], west[0] - r.around[0]) / rad) / ARC_STEP + 1e-6) * ARC_STEP;
  return { hole: [west, ...arc(r.around, r.outside, start, first), ...round.map((p) => p[1]), ...street.map((p) => p[1]), at(lane, away)], rim: [...round, ...street] };
}

const pairs = (r: RoundRamp, from: number, to: number): [Vec2, Vec2][] =>
  [...arcSteps(from, to - 1e-6), to].map((d) => [onSteps(r.around, r.outside, d), onSteps(r.around, r.outside + r.rim!, d)]);

/** From the garage's frame to the world of a map with this origin, and back. */
export function frameOf(g: Pick<Garage, 'at' | 'heading'>, origin: { e0: number; n0: number }): { toWorld(x: number, y: number): Vec2; toLocal(x: number, z: number): Vec2 } {
  const [c, s] = [Math.cos(g.heading * rad), Math.sin(g.heading * rad)];
  const [x0, z0] = [g.at[0] - origin.e0, origin.n0 - g.at[1]];
  return {
    toWorld: (x, y) => [x0 + x * c - y * s, z0 - (x * s + y * c)],
    toLocal: (x, z) => {
      const [e, n] = [x - x0, z0 - z];
      return [e * c + n * s, n * c - e * s];
    },
  };
}
