/**
 * How the standard writes a place, one way for each point of the world: Swiss coordinates (`lv95`) inside their
 * rectangle, which also has a strip outside the border, and degrees (`wgs84`) everywhere else. Browser-safe.
 */
import { wgs84ToLv95 } from '../lib/lv95.ts';
import { LV95, MAX_SIDE, type ObjectPlace } from './standard.ts';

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
const inLv95 = (e: number, n: number, over = 0): boolean => within(e, [LV95.e[0] - over, LV95.e[1] + over]) && within(n, [LV95.n[0] - over, LV95.n[1] + over]);
const round = (v: number, digits: number): number => Math.round(v * 10 ** digits) / 10 ** digits;

/** The Swiss coordinates of a point in degrees; undefined: it is outside their rectangle. */
function swiss([lon, lat]: readonly [number, number]): readonly [e: number, n: number] | undefined {
  if (!within(lon, NEAR_LV95.lon) || !within(lat, NEAR_LV95.lat)) return undefined;
  const { e, n } = wgs84ToLv95({ lon, lat });
  return inLv95(e, n) ? [e, n] : undefined;
}

/** Whether these two numbers can be the `at` of a place in this system. It does not say that the system is the right one there: see `mapFor`. */
export const isAt = (map: PlaceMap, [x, y]: readonly [number, number]): boolean => (map === 'lv95' ? inLv95(x, y) : within(x, WGS84.lon) && within(y, WGS84.lat));

/** The same for what a place names, a building or a piece of ground: the place decides about the system, and these may lie a little over the edge of the Swiss coordinates. */
export const isAtNear = (map: PlaceMap, at: readonly [number, number]): boolean => (map === 'lv95' ? inLv95(...at, MAX_SIDE) : isAt(map, at));

/** A point in degrees as the standard writes it: `map` and `at` of a place. Undefined: these are no degrees. */
export function placeAt(lat: number, lon: number): Pick<ObjectPlace, 'at'> & { map: PlaceMap } | undefined {
  const exact = [lon, lat] as const;
  if (!isAt('wgs84', exact)) return undefined;
  const at = swiss(exact);
  if (at) return { map: 'lv95', at: [round(at[0], 2), round(at[1], 2)] };
  const short = [round(lon, 7), round(lat, 7)] as const;
  // (at the edge, the rounded point can be on the other side)
  return { map: 'wgs84', at: swiss(short) ? exact : short };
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
