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
import { featuresInRect, parseGpkgLines } from './geopackage.ts';
import { changedLine, closedRings, joinChanges, moveRing, ringBox, type LineChange, type RingLine } from './road-rings.ts';
import { classifyRoad, ROAD_COLUMNS, ROADS_TABLE, roadsOf, TUNNEL_COLUMNS, type ClassifyOptions, type RoadAttributes, type RoadsRead } from './roads.ts';

/** Raise it when the lines of roundabouts come out differently: it is part of the keys of the jobs that read roads (world/build.ts). */
export const RINGS_VERSION = 1;

type Row = Record<string, unknown>;
type Widths = ReadonlyMap<string, RoadWidth>;

/** The rings are looked up in squares of this size, m. */
const CELL = 2000;
/** A line can end this far from a ring that changes it (within the ring road), m; a ring moves by less. */
const REACH = 15;
/** A roundabout is at most this large, m: how far its lines are looked for. */
const LARGEST = 400;

/** The roads of an OpenStreetMap import (named by their way): their ring is the middle of the road already. */
const isOpen = (uuid: string): boolean => /^w\d/.test(uuid);

function ringLineOf(row: Row, widths?: Widths): RingLine | undefined {
  if (typeof row.uuid !== 'string' || !(row.geom instanceof Uint8Array)) return undefined;
  const [points, ...more] = parseGpkgLines(row.geom);
  if (!points || points.length < 6 || more.length) return undefined;
  const c = classifyRoad(row as unknown as RoadAttributes, { tunnels: true, ...(widths ? { widths } : {}) });
  return { id: row.uuid, points, width: typeof c === 'string' ? 0 : c.width };
}

class MovedRings {
  private readonly gpkg: string;
  private readonly widths: Widths | undefined;
  /** The columns of the table that say what a road is; none for a table without roundabouts. */
  private readonly columns: readonly string[];
  private readonly cells = new Set<string>();
  private readonly rings = new Set<string>();
  readonly changes = new Map<string, LineChange>();

  constructor(gpkg: string, widths?: Widths) {
    this.gpkg = gpkg;
    this.widths = widths;
    const db = new DatabaseSync(gpkg, { readOnly: true });
    try {
      const have = new Set((db.prepare(`PRAGMA table_info(${ROADS_TABLE})`).all() as { name: string }[]).map((c) => c.name));
      const known = have.has('kreisel') && have.has('uuid') && !!db.prepare('SELECT name FROM sqlite_master WHERE name = ?').get(`rtree_${ROADS_TABLE}_geom`);
      this.columns = known ? ['uuid', ...ROAD_COLUMNS].filter((c) => have.has(c)) : [];
    } finally {
      db.close();
    }
  }

  private ringRows(r: Rect): Row[] {
    const db = new DatabaseSync(this.gpkg, { readOnly: true });
    try {
      return db
        .prepare(`SELECT ${this.columns.map((c) => `t.${c}`).join(', ')}, t.geom FROM ${ROADS_TABLE} t JOIN rtree_${ROADS_TABLE}_geom r ON t.rowid = r.id WHERE r.minx <= ? AND r.maxx >= ? AND r.miny <= ? AND r.maxy >= ? AND t.kreisel = 'Wahr'`)
        .all(r.maxE, r.minE, r.maxN, r.minN) as Row[];
    } finally {
      db.close();
    }
  }

  private linesOf(rows: readonly Row[]): RingLine[] {
    return rows.flatMap((row) => (isOpen(String(row.uuid)) ? [] : (ringLineOf(row, this.widths) ?? []))).filter((l) => l.width > 0);
  }

  /** Finds the rings near a place, and what moves with them. */
  private load(x: number, y: number): void {
    const id = `${x},${y}`;
    if (this.cells.has(id)) return;
    this.cells.add(id);
    const cell = pad({ minE: x * CELL, minN: y * CELL, maxE: (x + 1) * CELL, maxN: (y + 1) * CELL }, REACH);
    const here = this.linesOf(this.ringRows(cell));
    if (!here.length) return;
    // (whole: a ring over the edge of the square has its other lines outside)
    const all = here.every((l) => inside(pad(pointsBox(l.points), 1), cell)) ? here : this.linesOf(this.ringRows(pad(cell, LARGEST)));
    for (const ring of closedRings(all)) {
      const name = ring.map((p) => p.line.id).sort().join();
      if (this.rings.has(name) || !ring.some((p) => rectsOverlap(pointsBox(p.line.points), cell))) continue;
      this.rings.add(name);
      const around = featuresInRect(this.gpkg, ROADS_TABLE, this.columns, ringBox(ring));
      const rings = new Set(around.flatMap((r) => (r.kreisel === 'Wahr' ? [String(r.uuid)] : [])));
      const lines = around.flatMap((r) => ringLineOf(r, this.widths) ?? []).sort((a, b) => (a.id < b.id ? -1 : 1));
      for (const [line, change] of moveRing(ring, lines, (l) => rings.has(l))) this.changes.set(line, joinChanges(this.changes.get(line), change));
    }
  }

  private loadAround(r: Rect): void {
    for (let x = Math.floor(r.minE / CELL); x <= Math.floor(r.maxE / CELL); x++) for (let y = Math.floor(r.minN / CELL); y <= Math.floor(r.maxN / CELL); y++) this.load(x, y);
  }

  /** The rows with their lines as the build uses them, without those that have none left. */
  apply(rows: readonly Row[]): Row[] {
    if (!this.columns.length) return [...rows];
    return rows.flatMap((row) => {
      if (typeof row.uuid !== 'string' || !(row.geom instanceof Uint8Array)) return [row];
      const lines = parseGpkgLines(row.geom);
      for (const p of lines) for (const i of [0, p.length - 3]) if (p.length) this.load(Math.floor(p[i]! / CELL), Math.floor(p[i + 1]! / CELL));
      const change = this.changes.get(row.uuid);
      if (!change || lines.length !== 1) return [row];
      const line = changedLine(lines[0]!, change);
      return line ? [{ ...row, geom: geometryBlob({ values: {}, line })!.blob }] : [];
    });
  }

  /** The rows whose lines, as the build uses them, may meet a rectangle. */
  read(columns: readonly string[], rect: Rect, optional: boolean): Row[] {
    const rows = featuresInRect(this.gpkg, ROADS_TABLE, columns, rect, 'geom', { optional });
    if (!this.columns.length) return rows;
    const out = this.apply(rows);
    // the rings beside the rectangle that move into it
    this.loadAround(pad(rect, REACH));
    if (!this.changes.size) return out;
    const read = new Set(rows.map((r) => r.uuid));
    const more = featuresInRect(this.gpkg, ROADS_TABLE, columns, pad(rect, REACH), 'geom', { optional }).filter((r) => !read.has(r.uuid) && this.changes.has(r.uuid as string));
    return [...out, ...this.apply(more).filter((r) => rectsOverlap(pointsBox(parseGpkgLines(r.geom as Uint8Array)[0]!), rect))];
  }
}

const inside = (a: Rect, b: Rect): boolean => a.minE >= b.minE && a.maxE <= b.maxE && a.minN >= b.minN && a.maxN <= b.maxN;

/** By the file, and the widths. */
const cache = new Map<string, { widths: Widths | undefined; rings: MovedRings }[]>();

function ringsOf(gpkg: string, widths?: Widths): MovedRings {
  // (a file can be written again under the same name, by a test)
  const { size, mtimeMs, ino } = statSync(gpkg);
  const key = `${gpkg}:${size}:${mtimeMs}:${ino}`;
  const list = cache.get(key) ?? cache.set(key, []).get(key)!;
  let known = list.find((x) => x.widths === widths);
  if (!known) list.push((known = { widths, rings: new MovedRings(gpkg, widths) }));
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
    const have = new Set((db.prepare(`PRAGMA table_info(${ROADS_TABLE})`).all() as { name: string }[]).map((c) => c.name));
    return have.has('kreisel') && have.has('uuid') && !!db.prepare(`SELECT 1 FROM ${ROADS_TABLE} WHERE kreisel = 'Wahr' AND uuid NOT GLOB 'w[0-9]*' LIMIT 1`).get();
  } finally {
    db.close();
  }
}

/** The same for rows that are read already (with `uuid` and `geom`). */
export const movedRows = (gpkg: string, rows: readonly Row[], widths?: Widths): Row[] => ringsOf(gpkg, widths).apply(rows);


/** The road and path lines of a swissTLM3D GeoPackage whose bounding box meets `rect`. Names are read only for tunnels (`tunnels: true`). */
export function readRoads(gpkg: string, rect: Rect, opts: ClassifyOptions = {}): RoadsRead {
  const columns = [...(opts.tunnels ? TUNNEL_COLUMNS : ROAD_COLUMNS), ...(opts.widths ? ['uuid'] : [])];
  return roadsOf(roadRowsInRect(gpkg, columns, rect, { ...(opts.widths ? { widths: opts.widths } : {}), optional: !!opts.tunnels }), opts);
}
