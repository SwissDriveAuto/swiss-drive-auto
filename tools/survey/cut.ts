/**
 * Cuts the canton files of the cadastral survey into one small GeoPackage
 * per map block (format.ts). A canton file changes every day or week; the
 * cut of a block changes only when the data of that block did: its rows have
 * a fixed order and it names no date. The manifest says what it was made of.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { blockRect, type Block } from '../lib/blocks.ts';
import { formatBytes } from '../lib/format.ts';
import { polygonIntersectsRect, type MultiPolygon, type Polygon, type Rect } from '../lib/geometry.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import { geometryBlob } from '../osm-import/package.ts';
import { readManifest, replaceEntries, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { STAC_ROOT } from '../swisstopo-download/stac.ts';
import { COVER_KINDS, CUT_COLLECTION, CUT_FORMAT, CUT_MARGIN, CUT_VERSION, emptyCoverage, type Coverage } from './format.ts';
import { openExtract, SURVEY_GEOMETRY, SURVEY_TABLES, surveyEntries, VALID, WALL_CLASS, type SurveyEntry } from './source.ts';

export const cutItem = (block: string): string => `av-cut_${block}`;

/** The area of a block's cut, LV95. */
export function cutRect(b: Block): Rect {
  const r = blockRect(b);
  return { minE: r.minE - CUT_MARGIN, minN: r.minN - CUT_MARGIN, maxE: r.maxE + CUT_MARGIN, maxN: r.maxN + CUT_MARGIN };
}

/** Sets the cells whose centre lies in the polygon (even-odd, so its holes stay free). */
export function coverPolygon(c: Coverage, polygon: Polygon): void {
  const crossings = new Map<number, number[]>();
  // in cells, with the centres at whole numbers
  const x = (e: number) => (e - c.minE) / c.cell - 0.5;
  const y = (n: number) => (n - c.minN) / c.cell - 0.5;
  for (const ring of polygon)
    for (let i = 0; i + 1 < ring.length; i++) {
      const [x0, y0] = [x(ring[i]![0]), y(ring[i]![1])];
      const [x1, y1] = [x(ring[i + 1]![0]), y(ring[i + 1]![1])];
      for (let row = Math.max(0, Math.ceil(Math.min(y0, y1))); row < Math.min(c.rows, Math.max(y0, y1)); row++) {
        const list = crossings.get(row) ?? [];
        if (!list.length) crossings.set(row, list);
        list.push(x0 + ((row - y0) * (x1 - x0)) / (y1 - y0));
      }
    }
  for (const [row, xs] of crossings) {
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2)
      for (let col = Math.max(0, Math.ceil(xs[i]!)); col < Math.min(c.cols, xs[i + 1]!); col++) {
        const bit = row * c.cols + col;
        c.bits[bit >> 3]! |= 1 << (bit & 7);
      }
  }
}

type FeatureTable = 'cover' | 'wall_area' | 'wall_line';

/** The attributes of each feature table, besides `id` and `geom`, and its geometry type. */
const FEATURES: Record<FeatureTable, { columns: readonly string[]; geometry: string }> = {
  cover: { columns: ['kind', 'canton'], geometry: 'MULTIPOLYGON' },
  wall_area: { columns: ['canton'], geometry: 'MULTIPOLYGON' },
  wall_line: { columns: ['canton'], geometry: 'LINESTRING' },
};

interface CutRow {
  /** The values of the columns. */
  values: string[];
  blob: Uint8Array;
  box: [number, number, number, number];
}

/** What a cut holds. */
export interface CutTables {
  features: Record<FeatureTable, CutRow[]>;
  coverage: Coverage;
  /** The cantons that gave a row or a covered cell. */
  cantons: string[];
}

const LV95_SRS = 2056;
const KIND_ORDER: readonly string[] = Object.values(COVER_KINDS);

/** By kind, then from west to east, so that the order does not depend on the canton file. */
function rowOrder(a: CutRow, b: CutRow): number {
  return KIND_ORDER.indexOf(a.values[0]!) - KIND_ORDER.indexOf(b.values[0]!) || a.box[0] - b.box[0] || a.box[2] - b.box[2] || Buffer.compare(a.blob, b.blob) || (a.values.join() < b.values.join() ? -1 : 1);
}

/** Whether a segment of the line (x, y, z in a row) touches the rectangle. */
export function lineMeetsRect(line: ArrayLike<number>, r: Rect): boolean {
  for (let i = 0; i + 5 < line.length; i += 3) {
    // the part of the segment inside the rectangle, from t0 to t1 (Liang–Barsky)
    let [t0, t1] = [0, 1];
    for (const [from, to, min, max] of [[line[i]!, line[i + 3]!, r.minE, r.maxE], [line[i + 1]!, line[i + 4]!, r.minN, r.maxN]] as const) {
      const d = to - from;
      if (d === 0) {
        if (from < min || from > max) t1 = -1;
        continue;
      }
      const [a, b] = [(min - from) / d, (max - from) / d];
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    }
    if (t0 <= t1) return true;
  }
  return false;
}

/** Reads what a cut of `rect` holds from the canton files. */
export function readCut(rect: Rect, extracts: readonly { canton: string; gpkg: string }[]): CutTables {
  const features: CutTables['features'] = { cover: [], wall_area: [], wall_line: [] };
  const coverage = emptyCoverage(rect);
  const cantons: string[] = [];
  for (const { canton, gpkg } of extracts) {
    let used = false;
    const read = (table: keyof typeof SURVEY_TABLES) => featuresInRect(gpkg, table, SURVEY_TABLES[table], rect, SURVEY_GEOMETRY) as { Art: string; Gueltigkeit?: string; geom: Uint8Array }[];
    const addAreas = (table: FeatureTable, polygons: MultiPolygon, ...before: string[]) => {
      for (const p of polygons) if (polygonIntersectsRect([p], rect)) features[table].push({ values: [...before, canton], ...geometryBlob({ values: {}, polygons: [p] }, LV95_SRS)! });
    };
    for (const r of read('lcsf')) {
      const { polygons } = parseGpkg(r.geom);
      if (!polygonIntersectsRect(polygons, rect)) continue;
      used = true;
      for (const p of polygons) coverPolygon(coverage, p);
      const kind = Object.hasOwn(COVER_KINDS, r.Art) ? COVER_KINDS[r.Art as keyof typeof COVER_KINDS] : undefined;
      if (kind) addAreas('cover', polygons, kind);
    }
    const walls = (table: 'sosf' | 'soli') => read(table).filter((r) => r.Art === WALL_CLASS && r.Gueltigkeit === VALID);
    for (const r of walls('sosf')) addAreas('wall_area', parseGpkg(r.geom).polygons);
    for (const r of walls('soli'))
      for (const line of parseGpkg(r.geom).lines) {
        const g = geometryBlob({ values: {}, line }, LV95_SRS)!;
        // (the index of the canton file knows the boxes only)
        if (lineMeetsRect(line, rect)) features.wall_line.push({ values: [canton], ...g });
      }
    if (used || Object.values(features).some((rows) => rows.some((r) => r.values.at(-1) === canton))) cantons.push(canton);
  }
  for (const rows of Object.values(features)) rows.sort(rowOrder);
  return { features, coverage, cantons };
}

/** SHA-256 of a table's contents: independent of the SQLite version that wrote the file. */
function checksums({ features, coverage }: CutTables): Record<string, string> {
  const sums: Record<string, string> = {};
  for (const [table, rows] of Object.entries(features)) {
    const hash = createHash('sha256');
    for (const r of rows) hash.update(`${r.values.join(',')},${r.blob.length}\n`).update(r.blob);
    sums[table] = hash.digest('hex');
  }
  const { bits, ...grid } = coverage;
  sums.coverage = createHash('sha256').update(JSON.stringify(grid)).update(bits).digest('hex');
  return sums;
}

/** Writes a cut as a GeoPackage: the same tables give the same bytes. */
export function writeCut(file: string, cut: CutTables): void {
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
    const { coverage: c } = cut;
    for (const [table, rows] of Object.entries(cut.features)) {
      const { columns, geometry } = FEATURES[table as FeatureTable];
      db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, geom BLOB NOT NULL${columns.map((k) => `, ${k} TEXT NOT NULL`).join('')});
        CREATE VIRTUAL TABLE rtree_${table}_geom USING rtree(id, minx, maxx, miny, maxy);`);
      contents.run(table, 'features', table, c.minE, c.minN, c.minE + c.cols * c.cell, c.minN + c.rows * c.cell, LV95_SRS);
      db.prepare('INSERT INTO gpkg_geometry_columns VALUES (?, ?, ?, ?, 0, 0)').run(table, 'geom', geometry, LV95_SRS);
      db.prepare('INSERT INTO gpkg_extensions VALUES (?, ?, ?, ?, ?)').run(table, 'geom', 'gpkg_rtree_index', 'http://www.geopackage.org/spec120/#extension_rtree', 'write-only');
      const insert = db.prepare(`INSERT INTO ${table} VALUES (?, ?${', ?'.repeat(columns.length)})`);
      const index = db.prepare(`INSERT INTO rtree_${table}_geom VALUES (?, ?, ?, ?, ?)`);
      for (const [i, r] of rows.entries()) {
        insert.run(i + 1, r.blob, ...r.values);
        index.run(i + 1, ...r.box);
      }
    }
    db.exec('CREATE TABLE coverage (min_e INTEGER NOT NULL, min_n INTEGER NOT NULL, cols INTEGER NOT NULL, rows INTEGER NOT NULL, cell INTEGER NOT NULL, bits BLOB NOT NULL); CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);');
    db.prepare('INSERT INTO coverage VALUES (?, ?, ?, ?, ?, ?)').run(c.minE, c.minN, c.cols, c.rows, c.cell, c.bits);
    const meta = db.prepare('INSERT INTO meta VALUES (?, ?)');
    meta.run('format', CUT_FORMAT);
    meta.run('version', String(CUT_VERSION));
    for (const table of ['coverage', 'meta']) contents.run(table, 'attributes', table, null, null, null, null, null);
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

/** The recorded cut of a block, or undefined. */
export const surveyCutOf = (entries: readonly ManifestEntry[], block: string): ManifestEntry | undefined => entries.find((e) => e.collection === CUT_COLLECTION && e.item === cutItem(block));

export interface CutOptions {
  swisstopoDir: string;
  /** The blocks and, for each, the cantons it touches (with the margin of the cut). */
  blocks: readonly { block: Block; cantons: readonly string[] }[];
  log: (line: string) => void;
}

/**
 * Cuts the blocks and records the cuts. A file is named after its contents,
 * so a new cut never replaces the file of an older one, and the manifest
 * names it only when it is complete: a build that runs meanwhile reads the
 * bytes it started with.
 */
export async function cutSurvey(o: CutOptions): Promise<ManifestEntry[]> {
  const { swisstopoDir, log } = o;
  const manifest = await readManifest(swisstopoDir);
  const onDisk = new Map(surveyEntries(manifest?.entries).map((e) => [e.survey.canton, e]));
  const target = path.join(swisstopoDir, CUT_COLLECTION);
  await mkdir(target, { recursive: true });
  // in the same folder, so a finished cut is only renamed
  const tmp = await mkdtemp(path.join(target, 'cut-'));
  const done: ManifestEntry[] = [];
  let recorded: ManifestEntry[] = [];
  /** Another run recorded a cut of the block while this one ran, and the canton files read here are not the ones of now. */
  const isOvertaken = (e: ManifestEntry, current: readonly ManifestEntry[]): boolean => {
    const { block, cantons } = o.blocks.find((b) => cutItem(b.block.id) === e.item)!;
    const [then, now] = [surveyCutOf(manifest?.entries ?? [], block.id), surveyCutOf(current, block.id)];
    if (!now || isDeepStrictEqual(then, now)) return false;
    const extracts = new Map(surveyEntries(current).map((x) => [x.survey.canton, x.sha256]));
    return cantons.some((c) => onDisk.get(c)?.sha256 !== extracts.get(c));
  };
  try {
    for (const { block, cantons } of o.blocks) {
      const t0 = performance.now();
      const missing = cantons.filter((c) => !onDisk.has(c));
      if (missing.length) log(`block ${block.id}: no survey of ${missing.join(', ')} on disk; that part stays without`);
      const used = cantons.flatMap((c) => onDisk.get(c) ?? []);
      const extracts: { canton: string; gpkg: string }[] = [];
      for (const e of used) extracts.push({ canton: e.survey.canton, gpkg: await openExtract(swisstopoDir, e.path, log) });
      const cut = readCut(cutRect(block), extracts);
      const before = surveyCutOf(manifest?.entries ?? [], block.id);
      if (!cut.cantons.length) {
        log(`block ${block.id}: no survey data, no cut${before ? ' (the cut made before stays)' : ''}`);
        continue;
      }
      const file = path.join(tmp, `${block.id}.gpkg`);
      writeCut(file, cut);
      const bytes = await readFile(file);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const asset = `${block.id}-${sha256.slice(0, 12)}.gpkg`;
      if (!existsSync(path.join(target, asset))) await rename(file, path.join(target, asset));
      const from = used.filter((e) => cut.cantons.includes(e.survey.canton));
      done.push({ ...cutEntry(block, from), asset, size: bytes.length, sha256, path: `${CUT_COLLECTION}/${asset}`, cut: { version: CUT_VERSION, cantons: from.map((e) => ({ canton: e.survey.canton, date: e.itemDate.slice(0, 10), sha256: e.sha256 ?? '', terms: e.survey.terms })), tables: checksums(cut) } });
      const { cover, wall_area, wall_line } = cut.features;
      log(`block ${block.id}: ${cut.cantons.join(', ')}, ${cover.length} areas, ${wall_area.length + wall_line.length} walls, ${formatBytes(bytes.length)}, ${((performance.now() - t0) / 1000).toFixed(1)} s${before?.sha256 === sha256 ? ', unchanged' : ''}`);
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
    // also what was cut before an error
    if (done.length) {
      await replaceEntries(
        swisstopoDir,
        (current) => {
          recorded = done.filter((e) => !isOvertaken(e, current));
          return recorded;
        },
        STAC_ROOT,
      );
      for (const e of done) if (!recorded.includes(e)) log(`${e.asset}: not recorded, another run cut this block from newer survey files meanwhile`);
    }
  }
  return recorded;
}

const cutEntry = (block: Block, from: readonly SurveyEntry[]) => ({ dataset: 'survey-cut', collection: CUT_COLLECTION, item: cutItem(block.id), itemDate: from.map((e) => e.itemDate).sort().at(-1)!, href: '' });
