/**
 * Writes the small GeoPackages that a tool cuts for one map block (tools/survey, tools/osm-additions): the same tables
 * give the same bytes (with the same version of Node.js), so a file can be named after its contents.
 */
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Rect } from './geometry.ts';

export const LV95_SRS = 2056;
/** GeoPackage's code for a flat frame without an EPSG number. */
export const LOCAL_SRS = -1;

export type SqlValue = string | number | null;

export interface FeatureRow {
  /** The values of the columns. */
  values: SqlValue[];
  /** The geometry (`geometryBlob`, tools/osm-import/package.ts) and its box: min E, max E, min N, max N. */
  blob: Uint8Array;
  box: [number, number, number, number];
}

export interface FeatureTable {
  name: string;
  /** The columns besides `id` and `geom`, as SQL, e.g. `kind TEXT NOT NULL`. */
  columns: readonly string[];
  /** The geometry type, e.g. `POINT`. */
  geometry: string;
  rows: readonly FeatureRow[];
}

export interface PackageContents {
  /** The extent the file is made for. */
  rect: Rect;
  srs: typeof LV95_SRS | typeof LOCAL_SRS;
  /** Each with the geometry column `geom` and an R-tree, so `featuresInRect` (tools/map/geopackage.ts) reads them. */
  features: readonly FeatureTable[];
  /** Other tables without geometry: their SQL and what fills them. */
  attributes?: readonly { name: string; create: string; fill: (db: DatabaseSync) => void }[];
  /** The table `meta`: a key and a value per row. */
  meta: Readonly<Record<string, string>>;
}

export function writePackage(file: string, c: PackageContents): void {
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA application_id = 0x47504B47; PRAGMA user_version = 10300; PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; BEGIN;
      CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
      INSERT INTO gpkg_spatial_ref_sys VALUES ('Undefined cartesian', -1, 'NONE', -1, 'undefined', NULL), ('Undefined geographic', 0, 'NONE', 0, 'undefined', NULL), ('WGS 84', 4326, 'EPSG', 4326, 'undefined', NULL), ('CH1903+ / LV95', ${LV95_SRS}, 'EPSG', ${LV95_SRS}, 'undefined', NULL);
      CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL, min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER);
      CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL PRIMARY KEY, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL);
      CREATE TABLE gpkg_extensions (table_name TEXT, column_name TEXT, extension_name TEXT NOT NULL, definition TEXT NOT NULL, scope TEXT NOT NULL);`);
    // the format wants a time of the last change: always the same one, or the same data would give other bytes
    const contents = db.prepare(`INSERT INTO gpkg_contents VALUES (?, ?, ?, '', '1970-01-01T00:00:00.000Z', ?, ?, ?, ?, ?)`);
    for (const { name, columns, geometry, rows } of c.features) {
      db.exec(`CREATE TABLE ${name} (id INTEGER PRIMARY KEY, geom BLOB NOT NULL${columns.map((k) => `, ${k}`).join('')});
        CREATE VIRTUAL TABLE rtree_${name}_geom USING rtree(id, minx, maxx, miny, maxy);`);
      contents.run(name, 'features', name, c.rect.minE, c.rect.minN, c.rect.maxE, c.rect.maxN, c.srs);
      db.prepare('INSERT INTO gpkg_geometry_columns VALUES (?, ?, ?, ?, 0, 0)').run(name, 'geom', geometry, c.srs);
      db.prepare('INSERT INTO gpkg_extensions VALUES (?, ?, ?, ?, ?)').run(name, 'geom', 'gpkg_rtree_index', 'http://www.geopackage.org/spec120/#extension_rtree', 'write-only');
      const insert = db.prepare(`INSERT INTO ${name} VALUES (?, ?${', ?'.repeat(columns.length)})`);
      const index = db.prepare(`INSERT INTO rtree_${name}_geom VALUES (?, ?, ?, ?, ?)`);
      for (const [i, r] of rows.entries()) {
        insert.run(i + 1, r.blob, ...r.values);
        index.run(i + 1, ...r.box);
      }
    }
    const attributes = c.attributes ?? [];
    db.exec(`${attributes.map((a) => `${a.create}; `).join('')}CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);`);
    for (const a of attributes) a.fill(db);
    const meta = db.prepare('INSERT INTO meta VALUES (?, ?)');
    for (const [key, value] of Object.entries(c.meta)) meta.run(key, value);
    for (const table of [...attributes.map((a) => a.name), 'meta']) contents.run(table, 'attributes', table, null, null, null, null, null);
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

/** SHA-256 of a feature table's contents: independent of the SQLite version that wrote the file. */
export function featuresChecksum(rows: readonly FeatureRow[]): string {
  const hash = createHash('sha256');
  for (const r of rows) hash.update(`${r.values.join(',')},${r.blob.length}\n`).update(r.blob);
  return hash.digest('hex');
}

/** The table `meta` of such a file. */
export function readMeta(file: string): Record<string, string> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  } finally {
    db.close();
  }
}
