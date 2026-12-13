#!/usr/bin/env node
/**
 * village — builds the village package (terrain, aerial imagery, buildings)
 * for the site square from the downloaded swisstopo data. See README.md.
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { formatBytes, table } from '../lib/format.ts';
import { defaultSitePath, readSite, resolveDataDir } from '../lib/site.ts';
import { buildVillage } from './build.ts';
import { readSwisstopoFiles } from './sources.ts';

const REPO_DATA = path.resolve(import.meta.dirname, '..', '..', 'data');

const USAGE = `Usage: village build [options]

Builds <out>/manifest.json and <out>/{terrain,buildings,roads}/<chunk>.glb
for the square around the site centre in <data-dir>/personal/site.json.

Options:
  --data-dir <path>   Data folder with personal/ and swisstopo/ (default: VT_DATA_DIR, else ./data of the repository).
  --site <path>       Site file (default <data-dir>/personal/site.json).
  --size <m>          Side of the square, m (default the site's aoi.size_m).
  --chunk <m>         Chunk size, m (default 500).
  --out <dir>         Output folder (default <data-dir>/village).
  -h, --help          Show this help.`;

export async function run(argv: string[], log: (line: string) => void = console.log): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      'data-dir': { type: 'string' },
      site: { type: 'string' },
      size: { type: 'string' },
      chunk: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals[0] !== 'build') {
    log(USAGE);
    return values.help ? 0 : 1;
  }
  const dataDir = resolveDataDir(values['data-dir'] ?? process.env.VT_DATA_DIR ?? REPO_DATA, {});
  const siteFile = values.site ?? defaultSitePath(dataDir);
  const site = await readSite(siteFile);
  if (!site.ok) throw new Error(site.reason);
  const size = values.size !== undefined ? Number(values.size) : site.site.aoi.size_m;
  const chunkSize = values.chunk !== undefined ? Number(values.chunk) : 500;
  if (!(size > 0) || !(chunkSize > 0)) throw new Error('--size and --chunk need positive numbers of metres');
  const out = path.resolve(values.out ?? path.join(dataDir, 'village'));
  const centre = { e: site.site.aoi.center_lv95_e, n: site.site.aoi.center_lv95_n };
  const h = size / 2 + 10;
  const files = await readSwisstopoFiles(path.join(dataDir, 'swisstopo'), { minE: centre.e - h, minN: centre.n - h, maxE: centre.e + h, maxN: centre.n + h });

  const t0 = performance.now();
  log(`village build: ${size} m square around the site centre, ${chunkSize} m chunks -> ${out}`);
  const res = await buildVillage({ files, centre, size, chunkSize, out, log });
  const m = res.manifest;
  const seconds = (performance.now() - t0) / 1000;
  for (const w of res.warnings) log(`warning: ${w}`);
  const bySpacing = new Map<number, { chunks: number; tris: number; px: number; bytes: number }>();
  for (const c of m.chunks) {
    const s = bySpacing.get(c.terrain.spacing) ?? { chunks: 0, tris: 0, px: c.terrain.texture.width, bytes: 0 };
    s.chunks++;
    s.tris += c.terrain.triangles;
    s.bytes += c.terrain.texture.bytes;
    bySpacing.set(c.terrain.spacing, s);
  }
  log('');
  log(
    table(
      ['terrain', 'chunks', 'triangles', 'texture', 'JPEG'],
      [...bySpacing.entries()].map(([sp, s]) => [`${sp} m posts`, String(s.chunks), String(s.tris), `${s.px} px`, formatBytes(s.bytes)]),
    ),
  );
  log('');
  log(`chunks ${m.chunks.length}; terrain ${m.totals.terrainTriangles} triangles; buildings ${m.totals.buildings} (${m.totals.buildingsWithEgid} with EGID, ${m.totals.buildingsWithRoofColour ?? 0} with a roof colour from the imagery), ${m.totals.buildingTriangles} triangles`);
  if (m.roads) {
    log('');
    log(
      table(
        ['road class', 'width', 'lines', 'length'],
        m.roads.classes.map((c) => [c.kind, `${c.width} m`, String(c.segments), `${(c.length / 1000).toFixed(2)} km`]),
      ),
    );
    log(`roads ${m.roads.triangles} triangles; left out: ${m.roads.skipped.tunnel} tunnel(s), ${m.roads.skipped.other} other(s)`);
  }
  log(`package ${formatBytes(res.bytes)} on disk; built in ${seconds.toFixed(1)} s`);
  log(`sources: ${m.sources.map((s) => `${s.dataset} ${s.dates.join('/')} (${s.tiles})`).join('; ')}. ${m.attribution}`);
  return 0;
}

if (import.meta.main) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`village: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    },
  );
}
