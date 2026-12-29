/**
 * How the standard writes a place, one way for each point of the world: Swiss coordinates (`lv95`) inside their
 * rectangle, which also has a strip outside the border, and degrees (`wgs84`) everywhere else. Browser-safe.
 */
import { wgs84ToLv95 } from '../lib/lv95.ts';
import { LV95, type ObjectPlace } from './standard.ts';

/** Where degrees can be. */
export const WGS84 = { lon: [-180, 180], lat: [-90, 90] } as const;
/** The systems that `place.map` can name. `lv95`: `at` is [east, north] in metres. `wgs84`: [longitude, latitude] in degrees. */
export const PLACE_MAPS = ['lv95', 'wgs84'] as const;
export type PlaceMap = (typeof PLACE_MAPS)[number];
export const isPlaceMap = (v: unknown): v is PlaceMap => (PLACE_MAPS as readonly unknown[]).includes(v);

/** Around the rectangle of LV95, degrees: farther away the formulas for it give numbers without a meaning. */
const NEAR_LV95 = { lon: [5, 12], lat: [45, 49] } as const;
/** The length of a degree of latitude, m. */
const DEGREE = 111_320;

const within = (v: number, [min, max]: readonly [number, number]): boolean => v >= min && v <= max;
const inLv95 = (e: number, n: number): boolean => within(e, LV95.e) && within(n, LV95.n);
const round = (v: number, digits: number): number => Math.round(v * 10 ** digits) / 10 ** digits;

/** Whether these two numbers can be the `at` of a place (or of a building) in this system. It does not say that the system is the right one there: see `mapFor`. */
export const isAt = (map: PlaceMap, [x, y]: readonly [number, number]): boolean => (map === 'lv95' ? inLv95(x, y) : within(x, WGS84.lon) && within(y, WGS84.lat));

/** A point in degrees as the standard writes it: `map` and `at` of a place. Undefined: these are no degrees. */
export function placeAt(lat: number, lon: number): Pick<ObjectPlace, 'at'> & { map: PlaceMap } | undefined {
  // (rounded first, so that the written numbers are on the same side of the edge)
  const at = [round(lon, 7), round(lat, 7)] as const;
  if (!isAt('wgs84', at)) return undefined;
  if (within(at[0], NEAR_LV95.lon) && within(at[1], NEAR_LV95.lat)) {
    const { e, n } = wgs84ToLv95({ lon: at[0], lat: at[1] });
    if (inLv95(e, n)) return { map: 'lv95', at: [round(e, 2), round(n, 2)] };
  }
  return { map: 'wgs84', at };
}

/** The system for a point in degrees. Undefined: these are no degrees. */
export const mapFor = (lat: number, lon: number): PlaceMap | undefined => placeAt(lat, lon)?.map;

/** How far two points of one system are from each other, m (for short ways). */
export function metresBetween(map: PlaceMap, a: readonly [number, number], b: readonly [number, number]): number {
  if (map === 'lv95') return Math.hypot(b[0] - a[0], b[1] - a[1]);
  const lon = Math.abs(b[0] - a[0]);
  // (the short way over the line of the date)
  return Math.hypot(Math.min(lon, 360 - lon) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180), b[1] - a[1]) * DEGREE;
}
