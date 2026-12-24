/**
 * The paint of runways and taxiways (pure), by the general rules for airports: ICAO Annex 14, Volume I, chapter 5.2
 * (which marks there are, their sizes, and how they depend on the width and the length of the runway). Kept simple: one
 * size of digits for wide runways and one for narrow ones, and the marks of a wide runway do not ask for its category.
 *
 * The frame of a runway: x to the right and −z ahead when one goes from its first end to its second one, the origin in
 * its middle.
 */
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import type { GroundArea, Rgb } from './object-catalog.ts';

const WHITE: Rgb = [0.72, 0.73, 0.7];
const YELLOW: Rgb = [0.75, 0.43, 0.02];

type Point = readonly [x: number, z: number];
/** A convex shape of one end of a runway: `u` ahead from the end of its paving, `v` to the right. */
type Shape = readonly (readonly [u: number, v: number])[];

const box = (u0: number, u1: number, v0: number, v1: number): Shape => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
/** A straight stroke from a to b, `w` wide. */
function stroke([au, av]: readonly [number, number], [bu, bv]: readonly [number, number], w: number): Shape {
  const l = Math.hypot(bu - au, bv - av);
  const [nu, nv] = [((av - bv) / l) * (w / 2), ((bu - au) / l) * (w / 2)];
  return [[au + nu, av + nv], [bu + nu, bv + nv], [bu - nu, bv - nv], [au - nu, av - nv]];
}

/** The signs of runway names in a field 3 m wide and 9 m high, in strokes: `[y0, y1, x0, x1]`, or four corners `[y, x]`. */
const [T, W] = [1.3, 0.8];
const top = box(9 - T, 9, 0, 3);
const mid = box(4.5 - T / 2, 4.5 + T / 2, 0, 3);
const low = box(0, T, 0, 3);
const leftUp = box(4.5, 9, 0, W);
const rightUp = box(4.5, 9, 3 - W, 3);
const rightLow = box(0, 4.5, 3 - W, 3);
const GLYPHS: Readonly<Record<string, readonly Shape[]>> = {
  '0': [top, low, box(0, 9, 0, W), box(0, 9, 3 - W, 3)],
  '1': [box(0, 9, 1.1, 1.1 + W + 0.1), [[6.4, 0.2], [7.7, 0.2], [9, 1.1], [7.4, 1.1]]],
  '2': [top, box(5, 9, 3 - W, 3), [[5.4, 3], [4.6, 3 - W], [T, 0], [T, 1.1]], low],
  '3': [top, mid, low, box(0, 9, 3 - W, 3)],
  '4': [box(0, 9, 1.7, 1.7 + W), box(2, 2 + T, 0, 3), [[2 + T, 0], [2 + T, 0.85], [9, 2.3], [9, 1.5]]],
  '5': [top, leftUp, mid, rightLow, low],
  '6': [top, box(0, 9, 0, W), mid, rightLow, low],
  '7': [top, [[9 - T, 2.05], [9 - T, 3], [0, 1.5], [0, 0.6]]],
  '8': [top, mid, low, box(0, 9, 0, W), box(0, 9, 3 - W, 3)],
  '9': [top, leftUp, mid, box(0, 9, 3 - W, 3), low],
  L: [box(0, 9, 0, W), low],
  C: [top, low, box(0, 9, 0, W)],
  R: [top, mid, box(0, 9, 0, W), rightUp, [[4.5, 1], [4.5, 1.9], [0, 3], [0, 2.1]]],
};

/** Digits or a letter, `height` high, whose foot is at `u`, in the middle of the runway. */
function signs(text: string, u: number, height: number): Shape[] {
  const k = height / 9;
  const [w, gap] = [3 * k, 1.7 * k];
  const start = -(text.length * w + (text.length - 1) * gap) / 2;
  return [...text].flatMap((c, i) => (GLYPHS[c] ?? []).map((g): Shape => g.map(([y, x]) => [u + y * k, start + i * (w + gap) + x * k] as const)));
}

/** How many bars the threshold has, by the width of the runway, m. */
const THRESHOLD_BARS: readonly (readonly [width: number, bars: number])[] = [[60, 16], [45, 12], [30, 8], [23, 6], [18, 4]];
const BAR = 1.8;
/** The bars of the threshold begin this far behind it and are this long, m. */
const [BARS_FROM, BARS_LONG] = [6, 30];

/** The aiming point by the length for landing, m: from the threshold, and the length, the width and the distance from the centre line of its two bars. */
const AIMING: readonly (readonly [length: number, from: number, long: number, wide: number, side: number])[] = [[2400, 400, 60, 10, 10], [1200, 300, 45, 6, 9], [800, 250, 30, 6, 4.5]];
/** How many pairs of bars the touchdown zone has, one each 150 m, by the length for landing, m. */
const TOUCHDOWN: readonly (readonly [length: number, pairs: number])[] = [[2400, 6], [1500, 4], [1200, 3], [900, 2]];

export interface Mark {
  shape: readonly Point[];
  colour: Rgb;
}

const first = <T extends readonly number[]>(table: readonly T[], v: number): T | undefined => table.find((row) => v >= row[0]!);

/** All paint of a runway. */
export function runwayMarks(o: MapObject): Mark[] {
  const [length, width] = [o.length ?? 0, o.width ?? 0];
  if (length < 100 || width < 5) return [];
  const displaced: readonly [number, number] = o.displaced ?? [0, 0];
  const stopway: readonly [number, number] = o.stopway ?? [0, 0];
  const landing = length - displaced[0] - displaced[1];
  const out: Mark[] = [];
  const half = width / 2;
  /** From the frame of an end into that of the runway. */
  const add = (end: 0 | 1, colour: Rgb, shapes: readonly Shape[]): void => {
    for (const s of shapes) out.push({ colour, shape: s.map(([u, v]): Point => (end ? [-v, u - length / 2] : [v, length / 2 - u])) });
  };
  const grass = o.surface === 'grass';
  const high = width >= 45 ? 15 : 9;
  /** Where the names end at both ends. */
  const named = [0, 0];
  for (const end of [0, 1] as const) {
    const t = displaced[end];
    const [, number = '', letter = ''] = /^(\d\d)([LCR]?)$/.exec(o.names?.[end] ?? '') ?? [];
    if (grass) {
      // the corners, and the names as on the paved ones
      const arm = Math.min(6, width / 4);
      add(end, WHITE, [-1, 1].flatMap((k) => [box(0, 1, k * half, k * (half - arm)), box(0, arm, k * half, k * (half - 1))]));
      const from = 12;
      add(end, WHITE, [...signs(letter, from, high), ...signs(number, from + (letter ? high + 4 : 0), high)]);
      named[end] = from + 30;
      continue;
    }
    const bars = first(THRESHOLD_BARS, width + 0.5)?.[1] ?? 0;
    // (a bar and a gap are equally wide, and the gap in the middle is a double one)
    add(end, WHITE, Array.from({ length: bars / 2 }, (_, i) => BAR + i * 2 * BAR).flatMap((v) => [box(t + BARS_FROM, t + BARS_FROM + BARS_LONG, v, v + BAR), box(t + BARS_FROM, t + BARS_FROM + BARS_LONG, -v - BAR, -v)]));
    let u = t + (bars ? BARS_FROM + BARS_LONG : 0) + 12;
    if (letter) {
      add(end, WHITE, signs(letter, u, high));
      u += high + 6;
    }
    add(end, WHITE, signs(number, u, high));
    named[end] = u + (number ? high : 0) + 12;
    if (t > 5) {
      // a line across the runway, and arrows to it
      add(end, WHITE, [box(t - BAR, t, -half + 1, half - 1)]);
      for (let tip = t - BAR - 6; tip > 28; tip -= 48) add(end, WHITE, [box(tip - 26, tip - 4, -0.45, 0.45), stroke([tip, 0], [tip - 10, 1.9], 0.8), stroke([tip, 0], [tip - 10, -1.9], 0.8)]);
    }
    const aim = width >= 28 ? first(AIMING, landing) : undefined;
    if (aim) {
      const [, from, long, wide, side] = aim;
      add(end, WHITE, [box(t + from, t + from + long, side, side + wide), box(t + from, t + from + long, -side - wide, -side)]);
      if (width >= 45)
        for (let i = 1; i <= (first(TOUCHDOWN, landing)?.[1] ?? 1); i++) {
          const at = 150 * i;
          // (none at the aiming point, nor in the middle, where those of the other end are)
          if (Math.abs(at - from) >= 50 && at + 30 < landing / 2) add(end, WHITE, [box(t + at, t + at + 22.5, side, side + 3), box(t + at, t + at + 22.5, -side - 3, -side)]);
        }
    }
    const arm = Math.min(20, half - 1.5);
    for (let u0 = 6; u0 + arm < stopway[end]; u0 += 30) add(end, YELLOW, [stroke([-u0, 0], [-u0 - arm, arm], 0.9), stroke([-u0, 0], [-u0 - arm, -arm], 0.9)]);
  }
  const [from, to] = [named[0]!, length - named[1]!];
  if (grass) {
    // markers along both edges
    const n = Math.max(1, Math.round(length / 60));
    for (let i = 1; i < n; i++) add(0, WHITE, [-1, 1].map((k) => box((length * i) / n - 1.5, (length * i) / n + 1.5, k * half, k * (half - 0.9))));
  } else {
    // the centre line: stripes and gaps of about 30 m
    const n = Math.max(1, Math.round((to - from + 30) / 60));
    const pitch = (to - from + 30) / n;
    const line = width >= 45 ? 0.9 : width >= 28 ? 0.45 : 0.3;
    if (to > from) add(0, WHITE, Array.from({ length: n }, (_, i) => box(from + i * pitch, from + i * pitch + Math.max(1, pitch - 30), -line / 2, line / 2)));
    // the side lines, in pieces
    const side = width >= 28 ? 0.9 : 0.45;
    const pieces = Math.ceil(length / 100);
    add(0, WHITE, Array.from({ length: pieces }, (_, i) => [(length * i) / pieces, (length * (i + 1)) / pieces] as const).flatMap(([a, b]) => [box(a, b, half - side, half), box(a, b, -half, -half + side)]));
  }
  return o.gaps?.length ? out.flatMap((m) => outside(m, o.gaps!)) : out;
}

/** What of a mark is not in a gap; only a long line goes on beside one. */
function outside(m: Mark, gaps: readonly (readonly [number, number])[]): Mark[] {
  // (a gap is measured ahead from the middle, so from −z)
  let pieces = [[Math.min(...m.shape.map((p) => p[1])), Math.max(...m.shape.map((p) => p[1]))] as const];
  const [z0, z1] = pieces[0]!;
  for (const [a, b] of gaps) pieces = pieces.flatMap(([p, q]) => (q <= -b || p >= -a ? [[p, q] as const] : ([[p, -b], [-a, q]] as const).filter(([s, e]) => e - s > 1)));
  if (pieces.length === 1 && pieces[0]![0] === z0 && pieces[0]![1] === z1) return [m];
  const xs = m.shape.map((p) => p[0]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  return z1 - z0 > 60 ? pieces.map(([a, b]) => ({ colour: m.colour, shape: [[x0, a], [x1, a], [x1, b], [x0, b]] })) : [];
}

/** How wide the yellow lines are, m. */
const TAXI_LINE = 0.3;

/** The yellow lines of a square, from its middle along the axes of the world. */
export function taxiLines(paths: readonly (readonly number[])[]): GroundArea[] {
  const out: GroundArea[] = [];
  for (const p of paths)
    for (let i = 0; i + 3 < p.length; i += 2) {
      const [a, b] = [[p[i]!, p[i + 1]!] as const, [p[i + 2]!, p[i + 3]!] as const];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.02) out.push({ ring: stroke(a, b, TAXI_LINE), colour: YELLOW, line: true });
    }
  return out;
}

/** The lines where an aircraft holds, across the taxiway; the runway is ahead (−z). */
export function holdingLines(width: number, kind: MapObject['holding']): GroundArea[] {
  const out: GroundArea[] = [];
  const across = (z: number, dashed: boolean): void => {
    const n = dashed ? Math.max(1, Math.round((width + 0.9) / 1.8)) : 1;
    const pitch = (width + (dashed ? 0.9 : 0)) / n;
    for (let i = 0; i < n; i++) {
      const [a, b] = [-width / 2 + i * pitch, -width / 2 + i * pitch + (dashed ? pitch - 0.9 : width)];
      out.push({ ring: [[a, z - 0.15], [b, z - 0.15], [b, z + 0.15], [a, z + 0.15]], colour: YELLOW, line: true });
    }
  };
  if (kind === 'runway') {
    across(0.9, false);
    across(0.3, false);
    across(-0.3, true);
    across(-0.9, true);
  } else if (kind === 'ils') {
    across(0.75, false);
    across(-0.75, false);
    const n = Math.max(2, Math.round(width / 3));
    for (let i = 0; i < n; i++)
      for (const d of [-0.3, 0.3]) {
        const x = -width / 2 + ((i + 0.5) * width) / n + d;
        out.push({ ring: [[x - 0.15, -0.75], [x + 0.15, -0.75], [x + 0.15, 0.75], [x - 0.15, 0.75]], colour: YELLOW, line: true });
      }
  } else across(0, true);
  return out;
}
