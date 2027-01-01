/**
 * Map block tools (`tools/blocks/README.md` "Map blocks").
 *
 *   npm run blocks -- list     <selection>            the blocks and cells of a selection, and what is built
 *   npm run blocks -- download <selection> [--yes]    the swisstopo data of the blocks, one block at a time
 *   npm run blocks -- download --survey <selection> [--yes]   the cadastral survey of its cantons (../survey/download.ts)
 *   npm run blocks -- survey-cut <selection> [--yes]  the survey cut into one file per block (../survey/cut.ts)
 *   npm run blocks -- osm-cut  <selection> [--yes]    what the build takes from OpenStreetMap, one file per block (../osm-additions/cut.ts)
 *   npm run blocks -- build    <selection> [--yes]    the blocks into <map dir>/<block id>
 *   npm run blocks -- overview                        the overview map for the block picker (overview.ts)
 *   npm run blocks -- countries                       the coarse borders of the neighbours (country-borders.ts)
 *   npm run blocks -- municipalities                  the borders of the municipalities (municipalities.ts)
 *   npm run blocks -- race-build [--blocks <ids>] [--yes]   the race build of built blocks, without building (../map/world/race-build.ts)
 *   npm run blocks -- publish --blocks <ids> --to <s3|dir:path> [--yes]   built blocks to object storage (publish.ts)
 */
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { BLOCK_SIZE, type Block } from '../lib/blocks.ts';
import { polygonIntersectsRect, type MultiPolygon, type Rect } from '../lib/geometry.ts';
import { defaultSitePath, readSite, resolveDataDir } from '../lib/site.ts';
import { run as download } from '../swisstopo-download/main.ts';
import { ADDITIONS_COLLECTION, readSwisstopoFiles } from '../map/sources.ts';
import { CANTONS, cantonOutline } from '../map/world/region.ts';
import { cutRect, cutSurvey } from '../survey/cut.ts';
import { downloadSurvey, type WantedCanton } from '../survey/download.ts';
import { CUT_COLLECTION } from '../survey/format.ts';
import { surveyEntries } from '../survey/source.ts';
import { cutBlockAdditions } from '../osm-additions/cut.ts';
import { cutOf } from '../osm-import/cut.ts';
import { readManifest } from '../swisstopo-download/manifest.ts';
import { termsOf } from '../lib/source-terms.ts';
import { extractFirstEntry } from '../map/zip.ts';
import { withPackage, writeRaceBuild } from '../map/world/race-build.ts';
import type { WorldManifest } from '../map/world/types.ts';
import { LAYERS as BUILD_LAYERS, parseLayers, type Layer as BuildLayer } from '../map/world/build.ts';
import { BLOCK_FILE, buildBlocks, readBlockState } from './build.ts';
import { ABROAD_CODES, blockNamesModule, blocksToName, nameBlocks, namedPlaces } from './block-names.ts';
import { gridBlocks } from './grid-blocks.ts';
import { downloadKnownPlaces, knownPlacesJson, type KnownPlaces } from './known-places.ts';
import type { Overview } from './overview-format.ts';
import { COUNTRIES_URL, countryBordersModule } from './country-borders.ts';
import { municipalitiesModule, readMunicipalityAreas } from './municipalities.ts';
import { borderModule, buildCountryPlaces, buildOverview } from './overview.ts';
import { DEFAULT_LAYERS, LAYERS, publishBlocks, type Layer, type PublishResult } from './publish.ts';
import { createLocalStore } from '../storage/local.ts';
import { storeFromEnv } from '../storage/s3.ts';
import type { ObjectWriter } from '../storage/types.ts';
import { resolveSelection, type Selection } from './select.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');
export const BLOCK_NAMES_MODULE = path.join(REPO, 'viewer', 'src', 'block-names-data.ts');
export const KNOWN_PLACES_FILE = path.join(REPO, 'tools', 'blocks', 'known-places.json');
export const OVERVIEW_FILE = path.join(REPO, 'viewer', 'public', 'ch-overview.json');
/** The country's places beside it (`buildCountryPlaces`). */
export const COUNTRY_PLACES_FILE = path.join(REPO, 'viewer', 'public', 'ch-places.json');

/** The national border in the engine (`borderModule`). */
export const MUNICIPALITIES_MODULE = path.join(REPO, 'viewer', 'src', 'municipalities-data.ts');
export const COUNTRY_BORDERS_MODULE = path.join(REPO, 'viewer', 'src', 'country-borders.ts');
export const BORDER_MODULE = path.join(REPO, 'viewer', 'src', 'swiss-border.ts');

const USAGE = `Usage: npm run blocks -- <command> [selection] [options]

Switzerland is cut into map blocks of 16 km on a fixed grid, named by their
south-west corner in km (e.g. 2592-1200). A selection picks blocks:

  --canton <A,B>     Cantons by code: their 1 km cells plus a margin, over the blocks they touch.
  --blocks <ids>     Whole blocks by id, comma-separated.
  --around <where>   Whole blocks of the square around a point: "site" (site.json) or "E,N" (LV95 m).
  --radius <m>       Half the side of that square, m (default 8000).
  --area <path>      The 1 km cells listed in a file (the area.json of "npm run osm:import -- --frame lv95").
  --margin <km>      Cells added around a canton, km (default 1).

Commands:
  list               The blocks of the selection, their cells and what is built.
  download           Download their swisstopo data, one block at a time (dry run without --yes).
  download --survey  Instead: the cadastral survey (geodienste.ch) of the cantons named with --canton,
                     or of the cantons of the blocks: one file per canton, at most once a day.
  survey-cut         Cut the downloaded survey into one small file per block (only with --yes).
  osm-cut            Cut the crossings, lamps, traffic lights, benches, fountains, bus stops, speed tables, street-side parking, squares,
                     sports pitches and airports, and the lanes and widths of the roads, of OpenStreetMap out of the extract of each block
                     ("npm run osm:import -- cut") into one small file per block (only with --yes).
  build              Build them into <map dir>/<block id> (only with --yes; resumes when run again).
                     Without --yes, list the jobs of each layer.
  build --layers <a,b>   Build only these layers of blocks that are built already, with the cells that each has;
                     the other layers stay. Rebuild in a copy of the block folders (--map-dir).
  overview           Write viewer/public/ch-overview.json (canton outlines, lakes, main roads).
  countries          Write viewer/src/country-borders.ts: the coarse borders of the neighbours, for the letters of race
                     names (downloads one file of Natural Earth, 13 MB).
  municipalities     Write viewer/src/municipalities-data.ts: the borders of the municipalities (once a year, when
                     swissBOUNDARIES3D changes).
  names              Write viewer/src/block-names-data.ts: a name for each block of Switzerland, from the swisstopo
                     data and known-places.json (Wikidata; --refresh downloads that again).
  race-build         Write which build of the roads and what else changes a race into the manifests of
                     blocks built before it existed, from their files; nothing is built. All built
                     blocks of <map dir>, or --blocks. <map dir> may also be one world package.
  publish            Upload built blocks (--blocks) to object storage, content-addressed, with an
                     index per revision and catalog.json (dry run without --yes; README "Publishing").
                     A block with OpenStreetMap data also uploads the files it was made from: give the
                     --data-dir of its build.

Options:
  --imagery <q>      download: low (2 m, default; roof colours), high (10 cm, large) or none.
  --aerial           build: also the aerial imagery tiles (the Y key); a block keeps it once built with it.
  --survey           build: with the road widths, pavements, traffic islands and yards of the cadastral
                     survey, in blocks with a cut (survey-cut); give it at every build of such a
                     block, or it loses them.
  --osm              build: also the objects, parking, squares, lanes and road widths of OpenStreetMap (osm-cut first); without it they are left out.
  --allow-missing-buildings  build: also where buildings are missing because their files were not downloaded or
                     have a format that the build cannot read; without it such a build stops.
  --map-dir <path>   Block folders (default <data-dir>/ch).
  --data-dir <path>  Data folder (default data/ in the repository, or DATA_DIR).
  --jobs <n>         build: jobs at once (default: CPU cores - 2).
  --to <where>       publish: s3 (S3_* and S3_PUBLISH_* from the environment or .env) or dir:<path>.
  --layers <a,b>     build: only these of ${BUILD_LAYERS.join(',')}.
                     publish: the layers (default ${DEFAULT_LAYERS.join(',')}; all: ${LAYERS.join(',')}).
  --no-activate      publish: upload and index, keep the catalog's active revisions.
  --public           publish: Cache-Control public (a public bucket or web server; default private).
  --dry-run          publish: show what would be uploaded (also the default without --yes).
  --yes              Download, build or publish; without it, show what would happen.
  -h, --help         This help.`;

export async function run(argv: string[], log: (line: string) => void = console.log): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      canton: { type: 'string' },
      blocks: { type: 'string' },
      around: { type: 'string' },
      radius: { type: 'string' },
      area: { type: 'string' },
      margin: { type: 'string' },
      imagery: { type: 'string', default: 'low' },
      aerial: { type: 'boolean', default: false },
      survey: { type: 'boolean', default: false },
      osm: { type: 'boolean', default: false },
      'map-dir': { type: 'string' },
      'data-dir': { type: 'string' },
      out: { type: 'string' },
      jobs: { type: 'string' },
      to: { type: 'string' },
      layers: { type: 'string' },
      'no-activate': { type: 'boolean', default: false },
      public: { type: 'boolean', default: false },
      'allow-missing-buildings': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      refresh: { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, ...more] = positionals;
  if (values.help || !command) {
    log(USAGE);
    return values.help ? 0 : 2;
  }
  // "--survey off" would turn the survey on: an option without a value leaves the value over
  if (more.length) {
    log(`unexpected "${more.join(' ')}": an option such as --survey or --yes takes no value; for a build without the survey, run it without --survey`);
    return 2;
  }
  const dataDir = resolveDataDir(values['data-dir'] ?? process.env.DATA_DIR ?? path.join(REPO, 'data'), {});
  const swisstopoDir = path.join(dataDir, 'swisstopo');
  if (command === 'countries') return countries(log);
  if (command === 'municipalities') return municipalities(swisstopoDir, log);
  if (command === 'overview') return overview(swisstopoDir, values.out, log);
  if (command === 'names') return names(swisstopoDir, values.refresh, log);
  if (command === 'publish') return publish(values, path.resolve(values['map-dir'] ?? path.join(dataDir, 'ch')), swisstopoDir, log);
  if (command === 'race-build') return raceBuild(values.blocks, path.resolve(values['map-dir'] ?? path.join(dataDir, 'ch')), values.yes, log);
  if (!['list', 'download', 'survey-cut', 'osm-cut', 'build'].includes(command)) {
    log(`unknown command ${command}\n\n${USAGE}`);
    return 2;
  }

  if (values.osm && command !== 'build') {
    log(`--osm belongs to build, not to ${command}`);
    return 2;
  }
  let layers: BuildLayer[] | undefined;
  if (values.layers !== undefined) {
    if (command !== 'build') {
      log(`--layers belongs to build and publish, not to ${command}`);
      return 2;
    }
    try {
      layers = parseLayers(values.layers);
    } catch (err) {
      log((err as Error).message);
      return 2;
    }
    // without it, a build of the layer takes the objects out
    if (layers.includes('objects') && !values.osm) {
      log('the layer objects needs --osm');
      return 2;
    }
    if (values.aerial && !layers.includes('imagery')) {
      log('--aerial builds the layer imagery: add it to --layers');
      return 2;
    }
  }
  if (values.survey && command !== 'download' && command !== 'build') {
    log(`--survey belongs to download and build, not to ${command}`);
    return 2;
  }
  if (values.survey && command === 'download') {
    // the cantons by their codes only: their outlines are not needed
    const { canton, ...rest } = values;
    const where = await selection(rest, dataDir, swisstopoDir, log);
    return where ? surveyDownload((canton ?? '').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean), where, swisstopoDir, values.yes, log) : 2;
  }

  const sel = await selection(values, dataDir, swisstopoDir, log);
  if (!sel) return 2;
  const blocks = resolveSelection(sel);
  if (!blocks.length) {
    log('the selection has no blocks: give --canton, --blocks, --around or --area');
    return 2;
  }
  const mapDir = path.resolve(values['map-dir'] ?? path.join(dataDir, 'ch'));

  if (command === 'list' || (command === 'build' && !values.yes)) {
    for (const s of blocks) {
      const state = await readBlockState(path.join(mapDir, s.block.id));
      const whole = s.cells.length === (BLOCK_SIZE / 1000) ** 2;
      log(`${s.block.id}  ${whole ? 'whole block' : `${s.cells.length} cells`}  ${state ? `built: ${state.cells.length} cells${state.aerial ? ', aerial' : ''}` : 'not built'}`);
    }
    log(`${blocks.length} blocks -> ${mapDir}`);
    if (command === 'list') return 0;
  }

  if (command === 'survey-cut') return surveyCut(blocks.map((s) => s.block), swisstopoDir, values.yes, log);

  if (command === 'osm-cut') return osmCut(blocks.map((s) => s.block), swisstopoDir, values.yes, log);

  if (command === 'download') {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'blocks-'));
    try {
      let failed = 0;
      for (const [i, s] of blocks.entries()) {
        log(`block ${s.block.id} (${i + 1}/${blocks.length})`);
        const area = path.join(tmp, `${s.block.id}.json`);
        await writeFile(area, JSON.stringify({ aoi: { center_lv95_e: s.block.e + BLOCK_SIZE / 2, center_lv95_n: s.block.n + BLOCK_SIZE / 2, size_m: BLOCK_SIZE } }));
        const code = await download({ argv: ['--profile', 'canton', '--area', area, '--imagery', values.imagery, '--heights', '2m', '--data-dir', dataDir, ...(values.yes ? ['--yes'] : [])], log });
        if (code !== 0) failed++;
      }
      return failed ? 1 : 0;
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  const failed = await buildBlocks(blocks, { swisstopoDir, mapDir, ...(layers ? { layers } : {}), ...(values.yes ? {} : { dryRun: true }), ...(values.aerial ? { aerial: true } : {}), ...(values.survey ? { survey: true } : {}), ...(values.osm ? { osm: true } : {}), ...(values['allow-missing-buildings'] ? { allowMissingBuildings: true } : {}), ...(values.jobs ? { jobs: Number(values.jobs) } : {}), log });
  if (!values.yes) {
    log(`Nothing built: ${failed.length ? `${failed.join(', ')} cannot be built yet (see above); the others: ` : ''}run again with --yes.`);
    return failed.length ? 1 : 0;
  }
  log(failed.length ? `not finished: ${failed.join(', ')} (run the same command again)` : `built ${blocks.length} blocks -> ${mapDir}`);
  return failed.length ? 1 : 0;
}

interface CantonOutline {
  code: string;
  polygon: MultiPolygon;
}

/** The outlines of cantons (undefined: of all); undefined, with the reason logged, without swissBOUNDARIES3D. */
async function cantonOutlines(swisstopoDir: string, codes: readonly string[] | undefined, log: (l: string) => void): Promise<CantonOutline[] | undefined> {
  const zip = (await readSwisstopoFiles(swisstopoDir, { minE: 0, minN: 0, maxE: 0, maxN: 0 })).boundaries[0];
  if (!zip) {
    log('the cantons need swissBOUNDARIES3D: npm run swisstopo:download -- --profile canton --datasets boundaries --yes');
    return undefined;
  }
  const gpkg = await extractFirstEntry(zip.file, log);
  return (codes ?? Object.keys(CANTONS)).map((code) => ({ code: code.toUpperCase(), polygon: cantonOutline(gpkg, code).polygon }));
}

const cantonsIn = (outlines: readonly CantonOutline[], rect: Rect): string[] => outlines.filter((c) => polygonIntersectsRect(c.polygon, rect)).map((c) => c.code).sort();

/** The survey of the cantons named, and of the cantons of the blocks picked in another way. */
async function surveyDownload(codes: readonly string[], where: Selection, swisstopoDir: string, yes: boolean, log: (l: string) => void): Promise<number> {
  const wanted: WantedCanton[] = [...new Set(codes)].map((code) => ({ code, named: true }));
  const blocks = resolveSelection(where);
  if (!wanted.length && !blocks.length) {
    log('the selection is empty: give --canton, --blocks, --around or --area');
    return 2;
  }
  if (blocks.length) {
    const outlines = await cantonOutlines(swisstopoDir, undefined, log);
    if (!outlines) return 2;
    const found = new Set(blocks.flatMap((s) => cantonsIn(outlines, cutRect(s.block))));
    for (const code of [...found].sort()) if (!wanted.some((w) => w.code === code)) wanted.push({ code, named: false });
  }
  const failed = await downloadSurvey({ swisstopoDir, cantons: wanted, yes, log });
  return failed.length ? 1 : 0;
}

async function surveyCut(blocks: readonly Block[], swisstopoDir: string, yes: boolean, log: (l: string) => void): Promise<number> {
  const have = surveyEntries((await readManifest(swisstopoDir))?.entries);
  if (!have.length) {
    log('no survey downloaded: npm run blocks -- download --survey --canton <A,B> --yes');
    return 1;
  }
  const outlines = await cantonOutlines(swisstopoDir, undefined, log);
  if (!outlines) return 2;
  if (!yes) {
    const dates = new Map(have.map((e) => [e.survey.canton, e.itemDate.slice(0, 10)]));
    for (const b of blocks) log(`${b.id}  ${cantonsIn(outlines, cutRect(b)).map((c) => `${c}: ${dates.get(c) ?? 'not on disk'}`).join(', ') || 'no canton'}`);
    log('Nothing cut: run again with --yes.');
    return 0;
  }
  const done = await cutSurvey({ swisstopoDir, blocks, cantonsIn: (rect) => cantonsIn(outlines, rect), log });
  log(`cut ${done.length} of ${blocks.length} blocks -> ${path.join(swisstopoDir, CUT_COLLECTION)}`);
  return 0;
}

async function osmCut(blocks: readonly Block[], swisstopoDir: string, yes: boolean, log: (l: string) => void): Promise<number> {
  const roads = (await readSwisstopoFiles(swisstopoDir, { minE: 0, minN: 0, maxE: 0, maxN: 0 })).roads[0];
  if (!roads) {
    log('osm-cut needs swissTLM3D: npm run blocks -- download');
    return 1;
  }
  if (!yes) {
    const manifest = await readManifest(swisstopoDir);
    for (const b of blocks) log(`${b.id}  extract: ${cutOf(manifest, b.id)?.itemDate.slice(0, 10) ?? 'none (npm run osm:import -- cut)'}`);
    log('Nothing cut: run again with --yes.');
    return 0;
  }
  const done = await cutBlockAdditions({ swisstopoDir, blocks, roads, log });
  log(`cut ${done.length} of ${blocks.length} blocks -> ${path.join(swisstopoDir, ADDITIONS_COLLECTION)}`);
  return done.length ? 0 : 1;
}

async function selection(values: Record<string, string | boolean | undefined>, dataDir: string, swisstopoDir: string, log: (l: string) => void): Promise<Selection | undefined> {
  const str = (k: string) => (typeof values[k] === 'string' ? (values[k] as string) : undefined);
  const list = (k: string) => (str(k) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const sel: Selection = {};
  if (str('margin') !== undefined) sel.margin = Number(str('margin'));
  if (list('blocks').length) sel.blocks = list('blocks');
  const areaFile = str('area');
  if (areaFile !== undefined) {
    const area = await readSite(areaFile);
    if (!area.ok || !area.site.cells) {
      log(`--area: ${area.ok ? `no cells listed in ${areaFile}` : area.reason}`);
      return undefined;
    }
    sel.cells = area.site.cells;
  }
  const codes = list('canton');
  if (codes.length) {
    const outlines = await cantonOutlines(swisstopoDir, codes, log);
    if (!outlines) return undefined;
    sel.cantons = outlines;
  }
  const around = str('around');
  if (around) {
    const radius = Number(str('radius') ?? 8000);
    if (around === 'site') {
      const site = await readSite(defaultSitePath(dataDir));
      if (!site.ok) {
        log(`--around site: ${site.reason}`);
        return undefined;
      }
      sel.around = [{ e: site.site.aoi.center_lv95_e, n: site.site.aoi.center_lv95_n, radius }];
    } else {
      const [e, n] = around.split(',').map(Number);
      if (!Number.isFinite(e) || !Number.isFinite(n)) {
        log('--around is "site" or "E,N" in LV95 metres');
        return undefined;
      }
      sel.around = [{ e: e!, n: n!, radius }];
    }
  }
  return sel;
}

async function publish(values: { blocks?: string; to?: string; layers?: string; 'no-activate'?: boolean; public?: boolean; 'dry-run'?: boolean; yes?: boolean }, mapDir: string, swisstopoDir: string, log: (l: string) => void): Promise<number> {
  const blocks = (values.blocks ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!blocks.length || !values.to) {
    log('publish needs --blocks <ids> and --to s3 or --to dir:<path>');
    return 2;
  }
  let store: ObjectWriter;
  if (values.to.startsWith('dir:')) store = createLocalStore({ dir: path.resolve(values.to.slice(4)), secret: 'unused', urlPrefix: '/' });
  else if (values.to === 's3') {
    if (existsSync('.env')) process.loadEnvFile('.env');
    store = storeFromEnv(process.env, 'publish');
  } else {
    log('--to is s3 or dir:<path>');
    return 2;
  }
  const layers = values.layers ? (values.layers.split(',').map((s) => s.trim()) as Layer[]) : undefined;
  const dryRun = !!values['dry-run'] || !values.yes;
  const t0 = performance.now();
  const res = await publishBlocks({ mapDir, blocks, store, swisstopoDir, ...(layers ? { layers } : {}), dryRun, activate: !values['no-activate'], publicCache: !!values.public, log });
  printPublish(res, log);
  log(`${dryRun ? 'Dry run, nothing uploaded: run again with --yes.' : `done in ${((performance.now() - t0) / 1000).toFixed(1)} s`}`);
  return 0;
}

/** `race-build`: the race build of packages whose manifest has none, or that were changed by an older version of the build. */
async function raceBuild(ids: string | undefined, mapDir: string, yes: boolean, log: (l: string) => void): Promise<number> {
  const wanted = (ids ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const dirs = existsSync(path.join(mapDir, 'manifest.json')) ? [mapDir] : (wanted.length ? wanted : existsSync(mapDir) ? (await readdir(mapDir)).sort() : []).map((id) => path.join(mapDir, id)).filter((d) => wanted.length || existsSync(path.join(d, BLOCK_FILE)));
  if (!dirs.length) {
    log(`no built blocks in ${mapDir}`);
    return 1;
  }
  let failed = 0;
  for (const dir of dirs) {
    const name = path.basename(dir);
    try {
      if (!yes) {
        const m = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')) as WorldManifest;
        log(`${name}  ${m.raceBuild ? 'has a race build' : 'no race build'}`);
        continue;
      }
      const { manifest, changed } = await withPackage(dir, () => writeRaceBuild(dir));
      log(`${name}  ${Object.entries(manifest.raceBuild![0]!.groups).map(([g, id]) => `${g} ${id}`).join(', ')}${changed ? '' : ' (as before)'}`);
    } catch (err) {
      failed++;
      log(`${name}  failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (!yes) log('Nothing written: run again with --yes.');
  return failed ? 1 : 0;
}

const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`;

function printPublish(res: PublishResult, log: (l: string) => void): void {
  for (const b of res.blocks) {
    log(`\n${b.block}  revision ${b.revision}  ${b.files} files, ${mb(b.bytes)}`);
    for (const [layer, l] of Object.entries(b.perLayer)) log(`  ${layer.padEnd(13)} ${String(l.files).padStart(6)} files ${mb(l.bytes).padStart(10)}  ${l.new} new`);
    log(`  ${res.dryRun ? 'to upload' : 'uploaded'}: ${b.uploaded} objects, ${mb(b.uploadedBytes)} (incl. manifest and index when new); already there: ${b.present}`);
    const reasons = new Map<string, number>();
    for (const e of b.excluded) reasons.set(e.reason, (reasons.get(e.reason) ?? 0) + 1);
    log(`  excluded: ${[...reasons].map(([r, n]) => `${n} ${r}`).join('; ') || 'none'}`);
    for (const e of b.excluded.filter((x) => x.reason === 'not referenced by the manifest').slice(0, 10)) log(`    unreferenced: ${e.path}`);
    log(`  manifest: removed ${b.manifestDiff.removed.join(', ') || 'nothing'}${b.manifestDiff.changed.length ? `; ${b.manifestDiff.changed.join('; ')}` : ''}`);
    log(`  credit: ${b.credits.attribution}`);
    log('  sources and terms:');
    for (const d of b.credits.datasets) log(`    ${d.dataset} ${d.dates.join('/')}: ${termsOf(d)!.flatMap((s) => s.terms).join(' ')}`);
    for (const l of b.credits.licences ?? []) log(`  under ${l.licence} as a whole (${l.url}): ${l.layers.join(', ')}. Offer these layers and the data behind them for download, free of charge (tools/blocks/README.md, "Data sources and credits")`);
    for (const d of b.data) log(`    data: ${d.name} ${mb(d.size)}${d.new ? ' new' : ''}`);
  }
  log(res.catalogWritten ? '\ncatalog.json updated' : res.dryRun ? '' : '\ncatalog.json unchanged');
}

/** The two GeoPackages of the whole country, or undefined when they are not downloaded. */
async function countryFiles(swisstopoDir: string, log: (l: string) => void): Promise<{ boundaries: string; boundariesName: string; tlm: string; tlmName: string } | undefined> {
  const files = await readSwisstopoFiles(swisstopoDir, { minE: 0, minN: 0, maxE: 0, maxN: 0 });
  const boundaries = files.boundaries[0];
  const tlm = files.roads[0];
  if (!boundaries || !tlm) {
    log('needs swissBOUNDARIES3D and swissTLM3D: npm run swisstopo:download -- --profile canton --datasets boundaries,roads --yes');
    return undefined;
  }
  return { tlm: await extractFirstEntry(tlm.file, log), tlmName: path.basename(tlm.file), boundaries: await extractFirstEntry(boundaries.file, log), boundariesName: path.basename(boundaries.file) };
}

async function names(swisstopoDir: string, refresh: boolean, log: (l: string) => void): Promise<number> {
  const files = await countryFiles(swisstopoDir, log);
  if (!files) return 1;
  if (refresh) await writeFile(KNOWN_PLACES_FILE, knownPlacesJson(await downloadKnownPlaces()));
  const known = JSON.parse(await readFile(KNOWN_PLACES_FILE, 'utf8')) as KnownPlaces;
  const blocks = gridBlocks(JSON.parse(await readFile(OVERVIEW_FILE, 'utf8')) as Overview);
  const result = nameBlocks(blocksToName(blocks.map(({ id, byCanton }) => ({ id, cantons: byCanton }))), namedPlaces(files.boundaries, files.tlm, known), ABROAD_CODES);
  await writeFile(BLOCK_NAMES_MODULE, blockNamesModule(result, `${files.boundariesName}, ${files.tlmName} and Wikidata`));
  log(`names: ${Object.keys(result).length} blocks -> ${path.relative(REPO, BLOCK_NAMES_MODULE)}`);
  return 0;
}

async function countries(log: (l: string) => void): Promise<number> {
  const res = await fetch(COUNTRIES_URL);
  if (!res.ok) throw new Error(`${COUNTRIES_URL}: HTTP ${res.status}`);
  const text = countryBordersModule((await res.json()) as Parameters<typeof countryBordersModule>[0]);
  await writeFile(COUNTRY_BORDERS_MODULE, text);
  log(`countries: ${(text.length / 1024).toFixed(0)} KB -> ${path.relative(REPO, COUNTRY_BORDERS_MODULE)}`);
  return 0;
}

async function municipalities(swisstopoDir: string, log: (l: string) => void): Promise<number> {
  const files = await countryFiles(swisstopoDir, log);
  if (!files) return 1;
  const areas = readMunicipalityAreas(files.boundaries);
  const text = municipalitiesModule(areas, files.boundariesName);
  await writeFile(MUNICIPALITIES_MODULE, text);
  log(`municipalities: ${areas.length}, ${(text.length / 1024).toFixed(0)} KB -> ${path.relative(REPO, MUNICIPALITIES_MODULE)}`);
  return 0;
}

async function overview(swisstopoDir: string, out: string | undefined, log: (l: string) => void): Promise<number> {
  const country = await countryFiles(swisstopoDir, log);
  if (!country) return 1;
  const { boundaries: boundariesGpkg, tlm: tlmGpkg } = country;
  const result = buildOverview(boundariesGpkg, tlmGpkg, { boundaries: country.boundariesName, tlm: country.tlmName });
  const file = path.resolve(out ?? OVERVIEW_FILE);
  const json = JSON.stringify(result);
  await writeFile(file, json + '\n');
  const pts = (ls: number[][]) => ls.reduce((s, l) => s + l.length / 2, 0);
  if (!out) {
    await writeFile(BORDER_MODULE, borderModule(boundariesGpkg, country.boundariesName));
    const places = buildCountryPlaces(boundariesGpkg, tlmGpkg);
    const placesJson = JSON.stringify(places);
    await writeFile(COUNTRY_PLACES_FILE, placesJson + '\n');
    log(`overview: ${places.places.length} places of the country, ${(placesJson.length / 1024).toFixed(0)} KB -> ${path.relative(REPO, COUNTRY_PLACES_FILE)}`);
  }
  log(`overview: ${result.cantons.length} cantons, ${result.lakes.length} lakes, ${result.motorways.length} motorway and ${result.mainRoads.length} main road lines (${pts(result.motorways) + pts(result.mainRoads)} points), ${(json.length / 1024).toFixed(0)} KB -> ${path.relative(REPO, file)}`);
  return 0;
}

if (import.meta.main) {
  run(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (err: unknown) => {
      console.error(`blocks: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    },
  );
}
