/**
 * Map block tools. `overview` writes the tracked overview map of Switzerland
 * that the block picker draws (see overview.ts).
 *
 *   npm run blocks -- overview [--data-dir <dir>] [--out <file>]
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { resolveDataDir } from '../lib/site.ts';
import { readSwisstopoFiles } from '../village/sources.ts';
import { extractFirstEntry } from '../village/zip.ts';
import { buildOverview } from './overview.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');
export const OVERVIEW_FILE = path.join(REPO, 'viewer', 'public', 'ch-overview.json');

const USAGE = `Usage: npm run blocks -- overview [options]

Writes the overview map of Switzerland for the block picker (canton outlines,
lakes, motorways, main roads) from the downloaded swissBOUNDARIES3D and
swissTLM3D. Download them first:
  npm run swisstopo:download -- --profile canton --datasets boundaries,roads --yes

Options:
  --data-dir <path>  Data folder (default data/ in the repository, or DATA_DIR).
  --out <file>       Output (default viewer/public/ch-overview.json).
  -h, --help         This help.`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { 'data-dir': { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help || positionals[0] !== 'overview') {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }
  const dataDir = resolveDataDir(values['data-dir'] ?? process.env.DATA_DIR ?? path.join(REPO, 'data'), {});
  const files = await readSwisstopoFiles(path.join(dataDir, 'swisstopo'), { minE: 0, minN: 0, maxE: 0, maxN: 0 });
  const boundaries = files.boundaries[0];
  const tlm = files.roads[0];
  if (!boundaries || !tlm) {
    console.error('needs swissBOUNDARIES3D and swissTLM3D: npm run swisstopo:download -- --profile canton --datasets boundaries,roads --yes');
    return 1;
  }
  const log = (l: string) => console.log(l);
  const overview = buildOverview(await extractFirstEntry(boundaries.file, log), await extractFirstEntry(tlm.file, log), { boundaries: path.basename(boundaries.file), tlm: path.basename(tlm.file) });
  const out = path.resolve(values.out ?? OVERVIEW_FILE);
  const json = JSON.stringify(overview);
  await writeFile(out, json + '\n');
  const pts = (ls: number[][]) => ls.reduce((s, l) => s + l.length / 2, 0);
  log(`overview: ${overview.cantons.length} cantons, ${overview.lakes.length} lakes, ${overview.motorways.length} motorway and ${overview.mainRoads.length} main road lines (${pts(overview.motorways) + pts(overview.mainRoads)} points), ${(json.length / 1024).toFixed(0)} KB -> ${path.relative(REPO, out)}`);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
