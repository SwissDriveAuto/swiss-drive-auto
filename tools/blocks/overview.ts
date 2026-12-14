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
import { GRID_ANCHOR } from '../lib/blocks.ts';
import { parseGpkg } from '../village/geopackage.ts';
import { ROADS_TABLE } from '../village/roads.ts';
import { CANTONS } from '../village/world/region.ts';
import { ringArea, simplify, simplifyRing } from '../village/world/navmap.ts';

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
