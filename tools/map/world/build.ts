/**
 * Builds (or continues building) a world package: plans the tiles, turns
 * them into jobs with input fingerprints, runs the jobs in worker threads
 * (skipping what is unchanged) and writes `manifest.json` from everything
 * built so far. See tools/map/README.md, "World package".
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { boundingRect, pad, polygonIntersectsRect, rectsOverlap, type Rect } from '../../lib/geometry.ts';
import { sheetNumber, sheetRect } from '../../lib/map-sheets.ts';
import { pavedGround, TLM_PAVED } from '../../osm-additions/airports.ts';
import { featuresInRect, parseGpkg } from '../geopackage.ts';
import { BESIDE, isDxf, reachesOut, sheetEnvelope, sheetName, sheetsOver } from '../building-sheets.ts';
import { cellsOf } from '../raster.ts';
import { ADDRESSES_COLLECTION, BOUNDARIES_COLLECTION, BUILDINGS_2_COLLECTION, BUILDINGS_COLLECTION, datasetYear, DHM25_COLLECTION, fingerprint, ROADS_COLLECTION, type AdditionsFile, type RasterTile, type SourceFile, type SwisstopoFiles } from '../sources.ts';
import { ATTRIBUTION, type SourceDataset } from '../types.ts';
import { boxesFile, OPEN_ROOFS_REACH, correctionFile, dhm25File, fillFile, GENERATOR, heightsFile, nationalShardFile, networkCells, networkHeightsRect, sheetPartFile, shardFile, type ChurchCounts, type JobContext, type JobDef, type JobResult, type LayerGrid } from './jobs.ts';
import { DEFAULT_SHAPE, planWorld, type NationalPlan, type PlannedTile, type WorldPlan, type WorldShape } from './plan.ts';
import { isLarge, missingLine, missingSheets, partSheets } from './missing-buildings.ts';
import { MAP_LEVELS, NATIONAL_MAP_FILES, NATIONAL_MAP_LEVEL } from './navmap.ts';
import { childIndex, gridFor, gridRect as rootsRect, levelCols, levelRows, tileSize } from './quadtree.ts';
import { NATIONAL_FIT_SPACING, NATIONAL_LEVELS, nationCells, nationOutline } from './national.ts';
import type { OpenRoofCounts } from '../open-roofs.ts';
import { hasMovedRings, plannedRoads, RINGS_VERSION } from '../road-rows.ts';
import { hasOldImportLines } from '../roads.ts';
import { roadCells, selectNationalRoads } from './national-roads.ts';
import { extractFirstEntry } from '../zip.ts';
import { dropRaceBuild, withPackage, writeRaceBuild } from './race-build.ts';
import type { OpenDataInfo, SurveyCut } from '../../swisstopo-download/manifest.ts';
import { dropJobs, hashOf, needsBuild, planJobs, previewJobs, readState, runJobs, writeState, type BuildState, type Job, type RunSummary } from './schedule.ts';
import type { MapManifest } from './nav-format.ts';
import type { AddressManifest } from './address-format.ts';
import type { RailsManifest } from './rails-format.ts';
import { TILE_FLAG_EMPTY, TILE_FLAG_GROUND, TILE_FLAG_IMAGERY_HIGH, TILE_FLAG_IMAGERY_LOW, TILE_FLAG_NO_IMAGERY, TILE_FLAG_PARTLY_EMPTY, TILE_FLAG_REFINABLE, TILE_FLAG_ROADS_FITTED, WORLD_FORMAT, WORLD_VERSION, type ImagerySet, type SurveyRecord, type WorldImagery, type WorldLayer, type WorldLevel, type WorldManifest, type OsmFiles, type OsmRecord, type WorldTerrainTile, type WorldTunnels } from './types.ts';
import type { JobMessage, JobReply } from './worker.ts';
import { regionTest } from './region.ts';
import { isFormat } from '../../lib/format-id.ts';
import { OPEN_DATA_COLLECTION, withOsmCredit, withSurveyCredits } from '../../lib/source-terms.ts';
import { readMeta } from '../../lib/geopackage-write.ts';
import { ADDITIONS_MARGIN, ADDITIONS_VERSION, PLAYGROUND_POINTS, readAirports, readMatching, readParks } from '../../osm-additions/format.ts';
import { LANES_VERSION } from '../road-lanes.ts';
import { addCounts, countLines, type ObjectCounts } from './objects.ts';
import { OBJECTS_FILES } from './objects-format.ts';
import { WALLS_FILES } from './walls-format.ts';
import { barriersLine, type BarrierCounts } from '../road-barriers.ts';
import { WALLS_MARGIN } from '../walls.ts';
import { carParksLine, type CarParkCounts } from './car-parks.ts';
import { parkingLine, type ParkingCounts } from './parking.ts';
import { buildingParts, BUILDINGS_REACH } from './airport-buildings.ts';
import { airportsLine, type AirportCounts } from './airports.ts';
import { parksLine, type ParkCounts } from './park-objects.ts';
import { LAWN_MAX_PIXEL, VINES_MAX_PIXEL } from './ground-format.ts';
import { readVineyards } from './vineyards.ts';
import { pitchesLine, type PitchCounts } from './pitches.ts';
import { tracksLine, type TrackCounts } from './tracks.ts';
import { CUT_VERSION, PAVED_TABLE, type CutFile } from '../../survey/format.ts';

/** Bump when a job's output changes for the same inputs, so those jobs are rebuilt. */
export const JOB_VERSIONS = { fill: 1, heights: 1, roads: 26, sheet: 1, terrain: 6, imagery: 1, buildings: 6, 'roads-tile': 8, far: 2, nav: 3, map: 4, border: 1, ground: 10, objects: 18, address: 2, rails: 5, walls: 3, dhm25: 1, 'roads-national': 24, 'address-national': 2 } as const;

/** Added to the version of the roads jobs where the roads come from the OpenStreetMap import (road-heights.ts, `OPEN_REACH`). */
const OPEN_ROADS = '+open1';
/** The versions of the two jobs that make road heights, for the roads of a file. */
export function roadsVersions(file: string): Record<'roads' | 'roads-national', string> {
  const open = path.basename(file).startsWith('osm_') ? OPEN_ROADS : '';
  return { roads: `${JOB_VERSIONS.roads}${open}`, 'roads-national': `${JOB_VERSIONS['roads-national']}${open}` };
}

/** Version of the pavement rule (../pavements.ts): part of the key of the ground tiles that it paints in, so those of other open data stay as they are. */
const PAVEMENTS_VERSION = 2;
/** Version of the paved ground around the houses of a town: only in the keys of a build from open data alone. Elsewhere the cadastral survey says what lies around a house. */
const FORECOURTS_VERSION = 1;
/** Version of what the ground layer takes from the cadastral survey (survey-cover.ts): only in the keys of a build with the survey. */
const COVER_VERSION = 5;
/** Version of what the ground layer takes from OpenStreetMap: only in the keys of a build with its additions. */
const AREAS_VERSION = 1;
/** Version of how the ground layer paints the paved ground of airports: only in the keys of the tiles that have some. */
const TARMAC_VERSION = 1;
/** Version of the lawns of the parks in the ground layer: only in the keys of the tiles that have some. 2: also under the trees of a park. */
const LAWN_VERSION = 2;
/** Version of the vineyards in the ground layer: only in the keys of the tiles that have some. Of their data the walls of the survey are in this part; the file of swissTLM3D and the table `cover` of the survey are in every key. */
const VINES_VERSION = 1;
/** Version of the looks of the buildings of airports (airport-buildings.ts): only in the keys of the tiles that have some. */
const AIRPORT_BUILDINGS_VERSION = 1;
/** Version of how the DXF sheets are read: only in their keys. */
const DXF_VERSION = 1;
/** What the objects of parks and playgrounds are made of (tools/osm-additions/cut.ts). */
const PARK_TABLES = ['park_path', 'flower_bed', 'playground', PLAYGROUND_POINTS, 'play_item'] as const;
/** The widest ground tile with pavements by the rule, m: beyond, they are less than a tenth of a pixel. */
const PAVEMENTS_TILE = 16_000;

export type Layer = 'terrain' | 'imagery' | 'buildings' | 'roads' | 'far' | 'map' | 'ground' | 'address' | 'objects' | 'rails' | 'walls';
export const LAYERS: readonly Layer[] = ['terrain', 'imagery', 'buildings', 'roads', 'far', 'map', 'ground', 'address', 'objects', 'rails', 'walls'];

/** The layers of a comma-separated list; throws for one that does not exist. */
export function parseLayers(list: string): Layer[] {
  const out = list.split(',').map((s) => s.trim());
  const bad = out.filter((l) => !(LAYERS as readonly string[]).includes(l));
  if (bad.length) throw new Error(`unknown layer(s) ${bad.join(', ')}; use any of ${LAYERS.join(', ')}`);
  return out as Layer[];
}

/** Ground size of a pixel of the canton imagery, m: the low set covers the levels this coarse or coarser, and reads its images at least this coarse. */
export const LOW_IMAGERY_GSD = 2;

/** The levels of the low imagery set (pixel about LOW_IMAGERY_GSD or larger) and of the high set (the finer ones). */
export function imageryLevels(levels: readonly WorldLevel[]): { low: number[]; high: number[] } {
  const low = levels.filter((l) => l.metresPerPixel >= LOW_IMAGERY_GSD * 0.95).map((l) => l.level);
  return { low, high: levels.filter((l) => !low.includes(l.level)).map((l) => l.level) };
}

export interface WorldBuildOptions {
  files: SwisstopoFiles;
  /** The site origin (E0, N0), whole metres: the house and the start view. */
  origin: { e0: number; n0: number };
  /** The extent of the package, LV95. */
  area: Rect;
  /** The region of detail inside the extent (e.g. a canton), as its 1 km cells (region.ts); default: the whole extent. */
  region?: string[];
  out: string;
  shape?: Partial<WorldShape>;
  /** Jobs at once (default: cores − 2, fewer when memory is short). */
  jobs?: number;
  /** Stop starting new jobs after this many minutes; run again to continue. */
  maxMinutes?: number;
  /** Build only the tiles that overlap this rectangle (LV95). */
  only?: Rect;
  /** Build only these terrain levels. */
  levels?: number[];
  layers?: Layer[];
  /** Keep the `sources` of the package's manifest (a build of some layers): saved races are compared with them. What the build read of other datasets or years is only logged. */
  keepSources?: boolean;
  /**
   * Read the OpenStreetMap additions (tools/osm-additions): for the layer `objects`, and for the lanes and widths of the
   * roads. Off by default: the roads are then as swissTLM3D and the survey have them, and the layer `objects` is
   * taken out, except in a world that is made from open data and has additions.
   */
  osm?: boolean;
  log?: (line: string) => void;
  now?: Date;
  /** Runs the jobs in this process instead of worker threads (tests). */
  inProcess?: boolean;
  /**
   * The national base: the coarse levels over the whole
   * country from the national heights (DHM25), with the ground cover and the
   * motorways and main roads of swissTLM3D. Needs swissBOUNDARIES3D.
   */
  national?: { heights: SourceFile; boundaries: SourceFile };
  /** The area's cut of the cadastral survey (tools/survey): the roads get the widths measured in it. Without it, the width of their class. */
  survey?: CutFile;
  /** Build the layer `walls` also without a cut of the survey: it then has the large walls of swissTLM3D only. Without it, without a cut and without `osm` (whose barriers beside the roads are in it) there is no such layer, and one of an earlier build is taken out. */
  walls?: boolean;
  /** Build also when buildings of the area are missing (missing-buildings.ts): without it such a build stops. */
  allowMissingBuildings?: boolean;
  /** Only report what a run would build and skip (per kind); nothing is run or written but the caches of the plan of a national base. */
  dryRun?: boolean;
}

/** The 1 km cells (keys "e,n" in km, as region.ts) a rectangle meets. */
function* cellKeys(r: Rect): Generator<string> {
  for (let e = Math.floor(r.minE / 1000); e < Math.ceil(r.maxE / 1000); e++) for (let n = Math.floor(r.minN / 1000); n < Math.ceil(r.maxN / 1000); n++) yield `${e},${n}`;
}

/** A national road tile: a 1 km cell of the layer grid outside the region of detail with national roads near it. */
interface NationalCell {
  t: { level: number; x: number; y: number };
  id: string;
  rect: Rect;
  priority: number;
}

const EVERYWHERE: Rect = { minE: -Infinity, minN: -Infinity, maxE: Infinity, maxN: Infinity };

/** The roads that are left out in a rectangle because they are not open yet (road-rows.ts), for a job's key: a package without any keeps its keys. */
function plannedKeyIn(gpkg: string, rect: Rect): string {
  const roads = plannedRoads(gpkg, rect);
  return roads.length ? `:planned=${hashOf(roads.join(','))}` : '';
}

/** The national roads' 1 km cells (keys "e,n" in km), cached in `cache` per swissTLM3D release and place of the roundabouts (the selection takes some seconds). */
export async function nationalRoadCells(tlm: SourceFile, cache: string, log: (line: string) => void): Promise<string[]> {
  const file = path.join(cache, 'national-road-cells.json');
  const gpkg = await extractFirstEntry(tlm.file, log);
  const key = `${fingerprint(tlm)}:rings=${RINGS_VERSION}${plannedKeyIn(gpkg, EVERYWHERE)}`;
  try {
    const c = JSON.parse(await readFile(file, 'utf8')) as { key: string; cells: string[] };
    if (c.key === key) return c.cells;
  } catch {
    // not yet
  }
  const cells = roadCells(selectNationalRoads(gpkg).rows, SHARD_MARGIN_M);
  await writeFile(`${file}.tmp`, JSON.stringify({ key, cells }));
  await rename(`${file}.tmp`, file);
  return cells;
}
/** As the road shards' margin (jobs.ts): a cell gets a road tile when a line passes within this distance. */
const SHARD_MARGIN_M = 40;

export interface WorldBuildResult {
  manifest: WorldManifest;
  run: RunSummary;
  plan: WorldPlan;
  /** A dry run's preview: per job kind, the jobs a run would build and skip. */
  preview?: Record<string, { build: number; skip: number }>;
}

/** The axes of the world frame, as the manifest says them. */
const WORLD_AXES = 'x = E - E0 (east), y = H (up), z = -(N - N0) (south); metres';

/** Memory a busy worker may need, bytes (leaf tiles: imagery grid, texture, mesh). */
const WORKER_MEMORY = 1.5e9;

export function defaultJobs(): number {
  return Math.max(1, Math.min(availableParallelism() - 2, Math.floor(freemem() / WORKER_MEMORY)));
}

/** The fingerprints of the raster tiles overlapping `rect`, as one string. */
function rasterKey(tiles: readonly RasterTile[], rect: Rect): string {
  return tiles
    .filter((t) => rectsOverlap(t.rect, rect))
    .map(fingerprint)
    .sort()
    .join(',');
}

/**
 * The terrain files overlapping `rect`, as one string. A cell with files of two
 * resolutions once gave the heights of the first in the list: the mark at the
 * end builds those again (`chooseCellTile`), and leaves all other keys as they were.
 */
export function terrainKey(tiles: readonly RasterTile[], rect: Rect): string {
  const gsds = new Map<string, number>();
  let mixed = false;
  for (const t of tiles) {
    if (!rectsOverlap(t.rect, rect)) continue;
    const cell = `${t.rect.minE},${t.rect.minN}`;
    if ((gsds.get(cell) ?? t.gsd) !== t.gsd) mixed = true;
    gsds.set(cell, t.gsd);
  }
  return `${rasterKey(tiles, rect)}${mixed ? ':coarser' : ''}`;
}

/**
 * The height files the road heights of the cells in `rect` come from, as one
 * string. With coarse open data among them each cell is read with a margin
 * (`roadHeights`), so the files beside it count too, and the mark at the end
 * builds again what was read without one. With swisstopo's files alone the
 * string is that of the files in `rect`.
 */
export function roadHeightsKey(tiles: readonly RasterTile[], rect: Rect): string {
  const margin = tiles.reduce((m, t) => (t.gsd > 2 || t.entry.open ? Math.max(m, t.gsd) : m), 0);
  if (!margin) return terrainKey(tiles, rect);
  // the cells are read whole
  const cells = { minE: Math.floor(rect.minE / 1000) * 1000, minN: Math.floor(rect.minN / 1000) * 1000, maxE: Math.ceil(rect.maxE / 1000) * 1000, maxN: Math.ceil(rect.maxN / 1000) * 1000 };
  return `${terrainKey(tiles, pad(cells, margin))}:edges`;
}

type SourceEntry = Pick<RasterTile, 'entry'>;

function sourceOf(dataset: string, collection: string, tiles: readonly SourceEntry[]): SourceDataset {
  return { dataset, collection, dates: [...new Set(tiles.map((t) => datasetYear(t.entry.itemDate)))].sort(), tiles: new Set(tiles.map((t) => t.entry.item)).size };
}

/** The source datasets of some files: swisstopo's, and in a folder with files of both also the open data's under its own name. */
function sourcesOf(open: OpenDataInfo | undefined, dataset: string, collection: string, tiles: readonly SourceEntry[]): SourceDataset[] {
  if (!open?.mixed) return [sourceOf(dataset, collection, tiles)];
  const swiss = tiles.filter((t) => t.entry.open !== 'all');
  const other = tiles.filter((t) => t.entry.open);
  return [...(swiss.length ? [sourceOf(dataset, collection, swiss)] : []), ...(other.length ? [sourceOf(open.datasets[collection] ?? dataset, OPEN_DATA_COLLECTION, other)] : [])];
}

/** The keys of the manifest that each layer of the build writes, for those that can hold OpenStreetMap data (the imagery never does). */
const MANIFEST_KEYS: Readonly<Partial<Record<Layer, readonly string[]>>> = { terrain: ['terrain'], ground: ['ground'], buildings: ['buildings'], far: ['buildingsFar'], roads: ['roads', 'roadLines', 'tunnels'], map: ['map'], address: ['address'], objects: ['objects'], rails: ['rails'], walls: ['walls'] };

/** What a build reads that holds OpenStreetMap data. */
interface OsmInputs {
  /** Roads and building sheets of the open data (tools/osm-import), and its addresses, which only the address layer holds. */
  open: readonly SourceFile[];
  /** Of these the roads file, which the rail paths are made from. */
  roads: readonly SourceFile[];
  addresses: readonly SourceFile[];
  additions: readonly AdditionsFile[];
  /** The manifest's keys of the layers that the run builds. */
  keys: ReadonlySet<string>;
  /** Those of all jobs of the run that lanes can shape: a build of the terrain alone makes the road tiles of the package again. */
  lanes: ReadonlySet<string>;
}

/** The inputs of an area: of open data its files in swisstopo's formats (not the rasters), and the additions read. */
async function osmInputs(files: SwisstopoFiles, area: Rect, layers: ReadonlySet<Layer>, additions: readonly AdditionsFile[], jobs: readonly { id: string }[]): Promise<OsmInputs> {
  const isOpen = (f: SourceFile): boolean => !!files.open && (!files.open.mixed || !!f.entry.open);
  const sheets: SourceFile[] = [];
  for (const f of files.buildings.filter(isOpen)) {
    const env = await sheetEnvelope(f.file);
    if (!env || rectsOverlap(env, area)) sheets.push(f);
  }
  const roads = files.roads.slice(0, 1).filter(isOpen);
  return { roads, open: [...roads, ...sheets], addresses: files.addresses.slice(0, 1).filter(isOpen), additions, keys: new Set([...layers].flatMap((l) => MANIFEST_KEYS[l] ?? [])), lanes: new Set(jobs.flatMap((j) => laneLayersOf(j.id))) };
}

/**
 * The manifest's `osmFiles` for the layers this run writes, empty for a layer without OpenStreetMap data, so that the
 * merge takes out an older entry. `osm`: the layers that hold additions.
 */
function osmFilesOf(inputs: OsmInputs, osm: OsmRecord | undefined, surveyedRails: boolean): OsmFiles {
  const record = (f: SourceFile) => ({ path: f.entry.path, sha256: f.entry.sha256!, size: f.entry.size });
  const out: OsmFiles = {};
  for (const key of new Set([...inputs.keys, ...[...inputs.lanes].filter((k) => osm?.[k])])) {
    // built without `--osm` on roads that have lanes: the entry of the build that read them stays
    if (osm?.[key] && !inputs.additions.length) continue;
    // the tracks come from the roads file alone; surveyed tracks only hold nothing of OpenStreetMap
    const open = key === 'rails' ? (surveyedRails ? [] : inputs.roads) : inputs.open;
    out[key] = [...open, ...(key === 'address' ? inputs.addresses : []), ...(osm?.[key] ? inputs.additions : [])].filter((f) => f.entry.sha256).map(record);
  }
  return out;
}

/** The file of a cut, and the cantons (with the days of their extracts) that gave its road widths, and those that gave anything in it; throws when it does not fit the program or the roads of this build. */
function surveyOf({ file, cut }: CutFile, tlm: SourceFile | undefined): { file: string; roads: SurveyRecord[string]; ground: SurveyRecord[string] } {
  const why = cut.version !== CUT_VERSION ? 'was made by another version of the program' : tlm && cut.widths?.roads !== fingerprint(tlm) ? 'measured the roads of another swissTLM3D release' : undefined;
  if (why) throw new Error(`${path.basename(file)} ${why}: cut the survey again (npm run blocks -- survey-cut --blocks <id> --yes), then build`);
  const record = (cantons: SurveyCut['cantons']) => cantons.map(({ canton, date }) => ({ canton, date }));
  return { file, roads: record(cut.cantons.filter((c) => cut.widths?.cantons.includes(c.canton))), ground: record(cut.cantons) };
}

const DOWNLOAD_AGAIN = 'Download them again (npm run blocks -- download for map blocks, else npm run swisstopo:download)';

/**
 * The sheets with buildings in the cells that a run builds, by the state, of
 * which no edition is among the files on disk. Without them the cells would
 * lose these buildings. (A package of another grid has other cells.)
 */
async function lostSheets(state: BuildState, now: readonly SourceFile[], build: ReadonlySet<string>, plan: WorldPlan, out: string): Promise<string[]> {
  const onDisk = now.filter((f) => existsSync(f.file));
  const numbers = (files: readonly SourceFile[]) => new Set(files.map((f) => sheetNumber(path.basename(f.file))));
  // what came from a DXF file is only in CityGML that is known to have the whole sheet
  const [there, whole] = [numbers(onDisk), numbers(onDisk.filter((f) => isDxf(f.file) || f.entry.partOfSheet === false))];
  const lost = Object.entries(state.jobs).flatMap(([id, { result }]) => {
    const number = id.startsWith('sheet:') ? sheetNumber(id) : undefined;
    return number && !(result.dxf ? whole : there).has(number) && (result.cells as string[]).some((c) => build.has(`buildings:${c}`)) ? [id.slice('sheet:'.length)] : [];
  });
  if (!lost.length) return [];
  const grid = (JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8').catch(() => 'null')) as WorldManifest | null)?.grid;
  const same = !grid || (['originE', 'originN', 'rootSize', 'levels'] as const).every((k) => grid[k] === plan.grid[k]);
  return same ? lost.sort() : [];
}

export async function buildWorld(opts: WorldBuildOptions): Promise<WorldBuildResult> {
  if (opts.dryRun) return buildPackage(opts);
  await mkdir(opts.out, { recursive: true });
  return withPackage(path.resolve(opts.out), () => buildPackage(opts));
}

async function buildPackage(opts: WorldBuildOptions): Promise<WorldBuildResult> {
  const log = opts.log ?? (() => {});
  const shape: WorldShape = { ...DEFAULT_SHAPE, ...opts.shape };
  const { files, origin, area } = opts;
  if (files.terrain.length === 0) throw new Error('no swissALTI3D tiles cover the area; download them first (npm run swisstopo:download)');
  // coverage of a rectangle by the terrain sources, by 1 km cells
  const terrainCells = new Set(files.terrain.map((t) => `${t.rect.minE / 1000},${t.rect.minN / 1000}`));
  const coverage = (r: Rect): 'none' | 'part' | 'all' => {
    const cells = cellsOf(r);
    const n = cells.filter((c) => terrainCells.has(`${c.minE / 1000},${c.minN / 1000}`)).length;
    return n === 0 ? 'none' : n === cells.length ? 'all' : 'part';
  };
  const inRegion = regionTest(opts.region);
  const out = path.resolve(opts.out);
  const cache = path.join(out, '.cache');
  const survey = opts.survey && surveyOf(opts.survey, files.roads[0]);
  if (!opts.dryRun || opts.national) await mkdir(cache, { recursive: true });
  const tlm = files.roads[0];
  // the national base: the country's 1 km cells from swissBOUNDARIES3D
  let nationalPlan: NationalPlan | undefined;
  let nationKey = '';
  if (opts.national) {
    if (shape.layerSize !== 1000) throw new Error('the national base needs 1 km building and road tiles (the country is listed by 1 km cells)');
    const nc = await nationCells(await extractFirstEntry(opts.national.boundaries.file, log, cache), cache);
    nationalPlan = { extent: nc.rect, inside: regionTest(nc.cells), levels: NATIONAL_LEVELS };
    nationKey = `:national=${hashOf(...nc.cells)}:${fingerprint(opts.national.heights)}`;
  }
  const layers = new Set<Layer>(opts.layers ?? LAYERS);
  /** What a layer needs of the additions: the objects, and with `--osm` the lanes of the roads that are drawn, cut into the terrain and painted on the ground, and the newer roads that all layers with roads have. */
  const readsLanes = !!opts.osm && (['objects', 'buildings', 'roads', 'terrain', 'ground', 'rails', 'map', 'address', 'walls'] as const).some((l) => layers.has(l));
  const plan = planWorld(area, origin, coverage, shape, inRegion, nationalPlan);
  // with the national base, imagery only for the region's tiles where some lies (the others show the game ground in every look)
  const imageryCells = new Set(files.imagery.map((t) => `${t.rect.minE / 1000},${t.rect.minN / 1000}`));
  const imageryHere = (r: Rect): boolean => !nationalPlan || (inRegion(r) && rectsOverlap(r, area) && [...cellKeys(r)].some((k) => imageryCells.has(k)));
  const state = await readState(out);

  const g = plan.grid;
  // the area's own grid: the keys of the region's jobs do not change with the national base
  const own = gridFor(area, shape.leafSize, shape.levels);
  const layerGrid: LayerGrid = { originE: g.originE, originN: g.originN, size: tileSize(g, plan.layerLevel), cols: levelCols(own, plan.layerLevel), rows: levelRows(own, plan.layerLevel) };
  const addressCsv = files.addresses[0];
  const boundaries = files.boundaries[0];
  const additions = readsLanes || ((layers.has('objects') || layers.has('ground')) && files.open) ? additionsFor(files, area, plan.cells, !!opts.osm, layers.has('objects')) : [];
  // (the area of an import has none: its widths are from OpenStreetMap already)
  const lanes = readsLanes ? additions.filter((a) => a.tables.road_attr) : [];
  // (the lines of the roads that swissTLM3D does not have yet: every job that reads roads gets them)
  const newer = readsLanes ? additions.filter((a) => a.tables.road_new) : [];
  const newerKey = newer.length ? `:newer=${newer.map((a) => a.tables.road_new).join(',')}` : '';
  const ctx: JobContext = { out, cache, origin, area, ...(opts.region ? { region: opts.region } : {}), terrainTiles: files.terrain, imageryTiles: files.imagery, ...(tlm ? { roadsFile: tlm } : {}), ...(addressCsv ? { addressFile: addressCsv } : {}), ...(boundaries ? { boundariesFile: boundaries } : {}), ...(opts.national ? { national: { zip: opts.national.heights.file, extent: plan.extent } } : {}), ...(survey ? { survey: { file: survey.file } } : {}), ...(lanes.length ? { lanes: lanes.map((a) => a.file) } : {}), ...(newer.length ? { newer: newer.map((a) => a.file) } : {}) };
  // what the roads and the ground depend on in the cut; without the survey their keys stay as they were
  const widthsKey = opts.survey ? `:widths=${opts.survey.cut.tables.road_width}` : '';
  const lanesKey = lanes.length ? `:lanes=${LANES_VERSION},${lanes.map((a) => a.tables.road_attr).join(',')}${opts.survey?.cut.tables[PAVED_TABLE] ? `:paved=${opts.survey.cut.tables[PAVED_TABLE]}` : ''}` : '';
  // (the rings of an import are not moved, so its packages stay as they are; one with a strip of the other country can have both)
  const roadsGpkg = tlm && (await extractFirstEntry(tlm.file, log));
  const rowsKey = roadsGpkg ? `${!path.basename(tlm.file).startsWith('osm_') || hasMovedRings(roadsGpkg) ? `:rings=${RINGS_VERSION}` : ''}${plannedKeyIn(roadsGpkg, opts.national ? EVERYWHERE : networkHeightsRect(area))}` : '';
  const coverKey = opts.survey ? `:cover=${COVER_VERSION},${opts.survey.cut.tables.cover},${opts.survey.cut.tables.coverage}` : '';
  // the national road tiles: the cells of the national roads outside the region's road tiles
  const nationalCells: NationalCell[] = [];
  if (nationalPlan && tlm) {
    const regionCellIds = new Set(plan.cells.map((c) => c.id));
    const size = tileSize(g, plan.layerLevel);
    for (const k of await nationalRoadCells(tlm, cache, log)) {
      const [e, n] = k.split(',').map(Number) as [number, number];
      const rect = { minE: e * 1000, maxE: e * 1000 + size, minN: n * 1000, maxN: n * 1000 + size };
      const t = { level: plan.layerLevel, x: Math.round((rect.minE - g.originE) / size), y: Math.round((g.originN - rect.maxN) / size) };
      const id = `${t.x}_${t.y}`;
      if (regionCellIds.has(id) || !nationalPlan.inside(rect)) continue;
      nationalCells.push({ t, id, rect, priority: Math.hypot((rect.minE + rect.maxE) / 2 - origin.e0, (rect.minN + rect.maxN) / 2 - origin.n0) });
    }
    nationalCells.sort((a, b) => a.t.y - b.t.y || a.t.x - b.t.x);
  }
  if (layers.has('objects') && !additions.length) layers.delete('objects');
  /** Whether this build says what the layer `objects` holds: without `--osm`, nothing. */
  const ownsObjects = (opts.layers ?? LAYERS).includes('objects');
  // (the barriers beside the roads: with `--osm` the layer needs no survey)
  const barriers = opts.osm && layers.has('walls') ? additions.filter((a) => a.tables.barrier) : [];
  if (!tlm || (!survey && !opts.walls && !barriers.length)) layers.delete('walls');
  const ownsWalls = (opts.layers ?? LAYERS).includes('walls');
  const selected = (r: Rect) => !opts.only || rectsOverlap(r, opts.only);

  // ---- global jobs (part of every run that needs them; skipped when unchanged)
  const jobs: Job[] = [];
  const gridRect: Rect = rootsRect(g);
  const FILL_RES = 32;
  const NATIONAL_FILL_RES = 64;
  const regionKey = opts.region ? `:region=${hashOf(...opts.region)}` : '';
  /** The mark of the jobs of a layer that this run does not build: they only make again what is missing in the cache for the jobs that it builds. */
  const spareOf = (layer: Layer, built: boolean): Pick<Job, 'spare'> => (built ? {} : { spare: layer });
  const buildsFill = layers.has('terrain') || (!!opts.national && layers.has('roads'));
  if (opts.national && (buildsFill || layers.has('walls')))
    jobs.push({
      id: 'dhm25',
      kind: 'dhm25',
      key: `dhm25:${JOB_VERSIONS.dhm25}:${fingerprint(opts.national.heights)}`,
      deps: [],
      priority: -4,
      cache: () => ({ files: [dhm25File(ctx)] }),
      ...spareOf('terrain', buildsFill),
      def: () => ({ kind: 'dhm25' }),
    });
  if (buildsFill || layers.has('walls'))
    jobs.push(
      opts.national
        ? {
            id: 'fill',
            kind: 'fill',
            // the whole grid at 64 m (the national fill), and the correction around the region's heights
            key: `fill:${JOB_VERSIONS.fill}:national:${JSON.stringify(gridRect)}:${NATIONAL_FILL_RES}:${hashOf(terrainKey(files.terrain, gridRect))}`,
            deps: ['dhm25'],
            priority: -3,
            cache: (r) => ({ files: [fillFile(ctx), ...(r.correctionCells ? [correctionFile(ctx)] : [])] }),
            ...spareOf('terrain', buildsFill),
            def: () => ({ kind: 'fill', rect: gridRect, res: NATIONAL_FILL_RES, national: true }),
          }
        : {
            id: 'fill',
            kind: 'fill',
            key: `fill:${JOB_VERSIONS.fill}:${JSON.stringify(gridRect)}:${FILL_RES}:${terrainKey(files.terrain, gridRect)}`,
            deps: [],
            priority: -3,
            cache: () => ({ files: [fillFile(ctx)] }),
            ...spareOf('terrain', buildsFill),
            def: () => ({ kind: 'fill', rect: gridRect, res: FILL_RES }),
          },
    );
  const cellsDef = plan.cells.map((c) => ({ id: c.id, rect: c.rect }));
  const roadsKey = tlm ? `roads:${roadsVersions(tlm.file).roads}:${JSON.stringify(area)}${regionKey}:${fingerprint(tlm)}:${roadHeightsKey(files.terrain, networkHeightsRect(area))}:${JSON.stringify(cellsDef)}${widthsKey}${lanesKey}${rowsKey}${newerKey}` : '';
  const buildsRoads = layers.has('terrain') || layers.has('roads');
  const roadTileKey = (id: string): string => `roads-tile:${JOB_VERSIONS['roads-tile']}:${id}:${origin.e0},${origin.n0}`;
  // the objects stand on the road network of the package; its other layers would no longer fit a new one
  if (layers.has('objects') && !layers.has('roads')) {
    const network = hashOf(roadsKey);
    const current = buildsRoads || state.jobs.roads?.hash === network;
    // the network can be newer than the drawn roads: a build of the terrain alone makes it again
    const drawn = plan.cells.every((c) => !selected(c.rect) || !needsBuild(state, `roads:${c.id}`, hashOf(roadTileKey(c.id), network), out));
    if (!current || !drawn) throw new Error('the objects need the current roads of this package, which are missing or of another build: build them too (with the layers terrain,roads,objects, or without --layers)');
  }
  if (tlm) {
    // the 2 m heights for the road profiles, read in parallel in groups of 1 km cells (order only: the roads job's hash does not depend on them)
    const hcells = networkCells(area);
    const heightIds: string[] = [];
    for (let i = 0; i < hcells.length; i += 16) {
      const group = hcells.slice(i, i + 16);
      const id = `heights:${i / 16}`;
      heightIds.push(id);
      const r = { minE: group[0]!.e, minN: Math.min(...group.map((c) => c.n)), maxE: Math.max(...group.map((c) => c.e)) + 1000, maxN: Math.max(...group.map((c) => c.n)) + 1000 };
      jobs.push({
        id,
        kind: 'heights',
        key: `heights:${JOB_VERSIONS.heights}:${JSON.stringify(group)}:${roadHeightsKey(files.terrain, r)}`,
        deps: [],
        priority: -2.5,
        cache: (r) => ({ files: group.map((c) => heightsFile(ctx, c.e, c.n)), written: r.cells as number }),
        ...spareOf('roads', buildsRoads),
        def: () => ({ kind: 'heights', cells: group }),
      });
    }
    jobs.push({
      id: 'roads',
      after: heightIds,
      kind: 'roads',
      key: roadsKey,
      deps: [],
      priority: -2,
      // (a tile without roads near it has no shard)
      cache: (r) => ({ files: plan.cells.map((c) => shardFile(ctx, c.id)), written: r.shards as number }),
      ...spareOf('roads', buildsRoads),
      def: () => ({ kind: 'roads', cells: cellsDef }),
    });
    if (nationalCells.length && buildsRoads)
      jobs.push({
        id: 'roads-national',
        // its profiles read the region's 2 m heights where it has them, else DHM25
        after: [...heightIds, 'dhm25'],
        kind: 'roads-national',
        key: `roads-national:${roadsVersions(tlm.file)['roads-national']}:${JSON.stringify(area)}${regionKey}${nationKey}:${fingerprint(tlm)}:${hashOf(roadHeightsKey(files.terrain, networkHeightsRect(area)))}:${hashOf(JSON.stringify(nationalCells.map((c) => c.id)))}${rowsKey}`,
        deps: ['fill'],
        priority: -2,
        cache: (r) => ({ files: nationalCells.map((c) => nationalShardFile(ctx, c.id)), written: r.shards as number }),
        def: () => ({ kind: 'roads-national', cells: nationalCells.map((c) => ({ id: c.id, rect: c.rect })) }),
      });
  } else log('warning: no swissTLM3D GeoPackage downloaded: the package has no roads, map or routes');
  const sheets: (SourceFile & { name: string; env?: Rect })[] = [];
  const across: typeof sheets = [];
  const buildsSheets = layers.has('buildings') || layers.has('far');
  if (buildsSheets || layers.has('ground')) {
    for (const f of files.buildings) {
      if (!existsSync(f.file)) {
        const ground = sheetRect(sheetNumber(f.entry.item) ?? '');
        if (buildsSheets && (!ground || rectsOverlap(pad(ground, BESIDE), area))) throw new Error(`${f.file} is in the manifest of the downloads, but not on the disk: ${DOWNLOAD_AGAIN}`);
        continue;
      }
      const env = await sheetEnvelope(f.file);
      const sheet = { ...f, name: sheetName(f.file), ...(env ? { env } : {}) };
      // (their buildings beyond the edge of the area are for the DXF sheets only)
      if (!env || reachesOut(env, area)) across.push(sheet);
      if (!env || rectsOverlap(env, area)) sheets.push(sheet);
    }
    for (const s of sheets) {
      const over = sheetsOver(s, sheets).map((o) => o.name);
      const beside = !s.env || reachesOut(s.env, area) ? sheetsOver(s, across) : [];
      jobs.push({
        id: `sheet:${s.name}`,
        kind: 'sheet',
        key: `sheet:${JOB_VERSIONS.sheet}:${fingerprint(s)}:${JSON.stringify(layerGrid)}:${JSON.stringify(area)}${isDxf(s.file) ? `:dxf=${DXF_VERSION}:${addressCsv ? fingerprint(addressCsv) : 'none'}${beside.map((o) => `:${fingerprint(o)}`).join('')}` : ''}`,
        deps: over.map((o) => `sheet:${o}`),
        // after the coarse terrain levels (usable early), before the fine ones
        priority: (plan.layerLevel - 0.5) * 1e7,
        cache: (r) => ({ files: (r.cells as string[]).map((c) => sheetPartFile(ctx, s.name, c)) }),
        ...spareOf('buildings', buildsSheets),
        def: (result) => ({ kind: 'sheet', file: s.file, name: s.name, layerGrid, ...(isDxf(s.file) ? { over: over.flatMap((o) => ((result(`sheet:${o}`)?.cells as string[] | undefined) ?? []).map((c) => sheetPartFile(ctx, o, c))), beside: beside.map((o) => o.file) } : {}) }),
      });
    }
  }
  const shardsOver = (r: Rect): string[] => plan.cells.filter((c) => rectsOverlap(c.rect, r)).map((c) => shardFile(ctx, c.id));
  const nationalShardsOver = (r: Rect): string[] => nationalCells.filter((c) => rectsOverlap(c.rect, r)).map((c) => nationalShardFile(ctx, c.id));

  // ---- terrain tiles
  if (layers.has('terrain'))
    for (const t of plan.terrain.values()) {
      if (opts.levels && !opts.levels.includes(t.t.level)) continue;
      if (!selected(t.rect)) continue;
      const level = plan.levels[t.t.level]!;
      const fitted = level.roadsFitted && !!tlm;
      // the national roads: fitted at the levels fine enough to hold them (16 m posts or finer)
      const nationalShards = level.spacing <= NATIONAL_FIT_SPACING ? nationalShardsOver(t.rect) : [];
      // the heights are read with a margin: the tile needs no fill only when data covers that too
      const full = t.full && coverage(pad(t.rect, level.spacing * 3)) === 'all';
      const deps = [...(fitted ? ['roads'] : []), ...(nationalShards.length ? ['roads-national'] : []), 'fill'];
      jobs.push({
        id: `terrain:${t.id}`,
        kind: `terrain:${t.t.level}`,
        // a tile fully covered by data does not change with the fill field (its hash ignores it, but it still waits for it)
        key: `terrain:${JOB_VERSIONS.terrain}:${t.id}:${JSON.stringify(level)}:${shape.posts}:${t.data}:${terrainKey(files.terrain, pad(t.rect, level.spacing * 3))}${full ? ':full' : ':fill2'}${!full && opts.national ? ':national' : ''}${nationalShards.length ? ':nfit' : ''}`,
        deps: full ? deps.filter((d) => d !== 'fill') : deps,
        after: full ? ['fill'] : ['dhm25'],
        priority: t.priority,
        def: () => ({ kind: 'terrain', id: t.id, rect: t.rect, level, posts: shape.posts, data: t.data, full, fill: !full, shards: fitted ? shardsOver(t.rect) : [], ...(opts.national && !full ? { national: true } : {}), ...(nationalShards.length ? { nationalShards } : {}) }),
      });
    }

  // ---- imagery per terrain tile: the low set at the coarse levels everywhere, the high set at the fine levels where imagery finer than 2 m exists
  const sets = imageryLevels(plan.levels);
  const fineImagery = files.imagery.filter((t) => t.gsd < LOW_IMAGERY_GSD);
  if (layers.has('imagery'))
    for (const t of plan.terrain.values()) {
      if (opts.levels && !opts.levels.includes(t.t.level)) continue;
      if (!selected(t.rect)) continue;
      const level = plan.levels[t.t.level]!;
      const set: ImagerySet = sets.low.includes(level.level) ? 'low' : 'high';
      const sources = set === 'low' ? files.imagery : fineImagery;
      // no imagery job where no imagery lies (the national base): the tile shows the game ground in every look
      if (set === 'high' && !sources.some((s) => rectsOverlap(s.rect, t.rect))) continue;
      if (!imageryHere(t.rect)) continue;
      const size = level.texture;
      const read = set === 'low' ? Math.max(level.metresPerPixel, LOW_IMAGERY_GSD) : level.metresPerPixel;
      jobs.push({
        id: `imagery:${set}:${t.id}`,
        kind: `imagery:${set}`,
        key: `imagery:${JOB_VERSIONS.imagery}:${set}:${t.id}:${size}:${read}:${shape.emptyTexture}:${rasterKey(files.imagery, t.rect)}`,
        deps: [],
        priority: t.priority + 0.2,
        def: () => ({ kind: 'imagery', id: t.id, rect: t.rect, set, size, read, emptySize: shape.emptyTexture }),
      });
    }

  // the tunnel portals are written with the road network, the tubes behind them with the road tiles: whenever a run may
  // build the network again (the terrain needs it), the road tiles the package has are part of the run too
  const roadTile = (c: { id: string; rect: Rect }): boolean => (layers.has('roads') && selected(c.rect)) || (layers.has('terrain') || layers.has('roads')) && !!state.jobs[`roads:${c.id}`];
  // ---- building and road tiles
  // (the same terminal can be in the additions of two blocks)
  const airports = layers.has('buildings') || layers.has('far') || layers.has('ground') ? [...new Map(additions.flatMap((a) => readAirports(a.file, pad(plan.extent, BUILDINGS_REACH))).map((p) => [`${p.kind} ${p.osm} ${p.line[0]!.join()}`, p])).values()] : [];
  for (const c of plan.cells) {
    const own = layers.has('buildings') && selected(c.rect);
    if (own || layers.has('far') || layers.has('ground')) {
      const parts = buildingParts(airports, c.rect);
      // with the buildings beside it, which can stand under or hold an open roof at its edge
      const reach = pad(c.rect, OPEN_ROOFS_REACH);
      const deps = sheets.filter((s) => !s.env || rectsOverlap(s.env, reach)).map((s) => `sheet:${s.name}`);
      const partsOf = (id: string, result: (id: string) => JobResult | undefined): string[] => deps.filter((d) => ((result(d)?.cells as string[] | undefined) ?? []).includes(id)).map((d) => sheetPartFile(ctx, d.slice('sheet:'.length), id));
      // the road tunnels are cut out of the buildings over them (the cell's road shard)
      const job = (tunnels: boolean): Job => ({
        id: `buildings:${c.id}`,
        kind: 'buildings',
        key: `buildings:${JOB_VERSIONS.buildings}:${c.id}:${origin.e0},${origin.n0}:${rasterKey(files.imagery, c.rect)}${tlm ? `:churches=${fingerprint(tlm)}` : ''}${tunnels ? `:roads${JOB_VERSIONS.roads}` : ''}:posts=${hashOf(terrainKey(files.terrain, reach))}${rowsKey}${parts.length ? `:airport=${AIRPORT_BUILDINGS_VERSION},${hashOf(JSON.stringify(parts))}` : ''}`,
        deps: tunnels ? [...deps, 'roads'] : deps,
        priority: c.priority + 0.5,
        cache: (r) => ({ files: r.files.length ? [boxesFile(ctx, c.id)] : [] }),
        ...spareOf('buildings', own),
        def: (result) => ({
          kind: 'buildings',
          id: c.id,
          rect: c.rect,
          group: 4,
          parts: partsOf(c.id, result),
          around: plan.cells.filter((o) => o !== c && rectsOverlap(o.rect, reach)).flatMap((o) => { const files = partsOf(o.id, result); return files.length ? [{ rect: o.rect, parts: files }] : []; }),
          ...(tunnels ? { shards: [shardFile(ctx, c.id)] } : {}),
          ...(parts.length ? { airport: parts } : {}),
        }),
        ...(parts.length ? { notes: { lanes: [...new Set(additions.filter((a) => rectsOverlap(a.rect, pad(c.rect, BUILDINGS_REACH))).map((a) => a.entry.itemDate.slice(0, 10)))].sort() } } : {}),
      });
      // (a spare one as the package has it: with the tunnels cut out or not)
      const asBuilt = (j: Job): boolean => hashOf(j.key, ...j.deps.map((d) => state.jobs[d]?.hash ?? 'missing')) === state.jobs[j.id]?.hash;
      jobs.push(own ? job(layers.has('roads') && !!tlm) : ([job(false), job(true)].find(asBuilt) ?? job(!!tlm)));
    }
  }
  if (tlm)
    for (const c of plan.cells) {
      if (!roadTile(c)) continue;
      jobs.push({
        id: `roads:${c.id}`,
        kind: 'roads-tile',
        key: roadTileKey(c.id),
        deps: ['roads'],
        priority: c.priority + 0.6,
        def: () => ({ kind: 'roads-tile', id: c.id, rect: c.rect, shard: shardFile(ctx, c.id) }),
      });
    }
  // ---- the national road tiles (the same job as the region's, on the national network's shards)
  if (tlm)
    for (const c of nationalCells) {
      if (!roadTile(c)) continue;
      jobs.push({
        id: `roads:${c.id}`,
        kind: 'roads-tile',
        key: `${roadTileKey(c.id)}:national`,
        deps: ['roads-national'],
        priority: c.priority + 0.6,
        def: () => ({ kind: 'roads-tile', id: c.id, rect: c.rect, shard: nationalShardFile(ctx, c.id) }),
      });
    }
  // ---- ground (land cover) per terrain tile: from swissTLM3D and the buildings' plan rectangles (the far boxes' cache)
  // (a root tile reaches over the edge of the package)
  const tarmac = layers.has('ground') && tlm ? Object.values(pavedGround(featuresInRect(await extractFirstEntry(tlm.file, log), TLM_PAVED, ['objektart'], pad(plan.extent, 16_000), 'geom', { optional: true }).map((r) => ({ objektart: r.objektart, polygons: parseGpkg(r.geom as Uint8Array).polygons })))).flat().map((p) => boundingRect([p])) : [];
  const parks = layers.has('ground') ? [...new Map(additions.flatMap((a) => readParks(a.file, plan.extent)).map((p) => [p.source, p])).values()].map((p) => ({ ...p, box: boundingRect(p.polygons), id: createHash('sha256').update(JSON.stringify(p.polygons)).digest('hex') })) : [];
  const vineyards = layers.has('ground') && roadsGpkg ? readVineyards(roadsGpkg, opts.survey?.file, plan.extent) : [];
  if (layers.has('ground') && tlm)
    for (const t of plan.terrain.values()) {
      if (opts.levels && !opts.levels.includes(t.t.level)) continue;
      if (!selected(t.rect)) continue;
      const cells = plan.cells.filter((c) => rectsOverlap(c.rect, pad(t.rect, 30)));
      const leaf = t.t.level === g.levels - 1;
      // open data has its own pavements (tools/osm-import), but for a strip with swisstopo's streets in it: there the rule holds on both sides
      // of the border, with the buildings of both, so a street beyond it may get a pavement that the import, without the Swiss buildings, does not give; the national base's widest tiles show none
      const pavements = (!files.open || !!files.open.mixed) && t.rect.maxE - t.rect.minE <= PAVEMENTS_TILE;
      // (in such a strip the houses of both sides keep the yards of the Swiss ones)
      const forecourts = !!files.open && !files.open.mixed;
      // squares and parking of OpenStreetMap, as the pavements not on the widest tiles
      const areas = t.rect.maxE - t.rect.minE <= PAVEMENTS_TILE ? additions.filter((a) => rectsOverlap(a.rect, t.rect)) : [];
      const lawns = (t.rect.maxE - t.rect.minE) / shape.ground <= LAWN_MAX_PIXEL ? parks.filter((p) => rectsOverlap(p.box, t.rect) && polygonIntersectsRect(p.polygons, t.rect)) : [];
      const vines = (t.rect.maxE - t.rect.minE) / shape.ground <= VINES_MAX_PIXEL && vineyards.some((v) => rectsOverlap(v.box, t.rect) && polygonIntersectsRect([v.polygon], t.rect));
      jobs.push({
        id: `ground:${t.id}`,
        kind: `ground`,
        key: `ground:${JOB_VERSIONS.ground}:${t.id}:${shape.ground}:${leaf}:${fingerprint(tlm)}${widthsKey}${lanesKey}${pavements ? `:pavements=${PAVEMENTS_VERSION}` : ''}${forecourts ? `:forecourts=${FORECOURTS_VERSION}` : ''}${coverKey}${rowsKey}${newerKey}${areas.length ? `:areas=${AREAS_VERSION},${areas.map((a) => a.tables.area).join(',')}` : ''}${tarmac.some((r) => rectsOverlap(r, pad(t.rect, 30))) ? `:tarmac=${TARMAC_VERSION}` : ''}${lawns.length ? `:lawn=${LAWN_VERSION},${createHash('sha256').update(lawns.map((p) => p.id).sort().join()).digest('hex').slice(0, 12)}` : ''}${vines ? `:vines=${VINES_VERSION}${opts.survey ? `,${opts.survey.cut.tables.wall_line},${opts.survey.cut.tables.wall_area}` : ''}` : ''}`,
        // the buildings of these cells (their boxes) are part of the input, and for the pavements the decks of the road network
        deps: [...cells.map((c) => `buildings:${c.id}`), ...(pavements ? ['roads'] : [])],
        priority: t.priority + 0.3,
        def: (result) => ({ kind: 'ground', id: t.id, rect: t.rect, size: shape.ground, trees: leaf, pavements, boxes: cells.filter((c) => result(`buildings:${c.id}`)?.files.length).map((c) => boxesFile(ctx, c.id)), shards: pavements ? shardsOver(t.rect) : [], ...(areas.length ? { additions: areas.map((a) => a.file) } : {}), ...(lawns.length ? { parks: lawns.flatMap((p) => p.polygons) } : {}), ...(vines ? { vines } : {}), ...(forecourts ? { forecourts: true } : {}) }),
        ...(areas.length ? { notes: { dates: [...new Set(areas.map((a) => a.entry.itemDate.slice(0, 10)))].sort() } } : {}),
      });
    }
  // ---- mapped objects per road tile: placed on the drawn roads
  if (layers.has('objects') && tlm)
    for (const c of plan.cells) {
      if (!selected(c.rect)) continue;
      const own = additions.filter((a) => rectsOverlap(a.rect, c.rect));
      const used = own.map((a) => ({ file: a.file, date: a.entry.itemDate.slice(0, 10) }));
      jobs.push({
        id: `objects:${c.id}`,
        kind: 'objects',
        key: `objects:${JOB_VERSIONS.objects}:${c.id}:${origin.e0},${origin.n0}:${fingerprint(tlm)}:${own.map((a) => `${a.tables.object}+${a.tables.area}+${a.tables.parking_street}+${a.tables.pitch}+${a.tables.pitch_fence}+${a.tables.track}+${a.tables.airport}+${PARK_TABLES.map((t) => a.tables[t]).join('+')}+${a.tables.car_park}+${a.tables.car_park_lane}+${a.tables.barrier}`).join(',')}${widthsKey}${rowsKey}${newerKey}${opts.survey ? `:cover=${opts.survey.cut.tables.cover}:walls=${opts.survey.cut.tables.wall_area},${opts.survey.cut.tables.wall_line}` : ''}`,
        deps: ['roads'],
        priority: c.priority + 0.65,
        // a new extract with the same objects builds nothing, but it is the source from now on
        notes: { dates: [...new Set(used.map((a) => a.date))].sort() },
        def: () => ({ kind: 'objects', id: c.id, rect: c.rect, shard: shardFile(ctx, c.id), around: shardsOver(pad(c.rect, 1)), additions: used }),
      });
    }
  if (layers.has('far'))
    for (const f of plan.far) {
      if (!selected(f.rect)) continue;
      const k = 2 ** (plan.layerLevel - plan.farLevel);
      const inside = plan.cells.filter((c) => c.t.x >> (plan.layerLevel - plan.farLevel) === f.t.x && c.t.y >> (plan.layerLevel - plan.farLevel) === f.t.y);
      const deps = inside.map((c) => `buildings:${c.id}`);
      jobs.push({
        id: `far:${f.id}`,
        kind: 'far',
        key: `far:${JOB_VERSIONS.far}:${f.id}:${origin.e0},${origin.n0}`,
        deps,
        priority: f.priority + 0.7,
        def: (result) => ({
          kind: 'far',
          id: f.id,
          rect: f.rect,
          cells: inside.filter((c) => ((result(`buildings:${c.id}`)?.buildings as number | undefined) ?? 0) > 0).map((c) => ({ id: c.id, index: (c.t.y % k) * k + (c.t.x % k), file: boxesFile(ctx, c.id) })),
        }),
      });
    }

  // ---- map and navigation: the graph and the places of the whole area, the map tiles per block of the overview level
  if (layers.has('map') && tlm) {
    jobs.push({
      id: 'nav',
      kind: 'nav',
      key: `nav:${JOB_VERSIONS.nav}:${JSON.stringify(area)}${regionKey}${nationKey}:${origin.e0},${origin.n0}:${fingerprint(tlm)}${widthsKey}${rowsKey}${newerKey}`,
      deps: [],
      priority: -1,
      def: () => ({ kind: 'nav', ...(opts.national ? { national: true } : {}) }),
    });
    // the national border: in the map tiles, and in a file of its own (without the boundaries the job leaves no file)
    const borderKey = boundaries ? `:border=${fingerprint(boundaries)}` : '';
    jobs.push({
      id: 'border',
      kind: 'border',
      key: `border:${JOB_VERSIONS.border}:${JSON.stringify(opts.national ? plan.extent : area)}:${origin.e0},${origin.n0}${borderKey}`,
      deps: [],
      priority: -1,
      def: () => ({ kind: 'border' }),
    });
    // the country overview (the national base): 32 km tiles over the whole country
    if (nationalPlan)
      for (const b of mapBlocks(g, plan.extent, NATIONAL_MAP_LEVEL.size)) {
        if (!selected(b.rect) || !nationalPlan.inside(b.rect)) continue;
        jobs.push({
          id: `map:n:${b.id}`,
          kind: 'map',
          key: `map:${JOB_VERSIONS.map}:n:${b.id}${nationKey}:${origin.e0},${origin.n0}:${JSON.stringify(NATIONAL_MAP_LEVEL)}:${fingerprint(tlm)}${borderKey}${rowsKey}`,
          deps: [],
          priority: -0.6,
          def: () => ({ kind: 'map', id: b.id, rect: b.rect, grid: { originE: g.originE, originN: g.originN }, national: true }),
        });
      }
    for (const b of mapBlocks(g, area)) {
      if (!selected(b.rect) || !inRegion(b.rect)) continue;
      jobs.push({
        id: `map:${b.id}`,
        kind: 'map',
        key: `map:${JOB_VERSIONS.map}:${b.id}:${JSON.stringify(area)}:${origin.e0},${origin.n0}:${JSON.stringify(MAP_LEVELS)}:${fingerprint(tlm)}${borderKey}${widthsKey}${rowsKey}${newerKey}`,
        deps: [],
        priority: -0.5,
        def: () => ({ kind: 'map', id: b.id, rect: b.rect, grid: { originE: g.originE, originN: g.originN } }),
      });
    }
  }

  // ---- addresses: one job for the whole area (the national CSV is streamed once), tiles on the 1 km grid
  if (layers.has('address') && tlm) {
    const grid = { originE: g.originE, originN: g.originN, size: layerGrid.size };
    jobs.push({
      id: 'address',
      kind: 'address',
      key: `address:${JOB_VERSIONS.address}:${JSON.stringify(area)}${regionKey}:${origin.e0},${origin.n0}:${JSON.stringify(grid)}:${fingerprint(tlm)}:${addressCsv ? fingerprint(addressCsv) : 'none'}${widthsKey}${rowsKey}${newerKey}`,
      deps: [],
      priority: -0.5,
      def: () => ({ kind: 'address', grid }),
    });
    // the location line along the national roads outside the region (road names and numbers, exits, localities; no house addresses)
    if (nationalCells.length)
      jobs.push({
        id: 'address-national',
        kind: 'address-national',
        key: `address-national:${JOB_VERSIONS['address-national']}${nationKey}:${origin.e0},${origin.n0}:${JSON.stringify(grid)}:${fingerprint(tlm)}:${hashOf(JSON.stringify(nationalCells.map((c) => c.id)))}${rowsKey}`,
        deps: [],
        priority: -0.5,
        def: () => ({ kind: 'address-national', grid, cells: nationalCells.map((c) => c.id) }),
      });
  }

  /** Whether the package has roads of an earlier build. */
  const hasRoads = !!state.jobs.roads?.result.shards;
  // ---- rail paths: one file for the whole area
  if (layers.has('rails') && tlm) {
    // the level crossings have the heights of the roads that the package has: those of this build, or of an earlier one
    const network = buildsRoads ? hashOf(roadsKey) : state.jobs.roads?.hash;
    const shards = buildsRoads || hasRoads ? plan.cells.map((c) => shardFile(ctx, c.id)) : [];
    if (!shards.length) log('rails: no built roads in the package; the level crossings get the heights of the road data');
    jobs.push({
      id: 'rails',
      kind: 'rails',
      key: `rails:${JOB_VERSIONS.rails}:${JSON.stringify(area)}${regionKey}:${origin.e0},${origin.n0}:${fingerprint(tlm)}:${hashOf(roadHeightsKey(files.terrain, networkHeightsRect(area)))}${widthsKey}${rowsKey}${newerKey}:${shards.length ? network : ''}`,
      deps: [],
      after: ['roads'],
      priority: -0.5,
      def: () => ({ kind: 'rails', grids: buildsRoads, shards }),
    });
  }

  // ---- walls per road tile, beside the roads that the package has: those of this build, or of an earlier one
  if (layers.has('walls') && tlm) {
    const network = buildsRoads ? hashOf(roadsKey) : state.jobs.roads?.hash;
    if (!buildsRoads && !hasRoads) throw new Error('the walls need the roads of this package, which it does not have: build them too (with the layers terrain,roads,walls, or without --layers)');
    const cut = opts.survey?.cut.tables;
    for (const c of plan.cells) {
      if (!selected(c.rect)) continue;
      const own = barriers.filter((a) => rectsOverlap(pad(a.rect, ADDITIONS_MARGIN), pad(c.rect, WALLS_MARGIN)));
      jobs.push({
        id: `walls:${c.id}`,
        kind: 'walls',
        key: `walls:${JOB_VERSIONS.walls}:${c.id}:${origin.e0},${origin.n0}:${fingerprint(tlm)}:${hashOf(terrainKey(files.terrain, pad(c.rect, 50)))}:${network}${newerKey}:${cut ? [cut.wall_area, cut.wall_line, cut.cover, cut.coverage].join(',') : 'none'}${own.length ? `:barriers=${own.map((a) => a.tables.barrier).join(',')}` : ''}`,
        deps: [],
        after: ['roads', 'fill'],
        priority: c.priority + 0.68,
        def: () => ({ kind: 'walls', id: c.id, rect: c.rect, shards: shardsOver(pad(c.rect, 1)), ...(own.length ? { additions: own.map((a) => a.file) } : {}) }),
        ...(own.length ? { notes: { dates: [...new Set(own.map((a) => a.entry.itemDate.slice(0, 10)))].sort() } } : {}),
      });
    }
  }

  // each file says whose survey is in it, also when it is not built again: another extract can give the same widths,
  // and a build of some layers leaves the others as they are
  const roadsSurvey = tlm && (layers.has('terrain') || layers.has('roads')) ? survey?.roads : (state.jobs.roads?.result.survey as SurveyRecord[string] | undefined);
  for (const j of jobs) {
    const from = j.kind === 'ground' ? survey?.ground : j.kind === 'walls' ? (survey?.ground ?? roadsSurvey) : j.id === 'roads' || j.deps.includes('roads') ? roadsSurvey : undefined;
    if (from) j.notes = { ...j.notes, survey: from };
  }
  // the same for the lanes and the newer roads of OpenStreetMap; the matching is for the report only, so another one builds nothing
  const daysOf = (files: readonly AdditionsFile[]): string[] => [...new Set(files.map((a) => a.entry.itemDate.slice(0, 10)))].sort();
  const shaping = additions.filter((a) => lanes.includes(a) || newer.includes(a));
  const [lanesDates, newerDates] = [daysOf(shaping), daysOf(newer)];
  const roadsOsm = tlm && (layers.has('terrain') || layers.has('roads')) ? lanesDates : (state.jobs.roads?.result.lanes as string[] | undefined);
  for (const j of jobs) {
    const from = j.kind === 'ground' ? lanesDates : j.id === 'roads' || j.id === 'rails' || j.kind === 'walls' || j.deps.includes('roads') ? roadsOsm : j.id === 'nav' || j.id === 'address' || (j.kind === 'map' && !j.id.startsWith('map:n:')) ? newerDates : undefined;
    if (from?.length) j.notes = { ...j.notes, lanes: from, ...(j.id === 'roads' ? { matching: shaping.map((a) => readMatching(a.file)) } : {}) };
  }

  const { build, changed } = planJobs(jobs, state, out);
  const lost = await lostSheets(state, files.buildings, build, plan, out);
  if (lost.length) throw new Error(`the package has buildings of ${lost.length} files that are not on this computer, and this build would lose them: ${lost.join(', ')}. ${DOWNLOAD_AGAIN}, then build. Nothing was written.`);
  // (other open data has no sheets to compare with)
  const building = files.open ? [] : plan.cells.filter((c) => build.has(`buildings:${c.id}`) && rectsOverlap(c.rect, area)).map(({ rect: r }) => ({ minE: Math.max(r.minE, area.minE), minN: Math.max(r.minN, area.minN), maxE: Math.min(r.maxE, area.maxE), maxN: Math.min(r.maxN, area.maxN) }));
  const missing = await missingSheets(building, files.buildings, files.buildingsUnread, roadsGpkg, boundaries && (async () => nationOutline(await extractFirstEntry(boundaries.file, log))));
  if (missing.some(isLarge) && !opts.allowMissingBuildings)
    throw new Error(`${missingLine(missing.filter(isLarge))}. ${DOWNLOAD_AGAIN}, or build without them on purpose with --allow-missing-buildings. Nothing was written.`);
  if (missing.length) log(`warning: ${missingLine(missing)}`);
  const part = partSheets(building, files.buildings, missing);
  if (part.length) log(`warning: the map sheets ${part.join(', ')} can have only a part of their buildings. Download the area again: it takes a second file of them`);
  if (changed.length)
    throw new Error(`this build needs files of ${cache} that are missing, and they cannot be made again as they were, because the downloaded data, the options or the program changed since (${changed.slice(0, 3).map((j) => j.id).join(', ')}${changed.length > 3 ? ` and ${changed.length - 3} more` : ''}). Build ${[...new Set(changed.map((j) => j.spare))].join(', ')} too (or all, without --layers), or copy the package again with its .cache folder. Nothing was written.`);
  const preview = previewJobs(jobs, state, out);
  const drawsRoads = (['roads', 'roads-national', 'ground'] as const).some((k) => preview[k]?.build);
  // (the names the import gives its files; swisstopo's have their own user_version)
  if (tlm && drawsRoads && path.basename(tlm.file).startsWith('osm_') && hasOldImportLines(await extractFirstEntry(tlm.file, log)))
    throw new Error(`${path.basename(tlm.file)} was imported from OpenStreetMap by an earlier version: its motorways would lie up to 5 m beside their place. Import the area again (npm run osm:import, see tools/osm-import/README.md), then build.`);
  if (opts.dryRun) {
    const manifest = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8').catch(() => 'null')) as WorldManifest;
    return { manifest, run: { built: 0, skipped: 0, failed: [], left: jobs.length, ms: 0, perKind: {} }, plan, preview };
  }
  const gone = ownsObjects && !layers.has('objects') ? await dropJobs(out, state, (id) => id.startsWith('objects:')) : [];
  const goneWalls = ownsWalls && !layers.has('walls') ? await dropJobs(out, state, (id) => id.startsWith('walls:')) : [];
  if (goneWalls.length) log(`walls: ${goneWalls.length} tiles of an earlier build taken out (they need --survey or --osm)`);
  if (gone.length) log(`objects: ${gone.length} tiles of an earlier build taken out (they need --osm)`);
  // ---- run
  const concurrency = opts.jobs ?? defaultJobs();
  const levelCount = (l: number) => [...plan.terrain.values()].filter((t) => t.t.level === l).length;
  if (nationalPlan) log(`national base: ${((plan.extent.maxE - plan.extent.minE) / 1000).toFixed(0)} × ${((plan.extent.maxN - plan.extent.minN) / 1000).toFixed(0)} km, levels 0-${NATIONAL_LEVELS - 1}, ${nationalCells.length} national road tiles`);
  log(`world build: ${(area.maxE - area.minE) / 1000} × ${(area.maxN - area.minN) / 1000} km, ${g.cols - (g.x0 ?? 0)} × ${g.rows - (g.y0 ?? 0)} roots of ${g.rootSize / 1000} km, ${g.levels} levels (${plan.levels.map((l) => `${l.size} m: ${levelCount(l.level)}`).join(', ')} terrain tiles), ${plan.cells.length} building/road tiles, ${plan.far.length} far tiles; ${Object.values(preview).reduce((s, k) => s + k.build + k.skip, 0)} jobs in this run, ${concurrency} at once -> ${out}`);
  // in this process the jobs share one set of open files: one at a time
  const inputs = await osmInputs(files, area, layers, additions, jobs.filter((j) => !j.spare));
  const oldSources = opts.keepSources ? (JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8').catch(() => 'null')) as WorldManifest | null)?.sources : undefined;
  const manifestOptions = { nationalCells, imageryHere, ownsObjects, ownsWalls, osmInputs: inputs, ...(oldSources ? { oldSources } : {}) };
  const exec = opts.inProcess ? inProcessExecutor(ctx) : workerExecutor(ctx, concurrency);
  let run: RunSummary;
  try {
    await dropRaceBuild(out);
    run = await runJobs(jobs, state, out, exec.run, {
      concurrency: opts.inProcess ? 1 : concurrency,
      ...(opts.maxMinutes !== undefined ? { deadlineMs: opts.maxMinutes * 60000 } : {}),
      log,
      // the manifest too, so a package being built can be viewed (it lists what is built so far)
      save: async () => {
        await writeState(out, state);
        await writeWorldManifest(plan, state, out, files, opts.now ?? new Date(), manifestOptions);
      },
    });
  } finally {
    await exec.close();
  }
  for (const f of run.failed.slice(0, 20)) log(`failed: ${f.id}: ${f.error.split('\n')[0]}`);
  const written = await writeWorldManifest(plan, state, out, files, opts.now ?? new Date(), { ...manifestOptions, log });
  // (after the manifest: it no longer names them)
  for (const f of [...gone, ...goneWalls]) await rm(path.join(out, f), { force: true });
  if (layers.has('objects')) for (const line of countLines(addCounts(plan.cells.map((c) => (state.jobs[`objects:${c.id}`]?.result.counts as Record<string, ObjectCounts> | undefined) ?? {})))) log(line);
  const parked = layers.has('objects') ? parkingLine(plan.cells.flatMap((c) => (state.jobs[`objects:${c.id}`]?.result.parking as ParkingCounts | undefined) ?? [])) : undefined;
  if (parked) log(parked);
  const carParks = layers.has('objects') ? carParksLine(plan.cells.flatMap((c) => (state.jobs[`objects:${c.id}`]?.result.carParks as CarParkCounts | undefined) ?? [])) : undefined;
  if (carParks) log(carParks);
  if (layers.has('buildings')) {
    const tiles = plan.cells.flatMap((c) => (state.jobs[`buildings:${c.id}`]?.result.churches as ChurchCounts | undefined) ?? []);
    const n = (k: Exclude<keyof ChurchCounts, 'outlines' | 'matched'>) => tiles.reduce((s, r) => s + r[k], 0);
    const outlines = tiles.flatMap((r) => r.outlines);
    const matched = new Set(tiles.flatMap((r) => r.matched));
    if (tiles.length) log(`churches: ${n('churches')} churches, ${n('chapels')} chapels, ${n('towers')} tower outlines on them; ${n('clocks')} clocks on the towers of ${n('clockTowers')} churches; ${outlines.filter((o) => !matched.has(o)).length} of ${outlines.length} outlines on no building`);
  }
  if (layers.has('buildings')) {
    const tiles = plan.cells.flatMap((c) => (state.jobs[`buildings:${c.id}`]?.result.openRoofs as OpenRoofCounts | undefined) ?? []);
    const n = (k: keyof OpenRoofCounts) => tiles.reduce((s, r) => s + r[k], 0);
    if (tiles.length) log(`open roofs: ${n('parts')} on ${n('buildings')} buildings, with ${n('posts')} posts; ${n('near')} with posts close to a road, ${n('one')} with one post where there was room, ${n('over')} with posts in water or through another roof, ${n('on')} with posts on a road, ${n('house')} held by the house alone`);
  }
  const pitched = layers.has('objects') ? pitchesLine(plan.cells.flatMap((c) => (state.jobs[`objects:${c.id}`]?.result.pitches as PitchCounts | undefined) ?? [])) : undefined;
  if (pitched) log(pitched);
  const tracks = layers.has('objects') ? tracksLine(plan.cells.flatMap((c) => (state.jobs[`objects:${c.id}`]?.result.tracks as TrackCounts | undefined) ?? [])) : undefined;
  if (tracks) log(tracks);
  const flown = layers.has('objects') ? airportsLine(plan.cells.flatMap((c) => (state.jobs[`objects:${c.id}`]?.result.airports as AirportCounts | undefined) ?? [])) : undefined;
  if (flown) log(flown);
  const green = layers.has('objects') ? parksLine(plan.cells.flatMap((c) => (state.jobs[`objects:${c.id}`]?.result.parks as ParkCounts | undefined) ?? [])) : undefined;
  if (green) log(green);
  if (layers.has('walls')) {
    const tiles = plan.cells.flatMap((c) => state.jobs[`walls:${c.id}`]?.result ?? []);
    const total = (k: string, of = (r: JobResult) => r) => tiles.reduce((s, r) => s + ((of(r)?.[k] as number | undefined) ?? 0), 0);
    const left = (k: string) => (total(k, (r) => r.counts as JobResult) / 1000).toFixed(1);
    log(`walls: ${(total('walls') / 1000).toFixed(1)} km, ${total('triangles')} triangles, ${(total('bytes') / 1e6).toFixed(1)} MB; thousands of places left out on a road ${left('onRoad')}, at a building ${left('building')}, at a bridge or a tunnel ${left('structure')}; moved off a road ${left('moved')}`);
    const line = barriersLine(tiles.flatMap((r) => (r.barriers as BarrierCounts | undefined) ?? []));
    if (line) log(line);
  }
  const rails = layers.has('rails') ? state.jobs.rails?.result : undefined;
  if (rails?.files.length) {
    const n = (k: string, digits = 0) => (rails[k] as number).toFixed(digits);
    log(`rails: ${n('paths')} paths, ${(Number(n('length')) / 1000).toFixed(1)} km, ${n('tunnels')} tunnels (${(Number(n('tunnel')) / 1000).toFixed(1)} km), ${n('stations')} stations; steepest 100 m of a main line ${((rails.steepest as number) * 100).toFixed(1)} %, ${((rails.steep as number) * 100).toFixed(2)} % of them above 3 %${rails.skipped ? `; ${n('skipped')} open data lines left out: no terrain heights there` : ''}`);
  }
  if (run.failed.length || run.left) {
    log('the manifest has no race build: the build is not complete');
    return { manifest: written, run, plan };
  }
  const manifest = await writeRaceBuild(out).then(
    (r) => r.manifest,
    (err: unknown) => {
      log(`the manifest has no race build: ${err instanceof Error ? err.message : String(err)}`);
      return written;
    },
  );
  return { manifest, run, plan };
}

interface ExecutorHandle {
  run: (id: string, def: JobDef) => Promise<{ result: JobResult; ms: number }>;
  close: () => Promise<void>;
}

function inProcessExecutor(ctx: JobContext): ExecutorHandle {
  return {
    run: async (_id, def) => {
      const { runJob } = await import('./jobs.ts');
      const t0 = performance.now();
      const result = await runJob(def, ctx);
      return { result, ms: performance.now() - t0 };
    },
    close: async () => {
      const { releaseWorker } = await import('./jobs.ts');
      await releaseWorker();
    },
  };
}

/** A pool of worker threads, one job each at a time. */
function workerExecutor(ctx: JobContext, size: number): ExecutorHandle {
  const idle: Worker[] = [];
  const waiting: ((w: Worker) => void)[] = [];
  const all: Worker[] = [];
  const take = (): Promise<Worker> => {
    const w = idle.pop();
    if (w) return Promise.resolve(w);
    if (all.length < size) {
      const nw = new Worker(new URL('./worker.ts', import.meta.url), { workerData: ctx, resourceLimits: { maxOldGenerationSizeMb: 12288 } });
      nw.unref();
      all.push(nw);
      return Promise.resolve(nw);
    }
    return new Promise((resolve) => waiting.push(resolve));
  };
  const give = (w: Worker): void => {
    const next = waiting.shift();
    if (next) next(w);
    else idle.push(w);
  };
  return {
    run: async (id, def) => {
      const w = await take();
      try {
        const reply = await new Promise<JobReply>((resolve, reject) => {
          const onMessage = (m: JobReply) => {
            if (m.id !== id) return;
            w.off('message', onMessage);
            w.off('error', onError);
            resolve(m);
          };
          const onError = (err: Error) => {
            w.off('message', onMessage);
            reject(err);
          };
          w.on('message', onMessage);
          w.once('error', onError);
          w.postMessage({ id, def } satisfies JobMessage);
        });
        if (!reply.ok) throw new Error(reply.error);
        return { result: reply.result, ms: reply.ms };
      } catch (err) {
        // a worker that died is replaced
        const i = all.indexOf(w);
        if (i >= 0) all.splice(i, 1);
        void w.terminate();
        throw err;
      } finally {
        if (all.includes(w)) give(w);
      }
    },
    close: async () => {
      await Promise.all(all.map((w) => w.terminate()));
    },
  };
}

/**
 * The sources of a package that keeps them (`keepSources`): the `old` ones, whatever the files on disk are `now`. Only
 * open data that was not there is added, as the credits and the licences of a published map come from the sources.
 */
function keptSources(old: readonly SourceDataset[], now: readonly SourceDataset[], log: (line: string) => void = () => {}): SourceDataset[] {
  const open = now.filter((s) => s.collection === OPEN_DATA_COLLECTION && !old.some((o) => o.collection === s.collection && o.dataset === s.dataset));
  const other = now.filter((s) => !open.includes(s) && !old.some((o) => o.collection === s.collection && o.dataset === s.dataset && o.dates.join() === s.dates.join()));
  const names = (l: readonly SourceDataset[]): string => l.map((s) => `${s.dataset} ${s.dates.join(', ')}`).join('; ');
  if (open.length) log(`warning: the build read open data that the manifest did not name; its sources now have it: ${names(open)}`);
  if (other.length) log(`warning: the downloaded data is not the same as that of the earlier build: ${names(other)}. The manifest keeps its sources; to name the new data, build all layers`);
  return [...old, ...open];
}

/** Writes manifest.json from the build state: every tile built so far. */
export async function writeWorldManifest(plan: WorldPlan, state: BuildState, out: string, files: SwisstopoFiles, now: Date, national: { nationalCells: readonly NationalCell[]; imageryHere: (r: Rect) => boolean; ownsObjects?: boolean; ownsWalls?: boolean; osmInputs?: OsmInputs; oldSources?: readonly SourceDataset[]; log?: (line: string) => void } = { nationalCells: [], imageryHere: () => true }): Promise<WorldManifest> {
  const { nationalCells } = national;
  const g = plan.grid;
  const built = (id: string): JobResult | undefined => state.jobs[id]?.result;
  const tiles: WorldTerrainTile[] = [];
  let terrainTriangles = 0;
  let textureBytes = 0;
  let bytes = 0;
  let groundTiles = 0;
  const progress = plan.levels.map((l) => ({ level: l.level, planned: 0, built: 0 }));
  // a package whose terrain was built as GLBs with their images (version 1) stays one until its terrain is rebuilt
  const legacy = [...plan.terrain.values()].some((t) => built(`terrain:${t.id}`)?.files[0]?.endsWith('.glb'));
  const imagery: WorldImagery['sets'] = { low: { levels: [], tiles: 0, bytes: 0 }, high: { levels: [], tiles: 0, bytes: 0 } };
  const sets = imageryLevels(plan.levels);
  imagery.low.levels = sets.low;
  imagery.high.levels = sets.high;
  for (const t of plan.terrain.values()) {
    progress[t.t.level]!.planned++;
    const r = built(`terrain:${t.id}`);
    if (!r?.files.length) continue;
    progress[t.t.level]!.built++;
    let flags = 0;
    let all = true;
    for (const c of t.children) {
      const cr = built(`terrain:${c}`);
      if (cr?.files.length) {
        const [lv, xy] = c.split('/');
        const [x, y] = xy!.split('_').map(Number);
        flags |= 1 << childIndex({ level: Number(lv), x: x!, y: y! });
      } else all = false;
    }
    if (all && t.children.length) flags |= TILE_FLAG_REFINABLE;
    const emptyPosts = (r.emptyPosts as number) ?? 0;
    // no imagery under the tile (the national base): its images, if an earlier build made some, are not used
    const noImagery = !legacy && !national.imageryHere(t.rect);
    const low = legacy || noImagery ? undefined : built(`imagery:low:${t.id}`);
    const high = legacy || noImagery ? undefined : built(`imagery:high:${t.id}`);
    // version 1: the image's emptiness is the terrain job's; version 2: the low image's, where the tile has one
    const emptyImage = legacy ? ((r.emptyImage as number) ?? 0) : low?.files.length ? ((low.empty as number) ?? 0) : emptyPosts >= 1 ? 1 : 0;
    if (emptyPosts > 0 || emptyImage > 0.001) flags |= TILE_FLAG_PARTLY_EMPTY;
    if (emptyPosts >= 1 && emptyImage >= 0.999) flags |= TILE_FLAG_EMPTY;
    for (const [set, res, flag] of [
      ['low', low, TILE_FLAG_IMAGERY_LOW],
      ['high', high, TILE_FLAG_IMAGERY_HIGH],
    ] as const) {
      if (!res?.files.length) continue;
      flags |= flag;
      imagery[set].tiles++;
      imagery[set].bytes += res.bytes;
      textureBytes += res.bytes;
    }
    if (r.nationalFit) flags |= TILE_FLAG_ROADS_FITTED;
    if (noImagery) flags |= TILE_FLAG_NO_IMAGERY;
    if (built(`ground:${t.id}`)?.files.length) {
      flags |= TILE_FLAG_GROUND;
      groundTiles++;
    }
    tiles.push([t.t.level, t.t.x, t.t.y, r.minY as number, r.maxY as number, flags]);
    terrainTriangles += r.triangles as number;
    if (legacy) textureBytes += r.textureBytes as number;
  }
  for (const s of Object.values(state.jobs)) bytes += s.result.bytes;
  const layer = (level: number, files: string, cells: readonly Pick<PlannedTile, 't' | 'id'>[], prefix: string, count: string, keep: (r: JobResult) => boolean): WorldLayer | undefined => {
    const list: WorldLayer['tiles'] = [];
    for (const c of cells) {
      const r = built(`${prefix}:${c.id}`);
      if (!r || !keep(r)) continue;
      list.push([c.t.x, c.t.y, r.minY as number, r.maxY as number, (r[count] as number) ?? 0, (r.triangles as number) ?? 0]);
    }
    return list.length ? { level, files, tiles: list } : undefined;
  };
  const buildings = layer(plan.layerLevel, 'buildings/{x}_{y}.glb', plan.cells, 'buildings', 'buildings', (r) => (r.buildings as number) > 0);
  const buildingsFar = layer(plan.farLevel, 'buildings-far/{x}_{y}.glb', plan.far, 'far', 'buildings', (r) => (r.buildings as number) > 0);
  const roadCellsAll = [...plan.cells, ...nationalCells];
  const roads = layer(plan.layerLevel, 'roads/{x}_{y}.glb', roadCellsAll, 'roads', 'lines', (r) => (r.triangles as number) > 0);
  const roadLines = layer(plan.layerLevel, 'roads/lines/{x}_{y}.json', roadCellsAll, 'roads', 'lines', (r) => (r.lines as number) > 0);
  const objects = layer(plan.layerLevel, OBJECTS_FILES, plan.cells, 'objects', 'objects', (r) => (r.objects as number) > 0);
  const walls = layer(plan.layerLevel, WALLS_FILES, plan.cells, 'walls', 'walls', (r) => (r.triangles as number) > 0);
  const sum = (l: WorldLayer | undefined, k: 4 | 5) => (l?.tiles ?? []).reduce((s, t) => s + t[k], 0);
  const map = mapManifest(plan, state);
  const tunnels = tunnelsManifest(plan, state);
  const address = addressManifest(plan, state);
  const rails = railsManifest(state, !!files.open);
  // everything made from the roads file: also the map with its places, the address line, terrain fitted to roads and the churches among the buildings
  const fromRoads = !!(roads || roadLines || groundTiles || map || tunnels || address || rails || walls) || [...plan.terrain.values()].some((t) => ((built(`terrain:${t.id}`)?.fitted as number | undefined) ?? 0) > 0) || plan.cells.some((c) => built(`buildings:${c.id}`)?.churches || built(`buildings:${c.id}`)?.postsBesideRoads);
  const inArea = <T extends { rect: Rect }>(list: readonly T[]) => list.filter((t) => rectsOverlap(t.rect, plan.area));
  const sheetsRead = files.buildings.filter((f) => state.jobs[`sheet:${sheetName(f.file)}`]);
  const manifest: WorldManifest = {
    format: WORLD_FORMAT,
    version: legacy ? 1 : WORLD_VERSION,
    generator: GENERATOR,
    created: now.toISOString(),
    origin: plan.origin,
    // other open data than swisstopo's may be in LV95 too: only a frame of its own makes the package a local one
    crs: files.open?.frame ? { horizontal: 'local', vertical: 'EGM2008', frame: WORLD_AXES, projection: files.open.frame } : { horizontal: 'EPSG:2056', vertical: 'LN02', frame: WORLD_AXES },
    area: { minX: plan.extent.minE - plan.origin.e0, maxX: plan.extent.maxE - plan.origin.e0, minZ: plan.origin.n0 - plan.extent.maxN, maxZ: plan.origin.n0 - plan.extent.minN },
    grid: g,
    levels: plan.levels,
    posts: plan.shape.posts,
    terrain: { files: legacy ? 'terrain/{level}/{x}_{y}.glb' : 'terrain/{level}/{x}_{y}.bin', tiles },
    ...(!legacy && (imagery.low.tiles || imagery.high.tiles) ? { imagery: { files: 'imagery/{set}/{level}/{x}_{y}.jpg', sets: imagery } } : {}),
    ...(buildings ? { buildings } : {}),
    ...(buildingsFar ? { buildingsFar } : {}),
    ...(roads ? { roads } : {}),
    ...(roadLines ? { roadLines } : {}),
    ...(groundTiles ? { ground: { files: 'ground/{level}/{x}_{y}.bin', size: plan.shape.ground, tiles: groundTiles } } : {}),
    totals: { terrainTiles: tiles.length, terrainTriangles, buildings: sum(buildings, 4), buildingTriangles: sum(buildings, 5), roadTriangles: sum(roads, 5), textureBytes, bytes },
    progress,
    sources: [
      ...sourcesOf(files.open, 'swissALTI3D', 'ch.swisstopo.swissalti3d', inArea(files.terrain)),
      ...sourcesOf(files.open, 'SWISSIMAGE', 'ch.swisstopo.swissimage-dop10', inArea(files.imagery)),
      ...(buildings ? sourcesOf(files.open, 'swissBUILDINGS3D 3.0 Beta', BUILDINGS_COLLECTION, sheetsRead.filter((f) => !isDxf(f.file))) : []),
      ...(buildings && sheetsRead.some((f) => isDxf(f.file)) ? [sourceOf('swissBUILDINGS3D 2.0', BUILDINGS_2_COLLECTION, sheetsRead.filter((f) => isDxf(f.file)))] : []),
      ...(files.roads[0] && fromRoads ? sourcesOf(files.open, 'swissTLM3D', ROADS_COLLECTION, [files.roads[0]]) : []),
      ...(files.addresses[0] && state.jobs.address?.result.withNumbers ? sourcesOf(files.open, 'Building addresses', ADDRESSES_COLLECTION, [files.addresses[0]]) : []),
      ...(files.boundaries[0] && state.jobs.border?.result.files.length ? [sourceOf('swissBOUNDARIES3D', BOUNDARIES_COLLECTION, [files.boundaries[0]])] : []),
      ...(plan.national && state.jobs.dhm25 && files.heightsNational[0] ? [sourceOf('DHM25', DHM25_COLLECTION, [files.heightsNational[0]])] : []),
    ],
    attribution: files.open?.attribution ?? ATTRIBUTION,
  };
  // other open data in swisstopo's formats: the sources by their own names
  if (files.open && !files.open.mixed) manifest.sources = manifest.sources.map((s) => ({ ...s, dataset: files.open!.datasets[s.collection] ?? s.dataset, collection: OPEN_DATA_COLLECTION }));
  if (national.oldSources) manifest.sources = keptSources(national.oldSources, manifest.sources, national.log);
  if (map) manifest.map = map;
  if (tunnels) manifest.tunnels = tunnels;
  if (address) manifest.address = address;
  if (rails) manifest.rails = rails;
  if (walls) manifest.walls = walls;
  const survey = surveyManifest(state);
  if (survey) manifest.survey = survey;
  manifest.attribution = withSurveyCredits(manifest.attribution, survey);
  const plain: string[] = [];
  if (objects) {
    manifest.objects = objects;
    declareOsm(manifest, plain, 'objects', datesOf(plan.cells.map((c) => built(`objects:${c.id}`))), true);
  }
  // (the ground tiles that have an area of OpenStreetMap in them)
  const osmGround = datesOf([...plan.terrain.values()].map((t) => built(`ground:${t.id}`)).filter((j) => j?.osm));
  // the layers made with the lanes and widths of the roads; the state has the jobs of all builds, so one without a day has none
  const lanes = lanesRecord(state);
  for (const layer of new Set(Object.values(LANE_LAYERS).flat())) {
    const own = lanes[layer] ?? [];
    if (layer === 'walls') declareOsm(manifest, plain, layer, [...new Set([...(walls ? datesOf(plan.cells.map((c) => built(`walls:${c.id}`))) : []), ...own])].sort(), true);
    else if (layer !== 'ground') declareOsm(manifest, plain, layer, own, true);
    else declareOsm(manifest, plain, layer, [...new Set([...osmGround, ...own])].sort(), groundTiles > 0);
  }
  // after every declareOsm: the layers declared get the additions files
  if (national.osmInputs) manifest.osmFiles = osmFilesOf(national.osmInputs, manifest.osm, !!rails?.surveyed);
  // (also when the last object is gone: nothing else takes out a layer that no build writes)
  return writeMergedManifest(out, manifest, [...(national.ownsObjects && !objects ? (['objects'] as const) : []), ...(national.ownsWalls && !walls ? (['walls'] as const) : [])], plain);
}

/**
 * Declares that the manifest key `layer` holds data of the OpenStreetMap additions, from the extracts of these days.
 * With that the layer is published under the ODbL, and `osmFiles` records the additions files for it. A layer that was
 * `written` without any goes to `plain`, which takes out an entry of an earlier build (`writeMergedManifest`).
 */
function declareOsm(manifest: WorldManifest, plain: string[], layer: string, dates: string[], written: boolean): void {
  if (dates.length) manifest.osm = { ...manifest.osm, [layer]: dates };
  else if (written) plain.push(layer);
}

/** The days of the extracts that some jobs read. */
const datesOf = (results: readonly (Record<string, unknown> | undefined)[]): string[] => [...new Set(results.flatMap((r) => (r?.dates as string[] | undefined) ?? []))].sort();

/** The OpenStreetMap additions that overlap an area, checked: made from the same swissTLM3D file as the build reads. */
function additionsFor(files: SwisstopoFiles, area: Rect, cells: readonly { rect: Rect }[], needed: boolean, objects: boolean): AdditionsFile[] {
  const list = files.additions.filter((a) => rectsOverlap(a.rect, area));
  // the ground alone of an import: an older cut has no areas for it, and its objects are not asked for (nor are the roads that they were matched with)
  if (!needed && !objects) return list.filter((a) => readMeta(a.file).version === String(ADDITIONS_VERSION));
  const tlm = files.roads[0];
  if (needed && (!tlm || !cells.every((c) => list.some((a) => rectsOverlap(a.rect, c.rect))))) throw new Error(`${tlm ? 'no OpenStreetMap additions for all of the area' : 'the OpenStreetMap additions need swissTLM3D'}: cut them first (npm run osm:import -- cut, then npm run blocks -- osm-cut; tools/blocks/README.md), or build without --osm`);
  for (const a of list) {
    const meta = readMeta(a.file);
    if (meta.version !== String(ADDITIONS_VERSION) || !tlm || meta.roads !== fingerprint(tlm)) throw new Error(`${path.basename(a.file)} was made ${meta.version === String(ADDITIONS_VERSION) ? 'from another swissTLM3D file' : 'by another version of the tool'}: cut it again (npm run blocks -- osm-cut) before the build`);
  }
  return list;
}

/** The layers whose files a job writes, of those that the lanes or the newer roads of OpenStreetMap can shape. */
const LANE_LAYERS: Readonly<Record<string, readonly string[]>> = { roads: ['tunnels'], 'roads-tile': ['roads', 'roadLines'], terrain: ['terrain'], buildings: ['buildings'], ground: ['ground'], /* its level crossings have the heights of the roads */ rails: ['rails'], /* they stand beside the drawn roads */ walls: ['walls'], /* with newer roads */ nav: ['map'], map: ['map'], address: ['address'] };

/** The keys of LANE_LAYERS that a job writes, by its id. */
const laneLayersOf = (id: string): readonly string[] => LANE_LAYERS[id.startsWith('roads:') ? 'roads-tile' : id.split(':')[0]!] ?? [];

/** The manifest's `osm` entries of the layers that are made with the lanes and widths of OpenStreetMap, from the build state: the days of the extracts. */
function lanesRecord(state: BuildState): OsmRecord {
  const out: Record<string, Set<string>> = {};
  for (const [id, { result }] of Object.entries(state.jobs)) {
    const dates = result.lanes as string[] | undefined;
    if (!dates) continue;
    for (const layer of laneLayersOf(id)) for (const d of dates) (out[layer] ??= new Set()).add(d);
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)).map(([layer, dates]) => [layer, [...dates].sort()]));
}

/** The manifest's `survey` entry from the build state: the cantons whose survey is in the ground, and in the roads with everything shaped by them (terrain, tunnels, buildings over a tunnel), or undefined without any. */
export function surveyManifest(state: BuildState): SurveyRecord | undefined {
  const out: SurveyRecord = {};
  for (const [id, { result }] of Object.entries(state.jobs)) {
    const layer = id.startsWith('ground:') ? 'ground' : id.startsWith('walls:') ? 'walls' : 'roads';
    for (const c of (result.survey as SurveyRecord[string] | undefined) ?? []) {
      const list = (out[layer] ??= []);
      if (!list.some((o) => o.canton === c.canton && o.date === c.date)) list.push(c);
    }
  }
  for (const list of Object.values(out)) list.sort((a, b) => (`${a.canton}${a.date}` < `${b.canton}${b.date}` ? -1 : 1));
  return Object.keys(out).length ? out : undefined;
}

/** The blocks of the map build: squares of the overview tile size on the grid's corner, over the area (each holds whole tiles of every map level). */
export function mapBlocks(g: { originE: number; originN: number }, area: Rect, size = MAP_LEVELS[0]!.size): { id: string; rect: Rect }[] {
  const out: { id: string; rect: Rect }[] = [];
  for (let y = Math.floor((g.originN - area.maxN) / size); y * size < g.originN - area.minN; y++)
    for (let x = Math.floor((area.minE - g.originE) / size); g.originE + x * size < area.maxE; x++)
      out.push({ id: `${x}_${y}`, rect: { minE: g.originE + x * size, maxE: g.originE + (x + 1) * size, maxN: g.originN - y * size, minN: g.originN - (y + 1) * size } });
  return out;
}

/** The manifest's `map` entry from the build state: the map tiles built so far and the graph and places, or undefined before the nav job ran. */
export function mapManifest(plan: WorldPlan, state: BuildState): MapManifest | undefined {
  const nav = state.jobs.nav?.result;
  if (!nav?.files.length) return undefined;
  const border = state.jobs.border?.result;
  const g = plan.grid;
  const tiles: [number, number][][] = MAP_LEVELS.map(() => []);
  const country: [number, number][] = [];
  for (const [id, s] of Object.entries(state.jobs)) {
    if (!id.startsWith('map:')) continue;
    const national = id.startsWith('map:n:');
    // the national overview's tiles only while the package has the national base
    if (national && !plan.national) continue;
    for (const [level, x, y] of (s.result.tiles as [number, number, number][] | undefined) ?? []) (national ? country : tiles[level])?.push([x, y]);
  }
  for (const list of [...tiles, country]) list.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const spec = (l: typeof NATIONAL_MAP_LEVEL, files: string, list: [number, number][]) => ({ size: l.size, quantum: l.quantum, minMetresPerPixel: l.minMetresPerPixel, files, tiles: list });
  return {
    originX: g.originE - plan.origin.e0,
    originZ: plan.origin.n0 - g.originN,
    // coarsest first: the viewer draws the first level whose scale fits, and a coarser one where a finer has no tile
    levels: [...(country.length ? [spec(NATIONAL_MAP_LEVEL, NATIONAL_MAP_FILES, country)] : []), ...MAP_LEVELS.map((l, i) => spec(l, `map/${i}/{x}_{y}.json`, tiles[i]!))],
    graph: 'nav/graph.json',
    places: 'nav/places.json',
    ...(border?.files.length ? { border: [...border.files] } : {}),
    counts: { nodes: nav.nodes as number, edges: nav.edges as number, places: (nav.places as MapManifest['counts']['places']) ?? {} },
  };
}

/** The manifest's `tunnels` entry from the build state: the portal files of the road networks built (none in packages built before tunnels), or undefined without any. */
export function tunnelsManifest(plan: WorldPlan, state: BuildState): WorldTunnels | undefined {
  const files: string[] = [];
  let portals = 0;
  let lines = 0;
  let length = 0;
  for (const id of ['roads', ...(plan.national ? ['roads-national'] : [])]) {
    const r = state.jobs[id]?.result;
    const t = r?.tunnels as { lines: number; length: number; portals: number } | undefined;
    const file = r?.files.find((f) => f.startsWith('roads/tunnels'));
    if (!t || !file) continue;
    files.push(file);
    portals += t.portals;
    lines += t.lines;
    length += t.length;
  }
  return files.length ? { files, portals, lines, length } : undefined;
}

/** The manifest's `rails` entry from the build state, or undefined without the job or without a railway. `open`: the package also holds open data. */
export function railsManifest(state: BuildState, open = false): RailsManifest | undefined {
  const r = state.jobs.rails?.result;
  if (!r?.files.length) return undefined;
  return { files: [...r.files], paths: r.paths as number, length: Math.round(r.length as number), tunnel: Math.round(r.tunnel as number), stations: r.stations as number, ...(open && r.osm === false ? { surveyed: true as const } : {}) };
}

/** The manifest's `address` entry from the build state, or undefined before the address job ran. */
export function addressManifest(plan: WorldPlan, state: BuildState): AddressManifest | undefined {
  const r = state.jobs.address?.result;
  if (!r?.files.length) return undefined;
  const g = plan.grid;
  const nat = plan.national ? state.jobs['address-national']?.result : undefined;
  const tiles = [...((r.tiles as [number, number][] | undefined) ?? []), ...((nat?.tiles as [number, number][] | undefined) ?? [])].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  return {
    files: 'nav/address/{x}_{y}.json',
    size: tileSize(g, plan.layerLevel),
    originX: g.originE - plan.origin.e0,
    originZ: plan.origin.n0 - g.originN,
    tiles,
    counts: r.counts as AddressManifest['counts'],
  };
}

/**
 * Writes manifest.json atomically, keeping the entries of the manifest on disk
 * that this build does not write (a layer added by another tool or another
 * build of the same package), so builds of different layers do not drop each other's keys. The layers in `without` go,
 * with their entries in `osm`, whose credit stays as long as another layer needs it.
 * The layers in `plain` stay, but were built without OpenStreetMap: their entries in `osm` go (`declareOsm`).
 * Only the race build goes: it names the files before this build, and is made again at its end (race-build.ts).
 */
export async function writeMergedManifest(out: string, manifest: WorldManifest, without: readonly ('objects' | 'walls')[] = [], plain: readonly string[] = []): Promise<WorldManifest> {
  const file = path.join(out, 'manifest.json');
  let old: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as unknown;
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && isFormat((raw as { format?: unknown }).format, WORLD_FORMAT)) old = raw as Record<string, unknown>;
  } catch {
    // none yet
  }
  const merged = { ...old, ...manifest } as WorldManifest;
  // a package built again without the survey no longer has it
  if (!manifest.survey) delete merged.survey;
  delete merged.raceBuild;
  const osm: OsmRecord = { ...(old.osm as OsmRecord | undefined), ...manifest.osm };
  for (const l of without) {
    delete merged[l];
    delete osm[l];
  }
  // a layer built again without OpenStreetMap
  for (const l of plain) delete osm[l];
  // per layer: a layer that was not built keeps its files
  const osmFiles: OsmFiles = { ...(old.osmFiles as OsmFiles | undefined), ...manifest.osmFiles };
  for (const [l, list] of Object.entries(osmFiles)) if (!list.length || (without as readonly string[]).includes(l)) delete osmFiles[l];
  delete merged.osmFiles;
  if (Object.keys(osmFiles).length) merged.osmFiles = osmFiles;
  delete merged.osm;
  if (Object.keys(osm).length) {
    merged.osm = osm;
    merged.attribution = withOsmCredit(merged.attribution, osm);
  }
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, `${JSON.stringify(merged)}\n`);
  await rename(tmp, file);
  return merged;
}
