/**
 * One converter between WGS84 and the metric grid a world's files use. The
 * importer takes it instead of a fixed projection, so the same code can write
 * the local transverse Mercator of a square abroad or LV95 at the Swiss border.
 */
import { lv95ToWgs84, wgs84ToLv95, type Wgs84 } from './lv95.ts';
import { localToWgs84, wgs84ToLocal, type LocalFrame } from './tmerc.ts';

export interface Converter {
  /** Names the grid: two converters with the same id give the same coordinates. */
  readonly id: string;
  fromWgs84(g: Wgs84): { e: number; n: number };
  toWgs84(p: { e: number; n: number }): Wgs84;
  /** The projection the source manifest names (`open.frame`); none for LV95, the grid of a manifest without one. */
  readonly frame?: LocalFrame;
}

/** A transverse Mercator frame, as the importer writes for a square outside Switzerland. */
export function tmercConverter(from: LocalFrame): Converter & { readonly frame: LocalFrame } {
  // a copy, so a change to the caller's object cannot change the grid under its id
  const frame = Object.freeze({ ...from });
  return {
    id: `tmerc:${frame.lat0},${frame.lon0},${frame.e0},${frame.n0},${frame.k0 ?? 1}`,
    fromWgs84: (g) => wgs84ToLocal(frame, g),
    toWgs84: (p) => localToWgs84(frame, p),
    frame,
  };
}

/** The Swiss grid LV95 (EPSG:2056), to about a metre (see `lv95.ts`). */
export const LV95: Converter = { id: 'EPSG:2056', fromWgs84: wgs84ToLv95, toWgs84: lv95ToWgs84 };
