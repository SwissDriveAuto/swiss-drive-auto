/**
 * The cut of the cadastral survey: one GeoPackage per map block with what
 * the build reads of the survey (tools/map/README.md, "Cadastral survey").
 * Feature tables have the geometry column `geom` and an R-tree index, so
 * `featuresInRect` (tools/map/geopackage.ts) reads them.
 */
import { DatabaseSync } from 'node:sqlite';
import { formatId } from '../lib/format-id.ts';
import type { Rect } from '../lib/geometry.ts';
import type { SurveyCut } from '../swisstopo-download/manifest.ts';

export const CUT_FORMAT = formatId('survey-cut');
/** Raise it when the tables or what goes into them change: the blocks are then cut again. */
export const CUT_VERSION = 8;
export const CUT_COLLECTION = 'ch.geodienste.av.cut';
/** How far a cut reaches over the edge of its block, m. */
export const CUT_MARGIN = 100;

/** The kinds of the table `cover`, in the order of its rows, by the class of the survey. */
export const COVER_KINDS = { Strasse_Weg: 'road', Trottoir: 'pavement', Verkehrsinsel: 'island', uebrige_befestigte: 'paved', Reben: 'vineyard' } as const;
export type CoverKind = (typeof COVER_KINDS)[keyof typeof COVER_KINDS];

/**
 * The classes that are measured. Motorways, expressways, ramps, access roads
 * and squares never are. One carriageway of a divided road and a roundabout
 * have rules of their own, as their lines run along the inner edge.
 */
export const MEASURED_CLASSES: ReadonlySet<string> = new Set(['3m Strasse', '4m Strasse', '6m Strasse', '8m Strasse', '10m Strasse']);

/** How a width was found: measured, at the lower or upper limit of its class, that of the roads at the ends of a bridge or a tunnel, or that of the roads beside a short piece. */
export type WidthSource = 'measured' | 'least' | 'most' | 'structure' | 'between';

/** A row of the table `road_width`: the width of a swissTLM3D line, measured in the survey (widths.ts). */
export interface RoadWidth {
  /** The swissTLM3D line. */
  uuid: string;
  width: number;
  /** Share of the stations that were valid. */
  share: number;
  source: WidthSource;
  /** Share of the line's own valid stations whose width differs from `width` by at most 0.5 m; only where the line has some. */
  close?: number;
}

/**
 * How far the road area of the survey reaches to the right of the line of a
 * motorway's carriageway, which runs along its inner edge, m: at places evenly
 * along the line, one about every PAVED_STEP metres, each in the middle of its
 * part; null where the survey does not say it.
 */
export type PavedReach = readonly (number | null)[];
export const PAVED_STEP = 10;
/** The table with it: `uuid` and `reach`, the numbers with a comma between them. A cut from before it existed has none, and is still read. */
export const PAVED_TABLE = 'road_paved';

/** A cut on disk and what the manifest says about it: what a build with the survey gets. */
export interface CutFile {
  file: string;
  cut: SurveyCut;
}

/** The measured widths of a cut, by the `uuid` of their lines. */
export function readRoadWidths(file: string): Map<string, RoadWidth> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = db.prepare('SELECT uuid, width, share, source, close FROM road_width').all() as unknown as (Omit<RoadWidth, 'close'> & { close: number | null })[];
    return new Map(rows.map(({ close, ...r }) => [r.uuid, { ...r, ...(close === null ? {} : { close }) }]));
  } finally {
    db.close();
  }
}

/** The paved reach of the carriageways of motorways in a cut, by the `uuid` of their lines. */
export function readPaved(file: string): Map<string, PavedReach> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (!db.prepare('SELECT name FROM sqlite_master WHERE name = ?').get(PAVED_TABLE)) return new Map();
    const rows = db.prepare(`SELECT uuid, reach FROM ${PAVED_TABLE}`).all() as { uuid: string; reach: string }[];
    return new Map(rows.map((r) => [r.uuid, r.reach.split(',').map((v) => (v ? Number(v) : null))]));
  } finally {
    db.close();
  }
}

/**
 * Where the survey has data: one bit per cell of `cell` metres, set when the
 * centre of the cell lies in the land cover of the survey, whatever its
 * class. Bit `row * cols + col`, the lowest bit of a byte first; columns go
 * east and rows north from (minE, minN), LV95.
 */
export interface Coverage {
  minE: number;
  minN: number;
  cols: number;
  rows: number;
  cell: number;
  bits: Uint8Array;
}

export const COVERAGE_CELL = 10;

export function emptyCoverage(rect: Rect): Coverage {
  const cols = Math.round((rect.maxE - rect.minE) / COVERAGE_CELL);
  const rows = Math.round((rect.maxN - rect.minN) / COVERAGE_CELL);
  return { minE: rect.minE, minN: rect.minN, cols, rows, cell: COVERAGE_CELL, bits: new Uint8Array(Math.ceil((cols * rows) / 8)) };
}

/** Whether the survey decides at (e, n); false outside the grid. */
export function isCovered(c: Coverage, e: number, n: number): boolean {
  const col = Math.floor((e - c.minE) / c.cell);
  const row = Math.floor((n - c.minN) / c.cell);
  if (col < 0 || row < 0 || col >= c.cols || row >= c.rows) return false;
  const i = row * c.cols + col;
  return (c.bits[i >> 3]! & (1 << (i & 7))) !== 0;
}

/** The coverage grid of a cut. */
export function readCoverage(file: string): Coverage {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare('SELECT min_e AS minE, min_n AS minN, cols, rows, cell, bits FROM coverage').get() as unknown as Coverage;
  } finally {
    db.close();
  }
}
