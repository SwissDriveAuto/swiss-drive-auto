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
import { buildWorld, defaultJobs, LAYERS, type Layer } from './world/build.ts';

function parseLayers(list: string): Layer[] {
  const out = list.split(',').map((s) => s.trim());
  const bad = out.filter((l) => !(LAYERS as readonly string[]).includes(l));
  if (bad.length) throw new Error(`unknown layer(s) ${bad.join(', ')}; use any of ${LAYERS.join(', ')}`);
  return out as Layer[];
}

const REPO_DATA = path.resolve(import.meta.dirname, '..', '..', 'data');

const USAGE = `Usage: village build [options]
       village world [options]

build: builds <out>/manifest.json and <out>/{terrain,buildings,roads}/<chunk>.glb
for the square around the site centre in <data-dir>/personal/site.json.

world: builds (or continues) a world package for a large area: a quadtree of
terrain and imagery tiles, building, far-building and road tiles and the
land cover of the game look, loaded by distance in the viewer. Incremental and resumable: run it again to continue
or to rebuild what changed. See tools/village/README.md.

Options (both):
  --data-dir <path>   Data folder with personal/ and swisstopo/ (default: VT_DATA_DIR, else ./data of the repository).
  --site <path>       Site file (default <data-dir>/personal/site.json).
  --size <m>          Side of the square, m (default the site's aoi.size_m).
  --chunk <m>         Chunk size, m (default 500).
  --out <dir>         Output folder (default <data-dir>/village, world: <data-dir>/world).
  -h, --help          Show this help.

Options (world):
  --area <path>       File with the extent (same format as site.json; its aoi square). Default: the site's aoi.
  --jobs <n>          Jobs at once (default: CPU cores - 2, fewer when memory is short).
  --max-minutes <m>   Stop starting new jobs after m minutes (run again to continue).
  --radius <m>        Build only the tiles within m metres (square) of the site centre.
  --only <e0,n0,e1,n1>  Build only the tiles overlapping this LV95 rectangle.
  --levels <a,b,..>   Build only these terrain levels (0 = roots).
  --layers <list>     Any of terrain,buildings,roads,far,map,ground,address (default all).`;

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
      area: { type: 'string' },
      jobs: { type: 'string' },
      'max-minutes': { type: 'string' },
      radius: { type: 'string' },
      only: { type: 'string' },
      levels: { type: 'string' },
      layers: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || (positionals[0] !== 'build' && positionals[0] !== 'world')) {
    log(USAGE);
    return values.help ? 0 : 1;
  }
  if (positionals[0] === 'world') return world(values, log);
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

type Values = Record<string, string | boolean | undefined>;

async function world(values: Values, log: (line: string) => void): Promise<number> {
  const str = (k: string) => (typeof values[k] === 'string' ? (values[k] as string) : undefined);
  const dataDir = resolveDataDir(str('data-dir') ?? process.env.VT_DATA_DIR ?? REPO_DATA, {});
  const site = await readSite(str('site') ?? defaultSitePath(dataDir));
  if (!site.ok) throw new Error(site.reason);
  const areaFile = str('area');
  const areaSite = areaFile ? await readSite(areaFile) : site;
  if (!areaSite.ok) throw new Error(areaSite.reason);
  const a = areaSite.site.aoi;
  const size = str('size') !== undefined ? Number(str('size')) : a.size_m;
  const area = { minE: a.center_lv95_e - size / 2, minN: a.center_lv95_n - size / 2, maxE: a.center_lv95_e + size / 2, maxN: a.center_lv95_n + size / 2 };
  const origin = { e0: Math.round(site.site.aoi.center_lv95_e), n0: Math.round(site.site.aoi.center_lv95_n) };
  const num = (k: string) => (str(k) !== undefined ? Number(str(k)) : undefined);
  let only: { minE: number; minN: number; maxE: number; maxN: number } | undefined;
  const radius = num('radius');
  if (radius !== undefined) only = { minE: origin.e0 - radius, minN: origin.n0 - radius, maxE: origin.e0 + radius, maxN: origin.n0 + radius };
  if (str('only')) {
    const v = str('only')!.split(',').map(Number);
    if (v.length !== 4 || v.some((x) => !Number.isFinite(x))) throw new Error('--only needs e0,n0,e1,n1 (LV95 metres)');
    only = { minE: Math.min(v[0]!, v[2]!), minN: Math.min(v[1]!, v[3]!), maxE: Math.max(v[0]!, v[2]!), maxN: Math.max(v[1]!, v[3]!) };
  }
  const out = path.resolve(str('out') ?? path.join(dataDir, 'world'));
  const files = await readSwisstopoFiles(path.join(dataDir, 'swisstopo'), { minE: area.minE - 20000, minN: area.minN - 20000, maxE: area.maxE + 20000, maxN: area.maxN + 20000 });
  const t0 = performance.now();
  const res = await buildWorld({
    files,
    origin,
    area,
    out,
    jobs: num('jobs') ?? defaultJobs(),
    ...(num('max-minutes') !== undefined ? { maxMinutes: num('max-minutes')! } : {}),
    ...(only ? { only } : {}),
    ...(str('levels') ? { levels: str('levels')!.split(',').map(Number) } : {}),
    ...(str('layers') ? { layers: parseLayers(str('layers')!) } : {}),
    log,
  });
  const m = res.manifest;
  log('');
  log(table(['level', 'tile', 'posts', 'image', 'built', 'planned'], m.levels.map((l) => [String(l.level), `${l.size} m`, `${l.spacing} m`, `${l.texture} px (${l.metresPerPixel.toFixed(2)} m)`, String(m.progress[l.level]!.built), String(m.progress[l.level]!.planned)])));
  log('');
  log(`terrain ${m.totals.terrainTiles} tiles, ${m.totals.terrainTriangles} triangles; buildings ${m.totals.buildings} in ${m.buildings?.tiles.length ?? 0} tiles (${m.buildingsFar?.tiles.length ?? 0} far tiles); roads ${m.totals.roadTriangles} triangles in ${m.roads?.tiles.length ?? 0} tiles`);
  if (m.map) log(`map: ${m.map.levels.map((l) => `${l.tiles.length} tiles of ${l.size / 1000} km`).join(', ')}; route graph ${m.map.counts.nodes} nodes, ${m.map.counts.edges} edges; places ${Object.entries(m.map.counts.places).map(([k, n]) => `${n} ${k}`).join(', ')}`);
  log(`package ${formatBytes(m.totals.bytes)}; this run: built ${res.run.built}, skipped ${res.run.skipped}, failed ${res.run.failed.length}, left ${res.run.left}, in ${((performance.now() - t0) / 60000).toFixed(1)} min`);
  if (res.run.left > 0) log(`not finished: run the same command again to continue`);
  return res.run.failed.length ? 1 : 0;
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
