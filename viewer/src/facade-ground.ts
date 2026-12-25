/**
 * Where the ground meets the facades: the build knows only the lower edge of a wall, and the walls of swissBUILDINGS3D
 * reach about 3 m into the ground. So the viewer reads the ground beside each wall from the terrain, once the finest
 * terrain there is loaded, and the wall shader (facade-material.ts) puts whole openings on it: a door stands on it, and a
 * window that it would cut is left out.
 *
 * Every corner of a facade gets the same `GROUND_KNOTS` heights, evenly spaced along the wall, in two int16 vec4
 * attributes (`GROUND_ATTRIBUTES`): twice the height above the building's base in units of `FACADE_UNIT`, plus 1 where the
 * wall reaches the ground (not over a roof or a bridge). The first three are never all 0 in a facade that was measured:
 * without the attributes, or before the terrain is there, the shader keeps the ground line of the map data.
 *
 * The same walk over the facades finds walls that are higher than the map data says: it knows a top edge that rises to one
 * ridge, and where the real one has a step it takes the lowest point, so the wall above that had no windows at all.
 * `TOPS_ATTRIBUTE` gives the shader the real top edge in `GROUND_KNOTS` parts along the wall, each at its lowest, two in
 * one int16 (`packTops`); all 0: the data is right.
 *
 * Buildings whose ground floor the map data knows (OpenStreetMap: their walls reach below it) stand right already and
 * are left alone, and so are the walls of airports, which count from their top.
 */
import { isAirportCode } from '../../tools/map/airport-style.ts';
import { FACADE_UNIT } from '../../tools/map/facade-style.ts';

export const GROUND_KNOTS = 8;
export const GROUND_ATTRIBUTES = ['vtGroundA', 'vtGroundB'] as const;
export const TOPS_ATTRIBUTE = 'vtTops';
/** The unit of the top edge, m: 7 bits reach 63.5 m. */
export const TOP_UNIT = 0.5;
/** The data is right where no corner of the wall is higher than this over its top edge, m. */
const STEP = 0.5;

/** A wall whose lower edge is higher than this over the ground does not stand on it, m. */
const REACH = 0.3;
/** The ground is read this far outside the wall, m. */
const BESIDE = 0.1;
/** Triangles shorter than this along the wall do not say where the wall runs, m. */
const SLIVER = 0.3;

/** The corners and triangles of a tile's walls, with their attributes `_FACADE` and `_FACADE_SHAPE` (facade-style.ts). */
export interface Walls {
  position: ArrayLike<number>;
  facade: ArrayLike<number>;
  shape: ArrayLike<number>;
  index: ArrayLike<number>;
}

interface Facade {
  /** The corner that names its values, and the two corners farthest apart along the wall. */
  id: number;
  left: number;
  right: number;
  corners: number[];
  /** The first corners of its triangles, as places in the index. */
  triangles: number[];
}

/**
 * Writes the ground beside the walls of one building, its triangles `[first, count]`, into `out` (the two attributes), and their real top edges into `tops`.
 * `heightAt`: the finest terrain at a point, undefined while it is not loaded; then nothing is written and the answer is
 * false: ask again later.
 */
export function groundFacades(w: Walls, [first, count]: readonly [number, number], heightAt: (x: number, z: number) => number | undefined, out: readonly [Int16Array, Int16Array], tops?: Int16Array): boolean {
  const { position: P, facade: F, shape: S, index: I } = w;
  const u = (v: number): number => F[v * 4]! * FACADE_UNIT;
  const wide: { t: number; span: number }[] = [];
  for (let t = first * 3; t < (first + count) * 3; t += 3) {
    const [a, b, c] = [I[t]!, I[t + 1]!, I[t + 2]!];
    // the walls reach below the base: that is the real ground floor
    if (F[a * 4 + 1]! < 0 || F[b * 4 + 1]! < 0 || F[c * 4 + 1]! < 0) return true;
    // hidden, or a wall without a facade, or one of an airport
    if (a === b || Math.abs(F[a * 4 + 3]!) <= 1 || isAirportCode(S[a * 4 + 3]!)) continue;
    wide.push({ t, span: Math.max(u(a), u(b), u(c)) - Math.min(u(a), u(b), u(c)) });
  }
  // the widest triangle of a facade says where it runs, the others are found on that line
  wide.sort((a, b) => b.span - a.span);
  const facades: Facade[] = [];
  for (const { t, span } of wide) {
    const v = I[t]!;
    let f = facades.find((g) => same(F, S, g.id, v) && onLine(w, g, v));
    if (!f) {
      if (span < SLIVER) continue;
      facades.push((f = { id: v, left: v, right: v, corners: [], triangles: [] }));
    }
    f.triangles.push(t);
    for (let k = 0; k < 3; k++) {
      const c = I[t + k]!;
      f.corners.push(c);
      if (u(c) < u(f.left)) f.left = c;
      if (u(c) > u(f.right)) f.right = c;
    }
  }
  const all = facades.map((f) => knots(w, f, heightAt));
  if (all.includes(undefined)) return false;
  facades.forEach((f, i) => {
    const k = all[i]!;
    const top = tops && topsOf(w, f);
    if (top) for (const c of f.corners) tops.set(top, c * 4);
    for (const c of f.corners)
      for (let j = 0; j < 4; j++) {
        out[0][c * 4 + j] = k[j]!;
        out[1][c * 4 + j] = k[4 + j]!;
      }
  });
  return true;
}

/** Whether two corners have the same length, top edge and style. */
function same(F: ArrayLike<number>, S: ArrayLike<number>, a: number, b: number): boolean {
  return F[a * 4 + 3] === F[b * 4 + 3] && S[a * 4] === S[b * 4] && S[a * 4 + 1] === S[b * 4 + 1] && S[a * 4 + 2] === S[b * 4 + 2] && S[a * 4 + 3] === S[b * 4 + 3];
}

/** The place of a facade `u` m along it, in the plan. */
function placeAt({ position: P, facade: F }: Walls, f: Facade, u: number): [number, number] {
  const from = F[f.left * 4]! * FACADE_UNIT;
  const k = (u - from) / (F[f.right * 4]! * FACADE_UNIT - from);
  const [x, z] = [P[f.left * 3]!, P[f.left * 3 + 2]!];
  return [x + (P[f.right * 3]! - x) * k, z + (P[f.right * 3 + 2]! - z) * k];
}

/** Whether a corner lies where the facade's line says (opposite walls of a house can have the same shape). */
function onLine(w: Walls, f: Facade, v: number): boolean {
  const u = w.facade[v * 4]! * FACADE_UNIT;
  const [x, z] = placeAt(w, f, u);
  const beyond = Math.max(0, w.facade[f.left * 4]! * FACADE_UNIT - u, u - w.facade[f.right * 4]! * FACADE_UNIT);
  return Math.hypot(w.position[v * 3]! - x, w.position[v * 3 + 2]! - z) < 0.35 + 0.1 * beyond;
}

/** The facade's values: the ground, or the lower edge of the wall where that is higher. */
function knots(w: Walls, f: Facade, heightAt: (x: number, z: number) => number | undefined): number[] | undefined {
  const { position: P, facade: F } = w;
  const base = P[f.id * 3 + 1]! - F[f.id * 4 + 1]! * FACADE_UNIT;
  const length = Math.abs(F[f.id * 4 + 3]!) * FACADE_UNIT;
  const edge = lowerEdge(w, f);
  const [ax, az] = placeAt(w, f, 0);
  const [bx, bz] = placeAt(w, f, length);
  // out of the wall: seen from outside, u grows to the right
  const long = Math.hypot(bx - ax, bz - az) || 1;
  const [ox, oz] = [(-(bz - az) / long) * BESIDE, ((bx - ax) / long) * BESIDE];
  const out: number[] = [];
  for (let k = 0; k < GROUND_KNOTS; k++) {
    const s = k / (GROUND_KNOTS - 1);
    const land = heightAt(ax + (bx - ax) * s + ox, az + (bz - az) * s + oz);
    if (land === undefined) return undefined;
    const foot = edge(length * s);
    const y = Math.max(land - base, foot);
    const stands = land - base >= foot - REACH ? 1 : 0;
    out.push(Math.max(-32766, Math.min(32764, 2 * Math.round(y / FACADE_UNIT))) + stands);
  }
  if (!out[0] && !out[1] && !out[2]) out[0] = 2;
  return out;
}

/** The lower edge of a facade above the base, from the ground line that the build wrote at its corners. */
function lowerEdge({ facade: F }: Walls, f: Facade): (u: number) => number {
  const at = (v: number): [number, number] => [F[v * 4]! * FACADE_UNIT, F[v * 4 + 2]! * FACADE_UNIT];
  const points = [...new Map(f.corners.map(at)).entries()].sort((a, b) => a[0] - b[0]);
  return (u) => {
    let i = 1;
    while (i < points.length - 1 && points[i]![0] < u) i++;
    const a = points[i - 1]!;
    const b = points[i] ?? a;
    const k = b[0] > a[0] ? Math.min(1, Math.max(0, (u - a[0]) / (b[0] - a[0]))) : 0;
    return a[1] + (b[1] - a[1]) * k;
  };
}

/** Two heights, m, in one number, rounded down; the shader takes them apart (`vtRealTop` in facade-material.ts). */
export const packTops = (a: number, b: number): number => {
  const q = (y: number): number => Math.max(0, Math.min(127, Math.floor(y / TOP_UNIT)));
  return q(a) + 128 * q(b);
};

/** The real top edge of a facade in `GROUND_KNOTS` parts, each at its lowest, where a corner stands clear over the top edge of the data. */
function topsOf({ facade: F, shape: S, index: I }: Walls, f: Facade): number[] | undefined {
  const length = Math.abs(F[f.id * 4 + 3]!) * FACADE_UNIT;
  const [eave, ridgeAt, ridge] = [S[f.id * 4]! * FACADE_UNIT, S[f.id * 4 + 1]! * FACADE_UNIT, S[f.id * 4 + 2]! * FACADE_UNIT];
  const known = (u: number): number => eave + (ridge - eave) * (u <= ridgeAt ? (ridgeAt > 0.001 ? u / ridgeAt : 1) : length - ridgeAt > 0.001 ? (length - u) / (length - ridgeAt) : 1);
  const at = (v: number): [number, number] => [F[v * 4]! * FACADE_UNIT, F[v * 4 + 1]! * FACADE_UNIT];
  if (!f.corners.some((c) => at(c)[1] > known(at(c)[0]) + STEP)) return undefined;
  const top = (u: number): number => Math.max(0, ...f.triangles.map((t) => highest([at(I[t]!), at(I[t + 1]!), at(I[t + 2]!)], u)));
  const part = length / GROUND_KNOTS;
  const lows = Array.from({ length: GROUND_KNOTS }, (_, k) => Math.min(...Array.from({ length: SAMPLES }, (_, i) => top(part * (k + (i + 0.5) / SAMPLES)))));
  return [0, 2, 4, 6].map((k) => packTops(lows[k]!, lows[k + 1]!));
}
/** So many points of each part of a top edge are looked at. */
const SAMPLES = 6;

/** The highest point of a triangle at `u` along the wall, 0 beside it. */
function highest(t: readonly (readonly [number, number])[], u: number): number {
  let y = 0;
  for (let i = 0; i < 3; i++) {
    const a = t[i]!;
    const b = t[(i + 1) % 3]!;
    if (Math.abs(a[0] - b[0]) < 1e-6 || (u - a[0]) * (u - b[0]) > 0) continue;
    y = Math.max(y, a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]));
  }
  return y;
}
