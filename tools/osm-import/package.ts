/**
 * Writes source files in the formats the map build reads (those of the
 * swisstopo downloads): a zipped GeoPackage, zipped CityGML sheets, 1 km
 * GeoTIFFs and the zipped address CSV, with the manifest that lists them.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { zipSync } from 'fflate';
import { writeArrayBuffer } from 'geotiff';
import type { Polygon } from '../lib/geometry.ts';
import { changeManifest, type Manifest, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { IMPORT_LINES_VERSION } from '../map/roads.ts';
import type { Address, Row, Tables } from './features.ts';

/** The WKB geometry of a row behind a GeoPackage header (no envelope: the R-tree has the box), and its box. A line whose heights are NaN is written without heights. */
export function geometryBlob(row: Row, srsId = 0): { blob: Uint8Array; box: [number, number, number, number] } | undefined {
  const box: [number, number, number, number] = [Infinity, -Infinity, Infinity, -Infinity];
  const grow = (e: number, n: number): void => {
    box[0] = Math.min(box[0], e);
    box[1] = Math.max(box[1], e);
    box[2] = Math.min(box[2], n);
    box[3] = Math.max(box[3], n);
  };
  const flat = !!row.line && Number.isNaN(row.line[2]);
  const polygonSize = (p: Polygon): number => 9 + p.reduce((s, r) => s + 4 + r.length * 16, 0);
  const size = row.polygons ? 9 + row.polygons.reduce((s, p) => s + polygonSize(p), 0) : row.line ? 9 + (row.line.length / 3) * (flat ? 16 : 24) : row.point ? 21 : 0;
  if (!size) return undefined;
  const blob = new Uint8Array(8 + size);
  const dv = new DataView(blob.buffer);
  blob.set([0x47, 0x50, 0, 1]);
  dv.setInt32(4, srsId, true);
  let o = 8;
  const head = (type: number, count?: number): void => {
    blob[o] = 1;
    dv.setUint32(o + 1, type, true);
    o += 5;
    if (count !== undefined) {
      dv.setUint32(o, count, true);
      o += 4;
    }
  };
  const float = (v: number): void => {
    dv.setFloat64(o, v, true);
    o += 8;
  };
  if (row.polygons) {
    head(6, row.polygons.length);
    for (const p of row.polygons) {
      head(3, p.length);
      for (const r of p) {
        dv.setUint32(o, r.length, true);
        o += 4;
        for (const [e, n] of r) {
          grow(e, n);
          float(e);
          float(n);
        }
      }
    }
  } else if (row.line) {
    head(flat ? 2 : 1002, row.line.length / 3);
    for (let i = 0; i < row.line.length; i += 3) grow(row.line[i]!, row.line[i + 1]!);
    row.line.forEach((v, i) => (flat && i % 3 === 2) || float(v));
  } else if (row.point) {
    head(1);
    grow(...row.point);
    row.point.forEach(float);
  }
  return { blob, box };
}

/**
 * Inserts the tables with their R-tree indexes, and returns the number of
 * rows. A table that is there already gets the rows (and columns) added. A
 * table without rows is left out (the build takes it as missing).
 */
export function insertRows(db: DatabaseSync, tables: Tables): number {
  let count = 0;
  for (const [name, rows] of Object.entries(tables)) {
    if (!rows.length) continue;
    const columns = Object.keys(rows[0]!.values);
    const spatial = !!(rows[0]!.polygons ?? rows[0]!.line ?? rows[0]!.point);
    const have = new Set((db.prepare(`PRAGMA main.table_info("${name}")`).all() as { name: string }[]).map((c) => c.name));
    if (!have.size) {
      db.exec(`CREATE TABLE ${name} (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL${spatial ? ', geom BLOB' : ''}${columns.map((c) => `, ${c} TEXT`).join('')})`);
      if (spatial) db.exec(`CREATE VIRTUAL TABLE rtree_${name}_geom USING rtree(id, minx, maxx, miny, maxy)`);
    } else for (const c of columns) if (!have.has(c)) db.exec(`ALTER TABLE ${name} ADD COLUMN ${c} TEXT`);
    const all = [...(spatial ? ['geom'] : []), ...columns];
    const insert = db.prepare(`INSERT INTO ${name} (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')})`);
    const index = spatial ? db.prepare(`INSERT INTO rtree_${name}_geom VALUES (?, ?, ?, ?, ?)`) : undefined;
    for (const row of rows) {
      const g = spatial ? geometryBlob(row) : undefined;
      if (spatial && !g) continue;
      const { lastInsertRowid } = insert.run(...(g ? [g.blob] : []), ...columns.map((c) => row.values[c] ?? null));
      if (g) index!.run(lastInsertRowid, ...g.box);
      count++;
    }
  }
  return count;
}

/** Writes the tables into a new GeoPackage (`insertRows`). */
export function writeGeoPackage(file: string, tables: Tables): void {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; BEGIN');
    insertRows(db, tables);
    db.exec(`PRAGMA user_version = ${IMPORT_LINES_VERSION}`);
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

/** GeoTIFF's code for a projection without an EPSG number; without any code geotiff.js takes the image for a map of the whole globe. */
const USER_DEFINED = 32767;

const geo = (minE: number, maxN: number, gsd: number, size: number, epsg = USER_DEFINED) => ({ width: size, height: size, ModelPixelScale: [gsd, gsd, 0], ModelTiepoint: [0, 0, 0, minE, maxN, 0], ProjectedCSTypeGeoKey: epsg, GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 1 });

export function heightTiff(minE: number, maxN: number, gsd: number, size: number, height: (e: number, n: number) => number, epsg?: number): Uint8Array {
  const data = new Float32Array(size * size);
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) data[r * size + c] = height(minE + (c + 0.5) * gsd, maxN - (r + 0.5) * gsd);
  return new Uint8Array(writeArrayBuffer(data, { ...geo(minE, maxN, gsd, size, epsg), SampleFormat: [3], BitsPerSample: [32], GDAL_NODATA: '-9999' }));
}

export function rgbTiff(minE: number, maxN: number, gsd: number, size: number, data: Uint8Array, epsg?: number): Uint8Array {
  return new Uint8Array(writeArrayBuffer(data, { ...geo(minE, maxN, gsd, size, epsg), SamplesPerPixel: 3, PhotometricInterpretation: 2, BitsPerSample: [8, 8, 8] }));
}

/** The addresses in the columns of the official directory (tools/map/world/address.ts). */
export function addressCsv(list: readonly Address[]): string {
  const q = (s: string): string => `"${s.replaceAll('"', '""')}"`;
  return ['STN_LABEL;ADR_NUMBER;ZIP_LABEL;ADR_STATUS;ADR_EASTING;ADR_NORTHING', ...list.map((a) => [q(a.street), q(a.number), q(a.place), 'real', a.e.toFixed(1), a.n.toFixed(1)].join(';'))].join('\n');
}

/** A zip of one file. Its time is fixed, so the same contents give the same bytes and the build sees that nothing changed. */
export const zipOne = (name: string, bytes: Uint8Array): Uint8Array => zipSync({ [name]: bytes }, { level: 6, mtime: new Date(1980, 0, 1) });

/** Collects source files in a folder and writes their manifest. */
export class SourcePackage {
  readonly dir: string;
  private readonly entries: ManifestEntry[] = [];
  /** Whether the entries say that they are open data: the folder also lists files that are not. */
  private readonly mixed: boolean;

  constructor(dir: string, mixed = false) {
    this.dir = dir;
    this.mixed = mixed;
  }

  async add(collection: string, dataset: string, asset: string, bytes: Uint8Array, date: string, open: ManifestEntry['open'] = 'all'): Promise<void> {
    await mkdir(path.join(this.dir, collection), { recursive: true });
    await writeFile(path.join(this.dir, collection, asset), bytes);
    this.entries.push({ dataset, collection, item: asset.replace(/\..*$/, ''), itemDate: date, asset, size: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), path: `${collection}/${asset}`, href: '', ...(this.mixed ? { open } : {}) });
  }

  /** Adds a GeoPackage of the tables (or one that `write` makes), named after its contents: the build unpacks it once per name. */
  async addTables(collection: string, dataset: string, tables: Tables, date: string, write: (file: string) => void = (file) => writeGeoPackage(file, tables), open: ManifestEntry['open'] = 'all'): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = path.join(this.dir, 'tables.tmp.gpkg');
    await rm(tmp, { force: true });
    write(tmp);
    const bytes = new Uint8Array(await readFile(tmp));
    await rm(tmp);
    const id = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    await this.add(collection, dataset, `osm_${id}.gpkg.zip`, zipOne(`osm_${id}.gpkg`, bytes), date, open);
  }

  /** Writes the manifest: the entries that `keep` picks of those there now (files that were there before), then those added. */
  async finish(info: Pick<Manifest, 'source' | 'open'>, keep: (current: readonly ManifestEntry[]) => readonly ManifestEntry[] = () => []): Promise<void> {
    await changeManifest(this.dir, (current) => ({ ...info, updated: new Date().toISOString(), entries: [...keep(current?.entries ?? []), ...this.entries] }));
  }
}
