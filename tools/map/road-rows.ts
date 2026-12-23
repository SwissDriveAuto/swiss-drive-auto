/**
 * Reads the road table of a swissTLM3D GeoPackage as the build uses it: the
 * rings of roundabouts lie in the middle of their road (road-rings.ts), and
 * the roads that meet them end there. Everything that reads roads for a
 * package reads them here, so the road network, the map, the route graph, the
 * addresses and the ground layer have the same lines. The survey and the
 * matching with OpenStreetMap read the lines as they are.
 */
import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pad, pointsBox, rectsOverlap, type Rect } from '../lib/geometry.ts';
import type { RoadWidth } from '../survey/format.ts';
import { geometryBlob } from '../osm-import/package.ts';
import { featuresInRect, parseGpkgLines, type Polyline3 } from './geopackage.ts';
import { editedRows, editsInUse, isNewRoad, lineId, type RoadEdits } from './newer-roads.ts';
import { changedLine, closedRings, joinChanges, moveRing, ringBox, type LineChange, type Piece, type RingLine } from './road-rings.ts';
import { classifyRoad, ROAD_COLUMNS, ROADS_TABLE, roadsOf, TUNNEL_COLUMNS, type ClassifyOptions, type RoadAttributes, type RoadsRead } from './roads.ts';

/** Raise it when the lines of roundabouts come out differently: it is part of the keys of the jobs that read roads (world/build.ts). */
export const RINGS_VERSION = 3;

type Row = Record<string, unknown>;
type Widths = ReadonlyMap<string, RoadWidth>;

/** The rings are looked up in squares of this size, m. */
const CELL = 500;
const NOWHERE: Rect = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
/** A ring moves by less than this, m: how far beside a rectangle one can lie that moves into it. */
const REACH = 15;

/** The roads of OpenStreetMap (named by their way): their ring is the middle of the road already. */
const isOpen = (uuid: string): boolean => /^w\d/.test(uuid) || isNewRoad(uuid);

/** The rows of the road table, with the newer roads of OpenStreetMap that the build uses. */
const tableRows = (gpkg: string, columns: readonly string[], rect: Rect, edits: RoadEdits | undefined, optional = false): Row[] => editedRows(featuresInRect(gpkg, ROADS_TABLE, columns, rect, 'geom', { optional }), edits, columns, rect);

function ringLineOf(row: Row, widths?: Widths): RingLine | undefined {
  if (typeof row.uuid !== 'string' || !(row.geom instanceof Uint8Array)) return undefined;
  const [points, ...more] = parseGpkgLines(row.geom);
  if (!points || points.length < 6 || more.length) return undefined;
  const c = classifyRoad(row as unknown as RoadAttributes, { tunnels: true, ...(widths ? { widths } : {}) });
  return { id: lineId(row.uuid, points), points, width: typeof c === 'string' ? 0 : c.width };
}

/** The squares that a rectangle meets. */
function* squares(r: Rect): Generator<string> {
  for (let x = Math.floor(r.minE / CELL); x <= Math.floor(r.maxE / CELL); x++) for (let y = Math.floor(r.minN / CELL); y <= Math.floor(r.maxN / CELL); y++) yield `${x},${y}`;
}

/** The columns of the road table that say what a road is; none where it cannot have roundabouts (a test file, for example). */
function ringColumns(db: DatabaseSync): string[] {
  const have = new Set((db.prepare(`PRAGMA table_info(${ROADS_TABLE})`).all() as { name: string }[]).map((c) => c.name));
  const known = have.has('kreisel') && have.has('uuid') && !!db.prepare('SELECT name FROM sqlite_master WHERE name = ?').get(`rtree_${ROADS_TABLE}_geom`);
  return known ? ['uuid', ...ROAD_COLUMNS].filter((c) => have.has(c)) : [];
}

class MovedRings {
  private readonly gpkg: string;
  private readonly widths: Widths | undefined;
  private readonly edits: RoadEdits | undefined;
  /** The columns that say what a road is, as far as the table has them. */
  private readonly columns: readonly string[];
  /** The closed rings by the squares that hold a line that moves with them; one goes when its changes are known. */
  private readonly rings = new Map<string, Set<Piece[]>>();
  /** By `lineId`. */
  private readonly changes = new Map<string, LineChange>();

  constructor(gpkg: string, widths?: Widths, edits?: RoadEdits) {
    this.gpkg = gpkg;
    this.edits = edits;
    this.widths = widths;
    const db = new DatabaseSync(gpkg, { readOnly: true });
    try {
      this.columns = ringColumns(db);
      if (!this.columns.length) return;
      // (the whole table, some seconds for the country: the index does not know the roundabouts, and asking it square by square takes longer)
      const rows = db.prepare(`SELECT ${this.columns.join(', ')}, geom FROM ${ROADS_TABLE} WHERE kreisel = 'Wahr'`).all() as Row[];
      const lines = editedRows(rows, edits && { ...edits, roads: [] }, this.columns, NOWHERE).flatMap((row) => (isOpen(String(row.uuid)) ? [] : (ringLineOf(row, widths) ?? []))).filter((l) => l.width > 0);
      for (const ring of closedRings(lines)) for (const k of squares(ringBox(ring))) (this.rings.get(k) ?? this.rings.set(k, new Set()).get(k)!).add(ring);
    } finally {
      db.close();
    }
  }

  /** Finds what moves with the rings near a rectangle. */
  private load(r: Rect): void {
    for (const k of squares(r))
      for (const ring of this.rings.get(k) ?? []) {
        const box = ringBox(ring);
        for (const q of squares(box)) this.rings.get(q)!.delete(ring);
        const around = tableRows(this.gpkg, this.columns, box, this.edits);
        const rings = new Set<string>();
        const lines: RingLine[] = [];
        for (const row of around) {
          const line = ringLineOf(row, this.widths);
          if (!line) continue;
          lines.push(line);
          if (row.kreisel === 'Wahr') rings.add(line.id);
        }
        lines.sort((a, b) => (a.id < b.id ? -1 : 1));
        for (const [line, change] of moveRing(ring, lines, (l) => rings.has(l))) this.changes.set(line, joinChanges(this.changes.get(line), change));
      }
  }

  /** The rows with their lines as the build uses them, without those that have none left. */
  apply(rows: readonly Row[]): Row[] {
    if (!this.rings.size) return [...rows];
    return rows.flatMap((row) => {
      if (typeof row.uuid !== 'string' || !(row.geom instanceof Uint8Array)) return [row];
      const lines = parseGpkgLines(row.geom);
      for (const p of lines) for (const i of [0, p.length - 3]) if (p.length) this.load({ minE: p[i]!, maxE: p[i]!, minN: p[i + 1]!, maxN: p[i + 1]! });
      const change = lines.length === 1 && lines[0]!.length ? this.changes.get(lineId(row.uuid, lines[0]!)) : undefined;
      if (!change) return [row];
      const line = changedLine(lines[0]!, change);
      return line ? [{ ...row, geom: geometryBlob({ values: {}, line })!.blob }] : [];
    });
  }

  /** The rows whose lines, as the build uses them, may meet a rectangle. */
  read(columns: readonly string[], rect: Rect, optional: boolean): Row[] {
    const rows = tableRows(this.gpkg, columns, rect, this.edits, optional);
    if (!this.rings.size) return rows;
    const out = this.apply(rows);
    // the lines beside the rectangle that move into it
    this.load(pad(rect, REACH));
    if (!this.changes.size) return out;
    const idOf = (r: Row): string | undefined => {
      const [points] = typeof r.uuid === 'string' && r.geom instanceof Uint8Array ? parseGpkgLines(r.geom) : [];
      return points?.length ? lineId(r.uuid as string, points) : undefined;
    };
    const read = new Set(rows.map(idOf));
    const more = tableRows(this.gpkg, columns, pad(rect, REACH), this.edits, optional).filter((r) => {
      const id = idOf(r);
      return id !== undefined && !read.has(id) && this.changes.has(id);
    });
    return [...out, ...this.apply(more).filter((r) => rectsOverlap(pointsBox(parseGpkgLines(r.geom as Uint8Array)[0]!), rect))];
  }
}

/** By the file, the widths and the newer roads. */
const cache = new Map<string, { widths: Widths | undefined; edits: RoadEdits | undefined; rings: MovedRings }[]>();

function ringsOf(gpkg: string, widths?: Widths): MovedRings {
  // (a file can be written again under the same name, by a test)
  const { size, mtimeMs, ino } = statSync(gpkg);
  const key = `${gpkg}:${size}:${mtimeMs}:${ino}`;
  const list = cache.get(key) ?? cache.set(key, []).get(key)!;
  const edits = editsInUse(gpkg);
  let known = list.find((x) => x.widths === widths && x.edits === edits);
  if (!known) list.push((known = { widths, edits, rings: new MovedRings(gpkg, widths, edits) }));
  return known.rings;
}

/** `featuresInRect` for the road table, with the rings of the roundabouts in their place. `widths`: those measured in the survey, if the build has them. */
export function roadRowsInRect(gpkg: string, columns: readonly string[], rect: Rect, { widths, optional = false }: { widths?: Widths; optional?: boolean } = {}): Row[] {
  const hasId = columns.includes('uuid');
  const rows = ringsOf(gpkg, widths).read(hasId ? columns : [...columns, 'uuid'], rect, optional);
  return hasId ? rows : rows.map(({ uuid: _, ...row }) => row);
}

/** Whether a GeoPackage has roundabouts of swissTLM3D: an OpenStreetMap import has some only where it joins the two at the border. */
export function hasMovedRings(gpkg: string): boolean {
  const db = new DatabaseSync(gpkg, { readOnly: true });
  try {
    return !!ringColumns(db).length && !!db.prepare(`SELECT 1 FROM ${ROADS_TABLE} WHERE kreisel = 'Wahr' AND uuid NOT GLOB 'w[0-9]*' LIMIT 1`).get();
  } finally {
    db.close();
  }
}

/** The same for rows that are read already (with `uuid` and `geom`). */
export const movedRows = (gpkg: string, rows: readonly Row[], widths?: Widths): Row[] => ringsOf(gpkg, widths).apply(rows);


/** The road and path lines of a swissTLM3D GeoPackage whose bounding box meets `rect`. Names are read only for tunnels (`tunnels: true`). */
export function readRoads(gpkg: string, rect: Rect, opts: ClassifyOptions = {}): RoadsRead {
  const columns = [...(opts.tunnels ? TUNNEL_COLUMNS : ROAD_COLUMNS), ...(opts.widths || opts.lanes ? ['uuid'] : [])];
  return roadsOf(roadRowsInRect(gpkg, columns, rect, { ...(opts.widths ? { widths: opts.widths } : {}), optional: !!opts.tunnels }), opts);
}
