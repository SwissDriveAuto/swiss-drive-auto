/**
 * The module `viewer/src/municipalities-data.ts`: the municipalities of Switzerland and Liechtenstein with their borders,
 * from swissBOUNDARIES3D (`npm run blocks -- municipalities`), for the question in which one a place lies
 * (viewer/src/municipality-at.ts). Each border is there once, with the municipality on its left and on its right, so
 * two neighbours never overlap and leave no gap, however coarse the borders are.
 */
import { DatabaseSync } from 'node:sqlite';
import { parseGpkg } from '../map/geopackage.ts';
import { ringArea, simplify } from '../map/world/navmap.ts';
import { CANTONS } from '../map/world/region.ts';

/** Coordinates count in this, m, from this corner in the south-west (LV95). */
const UNIT = 5;
const ORIGIN = { e: 2_480_000, n: 1_070_000 };
/** The borders are simplified to this, m. */
export const TOLERANCE = 20;

export interface MunicipalityArea {
  name: string;
  /** Two letters; empty outside Switzerland. */
  canton: string;
  /** ISO code: Switzerland, Liechtenstein, and the enclaves of Germany and Italy. */
  country: string;
  /** Polygons of rings of points (LV95), each closed; the outer ring first. */
  polygons: number[][][][];
}

export interface Border {
  /** Index of the municipality on this side, looking along the line; -1: none (a lake, abroad). */
  left: number;
  right: number;
  /** Flat e, n. */
  line: number[];
}

/** The municipalities of the GeoPackage. The parts of lakes that belong to no municipality, and land that two of them share, are none. */
export function readMunicipalityAreas(boundariesGpkg: string): MunicipalityArea[] {
  const codes = new Map(Object.entries(CANTONS).map(([code, number]) => [number, code]));
  const db = new DatabaseSync(boundariesGpkg, { readOnly: true });
  try {
    const rows = db.prepare("SELECT name, kantonsnummer, icc, geom FROM tlm_hoheitsgebiet WHERE objektart = 'Gemeindegebiet' ORDER BY icc, bfs_nummer").all() as { name: string; kantonsnummer: number | null; icc: string; geom: Uint8Array }[];
    return rows.map((r) => ({ name: r.name, canton: codes.get(r.kantonsnummer ?? 0) ?? '', country: r.icc, polygons: parseGpkg(r.geom).polygons }));
  } finally {
    db.close();
  }
}

/** The borders of the areas, each line once, from one point where three areas meet to the next. */
export function sharedBorders(areas: readonly Pick<MunicipalityArea, 'polygons'>[], tolerance = TOLERANCE): Border[] {
  const key = (p: readonly number[]) => `${p[0]},${p[1]}`;
  // every ring with its area on the left
  const rings = areas.flatMap(({ polygons }, area) =>
    polygons.flatMap((rs) => rs.map((ring, k) => ({ area, points: (ringArea(ring as [number, number][]) > 0 === (k === 0) ? ring : [...ring].reverse()).slice(0, -1) }))),
  );
  /** The area on the left of each piece from one point to the next. */
  const leftOf = new Map<string, number>();
  for (const { area, points } of rings) points.forEach((p, i) => leftOf.set(`${key(p)} ${key(points[(i + 1) % points.length]!)}`, area));
  const out: Border[] = [];
  for (const { area, points } of rings) {
    const n = points.length;
    const sideOf = (i: number) => leftOf.get(`${key(points[(i + 1) % n]!)} ${key(points[i % n]!)}`) ?? -1;
    // a line ends where the area on the other side changes
    const ends = points.flatMap((_, i) => (sideOf(i) === sideOf((i + n - 1) % n) ? [] : [i]));
    for (const [k, from] of (ends.length ? ends : [0]).entries()) {
      const to = ends.length ? ends[(k + 1) % ends.length]! : from;
      const right = sideOf(from);
      // the neighbour has the same line the other way round
      if (right >= 0 && right < area) continue;
      const count = (to - from + n) % n || n;
      const line = Array.from({ length: count + 1 }, (_, i) => points[(from + i) % n]!);
      // (with its middle, else a closed line has two equal ends and nothing to simplify against)
      const half = line.length >> 1;
      const parts = [line.slice(0, half + 1), line.slice(half)].map((p) => simplify(p.flatMap((q) => [q[0]!, q[1]!]), 2, tolerance));
      out.push({ left: area, right, line: [...parts[0]!, ...parts[1]!.slice(2)] });
    }
  }
  return out;
}

/** The numbers of the borders in few bytes: 7 bits each, signed ones with the sign last. */
export function packBorders(borders: readonly Border[]): Uint8Array {
  const out: number[] = [];
  const put = (v: number) => {
    for (; v > 127; v = Math.floor(v / 128)) out.push((v % 128) | 128);
    out.push(v);
  };
  const signed = (v: number) => put(v < 0 ? -2 * v - 1 : 2 * v);
  let [e, n, left] = [0, 0, 0];
  for (const b of borders) {
    const pts: [number, number][] = [];
    for (let i = 0; i < b.line.length; i += 2) {
      const p: [number, number] = [Math.round((b.line[i]! - ORIGIN.e) / UNIT), Math.round((b.line[i + 1]! - ORIGIN.n) / UNIT)];
      const last = pts.at(-1);
      if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
    }
    if (pts.length < 2) continue;
    signed(b.left - left);
    signed(b.right - b.left);
    put(pts.length);
    left = b.left;
    for (const [pe, pn] of pts) {
      signed(pe - e);
      signed(pn - n);
      [e, n] = [pe, pn];
    }
  }
  return Uint8Array.from(out);
}

/** The text of the module: the names and regions one per row, the borders as base64. */
export function municipalitiesModule(areas: readonly MunicipalityArea[], source: string): string {
  const packed = Buffer.from(packBorders(sharedBorders(areas))).toString('base64');
  return `/**
 * The municipalities of Switzerland and Liechtenstein and their borders, simplified to ${TOLERANCE} m. Made by
 * \`npm run blocks -- municipalities\` (tools/blocks/municipalities.ts) from ${source}: do not edit.
 * © swisstopo
 */
export const MUNICIPALITY_BORDERS_UNIT = ${UNIT};
export const MUNICIPALITY_BORDERS_ORIGIN = ${JSON.stringify(ORIGIN)};
/** Name and canton, or the country in small letters. */
export const MUNICIPALITIES = \`${areas.map((a) => `${a.name}|${a.canton || a.country.toLowerCase()}`).join('\n')}\`;
/** Borders one after the other (\`packBorders\`). */
export const MUNICIPALITY_BORDERS =
  '${packed}';
`;
}
