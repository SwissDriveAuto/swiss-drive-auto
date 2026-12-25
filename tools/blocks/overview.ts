/**
 * The overview map of Switzerland for the block picker: canton outlines,
 * lakes, motorways and main roads, simplified to 100–250 m and small
 * enough to track in the repository, so a fresh clone can pick blocks
 * before it downloads anything. Made from swissBOUNDARIES3D and swissTLM3D
 * (open government data, "© swisstopo"); it holds no personal data.
 *
 * Coordinates are integers in UNIT metres east and north of GRID_ANCHOR
 * (tools/lib/blocks.ts). In the file each line or ring is delta-encoded:
 * [x0, y0, dx1, dy1, …], each point after the first as the step from the one
 * before (`decodeLine` undoes it).
 */
import { DatabaseSync } from 'node:sqlite';
import type { Ring } from '../lib/geometry.ts';
import { GRID_ANCHOR, GRID_EXTENT } from '../lib/blocks.ts';
import { parseGpkg } from '../map/geopackage.ts';
import { ROADS_TABLE } from '../map/roads.ts';
import { CANTONS } from '../map/world/region.ts';
import { borderLines, nationOutline } from '../map/world/national.ts';
import { buildPlaces, readSettlements, readStops, ringArea, simplify, simplifyRing, type RawPlace } from '../map/world/navmap.ts';
import type { PlacesFile } from '../map/world/nav-format.ts';
import { OVERVIEW_PLACE_KINDS, PLACE_OVERVIEW_ORIGIN } from './place-overview.ts';
import { encodeLine, OVERVIEW_FORMAT, UNIT, type Overview, type OverviewCanton } from './overview-format.ts';

export { decodeLine, encodeLine } from './overview-format.ts';

export interface OverviewOptions {
  /** Simplification of outlines and lakes, m. */
  tolerance?: number;
  /** Simplification of roads, m. */
  roadTolerance?: number;
  /** Smallest lake kept, m². */
  minLake?: number;
}

/** Lakes in the swissTLM3D land cover. */
const LAKE = 'Stehende Gewaesser';
/** `verkehrsbedeutung` of the motorway network and of the main through roads (e.g. a lakeside main road where no motorway runs). */
const MOTORWAY = 'Hochleistungsstrasse';
const MAIN_ROAD = 'Durchgangsstrasse';

const q = (e: number, a: number) => Math.round((e - a) / UNIT);

/** A ring in grid units, flat. */
function ringToGrid(r: Ring): number[] {
  return r.flatMap(([e, n]) => [q(e, GRID_ANCHOR.e), q(n, GRID_ANCHOR.n)]);
}

/** Builds the overview from an extracted swissBOUNDARIES3D and swissTLM3D GeoPackage. */
export function buildOverview(boundariesGpkg: string, tlmGpkg: string, sources: Overview['sources'], opts: OverviewOptions = {}): Overview {
  const tol = opts.tolerance ?? 100;
  const roadTol = opts.roadTolerance ?? 250;
  const minLake = opts.minLake ?? 500_000;
  const byNumber = new Map(Object.entries(CANTONS).map(([code, n]) => [n, code]));

  const cantons: OverviewCanton[] = [];
  const bdb = new DatabaseSync(boundariesGpkg, { readOnly: true });
  try {
    const rows = bdb.prepare('SELECT kantonsnummer, name, geom FROM tlm_kantonsgebiet').all() as { kantonsnummer: number; name: string; geom: Uint8Array }[];
    const acc = new Map<string, OverviewCanton>();
    for (const row of rows) {
      const code = byNumber.get(row.kantonsnummer);
      if (!code) continue;
      const c = acc.get(code) ?? { code, name: row.name, area: 0, rings: [] };
      acc.set(code, c);
      for (const poly of parseGpkg(row.geom).polygons) {
        c.area += Math.abs(ringArea(poly[0]!)) - poly.slice(1).reduce((s, h) => s + Math.abs(ringArea(h)), 0);
        const s = simplifyRing(poly[0]!, tol);
        if (s) c.rings.push(ringToGrid(s));
      }
    }
    for (const c of [...acc.values()].sort((a, b) => a.code.localeCompare(b.code))) cantons.push({ ...c, area: Math.round(c.area / 1e6) });
  } finally {
    bdb.close();
  }

  const tdb = new DatabaseSync(tlmGpkg, { readOnly: true });
  const lakes: number[][] = [];
  const motorways: number[][] = [];
  const mainRoads: number[][] = [];
  try {
    for (const row of tdb.prepare('SELECT geom FROM tlm_bb_bodenbedeckung WHERE objektart = ?').iterate(LAKE) as Iterable<{ geom: Uint8Array }>)
      for (const poly of parseGpkg(row.geom).polygons) {
        if (Math.abs(ringArea(poly[0]!)) < minLake) continue;
        const s = simplifyRing(poly[0]!, tol);
        if (s) lakes.push(ringToGrid(s));
      }
    const lines = (importance: string): number[][] => {
      const segs: number[][] = [];
      for (const row of tdb.prepare(`SELECT geom FROM ${ROADS_TABLE} WHERE verkehrsbedeutung = ?`).iterate(importance) as Iterable<{ geom: Uint8Array }>)
        for (const l of parseGpkg(row.geom).lines) {
          const s = simplify(l, 3, roadTol);
          const out: number[] = [];
          for (let i = 0; i < s.length; i += 3) out.push(q(s[i]!, GRID_ANCHOR.e), q(s[i + 1]!, GRID_ANCHOR.n));
          segs.push(out);
        }
      return chainLines(segs);
    };
    motorways.push(...lines(MOTORWAY));
    mainRoads.push(...lines(MAIN_ROAD));
  } finally {
    tdb.close();
  }

  const enc = (ls: number[][]) => ls.map(encodeLine);
  return {
    format: OVERVIEW_FORMAT,
    version: 1,
    unit: UNIT,
    anchor: { e: GRID_ANCHOR.e, n: GRID_ANCHOR.n },
    attribution: '© swisstopo (swissBOUNDARIES3D, swissTLM3D), simplified',
    sources,
    cantons: cantons.map((c) => ({ ...c, rings: enc(c.rings) })),
    lakes: enc(lakes),
    motorways: enc(motorways),
    mainRoads: enc(mainRoads),
  };
}

/** Simplification and coordinate step of the border in the engine (`borderModule`), m: a crossing is rarely so near the border. */
const BORDER_TOLERANCE = 20;
const BORDER_UNIT = 5;

/**
 * The module `viewer/src/swiss-border.ts`: the border of Switzerland and Liechtenstein together (swissBOUNDARIES3D,
 * `borderLines`), so the engine knows for any place, in any map, whether it is inside (`in-switzerland.ts`).
 */
export function borderModule(boundariesGpkg: string, source: string): string {
  const b = (v: number, a: number): number => Math.round((v - a) / BORDER_UNIT);
  const lines = borderLines(nationOutline(boundariesGpkg)).map((l) => encodeLine(simplify(l, 2, BORDER_TOLERANCE).map((v, i) => (i % 2 ? b(v, GRID_ANCHOR.n) : b(v, GRID_ANCHOR.e)))).join(' '));
  return `/**
 * The border of Switzerland and Liechtenstein together, enclaves included, simplified to ${BORDER_TOLERANCE} m. Made by
 * \`npm run blocks -- overview\` (tools/blocks/overview.ts) from ${source}: do not edit.
 * © swisstopo
 */
/** Coordinates count in \`unit\` metres east and north of \`anchor\` (LV95). */
export const SWISS_BORDER_FRAME = { unit: ${BORDER_UNIT}, anchor: { e: ${GRID_ANCHOR.e}, n: ${GRID_ANCHOR.n} } } as const;
/** The lines, delta-encoded (\`decodeLine\`), one per row; end to end they close. */
export const SWISS_BORDER = \`${lines.join('\n')}\`;
`;
}

/** Population to the place rank the block builder gives settlements (navmap.ts `SETTLEMENT_RANK`). */
export function populationRank(people: number): number {
  return people >= 100_000 ? 8 : people >= 50_000 ? 7 : people >= 10_000 ? 6 : people >= 2_000 ? 5 : people >= 1_000 ? 4 : people >= 100 ? 3 : people >= 50 ? 2 : people >= 20 ? 1 : 0;
}

/** The area-weighted centre of a ring (flat [e, n, …] pairs as `Ring`). */
function ringCentre(ring: Ring): [number, number] {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x0, y0] = ring[j]!;
    const [x1, y1] = ring[i]!;
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  if (!a) return [ring[0]![0], ring[0]![1]];
  return [cx / (3 * a), cy / (3 * a)];
}

/**
 * The country's places for the search and the map's labels before any block is loaded, in the place overview's frame
 * (`PLACE_OVERVIEW_ORIGIN`), sorted by name: every municipality as a town ranked by its population (swissBOUNDARIES3D;
 * at the settlement point of the same name in it, else at its middle: the big cities have no such point, only their
 * districts), the settlements and localities of at least 20 inhabitants without city district parts, and the
 * stations, boat piers and cable cars (swissTLM3D).
 */
export function buildCountryPlaces(boundariesGpkg: string, tlmGpkg: string): PlacesFile & { origin: { e0: number; n0: number } } {
  const settlements = readSettlements(tlmGpkg, GRID_EXTENT);
  const towns: RawPlace[] = readMunicipalities(boundariesGpkg, settlements).filter((m) => m.country === 'CH').map(({ name, e, n, population }) => ({ name, kind: 'town', e, n, rank: populationRank(population) }));
  // a settlement point a municipality of its name now stands at is listed once, as the municipality
  const taken = new Set(towns.map((t) => `${t.name}|${Math.round(t.e)}|${Math.round(t.n)}`));
  const rest = settlements.filter((p) => p.rank >= 1 && !p.district && !taken.has(`${p.name}|${Math.round(p.e)}|${Math.round(p.n)}`)).map(({ district: _, ...p }) => p);
  const stops = readStops(tlmGpkg, GRID_EXTENT).filter((p) => OVERVIEW_PLACE_KINDS.includes(p.kind) && p.kind !== 'town' && p.kind !== 'locality');
  return { ...buildPlaces([...towns, ...rest, ...stops], PLACE_OVERVIEW_ORIGIN, GRID_EXTENT), origin: { ...PLACE_OVERVIEW_ORIGIN } };
}

export interface Municipality {
  name: string;
  e: number;
  n: number;
  population: number;
  /** ISO code: Switzerland, Liechtenstein, and the enclaves. */
  country: string;
  /** The number of the canton. */
  canton: number | null;
}

/** The municipalities (swissBOUNDARIES3D), each at the settlement point of the same name in it, else at its middle. */
export function readMunicipalities(boundariesGpkg: string, settlements: readonly RawPlace[]): Municipality[] {
  const byName = new Map<string, RawPlace[]>();
  for (const p of settlements) byName.set(p.name, [...(byName.get(p.name) ?? []), p]);
  const towns: Municipality[] = [];
  const db = new DatabaseSync(boundariesGpkg, { readOnly: true });
  try {
    const rows = db.prepare("SELECT name, einwohnerzahl, kantonsnummer, icc, geom FROM tlm_hoheitsgebiet WHERE objektart = 'Gemeindegebiet'").all() as { name: string; einwohnerzahl: number | null; kantonsnummer: number | null; icc: string; geom: Uint8Array }[];
    for (const row of rows) {
      const polys = parseGpkg(row.geom).polygons;
      const largest = polys.map((p) => p[0]!).sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)))[0];
      if (!largest) continue;
      const [ce, cn] = ringCentre(largest);
      // the settlement point of the same name nearest the middle, within the municipality's reach
      const reach = Math.sqrt(Math.abs(ringArea(largest))) * 0.75 + 500;
      const point = (byName.get(row.name) ?? []).map((p) => ({ p, d: Math.hypot(p.e - ce, p.n - cn) })).filter((x) => x.d <= reach).sort((a, b) => a.d - b.d)[0]?.p;
      towns.push({ name: row.name, e: point?.e ?? ce, n: point?.n ?? cn, population: row.einwohnerzahl ?? 0, country: row.icc, canton: row.kantonsnummer });
    }
  } finally {
    db.close();
  }
  return towns;
}

/**
 * Joins flat polylines that meet end to end (same grid point) into longer
 * ones, and drops repeated points and lines that collapse to one point.
 */
export function chainLines(lines: readonly number[][]): number[][] {
  const key = (l: number[], end: boolean) => (end ? `${l[l.length - 2]},${l[l.length - 1]}` : `${l[0]},${l[1]}`);
  const pts = lines.map(dedupe).filter((l) => l.length >= 4);
  const used = new Uint8Array(pts.length);
  const at = new Map<string, number[]>();
  pts.forEach((l, i) => {
    for (const k of [key(l, false), key(l, true)]) at.set(k, [...(at.get(k) ?? []), i]);
  });
  const next = (k: string): number | undefined => at.get(k)?.find((j) => !used[j]);
  const out: number[][] = [];
  for (let i = 0; i < pts.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let line = pts[i]!;
    // grow forward, then backward
    for (let j = next(key(line, true)); j !== undefined; j = next(key(line, true))) {
      used[j] = 1;
      const o = pts[j]!;
      line = [...line, ...(key(o, false) === key(line, true) ? o : reverse(o)).slice(2)];
    }
    for (let j = next(key(line, false)); j !== undefined; j = next(key(line, false))) {
      used[j] = 1;
      const o = pts[j]!;
      line = [...(key(o, true) === key(line, false) ? o : reverse(o)).slice(0, -2), ...line];
    }
    out.push(line);
  }
  return out;
}

function reverse(l: number[]): number[] {
  const out: number[] = [];
  for (let i = l.length - 2; i >= 0; i -= 2) out.push(l[i]!, l[i + 1]!);
  return out;
}

function dedupe(l: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < l.length; i += 2) if (!out.length || out[out.length - 2] !== l[i] || out[out.length - 1] !== l[i + 1]) out.push(l[i]!, l[i + 1]!);
  return out;
}

