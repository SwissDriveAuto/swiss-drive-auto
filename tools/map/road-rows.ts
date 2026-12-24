/**
 * Reads the road table of a swissTLM3D GeoPackage as the build uses it: the
 * rings of roundabouts lie in the middle of their road (road-rings.ts), and
 * the roads that meet them end there; roads that are not open yet are left
 * out. Everything that reads roads for a package reads them here, so the road
 * network, the map, the route graph, the addresses and the ground layer have
 * the same lines. The survey and the
 * matching with OpenStreetMap read the lines as they are.
 */
import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pad, pointsBox, rectsOverlap, type Rect } from '../lib/geometry.ts';
import type { RoadWidth } from '../survey/format.ts';
import { geometryBlob } from '../osm-import/package.ts';
import { featuresInRect, parseGpkgLines, type Polyline3 } from './geopackage.ts';
import { editedRows, editsInUse, lineId, type RoadEdits } from './newer-roads.ts';
import { changedLine, closedRings, joinChanges, moveRing, ringBox, type LineChange, type Piece, type RingLine } from './road-rings.ts';
import { SHIFT_REACH } from './road-shift.ts';
import { centreStreets } from './street-shift.ts';
import { classifyNavRoad, type NavRoadAttributes } from './world/nav-class.ts';
import { classifyRoad, ROAD_COLUMNS, ROADS_TABLE, roadsOf, sourceOf, TUNNEL_COLUMNS, type ClassifyOptions, type RoadAttributes, type RoadsRead } from './roads.ts';

/** Raise it when the lines of roundabouts come out differently: it is part of the keys of the jobs that read roads (world/build.ts). */
export const RINGS_VERSION = 4;

type Row = Record<string, unknown>;
type Widths = ReadonlyMap<string, RoadWidth>;

/** The column with the day a road is to open. */
const OPENING_DAY = 'eroeffnungsdatum';

/** The rings are looked up in squares of this size, m. */
const CELL = 500;
const NOWHERE: Rect = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };

/** The rows of the road table that are open, with the newer roads of OpenStreetMap that the build uses. */
const tableRows = (gpkg: string, columns: readonly string[], rect: Rect, edits: RoadEdits | undefined, optional = false): Row[] => editedRows(openRows(gpkg, featuresInRect(gpkg, ROADS_TABLE, columns, rect, 'geom', { optional })), edits, columns, rect);

/** By `fileKey`. */
const plannedIn = new Map<string, ReadonlyMap<string, Rect>>();

/** A file as it is now (it can be written again under the same name, by a test). */
function fileKey(gpkg: string): string {
  const { size, mtimeMs, ino } = statSync(gpkg);
  return `${gpkg}:${size}:${mtimeMs}:${ino}`;
}

/** The roads that are planned or under construction, by `uuid`, with their bounds: swissTLM3D has them years ahead, with the day they are to open (`eroeffnungsdatum`). A road in use has none. */
function planned(gpkg: string): ReadonlyMap<string, Rect> {
  const key = fileKey(gpkg);
  const known = plannedIn.get(key);
  if (known) return known;
  const out = new Map<string, Rect>();
  const db = new DatabaseSync(gpkg, { readOnly: true });
  try {
    const have = new Set((db.prepare(`PRAGMA table_info(${ROADS_TABLE})`).all() as { name: string }[]).map((c) => c.name));
    if (have.has('uuid') && have.has(OPENING_DAY)) for (const r of db.prepare(`SELECT uuid, geom FROM ${ROADS_TABLE} WHERE ${OPENING_DAY} <> ''`).all() as Row[]) if (typeof r.uuid === 'string' && r.geom instanceof Uint8Array) out.set(r.uuid, pointsBox(parseGpkgLines(r.geom).flat()));
  } finally {
    db.close();
  }
  plannedIn.set(key, out);
  return out;
}

/** The planned roads (`uuid`) that meet a rectangle: part of the keys of the jobs that read roads there. */
export const plannedRoads = (gpkg: string, rect: Rect): string[] => [...planned(gpkg)].filter(([, box]) => rectsOverlap(box, rect)).map(([id]) => id).sort();

/** The rows without the planned roads. */
function openRows(gpkg: string, rows: Row[]): Row[] {
  const not = planned(gpkg);
  return not.size ? rows.filter((r) => typeof r.uuid !== 'string' || !not.has(r.uuid)) : rows;
}

function ringLineOf(row: Row, widths?: Widths): RingLine | undefined {
  if (typeof row.uuid !== 'string' || !(row.geom instanceof Uint8Array)) return undefined;
  const [points, ...more] = parseGpkgLines(row.geom);
  if (!points || points.length < 6 || more.length) return undefined;
  const c = classifyRoad(row as unknown as RoadAttributes, { tunnels: true, ...(widths ? { widths } : {}) });
  const nav = classifyNavRoad(row as unknown as NavRoadAttributes);
  return { id: lineId(row.uuid, points), points, width: typeof c === 'string' ? 0 : c.width, flags: nav?.flags ?? 0 };
}

/** The squares that a rectangle meets. */
function* squares(r: Rect): Generator<string> {
  for (let x = Math.floor(r.minE / CELL); x <= Math.floor(r.maxE / CELL); x++) for (let y = Math.floor(r.minN / CELL); y <= Math.floor(r.maxN / CELL); y++) yield `${x},${y}`;
}

/** The columns of the road table that say what a road is; none where it cannot have roundabouts (a test file, for example). */
function ringColumns(db: DatabaseSync): string[] {
  const have = new Set((db.prepare(`PRAGMA table_info(${ROADS_TABLE})`).all() as { name: string }[]).map((c) => c.name));
  const known = have.has('kreisel') && have.has('uuid') && !!db.prepare('SELECT name FROM sqlite_master WHERE name = ?').get(`rtree_${ROADS_TABLE}_geom`);
  return known ? ['uuid', ...ROAD_COLUMNS, 'befahrbarkeit', 'verkehrsbeschraenkung'].filter((c) => have.has(c)) : [];
}

/**
 * How far from a ring a line can change: its new end lies on the moved ring,
 * and the line turns there over at most twice the way that its end moved.
 */
const zoneOf = (ring: readonly Piece[]): Rect => {
  const box = ringBox(ring);
  return pad(box, 2 * Math.hypot(box.maxE - box.minE, box.maxN - box.minN) + 1);
};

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
  /** Where the changed lines are now, and a point of each in the table; and the squares they lie in. */
  private readonly places = new Map<string, { box: Rect; from: Rect }>();
  private readonly placesAt = new Map<string, Set<string>>();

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
      // (the ring of a road of OpenStreetMap is the middle of the road already)
      const lines = editedRows(openRows(gpkg, rows), edits && { ...edits, roads: [] }, this.columns, NOWHERE).flatMap((row) => (sourceOf(row.uuid).osm ? [] : (ringLineOf(row, widths) ?? []))).filter((l) => l.width > 0);
      for (const ring of closedRings(lines)) for (const k of squares(zoneOf(ring))) (this.rings.get(k) ?? this.rings.set(k, new Set()).get(k)!).add(ring);
    } finally {
      db.close();
    }
  }

  /** Finds what moves with the rings near a rectangle. */
  private load(r: Rect): void {
    for (const k of squares(r))
      for (const ring of this.rings.get(k) ?? []) {
        const box = ringBox(ring);
        for (const q of squares(zoneOf(ring))) this.rings.get(q)!.delete(ring);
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
        const pointsOf = new Map(lines.map((l) => [l.id, l.points]));
        for (const [id, change] of moveRing(ring, lines, (l) => rings.has(l))) {
          const joined = joinChanges(this.changes.get(id), change);
          this.changes.set(id, joined);
          const points = pointsOf.get(id)!;
          const now = [false, true].flatMap((graph) => changedLine(points, joined, graph) ?? []);
          if (!now.length) continue;
          const place = { box: pointsBox(now), from: { minE: points[0]!, maxE: points[0]!, minN: points[1]!, maxN: points[1]! } };
          this.places.set(id, place);
          for (const q of squares(place.box)) (this.placesAt.get(q) ?? this.placesAt.set(q, new Set()).get(q)!).add(id);
        }
      }
  }

  /** The rows with their lines as the build uses them, without those that have none left. */
  apply(rows: readonly Row[], graph = false): Row[] {
    if (!this.rings.size) return [...rows];
    return rows.flatMap((row) => {
      if (typeof row.uuid !== 'string' || !(row.geom instanceof Uint8Array)) return [row];
      const lines = parseGpkgLines(row.geom);
      for (const p of lines) for (const i of [0, p.length - 3]) if (p.length) this.load({ minE: p[i]!, maxE: p[i]!, minN: p[i + 1]!, maxN: p[i + 1]! });
      const change = lines.length === 1 && lines[0]!.length ? this.changes.get(lineId(row.uuid, lines[0]!)) : undefined;
      if (!change) return [row];
      const line = changedLine(lines[0]!, change, graph);
      return line ? [{ ...row, ...(change.width ? { ring_width: change.width } : {}), geom: geometryBlob({ values: {}, line })!.blob }] : [];
    });
  }

  /** The rows whose lines, as the build uses them, may meet a rectangle. */
  read(columns: readonly string[], rect: Rect, optional: boolean, graph: boolean): Row[] {
    const rows = tableRows(this.gpkg, columns, rect, this.edits, optional);
    if (!this.rings.size) return rows;
    const out = this.apply(rows, graph);
    // the lines beside the rectangle that move into it
    this.load(rect);
    const idOf = (r: Row): string | undefined => {
      const [points] = typeof r.uuid === 'string' && r.geom instanceof Uint8Array ? parseGpkgLines(r.geom) : [];
      return points?.length ? lineId(r.uuid as string, points) : undefined;
    };
    const near = new Set([...squares(rect)].flatMap((k) => [...(this.placesAt.get(k) ?? [])]));
    if (!near.size) return out;
    for (const r of rows) near.delete(idOf(r)!);
    const more = [...near]
      .filter((id) => rectsOverlap(this.places.get(id)!.box, rect))
      .sort()
      .flatMap((id) => tableRows(this.gpkg, columns, this.places.get(id)!.from, this.edits, optional).filter((r) => idOf(r) === id));
    return [...out, ...this.apply(more, graph).filter((r) => rectsOverlap(pointsBox(parseGpkgLines(r.geom as Uint8Array)[0]!), rect))];
  }
}

/** By the file, the widths and the newer roads. */
const cache = new Map<string, { widths: Widths | undefined; edits: RoadEdits | undefined; rings: MovedRings }[]>();

function ringsOf(gpkg: string, widths?: Widths): MovedRings {
  const key = fileKey(gpkg);
  const list = cache.get(key) ?? cache.set(key, []).get(key)!;
  const edits = editsInUse(gpkg);
  let known = list.find((x) => x.widths === widths && x.edits === edits);
  if (!known) list.push((known = { widths, edits, rings: new MovedRings(gpkg, widths, edits) }));
  return known.rings;
}

/** `featuresInRect` for the road table, with the rings of the roundabouts in their place. `widths`: those measured in the survey, if the build has them. `graph`: with every connection at a ring, also those too short to draw. */
export function roadRowsInRect(gpkg: string, columns: readonly string[], rect: Rect, { widths, optional = false, graph = false }: { widths?: Widths; optional?: boolean; graph?: boolean } = {}): Row[] {
  const hasId = columns.includes('uuid');
  const rows = ringsOf(gpkg, widths).read(hasId ? columns : [...columns, 'uuid'], rect, optional, graph);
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
export const movedRows = (gpkg: string, rows: readonly Row[], { widths, graph }: { widths?: Widths; graph?: boolean } = {}): Row[] => ringsOf(gpkg, widths).apply(openRows(gpkg, [...rows]), graph);

/** Road rows (with `ROAD_COLUMNS`, `uuid` and `geom`) that `read` finds in a rectangle, with their lines where the streets are drawn: a carriageway in its middle, and the roads that meet it (street-shift.ts). The carriageways of motorways stay on their lines. */
export function centredRows(read: (r: Rect) => readonly Row[], rect: Rect, opts: ClassifyOptions = {}): { row: Row; lines: Polyline3[] }[] {
  const linesOf = (rows: readonly Row[]) => rows.flatMap((row) => (row.geom instanceof Uint8Array ? [{ row, lines: parseGpkgLines(row.geom) }] : []));
  const drawnAs = (row: Row) => {
    const c = classifyRoad(row as unknown as RoadAttributes, { ...opts, tunnels: true });
    return typeof c === 'string' ? undefined : { ...c, ...sourceOf(row.uuid) };
  };
  const rows = linesOf(read(rect));
  if (!rows.some(({ row }) => drawnAs(row)?.leftEdge)) return rows;
  // where a carriageway lies depends on the roads it goes on in
  const around = linesOf(read(pad(rect, SHIFT_REACH)));
  const drawn = around.flatMap(({ row, lines }, of) => {
    const c = drawnAs(row);
    return c ? lines.map((points) => ({ ...c, points, of })) : [];
  });
  const moved = new Map<number, Polyline3[]>();
  for (const { of, points } of centreStreets(drawn)) moved.set(of, [...(moved.get(of) ?? []), points]);
  return around.map((x, i) => ({ ...x, lines: moved.get(i) ?? x.lines })).filter((x) => x.lines.some((l) => rectsOverlap(pointsBox(l), rect)));
}

/** The road and path lines of a swissTLM3D GeoPackage whose bounding box meets `rect`. Names are read only for tunnels (`tunnels: true`). */
export function readRoads(gpkg: string, rect: Rect, opts: ClassifyOptions = {}): RoadsRead {
  const columns = [...(opts.tunnels ? TUNNEL_COLUMNS : ROAD_COLUMNS), ...(opts.widths || opts.lanes ? ['uuid'] : [])];
  return roadsOf(roadRowsInRect(gpkg, columns, rect, { ...(opts.widths ? { widths: opts.widths } : {}), optional: !!opts.tunnels }), opts);
}
