import { lv95ToWgs84, wgs84ToLv95 } from './lv95.ts';

/** Axis-aligned rectangle in LV95 metres. */
export interface Rect {
  minE: number;
  minN: number;
  maxE: number;
  maxN: number;
}

/** A ring is a closed list of [E, N] points; a polygon is an outer ring plus holes. */
export type Ring = [number, number][];
export type Polygon = Ring[];
export type MultiPolygon = Polygon[];

/** A WGS84 bounding box as [minLon, minLat, maxLon, maxLat], as used by STAC. */
export type BboxWgs84 = [number, number, number, number];

/** True when the rectangles share interior area; touching edges do not count. */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.minE < b.maxE && b.minE < a.maxE && a.minN < b.maxN && b.minN < a.maxN;
}

/** A rectangle grown by `m` m on every side. */
export const pad = (r: Rect, m: number): Rect => ({ minE: r.minE - m, minN: r.minN - m, maxE: r.maxE + m, maxN: r.maxN + m });

/** The bounding box of flat [E, N, H, …] points. */
export function pointsBox(pts: ArrayLike<number>): Rect {
  const r = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
  for (let i = 0; i + 1 < pts.length; i += 3) {
    r.minE = Math.min(r.minE, pts[i]!);
    r.maxE = Math.max(r.maxE, pts[i]!);
    r.minN = Math.min(r.minN, pts[i + 1]!);
    r.maxN = Math.max(r.maxN, pts[i + 1]!);
  }
  return r;
}

export function rectToPolygon(r: Rect): MultiPolygon {
  return [
    [
      [
        [r.minE, r.minN],
        [r.maxE, r.minN],
        [r.maxE, r.maxN],
        [r.minE, r.maxN],
        [r.minE, r.minN],
      ],
    ],
  ];
}

export function boundingRect(mp: MultiPolygon): Rect {
  const r: Rect = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
  for (const poly of mp)
    for (const ring of poly)
      for (const [e, n] of ring) {
        r.minE = Math.min(r.minE, e);
        r.minN = Math.min(r.minN, n);
        r.maxE = Math.max(r.maxE, e);
        r.maxN = Math.max(r.maxN, n);
      }
  return r;
}

type Point = [number, number];

/** Clips a ring to one half-plane (Sutherland–Hodgman step). */
function clipEdge(ring: Point[], inside: (p: Point) => boolean, cross: (a: Point, b: Point) => Point): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < ring.length; i++) {
    const cur = ring[i]!;
    const prev = ring[(i + ring.length - 1) % ring.length]!;
    if (inside(cur)) {
      if (!inside(prev)) out.push(cross(prev, cur));
      out.push(cur);
    } else if (inside(prev)) {
      out.push(cross(prev, cur));
    }
  }
  return out;
}

const atE = (a: Point, b: Point, e: number): Point => [e, a[1] + ((b[1] - a[1]) * (e - a[0])) / (b[0] - a[0])];
const atN = (a: Point, b: Point, n: number): Point => [a[0] + ((b[0] - a[0]) * (n - a[1])) / (b[1] - a[1]), n];

/** Clips a ring to a rectangle. Correct for area even when the ring is concave. */
function clipRing(ring: Ring, r: Rect): Point[] {
  let pts: Point[] = ring.slice(0, -1).map(([e, n]) => [e, n]);
  pts = clipEdge(pts, (p) => p[0] >= r.minE, (a, b) => atE(a, b, r.minE));
  pts = clipEdge(pts, (p) => p[0] <= r.maxE, (a, b) => atE(a, b, r.maxE));
  pts = clipEdge(pts, (p) => p[1] >= r.minN, (a, b) => atN(a, b, r.minN));
  pts = clipEdge(pts, (p) => p[1] <= r.maxN, (a, b) => atN(a, b, r.maxN));
  return pts;
}

function ringArea(pts: readonly Point[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[(i + 1) % pts.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

/** Area of the part of the polygon (holes subtracted) that lies inside the rectangle. */
export function intersectionArea(mp: MultiPolygon, r: Rect): number {
  let total = 0;
  for (const poly of mp) {
    poly.forEach((ring, i) => {
      if (!rectsOverlap(boundingRect([[ring]]), r)) return;
      const a = ringArea(clipRing(ring, r));
      total += i === 0 ? a : -a;
    });
  }
  return total;
}

/** True when the polygon and the rectangle share interior area; boundary-only contact does not count. */
export function polygonIntersectsRect(mp: MultiPolygon, r: Rect, minArea = 1e-6): boolean {
  return intersectionArea(mp, r) > minArea;
}

/** WGS84 bbox that covers an LV95 rectangle, padded by `padDeg` degrees. */
export function rectToWgs84Bbox(r: Rect, padDeg = 0.001): BboxWgs84 {
  const pts = [
    lv95ToWgs84({ e: r.minE, n: r.minN }),
    lv95ToWgs84({ e: r.maxE, n: r.minN }),
    lv95ToWgs84({ e: r.maxE, n: r.maxN }),
    lv95ToWgs84({ e: r.minE, n: r.maxN }),
  ];
  return [
    Math.min(...pts.map((p) => p.lon)) - padDeg,
    Math.min(...pts.map((p) => p.lat)) - padDeg,
    Math.max(...pts.map((p) => p.lon)) + padDeg,
    Math.max(...pts.map((p) => p.lat)) + padDeg,
  ];
}

/** LV95 rectangle that covers a WGS84 bbox. */
export function wgs84BboxToRect([minLon, minLat, maxLon, maxLat]: BboxWgs84): Rect {
  const pts = [
    wgs84ToLv95({ lon: minLon, lat: minLat }),
    wgs84ToLv95({ lon: maxLon, lat: minLat }),
    wgs84ToLv95({ lon: maxLon, lat: maxLat }),
    wgs84ToLv95({ lon: minLon, lat: maxLat }),
  ];
  return {
    minE: Math.min(...pts.map((p) => p.e)),
    minN: Math.min(...pts.map((p) => p.n)),
    maxE: Math.max(...pts.map((p) => p.e)),
    maxN: Math.max(...pts.map((p) => p.n)),
  };
}

/** The area of a ring, m²: positive when it runs counter-clockwise. */
export const signedArea = (r: readonly (readonly [number, number])[]): number => {
  let a = 0;
  const o = r[0] ?? [0, 0];
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += (p[0] - o[0]) * (q[1] - o[1]) - (q[0] - o[0]) * (p[1] - o[1]);
  }
  return a / 2;
};

/** A strip `width` wide along a line, one quadrilateral per segment, lengthened by half the width at the joints. `rightOnly`: only the half to the right of the line. */
export function strips(pts: readonly (readonly [number, number])[], width: number, rightOnly = false): Polygon[] {
  const out: Polygon[] = [];
  const h = width / 2;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    const ue = ((b[0] - a[0]) / l) * h;
    const un = ((b[1] - a[1]) / l) * h;
    const [le, ln] = rightOnly ? [0, 0] : [un, ue];
    const c: Ring = [
      [a[0] - ue - le, a[1] - un + ln],
      [b[0] + ue - le, b[1] + un + ln],
      [b[0] + ue + un, b[1] + un - ue],
      [a[0] - ue + un, a[1] - un - ue],
    ];
    out.push([[...c, c[0]!]]);
  }
  return out;
}
