/**
 * The build jobs of a world package. Each job reads its inputs, writes its
 * outputs (package files or cache files) and returns a small summary; jobs
 * run in worker threads (worker.ts), several at once.
 *
 * - `fill`: the height field used where there is no terrain data (fill.ts).
 * - `roads`: the road network of the whole area, built once (so tiles agree on
 *   every road across their edges) and cut into shards per road tile; its
 *   tunnel portals and the terrain to open there (`roads/tunnels.json`).
 * - `sheet`: one swissBUILDINGS3D sheet parsed and its buildings sorted into
 *   building tiles (cache).
 * - `terrain`: one terrain tile (heights, roads fitted; terrain-format.ts).
 * - `imagery`: the aerial image of one terrain tile in one quality set.
 * - `buildings`: one detailed building tile, merged walls and roofs with
 *   colours, plus the boxes for the far tiles (cache).
 * - `roads-tile`: the road mesh and the centreline file of one road tile.
 * - `far`: one far-building tile of boxes.
 * - `objects`: the crossings, lamps and other single objects of one road tile (objects.ts).
 * - `walls`: the walls beside the roads of one road tile (../walls.ts), and
 *   with `--osm` the guardrails and other barriers (../road-barriers.ts).
 * - `ground`: the land-cover image of one terrain tile (ground.ts).
 * - `nav`: the road graph and the place index of the whole area (navmap.ts).
 * - `border`: the national border of the whole area, for the minimap.
 * - `map`: the map tiles of one block (8 km: one overview, 16 middle and 64 close tiles).
 * - `address`: the address tiles of the whole area (address.ts).
 * - `rails`: the railway tracks of the whole area as paths, with the stations on them (../rails.ts).
 * - National base (national.ts): `dhm25` converts the national
 *   height model once; `fill` then also writes the correction field that
 *   bends it onto the detailed heights; `roads-national` is the network of
 *   motorways and main roads of the country (national-roads.ts), cut into
 *   shards for the road tiles outside the region; `address-national` the
 *   location line's tiles along them.
 */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { boundingRect, pad, pointsBox, rectsOverlap, rectToPolygon, strips, type Polygon, type Rect } from '../../lib/geometry.ts';
import { writeGlb, type SceneNode } from '../../house/gltf.ts';
import { Mesh } from '../../house/mesh.ts';
import { buildingNode, colourBuilding, ROOF_COLOUR, WALL_COLOUR } from '../buildings.ts';
import { fromHex, paintBuilding } from '../colours.ts';
import { ROOF_PATTERN_AVERAGE, type Rgb } from '../facade-style.ts';
import { churchOf, churchRect, outlineName, outlinesOf, readChurchOutlines } from '../churches.ts';
import { addFacades, plainWalls } from '../facades.ts';
import { EAVES, groundOf, noOpenRoofs, openRoofSupport, readOpenRoofSources, readWater, waysOf, type OpenRoofSources } from '../open-roofs.ts';
import { BuildingPlans, buildingsBeside, sheetBuildings } from '../building-sheets.ts';
import { buildingRect, type CityBuilding } from '../citygml.ts';
import { srgbToLinear } from '../../house/gltf.ts';
import { encodeJpeg } from '../imagery.ts';
import { RasterReader, sample, type Grid } from '../raster.ts';
import { railsOf } from '../rails.ts';
import { RAILS_FILE } from './rails-format.ts';
import { roadCentrelines, roadMesh } from '../road-mesh.ts';
import { buildRoadNetwork, fitTerrainToRoads, ownHeights, projectOnLine, skirtDepths, surfaceAt, type NetLine, type NetNode, type P2, type RoadNetwork } from '../road-network.ts';
import { CONNECTOR_REACH } from '../road-connectors.ts';
import { NETWORK_BEYOND, NETWORK_MARGIN, OPEN_MARGIN, ROADS_MARGIN, SHARD_MARGIN } from '../road-margins.ts';
import { SHIFT_REACH, SPLIT_REACH } from '../road-shift.ts';
import { useNewerRoads } from '../newer-roads.ts';
import { centredRows, readRoads, roadRowsInRect } from '../road-rows.ts';
import { classWidthOf, clipPolyline, coverBuried, ROAD_COLUMNS, roadsOf, type RoadLine } from '../roads.ts';
import { layTunnelLanes } from '../tunnel-lanes.ts';
import type { RasterTile, SourceFile } from '../sources.ts';
import { TerrainPosts, type Origin } from '../terrain.ts';
import type { BuildingExtras } from '../types.ts';
import { inRects, tunnelPortals } from '../tunnel-portals.ts';
import { fitRoofs } from '../tunnel-roofs.ts';
import { extractFirstEntry } from '../zip.ts';
import { gzipSync } from 'node:zlib';
import { pavedGround, TLM_PAVED } from '../../osm-additions/airports.ts';
import { readCarParkLanes, readCarParks } from '../../osm-additions/car-parks.ts';
import { ADDITIONS_MARGIN, readAirports, readAreas, readBarriers, readFlowerBeds, readObjects, readParkingStreets, readParkPaths, readPitches, readPitchFences, readPlaygrounds, readPlayItems, readRoadAttributes, readTracks, type MappedAirport, type RoadAttributes } from '../../osm-additions/format.ts';
import { featuresInRect, parseGpkg, parseGpkgLines, type Polyline3 } from '../geopackage.ts';
import { groundTile } from './ground.ts';
import { PARK_REACH, placeParks, type ParkCounts } from './park-objects.ts';
import { builtShareFrom, type BuiltShare } from '../pavements.ts';
import { AirportBuildings, BUILDINGS_REACH } from './airport-buildings.ts';
import { AIRPORT_REACH, placeAirports, type AirportCounts } from './airports.ts';
import { placeObjects, type SourceLine } from './objects.ts';
import { placeCarParks, type CarParkCounts } from './car-parks.ts';
import { placeParking, type ParkingCounts } from './parking.ts';
import { placePitches, PITCH_REACH, type PitchCounts } from './pitches.ts';
import { placeTracks, type TrackCounts } from './tracks.ts';
import { buildWalls, WALLS_MARGIN } from '../walls.ts';
import { buildBarriers, metresOf, type BarrierCounts } from '../road-barriers.ts';
import { wallFaces } from '../wall-faces.ts';
import { closedRings } from '../road-rings.ts';
import { WALL_COLOUR as WALLS_COLOUR, WALLS_FILES, type WallExtras } from './walls-format.ts';
import { OBJECTS_FILES, OBJECTS_FORMAT, OBJECTS_VERSION, type ObjectsFile } from './objects-format.ts';
import { encodeGround } from './ground-format.ts';
import { applyFill, fillHoles, readFill, writeFill, type FillField } from './fill.ts';
import { Mosaic } from './mosaic.ts';
import { PLACE_KINDS } from './nav-format.ts';
import { addressRoadsOf, buildAddressTiles, readAddresses, readAddressRoads, readExits, readLocalities } from './address.ts';
import { ADDRESS_FIELDS, EXIT_FIELDS, ROAD_FIELDS } from './address-format.ts';
import { BORDER_FILE, borderFeatures, borderTile, buildGraph, buildMapTiles, buildPlaces, componentSizes, graphLinesOf, NATIONAL_MAP_CLASSES, NATIONAL_MAP_FILES, NATIONAL_MAP_LEVEL, readGraphLines, readMapFeatures, readPlaces, readSettlements } from './navmap.ts';
import { FROM_WALL, readSurveyWalls, Vineyards } from './vineyards.ts';
import { borderLines, convertDhm25, CORRECTION_RES, correctionWeight, distanceField, dhmSample, loadDhm25, nationOutline, readDhm25, CORRECTION_FADE } from './national.ts';
import { rowBox, rowsAtEnds, selectNationalRoads } from './national-roads.ts';
import { existsSync, readFileSync } from 'node:fs';
import { tileImage } from './texture.ts';
import { encodeTerrain, skirtBorder } from './terrain-format.ts';
import { cutTubes, tubeBoxes } from '../tunnel-cut.ts';
import { regionTest } from './region.ts';
import type { BuildingTileExtras, ImagerySet, WorldLevel } from './types.ts';
import { readRoadWidths, type RoadWidth } from '../../survey/format.ts';
import { laneStats, widthStats } from '../width-stats.ts';
import { surveyCover, type SurveyCover } from './survey-cover.ts';

export const GENERATOR = 'your-map-your-rules world build';

/** What every worker knows (sent once). */
export interface JobContext {
  out: string;
  cache: string;
  origin: Origin;
  area: Rect;
  /** The region of detail as 1 km cells (region.ts); roads, routes and addresses are kept near it. Default: the whole area. */
  region?: string[];
  terrainTiles: RasterTile[];
  imageryTiles: RasterTile[];
  roadsFile?: SourceFile;
  /** The official directory of building addresses (zipped CSV), when downloaded. */
  addressFile?: SourceFile;
  /** swissBOUNDARIES3D (zipped GeoPackage), when downloaded: the national border on the map. */
  boundariesFile?: SourceFile;
  /** The block's cut of the cadastral survey, in a build with the survey. */
  survey?: { file: string };
  /** The OpenStreetMap additions with the lanes of the roads, in a build that asks for them (`--osm`). */
  lanes?: string[];
  /** Those of them with newer roads than swissTLM3D (tools/map/newer-roads.ts). */
  newer?: string[];
  /** The national base: the zipped DHM25 and what the package covers with it. */
  national?: { zip: string; extent: Rect };
}

export type JobDef =
  | { kind: 'fill'; rect: Rect; res: number; national?: boolean }
  | { kind: 'dhm25' }
  | { kind: 'roads-national'; cells: { id: string; rect: Rect }[] }
  | { kind: 'address-national'; grid: { originE: number; originN: number; size: number }; cells: string[] }
  | { kind: 'roads'; cells: { id: string; rect: Rect }[] }
  | { kind: 'heights'; cells: { e: number; n: number }[] }
  | { kind: 'sheet'; file: string; name: string; layerGrid: LayerGrid; /** Of a DXF sheet: the parts of the CityGML sheets that can have the same buildings. */ over?: string[]; /** And the CityGML files that can have them beyond the edge of the area. */ beside?: string[] }
  | { kind: 'terrain'; id: string; rect: Rect; level: WorldLevel; posts: number; data: boolean; full: boolean; fill: boolean; shards: string[]; national?: boolean; nationalShards?: string[] }
  | { kind: 'imagery'; id: string; rect: Rect; set: ImagerySet; size: number; read: number; emptySize: number }
  | { kind: 'buildings'; id: string; rect: Rect; parts: string[]; /** The same of the cells around it, with their rectangles. */ around: { rect: Rect; parts: string[] }[]; group: number; shards?: string[]; /** What the additions have of the buildings of airports here. */ airport?: MappedAirport[] }
  | { kind: 'roads-tile'; id: string; rect: Rect; shard: string }
  | { kind: 'far'; id: string; rect: Rect; cells: { id: string; index: number; file: string }[] }
  | { kind: 'nav'; national?: boolean }
  | { kind: 'border' }
  | { kind: 'rails'; /** The height grids in the cache are of this build. */ grids: boolean; /** The shards of the roads that the package has. */ shards: string[] }
  | { kind: 'map'; id: string; rect: Rect; grid: { originE: number; originN: number }; national?: boolean }
  | { kind: 'address'; grid: { originE: number; originN: number; size: number } }
  | { kind: 'objects'; id: string; rect: Rect; shard: string; /** The shards of the tile and those around it. */ around: string[]; additions: { file: string; date: string }[] }
  | { kind: 'walls'; id: string; rect: Rect; /** The shards of the tile and those around it. */ shards: string[]; /** The OpenStreetMap additions with the barriers. */ additions?: string[] }
  | { kind: 'ground'; id: string; rect: Rect; size: number; trees: boolean; /** Town streets get pavements by the rule. */ pavements: boolean; boxes: string[]; /** The shards of the road tiles over it: their decks have no pavement on the ground below. */ shards: string[]; /** The OpenStreetMap additions here. */ additions?: string[]; /** The public parks in it. */ parks?: Polygon[]; /** It has vineyards. */ vines?: boolean; /** The ground around the houses of a town is paved, not of gravel. */ forecourts?: boolean };

/** The grid of the building and road tiles (to sort buildings into them). */
export interface LayerGrid {
  originE: number;
  originN: number;
  size: number;
  cols: number;
  rows: number;
}

export interface JobResult {
  /** Package files written (relative to `out`), for the skip check and the size. */
  files: string[];
  bytes: number;
  [key: string]: unknown;
}

/** Writes a file atomically (through a temporary name), creating its folder. */
async function put(file: string, data: Uint8Array | string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

export const fillFile = (ctx: Pick<JobContext, 'cache'>) => path.join(ctx.cache, 'fill.bin');
export const dhm25File = (ctx: Pick<JobContext, 'cache'>) => path.join(ctx.cache, 'dhm25.bin');
export const correctionFile = (ctx: Pick<JobContext, 'cache'>) => path.join(ctx.cache, 'correction.bin');
export const shardFile = (ctx: Pick<JobContext, 'cache'>, id: string) => path.join(ctx.cache, 'roads', `${id}.v8`);
/** The shards of the national roads (their own network, line ids apart from the region's). */
export const nationalShardFile = (ctx: Pick<JobContext, 'cache'>, id: string) => path.join(ctx.cache, 'roads-national', `${id}.v8`);
export const sheetPartFile = (ctx: Pick<JobContext, 'cache'>, sheet: string, cell: string) => path.join(ctx.cache, 'buildings', sheet, `${cell}.v8`);
export const heightsFile = (ctx: Pick<JobContext, 'cache'>, e: number, n: number) => path.join(ctx.cache, 'heights', `${e / 1000}_${n / 1000}.v8`);
export const boxesFile = (ctx: Pick<JobContext, 'cache'>, cell: string) => path.join(ctx.cache, 'boxes', `${cell}.v8`);

// ------------------------------------------------------------------ per worker state

let state: { ctx: JobContext; heights: Mosaic; imagery: Mosaic; fill?: Promise<FillField | undefined>; correction?: Promise<FillField | undefined>; widths?: Map<string, RoadWidth>; lanes?: Map<string, RoadAttributes>; built?: BuiltShare; decks?: Map<string, P2[][]>; cover?: SurveyCover; vineyards?: Vineyards; egids?: Promise<(readonly [egid: number, e: number, n: number])[]> } | undefined;

function worker(ctx: JobContext) {
  if (!state || state.ctx !== ctx) {
    state = { ctx, heights: new Mosaic(ctx.terrainTiles, 'height'), imagery: new Mosaic(ctx.imageryTiles, 'rgb') };
  }
  return state;
}

/** The measured road widths of a build with the survey. */
function widthsOf(ctx: JobContext): Map<string, RoadWidth> | undefined {
  if (!ctx.survey) return undefined;
  return (worker(ctx).widths ??= readRoadWidths(ctx.survey.file));
}

/** The lanes, widths and directions of the roads from OpenStreetMap, in a build with them; with the survey also the paved ground beside the motorways. */
function lanesOf(ctx: JobContext): Map<string, RoadAttributes> | undefined {
  if (!ctx.lanes) return undefined;
  return (worker(ctx).lanes ??= readRoadAttributes(ctx.lanes, ctx.survey?.file));
}

/** The paved ground of airports of swissTLM3D that meets a rectangle. */
async function pavingIn(ctx: JobContext, rect: Rect): Promise<Polygon[]> {
  if (!ctx.roadsFile) return [];
  const { runways, aprons } = pavedGround(featuresInRect(await extractFirstEntry(ctx.roadsFile.file), TLM_PAVED, ['objektart'], rect, 'geom', { optional: true }).map((r) => ({ objektart: r.objektart, polygons: parseGpkg(r.geom as Uint8Array).polygons })));
  return [...runways, ...aprons];
}

/** The GeoPackage with the roads, read from now on with the newer roads of OpenStreetMap; the national network has none of them. */
async function roadsOfBuild(ctx: JobContext, roads: SourceFile, national = false): Promise<string> {
  const gpkg = await extractFirstEntry(roads.file);
  useNewerRoads(gpkg, national ? [] : (ctx.newer ?? []));
  return gpkg;
}

/** Buildings of the data that do not make a town: greenhouses, tanks, big walls, and what lies under the ground or joins two houses. */
const NO_TOWN = new Set(['Treibhaus', 'Lagertank', 'Mauer gross', 'Mauer gross gedeckt', 'Unterirdisches Gebaeude', 'Verbindungsbruecke']);

/** The built-over share of the land by the building outlines of swissTLM3D: of the whole country, so it is the same on both sides of a block's edge. */
const builtShareOf = (ctx: JobContext, gpkg: string): BuiltShare =>
  (worker(ctx).built ??= builtShareFrom((r) => featuresInRect(gpkg, 'tlm_bauten_gebaeude_footprint', ['objektart'], r, 'geom', { optional: true }).flatMap((f) => (NO_TOWN.has(f.objektart as string) || !(f.geom instanceof Uint8Array) ? [] : parseGpkg(f.geom).polygons))));

/** The areas of the survey for the ground, in a build with the survey. */
const coverOf = (ctx: JobContext, gpkg: string): SurveyCover | undefined => (ctx.survey ? (worker(ctx).cover ??= surveyCover(ctx.survey.file, builtShareOf(ctx, gpkg))) : undefined);

/** The roads of a shard that a bridge or a deck carries. */
async function decksIn(ctx: JobContext, file: string): Promise<P2[][]> {
  const decks = (worker(ctx).decks ??= new Map<string, P2[][]>());
  let list = decks.get(file);
  if (!list) decks.set(file, (list = (await loadShards([file])).lines.filter((l) => l.carried).map((l) => l.pts)));
  return list;
}

/** Releases the files a worker keeps open between jobs. */
export async function releaseWorker(): Promise<void> {
  if (!state) return;
  await state.heights.closeAll();
  await state.imagery.closeAll();
  state = undefined;
}

export async function runJob(def: JobDef, ctx: JobContext): Promise<JobResult> {
  switch (def.kind) {
    case 'fill':
      return def.national ? nationalFillJob(def, ctx) : fillJob(def, ctx);
    case 'dhm25':
      return dhm25Job(ctx);
    case 'roads-national':
      return nationalRoadsJob(def, ctx);
    case 'address-national':
      return nationalAddressJob(def, ctx);
    case 'roads':
      return roadsJob(def, ctx);
    case 'heights':
      return heightsJob(def, ctx);
    case 'sheet':
      return sheetJob(def, ctx);
    case 'terrain':
      return terrainJob(def, ctx);
    case 'imagery':
      return imageryJob(def, ctx);
    case 'buildings':
      return buildingsJob(def, ctx);
    case 'roads-tile':
      return roadTileJob(def, ctx);
    case 'far':
      return farJob(def, ctx);
    case 'ground':
      return groundJob(def, ctx);
    case 'objects':
      return objectsJob(def, ctx);
    case 'walls':
      return wallsJob(def, ctx);
    case 'nav':
      return navJob(def, ctx);
    case 'address':
      return addressJob(def, ctx);
    case 'border':
      return borderJob(ctx);
    case 'rails':
      return railsJob(def, ctx);
    case 'map':
      return mapJob(def, ctx);
  }
}

// ------------------------------------------------------------------ fill

async function fillJob(def: Extract<JobDef, { kind: 'fill' }>, ctx: JobContext): Promise<JobResult> {
  const { heights } = worker(ctx);
  const width = Math.round((def.rect.maxE - def.rect.minE) / def.res);
  const height = Math.round((def.rect.maxN - def.rect.minN) / def.res);
  const sum = new Float64Array(width * height);
  const count = new Uint32Array(width * height);
  // per 1 km cell with data: read coarse and average into the field
  for (let e = def.rect.minE; e < def.rect.maxE; e += 1000)
    for (let n = def.rect.minN; n < def.rect.maxN; n += 1000) {
      const cell = { minE: e, minN: n, maxE: e + 1000, maxN: n + 1000 };
      if (!heights.covers(cell)) continue;
      const { grid } = await heights.read(cell, def.res);
      for (let row = 0; row < grid.height; row++)
        for (let col = 0; col < grid.width; col++) {
          const v = grid.data[row * grid.width + col]!;
          if (Number.isNaN(v)) continue;
          const pe = grid.minE + (col + 0.5) * grid.res;
          const pn = grid.maxN - (row + 0.5) * grid.res;
          if (pe < e || pe >= e + 1000 || pn < n || pn >= n + 1000) continue;
          const x = Math.floor((pe - def.rect.minE) / def.res);
          const y = Math.floor((def.rect.maxN - pn) / def.res);
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          sum[y * width + x]! += v;
          count[y * width + x]!++;
        }
    }
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = count[i] ? sum[i]! / count[i]! : Number.NaN;
  const holes = fillHoles(data, width, height);
  await mkdir(ctx.cache, { recursive: true });
  await writeFill(fillFile(ctx), { minE: def.rect.minE, maxN: def.rect.maxN, res: def.res, width, height, bands: 1, data });
  return { files: [], bytes: 0, holes, cells: width * height };
}

async function fillOf(ctx: JobContext): Promise<FillField | undefined> {
  const w = worker(ctx);
  w.fill ??= readFill(fillFile(ctx)).catch(() => undefined);
  return w.fill;
}

async function correctionOf(ctx: JobContext): Promise<FillField | undefined> {
  const w = worker(ctx);
  w.correction ??= readFill(correctionFile(ctx)).catch(() => undefined);
  return w.correction;
}

// ------------------------------------------------------------------ national base: DHM25, fill and correction

async function dhm25Job(ctx: JobContext): Promise<JobResult> {
  if (!ctx.national) throw new Error('dhm25: no national base in this build');
  const r = await convertDhm25(ctx.national.zip, dhm25File(ctx));
  return { files: [], bytes: 0, width: r.width, height: r.height, valid: r.valid };
}

/**
 * The fill field and the correction field of a build with a national base.
 * Fill: `def.res` m over the whole grid, from swissALTI3D where downloaded,
 * else DHM25, holes (beyond DHM25) filled smoothly. Correction: CORRECTION_RES
 * m around the swissALTI3D data, the difference swissALTI3D − DHM25 spread
 * outwards and faded to nothing over CORRECTION_FADE m, which terrain tiles
 * add to DHM25 so it meets the detailed heights without a step.
 */
async function nationalFillJob(def: Extract<JobDef, { kind: 'fill' }>, ctx: JobContext): Promise<JobResult> {
  const { heights } = worker(ctx);
  const dhm = await loadDhm25(dhm25File(ctx));
  // the detailed heights at CORRECTION_RES over their bounding box plus the fade
  const cells = ctx.terrainTiles.map((t) => t.rect);
  const box = cells.reduce((b, c) => ({ minE: Math.min(b.minE, c.minE), minN: Math.min(b.minN, c.minN), maxE: Math.max(b.maxE, c.maxE), maxN: Math.max(b.maxN, c.maxN) }), { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity });
  const cr = CORRECTION_RES;
  const margin = Math.ceil((CORRECTION_FADE + 4 * cr) / cr) * cr;
  const corrRect = cells.length ? { minE: Math.floor(box.minE / cr) * cr - margin, maxE: Math.ceil(box.maxE / cr) * cr + margin, minN: Math.floor(box.minN / cr) * cr - margin, maxN: Math.ceil(box.maxN / cr) * cr + margin } : undefined;
  const cw = corrRect ? Math.round((corrRect.maxE - corrRect.minE) / cr) : 0;
  const ch = corrRect ? Math.round((corrRect.maxN - corrRect.minN) / cr) : 0;
  const alti = new Float32Array(cw * ch).fill(Number.NaN);
  const width = Math.round((def.rect.maxE - def.rect.minE) / def.res);
  const height = Math.round((def.rect.maxN - def.rect.minN) / def.res);
  const sum = new Float64Array(width * height);
  const count = new Uint32Array(width * height);
  const seenCells = new Set<string>();
  for (const cell of cells) {
    const k = `${cell.minE},${cell.minN}`;
    if (seenCells.has(k) || !corrRect) continue;
    seenCells.add(k);
    const { grid } = await heights.read(cell, cr);
    for (let row = 0; row < grid.height; row++)
      for (let col = 0; col < grid.width; col++) {
        const v = grid.data[row * grid.width + col]!;
        if (Number.isNaN(v)) continue;
        const pe = grid.minE + (col + 0.5) * grid.res;
        const pn = grid.maxN - (row + 0.5) * grid.res;
        if (pe < cell.minE || pe >= cell.maxE || pn < cell.minN || pn >= cell.maxN) continue;
        const cx = Math.floor((pe - corrRect.minE) / cr);
        const cy = Math.floor((corrRect.maxN - pn) / cr);
        if (cx >= 0 && cy >= 0 && cx < cw && cy < ch) alti[cy * cw + cx] = v;
        const x = Math.floor((pe - def.rect.minE) / def.res);
        const y = Math.floor((def.rect.maxN - pn) / def.res);
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        sum[y * width + x]! += v;
        count[y * width + x]!++;
      }
  }
  await heights.closeAll();
  // the fill: swissALTI3D where there is some, else DHM25 at the cell centre, then the holes beyond both
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      data[i] = count[i] ? sum[i]! / count[i]! : dhmSample(dhm, def.rect.minE + (x + 0.5) * def.res, def.rect.maxN - (y + 0.5) * def.res);
    }
  const holes = fillHoles(data, width, height);
  await mkdir(ctx.cache, { recursive: true });
  await writeFill(fillFile(ctx), { minE: def.rect.minE, maxN: def.rect.maxN, res: def.res, width, height, bands: 1, data });
  // the correction
  let maxCorrection = 0;
  if (corrRect) {
    const has = new Uint8Array(cw * ch);
    const delta = new Float32Array(cw * ch).fill(Number.NaN);
    for (let i = 0; i < alti.length; i++) {
      if (Number.isNaN(alti[i]!)) continue;
      has[i] = 1;
      const x = i % cw;
      const y = (i - x) / cw;
      const d = dhmSample(dhm, corrRect.minE + (x + 0.5) * cr, corrRect.maxN - (y + 0.5) * cr);
      if (!Number.isNaN(d)) delta[i] = alti[i]! - d;
    }
    fillHoles(delta, cw, ch);
    const dist = distanceField(has, cw, ch, cr);
    for (let i = 0; i < delta.length; i++) {
      delta[i] = has[i] ? delta[i]! : delta[i]! * correctionWeight(dist[i]!);
      if (!has[i]) maxCorrection = Math.max(maxCorrection, Math.abs(delta[i]!));
    }
    await writeFill(correctionFile(ctx), { minE: corrRect.minE, maxN: corrRect.maxN, res: cr, width: cw, height: ch, bands: 1, data: delta });
  }
  return { files: [], bytes: 0, holes, cells: width * height, correctionCells: cw * ch, maxCorrection: Math.round(maxCorrection * 10) / 10 };
}

/**
 * Heights of the national base for the cells of `grid` that have no
 * detailed heights (NaN): DHM25 (averaged down to about the grid's
 * resolution) plus the correction near the detailed data. Returns how many
 * cells got a height.
 */
async function applyNational(grid: Grid, ctx: JobContext): Promise<number> {
  const d = grid.data as Float32Array;
  const dhm = await readDhm25(dhm25File(ctx), { minE: grid.minE, maxN: grid.maxN, maxE: grid.minE + grid.width * grid.res, minN: grid.maxN - grid.height * grid.res }, grid.res);
  const corr = await correctionOf(ctx);
  const inCorr = (e: number, n: number) => !!corr && e > corr.minE && e < corr.minE + corr.width * corr.res && n < corr.maxN && n > corr.maxN - corr.height * corr.res;
  let n = 0;
  for (let row = 0; row < grid.height; row++)
    for (let col = 0; col < grid.width; col++) {
      const i = row * grid.width + col;
      if (!Number.isNaN(d[i]!)) continue;
      const e = grid.minE + (col + 0.5) * grid.res;
      const nn = grid.maxN - (row + 0.5) * grid.res;
      const v = sample(dhm, e, nn);
      if (Number.isNaN(v)) continue;
      d[i] = v + (inCorr(e, nn) ? sample(corr!, e, nn) : 0);
      n++;
    }
  return n;
}

// ------------------------------------------------------------------ roads: the whole network, then shards

/** What a shard holds: the network lines near one road tile (their nodes renumbered) and their nodes. */
export interface Shard {
  /** Global ids of the lines (to merge shards without duplicates). */
  ids: number[];
  lines: NetLine[];
  nodeIds: number[];
  nodes: NetNode[];
}

/** The terrain at 2 m around the area, per 1 km cell: for the profiles of the roads, and for railway lines without heights; `cached`: the grids in the cache are of the same terrain. */
async function networkGrids(ctx: JobContext, cached = true): Promise<Map<string, Grid>> {
  const { heights } = worker(ctx);
  const cells = new Map<string, Grid>();
  for (const { e, n } of networkCells(ctx.area)) {
    const cell = { minE: e, minN: n, maxE: e + 1000, maxN: n + 1000 };
    if (!heights.covers(cell)) continue;
    // read by the heights jobs beforehand (in parallel), else here
    let grid: Grid | undefined;
    try {
      if (cached) grid = deserialize(await readFile(heightsFile(ctx, e, n))) as Grid;
    } catch {
      // not read beforehand
    }
    grid ??= await roadHeights(heights, cell);
    cells.set(`${e / 1000},${n / 1000}`, grid);
  }
  return cells;
}

const heightIn = (cells: ReadonlyMap<string, Grid>) => (e: number, n: number): number => {
  const g = cells.get(`${Math.floor(e / 1000)},${Math.floor(n / 1000)}`);
  return g ? sample(g, e, n) : Number.NaN;
};

async function roadsJob(def: Extract<JobDef, { kind: 'roads' }>, ctx: JobContext): Promise<JobResult> {
  if (!ctx.roadsFile) return { files: [], bytes: 0, lines: 0 };
  const t0 = performance.now();
  const gpkg = await roadsOfBuild(ctx, ctx.roadsFile);
  // with connectors (swissTLM3D) the network and what is read for it reach further, so a ramp merged into a road just outside
  // comes out the same in the next block; without (OpenStreetMap) as far as the profiles need. Beyond the network, the lines
  // that say where a connector or a moved carriageway in it lies
  const widths = widthsOf(ctx);
  const mapped = lanesOf(ctx);
  const opts = { tunnels: true, ...(widths ? { widths } : {}), ...(mapped ? { lanes: mapped } : {}) };
  let read = readRoads(gpkg, pad(ctx.area, ROADS_MARGIN), opts);
  const reach = read.lines.some((l) => l.connector) ? CONNECTOR_REACH : 0;
  const more = read.lines.some((l) => l.open) ? OPEN_MARGIN : 0;
  const margin = NETWORK_MARGIN + more + reach + (reach ? NETWORK_BEYOND : read.lines.some((l) => l.axisOffset !== 0 || l.leftEdge) ? SHIFT_REACH : 0);
  if (!reach || more) read = readRoads(gpkg, pad(ctx.area, margin), opts);
  const area = pad(ctx.area, NETWORK_MARGIN + more + reach);
  // only the lines near the region (a canton's: not the neighbours' roads in its bounding box, which have no heights)
  if (ctx.region) {
    const near = regionTest(ctx.region);
    read.lines = read.lines.filter((l) => near(pad(pointsBox(l.points), margin)));
  }
  const cells = await networkGrids(ctx);
  await worker(ctx).heights.closeAll();
  const tHeights = performance.now();
  const heightAt = heightIn(cells);
  coverBuried(read.lines, heightAt);
  const lanes = layTunnelLanes(read.lines);
  const net = buildRoadNetwork(read.lines, area, { heightAt, portals: read.portals });
  const ownCells = inRects(def.cells.map((c) => c.rect));
  // past the region's road tiles the national network draws the rest of a tunnel, with arches
  const roofs = fitRoofs(net, heightAt, ctx.national ? ownCells : undefined);
  // the tunnel portals of the region's road tiles, and the terrain to open at them
  const tunnels = tunnelPortals(net, { heightAt, origin: ctx.origin, include: ownCells });
  cells.clear();
  for (const node of net.nodes) node.bridge ??= node.ends.some((e) => ownHeights(net.lines[e.line]!));
  const tNet = performance.now();

  const shards = await writeShards(ctx, net, def.cells);
  const tunnelsFile = 'roads/tunnels.json';
  const tunnelsJson = JSON.stringify(tunnels);
  await put(path.join(ctx.out, tunnelsFile), tunnelsJson);
  // per class and width: line features and their length inside the area
  const classes = new Map<string, { kind: string; width: number; segments: number; length: number }>();
  const lengths: { line: RoadLine; length: number }[] = [];
  for (const l of read.lines) {
    if (l.connector) continue;
    let length = 0;
    for (const piece of clipPolyline(l.points, ctx.area))
      for (let i = 3; i < piece.points.length; i += 3) length += Math.hypot(piece.points[i]! - piece.points[i - 3]!, piece.points[i + 1]! - piece.points[i - 2]!);
    if (length === 0) continue;
    lengths.push({ line: l, length });
    const width = classWidthOf(l);
    const key = `${l.kind}:${width}`;
    const c = classes.get(key) ?? { kind: l.kind, width, segments: 0, length: 0 };
    c.segments++;
    c.length += length;
    classes.set(key, c);
  }
  return {
    files: [tunnelsFile],
    bytes: tunnelsJson.length,
    features: read.features,
    skipped: read.skipped,
    tunnels: { lines: tunnels.lines, length: tunnels.length, portals: tunnels.portals.length, ...roofs, ...lanes },
    lines: net.lines.length,
    junctions: net.nodes.filter((n) => n.patch).length,
    shards,
    classes: [...classes.values()].map((c) => ({ ...c, length: Math.round(c.length) })),
    ...(ctx.survey ? { widths: widthStats(lengths) } : {}),
    ...(mapped ? { laneWidths: laneStats(lengths) } : {}),
    seconds: { heights: (tHeights - t0) / 1000, network: (tNet - tHeights) / 1000, shards: (performance.now() - tNet) / 1000 },
  };
}

/** Height step of the national base's terrain tiles, m. */
const NATIONAL_HEIGHT_STEP = 0.1;

/** The national roads' profiles may miss the smoothed heights by this much, m: their terrain has 16 m posts, and fewer knots keep the road tiles small. */
const NATIONAL_PROFILE_TOLERANCE = 0.1;

/** The national base's terrain (DHM25, 16 m posts) counts as covering a tunnel only this far above its roof, m. */
const NATIONAL_OPEN_MARGIN = 8;

/** Lines of the national network are kept this far into the region of detail, m, so their profiles near its edge read the same detailed heights as the region's roads. */
const NATIONAL_OVERLAP = 2000;

/** Whether the 1 km cell (e, n in km of its south-west corner) is in the region of detail (the region's cells, else the cells of the area). */
function detailCells(ctx: JobContext): (e: number, n: number) => boolean {
  if (ctx.region) {
    const set = new Set(ctx.region);
    return (e, n) => set.has(`${e},${n}`);
  }
  const a = ctx.area;
  return (e, n) => e * 1000 < a.maxE && (e + 1) * 1000 > a.minE && n * 1000 < a.maxN && (n + 1) * 1000 > a.minN;
}

/** Whether a rectangle meets a 1 km cell outside the region of detail. */
function reachesOutside(r: Rect, detail: (e: number, n: number) => boolean): boolean {
  for (let e = Math.floor(r.minE / 1000); e < Math.ceil(r.maxE / 1000); e++) for (let n = Math.floor(r.minN / 1000); n < Math.ceil(r.maxN / 1000); n++) if (!detail(e, n)) return true;
  return false;
}

/**
 * The national road network (national-roads.ts) outside the region of
 * detail, and up to NATIONAL_OVERLAP m into it, cut into the shards of the
 * national road tiles. Profiles on the detailed 2 m heights where the build
 * read them (the heights jobs' cache, over the area), else on DHM25 with the
 * correction.
 */
async function nationalRoadsJob(def: Extract<JobDef, { kind: 'roads-national' }>, ctx: JobContext): Promise<JobResult> {
  if (!ctx.roadsFile || !ctx.national) return { files: [], bytes: 0, lines: 0 };
  const t0 = performance.now();
  const gpkg = await roadsOfBuild(ctx, ctx.roadsFile, true);
  const sel = selectNationalRoads(gpkg);
  const detail = detailCells(ctx);
  const kept = sel.rows.filter((r) => {
    const b = rowBox(r);
    return !!b && reachesOutside(pad(b, NATIONAL_OVERLAP), detail);
  });
  const read = roadsOf(kept, { tunnels: true });
  const dhm = await loadDhm25(dhm25File(ctx));
  const corr = await readFill(correctionFile(ctx)).catch(() => undefined);
  const fine = new Map<string, Grid | null>();
  const detailedAt = (e: number, n: number): number => {
    const ce = Math.floor(e / 1000);
    const cn = Math.floor(n / 1000);
    const k = `${ce},${cn}`;
    let g = fine.get(k);
    if (g === undefined) {
      const f = heightsFile(ctx, ce * 1000, cn * 1000);
      g = existsSync(f) ? (deserialize(readFileSync(f)) as Grid) : null;
      fine.set(k, g);
    }
    return g ? sample(g, e, n) : Number.NaN;
  };
  const heightAt = (e: number, n: number): number => {
    const known = detailedAt(e, n);
    if (!Number.isNaN(known)) return known;
    const v = dhmSample(dhm, e, n);
    const inCorr = !!corr && e > corr.minE && e < corr.minE + corr.width * corr.res && n < corr.maxN && n > corr.maxN - corr.height * corr.res;
    return Number.isNaN(v) || !inCorr ? v : v + sample(corr!, e, n);
  };
  const tRead = performance.now();
  coverBuried(read.lines, heightAt);
  const lanes = layTunnelLanes(read.lines);
  // the local roads a carriageway meets are not drawn here, but it lies where they are, as in the detailed build
  const own = new Set(kept.map((r) => r.uuid));
  const atEnds = rowsAtEnds(gpkg, read.lines.filter((l) => l.axisOffset !== 0 || l.leftEdge).map((l) => l.points), SPLIT_REACH);
  const beside = roadsOf(atEnds.filter((r) => r.uuid === undefined || !own.has(r.uuid)), { tunnels: true }).lines.filter((l) => l.axisOffset === 0);
  const net = buildRoadNetwork(read.lines, pad(ctx.national.extent, NETWORK_MARGIN), { heightAt, detailedAt, beside, portals: read.portals, profileTolerance: NATIONAL_PROFILE_TOLERANCE });
  // the portals of the national road tiles; on DHM25's 16 m terrain the roof must be further under the ground to count as covered
  const tunnels = tunnelPortals(net, { heightAt, origin: ctx.origin, include: inRects(def.cells.map((c) => c.rect)), margin: NATIONAL_OPEN_MARGIN });
  fine.clear();
  for (const node of net.nodes) node.bridge ??= node.ends.some((e) => ownHeights(net.lines[e.line]!));
  const tNet = performance.now();
  const shards = await writeShards(ctx, net, def.cells, (id) => nationalShardFile(ctx, id));
  const tunnelsFile = 'roads/tunnels-national.json';
  const tunnelsJson = JSON.stringify(tunnels);
  await put(path.join(ctx.out, tunnelsFile), tunnelsJson);
  const classes = new Map<string, { kind: string; width: number; segments: number; length: number }>();
  for (const l of read.lines) {
    if (l.connector) continue;
    let length = 0;
    for (let i = 3; i < l.points.length; i += 3) length += Math.hypot(l.points[i]! - l.points[i - 3]!, l.points[i + 1]! - l.points[i - 2]!);
    const key = `${l.kind}:${l.width}`;
    const c = classes.get(key) ?? { kind: l.kind, width: l.width, segments: 0, length: 0 };
    c.segments++;
    c.length += length;
    classes.set(key, c);
  }
  return {
    files: [tunnelsFile],
    bytes: tunnelsJson.length,
    selected: sel.rows.length,
    main: sel.main,
    kept: kept.length,
    skipped: read.skipped,
    tunnels: { lines: tunnels.lines, length: tunnels.length, portals: tunnels.portals.length, ...lanes },
    lines: net.lines.length,
    junctions: net.nodes.filter((n) => n.patch).length,
    shards,
    classes: [...classes.values()].map((c) => ({ ...c, length: Math.round(c.length) })),
    seconds: { read: (tRead - t0) / 1000, network: (tNet - tRead) / 1000, shards: (performance.now() - tNet) / 1000 },
  };
}

/** Cuts a network into one shard per road tile: the lines within SHARD_MARGIN of the tile and their nodes. Returns how many were written. */
async function writeShards(ctx: JobContext, net: RoadNetwork, cells: readonly { id: string; rect: Rect }[], fileOf: (id: string) => string = (id) => shardFile(ctx, id)): Promise<number> {
  // which lines are near which road tile: bucket the lines' boxes on a 1 km grid
  const boxes = net.lines.map((l) => {
    const r = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
    for (const p of l.pts) {
      r.minE = Math.min(r.minE, p[0]);
      r.maxE = Math.max(r.maxE, p[0]);
      r.minN = Math.min(r.minN, p[1]);
      r.maxN = Math.max(r.maxN, p[1]);
    }
    return pad(r, SHARD_MARGIN);
  });
  const bucket = new Map<string, number[]>();
  boxes.forEach((b, i) => {
    for (let e = Math.floor(b.minE / 1000); e <= Math.floor(b.maxE / 1000); e++)
      for (let n = Math.floor(b.minN / 1000); n <= Math.floor(b.maxN / 1000); n++) {
        const k = `${e},${n}`;
        const list = bucket.get(k);
        if (list) list.push(i);
        else bucket.set(k, [i]);
      }
  });
  let shards = 0;
  for (const c of cells) {
    const near = new Set<number>();
    for (let e = Math.floor(c.rect.minE / 1000); e < Math.ceil(c.rect.maxE / 1000); e++)
      for (let n = Math.floor(c.rect.minN / 1000); n < Math.ceil(c.rect.maxN / 1000); n++)
        for (const i of bucket.get(`${e},${n}`) ?? []) {
          const b = boxes[i]!;
          if (b.minE < c.rect.maxE && b.maxE > c.rect.minE && b.minN < c.rect.maxN && b.maxN > c.rect.minN) near.add(i);
        }
    const ids = [...near].sort((a, b) => a - b);
    const lineIndex = new Map(ids.map((g, k) => [g, k]));
    const nodeIndex = new Map<number, number>();
    const nodeIds: number[] = [];
    const nodes: NetNode[] = [];
    const nodeOf = (g: number): number => {
      if (g < 0) return -1;
      let k = nodeIndex.get(g);
      if (k === undefined) {
        const src = net.nodes[g]!;
        k = nodes.push({ ...src, ends: src.ends.filter((e) => lineIndex.has(e.line)).map((e) => ({ line: lineIndex.get(e.line)!, atStart: e.atStart })) }) - 1;
        nodeIndex.set(g, k);
        nodeIds.push(g);
      }
      return k;
    };
    const lines = ids.map((g) => {
      const l = net.lines[g]!;
      return { ...l, nodes: [nodeOf(l.nodes[0]), nodeOf(l.nodes[1])] as [number, number] };
    });
    // (no line ends at the pieces of a gore)
    const rect = pad(c.rect, SHARD_MARGIN);
    for (const [g, node] of net.nodes.entries()) if (node.kind === 'gore' && node.p[0] > rect.minE && node.p[0] < rect.maxE && node.p[1] > rect.minN && node.p[1] < rect.maxN) nodeOf(g);
    // a cap needs the node's real number of ends: keep the ones outside the shard as placeholders
    for (const [k, node] of nodes.entries()) {
      const src = net.nodes[nodeIds[k]!]!;
      for (let extra = src.ends.length - node.ends.length; extra > 0; extra--) node.ends.push({ line: -1, atStart: true });
    }
    await put(fileOf(c.id), serialize({ ids, lines, nodeIds, nodes } satisfies Shard));
    shards++;
  }
  return shards;
}

/**
 * The heights of a 1 km cell for the road network. Where open data is among
 * the files they are read with a pixel of the cells beside it: else a road
 * along or across the edge takes its height from half a pixel (up to 5 m)
 * away. `roadHeightsKey` (build.ts) names the same files.
 */
export async function roadHeights(heights: Mosaic, cell: Rect): Promise<Grid> {
  const { grid } = await heights.read(cell, 2);
  return grid.res > 2 || heights.mixed ? (await heights.read(pad(cell, grid.res), 2)).grid : grid;
}

/** The 2 m height grids of some 1 km cells for the road network (cache files; the roads job reads them). */
async function heightsJob(def: Extract<JobDef, { kind: 'heights' }>, ctx: JobContext): Promise<JobResult> {
  const { heights } = worker(ctx);
  let cells = 0;
  for (const c of def.cells) {
    const cell = { minE: c.e, minN: c.n, maxE: c.e + 1000, maxN: c.n + 1000 };
    if (!heights.covers(cell)) continue;
    await put(heightsFile(ctx, c.e, c.n), serialize(await roadHeights(heights, cell)));
    cells++;
  }
  return { files: [], bytes: 0, cells };
}

/** Where the road network's heights are read: around every line read for the area (the largest margin, with connectors). The key of the roads job covers the same. */
export const networkHeightsRect = (area: Rect): Rect => pad(area, NETWORK_MARGIN + 2 * CONNECTOR_REACH + 30);

/** The 1 km cells whose heights the road network reads. */
export function networkCells(area: Rect): { e: number; n: number }[] {
  const hp = networkHeightsRect(area);
  const out: { e: number; n: number }[] = [];
  for (let e = Math.floor(hp.minE / 1000) * 1000; e < hp.maxE; e += 1000) for (let n = Math.floor(hp.minN / 1000) * 1000; n < hp.maxN; n += 1000) out.push({ e, n });
  return out;
}

/** The network of one or more shards, merged (lines and nodes once each). */
export async function loadShards(files: readonly string[]): Promise<RoadNetwork> {
  const net: RoadNetwork = { lines: [], nodes: [] };
  const lineAt = new Map<number, number>();
  const nodeAt = new Map<number, number>();
  for (const f of files) {
    let shard: Shard;
    try {
      shard = deserialize(await readFile(f)) as Shard;
    } catch {
      continue; // a road tile without roads near it has no shard
    }
    const localLine: number[] = shard.ids.map((g, k) => {
      let at = lineAt.get(g);
      if (at === undefined) {
        at = net.lines.push(shard.lines[k]!) - 1;
        lineAt.set(g, at);
      }
      return at;
    });
    const localNode: number[] = shard.nodeIds.map((g, k) => {
      let at = nodeAt.get(g);
      if (at === undefined) {
        const n = shard.nodes[k]!;
        at = net.nodes.push({ ...n, ends: n.ends.map((e) => ({ line: e.line < 0 ? -1 : localLine[e.line]!, atStart: e.atStart })) }) - 1;
        nodeAt.set(g, at);
      }
      return at;
    });
    shard.ids.forEach((g, k) => {
      const line = net.lines[lineAt.get(g)!]!;
      if (line !== shard.lines[k]) return; // already merged from an earlier shard
      line.nodes = [line.nodes[0] < 0 ? -1 : localNode[line.nodes[0]]!, line.nodes[1] < 0 ? -1 : localNode[line.nodes[1]]!];
    });
  }
  return net;
}

// ------------------------------------------------------------------ buildings: sheets into tiles

/** The DXF sheets name no EGID: a building gets those of the addresses that lie in its plan. */
async function addEgids(buildings: readonly CityBuilding[], ctx: JobContext): Promise<void> {
  if (!buildings.length) return;
  const plans = new BuildingPlans(buildings);
  // (the whole directory is read for it, so once for all sheets of a worker; a building of the area can reach out of it)
  for (const [egid, e, n] of await (worker(ctx).egids ??= readAddresses(ctx.addressFile!.file, pad(ctx.area, 500)).then((list) => list.flatMap((a) => (a.egid === undefined ? [] : [[a.egid, a.e, a.n] as const]))))) {
    const b = plans.at(e, n);
    if (b && !b.egids.includes(egid)) b.egids.push(egid);
  }
}

async function sheetJob(def: Extract<JobDef, { kind: 'sheet' }>, ctx: JobContext): Promise<JobResult> {
  const g = def.layerGrid;
  const byCell = new Map<string, CityBuilding[]>();
  let count = 0;
  const twins = def.over ? [...(await Promise.all(def.over.map(async (f) => deserialize(await readFile(f)) as CityBuilding[]))).flat(), ...(await buildingsBeside(def.beside ?? [], ctx.area))] : [];
  const over = twins.length ? new BuildingPlans(twins) : undefined;
  for await (const b of sheetBuildings(def.file, ctx.area)) {
    if (over?.has(b)) continue;
    const r = buildingRect(b);
    const e = (r.minE + r.maxE) / 2;
    const n = (r.minN + r.maxN) / 2;
    const x = Math.floor((e - g.originE) / g.size);
    const y = Math.floor((g.originN - n) / g.size);
    if (x < 0 || y < 0 || x >= g.cols || y >= g.rows) continue;
    const k = `${x}_${y}`;
    const list = byCell.get(k);
    if (list) list.push(b);
    else byCell.set(k, [b]);
    count++;
  }
  if (def.over && ctx.addressFile) await addEgids([...byCell.values()].flat(), ctx);
  for (const [cell, list] of byCell) await put(sheetPartFile(ctx, def.name, cell), serialize(list));
  return { files: [], bytes: 0, buildings: count, cells: [...byCell.keys()], ...(def.over ? { dxf: true } : {}) };
}

/** A far box: plan corners (LV95), bottom and top heights, wall and roof colours (sRGB), and the average tone of its facades (sRGB; boxes cached before the facades have none). */
export interface FarBox {
  c: number[];
  bottom: number;
  top: number;
  wall: [number, number, number];
  roof: [number, number, number];
  tone?: Rgb;
}

/** Smallest-area rectangle around points (rotating the hull's edges), as four corners. */
export function minAreaRect(points: readonly [number, number][]): [number, number][] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (const p of pts.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  if (hull.length < 3) {
    const a: [number, number] = pts[0] ?? [0, 0];
    const b: [number, number] = pts[pts.length - 1] ?? a;
    return [a, b, b, a];
  }
  let best: { area: number; corners: [number, number][] } | undefined;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-9) continue;
    const u: [number, number] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const v: [number, number] = [-u[1], u[0]];
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const p of hull) {
      const pu = p[0] * u[0] + p[1] * u[1];
      const pv = p[0] * v[0] + p[1] * v[1];
      u0 = Math.min(u0, pu);
      u1 = Math.max(u1, pu);
      v0 = Math.min(v0, pv);
      v1 = Math.max(v1, pv);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) {
      const at = (pu: number, pv: number): [number, number] => [u[0] * pu + v[0] * pv, u[1] * pu + v[1] * pv];
      best = { area, corners: [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)] };
    }
  }
  return best!.corners;
}

/** Appends `src` to `dst` (positions, normals, colours, custom attributes, indices shifted); returns the triangle range [first, count]. */
function appendMesh(dst: Mesh, src: Mesh): [number, number] {
  const base = dst.positions.length / 3;
  const first = dst.indices.length / 3;
  for (const v of src.positions) dst.positions.push(v);
  for (const v of src.normals) dst.normals.push(v);
  for (const v of src.colors) dst.colors.push(v);
  const count = src.positions.length / 3;
  for (const [name, a] of Object.entries(dst.attributes)) {
    if (src.attributes[name]) continue;
    const start = a.values.length;
    a.values.length += count * a.size;
    a.values.fill(0, start);
  }
  for (const [name, a] of Object.entries(src.attributes)) {
    // vertices appended before without this attribute get zeros
    const d = (dst.attributes[name] ??= { size: a.size, type: a.type, values: new Array<number>(base * a.size).fill(0) });
    for (const v of a.values) d.values.push(v);
  }
  for (const i of src.indices) dst.indices.push(i + base);
  return [first, src.indices.length / 3];
}

/** The churches of a building tile, for the build log. */
export interface ChurchCounts {
  churches: number;
  chapels: number;
  /** Tower outlines on them, the buildings with a clock, and their walls with one. */
  towers: number;
  clockTowers: number;
  clocks: number;
  /** Outlines of churches, chapels and towers in the tile, and those that lie on a church or chapel of it: by name, because one can lie on buildings of two tiles. */
  outlines: string[];
  matched: string[];
}

/** Collision groups per side of a building tile (group squares of tile / GROUPS m). */
const GROUPS = 4;

/** How far the roofs of a tile and the buildings beside them can reach beyond it, m. */
export const OPEN_ROOFS_REACH = 100;
/** Distance of the heights that the posts of open roofs stand on, m. */
const POST_TERRAIN = 2;
/** The buildings beside a roof are looked up in squares of this size, m. */
const NEAR_CELL = 50;

/** The posts, edges and undersides of the open roofs of a tile (open-roofs.ts), by building; `readParts` reads the buildings of other cells. */
async function openRoofsIn(def: Extract<JobDef, { kind: 'buildings' }>, ctx: JobContext, built: readonly { node: SceneNode; b: CityBuilding }[], readParts: (files: readonly string[]) => Promise<CityBuilding[]>): Promise<{ supports: Map<SceneNode, Mesh>; counts: ReturnType<typeof noOpenRoofs> }> {
  const supports = new Map<SceneNode, Mesh>();
  const counts = noOpenRoofs();
  const { heights } = worker(ctx);
  const reach = pad(def.rect, OPEN_ROOFS_REACH);
  const from: OpenRoofSources = ctx.roadsFile ? readOpenRoofSources(await roadsOfBuild(ctx, ctx.roadsFile, true), reach) : { outlines: [], ways: [], water: [] };
  // with the road network, the roads and bridges as wide as they are drawn
  const net = def.shards?.length ? await loadShards(def.shards) : undefined;
  if (net) from.ways.push(...waysOf(net));
  const boxes = new Map(built.map((x) => [x.b, buildingRect(x.b)]));
  const beside = [...built.map((x) => x.b)];
  for (const c of def.around) if ([...boxes.values()].some((r) => rectsOverlap(pad(r, EAVES), pad(c.rect, OPEN_ROOFS_REACH)))) for (const b of await readParts(c.parts)) {
    beside.push(b);
    boxes.set(b, buildingRect(b));
  }
  const cells = new Map<string, CityBuilding[]>();
  const cellsOfRect = (r: Rect): string[] => {
    const out: string[] = [];
    for (let x = Math.floor(r.minE / NEAR_CELL); x <= Math.floor(r.maxE / NEAR_CELL); x++) for (let y = Math.floor(r.minN / NEAR_CELL); y <= Math.floor(r.maxN / NEAR_CELL); y++) out.push(`${x},${y}`);
    return out;
  };
  for (const b of beside) for (const k of cellsOfRect(boxes.get(b)!)) (cells.get(k) ?? cells.set(k, []).get(k)!).push(b);
  const ground = heights.covers(reach) ? groundOf((await heights.read(reach, POST_TERRAIN)).grid, reach, POST_TERRAIN, net) : () => Number.NaN;
  for (const { node, b } of built) {
    const near = new Set(cellsOfRect(pad(boxes.get(b)!, EAVES)).flatMap((k) => cells.get(k) ?? []));
    const mesh = openRoofSupport(b, [...near], from, ground, ctx.origin, counts);
    if (mesh) supports.set(node, mesh);
  }
  return { supports, counts };
}

async function buildingsJob(def: Extract<JobDef, { kind: 'buildings' }>, ctx: JobContext): Promise<JobResult> {
  // a reader of its own, closed at the end (the imagery files of one tile only)
  const roofReader = new RasterReader(ctx.imageryTiles, 'rgb');
  const seen = new Set<string>();
  const readParts = async (files: readonly string[]): Promise<CityBuilding[]> => {
    const out: CityBuilding[] = [];
    for (const f of files)
      for (const b of deserialize(await readFile(f)) as CityBuilding[]) {
        if (seen.has(b.id)) continue;
        seen.add(b.id);
        out.push(b);
      }
    return out;
  };
  const list = await readParts(def.parts);
  if (!list.length) return { files: [], bytes: 0, buildings: 0, triangles: 0 };
  const origin = ctx.origin;
  // the road tunnels: what of a building stands inside a tube is cut out (a portal under a building)
  const tubes = def.shards?.length ? tubeBoxes(await loadShards(def.shards), origin) : [];
  let tunnelCuts = 0;
  const built: { node: SceneNode; group: number; b: CityBuilding }[] = [];
  const size = (def.rect.maxE - def.rect.minE) / GROUPS;
  for (const b of list) {
    const r = buildingRect(b);
    const gx = Math.min(GROUPS - 1, Math.max(0, Math.floor(((r.minE + r.maxE) / 2 - def.rect.minE) / size)));
    const gy = Math.min(GROUPS - 1, Math.max(0, Math.floor((def.rect.maxN - (r.minN + r.maxN) / 2) / size)));
    const n = buildingNode(b, origin);
    if (n && tubes.length) for (const c of n.node.children ?? []) if (c.mesh) tunnelCuts += cutTubes(c.mesh, tubes);
    if (n) built.push({ node: n.node, group: gy * GROUPS + gx, b });
  }
  const { supports, counts: openRoofs } = await openRoofsIn(def, ctx, built, readParts);
  if (tubes.length) for (const m of supports.values()) tunnelCuts += cutTubes(m, tubes);
  // roof colours from the imagery at about 25 cm
  const roofImage = await roofReader.read(pad(def.rect, 30), 0.25);
  let coloured = 0;
  for (const x of built) if (colourBuilding(x.node, origin, roofImage.grid, x.b)) coloured++;
  await roofReader.close();
  // churches and chapels by the outlines of swissTLM3D
  const gpkg = ctx.roadsFile ? await extractFirstEntry(ctx.roadsFile.file) : undefined;
  const outlines = gpkg ? readChurchOutlines(gpkg, churchRect(def.rect)) : [];
  const counts: ChurchCounts = { churches: 0, chapels: 0, towers: 0, clockTowers: 0, clocks: 0, outlines: outlinesOf(outlines, def.rect).map(outlineName), matched: [] };
  const matched = new Set<string>();
  // facades: windows and wall materials (attributes for the viewer's shader), and their tone for the far boxes
  const tones = new Map<SceneNode, Rgb>();
  const styles = new Map<SceneNode, number>();
  const airport = def.airport?.length ? new AirportBuildings(def.airport, def.airport.some((p) => p.kind === 'hangar') ? await pavingIn(ctx, pad(def.rect, BUILDINGS_REACH)) : []) : undefined;
  for (const x of built) {
    const be = x.node.extras as unknown as BuildingExtras;
    const part = (kind: string) => x.node.children?.find((c) => c.extras?.kind === kind)?.mesh;
    const w = part('building-wall');
    if (!w || !be.colours) continue;
    const { church, on } = churchOf(x.b, outlines);
    const towers = church?.towers.map((ring) => ring.map(([e, n]): [number, number] => [e - origin.e0, origin.n0 - n])) ?? [];
    // (a chapel at an airport stays a chapel)
    const look = church ? undefined : airport?.lookOf(x.b, buildingRect(x.b));
    // (a chapel has no clock)
    const { tone, clocks, style } = addFacades(be.id, w, part('building-roof'), fromHex(be.colours.wall), be.colours.roofSampled ? fromHex(be.colours.roof) : undefined, x.b.facade, x.b.floor, church && { towers, clock: church.kind === 'church' }, look && { look, origin }, { grand: x.b.grand, wallColour: !!x.b.wallColour });
    tones.set(x.node, tone);
    styles.set(x.node, style);
    if (church) counts[church.kind === 'church' ? 'churches' : 'chapels']++;
    for (const o of on) matched.add(outlineName(o));
    counts.towers += towers.length;
    counts.clocks += clocks;
    if (clocks) counts.clockTowers++;
  }
  for (const [node, m] of supports) {
    const be = node.extras as unknown as BuildingExtras;
    if (!m.isEmpty) plainWalls(be.id, m, styles.get(node));
    paintBuilding(m, undefined, fromHex(be.colours!.wall), fromHex(be.colours!.roof));
  }
  built.sort((a, b) => a.group - b.group);
  const walls = new Mesh();
  const roofs = new Mesh();
  const extras: BuildingTileExtras = { kind: 'buildings', tile: def.id, buildings: [], groups: [] };
  const boxes: FarBox[] = [];
  let group = -1;
  for (const x of built) {
    if (x.group !== group) {
      group = x.group;
      extras.groups.push({ walls: [walls.indices.length / 3, 0], roofs: [roofs.indices.length / 3, 0], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    }
    const g = extras.groups[extras.groups.length - 1]!;
    const child = (kind: string) => x.node.children?.find((c) => c.extras?.kind === kind)?.mesh;
    const w = child('building-wall');
    const r = child('building-roof');
    const be = x.node.extras as unknown as BuildingExtras;
    const wr = w ? appendMesh(walls, w) : ([walls.indices.length / 3, 0] as [number, number]);
    // the posts, edges and undersides of its open roofs are walls of the building
    const support = supports.get(x.node);
    if (support && !support.isEmpty) {
      wr[1] += appendMesh(walls, support)[1];
      const { min, max } = support.bounds();
      for (const k of [0, 1, 2] as const) [g.min[k], g.max[k]] = [Math.min(g.min[k], min[k]), Math.max(g.max[k], max[k])];
    }
    const rr = r ? appendMesh(roofs, r) : ([roofs.indices.length / 3, 0] as [number, number]);
    g.walls[1] += wr[1];
    g.roofs[1] += rr[1];
    const entry: BuildingTileExtras['buildings'][number] = { id: be.id, walls: wr, roofs: rr };
    if (be.egid !== undefined) entry.egid = be.egid;
    if (be.egids) entry.egids = be.egids;
    extras.buildings.push(entry);
    // its box for the far tiles, and the group's bounds
    const plan: [number, number][] = [];
    let lo = Infinity;
    let hi = -Infinity;
    let roofLo = Infinity;
    let roofHi = -Infinity;
    for (const m of [w, r]) {
      if (!m) continue;
      for (let i = 0; i < m.positions.length; i += 3) {
        const [px, py, pz] = [m.positions[i]!, m.positions[i + 1]!, m.positions[i + 2]!];
        plan.push([px + origin.e0, origin.n0 - pz]);
        lo = Math.min(lo, py);
        hi = Math.max(hi, py);
        if (m === r) {
          roofLo = Math.min(roofLo, py);
          roofHi = Math.max(roofHi, py);
        }
        g.min = [Math.min(g.min[0], px), Math.min(g.min[1], py), Math.min(g.min[2], pz)];
        g.max = [Math.max(g.max[0], px), Math.max(g.max[1], py), Math.max(g.max[2], pz)];
      }
    }
    const colours = be.colours;
    const rgb = (hex: string | undefined, fallback: string): [number, number, number] => {
      const n = Number.parseInt((hex ?? fallback).slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const tone = tones.get(x.node);
    boxes.push({ c: minAreaRect(plan).flat(), bottom: lo - 3, top: Number.isFinite(roofLo) ? (roofLo + roofHi) / 2 : hi, wall: rgb(colours?.wall, WALL_COLOUR), roof: rgb(colours?.roof, ROOF_COLOUR), ...(tone ? { tone } : {}) });
  }
  const children: SceneNode[] = [];
  if (!walls.isEmpty) children.push({ name: 'walls', mesh: walls, material: 'wall', color: WALL_COLOUR, doubleSided: true, extras: { kind: 'building-walls' } });
  if (!roofs.isEmpty) children.push({ name: 'roofs', mesh: roofs, material: 'roof', color: ROOF_COLOUR, doubleSided: true, extras: { kind: 'building-roofs' } });
  const glb = writeGlb([{ name: `buildings/${def.id}`, children, extras: extras as unknown as Record<string, unknown> }], GENERATOR);
  const file = `buildings/${def.id}.glb`;
  await put(path.join(ctx.out, file), glb);
  await put(boxesFile(ctx, def.id), serialize(boxes));
  const b = [walls, roofs].filter((m) => !m.isEmpty).map((m) => m.bounds());
  return {
    files: [file],
    bytes: glb.byteLength,
    buildings: built.length,
    coloured,
    withEgid: built.filter((x) => x.b.egids.length).length,
    ...(tunnelCuts ? { tunnelCuts } : {}),
    ...(openRoofs.parts ? { openRoofs, ...(ctx.roadsFile ? { postsBesideRoads: true } : {}) } : {}),
    ...(counts.outlines.length || matched.size ? { churches: { ...counts, matched: [...matched] } } : {}),
    triangles: walls.triangleCount + roofs.triangleCount,
    minY: Math.min(...b.map((x) => x.min[1])),
    maxY: Math.max(...b.map((x) => x.max[1])),
  };
}

// ------------------------------------------------------------------ objects

/** What a tile's lines and buildings are read around it, m: farther than an object is moved. */
const OBJECTS_REACH = ADDITIONS_MARGIN + 10;

const sourceLine = (l: Polyline3): SourceLine => {
  const at = Array.from({ length: l.length / 3 }, (_, i) => i * 3);
  return { pts: at.map((i) => [l[i]!, l[i + 1]!] as const), zs: at.map((i) => l[i + 2]!) };
};

/** The lines of the roads by their id; one that was cut where a newer road joins has several. */
export function sourcesOf(roads: readonly { row: Record<string, unknown>; lines: readonly Polyline3[] }[]): Map<string, SourceLine[]> {
  const out = new Map<string, SourceLine[]>();
  for (const { row, lines } of roads) out.set(row.uuid as string, [...(out.get(row.uuid as string) ?? []), ...lines.map(sourceLine)]);
  return out;
}

async function objectsJob(def: Extract<JobDef, { kind: 'objects' }>, ctx: JobContext): Promise<JobResult> {
  const file = OBJECTS_FILES.replace('{x}_{y}', def.id);
  const around = pad(def.rect, ADDITIONS_MARGIN);
  // (areas overlap by their margins)
  const mapped = new Map(def.additions.flatMap((a) => readObjects(a.file, around)).map((o) => [`${o.kind} ${o.osm} ${o.direction} ${o.e} ${o.n}`, o]));
  const objects = [...mapped.values()];
  const dates = [...new Set(def.additions.map((a) => a.date))].sort();
  const reach = pad(def.rect, OBJECTS_REACH);
  const unique = <T extends { osm: string }>(read: (file: string) => T[]): T[] => [...new Map(def.additions.flatMap((a) => read(a.file)).map((o) => [o.osm, o])).values()];
  const areas = unique((f) => readAreas(f, around)).filter((a) => a.kind === 'parking');
  const streets = unique((f) => readParkingStreets(f, around));
  const pitches = [...new Map(def.additions.flatMap((a) => readPitches(a.file, pad(def.rect, PITCH_REACH))).map((p) => [`${p.osm} ${p.ring[0]!.join()}`, p])).values()];
  const tracks = [...new Map(def.additions.flatMap((a) => readTracks(a.file, pad(def.rect, PITCH_REACH))).map((t) => [`${t.osm} ${t.polygon[0]![0]!.join()}`, t])).values()];
  const gpkg = (objects.length || areas.length || pitches.length || tracks.length) && ctx.roadsFile ? await roadsOfBuild(ctx, ctx.roadsFile) : undefined;
  const named = new Set(objects.flatMap((o) => o.uuid ?? []));
  const widths = widthsOf(ctx);
  const lanes = lanesOf(ctx);
  const known = { ...(widths ? { widths } : {}), ...(lanes ? { lanes } : {}) };
  const sources = sourcesOf(gpkg && named.size ? centredRows((r) => roadRowsInRect(gpkg, [...ROAD_COLUMNS, 'uuid'], r, { optional: true, ...(widths ? { widths } : {}) }), pad(def.rect, OBJECTS_REACH), known).filter(({ row }) => named.has(row.uuid as string)) : []);
  const buildings = gpkg ? featuresInRect(gpkg, 'tlm_bauten_gebaeude_footprint', [], pad(def.rect, OBJECTS_REACH), 'geom', { optional: true }).flatMap((r) => parseGpkg(r.geom as Uint8Array).polygons) : [];
  const { lines } = await loadShards([def.shard]);
  const placing = { origin: ctx.origin, lines, sources, buildings };
  const r = placeObjects({ rect: def.rect, objects, ...placing });
  let parking: ParkingCounts | undefined;
  if (areas.length || streets.length) {
    const optional = (table: string) => (gpkg ? featuresInRect(gpkg, table, [], reach, 'geom', { optional: true }) : []);
    const stops = placeObjects({ rect: reach, objects: objects.filter((o) => o.kind === 'bus-stop'), ...placing }).objects.map((o) => [o.x + ctx.origin.e0, ctx.origin.n0 - o.z] as const);
    const islands = (gpkg ? coverOf(ctx, gpkg) : undefined)?.areas(reach).flatMap((a) => (a.kind === 'island' ? [a.polygon] : [])) ?? [];
    // a long strip belongs to the street at its middle, which can be in the next tile
    const beyond = areas.some((a) => {
      const b = boundingRect(a.polygons);
      return b.minE < def.rect.minE || b.minN < def.rect.minN || b.maxE > def.rect.maxE || b.maxN > def.rect.maxN;
    });
    const cars = placeParking({ rect: def.rect, origin: ctx.origin, areas, streets, lines: beyond ? (await loadShards(def.around)).lines : lines, solid: [...buildings, ...islands], trees: optional('tlm_bb_einzelbaum').flatMap((t) => (t.geom instanceof Uint8Array ? parseGpkg(t.geom).points.map(([e, n]) => [e, n] as const) : [])), stops });
    r.objects.push(...cars.objects);
    parking = cars.counts;
  }
  const carParks = await carParksIn(def, ctx, areas.flatMap((a) => a.polygons));
  if (carParks) r.objects.push(...carParks.objects);
  let fields: PitchCounts | undefined;
  const fences = unique((f) => readPitchFences(f, pad(def.rect, PITCH_REACH)));
  let running: TrackCounts | undefined;
  if (pitches.length || fences.length || tracks.length) {
    // (a pitch can reach into the next tile)
    const around = pad(def.rect, PITCH_REACH);
    const standing = gpkg ? featuresInRect(gpkg, 'tlm_bauten_gebaeude_footprint', [], around, 'geom', { optional: true }).flatMap((b) => parseGpkg(b.geom as Uint8Array).polygons) : [];
    const ground = { rect: def.rect, origin: ctx.origin, lines: (await loadShards(def.around)).lines, buildings: standing };
    const placed = placePitches({ ...ground, pitches, fences });
    r.objects.push(...placed.objects);
    fields = placed.counts;
    if (tracks.length) {
      const round = placeTracks({ ...ground, tracks });
      r.objects.push(...round.objects);
      running = round.counts;
    }
  }
  let green: ParkCounts | undefined;
  {
    const around = pad(def.rect, PARK_REACH);
    const each = <T>(read: (f: string) => T[], key: (o: T) => string): T[] => [...new Map(def.additions.flatMap((a) => read(a.file)).map((o) => [key(o), o])).values()];
    const paths = each((f) => readParkPaths(f, around), (p) => `${p.osm} ${p.line[0]!.join()}`);
    const beds = each((f) => readFlowerBeds(f, around), (b) => b.osm);
    const playgrounds = each((f) => readPlaygrounds(f, around), (p) => p.osm);
    const items = each((f) => readPlayItems(f, around), (i) => i.osm);
    if (paths.length || beds.length || playgrounds.length || items.length) {
      const tlm = gpkg ?? (ctx.roadsFile ? await roadsOfBuild(ctx, ctx.roadsFile) : undefined);
      const shapes = (table: string, columns: string[] = []) => (tlm ? featuresInRect(tlm, table, columns, around, 'geom', { optional: true }) : []).flatMap((r) => (r.geom instanceof Uint8Array ? [{ row: r as Record<string, unknown>, ...parseGpkg(r.geom) }] : []));
      const water = tlm ? readWater(tlm, around) : { areas: [], streams: [] };
      const placed = placeParks({
        rect: def.rect, origin: ctx.origin, paths, beds, playgrounds, items,
        lines: (await loadShards(def.around)).lines,
        buildings: shapes('tlm_bauten_gebaeude_footprint').flatMap((g) => g.polygons),
        water: water.areas,
        streams: water.streams.map((l) => sourceLine(l).pts),
        courts: [...pitches.map((p) => [p.ring]), ...tracks.map((t) => t.polygon)],
        standing: [...shapes('tlm_bb_einzelbaum').flatMap((g) => g.points.map(([e, n]) => [e!, n!] as const)), ...each((f) => readObjects(f, around), (o) => `${o.kind} ${o.osm} ${o.e} ${o.n}`).map((o) => [o.e, o.n] as const)],
      });
      r.objects.push(...placed.objects);
      green = placed.counts;
    }
  }
  let airports: AirportCounts | undefined;
  // (the same runway or stand can be in the additions of two blocks)
  const parts = [...new Map(def.additions.flatMap((a) => readAirports(a.file, pad(def.rect, AIRPORT_REACH))).map((p) => [`${p.kind} ${p.osm} ${p.kind === 'runway' ? '' : p.line[0]!.join()}`, p])).values()];
  const paving = await pavingIn(ctx, def.rect);
  if (parts.length || paving.length) {
    const tlm = gpkg ?? (ctx.roadsFile ? await roadsOfBuild(ctx, ctx.roadsFile) : undefined);
    const placed = placeAirports({ rect: def.rect, origin: ctx.origin, parts, paving, ...(parts.some((p) => p.kind === 'fence') ? { roads: (await loadShards(def.around)).lines } : {}), buildings: (r) => (tlm ? featuresInRect(tlm, 'tlm_bauten_gebaeude_footprint', [], r, 'geom', { optional: true }).flatMap((b) => parseGpkg(b.geom as Uint8Array).polygons) : []) });
    r.objects.push(...placed.objects);
    if (placed.objects.length) airports = placed.counts;
  }
  const more = { ...(parking ? { parking } : {}), ...(carParks?.counts.parks ? { carParks: carParks.counts } : {}), ...(fields ? { pitches: fields } : {}), ...(running ? { tracks: running } : {}), ...(green ? { parks: green } : {}), ...(airports ? { airports } : {}) };
  if (!r.objects.length) {
    // one from an earlier build
    await rm(path.join(ctx.out, file), { force: true });
    return { files: [], bytes: 0, objects: 0, counts: r.counts, ...more, dates };
  }
  const json = JSON.stringify({ format: OBJECTS_FORMAT, version: OBJECTS_VERSION, objects: r.objects } satisfies ObjectsFile);
  await put(path.join(ctx.out, file), json);
  return { files: [file], bytes: Buffer.byteLength(json), objects: r.objects.length, minY: 0, maxY: 0, counts: r.counts, ...more, dates };
}

/** The points of a line in plan. */
const flat = (l: ArrayLike<number>): P2[] => Array.from({ length: l.length / 3 }, (_, i) => [l[i * 3]!, l[i * 3 + 1]!]);

/** What is read around a car park, m: more than its way to the street. */
const CAR_PARK_REACH = 40;

/** The places in the car parks that reach into a tile, each car park looked at as a whole. `besides`: the parking beside the streets. */
async function carParksIn(def: Extract<JobDef, { kind: 'objects' }>, ctx: JobContext, besides: readonly Polygon[]): Promise<ReturnType<typeof placeCarParks> | undefined> {
  const once = <T>(list: readonly T[]): T[] => [...new Map(list.map((x) => [JSON.stringify(x), x])).values()];
  const found = once(def.additions.flatMap((a) => readCarParks(a.file, def.rect)));
  if (!found.length || !ctx.roadsFile) return undefined;
  const gpkg = await roadsOfBuild(ctx, ctx.roadsFile);
  const reach = pad(boundingRect([...found.flatMap((p) => p.polygons), rectToPolygon(def.rect)[0]!]), CAR_PARK_REACH);
  const parks = once(def.additions.flatMap((a) => readCarParks(a.file, reach)));
  const lanes = once(def.additions.flatMap((a) => readCarParkLanes(a.file, reach)));
  const shapes = (source: string, table: string) => featuresInRect(source, table, [], reach, 'geom', { optional: true }).flatMap((r) => (r.geom instanceof Uint8Array ? [parseGpkg(r.geom)] : []));
  const strip = (width: number) => (l: ArrayLike<number>): Polygon[] => strips(flat(l), width);
  const survey = ctx.survey?.file;
  const solid = [
    ...shapes(gpkg, 'tlm_bauten_gebaeude_footprint').flatMap((g) => g.polygons),
    ...(coverOf(ctx, gpkg)?.areas(reach) ?? []).flatMap((a) => (a.kind === 'island' ? [a.polygon] : [])),
    ...roundaboutIslands(gpkg, reach, widthsOf(ctx)),
    ...shapes(gpkg, 'tlm_bauten_mauer').flatMap((g) => g.lines.flatMap(strip(TLM_WALL))),
    ...(survey ? [...shapes(survey, 'wall_area').flatMap((g) => g.polygons), ...shapes(survey, 'wall_line').flatMap((g) => g.lines.flatMap(strip(LINE_WALL)))] : []),
    ...def.additions.flatMap((a) => readBarriers(a.file, reach)).flatMap((b) => strips(b.line, BARRIER)),
    ...besides,
  ];
  const trees = shapes(gpkg, 'tlm_bb_einzelbaum').flatMap((g) => g.points.map(([e, n]): P2 => [e!, n!]));
  return placeCarParks({ rect: def.rect, origin: ctx.origin, parks, lanes, roads: (await loadShards(def.around)).lines, solid, trees });
}

// ------------------------------------------------------------------ walls

/** The room of a guardrail or a fence that has only a line, m. */
const BARRIER = 0.6;
/** The thickness of a wall that a source has as a line only, m: of the survey, and of swissTLM3D (large walls). */
const LINE_WALL = 0.3;
const TLM_WALL = 0.5;
/** How far around a tile the lines of its walls are read, m. */
const WALL_EDGES = 200;
/** How far beyond the margin of the walls the terrain is read, m: to both sides of a wall, whole posts. */
const WALL_TERRAIN = 12;

/** The islands of roundabouts: the land inside their rings. */
function roundaboutIslands(gpkg: string, rect: Rect, widths: Map<string, RoadWidth> | undefined): Polygon[] {
  const rows = roadRowsInRect(gpkg, ['uuid', 'kreisel'], rect, { ...(widths ? { widths } : {}), optional: true }) as { uuid: string; kreisel: string | null; geom: Uint8Array }[];
  const lines = rows.filter((r) => r.kreisel === 'Wahr').flatMap((r) => parseGpkgLines(r.geom).map((points, i) => ({ id: `${r.uuid}#${i}`, points, width: 0 })));
  return closedRings(lines).map((ring) => [
    ring.flatMap(({ line, flip }) => {
      const pts = sourceLine(line.points).pts.map(([e, n]): [number, number] => [e, n]);
      return flip ? pts.reverse() : pts;
    }),
  ]);
}

async function wallsJob(def: Extract<JobDef, { kind: 'walls' }>, ctx: JobContext): Promise<JobResult> {
  const file = WALLS_FILES.replace('{x}_{y}', def.id);
  const nothing = async (): Promise<JobResult> => {
    // one from an earlier build
    await rm(path.join(ctx.out, file), { force: true });
    return { files: [], bytes: 0, walls: 0, triangles: 0 };
  };
  const { heights } = worker(ctx);
  if (!ctx.roadsFile || !heights.covers(def.rect)) return nothing();
  const gpkg = await roadsOfBuild(ctx, ctx.roadsFile);
  const read = pad(def.rect, WALLS_MARGIN);
  const shapes = (source: string, table: string, rect = read) => featuresInRect(source, table, [], rect, 'geom', { optional: true }).flatMap((r) => (r.geom instanceof Uint8Array ? [parseGpkg(r.geom)] : []));
  const cover = coverOf(ctx, gpkg);
  // most lines of the survey are the edges of a wall (read further, so that two tiles find the same walls)
  const edges = ctx.survey ? wallFaces(shapes(ctx.survey.file, 'wall_line', pad(def.rect, WALL_EDGES)).flatMap((g) => g.lines.map(flat))) : undefined;
  const areas = ctx.survey ? [...shapes(ctx.survey.file, 'wall_area').flatMap((g) => g.polygons), ...edges!.areas] : [];
  const surveyed = (edges?.lines ?? []).map((points) => ({ points, width: LINE_WALL }));
  // the large walls of swissTLM3D where the survey has no data
  const large = shapes(gpkg, 'tlm_bauten_mauer').flatMap((g) => g.lines.map((l) => ({ points: flat(l), width: TLM_WALL }))).filter((l) => !cover || !l.points.some(([e, n]) => cover.covered(e, n)));
  const mapped = def.additions?.flatMap((f) => readBarriers(f, read));
  if (!areas.length && !surveyed.length && !large.length && !mapped) return nothing();
  const net = await loadShards(def.shards);
  if (!net.lines.length) return nothing();
  const spacing = 2;
  const around = pad(read, WALL_TERRAIN);
  const { grid } = await heights.read(pad(around, 2 * spacing), spacing);
  if (grid.data.some((v) => Number.isNaN(v))) applyFill(grid, await fillOf(ctx));
  const ground = new TerrainPosts(around, spacing, grid);
  const fitted = new TerrainPosts(around, spacing, grid);
  fitTerrainToRoads(fitted, net);
  const buildings = shapes(gpkg, 'tlm_bauten_gebaeude_footprint').flatMap((g) => g.polygons);
  const islands = [...(cover?.areas(read) ?? []).flatMap((a) => (a.kind === 'island' ? [a.polygon] : [])), ...roundaboutIslands(gpkg, read, widthsOf(ctx))];
  const r = buildWalls(def.rect, ctx.origin, {
    areas,
    lines: [...surveyed, ...large],
    net,
    ground,
    fitted,
    buildings,
    islands,
    built: builtShareOf(ctx, gpkg),
  });
  const b = mapped && buildBarriers(def.rect, ctx.origin, { mapped, net, fitted, buildings, islands, wallNear: r.topNear });
  if (!r.meshes.length && !b?.nodes.length) return nothing();
  const nodes = r.meshes.map(({ kind, mesh, sides }): SceneNode => ({ name: `walls/${def.id}/${kind}`, mesh, material: 'walls', color: WALLS_COLOUR, extras: { kind: 'walls', tile: def.id, walls: kind, sides } satisfies WallExtras }));
  for (const { kind, mesh, sides, pieces } of b?.nodes ?? []) nodes.push({ name: `walls/${def.id}/${kind}`, mesh, material: 'walls', color: WALLS_COLOUR, extras: { kind: 'walls', tile: def.id, walls: kind, sides, pieces } satisfies WallExtras });
  const glb = writeGlb(nodes, GENERATOR);
  await put(path.join(ctx.out, file), glb);
  const meshes = nodes.map((n) => n.mesh!);
  const boxes = meshes.map((m) => m.bounds());
  const counts = b && ({ mapped: b.mapped, guessed: b.guessed, left: b.left, gaps: b.gaps, wrong: b.wrong, triangles: b.nodes.reduce((s, n) => s + n.mesh.triangleCount, 0) } satisfies BarrierCounts);
  return {
    files: [file],
    bytes: glb.byteLength,
    walls: Math.max(1, Math.round(r.length + (counts ? metresOf(counts) : 0))),
    triangles: meshes.reduce((s, m) => s + m.triangleCount, 0),
    minY: Math.min(...boxes.map((b) => b.min[1])),
    maxY: Math.max(...boxes.map((b) => b.max[1])),
    counts: r.counts,
    ...(counts ? { barriers: counts } : {}),
  };
}

// ------------------------------------------------------------------ far buildings

const linear = (c: readonly number[]): [number, number, number] => [srgbToLinear(c[0]! / 255), srgbToLinear(c[1]! / 255), srgbToLinear(c[2]! / 255)];

/**
 * Adds one box (10 triangles: four walls and the top) to `mesh`, its cell
 * index in TEXCOORD_0.x, and the facade look's colours in `_TONE` (walls the
 * average facade tone, the top the roof colour as the roof pattern darkens it).
 */
export function addBox(mesh: Mesh, box: FarBox, origin: Origin, cell: number): void {
  const corners = [0, 1, 2, 3].map((k) => [box.c[k * 2]! - origin.e0, origin.n0 - box.c[k * 2 + 1]!] as [number, number]);
  // counter-clockwise seen from above in (x, z) means clockwise in (E, N); make the walls face out
  const ccw = (corners[1]![0] - corners[0]![0]) * (corners[2]![1] - corners[0]![1]) - (corners[2]![0] - corners[0]![0]) * (corners[1]![1] - corners[0]![1]) < 0;
  if (!ccw) corners.reverse();
  const wall = linear(box.wall);
  const roof = linear(box.roof);
  const tone = linear(box.tone ?? box.wall);
  const roofTone = roof.map((c) => c * ROOF_PATTERN_AVERAGE) as [number, number, number];
  const tones = (mesh.attributes._TONE ??= { size: 3, type: 'uint8n', values: [] });
  const v = (x: number, y: number, z: number, n: [number, number, number], c: [number, number, number]): number => {
    mesh.positions.push(x, y, z);
    mesh.normals.push(...n);
    mesh.colors.push(...c);
    mesh.uvs.push(cell, 0);
    // the same shading as the colour: the wall foot darker, the top the roof
    const t = c === roof ? roofTone : tone;
    const k = c === roof || c === wall ? 1 : 0.9;
    tones.values.push(t[0] * k, t[1] * k, t[2] * k);
    return mesh.positions.length / 3 - 1;
  };
  for (let k = 0; k < 4; k++) {
    const a = corners[k]!;
    const b = corners[(k + 1) % 4]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    // outward normal of a counter-clockwise (seen from above, x east z south) ring edge
    const n: [number, number, number] = [-dz / l, 0, dx / l];
    const shade: [number, number, number] = [wall[0] * 0.9, wall[1] * 0.9, wall[2] * 0.9];
    const i0 = v(a[0], box.bottom, a[1], n, shade);
    const i1 = v(b[0], box.bottom, b[1], n, shade);
    const i2 = v(b[0], box.top, b[1], n, wall);
    const i3 = v(a[0], box.top, a[1], n, wall);
    mesh.indices.push(i0, i2, i1, i0, i3, i2);
  }
  const up: [number, number, number] = [0, 1, 0];
  const t = corners.map((c) => v(c[0], box.top, c[1], up, roof));
  mesh.indices.push(t[0]!, t[2]!, t[1]!, t[0]!, t[3]!, t[2]!);
}

async function farJob(def: Extract<JobDef, { kind: 'far' }>, ctx: JobContext): Promise<JobResult> {
  const mesh = new Mesh();
  let count = 0;
  for (const c of def.cells) {
    const boxes = deserialize(await readFile(c.file)) as FarBox[];
    for (const b of boxes) addBox(mesh, b, ctx.origin, c.index);
    count += boxes.length;
  }
  if (mesh.isEmpty) return { files: [], bytes: 0, buildings: 0, triangles: 0 };
  const glb = writeGlb([{ name: `buildings-far/${def.id}`, mesh, material: 'far', color: '#ffffff', extras: { kind: 'buildings-far', tile: def.id } }], GENERATOR);
  const file = `buildings-far/${def.id}.glb`;
  await put(path.join(ctx.out, file), glb);
  const b = mesh.bounds();
  return { files: [file], bytes: glb.byteLength, buildings: count, triangles: mesh.triangleCount, minY: b.min[1], maxY: b.max[1] };
}

// ------------------------------------------------------------------ roads per tile

async function roadTileJob(def: Extract<JobDef, { kind: 'roads-tile' }>, ctx: JobContext): Promise<JobResult> {
  const net = await loadShards([def.shard]);
  if (!net.lines.length) return { files: [], bytes: 0, triangles: 0, lines: 0 };
  const files: string[] = [];
  let bytes = 0;
  const r = roadMesh(net, def.rect, ctx.origin);
  let minY = Infinity;
  let maxY = -Infinity;
  if (!r.mesh.isEmpty) {
    const glb = writeGlb([{ name: `roads/${def.id}`, mesh: r.mesh, material: 'road', color: '#ffffff', unlit: true, doubleSided: true, extras: { kind: 'roads', tile: def.id } }], GENERATOR);
    const file = `roads/${def.id}.glb`;
    await put(path.join(ctx.out, file), glb);
    files.push(file);
    bytes += glb.byteLength;
    const b = r.mesh.bounds();
    minY = b.min[1];
    maxY = b.max[1];
  }
  const centre = roadCentrelines(net, def.rect, ctx.origin);
  if (centre.file.lines.length) {
    const json = JSON.stringify(centre.file);
    const file = `roads/lines/${def.id}.json`;
    await put(path.join(ctx.out, file), json);
    files.push(file);
    bytes += json.length;
  }
  return { files, bytes, triangles: r.mesh.triangleCount, lines: centre.file.lines.length, length: Math.round(centre.length), minY, maxY };
}

// ------------------------------------------------------------------ terrain

async function terrainJob(def: Extract<JobDef, { kind: 'terrain' }>, ctx: JobContext): Promise<JobResult> {
  const { heights } = worker(ctx);
  const spacing = def.level.spacing;
  const t0 = performance.now();
  let grid: Grid;
  let emptyPosts = 0;
  if (def.data) {
    grid = (await heights.read(pad(def.rect, spacing * 2), spacing)).grid;
  } else {
    const w = def.posts + 5;
    grid = { minE: def.rect.minE - 2 * spacing, maxN: def.rect.maxN + 2 * spacing, res: spacing, width: w, height: w, bands: 1, data: new Float32Array(w * w).fill(Number.NaN) };
  }
  // the national base: DHM25 where there are no detailed heights
  if (def.national) await applyNational(grid, ctx);
  // posts without data (for the manifest's flags), before the holes are filled
  const n = def.posts;
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const e = def.rect.minE + (i * (def.rect.maxE - def.rect.minE)) / n;
      const nn = def.rect.maxN - (j * (def.rect.maxN - def.rect.minN)) / n;
      if (Number.isNaN(sample(grid, e, nn))) emptyPosts++;
    }
  // cells without data (also in the margin around the tile, which the posts at its edge interpolate with) get the fill field
  let nanCells = 0;
  for (const v of grid.data) if (Number.isNaN(v)) nanCells++;
  const fill = nanCells > 0 ? await fillOf(ctx) : undefined;
  if (nanCells > 0 && !fill) throw new Error('the fill field is missing (run the fill job first)');
  applyFill(grid, fill);
  const posts = new TerrainPosts(def.rect, spacing, grid);
  let fitted = 0;
  const nets: RoadNetwork[] = [];
  if (def.level.roadsFitted && def.shards.length) {
    const own = await loadShards(def.shards);
    nets.push(own);
    fitted = fitTerrainToRoads(posts, own);
  }
  // the national roads (their own network, so their shards are merged apart): on coarse posts the whole spacing counts as under the road
  if (def.nationalShards?.length) {
    const national = await loadShards(def.nationalShards);
    nets.push(national);
    fitted += fitTerrainToRoads(posts, national, spacing > 8 ? { insideReach: spacing } : {});
  }
  const skirt = Math.max(20, 3 * spacing);
  // the skirt stops above the road tunnels, which it would hang through
  const skirts = nets.length ? skirtDepths(posts, nets, skirt, skirtBorder(posts.nx)) : undefined;
  // the national base's tiles (DHM25, metres of accuracy) in 10 cm steps, which pack about a fifth smaller
  const data = gzipSync(encodeTerrain({ n: posts.nx, skirt, heights: posts.heights, ...(skirts ? { skirts } : {}), ...(def.national && !def.data ? { minStep: NATIONAL_HEIGHT_STEP } : {}) }), { level: 6 });
  const file = `terrain/${def.id}.bin`;
  await put(path.join(ctx.out, file), data);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const h of posts.heights) {
    minY = Math.min(minY, h);
    maxY = Math.max(maxY, h);
  }
  const totalPosts = (posts.nx + 1) * (posts.ny + 1);
  return {
    files: [file],
    bytes: data.byteLength,
    // as the viewer meshes it: the grid's cells and the skirt
    triangles: 2 * posts.nx * posts.ny + 4 * (posts.nx + posts.ny),
    minY: Math.floor(minY * 100) / 100,
    maxY: Math.ceil(maxY * 100) / 100,
    emptyPosts: emptyPosts / totalPosts,
    fitted,
    ...(def.nationalShards?.length ? { nationalFit: true } : {}),
    ms: { heights: performance.now() - t0 },
  };
}

/**
 * The aerial image of one terrain tile in one set: the imagery mosaic read at
 * `read` m per pixel (per 1 km cell the coarsest source still that fine, so
 * the low set takes the 2 m imagery where it exists) and resampled to
 * `size` px; without any imagery over the tile, the artificial ground at
 * `emptySize` px.
 */
async function imageryJob(def: Extract<JobDef, { kind: 'imagery' }>, ctx: JobContext): Promise<JobResult> {
  const { imagery } = worker(ctx);
  let size = def.size;
  let rgba: Uint8Array;
  let empty = 1;
  if (imagery.covers(def.rect)) {
    const ir = await imagery.read(def.rect, def.read);
    const img = tileImage(ir.grid, def.rect, size);
    rgba = img.rgba;
    empty = img.empty;
  } else {
    size = def.emptySize;
    const none: Grid = { minE: def.rect.minE, maxN: def.rect.maxN, res: def.rect.maxE - def.rect.minE, width: 1, height: 1, bands: 4, data: new Uint8Array(4) };
    rgba = tileImage(none, def.rect, size).rgba;
  }
  const jpg = encodeJpeg(rgba, size, 80);
  const file = `imagery/${def.set}/${def.id}.jpg`;
  await put(path.join(ctx.out, file), jpg);
  return { files: [file], bytes: jpg.byteLength, size, empty };
}

// ------------------------------------------------------------------ ground (land cover)

async function groundJob(def: Extract<JobDef, { kind: 'ground' }>, ctx: JobContext): Promise<JobResult> {
  const gpkg = ctx.roadsFile ? await roadsOfBuild(ctx, ctx.roadsFile) : undefined;
  const buildings: FarBox[] = [];
  for (const f of def.boxes) buildings.push(...(deserialize(await readFile(f)) as FarBox[]));
  const widths = widthsOf(ctx);
  const lanes = lanesOf(ctx);
  const survey = gpkg ? coverOf(ctx, gpkg) : undefined;
  const decks = def.pavements ? (await Promise.all(def.shards.map((f) => decksIn(ctx, f)))).flat() : [];
  const near = pad(def.rect, 30);
  const inside = buildings.filter((b) => {
    const es = [b.c[0]!, b.c[2]!, b.c[4]!, b.c[6]!];
    const ns = [b.c[1]!, b.c[3]!, b.c[5]!, b.c[7]!];
    return Math.max(...es) > near.minE && Math.min(...es) < near.maxE && Math.max(...ns) > near.minN && Math.min(...ns) < near.maxN;
  });
  const areas = [...new Map((def.additions ?? []).flatMap((f) => readAreas(f, pad(def.rect, 20))).map((a) => [`${a.kind} ${a.osm}`, a])).values()];
  const { tile, stats } = groundTile(def.rect, def.size, { ...(areas.length ? { areas } : {}), ...(gpkg ? { gpkg } : {}), ...(def.parks ? { parks: def.parks } : {}), ...(def.vines && gpkg ? { vineyards: (worker(ctx).vineyards ??= new Vineyards(gpkg, ctx.survey?.file)).in(def.rect), ...(ctx.survey ? { walls: readSurveyWalls(ctx.survey.file, pad(def.rect, FROM_WALL)) } : {}) } : {}), buildings: inside, trees: def.trees, ...(def.forecourts && gpkg ? { built: builtShareOf(ctx, gpkg) } : {}), ...(widths ? { widths } : {}), ...(lanes ? { lanes } : {}), ...(def.pavements && gpkg ? { pavements: { built: builtShareOf(ctx, gpkg), decks } } : {}), ...(survey ? { survey } : {}) });
  const data = gzipSync(encodeGround(tile), { level: 9 });
  const file = `ground/${def.id}.bin`;
  await put(path.join(ctx.out, file), data);
  return { files: [file], bytes: data.byteLength, ...stats };
}

// ------------------------------------------------------------------ map and navigation

/** The graph reaches this far beyond the area, so routes near its edge may leave it briefly, m. */
const NAV_MARGIN = 500;

/** The road graph and the place index of the whole area. */
async function navJob(def: Extract<JobDef, { kind: 'nav' }>, ctx: JobContext): Promise<JobResult> {
  if (!ctx.roadsFile) return { files: [], bytes: 0, nodes: 0, edges: 0 };
  const gpkg = await roadsOfBuild(ctx, ctx.roadsFile);
  const near = regionTest(ctx.region);
  const widths = widthsOf(ctx);
  const lines = readGraphLines(gpkg, pad(ctx.area, NAV_MARGIN), widths).filter((l) => near(pad(pointsBox(l.points), NAV_MARGIN)));
  const read = readPlaces(gpkg, ctx.area, widths);
  let placeArea = ctx.area;
  if (def.national && ctx.national) {
    // the national roads (those not read already) and the country's settlements and localities
    const seen = new Set(lines.map((l) => l.id));
    for (const l of graphLinesOf(selectNationalRoads(gpkg, { graph: true, ...(widths ? { widths } : {}) }).rows)) if (!l.id || !seen.has(l.id)) lines.push(l);
    read.places.push(...readSettlements(gpkg, ctx.national.extent));
    placeArea = ctx.national.extent;
  }
  const graph = buildGraph(lines, ctx.origin);
  const places = buildPlaces(read.places, ctx.origin, placeArea);
  const files = ['nav/graph.json', 'nav/places.json'];
  const texts = [JSON.stringify(graph), JSON.stringify(places)];
  for (let i = 0; i < files.length; i++) await put(path.join(ctx.out, files[i]!), texts[i]!);
  const parts = componentSizes(graph);
  const edges = graph.edges.length / 6;
  const counts: Record<string, number> = {};
  for (const p of places.places) counts[PLACE_KINDS[p[1]]!] = (counts[PLACE_KINDS[p[1]]!] ?? 0) + 1;
  return {
    files,
    bytes: texts.reduce((t, x) => t + x.length, 0),
    nodes: graph.nodes.length / 2,
    edges,
    points: graph.geom.length / 3,
    // share of the edges in the largest connected part, and how many parts
    connected: parts.length ? parts[0]! / edges : 0,
    parts: parts.length,
    places: counts,
  };
}

/** The national border as lines (`borderLines`); none without swissBOUNDARIES3D. */
async function readBorder(ctx: JobContext): Promise<number[][]> {
  return ctx.boundariesFile ? borderLines(nationOutline(await extractFirstEntry(ctx.boundariesFile.file))) : [];
}

/** The national border of the whole package in one file, for the minimap; no file where it has none. */
async function borderJob(ctx: JobContext): Promise<JobResult> {
  const tile = borderTile(await readBorder(ctx), ctx.national?.extent ?? ctx.area, ctx.origin);
  if (!tile) return { files: [], bytes: 0 };
  const json = JSON.stringify(tile);
  await put(path.join(ctx.out, BORDER_FILE), json);
  return { files: [BORDER_FILE], bytes: json.length };
}

/** The height of the built roads on the ground at a place, of the one nearest to it at about the height `h`. */
export function roadSurface(lines: readonly NetLine[]): (e: number, n: number, h: number) => number | undefined {
  const size = 200;
  const reach = 12;
  const near = new Map<string, NetLine[]>();
  for (const l of lines) {
    if (l.carried || l.tunnel || !l.pts.length) continue;
    const b = pad(pointsBox(l.pts.flatMap((p) => [p[0], p[1], 0])), reach);
    for (let x = Math.floor(b.minE / size); x <= Math.floor(b.maxE / size); x++)
      for (let y = Math.floor(b.minN / size); y <= Math.floor(b.maxN / size); y++) (near.get(`${x},${y}`) ?? near.set(`${x},${y}`, []).get(`${x},${y}`)!).push(l);
  }
  return (e, n, h) => {
    let best = reach;
    let out: number | undefined;
    for (const l of near.get(`${Math.floor(e / size)},${Math.floor(n / size)}`) ?? []) {
      const q = projectOnLine(l, [e, n]);
      if (q.d >= best) continue;
      const y = surfaceAt(l, q.s, q.u);
      if (Math.abs(y - h) > 1.5) continue;
      best = q.d;
      out = y;
    }
    return out;
  };
}

/** The rail paths of the area, where the region has its 1 km cells; no file where no railway is. */
async function railsJob(def: Extract<JobDef, { kind: 'rails' }>, ctx: JobContext): Promise<JobResult> {
  if (!ctx.roadsFile) return { files: [], bytes: 0 };
  const inRegion = regionTest(ctx.region);
  const widths = widthsOf(ctx);
  const rails = await railsOf(await roadsOfBuild(ctx, ctx.roadsFile), ctx.area, ctx.origin, {
    // (by the 1 km cell, so a track on its edge is in one)
    inside: (e, n) => {
      const [x, y] = [Math.floor(e / 1000) * 1000 + 500, Math.floor(n / 1000) * 1000 + 500];
      return inRegion({ minE: x, minN: y, maxE: x, maxN: y });
    },
    surface: roadSurface((await loadShards(def.shards)).lines),
    ...(widths ? { roads: { widths } } : {}),
    heights: async () => {
      const cells = await networkGrids(ctx, def.grids);
      await worker(ctx).heights.closeAll();
      return heightIn(cells);
    },
  });
  if (!rails) return { files: [], bytes: 0 };
  const json = JSON.stringify(rails.file);
  await put(path.join(ctx.out, RAILS_FILE), json);
  return { files: [RAILS_FILE], bytes: json.length, osm: rails.osm, ...rails.counts, ...(rails.skipped ? { skipped: rails.skipped } : {}) };
}

/** The map tiles of one block (a square of whole tiles of every map level). */
async function mapJob(def: Extract<JobDef, { kind: 'map' }>, ctx: JobContext): Promise<JobResult> {
  if (!ctx.roadsFile) return { files: [], bytes: 0, tiles: [] };
  const gpkg = await roadsOfBuild(ctx, ctx.roadsFile, !!def.national);
  // only what lies in the area (the country for the national overview; a little beyond, so lines run to its edge)
  const a = pad(def.national && ctx.national ? ctx.national.extent : ctx.area, 50);
  const rect = { minE: Math.max(def.rect.minE, a.minE), minN: Math.max(def.rect.minN, a.minN), maxE: Math.min(def.rect.maxE, a.maxE), maxN: Math.min(def.rect.maxN, a.maxN) };
  if (rect.minE >= rect.maxE || rect.minN >= rect.maxN) return { files: [], bytes: 0, tiles: [] };
  // the border also from just outside the block: the tiles draw a margin beyond their edge
  const features = [...readMapFeatures(gpkg, rect, widthsOf(ctx)), ...borderFeatures(await readBorder(ctx), pad(rect, 50))];
  const tiles = def.national ? buildMapTiles(features.filter((f) => f.minLevel === 0 && NATIONAL_MAP_CLASSES.has(f.cls)), def.rect, def.grid, ctx.origin, [NATIONAL_MAP_LEVEL]) : buildMapTiles(features, def.rect, def.grid, ctx.origin);
  const files: string[] = [];
  let bytes = 0;
  const list: [number, number, number][] = [];
  for (const t of tiles.values()) {
    const file = def.national ? NATIONAL_MAP_FILES.replace('{x}', String(t.x)).replace('{y}', String(t.y)) : `map/${t.level}/${t.x}_${t.y}.json`;
    const json = JSON.stringify(t.tile);
    await put(path.join(ctx.out, file), json);
    files.push(file);
    bytes += json.length;
    list.push([t.level, t.x, t.y]);
  }
  return { files, bytes, tiles: list };
}

/** The address tiles reach this far beyond the area (roads near its edge), m. */
const ADDRESS_MARGIN = 100;

/**
 * The address tiles of the whole area: the addresses streamed from the
 * national CSV (when downloaded), the roads, exits and settlement areas from
 * swissTLM3D. Without the CSV the tiles still name the streets, without
 * house numbers.
 */
async function addressJob(def: Extract<JobDef, { kind: 'address' }>, ctx: JobContext): Promise<JobResult> {
  if (!ctx.roadsFile) return { files: [], bytes: 0, tiles: [] };
  const gpkg = await roadsOfBuild(ctx, ctx.roadsFile);
  const rect = pad(ctx.area, ADDRESS_MARGIN);
  const input = {
    addresses: ctx.addressFile ? await readAddresses(ctx.addressFile.file, rect) : [],
    roads: readAddressRoads(gpkg, rect, widthsOf(ctx)),
    exits: readExits(gpkg, rect),
    localities: readLocalities(gpkg, rect),
  };
  const tiles = buildAddressTiles(input, def.grid, ctx.area, ctx.origin);
  if (ctx.region) {
    const near = regionTest(ctx.region);
    const g = def.grid;
    for (const [k, t] of tiles) if (!near({ minE: g.originE + t.x * g.size, maxE: g.originE + (t.x + 1) * g.size, maxN: g.originN - t.y * g.size, minN: g.originN - (t.y + 1) * g.size })) tiles.delete(k);
  }
  const files: string[] = [];
  let bytes = 0;
  const list: [number, number][] = [];
  const counts = { addresses: 0, roads: 0, exits: 0, localities: 0 };
  for (const t of tiles.values()) {
    const file = `nav/address/${t.x}_${t.y}.json`;
    const json = JSON.stringify(t.tile);
    await put(path.join(ctx.out, file), json);
    files.push(file);
    bytes += json.length;
    list.push([t.x, t.y]);
    counts.addresses += t.tile.addresses.length / ADDRESS_FIELDS;
    counts.roads += t.tile.roads.length / ROAD_FIELDS;
    counts.exits += t.tile.exits.length / EXIT_FIELDS;
    counts.localities += t.tile.localities.length;
  }
  return { files, bytes, tiles: list, counts, withNumbers: !!ctx.addressFile };
}

/**
 * The location line's tiles along the national roads outside the region of
 * detail (`cells`, ids on the 1 km grid): the roads with their names and
 * numbers, the motorway exits and the settlement areas; no house addresses.
 */
async function nationalAddressJob(def: Extract<JobDef, { kind: 'address-national' }>, ctx: JobContext): Promise<JobResult> {
  if (!ctx.roadsFile || !ctx.national) return { files: [], bytes: 0, tiles: [] };
  const gpkg = await roadsOfBuild(ctx, ctx.roadsFile, true);
  const g = def.grid;
  const cells = new Set(def.cells);
  const inCells = (r: Rect) => {
    for (let y = Math.floor((g.originN - r.maxN) / g.size); y <= Math.floor((g.originN - r.minN) / g.size); y++)
      for (let x = Math.floor((r.minE - g.originE) / g.size); x <= Math.floor((r.maxE - g.originE) / g.size); x++) if (cells.has(`${x}_${y}`)) return true;
    return false;
  };
  const ext = ctx.national.extent;
  const rows = selectNationalRoads(gpkg).rows.filter((r) => {
    const b = rowBox(r);
    return !!b && inCells(b);
  });
  const input = { addresses: [], roads: addressRoadsOf(gpkg, rows), exits: readExits(gpkg, ext), localities: readLocalities(gpkg, ext) };
  const tiles = buildAddressTiles(input, g, ext, ctx.origin);
  const files: string[] = [];
  let bytes = 0;
  const list: [number, number][] = [];
  const counts = { addresses: 0, roads: 0, exits: 0, localities: 0 };
  for (const [k, t] of tiles) {
    if (!cells.has(k)) continue;
    const file = `nav/address/${t.x}_${t.y}.json`;
    const json = JSON.stringify(t.tile);
    await put(path.join(ctx.out, file), json);
    files.push(file);
    bytes += json.length;
    list.push([t.x, t.y]);
    counts.roads += t.tile.roads.length / ROAD_FIELDS;
    counts.exits += t.tile.exits.length / EXIT_FIELDS;
    counts.localities += t.tile.localities.length;
  }
  return { files, bytes, tiles: list, counts };
}
