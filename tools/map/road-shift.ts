/**
 * Moves the lines of separated carriageways to the middle of their carriageway.
 *
 * swissTLM3D draws a motorway's or an expressway's line on the inner edge of
 * its carriageway (`RoadLine.axisOffset`). Where the road class changes, the
 * line that goes on may have another offset or none (a ramp, a two-way road):
 *
 * - **Another offset** (motorway to expressway): the offset changes evenly to
 *   both sides of the node, so both lines have the same one there.
 * - **None:** the carriageway comes back to its line before the node, where
 *   the other road is.
 *
 * The change is a smoothstep over SHIFT_LENGTH, along the carriageway and
 * across its nodes, so it does not matter how the data cuts the lines. A
 * carriageway between two such ends that is too short for both keeps to its
 * line.
 *
 * Where a two-way road splits, swissTLM3D ties the carriageways to it with
 * connectors of a metre or two: such an end meets the two-way road as well. An
 * end that meets only a longer connector (it merges into a carriageway beside
 * it), or nothing, keeps its offset; road-connectors.ts ties the connector to
 * the moved line.
 */
import type { Polyline3 } from './geopackage.ts';

type P2 = [number, number];

/** What the shift needs of a line. */
export interface ShiftLine {
  points: Polyline3;
  axisOffset: number;
  connector?: boolean;
}

/** The speed the change of an offset is made for, km/h. */
const DESIGN_SPEED = 120;
/** The largest offset, a motorway's, m. */
const LARGEST_OFFSET = 5;
/**
 * Length of a change, m: V · √(offset / 3), the usual rule for a carriageway
 * that moves sideways. The curve is never tighter than 800 m at a motorway's
 * end (6 · offset / length²): 1.4 m/s² at the design speed. Where the class
 * changes just before such an end, both changes add up, to 700 m at worst.
 */
export const SHIFT_LENGTH = DESIGN_SPEED * Math.sqrt(LARGEST_OFFSET / 3);
/** A carriageway's end meets the road at the other end of connectors up to this long, m: no longer than the offset, which would else carry it past that road. */
const SPLIT_REACH = LARGEST_OFFSET;
/** A place's offset depends on the lines up to this far from it, m: what must be read around an area. */
export const SHIFT_REACH = SHIFT_LENGTH + SPLIT_REACH;
/** Spacing of the points while the offset changes, m. */
const SHIFT_STEP = 5;
/** Two carriageways go on in each other when they turn less than this at their node. */
const GOES_ON = Math.PI / 3;
const NODE_GRID = 0.02;

/** Where a carriageway is drawn beside its line. */
export interface CarriagewayShift {
  /** The offset to the right at arc length s of the line, m. */
  at: (s: number) => number;
  /** Whether it is not the same all along the line. */
  varies: boolean;
  /** The left normals at the line's ends where it goes on, so the moved lines stay joined. */
  normals: [P2 | undefined, P2 | undefined];
}

const keyAt = (p: Polyline3, i: number): string => `${Math.round(p[i]! / NODE_GRID)},${Math.round(p[i + 1]! / NODE_GRID)}`;
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const unit = (a: P2): P2 => {
  const l = Math.hypot(...a);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : [0, 0];
};
const smoothstep = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** The mitred mean of two normals, by the second: moved lines on both sides meet in it. */
const mitre = (a: P2, b: P2): P2 => {
  const m = unit([a[0] + b[0], a[1] + b[1]]);
  const k = 1 / Math.max(dot(m, b), 0.5);
  return [m[0] * k, m[1] * k];
};
/** Left normal of the segment from point i to point j. */
const normalOf = (p: Polyline3, i: number, j: number): P2 => unit([p[i * 3 + 1]! - p[j * 3 + 1]!, p[j * 3]! - p[i * 3]!]);

const lengthOf = (p: Polyline3): number => {
  let l = 0;
  for (let i = 3; i < p.length; i += 3) l += Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
  return l;
};

/** One carriageway over its lines: where each starts along it, and whether its ends lie on another road's line. */
interface Chain {
  lines: { line: number; from: number; offset: number }[];
  length: number;
  held: [boolean, boolean];
}

/** Whether a carriageway goes on past its end, over short connectors, in a road without an offset and in no other carriageway. `heading`: the left normal of the way out of its end. */
function splitFinder(lines: readonly ShiftLine[]): (from: string, heading: P2) => boolean {
  const connectors = new Map<string, { to: string; length: number }[]>();
  const add = (from: string, to: string, length: number) => void (connectors.get(from) ?? connectors.set(from, []).get(from)!).push({ to, length });
  for (const { connector, points } of lines) {
    if (!connector || points.length < 6) continue;
    const length = lengthOf(points);
    if (length > SPLIT_REACH) continue;
    const [a, b] = [keyAt(points, 0), keyAt(points, points.length - 3)];
    add(a, b, length);
    add(b, a, length);
  }
  // the roads that leave the connectors' ends, and which way
  const roads = new Map<string, { away: P2; shifted: boolean }[]>();
  for (const { connector, points, axisOffset } of lines) {
    if (connector || points.length < 6) continue;
    const n = points.length / 3;
    for (const [i, j] of [[0, 1], [n - 1, n - 2]] as const) {
      const k = keyAt(points, i * 3);
      if (connectors.has(k)) (roads.get(k) ?? roads.set(k, []).get(k)!).push({ away: normalOf(points, i, j), shifted: axisOffset !== 0 });
    }
  }
  return (from, heading) => {
    const reached = new Map([[from, 0]]);
    let found = false;
    for (const [k, far] of reached) {
      for (const road of k === from ? [] : (roads.get(k) ?? [])) {
        if (dot(road.away, heading) <= Math.cos(GOES_ON)) continue;
        if (road.shifted) return false;
        found = true;
      }
      for (const c of connectors.get(k) ?? []) if (!reached.has(c.to) && far + c.length <= SPLIT_REACH) reached.set(c.to, far + c.length);
    }
    return found;
  };
}

/** The offset along a chain. */
function offsetsAlong(chain: Chain): (s: number) => number {
  const { lines, length, held } = chain;
  // a held end has no offset; the change to and from it lies inside the chain, one between two offsets around their node
  const from = held[0] ? SHIFT_LENGTH / 2 : -Infinity;
  const to = held[1] ? length - SHIFT_LENGTH / 2 : Infinity;
  if (held[0] && held[1] && from >= to) return () => 0;
  const offsetAt = (s: number): number => (lines.findLast((l) => l.from <= s) ?? lines[0]!).offset;
  const steps: { at: number; by: number }[] = [];
  if (held[0]) steps.push({ at: from, by: offsetAt(from) });
  for (let i = 1; i < lines.length; i++) if (lines[i]!.from > from && lines[i]!.from < to && lines[i]!.offset !== lines[i - 1]!.offset) steps.push({ at: lines[i]!.from, by: lines[i]!.offset - lines[i - 1]!.offset });
  if (held[1]) steps.push({ at: to, by: -offsetAt(to) });
  const start = held[0] ? 0 : lines[0]!.offset;
  return (s) => steps.reduce((d, step) => d + step.by * smoothstep((s - step.at) / SHIFT_LENGTH + 0.5), start);
}

/** Where the lines with an offset are drawn beside themselves, undefined for the others. `lines` must hold the roads they meet too. */
export function carriagewayShifts(lines: readonly ShiftLine[]): (CarriagewayShift | undefined)[] {
  const out: (CarriagewayShift | undefined)[] = lines.map(() => undefined);
  const nodes = new Map<string, { starts: number[]; ends: number[]; held: boolean }>();
  const node = (k: string) => {
    let n = nodes.get(k);
    if (!n) nodes.set(k, (n = { starts: [], ends: [], held: false }));
    return n;
  };
  const shifted = lines.flatMap((l, i) => (l.axisOffset !== 0 && l.points.length >= 6 ? [i] : []));
  if (!shifted.length) return out;
  for (const i of shifted) {
    const p = lines[i]!.points;
    node(keyAt(p, 0)).starts.push(i);
    node(keyAt(p, p.length - 3)).ends.push(i);
  }
  for (const l of lines) {
    if (l.axisOffset !== 0 || l.connector) continue;
    for (let i = 0; i < l.points.length; i += 3) {
      const n = nodes.get(keyAt(l.points, i));
      if (n) n.held = true;
    }
  }
  const startNormal = (i: number): P2 => normalOf(lines[i]!.points, 0, 1);
  const endNormal = (i: number): P2 => normalOf(lines[i]!.points, lines[i]!.points.length / 3 - 2, lines[i]!.points.length / 3 - 1);

  // the carriageway each one goes on in: the straightest, also where they fork or merge
  const next = new Map<number, number>();
  const previous = new Map<number, number>();
  const normals = new Map<number, [P2 | undefined, P2 | undefined]>(shifted.map((i) => [i, [undefined, undefined]]));
  for (const n of nodes.values()) {
    const pairs = n.ends.flatMap((a) => n.starts.map((b) => ({ a, b, turn: dot(endNormal(a), startNormal(b)) }))).filter((p) => p.a !== p.b && p.turn > Math.cos(GOES_ON));
    pairs.sort((x, y) => y.turn - x.turn);
    let normal: P2 | undefined;
    for (const { a, b } of pairs) {
      if (next.has(a) || previous.has(b)) continue;
      next.set(a, b);
      previous.set(b, a);
      normal ??= mitre(endNormal(a), startNormal(b));
      normals.get(a)![1] = normal;
      normals.get(b)![0] = normal;
    }
    if (!normal) continue;
    // a branch leaves from where the others are; the road that meets them there does not hold them
    n.held = false;
    for (const a of n.ends) if (!next.has(a) && dot(endNormal(a), normal) > Math.cos(GOES_ON)) normals.get(a)![1] = normal;
    for (const b of n.starts) if (!previous.has(b) && dot(startNormal(b), normal) > Math.cos(GOES_ON)) normals.get(b)![0] = normal;
  }

  const splits = splitFinder(lines);
  const done = new Set<number>();
  const walk = (first: number): void => {
    const chain: Chain = { lines: [], length: 0, held: [false, false] };
    let last = first;
    for (let i: number | undefined = first; i !== undefined && !done.has(i); i = next.get(i)) {
      done.add(i);
      chain.lines.push({ line: i, from: chain.length, offset: lines[i]!.axisOffset });
      chain.length += lengthOf(lines[i]!.points);
      last = i;
    }
    const [start, end] = [keyAt(lines[first]!.points, 0), keyAt(lines[last]!.points, lines[last]!.points.length - 3)];
    const back = startNormal(first);
    chain.held = [!previous.has(first) && (nodes.get(start)!.held || splits(start, [-back[0], -back[1]])), !next.has(last) && (nodes.get(end)!.held || splits(end, endNormal(last)))];
    const offset = offsetsAlong(chain);
    chain.lines.forEach(({ line, from }, k) => {
      const to = chain.lines[k + 1]?.from ?? chain.length;
      // the offset may rise and fall again within the line
      const n = Math.max(1, Math.ceil((to - from) / SHIFT_STEP));
      const first = offset(from);
      const varies = Array.from({ length: n }, (_, j) => offset(from + ((to - from) * (j + 1)) / n)).some((v) => Math.abs(v - first) > 1e-6);
      out[line] = { at: (s) => offset(from + s), varies, normals: normals.get(line)! };
    });
  };
  for (const i of shifted) if (!previous.has(i)) walk(i);
  // a closed ring of carriageways
  for (const i of shifted) if (!done.has(i)) walk(i);
  return out;
}

/** The points of a line moved to its right by its shift (`side` −1: to its left, to come back to the line), with mitred vertices; heights are kept. */
export function shiftPoints(points: Polyline3, shift: CarriagewayShift, side: 1 | -1 = 1): Polyline3 {
  const n = points.length / 3;
  const out: Polyline3 = [];
  let s = 0;
  for (let k = 0; k < n; k++) {
    const before = k > 0 ? normalOf(points, k - 1, k) : undefined;
    const after = k < n - 1 ? normalOf(points, k, k + 1) : undefined;
    const normal = (k === 0 ? shift.normals[0] : k === n - 1 ? shift.normals[1] : undefined) ?? (before && after ? mitre(before, after) : (before ?? after)!);
    const put = (at: number, t: number, [ne, nn]: P2): void => {
      const d = side * shift.at(at);
      const v = (c: number): number => (t === 0 ? points[k * 3 + c]! : points[k * 3 + c]! + (points[k * 3 + 3 + c]! - points[k * 3 + c]!) * t);
      out.push(v(0) - ne * d, v(1) - nn * d, v(2));
    };
    put(s, 0, normal);
    if (!after) break;
    const l = Math.hypot(points[k * 3 + 3]! - points[k * 3]!, points[k * 3 + 4]! - points[k * 3 + 1]!);
    if (shift.varies) {
      const m = Math.ceil(l / SHIFT_STEP);
      for (let j = 1; j < m; j++) {
        // only where the offset changes
        const [a, b, c] = [j - 1, j, j + 1].map((x) => shift.at(s + (l * x) / m)) as [number, number, number];
        if (Math.abs(a - b) > 1e-6 || Math.abs(c - b) > 1e-6) put(s + (l * j) / m, j / m, after);
      }
    }
    s += l;
  }
  return out;
}

/** The lines as they are drawn: those with an offset moved to the middle of their carriageway, the others as they are. */
export function shiftCarriageways<T extends ShiftLine>(lines: readonly T[]): T[] {
  const shifts = carriagewayShifts(lines);
  return lines.map((l, i) => (shifts[i] ? { ...l, points: shiftPoints(l.points, shifts[i]) } : l));
}
