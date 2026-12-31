#!/usr/bin/env node
/**
 * osm-import — makes the map build's source files for a square anywhere in
 * the world, or for cells of the Swiss grid, from open data: OpenStreetMap (an `.osm.pbf` extract), Copernicus
 * heights, Sentinel-2 imagery and ESA WorldCover. See README.md.
 */
import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { strToU8 } from 'fflate';
import { blockCells, blockRect, parseBlockId } from '../lib/blocks.ts';
import type { Converter } from '../lib/crs.ts';
import { boundingRect, rectsOverlap, signedArea, type Polygon, type Rect } from '../lib/geometry.ts';
import { COPERNICUS_DEM_CREDIT, OSM_CREDIT, sentinelCredit, WORLDCOVER_CREDIT } from '../lib/source-terms.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import { ADDRESSES_COLLECTION, BUILDINGS_COLLECTION, IMAGERY_COLLECTION, readSwisstopoFiles, ROADS_COLLECTION, TERRAIN_COLLECTION, type SwisstopoFiles } from '../map/sources.ts';
import { readManifest, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { ATTRIBUTION } from '../map/types.ts';
import { chooseCellTile } from '../map/world/mosaic.ts';
import { nationOutline } from '../map/world/national.ts';
import { builtShare } from '../map/pavements.ts';
import { readAddresses } from '../map/world/address.ts';
import { extractFirstEntry } from '../map/zip.ts';
import { filesRect } from '../blocks/build.ts';
import { cutAdditions, READ_MARGIN } from '../osm-additions/cut.ts';
import { withMargin } from '../blocks/select.ts';
import { blocksOfCells, lv95Area, parseCells, squareArea } from './area.ts';
import { buildings, cityGml, extendWalls, isBuilding, openBuildings, outlineKind, swissModel, type BuildingModel } from './buildings.ts';
import { applyLooks, parseLooks, usedLooks } from './looks.ts';
import { cutBlocks, cutOf, EXTRACT_COLLECTION } from './cut.ts';
import { addresses, type Address, inRing, landTables, LocalMap, maskPolygons, maskRings, municipalities, type Row, type Tables } from './features.ts';
import { isMapped, passagesOf } from './passages.ts';
import { crossesEdge, edgeHeights, holdEdges, MARGIN } from './edges.ts';
import { dugGround, landEnds, limitGrades } from './grades.ts';
import { addressCsv, heightTiff, rgbTiff, SourcePackage, zipOne } from './package.ts';
import { mergeExtracts, readExtract, type OsmExtract } from './pbf.ts';
import { bareGround, copernicusHeights, frameBbox, imageCell, pickScenes, sampleRaster, searchScenes, sentinelColours, landCover, TREES, type Raster, type Scene } from './rasters.ts';
import { pavements, roadTables } from './roads.ts';
import { surveyEntries } from '../survey/source.ts';
import { swissBuildings } from './swiss-buildings.ts';
import { GROUND_GSD, joinHeights, lakeAt, measureOffsets, OFFSET_MARGIN, stillWater, SwissGround, treeShare, type Seam } from './seam.ts';
import { Border, entriesFrom, filledHeights, joinGeoPackage, mostlyOutside, nearOutside, rowsOutside, STRIP_WIDTH, stripCells, swissRoads } from './strip.ts';

const USAGE = `Usage: osm-import --osm <file.osm.pbf> --center <lat,lon> --size <km> --out <data-dir> [options]
       osm-import --frame lv95 <cells> [--osm <file.osm.pbf>] --out <data-dir> [options]
       osm-import cut --osm <file.osm.pbf> <cells> --out <data-dir>
       osm-import strip <cells> [--width <km>] [--osm <file.osm.pbf>] --out <data-dir> [options]

Makes the source files of a world package from open data: a square anywhere outside Switzerland, or, with
--frame lv95, 1 km cells on the grid and the 16 km blocks of the Swiss maps. Build and play it with the
commands it prints at the end. "cut" takes one OpenStreetMap extract per block out of a larger one.
"strip" makes whole blocks across the Swiss border: the swisstopo files inside the country, open data
beyond it. It takes its cells out of those named, and reads the swisstopo files where they are.

Options:
  --osm <path>       OpenStreetMap extract that holds the area (e.g. a country from download.geofabrik.de).
                     With --frame lv95 it may be left out: the cuts in the data folder are read then.
  --center <lat,lon> Centre of the square, WGS84 degrees.
  --size <km>        Side of the square, whole kilometres (rounded up to an even number; 16 fills one root tile).
  --out <dir>        Data folder to write (its swisstopo/ subfolder and area.json), e.g. data/osm-<name>.
  --frame <frame>    local (default): a frame of its own, centred on the square. lv95: the Swiss grid, with heights near LN02.
  --imagery <url>    True-colour GeoTIFF of a Sentinel-2 scene; repeat it for an area across several tiles, the first
                     preferred where they overlap (default: the least cloudy of the last two summers, one per tile,
                     of the same day where it can be).
  --looks <file>     Facts about single buildings that the map does not have: colours, storeys, roofs (README.md, "Looks of
                     single buildings").
  --width <km>       strip: how far the open data goes beyond the border, whole kilometres (default ${STRIP_WIDTH}).
  --swiss <dir>      strip: the data folder with the swisstopo files (default data/ in the repository, or DATA_DIR).
  -h, --help         Show this help.

Cells (for --frame lv95, cut and strip; together when several are given):
  --cells <ids>      1 km cells by their south-west corner in km, comma-separated, e.g. 2600-1200,2601-1200.
  --box <a,b,c,d>    The cells that share ground with a box: minE,minN,maxE,maxN, LV95 metres.
  --blocks <ids>     Whole blocks of 16 km, e.g. 2592-1200.`;

/** Ground size of the height and image pixels written, m. */
const GSD = 10;
const KM = 1000;
/** Side of a building sheet, m. */
const SHEET = 4000;
/** Pixels per km side of the tree cover. */
const COVER = 100;
/** Spacing of the points a building's footprint is sampled at for the roof mask, m. */
const FOOTPRINT_STEP = 5;
const ROOT = path.resolve(import.meta.dirname, '..', '..');

const CREDITS = [OSM_CREDIT, COPERNICUS_DEM_CREDIT, WORLDCOVER_CREDIT];

export async function run(argv: string[], log: (line: string) => void = console.log): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { osm: { type: 'string' }, center: { type: 'string' }, size: { type: 'string' }, out: { type: 'string' }, looks: { type: 'string' }, frame: { type: 'string' }, cells: { type: 'string' }, box: { type: 'string' }, blocks: { type: 'string' }, width: { type: 'string' }, swiss: { type: 'string' }, imagery: { type: 'string', multiple: true }, help: { type: 'boolean', short: 'h' } },
  });
  const cut = positionals[0] === 'cut';
  const across = positionals[0] === 'strip';
  const command = cut || across;
  if (positionals.length > (command ? 1 : 0)) throw new Error(`unknown argument ${positionals[command ? 1 : 0]}`);
  if (!across && (values.width !== undefined || values.swiss !== undefined)) throw new Error('--width and --swiss are for the strip');
  if (values.frame !== undefined && values.frame !== 'local' && values.frame !== 'lv95') throw new Error('--frame is local or lv95');
  if (command && values.frame === 'local') throw new Error(`${positionals[0]} works on the blocks of the Swiss grid only`);
  const lv95 = command || values.frame === 'lv95';
  const named = [values.cells, values.box, values.blocks].some((v) => v !== undefined);
  const [lat, lon] = (values.center ?? '').split(',').map(Number);
  const complete = lv95 ? named && (!cut || values.osm) : values.osm && values.size && Number.isFinite(lat) && Number.isFinite(lon);
  if (values.help || !values.out || !complete) {
    log(USAGE);
    return values.help ? 0 : 1;
  }
  if (lv95 && (values.center !== undefined || values.size !== undefined)) throw new Error('--center and --size are for a square in a frame of its own; name the cells with --cells, --box or --blocks');
  if (!lv95 && named) throw new Error('--cells, --box and --blocks need --frame lv95');
  const out = path.resolve(values.out);
  const sources = path.join(out, 'swisstopo');
  const keys = lv95 ? parseCells(values) : [];
  if (cut) {
    const cuts = await cutBlocks(path.resolve(values.osm!), blocksOfCells(keys), sources, log);
    log(`${cuts.length} ${cuts.length === 1 ? 'extract' : 'extracts'} -> ${path.join(sources, EXTRACT_COLLECTION)}`);
    return 0;
  }
  const strip = across ? await readStrip(keys, values.width === undefined ? STRIP_WIDTH : Number(values.width), path.resolve(values.swiss ?? process.env.DATA_DIR ?? path.join(ROOT, 'data')), sources, log) : undefined;
  const area = lv95 ? lv95Area(strip?.cells ?? keys) : squareArea(lat!, lon!, Number(values.size));
  if (strip) area.file = lv95Area(strip.build).file;
  const { crs, wide } = area;
  // (read before the long work, so a mistake in it shows at once)
  const looks = values.looks === undefined ? undefined : parseLooks(await readFile(path.resolve(values.looks), 'utf8'));
  await checkOutput(sources);
  const before = await readManifest(sources);
  const extracts: BlockExtract[] = values.osm ? [{ file: path.resolve(values.osm) }] : blocksOfCells(strip?.cells ?? keys).map((b) => {
    const entry = cutOf(before, b.id);
    if (!entry) throw new Error(`no extract of block ${b.id} in ${sources}: cut it first (osm-import cut) or name one with --osm`);
    return { file: path.join(sources, entry.path), date: entry.itemDate, block: b.id };
  });
  const cutDates = [...new Set(extracts.flatMap((x) => x.date?.slice(0, 10) ?? []))].sort();
  if (cutDates.length > 1) log(`warning: the cuts are of different days (${cutDates.join(', ')}): roads may not meet where they join; cut all blocks from one extract`);

  // ---- the imagery first: it is looked for over the network, and the extract takes minutes to read
  // the box the scenes are read over (sentinelColours)
  const imageryBox = frameBbox(crs, wide, 100);
  const scenes: Scene[] = values.imagery?.length ? values.imagery.map(namedScene) : pickScenes(await searchScenes(imageryBox, `${new Date().getFullYear() - 1}-05-01T00:00:00Z`, new Date().toISOString()), imageryBox);
  if (!scenes.length) throw new Error('no cloudless Sentinel-2 scene of the last two summers lies over the area; name some with --imagery <url of a TCI.tif>');
  log(`imagery: Sentinel-2 ${scenes.length === 1 ? 'scene' : 'scenes'} ${scenes.map((s) => s.id).join(', ')}`);
  const colour = await sentinelColours(scenes.map((s) => s.url), crs, wide);

  const parts: OsmExtract[] = [];
  for (const { file, date } of extracts) parts.push({ ...(await readExtract(file, frameBbox(crs, area.rect, MARGIN), log)), ...(date ? { date } : {}) });
  const osm = mergeExtracts(parts);
  if (looks) applyLooks(osm, looks);
  const map = new LocalMap(osm, crs);
  const date = osm.date ?? new Date().toISOString();

  // ---- the ground: the surface model without its roofs
  // the strip compares the heights with the Swiss ones also round its cells
  const reach = strip ? padded(wide, OFFSET_MARGIN * KM) : wide;
  const surface = await copernicusHeights(frameBbox(crs, reach, 500));
  const built = builtCover(map, surface, crs.toWgs84({ e: (wide.minE + wide.maxE) / 2, n: (wide.minN + wide.maxN) / 2 }).lat);
  // a twentieth of the ground built over is enough to lift a 30 m pixel
  const terrain = bareGround(surface, (c, r) => built[r * surface.width + c]! / 0.05);
  // the grid the tiles hold
  const cols = (wide.maxE - wide.minE) / GSD;
  const rows = (wide.maxN - wide.minN) / GSD;
  const heights = new Float32Array(cols * rows);
  const grid = { x0: wide.minE, y0: wide.maxN, dx: GSD, dy: GSD, width: cols, height: rows, bands: 1, data: heights };
  const cover = await landCover(crs, reach);
  const trees = (e: number, n: number): boolean => cover(e, n) === TREES;
  // the cells of a strip that get open data
  const beyond = new Set(strip ? area.ring.map((c) => `${c.minE / KM},${c.minN / KM}`).filter((c) => !strip.terrain.has(c)) : []);
  const filesWithin = (margin: number): SwisstopoFiles['terrain'] => {
    // (a file may have holes in a cell of the strip)
    const cells = new Set(withMargin([...beyond, ...(strip?.cells ?? [])], margin));
    return strip?.aroundTiles.filter(({ rect: t }) => cells.has(`${t.minE / KM},${t.minN / KM}`)) ?? [];
  };
  const lakes = strip ? stillWater(surface) : undefined;
  const offsets = lakes ? await measureOffsets(filesWithin(OFFSET_MARGIN), { crs, surface, lakes, lift: area.lift, cover }) : undefined;
  const lakeShare = new Uint8Array(strip ? cols * rows : 0);
  let wood: Uint8Array | undefined;
  if (strip) {
    const mask = new Uint8Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (trees(wide.minE + (c + 0.5) * GSD, wide.maxN - (r + 0.5) * GSD)) mask[r * cols + c] = 1;
    wood = treeShare(mask, cols, rows, GSD);
  }
  for (let r = 0, i = 0; r < rows; r++)
    for (let c = 0; c < cols; c++, i++) {
      const [e, n] = [wide.minE + (c + 0.5) * GSD, wide.maxN - (r + 0.5) * GSD];
      const g = crs.toWgs84({ e, n });
      heights[i] = sampleRaster(terrain, g.lon, g.lat, 0, true) + area.lift;
      if (!offsets) continue;
      const lake = lakeAt(lakes!, g.lon, g.lat);
      lakeShare[i] = Math.round(lake.share * 255);
      heights[i]! += offsets.at(e, n, wood![i]! / 255, lake);
    }
  let open = (e: number, n: number): number => sampleRaster(grid, e, n);
  // roads and buildings stand on the ground the map shows: swisstopo's, where its files reach beyond the border
  let ground = open;
  let seam: Seam | undefined;
  if (strip && offsets) {
    const beside = new Set(filesWithin(1));
    const swiss = await SwissGround.read(strip.terrainTiles.filter((t) => beside.has(t) || nearOutside(strip.border, t.rect.minE / KM, t.rect.minN / KM)));
    seam = joinHeights(grid, lakeShare, offsets.raw, swiss, beyond);
    open = seam.open;
    ground = swiss.joined(open);
    const span = (v: [number, number] | undefined): string => (v ? `${v[0].toFixed(1)} to ${v[1].toFixed(1)} m` : 'nothing (not measured)');
    log(`seam: ${seam.length.toFixed(0)} km; the open heights move by ${span(offsets.range('open'))} on open ground and ${span(offsets.range('forest'))} in forest; the median difference along it goes from ${seam.difference[0].toFixed(1)} to ${seam.difference[1].toFixed(1)} m, and is blended out`);
  }
  let [low, high] = [Infinity, -Infinity];
  for (const h of heights) [low, high] = [Math.min(low, h), Math.max(high, h)];
  log(`terrain: ${low.toFixed(0)} to ${high.toFixed(0)} m`);

  // ---- the vector data
  const land = landTables(map);
  const municipality = municipalities(land);
  const roads = roadTables(map, ground, municipality);
  /** How a building looks: like those beside it in a strip. */
  const look = strip ? swissModel : undefined;
  const volumes = buildings(map, ground, look);
  if (strip) {
    // outside the country, and not where swisstopo has the building already (it maps some just beyond the border)
    const keep = volumes.outlines.map((p) => mostlyOutside(strip.border, p) && !strip.hasBuilding(p));
    volumes.models = volumes.models.filter((_, i) => keep[i]);
    volumes.outlines = volumes.outlines.filter((_, i) => keep[i]);
    volumes.plans = volumes.plans.filter((_, i) => keep[i]);
  }
  const paved = pavements(roads.tables.tlm_strassen_strasse!, builtShare(volumes.outlines));
  // (spread into a new list: as arguments, a town's many rows would overflow the stack)
  land.tlm_areale_verkehrsareal = [...paved, ...land.tlm_areale_verkehrsareal!];
  const wooded: Row[] = [];
  for (const rect of area.cells) {
    const mask = new Uint8Array(COVER * COVER);
    for (let r = 0; r < COVER; r++) for (let c = 0; c < COVER; c++) {
      const p: [number, number] = [rect.minE + ((c + 0.5) * KM) / COVER, rect.maxN - ((r + 0.5) * KM) / COVER];
      if (trees(...p) && !strip?.border.inside(p)) mask[r * COVER + c] = 1;
    }
    for (const p of maskPolygons(maskRings(mask, COVER, rect))) wooded.push({ values: { objektart: 'Wald' }, polygons: [p] });
  }
  land.tlm_bb_bodenbedeckung = [...wooded, ...land.tlm_bb_bodenbedeckung!];
  const addressList: Address[] = addresses(map, municipality).filter((a) => !strip?.border.inside([a.e, a.n]));
  if (strip) addressList.push(...strip.addresses);
  const all: Tables = { ...land, ...roads.tables, tlm_bauten_gebaeude_footprint: volumes.plans.map((p): Row => ({ values: { objektart: outlineKind(p.tags) }, polygons: [p.polygon] })) };
  /** Whether every road at a place was read: a bridge that ends further out goes on. */
  const isRead = (e: number, n: number): boolean => area.cells.some((c) => e >= c.minE - MARGIN && e <= c.maxE + MARGIN && n >= c.minN - MARGIN && n <= c.maxN + MARGIN);
  // (a strip does it after its roads are joined to the Swiss ones)
  if (!strip) {
    // blocks imported on their own meet at one height
    const held = holdEdges(all.tlm_strassen_strasse!, lv95 ? edgeHeights(osm, crs, area.cells, ground) : []);
    all.tlm_strassen_strasse = landEnds(limitGrades(held.rows, all.tlm_oev_eisenbahn!, ground, held.fixed), ground, (_, e, n) => !isRead(e, n) && 'bridge', lv95 ? crossesEdge(area.cells) : undefined);
  }
  const tables = strip ? rowsOutside(all, strip.border) : all;
  log(`roads: ${roads.stats.segments} lines, ${roads.stats.bridges} on bridges, ${roads.stats.raised} on ramps, ${roads.stats.tunnels} in tunnels`);
  log(`buildings: ${volumes.models.length}, ${volumes.estimated} of them with an estimated height; ${addressList.length} addresses`);

  // ---- the files
  const pkg = new SourcePackage(sources, !!strip);
  const epsg = crs.frame ? undefined : 2056;
  // every cell gets an image, as the map build reads one wherever there are buildings: one no scene covers takes the mean colour of the area
  // the imagery of every cell first, so an area no scene holds data over stops the tool before a file is written
  const images = new Map<string, NonNullable<ReturnType<typeof imageCell>>>();
  const sum = { rgb: [0, 0, 0], pixels: 0 };
  /** The scenes the mean of the area is made of. */
  const averaged = new Set<number>();
  for (const { minE: e, minN: n } of area.ring) {
    const image = imageCell(colour, e, n + KM, GSD, KM / GSD);
    if (!image) continue;
    images.set(`${e}-${n}`, image);
    // the mean of the area weighs every pixel with data the same, however much of its cell is covered
    image.mean.forEach((v, k) => (sum.rgb[k]! += v * image.covered));
    sum.pixels += image.covered;
    for (const i of image.scenes) averaged.add(i);
  }
  if (!sum.pixels) throw new Error('the Sentinel-2 scenes hold no data over the area: name others with --imagery');
  const mean = sum.rgb.map((v) => Math.round(v / sum.pixels));
  const missing: Rect[] = [];
  let partly = 0;
  const used = new Set<number>();
  const sceneDate = (i: number): string => scenes[i]!.date || date;
  for (const rect of area.ring) {
    const { minE: e, minN: n } = rect;
    const cell = `${e / KM}-${n / KM}_${GSD}_2056`;
    if (!strip?.terrain.has(`${e / KM},${n / KM}`)) {
      // near the Swiss heights as fine as these. In a strip with a pixel more on each side: the build resamples a file that is coarser than its neighbour on its own, and would leave steps between two of them
      const [gsd, more] = [seam?.fine.has(`${e / KM},${n / KM}`) ? GROUND_GSD : GSD, seam ? 1 : 0];
      await pkg.add(TERRAIN_COLLECTION, 'terrain', `glo30_${e / KM}-${n / KM}_${gsd}_2056.tif`, heightTiff(e - more * gsd, n + KM + more * gsd, gsd, KM / gsd + 2 * more, open, epsg), '2021-01-01T00:00:00Z');
    }
    if (strip?.imagery.has(`${e / KM},${n / KM}`)) continue;
    const image = images.get(`${e}-${n}`);
    if (!image) {
      missing.push(rect);
      continue;
    }
    if (image.empty) partly++;
    for (const i of image.scenes) used.add(i);
    await pkg.add(IMAGERY_COLLECTION, 'imagery', `sentinel2_${cell}.tif`, rgbTiff(e, n + KM, GSD, KM / GSD, image.data, epsg), sceneDate(image.scenes[0]!));
  }
  const replaced = new Set<string>();
  if (strip) {
    // swisstopo's height files that end near the border: a copy with open data in the holes takes their place
    const ring = new Set(area.ring.map((r) => `${r.minE},${r.minN}`));
    for (const tile of strip.terrainTiles.filter((t) => ring.has(`${t.rect.minE},${t.rect.minN}`))) {
      const full = await filledHeights(tile, open);
      if (!full) continue;
      await pkg.add(TERRAIN_COLLECTION, 'terrain', `joined_${tile.entry.itemDate.slice(0, 10)}_${tile.rect.minE / KM}-${tile.rect.minN / KM}_${full.gsd}_2056.tif`, full.bytes, tile.entry.itemDate, 'part');
      replaced.add(tile.entry.asset);
    }
    if (replaced.size) log(`terrain: ${replaced.size} swisstopo files end within their cell; open data fills the rest`);
  }
  // (the scenes that gave the mean may all lie in cells that keep their Swiss imagery; the credit names their years too)
  if (missing.length) for (const i of averaged) used.add(i);
  for (const r of missing) {
    const data = new Uint8Array((KM / GSD) ** 2 * 3);
    for (let i = 0; i < data.length; i += 3) data.set(mean, i);
    await pkg.add(IMAGERY_COLLECTION, 'imagery', `sentinel2_${r.minE / KM}-${r.minN / KM}_${GSD}_2056.tif`, rgbTiff(r.minE, r.maxN, GSD, KM / GSD, data, epsg), sceneDate(Math.min(...averaged)));
  }
  const cells = area.ring.length;
  if (missing.length) log(`imagery: ${missing.length} of the ${cells} km cells lie outside every scene and take the mean colour of the area`);
  if (partly) log(`imagery: ${partly} of the ${cells} km cells lie partly outside every scene; the rest of each takes the cell's mean colour`);
  const years = [...new Set([...used].map((i) => sceneDate(i).slice(0, 4)))].sort();
  let graded: readonly Row[] = tables.tlm_strassen_strasse!;
  /** The Swiss roads near the border: a building on it can stand over one, with the open copy of the road cut off. */
  let swiss: readonly Row[] = [];
  if (strip) {
    // (whole blocks: the outer limit of a strip inside one has no neighbour)
    const onBlockEdge = crossesEdge(lv95Area(blocksOfCells(strip.build).flatMap((b) => blockCells(parseBlockId(b.id)))).cells);
    const write = (file: string): void => {
      const n = joinGeoPackage(file, strip.tlm, strip.rects, tables, strip.border, ground, isRead, onBlockEdge);
      graded = n.roads;
      swiss = swissRoads(file, strip.rects, strip.border);
      log(`joined: ${n.swiss} swissTLM3D features and ${n.open} of the open data (${n.cut} Swiss lines cut at the border, ${n.left} wholly beyond it left out)`);
      log(`roads at the border: ${n.joined} ends joined to a Swiss road, ${n.doubles} pieces beside a Swiss line left out, ${n.loose} ends without a Swiss road`);
    };
    await pkg.addTables(ROADS_COLLECTION, 'roads', tables, date, write, 'part');
  } else await pkg.addTables(ROADS_COLLECTION, 'roads', tables, date);
  // the buildings after the roads: the map build digs the ground beside a lowered road, and the walls go down to it
  const over = openBuildings(volumes.models, volumes.plans, ground, passagesOf([...graded, ...swiss], ground, all.tlm_strassen_strasse!.filter((r) => isMapped(r.pass))), look);
  log(`buildings over a road: ${over.roof} as roofs on posts, ${over.opening} with an opening, ${over.corner} without the corner in the lane${over.left ? `, ${over.left} left with it` : ''}`);
  if (looks) {
    const { found, missing } = usedLooks(looks, volumes.models);
    log(`looks: used on ${found} OSM building IDs${missing.length ? `; no imported building: ${missing.join(', ')}` : ''}`);
  }
  extendWalls(volumes.models, dugGround(graded, ground));
  const sheets = new Map<string, BuildingModel[]>();
  for (const m of volumes.models) {
    const [e, n] = m.roofs[0]![0]![0]!;
    // the sheets of a square are counted from its corner, those of LV95 named by theirs in km
    const k = crs.frame ? `${Math.floor((e - area.rect.minE) / SHEET)}-${Math.floor((n - area.rect.minN) / SHEET)}` : `${(Math.floor(e / SHEET) * SHEET) / KM}-${(Math.floor(n / SHEET) * SHEET) / KM}`;
    const list = sheets.get(k) ?? [];
    list.push(m);
    sheets.set(k, list);
  }
  for (const [k, models] of sheets) await pkg.add(BUILDINGS_COLLECTION, 'buildings', `osm_buildings_${k}.citygml.zip`, zipOne('sheet.gml', strToU8(cityGml(models))), date);
  if (addressList.length) await pkg.add(ADDRESSES_COLLECTION, 'addresses', 'osm_addresses.csv.zip', zipOne('addresses.csv', strToU8(addressCsv(addressList))), date, strip?.addresses.length ? 'part' : 'all');
  await pkg.finish({
    source: 'osm-import',
    open: {
      ...(crs.frame ? { frame: crs.frame } : {}),
      ...(strip ? { mixed: true } : {}),
      attribution: [...(strip ? [ATTRIBUTION] : []), ...CREDITS, sentinelCredit(years)].join('; '),
      datasets: { [TERRAIN_COLLECTION]: 'Copernicus DEM GLO-30', [IMAGERY_COLLECTION]: 'Sentinel-2', [BUILDINGS_COLLECTION]: 'OpenStreetMap buildings', [ROADS_COLLECTION]: 'OpenStreetMap and ESA WorldCover', [ADDRESSES_COLLECTION]: 'OpenStreetMap addresses' },
    },
    // the cuts stay listed, those of the manifest as it is now: one may have been added during the import
  }, (current) => [...current.filter((x) => x.collection === EXTRACT_COLLECTION), ...(strip?.entries.filter((e) => !replaced.has(e.asset)) ?? [])]);
  // ---- the street objects, matched with the roads just written
  const { roads: [written] } = await readSwisstopoFiles(sources, area.rect);
  // (a strip read the data round its cells only, and its blocks reach far into the country)
  const units = lv95 ? blocksOfCells(strip?.build ?? keys).map((b) => ({ name: b.id, rect: blockRect(b) })) : [{ name: 'area', rect: area.rect }];
  await cutAdditions({ swisstopoDir: sources, areas: units.map((u) => ({ ...u, read: async () => (strip ? readAround(extracts, u, crs, log) : { map, date }) })), roads: written!, lv95, log: (l) => log(`objects of ${l}`) });
  await mkdir(out, { recursive: true });
  const areaFile = path.join(out, 'area.json');
  await writeFile(areaFile, `${JSON.stringify(area.file, null, 2)}\n`);
  const show = (p: string): string => quoted(path.relative(process.cwd(), p).replaceAll('\\', '/') || '.');
  if (lv95) {
    // on the block grid, so the blocks join their Swiss neighbours
    log(`\nBuild it:  npm run blocks -- build --data-dir ${show(out)} --area ${show(areaFile)} --yes`);
    log(`Play it:   MAP_DIR=${show(path.join(out, 'ch'))} npm run viewer:dev`);
    return 0;
  }
  // play looks for maps in the default data folder unless told another one
  const dataDir = path.dirname(out) === path.resolve(process.env.DATA_DIR ?? path.join(ROOT, 'data')) ? '' : ` --data-dir ${show(path.dirname(out))}`;
  log(`\nBuild it:  npm run map:world -- --data-dir ${show(out)} --area ${show(areaFile)}`);
  log(`Play it:   npm run play --${dataDir} ${quoted(path.basename(out))}`);
  return 0;
}

const padded = (r: Rect, m: number): Rect => ({ minE: r.minE - m, minN: r.minN - m, maxE: r.maxE + m, maxN: r.maxN + m });

/** What a strip takes from the swisstopo files. */
interface Strip {
  border: Border;
  /** The cells that get open data: beyond the border, and those it runs through. */
  cells: string[];
  /** The cells to build: these, and the country's own in the same blocks. */
  build: string[];
  /** Cells with a swisstopo file, which keep it, and these files. */
  terrain: ReadonlySet<string>;
  terrainTiles: SwisstopoFiles['terrain'];
  /** These and the ones round them, where the open heights are compared with them. */
  aroundTiles: SwisstopoFiles['terrain'];
  imagery: ReadonlySet<string>;
  /** The swissTLM3D GeoPackage, unzipped, and the ground it is copied for. */
  tlm: string;
  rects: Rect[];
  addresses: Address[];
  /** Whether swisstopo has a building where this one stands. */
  hasBuilding: (p: Polygon) => boolean;
  /** The swisstopo files, listed by their place relative to the new source folder. */
  entries: ManifestEntry[];
}

async function readStrip(keys: readonly string[], width: number, swiss: string, sources: string, log: (line: string) => void): Promise<Strip> {
  const dir = path.join(swiss, 'swisstopo');
  if (path.resolve(dir) === path.resolve(sources)) throw new Error('--out is the data folder of the swisstopo files: name a new one');
  const rects = blocksOfCells(keys).map(filesRect);
  const bounds: Rect = { minE: Math.min(...rects.map((r) => r.minE)), minN: Math.min(...rects.map((r) => r.minN)), maxE: Math.max(...rects.map((r) => r.maxE)), maxN: Math.max(...rects.map((r) => r.maxN)) };
  const files: SwisstopoFiles = await readSwisstopoFiles(dir, bounds);
  const [boundaries, roads] = [files.boundaries[0], files.roads[0]];
  if (!boundaries || !roads) throw new Error(`the strip needs swissBOUNDARIES3D and swissTLM3D in ${dir}: npm run swisstopo:download -- --profile canton --datasets boundaries,roads --yes`);
  const border = new Border(nationOutline(await extractFirstEntry(boundaries.file, log)));
  const cells = stripCells(border, width, new Set(keys));
  if (!cells.length) throw new Error(`none of the cells named lies within ${width} km beyond the border`);
  const near = (list: SwisstopoFiles['terrain']) => list.filter((t) => rects.some((r) => rectsOverlap(t.rect, r)));
  // one height file per cell, the one the map build would take, so nothing can choose another
  const perCell = new Map<string, SwisstopoFiles['terrain']>();
  for (const t of (await readSwisstopoFiles(dir, padded(bounds, OFFSET_MARGIN * KM))).terrain) perCell.set(`${t.rect.minE},${t.rect.minN}`, [...(perCell.get(`${t.rect.minE},${t.rect.minN}`) ?? []), t]);
  const around = [...perCell.values()].map((list) => chooseCellTile(list, GROUND_GSD)!);
  const terrain = near(around);
  const imagery = near(files.imagery);
  const cellsOf = (list: SwisstopoFiles['terrain']): Set<string> => new Set(list.map((t) => `${t.rect.minE / KM},${t.rect.minN / KM}`));
  const have = cellsOf(terrain);
  const blocks = blocksOfCells(cells);
  // whole blocks: the viewer shows one block per place, so it must hold the country's side too
  const own = blocks.flatMap((b) => blockCells(parseBlockId(b.id))).filter((c) => border.cells.has(c));
  const lacking = own.filter((c) => !have.has(c)).length;
  if (lacking) log(`warning: ${lacking} cells of the country in these blocks have no swisstopo terrain and stay coarse: npm run blocks -- download --blocks ${blocks.map((b) => b.id).join(',')} --yes`);
  const tlm = await extractFirstEntry(roads.file, log);
  const footprints = rects.flatMap((r) => featuresInRect(tlm, 'tlm_bauten_gebaeude_footprint', [], r, 'geom', { optional: true })).flatMap((f) => parseGpkg(f.geom as Uint8Array).polygons);
  const hasBuilding = await swissBuildings(files.buildings.map((f) => f.file), footprints.filter((p) => p[0]?.some((q) => !border.inside(q))).map((p) => boundingRect([p])));
  const addressFile = files.addresses[0];
  const list = addressFile ? await readAddresses(addressFile.file, bounds) : [];
  log(`strip: ${cells.length} cells within ${width} km beyond the border, in ${blocks.length} blocks (${blocks.map((b) => b.id).join(', ')}) with ${own.length} cells of the country`);
  // from the real folders, so the paths hold whichever link the build comes by (`readSwisstopoFiles` does the same)
  await mkdir(sources, { recursive: true });
  const [from, to] = [await realpath(sources), path.join(await realpath(swiss), 'swisstopo')];
  // (with the cadastral survey, so that `blocks -- survey-cut` measures the joined roads)
  const used = [...terrain, ...imagery, ...files.buildings, boundaries].map(({ entry, file }) => ({ ...entry, path: path.relative(dir, file) }));
  const entries = entriesFrom([...used, ...surveyEntries((await readManifest(dir))?.entries)], from, to);
  return { border, cells, build: [...new Set([...cells, ...own.filter((c) => have.has(c))])], terrain: have, terrainTiles: terrain, aroundTiles: around, imagery: cellsOf(imagery), tlm, rects, addresses: list, hasBuilding, entries };
}

/** An extract to import: of a block, or one for the whole area. */
export interface BlockExtract {
  file: string;
  /** From the manifest; else the file has it. */
  date?: string;
  block?: string;
}

/** The data of a block from its own extract, with the date of that one (an import of several blocks has the oldest of all dates). */
export async function readBlock(extracts: readonly BlockExtract[], block: string, bbox: [number, number, number, number], crs: Converter, log?: (line: string) => void): Promise<{ map: LocalMap; date: string }> {
  const { file, date } = extracts.find((x) => x.block === block) ?? extracts[0]!;
  const osm = await readExtract(file, bbox, log);
  return { map: new LocalMap(osm, crs), date: date ?? osm.date ?? new Date().toISOString() };
}

/** The same for the cut of a block's additions: as far around it as the lanes of the roads that its build reads depend on. */
export const readAround = (extracts: readonly BlockExtract[], block: { name: string; rect: Rect }, crs: Converter, log?: (line: string) => void): Promise<{ map: LocalMap; date: string }> => readBlock(extracts, block.name, frameBbox(crs, block.rect, READ_MARGIN), crs, log);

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

/** A scene named by the URL of its true-colour image (…/S2B_32TMS_20260724_0_L2A/TCI.tif); the date empty when the URL does not hold one. */
export function namedScene(url: string): Scene {
  return { url, id: path.basename(path.dirname(url)), date: /_(\d{4})(\d\d)(\d\d)_/.exec(url)?.slice(1).join('-') ?? '' };
}

/** A path as a shell argument: in double quotes when it holds a space or another special character. */
const quoted = (p: string): string => (/^[\w./:@%+=,-]+$/.test(p) ? p : `"${p.replace(/["\\$`]/g, '\\$&')}"`);

/**
 * The share of each pixel of the surface model (degrees) that buildings
 * cover. Every building's footprint, holes and all, is sampled every
 * `FOOTPRINT_STEP` m, and each sample's part is spread over the 3 × 3 pixels
 * round it: the 30 m surface shows a roof a little beyond its walls.
 */
export function builtCover(map: LocalMap, surface: Raster, lat: number): Float32Array {
  const built = new Float32Array(surface.width * surface.height);
  const pixelArea = surface.dx * surface.dy * 111_320 ** 2 * Math.cos((lat * Math.PI) / 180);
  const add = (e: number, n: number, share: number): void => {
    const g = map.grid.toWgs84({ e, n });
    const c = Math.floor((g.lon - surface.x0) / surface.dx);
    const r = Math.floor((surface.y0 - g.lat) / surface.dy);
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (c + x >= 0 && r + y >= 0 && c + x < surface.width && r + y < surface.height) built[(r + y) * surface.width + c + x]! += share / 9;
  };
  for (const a of map.areas(isBuilding))
    for (const polygon of a.polygons) {
      const outer = polygon[0];
      if (!outer?.length) continue;
      const area = polygon.reduce((s, ring, i) => s + (i ? -1 : 1) * Math.abs(signedArea(ring)), 0);
      if (!(area > 0)) continue;
      const es = outer.map((p) => p[0]);
      const ns = outer.map((p) => p[1]);
      const inside: [number, number][] = [];
      for (let e = Math.min(...es) + FOOTPRINT_STEP / 2; e < Math.max(...es); e += FOOTPRINT_STEP)
        for (let n = Math.min(...ns) + FOOTPRINT_STEP / 2; n < Math.max(...ns); n += FOOTPRINT_STEP)
          if (polygon.reduce((odd, ring) => odd !== inRing([e, n], ring), false)) inside.push([e, n]);
      // a building smaller than the samples' spacing: at the middle of its corners
      if (!inside.length) inside.push([es.reduce((s, v) => s + v, 0) / es.length, ns.reduce((s, v) => s + v, 0) / ns.length]);
      for (const [e, n] of inside) add(e, n, area / pixelArea / inside.length);
    }
  return built;
}

if (import.meta.main) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`osm-import: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    },
  );
}
