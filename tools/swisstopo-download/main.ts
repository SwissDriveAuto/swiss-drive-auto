#!/usr/bin/env node
/**
 * swisstopo-download — fetches swisstopo open data (STAC API) for a profile.
 * Dry run by default; downloads only with --yes. See README.md in this folder.
 */
import { rename } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { formatBytes, table } from '../lib/format.ts';
import { mapPool, type FetchFn, type RetryOptions } from '../lib/http.ts';
import { defaultSitePath, readSite, resolveDataDir, siteRect } from '../lib/site.ts';
import { cantonArea, rectArea, type Area } from './area.ts';
import { downloadFile, isComplete } from './download.ts';
import { readManifest, updateEntries, updateManifest } from './manifest.ts';
import { pruneCommand, readKeepList } from './prune.ts';
import { reindexEntries } from './reindex.ts';
import { planDataset, type DatasetPlan, type PlannedFile } from './plan.ts';
import { DEFAULT_CANTON, HEIGHTS, IMAGERY_QUALITIES, PROFILES, profileDatasets, type Profile } from './profiles.ts';
import { STAC_ROOT } from './stac.ts';

const MAX_CONCURRENCY = 4;

const USAGE = `Usage: swisstopo-download --profile <${Object.keys(PROFILES).join('|')}> [options]
       swisstopo-download --reindex [--data-dir <path>]
       swisstopo-download --prune [--keep <file>] [--drop <a,b>] [--yes]

Options:
  --profile <name>      ${Object.values(PROFILES)
    .map((p) => `${p.name}: ${p.description}`)
    .join('\n                        ')}
  --data-dir <path>     Data folder (contains personal/ and swisstopo/). Default: $DATA_DIR
  --site <path>         Site file for the site profile. Default: <data-dir>/personal/site.json
  --area <path>         Instead of the canton or the site: the square of this file's aoi (site.json format).
  --canton <code>       Canton for the canton profile. Default: ${DEFAULT_CANTON}
  --imagery <q>         Aerial imagery: low (SWISSIMAGE 2 m), high (10 cm) or none.
                        Default: low for the canton profile, high for the site profile.
  --heights <q>         Terrain heights: 2m or 0.5m (swissALTI3D).
                        Default: 2m for the canton profile, 0.5m for the site profile.
  --datasets <a,b>      Only these datasets of the profile (e.g. addresses). Default: all
  --concurrency <n>     Parallel requests, 1-${MAX_CONCURRENCY}. Default: ${MAX_CONCURRENCY}
  --yes                 Download. Without it, only print what would be downloaded.
  --prune               Free disk space: remove the tiles outside the keep list (and their manifest entries).
                        Dry run unless --yes. National files are kept unless named with --drop.
  --keep <file>         Keep list for --prune. Default: <data-dir>/personal/swisstopo-keep.json
  --drop <a,b>          National datasets --prune removes too: roads, addresses, heights-national, boundaries.
  --reindex             Add the downloads on disk that manifest.json does not list (no network).
  -h, --help            Show this help.`;

export interface RunOptions {
  argv: string[];
  env?: NodeJS.ProcessEnv;
  fetch?: FetchFn;
  log?: (line: string) => void;
  retry?: RetryOptions;
  stacRoot?: string;
  cantonApiUrl?: string;
}

function summarizeDates(files: readonly PlannedFile[]): string {
  const counts = new Map<string, number>();
  for (const f of files) {
    const d = f.itemDate.slice(0, 7);
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([d, n]) => (counts.size === 1 ? d : `${d}×${n}`))
    .join(' ');
}

const sum = (files: readonly PlannedFile[]) => files.reduce((s, f) => s + f.size, 0);

async function resolveArea(profile: Profile, opts: { fetch: FetchFn; dataDir: string; site?: string; area?: string; canton: string; retry?: RetryOptions; cantonApiUrl?: string }, log: (l: string) => void): Promise<Area | undefined> {
  if (opts.area) {
    const result = await readSite(opts.area);
    if (!result.ok) throw new Error(`--area: ${result.reason}`);
    return rectArea(`area (${result.site.aoi.size_m} m square from ${path.basename(opts.area)})`, siteRect(result.site));
  }
  if (profile.area === 'canton') return cantonArea(opts.fetch, opts.canton, { retry: opts.retry, apiUrl: opts.cantonApiUrl });
  const result = await readSite(opts.site ?? defaultSitePath(opts.dataDir));
  if (!result.ok) {
    log(`Skipping profile "site": ${result.reason}.`);
    return undefined;
  }
  return rectArea(`site (${result.site.aoi.size_m} m square from site.json)`, siteRect(result.site));
}

/** Runs the CLI; returns the process exit code. */
export async function run(opts: RunOptions): Promise<number> {
  const log = opts.log ?? ((l: string) => console.log(l));
  const fetchFn = opts.fetch ?? fetch;
  const { values } = parseArgs({
    args: opts.argv,
    options: {
      profile: { type: 'string' },
      'data-dir': { type: 'string' },
      site: { type: 'string' },
      area: { type: 'string' },
      canton: { type: 'string', default: DEFAULT_CANTON },
      imagery: { type: 'string' },
      heights: { type: 'string' },
      datasets: { type: 'string' },
      concurrency: { type: 'string', default: String(MAX_CONCURRENCY) },
      yes: { type: 'boolean', default: false },
      reindex: { type: 'boolean', default: false },
      prune: { type: 'boolean', default: false },
      keep: { type: 'string' },
      drop: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    log(USAGE);
    return 0;
  }
  if (values.prune) {
    const dataDir = resolveDataDir(values['data-dir'], opts.env ?? process.env);
    try {
      const keep = await readKeepList(values.keep ?? path.join(dataDir, 'personal', 'swisstopo-keep.json'));
      const drop = values.drop?.split(',').map((d) => d.trim()).filter(Boolean);
      return await pruneCommand({ swisstopoDir: path.join(dataDir, 'swisstopo'), keep, drop, yes: values.yes }, log);
    } catch (err) {
      log(err instanceof Error ? err.message : String(err));
      return 2;
    }
  }
  if (values.reindex) {
    const dir = path.join(resolveDataDir(values['data-dir'], opts.env ?? process.env), 'swisstopo');
    let manifest: Awaited<ReturnType<typeof readManifest>>;
    try {
      manifest = await readManifest(dir);
    } catch (err) {
      // unreadable: set it aside (never deleted) and rebuild every entry from the disk
      const aside = path.join(dir, `manifest.json.unreadable-${Date.now()}`);
      await rename(path.join(dir, 'manifest.json'), aside);
      log(`${err instanceof Error ? err.message : String(err)}; set aside as ${path.basename(aside)}, rebuilding from the files on disk`);
      manifest = undefined;
    }
    if (manifest?.open) {
      log(otherData(dir));
      return 2;
    }
    const known = new Set((manifest?.entries ?? []).map((e) => e.path));
    const { entries, skipped } = await reindexEntries(dir, known);
    for (const f of skipped) log(`not a known download, left out: ${f}`);
    const byDataset = new Map<string, number>();
    for (const e of entries) byDataset.set(e.dataset, (byDataset.get(e.dataset) ?? 0) + 1);
    log(`${known.size} entries in the manifest; ${entries.length} downloads on disk not listed${entries.length ? `: ${[...byDataset].map(([d, n]) => `${n} ${d}`).join(', ')}` : ''}`);
    if (entries.length) {
      await updateEntries(dir, entries, manifest?.source ?? STAC_ROOT);
      log(`Manifest: ${path.join(dir, 'manifest.json')} (${known.size + entries.length} entries)`);
    }
    return 0;
  }
  const profile = values.profile ? PROFILES[values.profile] : undefined;
  if (!profile) {
    log(USAGE);
    return 2;
  }
  if (values.imagery !== undefined && !(values.imagery in IMAGERY_QUALITIES)) {
    log(`--imagery must be one of ${Object.keys(IMAGERY_QUALITIES).join(', ')}`);
    return 2;
  }
  if (values.heights !== undefined && !(values.heights in HEIGHTS)) {
    log(`--heights must be one of ${Object.keys(HEIGHTS).join(', ')}`);
    return 2;
  }
  const datasets = profileDatasets(profile, { heights: values.heights, imagery: values.imagery });
  const wanted = values.datasets?.split(',').map((d) => d.trim()).filter(Boolean);
  const unknown = wanted?.filter((d) => !datasets.some((s) => s.name === d)) ?? [];
  if (unknown.length) {
    log(`unknown dataset(s) for profile "${profile.name}": ${unknown.join(', ')} (known: ${datasets.map((d) => d.name).join(', ')})`);
    return 2;
  }
  const concurrency = Number(values.concurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY) {
    log(`--concurrency must be an integer from 1 to ${MAX_CONCURRENCY}`);
    return 2;
  }
  const dataDir = resolveDataDir(values['data-dir'], opts.env ?? process.env);
  const swisstopoDir = path.join(dataDir, 'swisstopo');
  // (an unreadable manifest stops the download later, before it is written)
  if ((await readManifest(swisstopoDir).catch(() => undefined))?.open) {
    log(otherData(swisstopoDir));
    return 2;
  }

  const area = await resolveArea(profile, { fetch: fetchFn, dataDir, site: values.site, area: values.area, canton: values.canton, retry: opts.retry, cantonApiUrl: opts.cantonApiUrl }, log);
  if (!area) return 0;
  log(`Profile "${profile.name}" for ${area.label}. Querying ${opts.stacRoot ?? STAC_ROOT} …`);

  const deps = { fetch: fetchFn, stacRoot: opts.stacRoot, retry: opts.retry, concurrency };
  const plans: DatasetPlan[] = [];
  for (const spec of datasets.filter((d) => !wanted || wanted.includes(d.name))) {
    const plan = await planDataset(spec, area, deps);
    log(`  ${spec.name}: ${plan.files.length} files${plan.notes.length ? ` (${plan.notes.join('; ')})` : ''}`);
    plans.push(plan);
  }

  const rows: string[][] = [];
  for (const p of plans) {
    const present = await mapPool(p.files, 16, (f) => isComplete(swisstopoDir, f));
    const done = p.files.filter((_, i) => present[i]);
    rows.push([
      p.dataset,
      p.collection ?? '(missing)',
      String(p.files.length),
      summarizeDates(p.files),
      formatBytes(sum(p.files)),
      `${done.length} (${formatBytes(sum(done))})`,
    ]);
  }
  const all = plans.flatMap((p) => p.files);
  rows.push(['total', '', String(all.length), '', formatBytes(sum(all)), '']);
  log('');
  log(table(['dataset', 'collection', 'files', 'dataset dates', 'size', 'already present'], rows));
  log('');

  if (!values.yes) {
    log('Dry run: nothing downloaded. Re-run with --yes to download.');
    return 0;
  }
  return download(all, swisstopoDir, { fetch: fetchFn, retry: opts.retry, concurrency, log });
}

/** Files of tools/osm-import: a manifest of both would credit them to swisstopo. */
const otherData = (dir: string): string => `${dir} holds files made from other open data (osm-import): use another data folder for swisstopo's`;

async function download(
  files: PlannedFile[],
  swisstopoDir: string,
  opts: { fetch: FetchFn; retry?: RetryOptions; concurrency: number; log: (l: string) => void },
): Promise<number> {
  const { log } = opts;
  const total = sum(files);
  let bytes = 0;
  let finished = 0;
  const ok: PlannedFile[] = [];
  const failed: { file: PlannedFile; error: string }[] = [];
  const started = Date.now();
  const timer = setInterval(() => {
    const s = (Date.now() - started) / 1000;
    log(`  … ${finished}/${files.length} files, ${formatBytes(bytes)} new this run, ${formatBytes(bytes / s)}/s`);
  }, 30_000);
  const source = STAC_ROOT;
  try {
    await mapPool(files, opts.concurrency, async (f) => {
      try {
        await downloadFile(swisstopoDir, f, {
          fetch: opts.fetch,
          retry: {
            ...opts.retry,
            onRetry: (n, err) => log(`  retry ${n} ${f.relPath}: ${err instanceof Error ? err.message : String(err)}`),
          },
          onBytes: (n) => (bytes += n),
        });
        ok.push(f);
      } catch (err) {
        failed.push({ file: f, error: err instanceof Error ? err.message : String(err) });
        log(`  FAILED ${f.relPath}: ${failed.at(-1)!.error}`);
      }
      finished++;
      if (finished % 100 === 0) await updateManifest(swisstopoDir, ok, source);
    });
  } finally {
    clearInterval(timer);
    await updateManifest(swisstopoDir, ok, source);
  }
  log(`Done: ${ok.length}/${files.length} files complete (${formatBytes(sum(ok))} of ${formatBytes(total)}), ${formatBytes(bytes)} downloaded this run.`);
  log(`Manifest: ${path.join(swisstopoDir, 'manifest.json')}`);
  if (failed.length) {
    log(`${failed.length} files failed:`);
    for (const { file, error } of failed) log(`  ${file.relPath}: ${error}`);
    return 1;
  }
  return 0;
}

if (import.meta.main) {
  run({ argv: process.argv.slice(2) }).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
