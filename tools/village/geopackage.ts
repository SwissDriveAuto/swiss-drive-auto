/**
 * Minimal GeoPackage reading with Node's built-in `node:sqlite`: the
 * geometry blob (GeoPackage header + WKB) of line features, and the features
 * of a table whose bounding box meets a rectangle, through the table's
 * R-tree index (`rtree_<table>_<column>`).
 */
import { DatabaseSync } from 'node:sqlite';
import type { Rect } from '../lib/geometry.ts';

/** A polyline as flat [E, N, H, E, N, H, …]; H is NaN for 2D geometry. */
export type Polyline3 = number[];

/** Envelope sizes in bytes by the envelope code in the header flags (GeoPackage 1.2, §2.1.3). */
const ENVELOPE_BYTES = [0, 32, 48, 48, 64];

const WKB_LINESTRING = 2;
const WKB_MULTILINESTRING = 5;

/**
 * The lines of a GeoPackage geometry blob: a LineString or MultiLineString,
 * 2D or with Z and/or M (ISO codes 1000/2000/3000 and the EWKB flag bits).
 * Other geometry types give no lines.
 */
export function parseGpkgLines(blob: Uint8Array): Polyline3[] {
  if (blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) throw new Error('not a GeoPackage geometry');
  const flags = blob[3]!;
  if (flags & 0x10) return []; // empty geometry
  const envelope = ENVELOPE_BYTES[(flags >> 1) & 7];
  if (envelope === undefined) throw new Error('GeoPackage geometry: bad envelope code');
  const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  let o = 8 + envelope;
  const out: Polyline3[] = [];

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
    if (type === WKB_LINESTRING) {
      const n = dv.getUint32(o, le);
      o += 4;
      const line: Polyline3 = new Array(n * 3);
      for (let i = 0; i < n; i++) {
        line[i * 3] = dv.getFloat64(o, le);
        line[i * 3 + 1] = dv.getFloat64(o + 8, le);
        line[i * 3 + 2] = hasZ ? dv.getFloat64(o + 16, le) : Number.NaN;
        o += dims * 8;
      }
      out.push(line);
    } else if (type === WKB_MULTILINESTRING) {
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

const IDENT = /^[a-z_][a-z0-9_]*$/i;

/**
 * Rows of `table` (the given columns plus the geometry as `geom`) whose
 * bounding box meets `rect`, found through the GeoPackage R-tree index.
 */
export function featuresInRect(file: string, table: string, columns: readonly string[], rect: Rect, geometryColumn = 'geom'): Record<string, unknown>[] {
  for (const id of [table, geometryColumn, ...columns]) if (!IDENT.test(id)) throw new Error(`GeoPackage: bad identifier ${id}`);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const cols = [...columns.map((c) => `t."${c}" AS "${c}"`), `t."${geometryColumn}" AS geom`].join(', ');
    const sql = `SELECT ${cols} FROM "${table}" t JOIN "rtree_${table}_${geometryColumn}" r ON t.rowid = r.id WHERE r.minx <= ? AND r.maxx >= ? AND r.miny <= ? AND r.maxy >= ?`;
    return db.prepare(sql).all(rect.maxE, rect.minE, rect.maxN, rect.minN) as Record<string, unknown>[];
  } finally {
    db.close();
  }
}
