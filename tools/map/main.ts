#!/usr/bin/env node
/**
 * map — builds a world package (terrain, aerial imagery, buildings, roads,
 * map) for an area or a whole canton from the downloaded swisstopo data. See README.md.
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { formatBytes, table } from '../lib/format.ts';
import { defaultSitePath, readSite, resolveDataDir } from '../lib/site.ts';
import { readSwisstopoFiles } from './sources.ts';
import { buildWorld, defaultJobs, LAYERS, parseLayers } from './world/build.ts';
import { cantonOutline, regionCells } from './world/region.ts';
import { extractFirstEntry } from './zip.ts';

const REPO_DATA = path.resolve(import.meta.dirname, '..', '..', 'data');

const USAGE = `Usage: map world [options]

world: builds (or continues) a world package for a large area or a whole
canton: a quadtree of terrain tiles with the aerial imagery in two quality
sets, building, far-building and road tiles, the land cover of the game look,
the map and the addresses, loaded by distance in the viewer. Incremental and
resumable: run it again to continue or to rebuild what changed. See
tools/map/README.md.

Options:
  --data-dir <path>   Data folder with personal/ and swisstopo/ (default: DATA_DIR, else ./data of the repository).
  --site <path>       Site file (default <data-dir>/personal/site.json).
  --size <m>          Side of the square, m (default the site's aoi.size_m).
  --out <dir>         Output folder (default <data-dir>/world).
  -h, --help          Show this help.
  --canton <code>     A whole canton (two-letter code, e.g. TI): its outline from the downloaded
                      swissBOUNDARIES3D; tiles beyond it stay coarse. Default --out <data-dir>/world-<code>.
  --area <path>       File with the extent (same format as site.json; its aoi square). Default: the site's aoi.
  --jobs <n>          Jobs at once (default: CPU cores - 2, fewer when memory is short).
  --max-minutes <m>   Stop starting new jobs after m minutes (run again to continue).
  --radius <m>        Build only the tiles within m metres (square) of the site centre.
  --only <e0,n0,e1,n1>  Build only the tiles overlapping this LV95 rectangle.
  --levels <a,b,..>   Build only these terrain levels (0 = roots).
  --layers <list>     Any of ${LAYERS.join(',')} (default all).
  --osm               Also the street objects, lanes and road widths of OpenStreetMap (npm run blocks -- osm-cut first);
                      without it the layer objects is left out. A world of osm-import has them without it.
  --allow-missing-buildings
                      Build also where buildings are missing because their files were not downloaded or have
                      a format that the build cannot read; without it such a build stops.
  --dry-run           Only show what a run would build and skip, per kind of job.
  --base <kind>       national: the rest of the country around the area at the coarse levels, with
                      its ground cover and its motorways and main roads (needs the national heights
                      and swissBOUNDARIES3D); none: only the area. Default national when both are downloaded.

The origin (the house and the start view) is the site centre of site.json; without a site file
(a fresh clone) it is the centre of the area.`;

export async function run(argv: string[], log: (line: string) => void = console.log): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      'data-dir': { type: 'string' },
      site: { type: 'string' },
      size: { type: 'string' },
      out: { type: 'string' },
      area: { type: 'string' },
      canton: { type: 'string' },
      jobs: { type: 'string' },
      'max-minutes': { type: 'string' },
      radius: { type: 'string' },
      only: { type: 'string' },
      levels: { type: 'string' },
      layers: { type: 'string' },
      base: { type: 'string' },
      osm: { type: 'boolean' },
      'allow-missing-buildings': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals[0] !== 'world') {
    log(USAGE);
    return values.help ? 0 : 1;
  }
  return world(values, log);
}

type Values = Record<string, string | boolean | undefined>;

async function world(values: Values, log: (line: string) => void): Promise<number> {
  const str = (k: string) => (typeof values[k] === 'string' ? (values[k] as string) : undefined);
  const dataDir = resolveDataDir(str('data-dir') ?? process.env.DATA_DIR ?? REPO_DATA, {});
  const swisstopoDir = path.join(dataDir, 'swisstopo');
  const site = await readSite(str('site') ?? defaultSitePath(dataDir));
  const canton = str('canton');
  const out = path.resolve(str('out') ?? path.join(dataDir, canton ? `world-${canton.toLowerCase()}` : 'world'));
  let area: { minE: number; minN: number; maxE: number; maxN: number };
  let region: string[] | undefined;
  if (canton) {
    const all = await readSwisstopoFiles(swisstopoDir, { minE: 0, minN: 0, maxE: 0, maxN: 0 });
    const zip = all.boundaries[0];
    if (!zip) throw new Error('--canton needs swissBOUNDARIES3D: npm run swisstopo:download -- --profile canton --datasets boundaries --yes');
    const outline = cantonOutline(await extractFirstEntry(zip.file, log, path.join(out, '.cache')), canton);
    area = outline.rect;
    region = regionCells(outline.polygon);
    log(`canton ${outline.name}: ${((area.maxE - area.minE) / 1000).toFixed(1)} × ${((area.maxN - area.minN) / 1000).toFixed(1)} km around it, ${region.length} km² cells meet its outline`);
  } else {
    const areaFile = str('area');
    const areaSite = areaFile ? await readSite(areaFile) : site;
    if (!areaSite.ok) throw new Error(areaSite.reason);
    const a = areaSite.site.aoi;
    region = areaSite.site.cells;
    const size = str('size') !== undefined ? Number(str('size')) : a.size_m;
    area = { minE: a.center_lv95_e - size / 2, minN: a.center_lv95_n - size / 2, maxE: a.center_lv95_e + size / 2, maxN: a.center_lv95_n + size / 2 };
  }
  const origin = site.ok ? { e0: Math.round(site.site.aoi.center_lv95_e), n0: Math.round(site.site.aoi.center_lv95_n) } : { e0: Math.round((area.minE + area.maxE) / 2), n0: Math.round((area.minN + area.maxN) / 2) };
  if (!site.ok) log(`no site file (${site.reason}): the origin is the centre of the area`);
  const num = (k: string) => (str(k) !== undefined ? Number(str(k)) : undefined);
  let only: { minE: number; minN: number; maxE: number; maxN: number } | undefined;
  const radius = num('radius');
  if (radius !== undefined) only = { minE: origin.e0 - radius, minN: origin.n0 - radius, maxE: origin.e0 + radius, maxN: origin.n0 + radius };
  if (str('only')) {
    const v = str('only')!.split(',').map(Number);
    if (v.length !== 4 || v.some((x) => !Number.isFinite(x))) throw new Error('--only needs e0,n0,e1,n1 (LV95 metres)');
    only = { minE: Math.min(v[0]!, v[2]!), minN: Math.min(v[1]!, v[3]!), maxE: Math.max(v[0]!, v[2]!), maxN: Math.max(v[1]!, v[3]!) };
  }
  const files = await readSwisstopoFiles(swisstopoDir, { minE: area.minE - 20000, minN: area.minN - 20000, maxE: area.maxE + 20000, maxN: area.maxN + 20000 });
  const base = str('base') ?? (files.heightsNational[0] && files.boundaries[0] ? 'national' : 'none');
  if (base !== 'national' && base !== 'none') throw new Error('--base is national or none');
  if (base === 'national' && (!files.heightsNational[0] || !files.boundaries[0]))
    throw new Error('--base national needs the national heights and swissBOUNDARIES3D: npm run swisstopo:download -- --profile canton --datasets heights-national,boundaries --yes');
  const national = base === 'national' ? { heights: files.heightsNational[0]!, boundaries: files.boundaries[0]! } : undefined;
  const t0 = performance.now();
  const res = await buildWorld({
    files,
    origin,
    area,
    ...(region ? { region } : {}),
    ...(national ? { national } : {}),
    ...(values.osm ? { osm: true } : {}),
    ...(values['allow-missing-buildings'] ? { allowMissingBuildings: true } : {}),
    ...(values['dry-run'] ? { dryRun: true } : {}),
    out,
    jobs: num('jobs') ?? defaultJobs(),
    ...(num('max-minutes') !== undefined ? { maxMinutes: num('max-minutes')! } : {}),
    ...(only ? { only } : {}),
    ...(str('levels') ? { levels: str('levels')!.split(',').map(Number) } : {}),
    ...(str('layers') ? { layers: parseLayers(str('layers')!) } : {}),
    log,
  });
  if (res.preview) {
    const rows = Object.entries(res.preview).sort((a, b) => a[0].localeCompare(b[0]));
    log(table(['jobs', 'build', 'skip'], [...rows.map(([k, v]) => [k, String(v.build), String(v.skip)]), ['total', String(rows.reduce((s, [, v]) => s + v.build, 0)), String(rows.reduce((s, [, v]) => s + v.skip, 0))]]));
    log('dry run: nothing built');
    return 0;
  }
  const m = res.manifest;
  log('');
  log(table(['level', 'tile', 'posts', 'image', 'built', 'planned'], m.levels.map((l) => [String(l.level), `${l.size} m`, `${l.spacing} m`, `${l.texture} px (${l.metresPerPixel.toFixed(2)} m)`, String(m.progress[l.level]!.built), String(m.progress[l.level]!.planned)])));
  log('');
  log(`terrain ${m.totals.terrainTiles} tiles, ${m.totals.terrainTriangles} triangles; buildings ${m.totals.buildings} in ${m.buildings?.tiles.length ?? 0} tiles (${m.buildingsFar?.tiles.length ?? 0} far tiles); roads ${m.totals.roadTriangles} triangles in ${m.roads?.tiles.length ?? 0} tiles`);
  if (m.imagery) log(`imagery: low ${m.imagery.sets.low.tiles} images (levels ${m.imagery.sets.low.levels.join(', ')}, ${formatBytes(m.imagery.sets.low.bytes)}), high ${m.imagery.sets.high.tiles} images (levels ${m.imagery.sets.high.levels.join(', ')}, ${formatBytes(m.imagery.sets.high.bytes)})`);
  if (m.map) log(`map: ${m.map.levels.map((l) => `${l.tiles.length} tiles of ${l.size / 1000} km`).join(', ')}; route graph ${m.map.counts.nodes} nodes, ${m.map.counts.edges} edges; places ${Object.entries(m.map.counts.places).map(([k, n]) => `${n} ${k}`).join(', ')}`);
  log(`package ${formatBytes(m.totals.bytes)}; this run: built ${res.run.built}, skipped ${res.run.skipped}, failed ${res.run.failed.length}, left ${res.run.left}, in ${((performance.now() - t0) / 60000).toFixed(1)} min`);
  if (res.run.left > 0) log(`not finished: run the same command again to continue`);
  return res.run.failed.length ? 1 : 0;
}

if (import.meta.main) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`map: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    },
  );
}
