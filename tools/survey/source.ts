/**
 * The files of the Swiss cadastral survey (amtliche Vermessung, model
 * MOpublic) as the platform geodienste.ch gives them, one GeoPackage per
 * canton: their tables and class names. Only this folder knows them
 * (docs/cadastral-survey.md).
 */
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { extractEntry } from '../map/zip.ts';
import type { ManifestEntry, SurveyExtract } from '../swisstopo-download/manifest.ts';
import { SURVEY_COLLECTION } from '../lib/source-terms.ts';

/** The geometry column of every table. */
export const SURVEY_GEOMETRY = 'wkb_geometry';
/** The tables the cut reads, and their columns. `lcsf`: land cover; `sosf` and `soli`: single objects as areas and as lines. */
export const SURVEY_TABLES = { lcsf: ['Art'], sosf: ['Art', 'Gueltigkeit'], soli: ['Art', 'Gueltigkeit'] } as const;
export const WALL_CLASS = 'Mauer';
/** The classes of `lcsf` a road is measured in: the carriageway, and the islands in it. */
export const ROAD_CLASSES = { Strasse_Weg: 'road', Verkehrsinsel: 'island' } as const;
/** `Gueltigkeit` of an object that stands (`projektiert`: planned). */
export const VALID = 'gueltig';

/** A canton's file in the manifest. */
export type SurveyEntry = ManifestEntry & { survey: SurveyExtract };

export const surveyItem = (canton: string): string => `av-${canton}`;

/** The canton files on disk, by canton. */
export const surveyEntries = (entries: readonly ManifestEntry[] = []): SurveyEntry[] =>
  entries.filter((e): e is SurveyEntry => e.collection === SURVEY_COLLECTION && !!e.survey).sort((a, b) => (a.survey.canton < b.survey.canton ? -1 : 1));

/** Unzips a canton's file next to it, once, and returns the GeoPackage. */
export async function openExtract(dir: string, relPath: string, log: (line: string) => void): Promise<string> {
  const zip = path.join(dir, relPath);
  const gpkg = zip.replace(/\.zip$/, '');
  await extractEntry(zip, '.gpkg', gpkg, log);
  return gpkg;
}

/** Throws when the GeoPackage does not have the tables, the columns and the classes the cut reads (the platform changed its files). */
export function checkExtract(gpkg: string): void {
  const db = new DatabaseSync(gpkg, { readOnly: true });
  const problems: string[] = [];
  try {
    for (const [table, columns] of Object.entries(SURVEY_TABLES)) {
      const have = new Set((db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((c) => c.name));
      const missing = [SURVEY_GEOMETRY, ...columns].filter((c) => !have.has(c));
      if (!have.size) problems.push(`no table ${table}`);
      else if (missing.length) problems.push(`${table} has no column ${missing.join(', ')}`);
      if (!db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(`rtree_${table}_${SURVEY_GEOMETRY}`)) problems.push(`${table} has no R-tree index`);
    }
    if (!problems.length && !db.prepare(`SELECT 1 FROM lcsf WHERE Art = 'Strasse_Weg' LIMIT 1`).get()) problems.push('lcsf has no roads (class Strasse_Weg)');
  } finally {
    db.close();
  }
  if (problems.length) throw new Error(`${path.basename(gpkg)} is not a survey file as expected: ${problems.join('; ')}. The platform may have changed its files: see tools/survey/source.ts`);
}
