/**
 * Cuts the canton files of the cadastral survey into one small GeoPackage
 * per map block (format.ts). A canton file changes every day or week; the
 * cut of a block changes only when the data of that block did: its rows have
 * a fixed order and it names no date. The manifest says what it was made of.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { blockRect, type Block } from '../lib/blocks.ts';
import { formatBytes } from '../lib/format.ts';
import { featuresChecksum, LV95_SRS, writePackage, type FeatureRow } from '../lib/geopackage-write.ts';
import { pad, polygonIntersectsRect, type MultiPolygon, type Polygon, type Rect } from '../lib/geometry.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import { ROADS_MARGIN } from '../map/road-margins.ts';
import { ROADS_TABLE } from '../map/roads.ts';
import { fingerprint, readSwisstopoFiles, roadEntries } from '../map/sources.ts';
import { extractFirstEntry } from '../map/zip.ts';
import { geometryBlob } from '../osm-import/package.ts';
import { readManifest, replaceEntries, type ManifestEntry, type SurveyCut } from '../swisstopo-download/manifest.ts';
import { STAC_ROOT } from '../swisstopo-download/stac.ts';
import { COVER_KINDS, CUT_COLLECTION, CUT_FORMAT, CUT_MARGIN, CUT_VERSION, emptyCoverage, PAVED_TABLE, type Coverage, type PavedReach, type RoadWidth } from './format.ts';
import { openExtract, ROAD_CLASSES, surveyEntries, surveyRows, VALID, WALL_CLASS, type SURVEY_TABLES, type SurveyEntry } from './source.ts';
import { RoadMask, RoadMeasure, WIDTH_COLUMNS } from './widths.ts';

export const cutItem = (block: string): string => `av-cut_${block}`;

/** The area of a block's cut, LV95. */
export const cutRect = (b: Block): Rect => pad(blockRect(b), CUT_MARGIN);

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

interface CutRow extends FeatureRow {
  values: string[];
}

/** What a cut holds. */
export interface CutTables {
  features: Record<FeatureTable, CutRow[]>;
  coverage: Coverage;
  /** The cantons that gave a row or a covered cell. */
  cantons: string[];
}

/** The measured road widths of a block: of every line its build reads. */
export interface CutWidths {
  rows: RoadWidth[];
  /** How far the paved ground reaches beside the lines of the motorways (format.ts, `PavedReach`). */
  paved?: { uuid: string; reach: PavedReach }[];
  /** The fingerprint of the swissTLM3D release of the lines (none: no roads on disk). */
  roads: string;
  /** The cantons that gave a width. */
  cantons: string[];
}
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
    const read = (table: keyof typeof SURVEY_TABLES) => surveyRows(gpkg, table, rect);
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

/** The survey is read for the widths in squares of this size, m. */
const MASK_TILE = 4000;
/** The file of a canton may reach a little over its border, m. */
const BORDER = 100;

export interface SurveyFiles {
  /** The cantons that lie in a rectangle. */
  cantonsIn: (rect: Rect) => readonly string[];
  /** The survey file of a canton, or undefined when it is not on disk. */
  open: (canton: string) => Promise<string | undefined>;
}

/**
 * Measures the roads that the build of a block reads (widths.ts). A long line
 * leads far out of the block, so each square of the survey is read from the
 * files of the cantons in it, wherever it lies: a line then has the same width
 * in every block. `asked`: the cantons of all these squares.
 */
export async function measureWidths(rect: Rect, gpkg: string, { cantonsIn, open }: SurveyFiles): Promise<Omit<CutWidths, 'roads'> & { asked: string[] }> {
  const files = new Map<string, string | undefined>();
  let wanted = new Set(cantonsIn(rect));
  // (the roads are read at once, the files of the cantons not: measure again when a road leads into one more)
  for (;;) {
    for (const canton of wanted) files.set(canton, await open(canton));
    wanted = new Set();
    const result = measureOnce(rect, gpkg, (tile) =>
      cantonsIn(pad(tile, BORDER)).flatMap((canton) => {
        if (!files.has(canton)) wanted.add(canton);
        const file = files.get(canton);
        return file ? [{ canton, gpkg: file }] : [];
      }),
    );
    if (!wanted.size) return { ...result, asked: [...files.keys()].sort() };
  }
}

function measureOnce(rect: Rect, gpkg: string, extractsIn: (tile: Rect) => readonly { canton: string; gpkg: string }[]): Omit<CutWidths, 'roads'> {
  const cantons: string[] = [];
  const mask = new RoadMask();
  const tiles = new Set<string>();
  const areas = new Set<string>();
  const read = (tile: Rect): void => {
    for (const x of extractsIn(tile)) {
      if (!cantons.includes(x.canton)) cantons.push(x.canton);
      const i = cantons.indexOf(x.canton);
      for (const r of surveyRows(x.gpkg, 'lcsf', tile)) {
        const kind = Object.hasOwn(ROAD_CLASSES, r.Art) ? ROAD_CLASSES[r.Art as keyof typeof ROAD_CLASSES] : undefined;
        const id = `${i}:${r.rowid}`;
        // (an area may reach over several squares)
        if (!kind || areas.has(id)) continue;
        areas.add(id);
        for (const p of parseGpkg(r.geom).polygons) mask.add(p, kind, i);
      }
    }
  };
  const measure = new RoadMeasure(rect, {
    rows: (r) => featuresInRect(gpkg, ROADS_TABLE, WIDTH_COLUMNS, r, 'geom', { optional: true }),
    mask: (r) => {
      for (let x = Math.floor(r.minE / MASK_TILE); x <= Math.floor(r.maxE / MASK_TILE); x++)
        for (let y = Math.floor(r.minN / MASK_TILE); y <= Math.floor(r.maxN / MASK_TILE); y++) {
          const key = `${x},${y}`;
          if (tiles.has(key)) continue;
          tiles.add(key);
          read({ minE: x * MASK_TILE, minN: y * MASK_TILE, maxE: (x + 1) * MASK_TILE, maxN: (y + 1) * MASK_TILE });
        }
      return mask;
    },
  });
  const rows = measure.widths(rect);
  const paved = measure.paved(rect);
  return { rows, paved, cantons: [...measure.used].map((i) => cantons[i]!).sort() };
}

/** SHA-256 of a table's contents: independent of the SQLite version that wrote the file. */
function checksums({ features, coverage }: CutTables, widths: CutWidths): Record<string, string> {
  const sums: Record<string, string> = {};
  for (const [table, rows] of Object.entries(features)) sums[table] = featuresChecksum(rows);
  const { bits, ...grid } = coverage;
  sums.coverage = createHash('sha256').update(JSON.stringify(grid)).update(bits).digest('hex');
  sums.road_width = createHash('sha256').update(widths.rows.map((r) => `${r.uuid},${r.width},${r.share},${r.source},${r.close ?? ''}\n`).join('')).digest('hex');
  if (widths.paved?.length) sums[PAVED_TABLE] = createHash('sha256').update(widths.paved.map((r) => `${r.uuid},${r.reach.join()}\n`).join('')).digest('hex');
  return sums;
}

/** Writes a cut as a GeoPackage: the same tables give the same bytes. */
export function writeCut(file: string, cut: CutTables, widths: CutWidths): void {
  const { coverage: c } = cut;
  writePackage(file, {
    rect: { minE: c.minE, minN: c.minN, maxE: c.minE + c.cols * c.cell, maxN: c.minN + c.rows * c.cell },
    srs: LV95_SRS,
    features: Object.entries(cut.features).map(([name, rows]) => ({ name, columns: FEATURES[name as FeatureTable].columns.map((k) => `${k} TEXT NOT NULL`), geometry: FEATURES[name as FeatureTable].geometry, rows })),
    attributes: [
      {
        name: 'coverage',
        create: 'CREATE TABLE coverage (min_e INTEGER NOT NULL, min_n INTEGER NOT NULL, cols INTEGER NOT NULL, rows INTEGER NOT NULL, cell INTEGER NOT NULL, bits BLOB NOT NULL)',
        fill: (db) => void db.prepare('INSERT INTO coverage VALUES (?, ?, ?, ?, ?, ?)').run(c.minE, c.minN, c.cols, c.rows, c.cell, c.bits),
      },
      {
        name: 'road_width',
        create: 'CREATE TABLE road_width (uuid TEXT PRIMARY KEY NOT NULL, width REAL NOT NULL, share REAL NOT NULL, source TEXT NOT NULL, close REAL)',
        fill: (db) => {
          const insert = db.prepare('INSERT INTO road_width VALUES (?, ?, ?, ?, ?)');
          for (const r of widths.rows) insert.run(r.uuid, r.width, r.share, r.source, r.close ?? null);
        },
      },
      {
        name: PAVED_TABLE,
        create: `CREATE TABLE ${PAVED_TABLE} (uuid TEXT PRIMARY KEY NOT NULL, reach TEXT NOT NULL)`,
        fill: (db) => {
          const insert = db.prepare(`INSERT INTO ${PAVED_TABLE} VALUES (?, ?)`);
          for (const r of widths.paved ?? []) insert.run(r.uuid, r.reach.join());
        },
      },
    ],
    meta: { format: CUT_FORMAT, version: String(CUT_VERSION), ...(widths.roads ? { roads: widths.roads } : {}) },
  });
}

/** The recorded cut of a block, or undefined. */
export const surveyCutOf = (entries: readonly ManifestEntry[], block: string): ManifestEntry | undefined => entries.find((e) => e.collection === CUT_COLLECTION && e.item === cutItem(block));

/** The cantons whose survey file on disk is not the one the cut was made from. */
export const replacedExtracts = (entries: readonly ManifestEntry[], cut: SurveyCut): string[] =>
  cut.cantons.filter((c) => surveyEntries(entries).some((e) => e.survey.canton === c.canton && e.sha256 !== c.sha256)).map((c) => c.canton);

export interface CutOptions {
  swisstopoDir: string;
  blocks: readonly Block[];
  /** The cantons that lie in a rectangle. */
  cantonsIn: (rect: Rect) => readonly string[];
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
  /** The cantons whose files a cut asked for, by its `item`. */
  const askedFor = new Map<string, readonly string[]>();
  /** Another run recorded a cut of the block while this one ran, and it is the better one: it measured the roads of the release that a build reads now, or, where both or none did, the canton files read here are not the ones of now. */
  const isOvertaken = (e: ManifestEntry, current: readonly ManifestEntry[]): boolean => {
    const at = (entries: readonly ManifestEntry[]) => entries.find((x) => x.collection === CUT_COLLECTION && x.item === e.item);
    const [then, now] = [at(manifest?.entries ?? []), at(current)];
    if (!now || isDeepStrictEqual(then, now)) return false;
    const [newest] = roadEntries(current);
    const isCurrent = (x: ManifestEntry): boolean => !newest || x.cut?.widths?.roads === fingerprint({ entry: newest, file: newest.path });
    if (isCurrent(e) !== isCurrent(now)) return isCurrent(now);
    const extracts = new Map(surveyEntries(current).map((x) => [x.survey.canton, x.sha256]));
    return askedFor.get(e.item)!.some((c) => onDisk.get(c)?.sha256 !== extracts.get(c));
  };
  const tlm = (await readSwisstopoFiles(swisstopoDir, { minE: 0, minN: 0, maxE: 0, maxN: 0 })).roads[0];
  if (!tlm) log('no swissTLM3D on disk: the cuts get no road widths');
  try {
    const roads = tlm && { gpkg: await extractFirstEntry(tlm.file, log), fingerprint: fingerprint(tlm) };
    const open = async (canton: string): Promise<string | undefined> => {
      const e = onDisk.get(canton);
      return e && openExtract(swisstopoDir, e.path, log);
    };
    for (const block of o.blocks) {
      const t0 = performance.now();
      const cantons = [...o.cantonsIn(cutRect(block))].sort();
      const extracts: { canton: string; gpkg: string }[] = [];
      for (const canton of cantons) {
        const gpkg = await open(canton);
        if (gpkg) extracts.push({ canton, gpkg });
      }
      const cut = readCut(cutRect(block), extracts);
      const measured = roads && cut.cantons.length ? await measureWidths(pad(blockRect(block), ROADS_MARGIN), roads.gpkg, { cantonsIn: o.cantonsIn, open }) : undefined;
      const widths: CutWidths = { rows: measured?.rows ?? [], paved: measured?.paved ?? [], roads: measured ? roads!.fingerprint : '', cantons: measured?.cantons ?? [] };
      const asked = [...new Set([...cantons, ...(measured?.asked ?? [])])].sort();
      askedFor.set(cutItem(block.id), asked);
      const missing = asked.filter((c) => !onDisk.has(c));
      if (missing.length) log(`block ${block.id}: no survey of ${missing.join(', ')} on disk; that part stays without`);
      const before = surveyCutOf(manifest?.entries ?? [], block.id);
      if (!cut.cantons.length) {
        log(`block ${block.id}: no survey data, no cut${before ? ' (the cut made before stays)' : ''}`);
        continue;
      }
      const file = path.join(tmp, `${block.id}.gpkg`);
      writeCut(file, cut, widths);
      const bytes = await readFile(file);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const asset = `${block.id}-${sha256.slice(0, 12)}.gpkg`;
      if (!existsSync(path.join(target, asset))) await rename(file, path.join(target, asset));
      const from = asked.filter((c) => cut.cantons.includes(c) || widths.cantons.includes(c)).map((c) => onDisk.get(c)!);
      done.push({ ...cutEntry(block, from), asset, size: bytes.length, sha256, path: `${CUT_COLLECTION}/${asset}`, cut: { version: CUT_VERSION, cantons: from.map((e) => ({ canton: e.survey.canton, date: e.itemDate.slice(0, 10), sha256: e.sha256 ?? '', terms: e.survey.terms })), tables: checksums(cut, widths), ...(widths.roads ? { widths: { roads: widths.roads, cantons: widths.cantons } } : {}) } });
      const { cover, wall_area, wall_line } = cut.features;
      log(`block ${block.id}: ${cut.cantons.join(', ')}, ${cover.length} areas, ${wall_area.length + wall_line.length} walls, ${widths.rows.length} road widths, ${formatBytes(bytes.length)}, ${((performance.now() - t0) / 1000).toFixed(1)} s${before?.sha256 === sha256 ? ', unchanged' : ''}`);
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
      for (const e of done) if (!recorded.includes(e)) log(`${e.asset}: not recorded, another run cut this block from newer survey files, or for a newer swissTLM3D release, meanwhile`);
    }
  }
  return recorded;
}

const cutEntry = (block: Block, from: readonly SurveyEntry[]) => ({ dataset: 'survey-cut', collection: CUT_COLLECTION, item: cutItem(block.id), itemDate: from.map((e) => e.itemDate).sort().at(-1)!, href: '' });
