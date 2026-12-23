/**
 * What stands on the walls of a road tunnel for cars, by the rules for Swiss
 * road tunnels (SIA 197/2 and the guidelines of the federal roads office, not
 * read from the data, which has none of it):
 *
 * - an emergency exit at least every 300 m, green, with a lit sign: on the
 *   left of a one-way bore (the other bore lies there), on the right of a
 *   tunnel for both directions;
 * - a cabin with an emergency phone at least every 150 m on both sides;
 * - between the exits, at least every 50 m on both walls, a green sign with
 *   the way and the distance to the next exit on both sides.
 *
 * A road tile knows only its own lines. A tunnel that goes on past the end of
 * a line has half a spacing up to it, so the spacing goes on in the next line.
 * A mouth is an exit too, and a tunnel shorter than the first spacing has
 * none of this. Everything lies flat on the walls or over a vehicle's height
 * in the walkway: nothing collides.
 */
import type { TubeSection } from '../../tools/map/tunnels.ts';

/** The most between two exits, between two cabins and between two signs, m. */
export const EXIT_SPACING = 300;
export const SIGN_SPACING = 50;
/** A piece of a tunnel shorter than this has nothing of its own, m. */
const SHORT = 150;

/** An end of a tunnel line: a mouth, or the tunnel goes on. */
export type TunnelEnd = 'mouth' | 'on';

export interface Fittings {
  /** Distances along the line, m. */
  exits: number[];
  cabins: number[];
  /** With the distance to the next exit towards the line's start and towards its end. */
  signs: { s: number; back: number; on: number }[];
}

/** Where the fittings of a tunnel line of a given length are. */
export function fittingsAlong(length: number, ends: readonly [TunnelEnd, TunnelEnd]): Fittings {
  const out: Fittings = { exits: [], cabins: [], signs: [] };
  // from its first exit back to the start, in spacings: one from a mouth, half of one where the tunnel goes on
  const [a, b] = ends.map((e) => (e === 'mouth' ? 1 : 0.5)) as [number, number];
  const count = Math.ceil(length / EXIT_SPACING - 1e-9) - (a === 1 && b === 1 ? 1 : 0);
  const exits = a !== b ? Math.ceil(length / EXIT_SPACING - 0.5 - 1e-9) : count;
  if (exits < 1 || length < SHORT) return out;
  const spacing = length / (exits - 1 + a + b);
  for (let i = 0; i < exits; i++) out.exits.push((a + i) * spacing);
  // (what stands where two lines meet belongs to the one that ends there)
  const inside = (s: number) => s > 0.01 && (s < length - 0.01 || (b === 0.5 && s < length + 0.01));
  const steps = Math.ceil(spacing / SIGN_SPACING);
  for (let i = -1; i < exits; i++) {
    const from = (a + i) * spacing;
    if (inside(from + spacing / 2)) out.cabins.push(Math.min(length, from + spacing / 2));
    for (let j = 1; j < steps; j++) {
      const s = from + (j * spacing) / steps;
      if (inside(s)) out.signs.push({ s: Math.min(length, s), back: s - from, on: from + spacing - s });
    }
  }
  return out;
}

/** The classes of roads whose tunnels are fitted: those with through traffic, and their ramps. */
const FITTED = new Set(['Autobahn', 'Autostrasse', 'Einfahrt', 'Ausfahrt', 'Zufahrt', '10m Strasse', '8m Strasse', '6m Strasse']);
/** Whether a tunnel is one for cars with light walls, walkways and fittings: not a path, a street of one lane or a low box under an embankment. */
export const isFitted = (line: { kind: string; surface: string; width: number }, sec: TubeSection): boolean => FITTED.has(line.kind) && line.surface === 'paved' && line.width >= 5.5 && sec.rise > 0;

/** The cells of the sign texture: the numbers 0, 10 … 310 first. */
export const SIGN = { man: 32, arrow: 33, sos: 34 } as const;
export const SIGN_COLUMNS = 8;
/** The cell with a distance, rounded to 10 m. */
export const distanceCell = (m: number): number => Math.max(1, Math.min(31, Math.round(m / 10)));
