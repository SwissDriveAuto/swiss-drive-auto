/**
 * Transverse Mercator on the WGS84 ellipsoid (Krüger's series to the third
 * order, well under a millimetre within a few hundred kilometres of the
 * central meridian). Worlds outside Switzerland use it as their local metric
 * frame (`LocalFrame`); UTM is the same projection with other constants.
 */
import type { Wgs84 } from './lv95.ts';

/** A local metric frame: a transverse Mercator centred on (lat0, lon0), which lies at (e0, n0). */
export interface LocalFrame {
  kind: 'tmerc';
  lat0: number;
  lon0: number;
  e0: number;
  n0: number;
  /** Scale on the central meridian (default 1). */
  k0?: number;
}

const A = 6378137;
const F = 1 / 298.257223563;
const N = F / (2 - F);
const E = Math.sqrt(F * (2 - F));
/** Radius of the rectifying circle. */
const R = (A / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64);
const ALPHA = [N / 2 - (2 / 3) * N ** 2 + (5 / 16) * N ** 3, (13 / 48) * N ** 2 - (3 / 5) * N ** 3, (61 / 240) * N ** 3];
const BETA = [N / 2 - (2 / 3) * N ** 2 + (37 / 96) * N ** 3, N ** 2 / 48 + N ** 3 / 15, (17 / 480) * N ** 3];
const RAD = Math.PI / 180;

/** Conformal latitude's tangent. */
const conformal = (tan: number): number => {
  const s = Math.sinh(E * Math.atanh((E * tan) / Math.hypot(1, tan)));
  return tan * Math.hypot(1, s) - s * Math.hypot(1, tan);
};

/** Northing (from the equator) and easting (from the central meridian) at scale 1. */
function project(latDeg: number, dLonDeg: number): [number, number] {
  const t = conformal(Math.tan(latDeg * RAD));
  const l = dLonDeg * RAD;
  const xi = Math.atan2(t, Math.cos(l));
  const eta = Math.asinh(Math.sin(l) / Math.hypot(t, Math.cos(l)));
  let x = xi;
  let y = eta;
  ALPHA.forEach((a, i) => {
    const k = 2 * (i + 1);
    x += a * Math.sin(k * xi) * Math.cosh(k * eta);
    y += a * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  return [R * x, R * y];
}

export function wgs84ToLocal(f: LocalFrame, { lon, lat }: Wgs84): { e: number; n: number } {
  const k0 = f.k0 ?? 1;
  const [x0] = project(f.lat0, 0);
  const [x, y] = project(lat, lon - f.lon0);
  return { e: f.e0 + k0 * y, n: f.n0 + k0 * (x - x0) };
}

export function localToWgs84(f: LocalFrame, { e, n }: { e: number; n: number }): Wgs84 {
  const k0 = f.k0 ?? 1;
  const [x0] = project(f.lat0, 0);
  const xi = ((n - f.n0) / k0 + x0) / R;
  const eta = (e - f.e0) / k0 / R;
  let x = xi;
  let y = eta;
  BETA.forEach((b, i) => {
    const k = 2 * (i + 1);
    x -= b * Math.sin(k * xi) * Math.cosh(k * eta);
    y -= b * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  // the geographic latitude from the conformal one, by Newton's method
  const target = Math.sin(x) / Math.hypot(Math.sinh(y), Math.cos(x));
  let t = target;
  for (let i = 0; i < 6; i++) {
    const c = conformal(t);
    t += ((target - c) / Math.hypot(1, c)) * ((1 + (1 - E * E) * t * t) / ((1 - E * E) * Math.hypot(1, t)));
  }
  return { lat: Math.atan(t) / RAD, lon: f.lon0 + Math.atan2(Math.sinh(y), Math.cos(x)) / RAD };
}

/** The UTM zone's projection (northern hemisphere) as a frame. */
export const utmNorth = (zone: number): LocalFrame => ({ kind: 'tmerc', lat0: 0, lon0: zone * 6 - 183, e0: 500000, n0: 0, k0: 0.9996 });

/** The frame of a WGS84 UTM zone's EPSG code (326zz north, 327zz south, whose northings start 10 000 km south of the equator), or undefined. */
export function utmOfEpsg(code: number): LocalFrame | undefined {
  const zone = code % 100;
  if (zone < 1 || zone > 60) return undefined;
  if (code - zone === 32600) return utmNorth(zone);
  if (code - zone === 32700) return { ...utmNorth(zone), n0: 10_000_000 };
  return undefined;
}
