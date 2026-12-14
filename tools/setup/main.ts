/**
 * Setup for a fresh clone: checks Node, downloads the swisstopo data for a
 * canton (or an area file) and builds the world package into
 * data/world-<name>. Without --yes it shows the download plan (what is
 * already on disk included) and stops.
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { formatBytes } from '../lib/format.ts';
import { run as download } from '../swisstopo-download/main.ts';
import { run as village } from '../village/main.ts';

export const MIN_NODE = [24, 2] as const;
const REPO_DATA = path.resolve(import.meta.dirname, '..', '..', 'data');

const USAGE = `Usage: npm run setup -- (--canton <code> | --area <file>) [options]

Downloads the swisstopo open data for a canton (or the square of an area file
in the site.json format) and builds a world package for the viewer in
<data-dir>/world-<name>. Without --yes it only shows what would be downloaded
(and what is already on disk) and stops. Both steps resume when run again.

Options:
  --canton <code>    Two-letter canton code, e.g. TI.
  --area <file>      Instead of a canton: the aoi square of this file.
  --imagery <q>      low (SWISSIMAGE 2 m, default), high (10 cm, large) or none.
  --heights <q>      2m (default) or 0.5m (large).
  --base <kind>      national (default): the rest of Switzerland around it, coarse, with its
                     motorways and main roads; none: only the canton or area.
  --data-dir <path>  Data folder (default VT_DATA_DIR, else ./data of the repository).
  --jobs <n>         Build jobs at once (default: CPU cores - 2).
  --yes              Download and build; without it, a dry run.
  -h, --help         Show this help.

Then: VT_VILLAGE_DIR=data/world-<name> npm run viewer:dev`;

/** Whether `version` (e.g. "v24.2.0") is at least MIN_NODE. */
export function nodeOk(version: string): boolean {
  const [major = 0, minor = 0] = version.replace(/^v/, '').split('.').map(Number);
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

/** Bytes under `dir`, recursively (links not followed). */
async function du(dir: string): Promise<number> {
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await du(p);
    else if (e.isFile()) total += (await stat(p)).size;
  }
  return total;
}

export interface SetupOptions {
  argv: string[];
  log?: (line: string) => void;
  nodeVersion?: string;
  /** The two steps, replaceable in tests. */
  download?: (argv: string[]) => Promise<number>;
  build?: (argv: string[]) => Promise<number>;
}

export async function run(opts: SetupOptions): Promise<number> {
  const log = opts.log ?? console.log;
  const { values } = parseArgs({
    args: opts.argv,
    options: {
      canton: { type: 'string' },
      area: { type: 'string' },
      imagery: { type: 'string', default: 'low' },
      heights: { type: 'string', default: '2m' },
      base: { type: 'string', default: 'national' },
      'data-dir': { type: 'string' },
      jobs: { type: 'string' },
      yes: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    log(USAGE);
    return 0;
  }
  const nodeVersion = opts.nodeVersion ?? process.version;
  if (!nodeOk(nodeVersion)) {
    log(`Node ${MIN_NODE.join('.')} or newer is needed (it runs the TypeScript tools directly); this is ${nodeVersion}.`);
    return 2;
  }
  if (values.base !== 'national' && values.base !== 'none') {
    log('--base is national or none');
    return 2;
  }
  if (!values.canton === !values.area) {
    log(USAGE);
    return 2;
  }
  const dataDir = path.resolve(values['data-dir'] ?? process.env.VT_DATA_DIR ?? REPO_DATA);
  const name = values.canton ? values.canton.toLowerCase() : path.basename(values.area!, path.extname(values.area!));
  const out = path.join(dataDir, `world-${name}`);
  const where = values.canton ? ['--canton', values.canton] : ['--area', values.area!];
  const common = ['--data-dir', dataDir];

  log(`Node ${nodeVersion}: fine. Data folder ${dataDir}.`);
  log(`Step 1 of 2: swisstopo data (${values.canton ? `canton ${values.canton}` : `area ${values.area}`}, imagery ${values.imagery}, heights ${values.heights})`);
  const dl = opts.download ?? ((argv) => download({ argv }));
  const code = await dl(['--profile', 'canton', ...where, '--imagery', values.imagery, '--heights', values.heights, ...common, ...(values.yes ? ['--yes'] : [])]);
  if (code !== 0) return code;
  if (!values.yes) {
    log(`Step 2 of 2 would build the world package into ${out} (several hours for a whole canton; it resumes when run again).`);
    log('Dry run: nothing downloaded or built. Run again with --yes.');
    return 0;
  }

  log(`Step 2 of 2: world package ${out}`);
  const build = opts.build ?? ((argv) => village(argv));
  const built = await build(['world', ...where, '--out', out, '--base', values.base, ...common, ...(values.jobs ? ['--jobs', values.jobs] : [])]);
  if (built !== 0) return built;

  const layers = (await readdir(out, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && !e.name.startsWith('.'));
  const sizes = await Promise.all(layers.map(async (e) => [e.name, await du(path.join(out, e.name))] as const));
  for (const [layer, bytes] of sizes) log(`  ${layer.padEnd(12)} ${formatBytes(bytes)}`);
  log(`  ${'total'.padEnd(12)} ${formatBytes(sizes.reduce((t, [, b]) => t + b, 0))}`);
  log('');
  const rel = path.relative(process.cwd(), out);
  log(`Done. Start the viewer: VT_VILLAGE_DIR=${rel.startsWith('..') ? out : rel} npm run viewer:dev`);
  return 0;
}

if (import.meta.main) {
  run({ argv: process.argv.slice(2) }).then(
    (code) => (process.exitCode = code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    },
  );
}
