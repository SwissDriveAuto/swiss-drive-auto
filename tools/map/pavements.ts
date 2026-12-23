/**
 * The rule for the pavements of a town: where no data says what lies beside
 * the streets, a paved street has a pavement on both sides where enough of
 * the land around it is built over. The map build paints them into the ground
 * layer (world/ground.ts), the OpenStreetMap import writes them as areas
 * (tools/osm-import/roads.ts). See tools/map/README.md, "Pavements".
 */
import { signedArea, strips, type Polygon, type Rect } from '../lib/geometry.ts';

/** The width of a pavement, m. */
export const PAVEMENT = 2.2;
/** From this share of the land built over, it is a town. */
export const TOWN = 0.07;

const STREETS = new Set(['10m Strasse', '8m Strasse', '6m Strasse', '4m Strasse']);

/** The attributes of a road that the rule reads. */
export interface StreetAttributes {
  objektart: string | null;
  belagsart?: string | null;
  kunstbaute?: string | null;
  verkehrsbeschraenkung?: string | null;
}

/** Whether a road is a street that can have pavements: a paved one from 4 m on, open to all, on no bridge and in no tunnel; no motorway, ramp, access road or square. */
export const isStreet = (a: StreetAttributes): boolean => STREETS.has(a.objektart ?? '') && a.belagsart === 'Hart' && a.kunstbaute === 'Keine' && a.verkehrsbeschraenkung === 'Keine';

/** The share of the land around a point (about 150 m) that is built over. */
export type BuiltShare = (e: number, n: number) => number;

/** The built-over land is counted in squares of this size, m; the share is that of the 3 × 3 squares around a point. */
const CELL = 100;
const cellKey = (e: number, n: number): string => `${Math.floor(e / CELL)},${Math.floor(n / CELL)}`;

/** Adds the outlines to their squares: each whole to the one of its first point, so it counts once. */
function addOutlines(built: Map<string, number>, outlines: Iterable<Polygon>, only: (e: number, n: number) => boolean = () => true): void {
  for (const p of outlines) {
    const [e, n] = p[0]![0]!;
    if (!only(e, n)) continue;
    built.set(cellKey(e, n), (built.get(cellKey(e, n)) ?? 0) + Math.abs(signedArea(p[0]!)) - p.slice(1).reduce((s, h) => s + Math.abs(signedArea(h)), 0));
  }
}

const shareOf = (built: (e: number, n: number) => number, e: number, n: number): number => {
  let sum = 0;
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) sum += built(e + x * CELL, n + y * CELL);
  return sum / (9 * CELL * CELL);
};

/** The built-over share from all building outlines of an area. */
export function builtShare(outlines: Iterable<Polygon>): BuiltShare {
  const built = new Map<string, number>();
  addOutlines(built, outlines);
  return (e, n) => shareOf((x, y) => built.get(cellKey(x, y)) ?? 0, e, n);
}

/** The outlines are read in squares of this size, m. */
const READ = 1000;

/**
 * The same, from outlines read where they are asked for: `read` gives those
 * whose box meets a rectangle. The answer does not depend on what was asked
 * before, so all tiles and blocks get the same one.
 */
export function builtShareFrom(read: (rect: Rect) => Iterable<Polygon>): BuiltShare {
  const built = new Map<string, number>();
  const seen = new Set<string>();
  const at = (e: number, n: number): number => {
    const [x, y] = [Math.floor(e / READ), Math.floor(n / READ)];
    if (!seen.has(`${x},${y}`)) {
      seen.add(`${x},${y}`);
      addOutlines(built, read({ minE: x * READ, minN: y * READ, maxE: (x + 1) * READ, maxN: (y + 1) * READ }), (pe, pn) => Math.floor(pe / READ) === x && Math.floor(pn / READ) === y);
    }
    return built.get(cellKey(e, n)) ?? 0;
  };
  return (e, n) => shareOf(at, e, n);
}

/** The widest street, m: a "10m Strasse" (drawn 11 m) at the upper limit of the measured widths (tools/survey/widths.ts). */
const WIDEST = 14;
/** What decides about the pavement at a place lies at most this far from it, m: the end of a street, from its last bend on along the line, and from there to a corner of the area. */
export const PAVEMENT_REACH = (1 + Math.SQRT2) * (WIDEST / 2 + PAVEMENT);

/** A stretch of a line, from and to in metres along it. */
export type Stretch = readonly [number, number];

/** Where a segment crosses the edges of the squares of the share, as shares of its length, with 0 and 1: between two of them the share is one value. */
function squareEdges(a: readonly [number, number], b: readonly [number, number]): number[] {
  const at = [0, 1];
  for (const k of [0, 1] as const) {
    const d = b[k] - a[k];
    if (d === 0) continue;
    for (let c = Math.floor(Math.min(a[k], b[k]) / CELL) + 1; c * CELL < Math.max(a[k], b[k]); c++) at.push((c * CELL - a[k]) / d);
  }
  return at.sort((x, y) => x - y);
}

export interface PavementOptions {
  /** None to the left of the line. */
  rightOnly?: boolean;
  /** Whether the areas stop at a street's end, as the island of a roundabout lies behind it. */
  stops?: (e: number, n: number) => boolean;
  /** Stretches without a pavement, as the street is not on the ground there. */
  without?: readonly Stretch[];
}

/**
 * The pavements along a street (flat E, N, H), drawn `width` wide: along
 * every stretch in built-over land areas that reach under the street, so the
 * pavement starts at the street's edge. The land decides in the fixed squares
 * of the share, so a long line gets pavements only where it runs through a
 * town, and every tile and block finds the same places. The areas are half
 * their width longer than each segment (a bend has no gap), but do not reach
 * into a stretch without a pavement.
 */
export function pavementAreas(line: readonly number[], width: number, built: BuiltShare, { rightOnly = false, stops = () => false, without = [] }: PavementOptions = {}): Polygon[] {
  const out: Polygon[] = [];
  const half = width / 2 + PAVEMENT;
  const segments: { a: [number, number]; b: [number, number]; from: number; l: number }[] = [];
  const off: Stretch[] = [...without];
  let total = 0;
  for (let i = 0; i + 5 < line.length; i += 3) {
    const [a, b]: [number, number][] = [[line[i]!, line[i + 1]!], [line[i + 3]!, line[i + 4]!]];
    const l = Math.hypot(b![0] - a![0], b![1] - a![1]);
    if (l === 0) continue;
    segments.push({ a: a!, b: b!, from: total, l });
    const edges = squareEdges(a!, b!);
    for (let k = 0; k + 1 < edges.length; k++) {
      const [t0, t1] = [edges[k]!, edges[k + 1]!];
      const t = (t0 + t1) / 2;
      if (t1 > t0 && built(a![0] + (b![0] - a![0]) * t, a![1] + (b![1] - a![1]) * t) < TOWN) off.push([total + t0 * l, total + t1 * l]);
    }
    total += l;
  }
  if (!segments.length) return out;
  if (stops(line[0]!, line[1]!)) off.push([-Infinity, 0]);
  if (stops(line[line.length - 3]!, line[line.length - 2]!)) off.push([total, Infinity]);
  // what is left between those, shorter by what the areas are longer
  const on: Stretch[] = [];
  let at = -Infinity;
  for (const [from, to] of [...off.sort((x, y) => x[0] - y[0]), [Infinity, Infinity] as const]) {
    if (from > at) on.push([at + half, from - half]);
    at = Math.max(at, to);
  }
  for (const { a, b, from, l } of segments)
    for (const [s0, s1] of on) {
      const [lo, hi] = [Math.max(0, s0 - from), Math.min(l, s1 - from)];
      if (lo >= hi) continue;
      const point = (d: number): [number, number] => (d === 0 ? a : d === l ? b : [a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l]);
      out.push(...strips([point(lo), point(hi)], 2 * half, rightOnly));
    }
  return out;
}

type P2 = readonly [number, number];

/** The stretches of a line that `pieces` cover: lines that were cut out of it, such as the decks of the road network. Another line that only crosses it is none. */
export function stretchesOf(line: readonly number[], pieces: readonly (readonly P2[])[]): Stretch[] {
  /** How far along the line a point on it lies. */
  const along = ([e, n]: P2): number | undefined => {
    let from = 0;
    for (let i = 0; i + 5 < line.length; i += 3) {
      const [ae, an] = [line[i]!, line[i + 1]!];
      const [de, dn] = [line[i + 3]! - ae, line[i + 4]! - an];
      const l = Math.hypot(de, dn);
      if (l === 0) continue;
      const t = Math.max(0, Math.min(1, ((e - ae) * de + (n - an) * dn) / (l * l)));
      if (Math.hypot(e - ae - de * t, n - an - dn * t) < ON_LINE) return from + t * l;
      from += l;
    }
    return undefined;
  };
  return pieces.flatMap((p) => {
    // (its middle too: a line beside it may have both ends in common)
    const [a, b] = [p[0]!, p[p.length - 1]!];
    const [m0, m1] = [p[(p.length >> 1) - 1]!, p[p.length >> 1]!];
    const [from, middle, to] = [along(a), along([(m0[0] + m1[0]) / 2, (m0[1] + m1[1]) / 2]), along(b)];
    return from === undefined || middle === undefined || to === undefined || from === to ? [] : [[Math.min(from, to), Math.max(from, to)] as const];
  });
}
/** A line (flat E, N, H) cut at the ends of some stretches; `on`: whether a part lies in one of them. */
export function partsOf(line: readonly number[], stretches: readonly Stretch[]): { points: number[]; on: boolean }[] {
  const out: { points: number[]; on: boolean }[] = [];
  let from = 0;
  for (let i = 0; i + 5 < line.length; i += 3) {
    const l = Math.hypot(line[i + 3]! - line[i]!, line[i + 4]! - line[i + 1]!);
    if (l === 0) continue;
    const start = from;
    const point = (s: number): number[] => [0, 1, 2].map((k) => line[i + k]! + ((line[i + 3 + k]! - line[i + k]!) * (s - start)) / l);
    const cuts = [start, ...stretches.flat().filter((s) => s > start && s < start + l), start + l].sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const [a, b] = [cuts[k]!, cuts[k + 1]!];
      if (a === b) continue;
      const on = stretches.some(([s0, s1]) => (a + b) / 2 > s0 && (a + b) / 2 < s1);
      const last = out[out.length - 1];
      if (last?.on === on) last.points.push(...point(b));
      else out.push({ points: [...point(a), ...point(b)], on });
    }
    from += l;
  }
  return out;
}

/** A point this near to a line lies on it, m. */
const ON_LINE = 0.05;

/** The rings that some lines (flat E, N, H) make, end to end: of a roundabout, for example. `next` gives more of the lines at a point where one ends. */
export function ringsOf(lines: Iterable<readonly number[]>, next: (e: number, n: number) => Iterable<readonly number[]>): [number, number][][] {
  const key = ([e, n]: P2): string => `${Math.round(e * 10)},${Math.round(n * 10)}`;
  const flat = (l: readonly number[]): [number, number][] => Array.from({ length: l.length / 3 }, (_, i) => [l[i * 3]!, l[i * 3 + 1]!]);
  const idOf = (p: readonly P2[]): string => [p.map(key).join(' '), [...p].reverse().map(key).join(' ')].sort()[0]!;
  const used = new Set<string>();
  const out: [number, number][][] = [];
  for (const l of lines) {
    const ring = flat(l);
    if (used.has(idOf(ring))) continue;
    used.add(idOf(ring));
    const start = key(ring[0]!);
    while (key(ring[ring.length - 1]!) !== start) {
      const end = ring[ring.length - 1]!;
      const more = [...next(...end)].map(flat).filter((p) => !used.has(idOf(p))).find((p) => key(p[0]!) === key(end) || key(p[p.length - 1]!) === key(end));
      if (!more) break;
      used.add(idOf(more));
      ring.push(...(key(more[0]!) === key(end) ? more : more.reverse()).slice(1));
    }
    if (ring.length > 3 && key(ring[ring.length - 1]!) === start) out.push(ring);
  }
  return out;
}
