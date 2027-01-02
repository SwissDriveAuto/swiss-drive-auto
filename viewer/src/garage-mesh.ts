/**
 * Builds a garage (garage.ts) as one mesh: what is drawn is also what carries and stops people and vehicles, so
 * nobody meets an invisible wall. The light of its lamps is computed in the shader from the rows of lamps, so the
 * whole garage is one draw call.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, ShapeUtils, Vector2, Vector4 } from 'three';
import type { Vec2 } from '../../tools/house/types.ts';
import {
  ARC_STEP, arc, arcSteps, areaOf, clip, dropOf, flightsOf, frameOf, hasLevelWay, LANDING, landingOf, MAX_LAMPS, onCircle, onSteps, openLength, RAIL, ringOf, ROOF, roundOpening, SLAB, spiralOf, stairFrame, STREET,
  type Garage, type GarageFloor, type InnerRamp, type LevelWay, type PlaceRow, type RoundRamp, type Stair, type StraightRamp,
} from './garage.ts';
import { HEADLIGHTS_GLSL, nightUniforms, type NightUniforms } from './headlights.ts';
import { PHOTO_GLSL, photoLayer, photoScale, photoUniforms, type PhotoUniforms } from './photo-surfaces.ts';
import { still } from './still.ts';

/** A lamp every so many metres along x, and its length. */
const LAMP_EVERY = 6;
const LAMP_LENGTH = 3;
/** Raised over the floor, so that lines never flicker, m. */
const PAINT = 0.012;
const PILLAR = 0.22;
const DOOR = { width: 1.3, height: 2.1 } as const;
const DIVIDER = { height: 0.8, half: 0.1 } as const;
const RISER = 0.17;
/** The ramp follows the real ground on this many degrees of the spiral, or metres of a straight ramp, and leaves it slowly. */
const JOIN = 20;
const JOIN_STRAIGHT = 4;
/** The ground at the edge of an opening is looked at on pieces of at most this length, m. */
const SEAM = 0.5;
/** Beside a level way in there is a low wall from this height of the ground on, m. */
const LOW_EDGE = 0.5;

type Colour = readonly [number, number, number];
const COLOURS = {
  floor: [0.1, 0.101, 0.103], concrete: [0.36, 0.355, 0.34], ceiling: [0.34, 0.33, 0.315], ramp: [0.1, 0.101, 0.103],
  paving: [0.3, 0.295, 0.28], paint: [0.85, 0.85, 0.82], steel: [0.5, 0.52, 0.53], yellow: [0.85, 0.62, 0.04], lamp: [1, 0.97, 0.88], step: [0.3, 0.295, 0.28],
} as const satisfies Record<string, Colour>;
/** What the shader does with a face: paint and steel, a ceiling that shows its boards, the asphalt of a hall with the lamps in it, a lamp, asphalt, concrete, and a wall of concrete with the seams of its formwork. */
const KIND = { plain: 0, boards: 1, shiny: 2, lamp: 3, asphalt: 4, concrete: 5, wall: 6 } as const;
/** The panels of the formwork, m. */
const PANEL = { width: 2.5, height: 1.25 } as const;
/** The light on a face: how much of the day comes in, and of the lamps where no row of them hangs (undefined: the rows). */
interface Light { sky: number; lamp?: number }
/** The same for a whole face, or for each of its corners. */
type Lighting = Light | ((x: number, y: number, h: number) => Light);
const HALL: Light = { sky: 0 };

/** A place on a face, for its texture, m: along it, up from `Builder.base`, and up from the floor at its foot. */
type On = readonly [along: number, up: number, foot: number];
/** Too high over a floor to be dirty from it, m. */
const CLEAN = 9;

/** A point: x, y in the garage's frame, and its height in the world. */
type P = [number, number, number];

export interface GarageGeometry {
  drawn: BufferGeometry;
  /** Floors, steps and ceilings; walls, pillars and low walls: for the collision, in world space. */
  floors: BufferGeometry;
  walls: BufferGeometry;
}

class Builder {
  private readonly pos: number[] = [];
  private readonly colour: number[] = [];
  private readonly at: number[] = [];
  private readonly kind: number[] = [];
  private readonly on: number[] = [];
  private readonly index = { floors: [] as number[], walls: [] as number[], solid: [] as number[], paint: [] as number[] };
  private readonly toWorld: (x: number, y: number) => Vec2;
  /** The ends of low walls so far, by their place. */
  private readonly ends = new Map<string, () => void>();
  /** Turns the next faces to where they are in the garage. */
  turn: (p: Vec2) => Vec2 = (p) => p;

  /** The height from which the formwork of the next walls is counted: that of their floor. */
  base = 0;
  /** The middle of the next walls, when they stand on a circle. */
  around: Vec2 | undefined;

  constructor(toWorld: (x: number, y: number) => Vec2) {
    this.toWorld = toWorld;
  }

  /** A flat convex ring of points; seen from the front they go against the clock. */
  face(part: 'floors' | 'walls' | 'solid' | 'paint', points: readonly P[], colour: Colour, kind: number, light: Lighting, on?: readonly On[]): void {
    if (points.length < 3) return;
    const first = this.pos.length / 3;
    for (const [i, [px, py, h]] of points.entries()) {
      const [x, y] = this.turn([px, py]);
      const [wx, wz] = this.toWorld(x, y);
      this.pos.push(wx, h, wz);
      this.colour.push(...colour);
      const { lamp, sky } = typeof light === 'function' ? light(x, y, h) : light;
      this.at.push(x, y, lamp ?? -1, sky);
      this.kind.push(kind);
      this.on.push(...(on?.[i] ?? [x, y, CLEAN]));
    }
    for (let i = 1; i + 1 < points.length; i++) this.index[part].push(first, first + i, first + i + 1);
  }

  /** A horizontal surface with holes, seen from above (`up`) or from below. */
  sheet(ring: readonly Vec2[], holes: readonly (readonly Vec2[])[], heightAt: (x: number, y: number) => number, up: boolean, colour: Colour, kind: number, light: Lighting): void {
    const flat = [ring, ...holes].flat();
    const points = (r: readonly Vec2[]) => r.map(([x, y]) => new Vector2(x, y));
    for (const corners of ShapeUtils.triangulateShape(points(ring), holes.map(points))) {
      const t = corners.map((c) => flat[c]!);
      if (areaOf(t) > 0 !== up) t.reverse();
      this.face('floors', t.map(([x, y]): P => [x, y, heightAt(x, y)]), colour, kind, light);
    }
  }

  /** A wall over the line from `a` to `b`: seen from its left (it stops from both sides). `hangs`: no floor is at its foot. `part`: of `paint` it is only seen, of `solid` it only stops. */
  wall(a: Vec2, b: Vec2, low: number | Vec2, high: number | Vec2, colour: Colour, light: Lighting, hangs = false, part: 'walls' | 'solid' | 'paint' = 'walls'): void {
    const [l0, l1] = typeof low === 'number' ? [low, low] : low;
    const [h0, h1] = typeof high === 'number' ? [high, high] : high;
    if (h0 - l0 < 1e-3 && h1 - l1 < 1e-3) return;
    const [u, v] = this.along(a, b);
    const over = hangs ? CLEAN : 0;
    const on: On[] = [[v, l1 - this.base, over], [u, l0 - this.base, over], [u, h0 - this.base, over + h0 - l0], [v, h1 - this.base, over + h1 - l1]];
    const kind = colour === COLOURS.concrete ? KIND.wall : colour === COLOURS.ramp ? KIND.asphalt : KIND.plain;
    this.face(part, [[b[0], b[1], l1], [a[0], a[1], l0], [a[0], a[1], h0], [b[0], b[1], h1]], colour, kind, light, on);
  }

  /** How far along its wall each end of a piece is: the next piece goes on there. */
  private along(a: Vec2, b: Vec2): Vec2 {
    if (this.around) {
      const [x, y] = this.around;
      const [from, to] = [a, b].map((p) => Math.atan2(p[1] - y, p[0] - x)) as Vec2;
      // (whole panels on the circle)
      const turn = Math.max(1, Math.round((2 * Math.PI * Math.hypot(a[0] - x, a[1] - y)) / PANEL.width)) * PANEL.width;
      const by = Math.atan2(Math.sin(to - from), Math.cos(to - from));
      return [(from / (2 * Math.PI)) * turn, ((from + by) / (2 * Math.PI)) * turn];
    }
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    // (two walls across from each other do not have the same stains)
    const start = a[0] * dx + a[1] * dy + 1.7 * (a[0] * dy - a[1] * dx);
    return [start, start + length];
  }

  /** The end of a low wall, like `wall`. Where the next piece of it goes on, both have their end in the same place: then there is none. */
  end(a: Vec2, b: Vec2, low: number, high: number, colour: Colour, light: Lighting): void {
    const { turn } = this;
    const key = [turn(a), turn(b)].map((p) => p.map((v) => Math.round(v * 1000)).join()).sort().join(' ');
    if (this.ends.delete(key)) return;
    this.ends.set(key, () => {
      this.turn = turn;
      this.wall(a, b, low, high, colour, light);
    });
  }

  build(): GarageGeometry {
    for (const draw of this.ends.values()) draw();
    const position = new BufferAttribute(new Float32Array(this.pos), 3);
    const drawn = new BufferGeometry();
    drawn.setAttribute('position', position);
    drawn.setAttribute('color', new BufferAttribute(new Float32Array(this.colour), 3));
    drawn.setAttribute('vtGarage', new BufferAttribute(new Float32Array(this.at), 4));
    drawn.setAttribute('vtGarageKind', new BufferAttribute(new Float32Array(this.kind), 1));
    drawn.setAttribute('vtGarageOn', new BufferAttribute(new Float32Array(this.on), 3));
    const { floors, walls, solid: unseen, paint } = this.index;
    drawn.setIndex(new BufferAttribute(new Uint32Array([...floors, ...walls, ...paint]), 1));
    drawn.computeBoundingSphere();
    const solid = (index: number[]) => {
      const g = new BufferGeometry();
      g.setAttribute('position', position);
      g.setIndex(new BufferAttribute(new Uint32Array(index), 1));
      return g;
    };
    return { drawn, floors: solid(floors), walls: solid([...walls, ...unseen]) };
  }
}

/** Builds the garage where the ground of the map is at `groundAt` (world x, z). */
export function garageGeometry(g: Garage, origin: { e0: number; n0: number }, groundAt: (x: number, z: number) => number | undefined): GarageGeometry {
  const { toWorld } = frameOf(g, origin);
  const b = new Builder(toWorld);
  const ground = (x: number, y: number): number => groundAt(...toWorld(x, y)) ?? g.height;
  const at = (depth: number): number => g.height - depth;

  g.floors.forEach((f, i) => hall(b, g, f, i, at));
  for (const r of g.ramps) {
    if (r.kind === 'round') roundRamp(b, g, r, at, ground);
    else if (r.kind === 'level') levelWay(b, g, r, at, ground);
    else straightRamp(b, g, r, at, ground);
  }
  for (const r of g.inner ?? []) innerRamp(b, g, r, at);
  for (const s of g.stairs ?? []) {
    b.turn = stairFrame(s);
    stairs(b, g, s, at, (x, y) => ground(...b.turn([x, y])));
  }
  return b.build();
}

const coreRing = (s: Stair): Vec2[] => {
  const [[x, y], [w, h]] = [s.at, s.size];
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
};

// ---------------------------------------------------------------- a floor

function hall(b: Builder, g: Garage, f: GarageFloor, index: number, at: (depth: number) => number): void {
  const ring = ringOf(f.outline);
  const cores = (g.stairs ?? []).map(coreRing);
  const [low, high] = [at(f.depth), at(f.depth - f.clear)];
  b.base = low;
  /** The holes of the ramps inside: in this floor for those that go down from it, in its ceiling for those that come down to it. */
  const holes = (floor: number): Vec2[][] => (g.inner ?? []).filter((r) => r.floor === floor).map((r) => innerHole(g, r));
  const above = holes(index);
  b.sheet(ring, [...cores, ...holes(index + 1)], () => low, true, COLOURS.floor, KIND.shiny, HALL);
  b.sheet(ring, [...cores, ...above], () => high, false, COLOURS.ceiling, KIND.boards, HALL);
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    for (const [s, t] of closedParts(g, index, p, q)) b.wall(mix(p, q, s), mix(p, q, t), low, high, COLOURS.concrete, HALL);
  });
  if (hasLevelWay(g)) shell(b, g, ring, [...cores, ...above], index, low, high + ROOF);
  for (const row of f.rows ?? []) places(b, row, low, high);
  for (const y of f.lamps ?? []) {
    const xs = ring.map((p) => p[0]);
    for (let x = Math.ceil(Math.min(...xs) / LAMP_EVERY) * LAMP_EVERY; x < Math.max(...xs); x += LAMP_EVERY) {
      if (!inHall(ring, x, y)) continue;
      // (no lamp hangs in the hole over a ramp)
      if (above.some((hole) => [-1, -0.5, 0, 0.5, 1].some((k) => inHall(hole, x + (k * LAMP_LENGTH) / 2, y)))) continue;
      const [x0, x1, y0, y1, h] = [x - LAMP_LENGTH / 2, x + LAMP_LENGTH / 2, y - 0.07, y + 0.07, high - 0.06];
      b.face('paint', [[x0, y1, h], [x1, y1, h], [x1, y0, h], [x0, y0, h]], COLOURS.lamp, KIND.lamp, HALL);
      b.face('paint', [[x0, y0, h], [x1, y0, h], [x1, y0, high], [x0, y0, high]], COLOURS.lamp, KIND.lamp, HALL);
      b.face('paint', [[x1, y1, h], [x0, y1, h], [x0, y1, high], [x1, y1, high]], COLOURS.lamp, KIND.lamp, HALL);
    }
  }
}

/** The outside of a hall, for where the ground of the map is lower than its ceiling: a roof and walls. */
function shell(b: Builder, g: Garage, ring: readonly Vec2[], holes: readonly (readonly Vec2[])[], index: number, low: number, roof: number): void {
  const day: Light = { sky: 0.9, lamp: 0 };
  // (two halls with one outline overlap in height: not in the same plane)
  const skin = 0.03 + 0.005 * index;
  b.sheet(ring, holes, () => roof, true, COLOURS.concrete, KIND.concrete, day);
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    // (against the clock: the hall is on the left)
    const out = ([x, y]: Vec2): Vec2 => [x + ((q[1] - p[1]) / length) * skin, y - ((q[0] - p[0]) / length) * skin];
    for (const [s, t] of closedParts(g, index, p, q)) {
      const [a, c] = [mix(p, q, s), mix(p, q, t)];
      b.wall(out(c), out(a), low - 0.5, roof, COLOURS.concrete, day);
      b.face('walls', [[...a, roof], [...out(a), roof], [...out(c), roof], [...c, roof]], COLOURS.concrete, KIND.concrete, day);
    }
  });
}

const apart = (p: Vec2, q: Vec2): number => Math.hypot(q[0] - p[0], q[1] - p[1]);
const mix = (p: Vec2, q: Vec2, t: number): Vec2 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];

function inHall(ring: readonly Vec2[], x: number, y: number): boolean {
  let inside = false;
  ring.forEach(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  });
  return inside;
}

/** The parts of an edge of a floor's outline (0 … 1) that are wall: not where a ramp comes in. */
function closedParts(g: Garage, floor: number, p: Vec2, q: Vec2): Vec2[] {
  const middle = mix(p, q, 0.5);
  const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
  let parts: Vec2[] = [[0, 1]];
  for (const r of g.ramps) {
    if (r.kind === 'round') {
      // (the ramp builds its own wall, with a hole where it comes in)
      if (Math.abs(Math.hypot(middle[0] - r.around[0], middle[1] - r.around[1]) - r.outside) < 0.1) return [];
    } else if (r.floor === floor) {
      const [ux, uy] = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
      const along = (r.to[0] - p[0]) * ux + (r.to[1] - p[1]) * uy;
      const across = (r.to[1] - p[1]) * ux - (r.to[0] - p[0]) * uy;
      if (Math.abs(across) > 0.1 || along < 0 || along > length) continue;
      const [from, to] = [(along - r.width / 2) / length, (along + r.width / 2) / length];
      parts = parts.flatMap(([s, t]): Vec2[] => [[s, Math.min(t, from)], [Math.max(s, to), t]]).filter(([s, t]) => t - s > 1e-6);
    }
  }
  return parts;
}

function places(b: Builder, r: PlaceRow, low: number, high: number): void {
  const length = Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1]);
  const [ux, uy] = [(r.to[0] - r.from[0]) / length, (r.to[1] - r.from[1]) / length];
  const point = (along: number, left: number, h: number): P => [r.from[0] + ux * along - uy * left, r.from[1] + uy * along + ux * left, h];
  const h = low + PAINT;
  for (let i = 0; i <= r.count; i++) {
    const a = (length * i) / r.count;
    b.face('paint', [point(a - 0.05, 0, h), point(a + 0.05, 0, h), point(a + 0.05, r.depth, h), point(a - 0.05, r.depth, h)], COLOURS.paint, KIND.plain, HALL);
    if (r.pillarEvery && i % r.pillarEvery === 0) pillar(b, point(a, 0.5, 0), low, high);
  }
}

function pillar(b: Builder, [x, y]: P, low: number, high: number): void {
  const bands: [number, number, Colour][] = [[low, low + 0.9, COLOURS.steel], [low + 0.9, low + 1.02, COLOURS.yellow], [low + 1.02, low + 1.2, COLOURS.steel], [low + 1.2, low + 1.32, COLOURS.yellow], [low + 1.32, high, COLOURS.steel]];
  const ring = arc([x, y], PILLAR, 0, 360, 36);
  for (let i = 0; i + 1 < ring.length; i++) for (const [h0, h1, colour] of bands) b.wall(ring[i + 1]!, ring[i]!, h0, h1, colour, HALL);
}

/** A low wall around an opening, outside the line from `a` to `c` (the opening is on its left), standing on the ground; `outer`: its other side, where the line bends; `foot`: how deep it goes into the ground (not through the ceiling of a lane); `hidden`: up to these heights its ends at `a` and `c` are in the wall of a hall; `lid`: the ceiling of a room under it, where its foot must not be seen. */
function parapet(b: Builder, a: Vec2, c: Vec2, height: number, ground: (x: number, y: number) => number, outer?: readonly [Vec2, Vec2], foot = 0.4, hidden: Vec2 = [-Infinity, -Infinity], lid = -Infinity): void {
  if (!height) return;
  const length = Math.hypot(c[0] - a[0], c[1] - a[1]);
  const [nx, ny] = [((c[1] - a[1]) / length) * 0.25, (-(c[0] - a[0]) / length) * 0.25];
  const [a2, c2]: readonly [Vec2, Vec2] = outer ?? [[a[0] + nx, a[1] + ny], [c[0] + nx, c[1] + ny]];
  const [ga, gc] = [ground(...a), ground(...c)];
  const day: Light = { sky: 0.9, lamp: 0 };
  b.wall(a, c, [ga, gc], [ga + height, gc + height], COLOURS.concrete, day);
  const feet: Vec2 = [gc - foot, ga - foot];
  const seen = [gc, ga].map((h, i) => (h > lid ? Math.max(feet[i]!, lid) : feet[i]!)) as Vec2;
  const cut = seen[0] > feet[0] || seen[1] > feet[1];
  b.wall(c2, a2, feet, [gc + height, ga + height], COLOURS.concrete, day, false, cut ? 'solid' : 'walls');
  if (cut) b.wall(c2, a2, seen, [gc + height, ga + height], COLOURS.concrete, day, false, 'paint');
  b.face('walls', [[a[0], a[1], ga + height], [a2[0], a2[1], ga + height], [c2[0], c2[1], gc + height], [c[0], c[1], gc + height]], COLOURS.concrete, KIND.concrete, { sky: 1, lamp: 0 });
  // its ends, where no other piece goes on
  if (ga + height > hidden[0]) b.end(a2, a, Math.max(ga, hidden[0]), ga + height, COLOURS.concrete, day);
  if (gc + height > hidden[1]) b.end(c, c2, Math.max(gc, hidden[1]), gc + height, COLOURS.concrete, day);
}

/** The parts of a metre, 0 to 1, in which the ground is a straight line: it bends at the edges of the map's triangles, which are not known here. */
function straightParts(ground: (w: number) => number, from = 0, to = 1): Vec2[] {
  const at = (t: number): number => ground(from + (to - from) * t);
  const [first, last] = [at(0), at(1)];
  if (to - from < 1 / 64 || [0.25, 0.5, 0.75].every((t) => Math.abs(at(t) - first - (last - first) * t) < 0.002)) return [[from, to]];
  const middle = (from + to) / 2;
  return [...straightParts(ground, from, middle), ...straightParts(ground, middle, to)];
}

/** What an edge of an opening has already, at each part of its length (0 … 1): from which height to which. */
interface Closed { low?: (w: number) => number; high: (w: number) => number }
const line = ([p, q]: Vec2) => (w: number): number => p + (q - p) * w;

/** A wall from `foot` up to `top`, the ground at the ends of its piece, with a low wall on that. */
function closedBy(foot: Vec2, top: Vec2, parapet: number): Closed {
  const [f, t] = [line(foot), line(top)];
  // (where the foot is higher there is no wall)
  if (!parapet && top[0] - foot[0] < 1e-3 && top[1] - foot[1] < 1e-3) return { low: f, high: f };
  return { low: (w) => Math.min(f(w), t(w)), high: (w) => Math.max(f(w), t(w) + parapet) };
}

/**
 * Closes an edge of an opening from `a` to `c` where the ground of the map is higher or lower than what was built from its height at the
 * two ends, or one sees below the ground there. Only for the eye: what carries and stops stays as it is.
 */
function seam(b: Builder, a: Vec2, c: Vec2, ground: (x: number, y: number) => number, { low, high }: Closed, colour: Colour, light: Lighting): void {
  const n = Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / SEAM);
  const groundAt = (w: number): number => ground(...mix(a, c, w));
  for (const [built, up] of low ? [[high, 1], [low, -1]] as const : [[high, 1]] as const) {
    const open = (w: number): number => (groundAt(w) - built(w)) * up;
    for (let i = 0; i < n; i++) for (const [u, v] of straightParts((w) => open((i + w) / n))) {
      let [s, t] = [(i + u) / n, (i + v) / n];
      let [p, q] = [open(s), open(t)];
      if (Math.max(p, q) < 1e-3) continue;
      // (only as far as the ground is beyond what is there)
      const zero = s + ((t - s) * p) / (p - q);
      if (p < 0) [s, p] = [zero, 0];
      if (q < 0) [t, q] = [zero, 0];
      const [x, y] = [built(s), built(t)];
      b.wall(mix(a, c, s), mix(a, c, t), up > 0 ? [x, y] : [x - p, y - q], up > 0 ? [x + p, y + q] : [x, y], colour, light, true, 'paint');
    }
  }
}

// ---------------------------------------------------------------- ramps

/**
 * A strip of floor under the joint between a ramp and a hall, m: so far to each side, and so little below both. The numbers of the two
 * may differ by a few centimetres, and the corners of two arcs do not meet: without it, a wheel falls through the gap.
 */
const SILL = { half: 0.06, below: 0.003 };

function straightRamp(b: Builder, g: Garage, r: StraightRamp, at: (depth: number) => number, ground: (x: number, y: number) => number): void {
  const f = g.floors[r.floor]!;
  const { open, length, depthAt } = openLength(r, f);
  const [ux, uy] = [(r.to[0] - r.from[0]) / length, (r.to[1] - r.from[1]) / length];
  const point = (s: number, left: number): Vec2 => [r.from[0] + ux * s - uy * left, r.from[1] + uy * s + ux * left];
  const h = (s: number, left: number): number => {
    const w = Math.min(1, s / JOIN_STRAIGHT);
    return (1 - w) * (ground(...point(s, left)) - depthAt(s)) + w * at(depthAt(s));
  };
  const ceiling = at(f.depth - f.clear);
  b.base = at(f.depth);
  const half = r.width / 2;
  const cuts = [...new Set([...Array.from({ length: Math.ceil(length) }, (_, i) => i), open, length])].sort((x, y) => x - y);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [s, t] = [cuts[i]!, cuts[i + 1]!];
    const covered = s >= open;
    const light: Light = covered ? { sky: 0.15, lamp: 0.45 } : { sky: Math.max(0.35, 1 - depthAt(s) / 4), lamp: 0.1 };
    const [a, c, d, e] = [point(s, -half), point(t, -half), point(t, half), point(s, half)];
    b.face('floors', [[...a, h(s, -half)], [...c, h(t, -half)], [...d, h(t, half)], [...e, h(s, half)]], COLOURS.ramp, KIND.asphalt, light);
    const top = (p: Vec2): number => (covered ? ceiling : ground(...p));
    b.wall(a, c, [h(s, -half), h(t, -half)], [top(a), top(c)], COLOURS.concrete, light);
    b.wall(d, e, [h(t, half), h(s, half)], [top(d), top(e)], COLOURS.concrete, light);
    if (covered) b.sheet([a, c, d, e], [], () => ceiling, false, COLOURS.ceiling, KIND.boards, light);
    else {
      parapet(b, a, c, g.parapet, ground);
      parapet(b, d, e, g.parapet, ground);
      seam(b, a, c, ground, closedBy([h(s, -half), h(t, -half)], [ground(...a), ground(...c)], g.parapet), COLOURS.concrete, light);
      seam(b, d, e, ground, closedBy([h(t, half), h(s, half)], [ground(...d), ground(...e)], g.parapet), COLOURS.concrete, light);
    }
  }
  const top = line([h(0, half), h(0, -half)]);
  seam(b, point(0, half), point(0, -half), ground, { low: top, high: top }, COLOURS.ramp, { sky: 1, lamp: 0.1 });
  const sill = at(f.depth) - SILL.below;
  b.sheet([point(length - SILL.half, -half), point(length + SILL.half, -half), point(length + SILL.half, half), point(length - SILL.half, half)], [], () => sill, true, COLOURS.ramp, KIND.asphalt, HALL);
  // the end of the opening: the street's edge
  if (open < length) {
    const [p, q] = [point(open, -half), point(open, half)];
    b.wall(p, q, ceiling, [ground(...p), ground(...q)], COLOURS.concrete, { sky: 0.6, lamp: 0 }, true);
    parapet(b, p, q, g.parapet, ground, undefined, 0.05);
    seam(b, p, q, ground, closedBy([ceiling, ceiling], [ground(...p), ground(...q)], g.parapet), COLOURS.concrete, { sky: 0.6, lamp: 0 });
  }
}

/** The floor from the open ground to a hall, the walls beside it where the ground is higher, and the wall over the door. */
function levelWay(b: Builder, g: Garage, r: LevelWay, at: (depth: number) => number, ground: (x: number, y: number) => number): void {
  const f = g.floors[r.floor]!;
  const length = Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1]);
  const point = along(r, length);
  const [low, ceiling] = [at(f.depth), at(f.depth - f.clear)];
  b.base = low;
  const half = r.width / 2;
  // from the real ground to the height of the hall, level again before the door
  const h = (s: number, left: number): number => {
    const w = Math.min(1, s / (length - 1));
    return (1 - w) * ground(...point(0, left)) + w * low;
  };
  const day: Light = { sky: 0.9, lamp: 0 };
  const cuts = [...new Set([...Array.from({ length: Math.ceil(length) }, (_, i) => i), length - 1, length])].sort((x, y) => x - y);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [s, t] = [cuts[i]!, cuts[i + 1]!];
    // (in two halves: the ground is not level from one side to the other)
    for (const [l0, l1] of [[-half, 0], [0, half]] as const)
      b.face('floors', [[...point(s, l0), h(s, l0)], [...point(t, l0), h(t, l0)], [...point(t, l1), h(t, l1)], [...point(s, l1), h(s, l1)]], COLOURS.ramp, KIND.asphalt, day);
    for (const [left, p, q] of [[-half, s, t], [half, t, s]] as const) {
      const [a, c] = [point(p, left), point(q, left)];
      const [ga, gc, ha, hc] = [ground(...a), ground(...c), h(p, left), h(q, left)];
      // (a way in as wide as the side of its hall: no wall behind the end of its low wall)
      const inWall = inHall(ringOf(f.outline), ...point(length + 0.05, left * (1 + 0.24 / half)));
      // where the ground bends, and where it comes up through the floor, a new piece begins
      const corners = [{ at: a, ground: ga, floor: ha }];
      for (const [u, v] of straightParts((w) => ground(...mix(a, c, w)))) {
        const [from, to] = [u, v].map((w) => ({ at: w === 1 ? c : mix(a, c, w), ground: w === 1 ? gc : ground(...mix(a, c, w)), floor: ha + (hc - ha) * w })) as [(typeof corners)[0], (typeof corners)[0]];
        const [over, next] = [from.ground - from.floor, to.ground - to.floor];
        const w = over / (over - next);
        if (over * next < 0) corners.push({ at: mix(from.at, to.at, w), ground: from.ground + (to.ground - from.ground) * w, floor: from.floor + (to.floor - from.floor) * w });
        corners.push(to);
      }
      for (let k = 0; k + 1 < corners.length; k++) {
        const [from, to] = [corners[k]!, corners[k + 1]!];
        b.wall(from.at, to.at, [Math.min(from.ground, from.floor), Math.min(to.ground, to.floor)], [Math.max(from.ground, from.floor), Math.max(to.ground, to.floor)], COLOURS.concrete, day);
        // (nobody falls from less, and one gets in and out beside the road)
        if (Math.max(ga - ha, gc - hc) <= LOW_EDGE || from.ground + to.ground <= from.floor + to.floor) continue;
        const groundOf = (x: number, y: number): number => corners.find(({ at }) => at[0] === x && at[1] === y)!.ground;
        parapet(b, from.at, to.at, g.parapet, groundOf, undefined, undefined, [from, to].map(({ at }) => (inWall && at === (left < 0 ? c : a) && t === length ? ceiling + ROOF : -Infinity)) as Vec2);
      }
    }
  }
  const sill = low - SILL.below;
  b.sheet([point(length - SILL.half, -half), point(length + SILL.half, -half), point(length + SILL.half, half), point(length - SILL.half, half)], [], () => sill, true, COLOURS.ramp, KIND.asphalt, HALL);
  const [p, q] = [point(length, -half), point(length, half)];
  const over = [p, q].map((c) => Math.max(ceiling + ROOF, ground(...c))) as [number, number];
  b.wall(p, q, ceiling, over, COLOURS.concrete, day, true);
  const walled = Math.max(ground(...p), ground(...q)) > ceiling + ROOF;
  seam(b, p, q, ground, { high: line([over[0] + (walled ? g.parapet : 0), over[1] + (walled ? g.parapet : 0)]) }, COLOURS.concrete, day);
  for (const [l0, l1] of [[half, 0], [0, -half]] as const) {
    const top = line([h(0, l0), h(0, l1)]);
    seam(b, point(0, l0), point(0, l1), ground, { low: top, high: top }, COLOURS.ramp, day);
  }
  if (walled) parapet(b, p, q, g.parapet, (x, y) => Math.max(ceiling + ROOF, ground(x, y)), undefined, 0.05);
}

/** The hole over a ramp inside the halls. */
function innerHole(g: Garage, r: InnerRamp): Vec2[] {
  const { open, length } = openLength(r, { depth: dropOf(r, g.floors) });
  const point = along(r, length);
  const half = r.width / 2;
  return [point(0, -half), point(open, -half), point(open, half), point(0, half)];
}

/** From metres after the top of a straight ramp and to its left to the garage's frame. */
const along = ({ from, to }: Pick<StraightRamp, 'from' | 'to'>, length: number): ((s: number, left: number) => Vec2) => {
  const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  return (s, left) => [from[0] + ux * s - uy * left, from[1] + uy * s + ux * left];
};

/** A ramp from one hall to the next: solid below, open above, with low walls on both floors. */
function innerRamp(b: Builder, g: Garage, r: InnerRamp, at: (depth: number) => number): void {
  const [upper, lower] = [g.floors[r.floor - 1]!, g.floors[r.floor]!];
  const { open, length, depthAt } = openLength(r, { depth: dropOf(r, g.floors) });
  const point = along(r, length);
  const [top, low, ceiling] = [at(upper.depth), at(lower.depth), at(lower.depth - lower.clear)];
  b.base = low;
  const h = (s: number): number => top - depthAt(s);
  const rail = top + RAIL.height;
  const [half, edge] = [r.width / 2, r.width / 2 + RAIL.thick];
  const light: Light = { sky: 0, lamp: 0.5 };
  /** Where the ramp is at this height. */
  const where = (height: number): number => {
    let [a, c] = [0, length];
    for (let i = 0; i < 40; i++) {
      const m = (a + c) / 2;
      if (h(m) > height) a = m;
      else c = m;
    }
    return a;
  };
  const cap = (points: readonly Vec2[], heights: readonly number[]) => b.face('walls', points.map((p, i): P => [p[0], p[1], heights[i]!]), COLOURS.yellow, KIND.plain, HALL);
  // (also where the ramp, and its low wall, come out of the ceiling below: else a gap stays there)
  const cuts = [...new Set([...Array.from({ length: Math.ceil(length) }, (_, i) => i), where(ceiling), where(ceiling - RAIL.height), open, length])].sort((x, y) => x - y);
  /** The top of the low wall on the lower floor. */
  const over = (s: number): number => Math.min(h(s) + RAIL.height, ceiling);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [s, t] = [cuts[i]!, cuts[i + 1]!];
    b.face('floors', [[...point(s, -half), h(s)], [...point(t, -half), h(t)], [...point(t, half), h(t)], [...point(s, half), h(s)]], COLOURS.ramp, KIND.asphalt, light);
    // (from p to q the ramp is on the left, on both sides)
    for (const [side, p, q] of [[-1, s, t], [1, t, s]] as const) {
      const [a, c, a2, c2] = [point(p, side * half), point(q, side * half), point(p, side * edge), point(q, side * edge)];
      b.wall(a, c, [Math.min(h(p), ceiling), Math.min(h(q), ceiling)], [over(p), over(q)], COLOURS.concrete, light);
      b.wall(c2, a2, low, [over(q), over(p)], COLOURS.concrete, HALL);
      if (over(p) < ceiling || over(q) < ceiling) cap([a, a2, c2, c], [over(p), over(p), over(q), over(q)]);
      if (s >= open) continue;
      b.wall(a, c, [Math.max(h(p), ceiling), Math.max(h(q), ceiling)], rail, COLOURS.concrete, light);
      b.wall(c2, a2, top, rail, COLOURS.concrete, HALL);
      cap([a, a2, c2, c], [rail, rail, rail, rail]);
    }
  }
  // the ends: at the top the two low walls, and below it the back; at the foot the edge of the hole, and the two low walls
  for (const side of [-1, 1]) {
    b.wall(point(0, side * half), point(0, side * edge), top, rail, COLOURS.concrete, HALL);
    b.wall(point(length, side * half), point(length, side * edge), low, over(length), COLOURS.concrete, HALL);
    b.wall(point(open, side * edge), point(open + RAIL.thick, side * edge), top, rail, COLOURS.concrete, HALL);
  }
  b.wall(point(0, -edge), point(0, edge), low, ceiling, COLOURS.concrete, HALL);
  b.wall(point(open, -half), point(open, half), ceiling, rail, COLOURS.concrete, light, true);
  b.wall(point(open + RAIL.thick, edge), point(open + RAIL.thick, -edge), top, rail, COLOURS.concrete, HALL);
  cap([point(open, -edge), point(open + RAIL.thick, -edge), point(open + RAIL.thick, edge), point(open, edge)], [rail, rail, rail, rail]);
  b.sheet([point(-SILL.half, -half), point(SILL.half, -half), point(SILL.half, half), point(-SILL.half, half)], [], () => top - SILL.below, true, COLOURS.ramp, KIND.asphalt, light);
}

function roundRamp(b: Builder, g: Garage, r: RoundRamp, at: (depth: number) => number, ground: (x: number, y: number) => number): void {
  const spiral = spiralOf(r, g.floors);
  const { street, around } = r;
  b.base = at(g.floors[0]!.depth);
  b.around = around;
  // the rim around the hole is as high as the ground at its outer edge, and so are the walls on it
  const { hole, rim } = roundOpening(r);
  const rimEdge = (p: Vec2, q: Vec2, at: Vec2): void => seam(b, p, q, ground, { low: line(at), high: line(at) }, COLOURS.paving, { sky: 0.95, lamp: 0 });
  rim.forEach(([a, c], i) => {
    const next = rim[i + 1];
    if (!next) return;
    const [h0, h1] = [ground(...c), ground(...next[1])];
    b.face('floors', [[...a, h0], [...c, h0], [...next[1], h1], [...next[0], h1]], COLOURS.paving, KIND.concrete, { sky: 0.95, lamp: 0 });
    rimEdge(c, next[1], [h0, h1]);
    if (i === 0) rimEdge(a, c, [h0, h0]);
    // (without a street, the wall at the beginning of the lanes reaches a little over the straight side of the circle)
    if (i === rim.length - 2) rimEdge(street ? next[0] : onCircle(around, r.outside, r.top[0]), next[1], [h1, h1]);
  });
  const onRim = (p: Vec2): boolean => rim.some(([a], i) => {
    const c = rim[i + 1]?.[0];
    return !!c && apart(a, p) + apart(p, c) - apart(a, c) < 0.01;
  });
  /** The ground at the edge of the hole. */
  const edgeAt = (x: number, y: number): number => {
    let best: { d: number; h: number } | undefined;
    rim.forEach(([a, c], i) => {
      const [b1, c1] = rim[i + 1] ?? [a, c];
      const [ex, ey] = [b1[0] - a[0], b1[1] - a[1]];
      const t = Math.min(1, Math.max(0, ((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1)));
      const d = Math.hypot(a[0] + ex * t - x, a[1] + ey * t - y);
      if (d < 3 && (!best || d < best.d)) best = { d, h: ground(...c) * (1 - t) + ground(...c1) * t };
    });
    return best?.h ?? ground(x, y);
  };
  const point = (radius: number, degrees: number): Vec2 => onCircle(around, radius, degrees);
  const turned = (d: number): number => Math.round((((d % 360) + 360) % 360) * 1e6) / 1e6;
  /** Corners of the floors on the circle. */
  const corners = new Set(g.floors.flatMap((f) => ringOf(f.outline)).filter((p) => Math.abs(Math.hypot(p[0] - around[0], p[1] - around[1]) - r.outside) < 0.1).map((p) => turned(degreesOf(p, around))));
  // (the walls are also cut where the lanes meet the floors, and where the outline of a floor leaves the circle; such a corner lies on the straight side of the circle, as the floor's outline does)
  const onSide = (radius: number, degrees: number): Vec2 => (corners.has(degrees) ? point(radius, degrees) : onSteps(around, radius, degrees));
  const cover = at(STREET);
  /** The ceiling under the flat part: also where the ground dips, it stays below the asphalt. */
  const flat = (x: number, y: number): number => Math.min(cover, ground(x, y) - SLAB);
  const h = (degrees: number, [x, y]: Vec2): number => {
    const depth = spiral.depthAt(degrees);
    const w = Math.min(1, Math.max(0, (degrees - r.top[1]) / JOIN));
    return (1 - w) * (ground(x, y) - depth) + w * at(depth);
  };
  const isStreet = ([x, y]: Vec2): boolean => !!street && (street.to[0] - street.from[0]) * (y - street.from[1]) - (street.to[1] - street.from[1]) * (x - street.from[0]) > 0;
  /** The day, less of it the deeper, and the lamps from where the street or another turn is above. */
  const shade = (street ? degreesOf(street.to, around) : r.top[0]) + 350;
  const lightAt = (degrees: number): Light => {
    const under = Math.min(1, Math.max(0, (degrees - shade) / 50));
    return { sky: (1 - spiral.depthAt(degrees) / 5.5) * (1 - under), lamp: 0.08 + 0.42 * under };
  };
  // whole steps, so the corners lie on those of the outer wall and of the opening
  const steps = [...new Set([spiral.start, ...arcSteps(spiral.start, spiral.end), spiral.end])].sort((p, q) => p - q);
  const rings = [r.core, (r.core + r.divider) / 2, r.divider, (r.divider + r.outside) / 2, r.outside];
  /** (at the outer wall as its corners are: else it lies over the floor of a hall) */
  const edge = (k: number, degrees: number): Vec2 => (k === 4 ? onSide(r.outside, turned(degrees)) : point(rings[k]!, degrees));
  for (let i = 0; i + 1 < steps.length; i++) {
    const [s, t] = [steps[i]!, steps[i + 1]!];
    const angleOf = (p: Vec2): number => {
      let d = degreesOf(p, around);
      while (d < s - 180) d += 360;
      while (d > s + 180) d -= 360;
      return Math.min(t, Math.max(s, d));
    };
    // (level from the middle outwards: only the angle counts)
    const heightOf = (x: number, y: number): number => {
      return h(angleOf([x, y]), [x, y]);
    };
    for (let k = 0; k + 1 < rings.length; k++) {
      let cell: Vec2[] = [point(rings[k]!, s), edge(k + 1, s), edge(k + 1, t), point(rings[k]!, t)];
      if (s < r.top[1] + 10 && street) cell = clip(cell, street.from, street.to);
      if (cell.length < 3) continue;
      b.sheet(cell, [], heightOf, true, COLOURS.ramp, KIND.asphalt, (x, y) => lightAt(angleOf([x, y])));
      // (the flat part at the ground has one ceiling with the street)
      if (s + 360 < spiral.end) b.sheet(cell, [], (x, y) => (t <= r.top[1] + 1 ? flat(x, y) : Math.min(heightOf(x, y) - SLAB, s < r.top[1] + 30 ? cover : Infinity)), false, COLOURS.ceiling, KIND.boards, { sky: 0.15, lamp: 0.45 });
    }
    spiral.landings.forEach(([l0, l1], n) => {
      if (t <= l0 || s >= l1) return;
      const floor = at(g.floors[n]!.depth);
      // (so far also in the middle of a step, where a straight line is nearer)
      const [inside, beyond] = [r.outside - SILL.half, (r.outside + SILL.half) / Math.cos((ARC_STEP / 2) * (Math.PI / 180))];
      b.sheet([point(inside, s), point(beyond, s), point(beyond, t), point(inside, t)], [], (x, y) => Math.min(floor, heightOf(x, y)) - SILL.below, true, COLOURS.ramp, KIND.asphalt, HALL);
    });
    // the low wall between the lanes, not where they cross
    const middle = (s + t) / 2;
    const free = [r.top[1] + 27 >= middle, ...spiral.landings.map(([l0, l1]) => middle > l0 - 8 && middle < l1 + 5)].some(Boolean);
    if (!free) {
      const light = (x: number, y: number) => lightAt(angleOf([x, y]));
      const [low, high] = [r.divider - DIVIDER.half, r.divider + DIVIDER.half];
      const [hs, ht] = [h(s, point(r.divider, s)), h(t, point(r.divider, t))];
      b.wall(point(low, t), point(low, s), [ht, hs], [ht + DIVIDER.height, hs + DIVIDER.height], COLOURS.concrete, light);
      b.wall(point(high, s), point(high, t), [hs, ht], [hs + DIVIDER.height, ht + DIVIDER.height], COLOURS.concrete, light);
      b.face('walls', [[...point(low, s), hs + DIVIDER.height], [...point(high, s), hs + DIVIDER.height], [...point(high, t), ht + DIVIDER.height], [...point(low, t), ht + DIVIDER.height]], COLOURS.yellow, KIND.plain, light);
    }
    // lamps on the outer wall where the sky is not seen
    if (middle > r.top[1] + 60 && lightAt(middle).lamp! > 0.2 && i % 4 === 0) {
      const [p, q] = [point(r.outside - 0.08, s), point(r.outside - 0.08, t)];
      const [hs, ht] = [h(s, p) + 2.2, h(t, q) + 2.2];
      b.face('paint', [[...p, hs], [...q, ht], [...q, ht + 0.12], [...p, hs + 0.12]].reverse() as P[], COLOURS.lamp, KIND.lamp, HALL);
    }
  }
  // the walls: the drum in the middle and the outer one, from the lowest turn to the ground or the street
  const lowest = (degrees: number): number => {
    let d = degrees;
    while (d + 360 <= spiral.end + 1e-6) d += 360;
    return d;
  };
  const wallSteps = [...new Set([...arcSteps(0, 360), 360, ...g.floors.flatMap((_, n) => landingOf(r, n)).map(turned), ...corners])].sort((p, q) => p - q);
  for (let i = 0; i + 1 < wallSteps.length; i++) {
    const [s, t] = [wallSteps[i]!, wallSteps[i + 1]!];
    const middle = (s + t) / 2;
    const turn = lowest(middle) - middle;
    const pair = (radius: number): [Vec2, Vec2] => [onSide(radius, s), onSide(radius, t)];
    for (const radius of [r.core, r.outside]) {
      const [p, q] = pair(radius);
      const covered = isStreet(mix(p, q, 0.5));
      // (a floor can lie deeper than the last lane beside it: the wall goes down to it, or one sees and drives below the lanes)
      const beside = radius === r.outside ? g.floors.filter((f) => joins(f, middle, r)) : [];
      const deepest = Math.min(...beside.map((f) => at(f.depth)));
      const bottom: Vec2 = [Math.min(deepest, h(s + turn, p) - 0.05), Math.min(deepest, h(t + turn, q) - 0.05)];
      // (where the ground is lower than a hall beside it, the wall goes up to the roof of that)
      const roof = hasLevelWay(g) ? Math.max(...beside.map((f) => at(f.depth - f.clear) + ROOF)) : -Infinity;
      const [gp, gq] = [edgeAt(...p), edgeAt(...q)];
      const exposed = roof > Math.min(gp, gq);
      const top: Vec2 = covered ? [cover, cover] : radius === r.core ? [at(0), at(0)] : [Math.max(gp, roof), Math.max(gq, roof)];
      // the drum is seen from outside, the outer wall from inside
      const draw = (low: Vec2, high: Vec2, light: Lighting) => (radius === r.core ? b.wall(q, p, [low[1], low[0]], [high[1], high[0]], COLOURS.concrete, light, true) : b.wall(p, q, low, high, COLOURS.concrete, light, true));
      // holes where a floor joins
      const opens = (f: GarageFloor): boolean => {
        const [l0, l1] = landingOf(r, g.floors.indexOf(f));
        return [middle, middle - 360].some((d) => d > l0 && d < l1);
      };
      const holes = beside.filter(opens).reverse().map((f): Vec2 => [at(f.depth), at(f.depth - f.clear)]);
      let low = bottom;
      for (const [h0, h1] of holes) {
        if (h0 > low[0]) draw(low, [h0, h0], { sky: 0, lamp: 0.45 });
        low = [h1, h1];
      }
      // the light of the day gets weaker with the depth
      const day = (_x: number, _y: number, y: number): Light => {
        const down = Math.min(1, Math.max(0, (at(0) - y) / (g.floors[0]!.depth + 0.5)));
        return covered ? { sky: 0.12 * (1 - down), lamp: 0.45 } : { sky: 0.7 * (1 - down), lamp: 0.08 + 0.37 * down };
      };
      for (const depth of [g.floors[0]!.depth + 0.5, g.floors[0]!.depth / 2]) {
        const cut = at(depth);
        if (low[0] < cut && low[1] < cut && top[0] > cut && top[1] > cut) {
          draw(low, [cut, cut], day);
          low = [cut, cut];
        }
      }
      draw(low, top, day);
      if (radius === r.outside && !covered) {
        // (the flat part is open to the square)
        const railed = !exposed && !(middle > r.top[0] && middle < r.top[1] - 6);
        if (railed) parapet(b, p, q, g.parapet, edgeAt, [onSide(r.outside + 0.25, s), onSide(r.outside + 0.25, t)], undefined, undefined, cover);
        if (!onRim(mix(p, q, 0.5))) seam(b, p, q, ground, { high: line(railed ? [top[0] + g.parapet, top[1] + g.parapet] : top) }, COLOURS.concrete, day);
      }
    }
  }
  // the lid of the drum
  b.sheet(arc(around, r.core, 0, 360).slice(1), [], () => at(0), true, COLOURS.concrete, KIND.concrete, { sky: 1, lamp: 0 });
  if (g.parapet) {
    const drum = arc(around, r.core, 0, 360);
    for (let i = 0; i + 1 < drum.length; i++) {
      const [p, q] = [drum[i + 1]!, drum[i]!];
      parapet(b, p, q, g.parapet, () => at(0), [onCircle(around, r.core - 0.25, (i + 1) * ARC_STEP), onCircle(around, r.core - 0.25, i * ARC_STEP)]);
    }
  }
  b.around = undefined;
  // the first and the last edge of the spiral
  const closing = (degrees: number, low: (p: Vec2) => number, high: (p: Vec2) => number, light: Light, front: boolean, ends: [Vec2, Vec2]) => {
    const [p, q] = front ? ends : [ends[1], ends[0]];
    b.wall(p, q, [low(p), low(q)], [high(p), high(q)], COLOURS.concrete, light);
    return degrees;
  };
  const first = street ? clipLine(point(r.core, spiral.start), point(r.outside, spiral.start), street) : ([point(r.core, spiral.start), point(r.outside, spiral.start)] as [Vec2, Vec2]);
  closing(spiral.start, (p) => flat(...p), (p) => ground(...p), { sky: 0.7, lamp: 0 }, false, first);
  parapet(b, first[1], first[0], g.parapet, ground, undefined, undefined, undefined, cover);
  const above = (p: Vec2): number => (spiral.end - 360 > spiral.start ? h(spiral.end - 360, p) - SLAB : ground(...p));
  closing(spiral.end, (p) => h(spiral.end, p), above, { sky: 0, lamp: 0.45 }, false, [point(r.core, spiral.end), point(r.outside, spiral.end)]);
  // the street over the other part of the disc
  if (street) {
    const disc = arc(around, r.outside, 0, 360).slice(1);
    const under = clip(disc, street.from, street.to, true);
    b.sheet(under, [], () => cover, false, COLOURS.ceiling, KIND.boards, { sky: 0.15, lamp: 0.45 });
    // (where the street cuts a step of the circle, the wall below it ends under the street along the whole step)
    hole.forEach((p, i) => {
      const q = hole[(i + 1) % hole.length]!;
      const middle = mix(p, q, 0.5);
      const step = point(r.outside, (Math.floor(degreesOf(middle, around) / ARC_STEP) + 0.5) * ARC_STEP);
      if (Math.abs(apart(middle, around) - r.outside) > 0.05 || !isStreet(step) || isStreet(middle)) return;
      seam(b, p, q, ground, { high: () => cover }, COLOURS.concrete, { sky: 0.6, lamp: 0 });
      // (and its corner lies on the circle, a little beyond the straight side where the floor ends)
      const low = Math.floor(degreesOf(middle, around) / ARC_STEP) * ARC_STEP;
      const ring = clip([point(r.outside, low), p, q, point(r.outside, low + ARC_STEP)], street.from, street.to);
      b.face('paint', ring.map((c): P => [...c, ground(...c)]), COLOURS.ramp, KIND.asphalt, { sky: 1, lamp: 0.08 });
    });
    const ends = clip(disc, street.from, street.to).filter((p) => Math.abs(Math.hypot(p[0] - around[0], p[1] - around[1]) - r.outside) < 0.2 && nearLine(p, street));
    if (ends.length === 2) {
      const [west, east] = ends[0]![0] < ends[1]![0] ? [ends[0]!, ends[1]!] : [ends[1]!, ends[0]!];
      // its edge, in pieces, for the ground is not flat; a low wall only over the deep part
      const n = 24;
      for (let i = 0; i < n; i++) {
        const [p, q] = [mix(west, east, i / n), mix(west, east, (i + 1) / n)];
        const [low, high] = [q, p].map((e) => (degreesOf(e, around) < r.top[0] ? cover : flat(...e))) as Vec2;
        const top: Vec2 = [edgeAt(...q), edgeAt(...p)];
        b.wall(q, p, [low, high], top, COLOURS.concrete, { sky: 0.6, lamp: 0 }, true);
        const railed = degreesOf(q, around) < r.top[0];
        if (railed) parapet(b, q, p, g.parapet, edgeAt, undefined, 0.05);
        if (!onRim(mix(p, q, 0.5))) seam(b, q, p, ground, { high: line(railed ? [top[0] + g.parapet, top[1] + g.parapet] : top) }, COLOURS.concrete, { sky: 0.6, lamp: 0 });
      }
    }
  }
}

const degreesOf = (p: Vec2, around: Vec2): number => (Math.atan2(p[1] - around[1], p[0] - around[0]) * 180) / Math.PI;
const nearLine = (p: Vec2, l: { from: Vec2; to: Vec2 }): boolean => {
  const [dx, dy] = [l.to[0] - l.from[0], l.to[1] - l.from[1]];
  return Math.abs(dx * (p[1] - l.from[1]) - dy * (p[0] - l.from[0])) / Math.hypot(dx, dy) < 1e-6;
};

function clipLine(a: Vec2, b: Vec2, l: { from: Vec2; to: Vec2 }): [Vec2, Vec2] {
  const side = (p: Vec2) => (l.to[0] - l.from[0]) * (p[1] - l.from[1]) - (l.to[1] - l.from[1]) * (p[0] - l.from[0]);
  const [s, t] = [side(a), side(b)];
  return s < 0 && t > 0 ? [a, mix(a, b, s / (s - t))] : [a, b];
}

/** Whether the outline of the floors follows the outer wall of the ramp there (elsewhere the ground is behind the wall). */
function joins(f: GarageFloor, degrees: number, r: RoundRamp): boolean {
  const p = onCircle(r.around, r.outside + 0.3, degrees);
  return inHall(ringOf(f.outline), ...p);
}

// ---------------------------------------------------------------- stairs

function stairs(b: Builder, g: Garage, s: Stair, at: (depth: number) => number, ground: (x: number, y: number) => number): void {
  const flights = flightsOf(s, g.floors);
  const lit: Light = { sky: 0, lamp: 0.5 };
  const [x0, y0] = s.at;
  const [x1, y1] = [x0 + s.size[0], y0 + s.size[1]];
  flights.forEach((f, i) => {
    const [fx0, fy0, fx1, fy1] = f.box;
    const [head, foot] = f.down === 1 ? [fy0, fy1] : [fy1, fy0];
    const start = i ? at(f.from) : ground((fx0 + fx1) / 2, head);
    const end = at(f.to);
    const n = Math.max(1, Math.round((start - end) / RISER));
    const light: Light = i ? lit : { sky: 0.55, lamp: 0.2 };
    for (let k = 0; k < n; k++) {
      const [a, c] = [head + ((foot - head) * k) / n, head + ((foot - head) * (k + 1)) / n];
      const h = start - ((start - end) * k) / n;
      const drop = (start - end) / n;
      const ring: Vec2[] = [[fx0, Math.min(a, c)], [fx1, Math.min(a, c)], [fx1, Math.max(a, c)], [fx0, Math.max(a, c)]];
      b.sheet(ring, [], () => h, true, COLOURS.step, KIND.concrete, light);
      b.face('floors', (f.down === 1 ? [[fx1, c, h - drop], [fx0, c, h - drop], [fx0, c, h], [fx1, c, h]] : [[fx0, c, h - drop], [fx1, c, h - drop], [fx1, c, h], [fx0, c, h]]) as P[], COLOURS.concrete, KIND.concrete, light);
    }
    // the landing at its foot, over the whole room, and the door there
    const floor = g.floors[i]!;
    const low = at(floor.depth);
    b.base = low;
    const [l0, l1] = f.down === 1 ? [y1 - LANDING, y1] : [y0, y0 + LANDING];
    b.sheet([[x0, l0], [x1, l0], [x1, l1], [x0, l1]], [], () => low, true, COLOURS.floor, KIND.shiny, lit);
    const wallY = f.down === 1 ? y1 : y0;
    const middle = (x0 + x1) / 2;
    const [d0, d1] = [middle - DOOR.width / 2, middle + DOOR.width / 2];
    // its walls on this floor: the one with the door, the other end, and the long ones
    const top = i ? at(g.floors[i - 1]!.depth) : at(STREET);
    const across = (a: number, c: number, y: number, h0: number, h1: number) => {
      b.wall([a, y], [c, y], h0, h1, COLOURS.concrete, lit, h0 > low);
    };
    across(x0, d0, wallY, low, top);
    across(d1, x1, wallY, low, top);
    across(d0, d1, wallY, low + DOOR.height, top);
    across(x0, x1, f.down === 1 ? y0 : y1, low, top);
    for (const x of [x0, x1]) b.wall([x, y0], [x, y1], low, top, COLOURS.concrete, lit);
  });
  // the walls between the flights, open at the landings; the room at the foot of a flight ends under the one beside it
  for (let i = 1; i < flights.length; i++) {
    const x = flights[i]!.box[0];
    const { down, from, to } = flights[i]!;
    const lower = at(to);
    const upper = at(from);
    b.wall([x, y0 + LANDING], [x, y1 - LANDING], lower, at(STREET), COLOURS.concrete, lit);
    const [end, inner] = down === -1 ? [y0, y0 + LANDING] : [y1, y1 - LANDING];
    b.wall([x, Math.min(end, inner)], [x, Math.max(end, inner)], upper, at(STREET), COLOURS.concrete, lit);
    const roof = Math.min(upper, lower + g.floors[i]!.clear);
    b.wall([x0, inner], [x, inner], lower, roof, COLOURS.concrete, lit);
    b.sheet([[x0, Math.min(end, inner)], [x, Math.min(end, inner)], [x, Math.max(end, inner)], [x0, Math.max(end, inner)]], [], () => roof, false, COLOURS.ceiling, KIND.boards, lit);
  }
  // under the ground: a lid over all but the opening, and the edges of the opening
  const [ox0, oy0, ox1, oy1] = flights[0]!.box;
  const lid = at(STREET);
  if (ox1 < x1) b.sheet([[ox1, y0], [x1, y0], [x1, y1], [ox1, y1]], [], () => lid, false, COLOURS.ceiling, KIND.boards, lit);
  b.sheet([[x0, oy1], [ox1, oy1], [ox1, y1], [x0, y1]], [], () => lid, false, COLOURS.ceiling, KIND.boards, lit);
  const day: Light = { sky: 0.7, lamp: 0 };
  const corners: Vec2[] = [[ox0, oy0], [ox1, oy0], [ox1, oy1], [ox0, oy1]];
  // (the room below goes up to the lid: only above that is an edge open)
  const overLid = (x: number, y: number): number => Math.max(lid, ground(x, y));
  corners.forEach((p, i) => {
    const q = corners[(i + 1) % 4]!;
    if (i === 0) {
      // the way in: the first step is level, as high as the ground in its middle
      const step = overLid((ox0 + ox1) / 2, oy0);
      seam(b, p, q, overLid, { low: () => step, high: () => step }, COLOURS.step, day);
      return;
    }
    const top: Vec2 = [ground(...p), ground(...q)];
    b.wall(p, q, lid, top, COLOURS.concrete, day);
    parapet(b, p, q, g.parapet, ground, undefined, undefined, undefined, lid);
    seam(b, p, q, overLid, closedBy([lid, lid], top, g.parapet), COLOURS.concrete, day);
  });
}

// ---------------------------------------------------------------- the material

/** The walls, floors and lamps of one garage: its lamps shine in the shader. `shared`: the light of the night, and the photographed surfaces, where the game shows them. */
export function garageMaterial(lamps: readonly (readonly [y: number, height: number])[], shared: NightUniforms & Partial<PhotoUniforms> = nightUniforms()): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side: DoubleSide });
  m.name = 'garage';
  const rows = Array.from({ length: MAX_LAMPS }, (_, i) => new Vector4(lamps[i]?.[0] ?? 0, lamps[i]?.[1] ?? 0, lamps[i] ? 1 : 0, 0));
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, photoUniforms(), shared, { vtLampRow: { value: rows } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 vtGarage;\nattribute float vtGarageKind;\nattribute vec3 vtGarageOn;\nvarying vec4 vtG;\nvarying float vtK;\nvarying vec3 vtOn;\nvarying vec3 vtAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vtG = vtGarage;\n  vtK = vtGarageKind;\n  vtOn = vtGarageOn;\n  vtAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${HEAD}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${BODY}`);
  };
  m.customProgramCacheKey = () => 'vt-garage';
  return m;
}

const HEAD = /* glsl */ `
varying vec4 vtG;
varying float vtK;
varying vec3 vtOn;
varying vec3 vtAt;
uniform vec3 vtUnlit;
uniform vec4 vtLampRow[${MAX_LAMPS}];
${PHOTO_GLSL}
${HEADLIGHTS_GLSL}
// the light of the rows of lamps on a point (x, y in the garage) at height h
float vtLamps(vec2 p, float h) {
  float along = max(abs(mod(p.x + ${(LAMP_EVERY / 2).toFixed(1)}, ${LAMP_EVERY.toFixed(1)}) - ${(LAMP_EVERY / 2).toFixed(1)}) - ${(LAMP_LENGTH / 2).toFixed(1)}, 0.0);
  float light = 0.0;
  for (int i = 0; i < ${MAX_LAMPS}; i++) {
    vec4 row = vtLampRow[i];
    float up = row.y - h;
    // (only the lamps of this floor)
    if (row.z < 0.5 || up < -0.3 || up > 2.9) continue;
    float across = p.y - row.x;
    light += 1.0 / (1.0 + 0.16 * (across * across + along * along) + 0.05 * up * up);
  }
  return light;
}
float vtRandom(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// a fine line around x = 0, as dark as its share of a pixel of w m
float vtSeam(float x, float wide, float w) { return (1.0 - smoothstep(0.0, wide + w, abs(x))) * min(1.0, 1.6 * wide / w); }
// what the years and the formwork made of a surface: of the asphalt of a floor, or of concrete, like that of the walls beside the roads (wall-material.ts)
float vtWorn(bool asphalt, bool wall) {
  vec2 pixel = fwidth(vtOn.xy) + 1e-4;
  vec4 fine = vtPhotoAt(asphalt ? ${photoLayer('asphalt')} : ${photoLayer('plaster')}, vtOn.xy * (asphalt ? ${photoScale('asphalt')} : ${photoScale('plaster')}));
  // broad marks: patches on a floor, and what ran down a wall
  float broad = clamp(vtPhotoAt(${photoLayer('stains')}, asphalt ? vtOn.yx * 0.083 + 0.4 : vtOn.xy * (wall ? vec2(0.19, 0.035) : vec2(0.11)) + 0.17).x - 1.0, -0.6, 0.4);
  if (asphalt) return fine.x * (1.0 + 0.3 * broad);
  // (its relief in a light from above)
  float tone = (1.0 + 0.6 * (fine.x - 1.0) - 0.3 * fine.z) * (1.0 + 0.2 * broad);
  if (wall) {
    vec2 size = vec2(${PANEL.width.toFixed(2)}, ${PANEL.height.toFixed(2)});
    vec2 panel = vtOn.xy / size;
    vec2 edge = 0.5 * size - abs(fract(panel) - 0.5) * size;
    tone *= 0.96 + 0.08 * vtRandom(floor(panel));
    tone *= 1.0 - 0.34 * max(vtSeam(edge.x, 0.007, pixel.x), vtSeam(edge.y, 0.007, pixel.y));
    // the holes of the ties that held the two sides of the formwork
    float near = max(pixel.x, pixel.y);
    tone *= 1.0 - 0.4 * (1.0 - smoothstep(0.013, 0.018 + near, length(edge - vec2(0.35, 0.3)))) * smoothstep(0.05, 0.015, near);
  }
  return tone;
}`;

const BODY = /* glsl */ `
  {
    vec3 col = diffuseColor.rgb;
    bool asphalt = (vtK > 1.5 && vtK < 2.5) || (vtK > 3.5 && vtK < 4.5);
    bool boards = vtK > 0.5 && vtK < 1.5;
    bool wall = vtK > 5.5;
    if (vtPhotoOn > 0.5) {
      float worn = vtWorn(asphalt, wall);
      if (asphalt || boards || vtK > 4.5) col *= worn;
    }
    // dust and splashes at the foot of a wall
    if (wall) col *= 1.0 - 0.3 * exp(-4.0 * vtOn.z);
    if (vtK > 2.5 && vtK < 3.5) diffuseColor.rgb = col * 1.5;
    else {
      float lamp = vtG.z < 0.0 ? 0.13 + 0.62 * vtLamps(vtG.xy, vtAt.y) : vtG.z;
      vec3 toEye = cameraPosition - vtAt;
      vec3 n = normalize(cross(dFdx(vtAt), dFdy(vtAt)));
      n *= dot(n, toEye) < 0.0 ? -1.0 : 1.0;
      if (boards) {
        // raw concrete that shows its boards
        float w = fwidth(vtG.y) + 1e-4;
        col *= 1.0 - 0.22 * (1.0 - smoothstep(0.0, 0.012 + w, abs(fract(vtG.y / 0.2) - 0.5) * 0.2)) * min(1.0, 0.02 / w);
        col *= 0.94 + 0.06 * fract(sin(floor(vtG.y / 0.2) * 12.9898) * 43758.5453);
      }
      vec3 own = col;
      vec3 warm = vec3(1.0, 0.95, 0.84);
      vec3 light = warm * lamp + vtUnlit * vtG.w;
      col *= light;
      if (asphalt && vtK < 2.5 && vtG.z < 0.0) {
        // the floor of a hall, polished by the wheels: the lamps in it, stronger towards a flat view
        vec3 e = normalize(toEye);
        float flatness = pow(1.0 - clamp(e.y, 0.0, 1.0), 3.0);
        col += warm * flatness * own * 1.4 * vtLamps(vtG.xy, vtAt.y);
      }
      if (VT_HEADS_ON) col += own * vtHeadlights(vtAt, n) * 0.6;
      diffuseColor.rgb = col;
    }
  }`;

export function garageMesh(geometry: BufferGeometry, material: MeshBasicMaterial, name: string): Mesh {
  const m = new Mesh(geometry, material);
  m.name = name;
  // the vehicles inside are in the shade
  m.castShadow = true;
  return still(m);
}
