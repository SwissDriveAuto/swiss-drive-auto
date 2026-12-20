#!/usr/bin/env node
/**
 * osm-import — makes the map build's source files for a square anywhere in
 * the world from open data: OpenStreetMap (an `.osm.pbf` extract), Copernicus
 * heights, Sentinel-2 imagery and ESA WorldCover. See README.md.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { strToU8, zipSync } from 'fflate';
import type { Rect } from '../lib/geometry.ts';
import { localToWgs84, type LocalFrame } from '../lib/tmerc.ts';
import { ADDRESSES_COLLECTION, BUILDINGS_COLLECTION, IMAGERY_COLLECTION, ROADS_COLLECTION, TERRAIN_COLLECTION } from '../map/sources.ts';
import { buildings, builtShare, cityGml, type BuildingModel } from './buildings.ts';
import { addresses, landTables, LocalMap, maskPolygons, maskRings, municipalities, signedArea, type Row } from './features.ts';
import { addressCsv, heightTiff, rgbTiff, SourcePackage } from './package.ts';
import { readExtract } from './pbf.ts';
import { bareGround, copernicusHeights, findScene, frameBbox, sampleRaster, sentinelColours, treeCover } from './rasters.ts';
import { pavements, roadTables } from './roads.ts';

const USAGE = `Usage: osm-import --osm <file.osm.pbf> --center <lat,lon> --size <km> --out <data-dir> [options]

Makes the source files of a world package for a square outside Switzerland.
Build and play it with the commands it prints at the end.

Options:
  --osm <path>       OpenStreetMap extract that holds the area (e.g. a country from download.geofabrik.de).
  --center <lat,lon> Centre of the square, WGS84 degrees.
  --size <km>        Side of the square, whole kilometres (rounded up to an even number; 16 fills one root tile).
  --out <dir>        Data folder to write (its swisstopo/ subfolder and area.json), e.g. data/osm-<name>.
  --imagery <url>    True-colour GeoTIFF of a Sentinel-2 scene (default: the least cloudy one of the last two summers).
  -h, --help         Show this help.`;

/** Where the square's centre lies in the local frame: far from the Swiss coordinates, whole kilometres of four digits. */
const ORIGIN = { e0: 5_500_000, n0: 5_200_000 };
/** Ground size of the height and image pixels written, m. */
const GSD = 10;
const KM = 1000;
/** Side of a building sheet, m. */
const SHEET = 4000;
/** Pixels per km side of the tree cover. */
const COVER = 100;

const CREDITS = [
  '© OpenStreetMap contributors (ODbL)',
  'Copernicus DEM © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved',
  'ESA WorldCover 2021 © ESA WorldCover project (CC BY 4.0)',
];

export async function run(argv: string[], log: (line: string) => void = console.log): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { osm: { type: 'string' }, center: { type: 'string' }, size: { type: 'string' }, out: { type: 'string' }, imagery: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  const [lat, lon] = (values.center ?? '').split(',').map(Number);
  if (values.help || !values.osm || !values.out || !values.size || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    log(USAGE);
    return values.help ? 0 : 1;
  }
  const half = Math.ceil(Number(values.size) / 2) * KM;
  if (!(half > 0)) throw new Error('--size is a number of kilometres');
  const frame: LocalFrame = { kind: 'tmerc', lat0: lat!, lon0: lon!, ...ORIGIN };
  const area: Rect = { minE: ORIGIN.e0 - half, minN: ORIGIN.n0 - half, maxE: ORIGIN.e0 + half, maxN: ORIGIN.n0 + half };
  // one ring of 1 km cells more, so the tiles at the edge have heights on both sides
  const wide: Rect = { minE: area.minE - KM, minN: area.minN - KM, maxE: area.maxE + KM, maxN: area.maxN + KM };
  const out = path.resolve(values.out);
  await checkOutput(path.join(out, 'swisstopo'));

  const osm = await readExtract(path.resolve(values.osm), frameBbox(frame, area, 300), log);
  const map = new LocalMap(osm, frame);
  const date = osm.date ?? new Date().toISOString();

  // ---- the ground: the surface model without its roofs
  const bbox = frameBbox(frame, wide, 500);
  const surface = await copernicusHeights(bbox);
  const built = new Float32Array(surface.width * surface.height);
  const pixelArea = surface.dx * surface.dy * 111_320 ** 2 * Math.cos((lat! * Math.PI) / 180);
  for (const a of map.areas((t) => !!t.building)) {
    const ring = a.polygons[0]?.[0];
    if (!ring) continue;
    const node = a.id.startsWith('r') ? undefined : osm.ways.get(Number(a.id.slice(1)))?.refs[0];
    const g = node === undefined ? undefined : osm.positions.get(node);
    if (!g) continue;
    const c = Math.floor((g[0] - surface.x0) / surface.dx);
    const r = Math.floor((surface.y0 - g[1]) / surface.dy);
    const share = Math.abs(signedArea(ring)) / pixelArea;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (c + x >= 0 && r + y >= 0 && c + x < surface.width && r + y < surface.height) built[(r + y) * surface.width + c + x]! += share / 9;
  }
  // a twentieth of the ground built over is enough to lift a 30 m pixel
  const terrain = bareGround(surface, (c, r) => built[r * surface.width + c]! / 0.05);
  // the grid the tiles hold, so roads and buildings stand on the same ground as the terrain
  const cols = (wide.maxE - wide.minE) / GSD;
  const heights = new Float32Array(cols * cols);
  for (let r = 0; r < cols; r++)
    for (let c = 0; c < cols; c++) {
      const g = localToWgs84(frame, { e: wide.minE + (c + 0.5) * GSD, n: wide.maxN - (r + 0.5) * GSD });
      heights[r * cols + c] = sampleRaster(terrain, g.lon, g.lat, 0, true);
    }
  const grid = { x0: wide.minE, y0: wide.maxN, dx: GSD, dy: GSD, width: cols, height: cols, bands: 1, data: heights };
  const ground = (e: number, n: number): number => sampleRaster(grid, e, n);
  log(`terrain: ${Math.min(...sampled(heights)).toFixed(0)} to ${Math.max(...sampled(heights)).toFixed(0)} m`);

  // ---- the vector data
  const land = landTables(map);
  const municipality = municipalities(land);
  const roads = roadTables(map, ground, municipality);
  const volumes = buildings(map, ground);
  const paved = pavements(roads.tables.tlm_strassen_strasse!, builtShare(volumes.outlines));
  land.tlm_areale_verkehrsareal!.unshift(...paved);
  const trees = await treeCover(frame, wide);
  const wooded: Row[] = [];
  for (let e = area.minE; e < area.maxE; e += KM)
    for (let n = area.minN; n < area.maxN; n += KM) {
      const rect = { minE: e, minN: n, maxE: e + KM, maxN: n + KM };
      const mask = new Uint8Array(COVER * COVER);
      for (let r = 0; r < COVER; r++) for (let c = 0; c < COVER; c++) if (trees(e + ((c + 0.5) * KM) / COVER, n + KM - ((r + 0.5) * KM) / COVER)) mask[r * COVER + c] = 1;
      for (const p of maskPolygons(maskRings(mask, COVER, rect))) wooded.push({ values: { objektart: 'Wald' }, polygons: [p] });
    }
  land.tlm_bb_bodenbedeckung!.unshift(...wooded);
  const addressList = addresses(map, municipality);
  const tables = { ...land, ...roads.tables, tlm_bauten_gebaeude_footprint: volumes.outlines.map((p): Row => ({ values: { objektart: 'Gebaeude' }, polygons: [p] })) };
  log(`roads: ${roads.stats.segments} lines, ${roads.stats.bridges} on bridges, ${roads.stats.raised} on ramps, ${roads.stats.tunnels} in tunnels`);
  log(`buildings: ${volumes.models.length}, ${volumes.estimated} of them with an estimated height; ${addressList.length} addresses`);

  // ---- the files
  const pkg = new SourcePackage(path.join(out, 'swisstopo'));
  const scene = values.imagery ? { url: values.imagery, id: path.basename(path.dirname(values.imagery)), date: /_(\d{4})(\d\d)(\d\d)_/.exec(values.imagery)?.slice(1).join('-') ?? date } : await findScene(bbox, `${new Date().getFullYear() - 1}-05-01T00:00:00Z`, new Date().toISOString());
  log(`imagery: Sentinel-2 scene ${scene.id}`);
  const colour = await sentinelColours(scene.url, frame, wide);
  for (let e = wide.minE; e < wide.maxE; e += KM)
    for (let n = wide.minN; n < wide.maxN; n += KM) {
      const cell = `${e / KM}-${n / KM}_${GSD}_2056`;
      await pkg.add(TERRAIN_COLLECTION, 'terrain', `glo30_${cell}.tif`, heightTiff(e, n + KM, GSD, KM / GSD, ground), '2021-01-01T00:00:00Z');
      await pkg.add(IMAGERY_COLLECTION, 'imagery', `sentinel2_${cell}.tif`, rgbTiff(e, n + KM, GSD, KM / GSD, colour), scene.date);
    }
  const sheets = new Map<string, BuildingModel[]>();
  for (const m of volumes.models) {
    const [e, n] = m.roofs[0]![0]![0]!;
    const k = `${Math.floor((e - area.minE) / SHEET)}-${Math.floor((n - area.minN) / SHEET)}`;
    const list = sheets.get(k) ?? [];
    list.push(m);
    sheets.set(k, list);
  }
  for (const [k, models] of sheets) await pkg.add(BUILDINGS_COLLECTION, 'buildings', `osm_buildings_${k}.citygml.zip`, zipSync({ 'sheet.gml': strToU8(cityGml(models)) }, { level: 6 }), date);
  await pkg.addTables(ROADS_COLLECTION, 'roads', tables, date);
  if (addressList.length) await pkg.add(ADDRESSES_COLLECTION, 'addresses', 'osm_addresses.csv.zip', zipSync({ 'addresses.csv': strToU8(addressCsv(addressList)) }), date);
  await pkg.finish({
    source: 'osm-import',
    open: {
      frame,
      attribution: [...CREDITS, `Contains modified Copernicus Sentinel data ${scene.date.slice(0, 4)}`].join('; '),
      datasets: { [TERRAIN_COLLECTION]: 'Copernicus DEM GLO-30', [IMAGERY_COLLECTION]: 'Sentinel-2', [BUILDINGS_COLLECTION]: 'OpenStreetMap buildings', [ROADS_COLLECTION]: 'OpenStreetMap and ESA WorldCover', [ADDRESSES_COLLECTION]: 'OpenStreetMap addresses' },
    },
  });
  await mkdir(out, { recursive: true });
  const areaFile = path.join(out, 'area.json');
  await writeFile(areaFile, `${JSON.stringify({ aoi: { center_lv95_e: ORIGIN.e0, center_lv95_n: ORIGIN.n0, size_m: half * 2 } }, null, 2)}\n`);
  const show = (p: string): string => path.relative(process.cwd(), p).replaceAll('\\', '/') || '.';
  log(`\nBuild it:  npm run map:world -- --data-dir ${show(out)} --area ${show(areaFile)}`);
  log(`Play it:   npm run play -- ${path.basename(out)}`);
  return 0;
}

/**
 * The source folder written may be new, empty or one this tool wrote before:
 * never one with other files (the swisstopo downloads of a data folder),
 * whose manifest the import would replace.
 */
export async function checkOutput(dir: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
  if (!names.length) return;
  const source = await readFile(path.join(dir, 'manifest.json'), 'utf8').then(
    (text) => (JSON.parse(text) as { source?: unknown }).source,
    () => undefined,
  );
  if (source !== 'osm-import') throw new Error(`${dir} holds source files osm-import did not make: name a new folder with --out, e.g. data/osm-<name>`);
}

/** Every 50th value, enough for the log line. */
const sampled = (a: Float32Array): number[] => Array.from({ length: Math.ceil(a.length / 50) }, (_, i) => a[i * 50]!);

if (import.meta.main) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`osm-import: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    },
  );
}
