/**
 * The roads of the national base: motorways and main roads of
 * the whole country from swissTLM3D, chosen so the network is connected.
 *
 * - **Main network:** every line of traffic importance `Hochleistungsstrasse`
 *   (motorways, expressways and their ramps) or `Durchgangsstrasse` (the
 *   through roads, the main road network of the national map), and every
 *   line of class Autobahn, Autostrasse, Ausfahrt or Einfahrt.
 * - **Connectors:** ramps and carriageways often end on a road of lower
 *   importance (a slip road joins a local road before the main road), which
 *   leaves pieces of the network unconnected. One round of bridging adds
 *   every paved road line under CONNECTOR_MAX m that touches a dead end of
 *   the main network. Measured on the 2026 release: the main network alone
 *   has 1,496 connected parts (the largest 62 % of its length), with the
 *   connectors 16 (99.4 %); both counting tunnels, which the build leaves out.
 *
 * Tunnels stay in the selection (so the graph and the dead-end test see
 * them) and are left out of the drawn roads as everywhere.
 */
import { DatabaseSync } from 'node:sqlite';
import { parseGpkgLines } from '../geopackage.ts';
import { movedRows } from '../road-rows.ts';
import { ROADS_TABLE, TUNNEL_COLUMNS } from '../roads.ts';
import type { RoadWidth } from '../../survey/format.ts';
import { GRAPH_COLUMNS } from './navmap.ts';

/** Traffic importance of the main network. */
export const NATIONAL_IMPORTANCE = ['Hochleistungsstrasse', 'Durchgangsstrasse'] as const;
/** Classes always in the main network. */
export const NATIONAL_CLASSES = ['Autobahn', 'Autostrasse', 'Ausfahrt', 'Einfahrt'] as const;
/** Paved classes a connector may have. */
export const CONNECTOR_CLASSES = ['10m Strasse', '8m Strasse', '6m Strasse', '4m Strasse', '3m Strasse', 'Verbindung', 'Zufahrt', 'Platz', 'Raststaette', 'Dienstzufahrt'] as const;
/** A connector is shorter than this, m. */
export const CONNECTOR_MAX = 2000;

/** The columns of a selected row: what the road, graph and address readers need. */
const COLUMNS = [...new Set<string>(['uuid', ...TUNNEL_COLUMNS, ...GRAPH_COLUMNS])];

export interface NationalRoads {
  /** The selected rows of `tlm_strassen_strasse` (COLUMNS and `geom`), main network first. */
  rows: Record<string, unknown>[];
  /** How many of them are the main network; the rest are connectors. */
  main: number;
}

const quote = (list: readonly string[]) => list.map((v) => `'${v.replace(/'/g, "''")}'`).join(', ');

/** End points of a row's lines, as 5 cm keys (lines meet exactly at their ends). */
function endKeys(geom: Uint8Array): [string, string][] {
  const key = (p: number[], i: number) => `${Math.round(p[i]! * 20)},${Math.round(p[i + 1]! * 20)}`;
  return parseGpkgLines(geom)
    .filter((p) => p.length >= 6)
    .map((p) => [key(p, 0), key(p, p.length - 3)]);
}

function lengthOf(geom: Uint8Array): number {
  let l = 0;
  for (const p of parseGpkgLines(geom)) for (let i = 3; i < p.length; i += 3) l += Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
  return l;
}

/** Selects the national roads from the extracted swissTLM3D GeoPackage (a few seconds for the whole country), with the rings of the roundabouts in their place (../road-rows.ts). `graph`: as the route graph needs the lines at a ring. */
export function selectNationalRoads(gpkg: string, opts: { widths?: ReadonlyMap<string, RoadWidth>; graph?: boolean } = {}): NationalRoads {
  const db = new DatabaseSync(gpkg, { readOnly: true });
  try {
    // the columns this release has (an older or a test GeoPackage may lack some)
    const have = new Set((db.prepare(`PRAGMA table_info(${ROADS_TABLE})`).all() as { name: string }[]).map((c) => c.name));
    const cols = COLUMNS.filter((c) => have.has(c))
      .map((c) => `"${c}"`)
      .join(', ');
    const main = db.prepare(`SELECT ${cols}, geom FROM ${ROADS_TABLE} WHERE verkehrsbedeutung IN (${quote(NATIONAL_IMPORTANCE)}) OR objektart IN (${quote(NATIONAL_CLASSES)}) ORDER BY ${have.has('uuid') ? 'uuid' : 'rowid'}`).all() as Record<string, unknown>[];
    // degree of every end point in the main network
    const degree = new Map<string, number>();
    for (const r of main) if (r.geom instanceof Uint8Array) for (const ends of endKeys(r.geom)) for (const k of ends) degree.set(k, (degree.get(k) ?? 0) + 1);
    const connectors: Record<string, unknown>[] = [];
    const candidates = db.prepare(`SELECT ${cols}, geom FROM ${ROADS_TABLE} WHERE objektart IN (${quote(CONNECTOR_CLASSES)}) AND NOT (verkehrsbedeutung IN (${quote(NATIONAL_IMPORTANCE)})) ORDER BY ${have.has('uuid') ? 'uuid' : 'rowid'}`);
    for (const r of candidates.iterate() as Iterable<Record<string, unknown>>) {
      if (!(r.geom instanceof Uint8Array)) continue;
      const touches = endKeys(r.geom).some(([a, b]) => degree.get(a) === 1 || degree.get(b) === 1);
      if (touches && lengthOf(r.geom) < CONNECTOR_MAX) connectors.push(r);
    }
    const moved = movedRows(gpkg, main, opts);
    return { rows: [...moved, ...movedRows(gpkg, connectors, opts)], main: moved.length };
  } finally {
    db.close();
  }
}

/** The rows of `tlm_strassen_strasse` (COLUMNS and `geom`) within `reach` m of the ends of lines (flat E, N, H): the roads they meet, selected or not. */
export function rowsAtEnds(gpkg: string, lines: readonly (readonly number[])[], reach: number): Record<string, unknown>[] {
  const db = new DatabaseSync(gpkg, { readOnly: true });
  try {
    const have = new Set((db.prepare(`PRAGMA table_info(${ROADS_TABLE})`).all() as { name: string }[]).map((c) => c.name));
    const cols = COLUMNS.filter((c) => have.has(c))
      .map((c) => `t."${c}"`)
      .join(', ');
    const at = db.prepare(`SELECT r.id AS row, ${cols}, t.geom FROM ${ROADS_TABLE} t JOIN rtree_${ROADS_TABLE}_geom r ON t.rowid = r.id WHERE r.minx <= ? AND r.maxx >= ? AND r.miny <= ? AND r.maxy >= ?`);
    const out = new Map<unknown, Record<string, unknown>>();
    for (const p of lines) for (const i of [0, p.length - 3]) for (const r of at.all(p[i]! + reach, p[i]! - reach, p[i + 1]! + reach, p[i + 1]! - reach) as Record<string, unknown>[]) out.set(r.row, r);
    return movedRows(gpkg, [...out.values()]);
  } finally {
    db.close();
  }
}

/** The bounding box of a row's geometry (LV95), or undefined without one. */
export function rowBox(r: Record<string, unknown>): { minE: number; minN: number; maxE: number; maxN: number } | undefined {
  if (!(r.geom instanceof Uint8Array)) return undefined;
  const b = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
  for (const p of parseGpkgLines(r.geom))
    for (let i = 0; i + 1 < p.length; i += 3) {
      b.minE = Math.min(b.minE, p[i]!);
      b.maxE = Math.max(b.maxE, p[i]!);
      b.minN = Math.min(b.minN, p[i + 1]!);
      b.maxN = Math.max(b.maxN, p[i + 1]!);
    }
  return Number.isFinite(b.minE) ? b : undefined;
}

/** The 1 km cells (keys "e,n" in km, as region.ts) within `margin` m of a selected line's segments. */
export function roadCells(rows: readonly Record<string, unknown>[], margin: number): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    if (!(r.geom instanceof Uint8Array)) continue;
    for (const p of parseGpkgLines(r.geom))
      for (let i = 3; i < p.length; i += 3) {
        const [ae, an, be, bn] = [p[i - 3]!, p[i - 2]!, p[i]!, p[i + 1]!];
        for (let e = Math.floor((Math.min(ae, be) - margin) / 1000); e <= Math.floor((Math.max(ae, be) + margin) / 1000); e++)
          for (let n = Math.floor((Math.min(an, bn) - margin) / 1000); n <= Math.floor((Math.max(an, bn) + margin) / 1000); n++) out.add(`${e},${n}`);
      }
  }
  return [...out];
}
