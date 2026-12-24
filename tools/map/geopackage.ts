/**
 * Minimal GeoPackage reading with Node's built-in `node:sqlite`: the
 * geometry blob (GeoPackage header + WKB) of line features, and the features
 * of a table whose bounding box meets a rectangle, through the table's
 * R-tree index (`rtree_<table>_<column>`).
 */
import { DatabaseSync } from 'node:sqlite';
import type { Polygon, Rect, Ring } from '../lib/geometry.ts';

/** A polyline as flat [E, N, H, E, N, H, …]; H is NaN for 2D geometry. */
export type Polyline3 = number[];

/** Envelope sizes in bytes by the envelope code in the header flags (GeoPackage 1.2, §2.1.3). */
const ENVELOPE_BYTES = [0, 32, 48, 48, 64];

const WKB_POINT = 1;
const WKB_LINESTRING = 2;
const WKB_POLYGON = 3;
const WKB_MULTIPOINT = 4;
const WKB_MULTILINESTRING = 5;
const WKB_MULTIPOLYGON = 6;

/** What a geometry blob holds: points (E, N and, where it has one, H), lines and polygons (rings of [E, N], the outer ring first). */
export interface GpkgGeometry {
  points: [e: number, n: number, h?: number][];
  lines: Polyline3[];
  polygons: Polygon[];
}

/**
 * The parts of a GeoPackage geometry blob: Points, LineStrings and Polygons
 * and their Multi- forms, 2D or with Z and/or M (ISO codes 1000/2000/3000 and
 * the EWKB flag bits). Other geometry types throw. `outlines` collects the
 * rings of the polygons with their heights, one after the other.
 */
export function parseGpkg(blob: Uint8Array, outlines?: Polyline3[]): GpkgGeometry {
  if (blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) throw new Error('not a GeoPackage geometry');
  const flags = blob[3]!;
  const out: GpkgGeometry = { points: [], lines: [], polygons: [] };
  if (flags & 0x10) return out; // empty geometry
  const envelope = ENVELOPE_BYTES[(flags >> 1) & 7];
  if (envelope === undefined) throw new Error('GeoPackage geometry: bad envelope code');
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  let o = 8 + envelope;

  const readGeometry = (): void => {
    const le = blob[o] === 1;
    o += 1;
    const raw = dv.getUint32(o, le);
    o += 4;
    // EWKB flags (Z 0x80000000, M 0x40000000, SRID 0x20000000) or ISO thousands
    let hasZ = (raw & 0x80000000) !== 0;
    let hasM = (raw & 0x40000000) !== 0;
    if (raw & 0x20000000) o += 4;
    let type = raw & 0x0fffffff;
    const iso = Math.floor(type / 1000);
    type %= 1000;
    if (iso === 1 || iso === 3) hasZ = true;
    if (iso === 2 || iso === 3) hasM = true;
    const dims = 2 + (hasZ ? 1 : 0) + (hasM ? 1 : 0);
    const line = (): Polyline3 => {
      const n = dv.getUint32(o, le);
      o += 4;
      const pts: Polyline3 = new Array(n * 3);
      for (let i = 0; i < n; i++) {
        pts[i * 3] = dv.getFloat64(o, le);
        pts[i * 3 + 1] = dv.getFloat64(o + 8, le);
        pts[i * 3 + 2] = hasZ ? dv.getFloat64(o + 16, le) : Number.NaN;
        o += dims * 8;
      }
      return pts;
    };
    if (type === WKB_POINT) {
      const [e, n] = [dv.getFloat64(o, le), dv.getFloat64(o + 8, le)];
      out.points.push(hasZ ? [e, n, dv.getFloat64(o + 16, le)] : [e, n]);
      o += dims * 8;
    } else if (type === WKB_LINESTRING) {
      out.lines.push(line());
    } else if (type === WKB_POLYGON) {
      const rings = dv.getUint32(o, le);
      o += 4;
      const poly: Polygon = [];
      for (let r = 0; r < rings; r++) {
        const pts = line();
        const ring: Ring = [];
        for (let i = 0; i < pts.length; i += 3) ring.push([pts[i]!, pts[i + 1]!]);
        poly.push(ring);
        outlines?.push(pts);
      }
      out.polygons.push(poly);
    } else if (type === WKB_MULTIPOINT || type === WKB_MULTILINESTRING || type === WKB_MULTIPOLYGON) {
      const n = dv.getUint32(o, le);
      o += 4;
      for (let i = 0; i < n; i++) readGeometry();
    } else {
      throw new Error(`GeoPackage geometry: unsupported WKB type ${raw}`);
    }
  };
  readGeometry();
  return out;
}

/**
 * The lines of a GeoPackage geometry blob: a LineString or MultiLineString,
 * 2D or with Z and/or M. Other geometry types give no lines.
 */
export function parseGpkgLines(blob: Uint8Array): Polyline3[] {
  return parseGpkg(blob).lines;
}

const IDENT = /^[a-z_][a-z0-9_]*$/i;

/**
 * Rows of `table` (the given columns plus the geometry as `geom`) whose
 * bounding box meets `rect`, found through the GeoPackage R-tree index.
 * With `optional`, a missing table gives no rows and missing columns are null
 * (for tables and attributes that not every release or test file has).
 */
export function featuresInRect(file: string, table: string, columns: readonly string[], rect: Rect, geometryColumn = 'geom', { optional = false }: { optional?: boolean } = {}): Record<string, unknown>[] {
  for (const id of [table, geometryColumn, ...columns]) if (!IDENT.test(id)) throw new Error(`GeoPackage: bad identifier ${id}`);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    let present: (c: string) => boolean = () => true;
    if (optional) {
      const have = new Set((db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((r) => r.name));
      if (!have.has(geometryColumn) || !(db.prepare(`SELECT name FROM sqlite_master WHERE name = ?`).get(`rtree_${table}_${geometryColumn}`))) return [];
      present = (c) => have.has(c);
    }
    const cols = [...columns.map((c) => (present(c) ? `t."${c}" AS "${c}"` : `NULL AS "${c}"`)), `t."${geometryColumn}" AS geom`].join(', ');
    const sql = `SELECT ${cols} FROM "${table}" t JOIN "rtree_${table}_${geometryColumn}" r ON t.rowid = r.id WHERE r.minx <= ? AND r.maxx >= ? AND r.miny <= ? AND r.maxy >= ?`;
    return db.prepare(sql).all(rect.maxE, rect.minE, rect.maxN, rect.minN) as Record<string, unknown>[];
  } finally {
    db.close();
  }
}
