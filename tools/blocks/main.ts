/**
 * Map block tools (spec §12, map blocks).
 *
 *   npm run blocks -- list     <selection>            the blocks and cells of a selection, and what is built
 *   npm run blocks -- download <selection> [--yes]    the swisstopo data of the blocks, one block at a time
 *   npm run blocks -- build    <selection> [--yes]    the blocks into <map dir>/<block id>
 *   npm run blocks -- overview                        the overview map for the block picker (overview.ts)
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { BLOCK_SIZE } from '../lib/blocks.ts';
import { defaultSitePath, readSite, resolveDataDir } from '../lib/site.ts';
import { run as download } from '../swisstopo-download/main.ts';
import { readSwisstopoFiles } from '../village/sources.ts';
import { cantonOutline } from '../village/world/region.ts';
import { extractFirstEntry } from '../village/zip.ts';
import { buildBlocks, readBlockState } from './build.ts';
import { buildOverview } from './overview.ts';
import { resolveSelection, type Selection } from './select.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');
export const OVERVIEW_FILE = path.join(REPO, 'viewer', 'public', 'ch-overview.json');

const USAGE = `Usage: npm run blocks -- <command> [selection] [options]

Switzerland is cut into map blocks of 16 km on a fixed grid, named by their
south-west corner in km (e.g. 2592-1200). A selection picks blocks:

  --canton <A,B>     Cantons by code: their 1 km cells plus a margin, over the blocks they touch.
  --blocks <ids>     Whole blocks by id, comma-separated.
  --around <where>   Whole blocks of the square around a point: "site" (site.json) or "E,N" (LV95 m).
  --radius <m>       Half the side of that square, m (default 8000).
  --margin <km>      Cells added around a canton, km (default 1).

Commands:
  list               The blocks of the selection, their cells and what is built.
  download           Download their swisstopo data, one block at a time (dry run without --yes).
  build              Build them into <map dir>/<block id> (only with --yes; resumes when run again).
  overview           Write viewer/public/ch-overview.json (canton outlines, lakes, main roads).

Options:
  --imagery <q>      download: low (2 m, default; roof colours), high (10 cm, large) or none.
  --aerial           build: also the aerial imagery tiles (the Y key); a block keeps it once built with it.
  --map-dir <path>   Block folders (default <data-dir>/ch).
  --data-dir <path>  Data folder (default data/ in the repository, or DATA_DIR).
  --jobs <n>         build: jobs at once (default: CPU cores - 2).
  --yes              Download or build; without it, show what would happen.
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
      margin: { type: 'string' },
      imagery: { type: 'string', default: 'low' },
      aerial: { type: 'boolean', default: false },
      'map-dir': { type: 'string' },
      'data-dir': { type: 'string' },
      out: { type: 'string' },
      jobs: { type: 'string' },
      yes: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const command = positionals[0];
  if (values.help || !command) {
    log(USAGE);
    return values.help ? 0 : 2;
  }
  const dataDir = resolveDataDir(values['data-dir'] ?? process.env.DATA_DIR ?? path.join(REPO, 'data'), {});
  const swisstopoDir = path.join(dataDir, 'swisstopo');
  if (command === 'overview') return overview(swisstopoDir, values.out, log);
  if (!['list', 'download', 'build'].includes(command)) {
    log(`unknown command ${command}\n\n${USAGE}`);
    return 2;
  }

  const sel = await selection(values, dataDir, swisstopoDir, log);
  if (!sel) return 2;
  const blocks = resolveSelection(sel);
  if (!blocks.length) {
    log('the selection has no blocks: give --canton, --blocks or --around');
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
    if (command === 'build') log('Nothing built: run again with --yes.');
    return 0;
  }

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

  const failed = await buildBlocks(blocks, { swisstopoDir, mapDir, ...(values.aerial ? { aerial: true } : {}), ...(values.jobs ? { jobs: Number(values.jobs) } : {}), log });
  log(failed.length ? `not finished: ${failed.join(', ')} (run the same command again)` : `built ${blocks.length} blocks -> ${mapDir}`);
  return failed.length ? 1 : 0;
}

async function selection(values: Record<string, string | boolean | undefined>, dataDir: string, swisstopoDir: string, log: (l: string) => void): Promise<Selection | undefined> {
  const str = (k: string) => (typeof values[k] === 'string' ? (values[k] as string) : undefined);
  const list = (k: string) => (str(k) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const sel: Selection = {};
  if (str('margin') !== undefined) sel.margin = Number(str('margin'));
  if (list('blocks').length) sel.blocks = list('blocks');
  const codes = list('canton');
  if (codes.length) {
    const zip = (await readSwisstopoFiles(swisstopoDir, { minE: 0, minN: 0, maxE: 0, maxN: 0 })).boundaries[0];
    if (!zip) {
      log('--canton needs swissBOUNDARIES3D: npm run swisstopo:download -- --profile canton --datasets boundaries --yes');
      return undefined;
    }
    const gpkg = await extractFirstEntry(zip.file, log);
    sel.cantons = codes.map((code) => ({ code: code.toUpperCase(), polygon: cantonOutline(gpkg, code).polygon }));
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

async function overview(swisstopoDir: string, out: string | undefined, log: (l: string) => void): Promise<number> {
  const files = await readSwisstopoFiles(swisstopoDir, { minE: 0, minN: 0, maxE: 0, maxN: 0 });
  const boundaries = files.boundaries[0];
  const tlm = files.roads[0];
  if (!boundaries || !tlm) {
    log('needs swissBOUNDARIES3D and swissTLM3D: npm run swisstopo:download -- --profile canton --datasets boundaries,roads --yes');
    return 1;
  }
  const result = buildOverview(await extractFirstEntry(boundaries.file, log), await extractFirstEntry(tlm.file, log), { boundaries: path.basename(boundaries.file), tlm: path.basename(tlm.file) });
  const file = path.resolve(out ?? OVERVIEW_FILE);
  const json = JSON.stringify(result);
  await writeFile(file, json + '\n');
  const pts = (ls: number[][]) => ls.reduce((s, l) => s + l.length / 2, 0);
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
