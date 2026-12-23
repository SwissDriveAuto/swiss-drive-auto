/**
 * The roads that a build takes from OpenStreetMap where swissTLM3D is out of
 * date (tools/osm-additions/replace.ts writes them into the additions file):
 * some lines of the road table go, others come.
 */
import { DatabaseSync } from 'node:sqlite';
import { rectsOverlap, type Rect } from '../lib/geometry.ts';
import { featuresInRect, parseGpkgLines, type Polyline3 } from './geopackage.ts';
import { endKeys } from './road-rings.ts';

type Row = Record<string, unknown>;

/** The new roads of an additions file, with the columns of the road table; and the lines that they replace, by `lineId`. */
export const NEW_ROADS_TABLE = 'road_new';
export const OLD_ROADS_TABLE = 'road_old';
/** The columns of the road table that a new road has: all that a build reads. */
export const NEW_ROAD_COLUMNS = ['uuid', 'objektart', 'belagsart', 'kunstbaute', 'richtungsgetrennt', 'kreisel', 'befahrbarkeit', 'verkehrsbeschraenkung', 'verkehrsbedeutung', 'strassenname', 'name', 'nummer'] as const;

/** The name of a new road: its way of OpenStreetMap, and how far along it the piece begins, dm. (`w` and the way are the roads of an import, whose heights are made in another way.) */
export const newRoadId = (way: number, at: number): string => `osm${way}-${at}`;
export const isNewRoad = (uuid: string): boolean => /^osm\d/.test(uuid);

export interface RoadEdits {
  old: ReadonlySet<string>;
  roads: readonly { row: Row; box: Rect }[];
}

/** A line by its id and its ends: a package joined at the border has several pieces of one line, each with the id of the line. */
export const lineId = (uuid: string, points: Polyline3): string => [uuid, ...endKeys(points)].join(' ');

const idOf = (row: Row): string | undefined => {
  const [points] = typeof row.uuid === 'string' && row.geom instanceof Uint8Array ? parseGpkgLines(row.geom) : [];
  return points?.length ? lineId(row.uuid as string, points) : undefined;
};

/** The rows of the road table in a rectangle (with `uuid` and `geom`) as they are after the edits. */
export function editedRows(rows: readonly Row[], edits: RoadEdits | undefined, columns: readonly string[], rect: Rect): Row[] {
  if (!edits) return [...rows];
  const names = new Set([...edits.old].map((id) => id.split(' ')[0]!));
  return [
    ...rows.filter((r) => !names.has(r.uuid as string) || !edits.old.has(idOf(r)!)),
    ...edits.roads.filter((x) => rectsOverlap(x.box, rect)).map(({ row }) => ({ ...Object.fromEntries(columns.map((c) => [c, row[c] ?? null])), geom: row.geom })),
  ];
}

const EVERYWHERE: Rect = { minE: -1e9, minN: -1e9, maxE: 1e9, maxN: 1e9 };

export function boxOf(points: Polyline3): Rect {
  const r = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
  for (let i = 0; i < points.length; i += 3) {
    r.minE = Math.min(r.minE, points[i]!);
    r.maxE = Math.max(r.maxE, points[i]!);
    r.minN = Math.min(r.minN, points[i + 1]!);
    r.maxN = Math.max(r.maxN, points[i + 1]!);
  }
  return r;
}

/** The edits of the additions files of one or more blocks: a road near an edge is in both. */
export function readRoadEdits(files: readonly string[]): RoadEdits | undefined {
  const old = new Set<string>();
  const roads = new Map<string, { row: Row; box: Rect }>();
  for (const file of files) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      for (const r of db.prepare(`SELECT line FROM ${OLD_ROADS_TABLE}`).all() as { line: string }[]) old.add(r.line);
    } finally {
      db.close();
    }
    for (const row of featuresInRect(file, NEW_ROADS_TABLE, NEW_ROAD_COLUMNS, EVERYWHERE)) roads.set(idOf(row)!, { row, box: boxOf(parseGpkgLines(row.geom as Uint8Array)[0]!) });
  }
  return old.size || roads.size ? { old, roads: [...roads].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, x]) => x) } : undefined;
}

/** What the build reads from a road table instead of what is in it, by the GeoPackage: one build reads one package. */
const inUse = new Map<string, { files: string; edits: RoadEdits | undefined }>();

/** From now on the road table of `gpkg` is read with the newer roads of these additions files; with none, as it is. */
export function useNewerRoads(gpkg: string, files: readonly string[]): void {
  const key = files.join('\n');
  if ((inUse.get(gpkg)?.files ?? '') !== key) inUse.set(gpkg, { files: key, edits: readRoadEdits(files) });
}

export const editsInUse = (gpkg: string): RoadEdits | undefined => inUse.get(gpkg)?.edits;
