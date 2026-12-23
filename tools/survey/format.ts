/**
 * The cut of the cadastral survey: one GeoPackage per map block with what
 * the build reads of the survey (tools/map/README.md, "Cadastral survey").
 * Feature tables have the geometry column `geom` and an R-tree index, so
 * `featuresInRect` (tools/map/geopackage.ts) reads them.
 */
import { DatabaseSync } from 'node:sqlite';
import { formatId } from '../lib/format-id.ts';
import type { Rect } from '../lib/geometry.ts';

export const CUT_FORMAT = formatId('survey-cut');
/** Raise it when the tables or what goes into them change: the blocks are then cut again. */
export const CUT_VERSION = 1;
export const CUT_COLLECTION = 'ch.geodienste.av.cut';
/** How far a cut reaches over the edge of its block, m. */
export const CUT_MARGIN = 100;

/** The kinds of the table `cover`, in the order of its rows, by the class of the survey. */
export const COVER_KINDS = { Strasse_Weg: 'road', Trottoir: 'pavement', Verkehrsinsel: 'island', uebrige_befestigte: 'paved', Reben: 'vineyard' } as const;
export type CoverKind = (typeof COVER_KINDS)[keyof typeof COVER_KINDS];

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
