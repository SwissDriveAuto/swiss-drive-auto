/**
 * Downloads the cadastral survey of whole cantons from geodienste.ch, by
 * its STAC catalogue (never the WFS). The platform allows one download of a
 * canton's file per day (https://www.geodienste.ch/terms-of-use), so a
 * canton is fetched only when its file changed, and at most once a day.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { formatBytes } from '../lib/format.ts';
import { fetchJson, type FetchFn, type RetryOptions } from '../lib/http.ts';
import { SURVEY_COLLECTION } from '../lib/source-terms.ts';
import { downloadFile, isComplete } from '../swisstopo-download/download.ts';
import { readManifest, replaceEntries, toEntry } from '../swisstopo-download/manifest.ts';
import type { PlannedFile } from '../swisstopo-download/plan.ts';
import { STAC_ROOT, type StacItem } from '../swisstopo-download/stac.ts';
import { checkExtract, openExtract, surveyEntries, surveyItem } from './source.ts';

export const SURVEY_ROOT = 'https://www.geodienste.ch';
/** `publication_data` of a canton whose data everyone may download. */
const FREE = 'Frei erhältlich';
const ASSET = 'geopackage_zip';
/** The last request of a canton's file: written before the transfer, so one that failed counts too. */
const LAST_REQUEST = 'last-request.json';

interface Service {
  canton: string;
  publication_data: string;
  terms_of_use_data?: string | null;
}

/** A canton to download: named by the user, or found by the blocks of the selection (left out without an error when it is not free). */
export interface WantedCanton {
  code: string;
  named: boolean;
}

export interface SurveyDownloadOptions {
  swisstopoDir: string;
  cantons: readonly WantedCanton[];
  /** Download; without it, only say what would be. */
  yes: boolean;
  log: (line: string) => void;
  fetch?: FetchFn;
  retry?: RetryOptions;
  root?: string;
  now?: Date;
}

/** The day in Switzerland, where the platform counts its days. */
export const swissDay = (d: Date): string => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }).format(d);

async function lastRequest(file: string): Promise<{ day?: string; md5?: string }> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as { day: string; md5: string };
  } catch {
    return {};
  }
}

/** Downloads the cantons one after the other; returns the codes that could not be downloaded. */
export async function downloadSurvey(o: SurveyDownloadOptions): Promise<string[]> {
  const { log, swisstopoDir } = o;
  const fetchFn = o.fetch ?? fetch;
  const root = o.root ?? SURVEY_ROOT;
  const today = swissDay(o.now ?? new Date());
  const { services } = await fetchJson<{ services: Service[] }>(fetchFn, `${root}/info/services.json?base_topics=av&language=en`, o.retry);
  const failed: string[] = [];
  let planned = 0;
  for (const { code, named } of o.cantons) {
    try {
      const service = services.find((s) => s.canton === code);
      if (service?.publication_data !== FREE) {
        const why = service ? `not free (the platform says "${service.publication_data}")` : 'not offered by the platform';
        if (named) throw new Error(`refused, its survey is ${why}`);
        log(`${code}: left out, its survey is ${why}`);
        continue;
      }
      const file = await planCanton(fetchFn, root, code, o.retry);
      const known = surveyEntries(await readManifest(swisstopoDir)).find((e) => e.survey.canton === code);
      const have = `extract of ${file.itemDate.slice(0, 10)}, ${formatBytes(file.size)}`;
      if (known?.survey.md5 === file.md5 && (await isComplete(swisstopoDir, file))) {
        log(`${code}: ${have}: on disk, unchanged`);
        continue;
      }
      const marker = path.join(swisstopoDir, path.dirname(file.relPath), LAST_REQUEST);
      const last = await lastRequest(marker);
      const dest = path.join(swisstopoDir, file.relPath);
      // to go on with a transfer that stopped is still the same download, and a file that is there needs none
      const resumes = (last.md5 === file.md5 && existsSync(`${dest}.part`)) || (await isComplete(swisstopoDir, file));
      if ((last.day === today || known?.survey.downloaded === today) && !resumes) {
        log(`${code}: ${have}: not downloaded, this canton was downloaded today already and the platform allows one download a day`);
        if (!known) failed.push(code);
        continue;
      }
      planned++;
      if (!o.yes) {
        log(`${code}: ${have}: to download${known ? ` (on disk: ${known.itemDate.slice(0, 10)})` : ''}`);
        continue;
      }
      log(`${code}: ${have}: downloading…`);
      await mkdir(path.dirname(marker), { recursive: true });
      await writeFile(marker, `${JSON.stringify({ day: today, md5: file.md5 })}\n`);
      await downloadFile(swisstopoDir, file, {
        fetch: fetchFn,
        retry: { ...o.retry, onRetry: (n, err) => log(`  retry ${n}: ${err instanceof Error ? err.message : String(err)}`) },
      });
      // the manifest names the file only when the cut can read it
      checkExtract(await openExtract(swisstopoDir, file.relPath, log));
      await replaceEntries(swisstopoDir, [{ ...toEntry(file), survey: { canton: code, md5: file.md5, downloaded: today, terms: service.terms_of_use_data ?? '' } }], STAC_ROOT);
      log(`${code}: ${file.relPath}`);
      if (known && known.path !== file.relPath) log(`${code}: the older file is no longer used and may go: ${known.path}`);
    } catch (err) {
      failed.push(code);
      log(`${code}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (!o.yes && planned) log('Dry run: nothing downloaded. Run again with --yes.');
  return failed;
}

/** The canton's GeoPackage in the catalogue. A newer file gets another name, so it never replaces one that a cut may be reading. */
async function planCanton(fetchFn: FetchFn, root: string, code: string, retry?: RetryOptions): Promise<PlannedFile & { md5: string }> {
  const item = surveyItem(code);
  const { assets } = await fetchJson<StacItem>(fetchFn, `${root}/stac/collections/av/items/${item}`, retry);
  const a = assets[ASSET];
  const size = a?.['file:size'];
  if (!a?.updated || !size || !/^[0-9a-f]{32}$/.test(a.md5 ?? '')) throw new Error(`the catalogue names no complete file ${ASSET} (address, size, md5 and date)`);
  const asset = `av_${code}_${a.updated.slice(0, 10)}_${a.md5!.slice(0, 8)}.gpkg.zip`;
  return { dataset: 'survey', collection: SURVEY_COLLECTION, item, itemDate: a.updated, asset, href: a.href, size, md5: a.md5!, relPath: `${SURVEY_COLLECTION}/${code}/${asset}` };
}
