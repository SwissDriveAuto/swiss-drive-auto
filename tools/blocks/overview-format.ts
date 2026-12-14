/**
 * The overview map file (`viewer/public/ch-overview.json`): its types and
 * the line codec. Browser-safe: the block picker reads it; overview.ts writes it.
 *
 * Coordinates are integers in UNIT metres east and north of `anchor` (the
 * block grid's anchor). Each line or ring is delta-encoded: [x0, y0, dx1,
 * dy1, …], each point after the first as the step from the one before.
 */
export const OVERVIEW_FORMAT = 'your-map-overview';
/** Size of a coordinate step, m. */
export const UNIT = 100;

export interface OverviewCanton {
  code: string;
  name: string;
  /** Land area, km². */
  area: number;
  /** Outer rings (holes left out: the cantons inside them are drawn over). */
  rings: number[][];
}

export interface Overview {
  format: typeof OVERVIEW_FORMAT;
  version: 1;
  unit: number;
  anchor: { e: number; n: number };
  attribution: string;
  sources: { boundaries: string; tlm: string };
  cantons: OverviewCanton[];
  lakes: number[][];
  motorways: number[][];
  mainRoads: number[][];
}

/** Delta-encodes a flat line: the first point as it is, each next one as the step from the one before. */
export function encodeLine(l: readonly number[]): number[] {
  return l.map((v, i) => (i < 2 ? v : v - l[i - 2]!));
}

/** Undoes `encodeLine`. */
export function decodeLine(d: readonly number[]): number[] {
  const out: number[] = [];
  d.forEach((v, i) => out.push(i < 2 ? v : v + out[i - 2]!));
  return out;
}
