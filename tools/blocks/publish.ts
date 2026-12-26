/**
 * The map publisher (tools/blocks/README.md, "Publishing"): uploads built
 * blocks to object storage, content-addressed, with an index per block
 * revision and a static catalog, so any static or S3-compatible host can
 * serve them without a server or a database.
 *
 * This is the boundary of what leaves the owner's machine: files are listed
 * from the manifest (an allow-list), never by walking the folder; the
 * manifest is rebuilt from classified fields only. From the data folder of
 * the build only the files with OpenStreetMap data leave, those the manifest
 * names and `SOURCE_DATA` allows, so that a host can offer them (ODbL 4.6).
 */
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { CELL_SIZE, BLOCK_SIZE, parseBlockId } from '../lib/blocks.ts';
import { isFormat } from '../lib/format-id.ts';
import { creditsIn, mergeAttributions } from '../lib/credits.ts';
import { currentCredits, lacksOpenRoads, OPEN_DATA_COLLECTION, OSM_CREDIT, osmDatasets, surveyDatasets, termsOf, withOsmCredit, withSurveyCredits, WORLDCOVER_CREDIT, type SourceTerms } from '../lib/source-terms.ts';
import { packageFile } from '../lib/package-path.ts';
import { contentTypeFor, immutableCacheControl, type ObjectWriter } from '../storage/types.ts';
import { TILE_FLAG_GROUND, TILE_FLAG_IMAGERY_HIGH, TILE_FLAG_IMAGERY_LOW, WORLD_FORMAT, type OsmRecord, type SurveyRecord, type WorldLayer, type WorldManifest } from '../map/world/types.ts';
import { BLOCK_INDEX_FORMAT, BLOCK_INDEX_VERSION, CATALOG_FORMAT, CATALOG_KEY, CATALOG_VERSION, checkBlockIndex, checkCatalog, fileKey, indexKey, type BlockIndex, type Catalog, type Credits, type IndexedFile, type LayerLicence, type SourceDataFile } from './publish-format.ts';
import { publishedRaceBuild } from '../map/world/race-build.ts';
import { PLACES_FORMAT, type PlacesFile } from '../map/world/nav-format.ts';
import { buildPlaceOverview, PLACE_OVERVIEW_PATH, type PlaceOverview, type PlaceOverviewPart } from './place-overview.ts';

export { buildPlaceOverview, OVERVIEW_PLACE_KINDS, PLACE_OVERVIEW_ORIGIN, PLACE_OVERVIEW_PATH, placesInFrame, type PlaceOverview } from './place-overview.ts';

/** The layers of a world package a publish can include (manifest keys). */
export const LAYERS = ['terrain', 'ground', 'imagery', 'buildings', 'buildingsFar', 'roads', 'roadLines', 'map', 'tunnels', 'address', 'objects', 'rails', 'walls'] as const;
export type Layer = (typeof LAYERS)[number];
/** Published unless asked otherwise: everything except the aerial imagery, the address layer, the street objects of OpenStreetMap (they bring the ODbL: name them) and the rail paths, which are new. */
export const DEFAULT_LAYERS: readonly Layer[] = LAYERS.filter((l) => l !== 'imagery' && l !== 'address' && l !== 'objects' && l !== 'rails');

/**
 * Every top-level field of a world manifest and what the publisher does with
 * it: `keep` (copied), `layer` (copied when that layer is published) or
 * `drop`. A field not listed here stops the publish: decide it first.
 */
export const MANIFEST_FIELDS: Readonly<Record<string, 'keep' | 'layer' | 'drop'>> = {
  format: 'keep', // set to the current world format id, as the local server's stitched manifest has it (race stamps)
  version: 'keep',
  generator: 'keep', // the build tool's name
  created: 'keep', // build time; the revision id takes its date
  origin: 'keep', // the block centre (race stamps, world frame)
  crs: 'keep',
  area: 'keep',
  grid: 'keep',
  levels: 'keep',
  posts: 'keep',
  totals: 'keep',
  progress: 'keep',
  sources: 'keep', // race stamps are made from it; credits
  attribution: 'keep',
  survey: 'keep', // the layers not published are taken out (publishedSurvey); terms and credits
  osm: 'keep', // as the survey (publishedOsm); terms, credit and licence
  osmFiles: 'drop', // paths in the data folder; the files of the published ODbL layers are in the index (credits.licences[].data)
  terrain: 'layer',
  ground: 'layer',
  imagery: 'layer',
  buildings: 'layer',
  buildingsFar: 'layer',
  roads: 'layer',
  roadLines: 'layer',
  map: 'layer',
  tunnels: 'layer',
  address: 'layer',
  objects: 'layer',
  rails: 'layer',
  walls: 'layer',
  raceBuild: 'keep', // the groups of layers not published are taken out; race results name it
};

/** Where the open tools that build the layers are. */
const TOOLS_URL = 'https://github.com/SwissDriveAuto/swiss-drive-auto';

export interface PlannedFile extends IndexedFile {
  /** Package-relative path. */
  path: string;
  layer: Layer;
}

/** A source file with OpenStreetMap data that a block publishes beside its layers. */
export interface PlannedData extends SourceDataFile {
  /** Where it is in the data folder of the build. */
  path: string;
}

export interface ExcludedFile {
  path: string;
  reason: string;
}

/** What one block would publish. */
export interface BlockPlan {
  block: string;
  revision: string;
  index: BlockIndex;
  /** The index file's bytes. */
  indexBytes: Uint8Array;
  manifestBytes: Uint8Array;
  files: PlannedFile[];
  /** The source files behind the ODbL layers, from the data folder. */
  data: PlannedData[];
  excluded: ExcludedFile[];
  /** Top-level manifest fields: removed, changed (with why) and kept. */
  manifestDiff: { removed: string[]; changed: string[] };
}

const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const json = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A local path (also inside a sentence), a Windows path, a URL, an e-mail address or a parent folder. */
const LOCAL_STRING = /(^|[\s([{'"=:,;])[/~]|(^|[\s([{'"=:,;])[A-Za-z]:[\\/]|\\|:\/\/|@|\.\./;

/** Fails when a string or key anywhere in the manifest looks like a local path, a URL or an address. */
function checkNoLocalStrings(v: unknown, where: string): void {
  const check = (s: string, at: string) => {
    if (LOCAL_STRING.test(s)) throw new Error(`manifest ${at}: ${JSON.stringify(s)} looks like a local path, URL or address`);
  };
  if (typeof v === 'string') check(v, where);
  else if (Array.isArray(v)) v.forEach((x, i) => checkNoLocalStrings(x, `${where}[${i}]`));
  else if (isObject(v))
    for (const [k, x] of Object.entries(v)) {
      check(k, `${where} key`);
      checkNoLocalStrings(x, where ? `${where}.${k}` : k);
    }
}

/**
 * The survey record of the published layers. Without the road layer the widths measured in the survey are still in the
 * terrain, the map and the tunnels, and a layer this publisher does not know keeps its entry: rather one canton too many.
 */
function publishedSurvey(raw: unknown, layers: readonly Layer[]): SurveyRecord | undefined {
  const isEntry = (e: unknown): boolean => isObject(e) && typeof e.canton === 'string' && /^[A-Z]{2}$/.test(e.canton) && typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && Object.keys(e).length === 2;
  if (!isObject(raw) || !Object.values(raw).every((l) => Array.isArray(l) && l.every(isEntry))) throw new Error('manifest: "survey" is not a list of cantons and dates per layer');
  const kept = Object.entries(raw as SurveyRecord).filter(([layer, list]) => list.length && (layer === 'roads' || layers.includes(layer as Layer) || !LAYERS.includes(layer as Layer)));
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** The record of the OpenStreetMap data in the published layers; a layer this publisher does not know keeps its entry. */
function publishedOsm(raw: unknown, layers: readonly Layer[]): OsmRecord | undefined {
  if (!isObject(raw) || !Object.values(raw).every((l) => Array.isArray(l) && l.every((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)))) throw new Error('manifest: "osm" is not a list of dates per layer');
  const kept = Object.entries(raw as OsmRecord).filter(([layer]) => layers.includes(layer as Layer) || !LAYERS.includes(layer as Layer));
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/**
 * The manifest as published: only classified fields, layers not published
 * removed, the imagery flags of terrain tiles cleared without the imagery.
 */
export function sanitizeManifest(raw: unknown, layers: readonly Layer[]): { manifest: WorldManifest; diff: BlockPlan['manifestDiff'] } {
  if (!isObject(raw)) throw new Error('manifest: not an object');
  if (!isFormat(raw.format, WORLD_FORMAT)) throw new Error(`manifest: not a world manifest (format ${JSON.stringify(raw.format)})`);
  if (raw.version !== 1 && raw.version !== 2) throw new Error(`manifest: unsupported world version ${String(raw.version)}`);
  if (raw.version === 1 && !layers.includes('imagery')) throw new Error('manifest: a version 1 package has the aerial imagery inside its terrain tiles; rebuild the terrain (npm run blocks -- build) or publish with the imagery layer');
  const unknown = Object.keys(raw).filter((k) => !Object.hasOwn(MANIFEST_FIELDS, k));
  if (unknown.length) throw new Error(`manifest field(s) ${unknown.join(', ')} not classified: decide them in MANIFEST_FIELDS (tools/blocks/publish.ts) before publishing`);
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const removed: string[] = [];
  const changed: string[] = [];
  for (const [k, v] of Object.entries(raw)) {
    const kind = MANIFEST_FIELDS[k]!;
    if (kind === 'drop' || (kind === 'layer' && !layers.includes(k as Layer))) removed.push(k);
    else out[k] = structuredClone(v);
  }
  if (out.format !== WORLD_FORMAT) {
    changed.push(`format: ${JSON.stringify(out.format)} → ${JSON.stringify(WORLD_FORMAT)}`);
    out.format = WORLD_FORMAT;
  }
  if (out.survey !== undefined) {
    const survey = publishedSurvey(out.survey, layers);
    if (JSON.stringify(survey) !== JSON.stringify(out.survey)) changed.push('survey: the layers not published taken out');
    if (survey) out.survey = survey;
    else delete out.survey;
    const attribution = typeof out.attribution === 'string' ? out.attribution : '© swisstopo';
    const credits = withSurveyCredits(attribution, survey);
    if (credits !== attribution) changed.push('attribution: the credits of the cadastral survey added');
    out.attribution = credits;
  }
  if (out.osm !== undefined) {
    const osm = publishedOsm(out.osm, layers);
    if (JSON.stringify(osm) !== JSON.stringify(out.osm)) changed.push('osm: the layers not published taken out');
    if (osm) out.osm = osm;
    else delete out.osm;
    const attribution = typeof out.attribution === 'string' ? out.attribution : '© swisstopo';
    // without the data its credit would be wrong, unless a source of the package is made of OpenStreetMap itself
    const others = Array.isArray(out.sources) && (out.sources as WorldManifest['sources']).some((s) => s.collection === OPEN_DATA_COLLECTION);
    const credits = osm || others ? withOsmCredit(attribution, osm) : creditsIn(attribution).filter((c) => c !== OSM_CREDIT).join('; ');
    if (credits !== attribution) changed.push(`attribution: the credit of OpenStreetMap ${osm ? 'added' : 'taken out'}`);
    out.attribution = credits;
  }
  // the credit, the terms and the licence of the layer come from this record only
  const objects = out.objects as Partial<WorldLayer> | undefined;
  if (objects?.tiles?.length && !(out.osm as OsmRecord | undefined)?.objects?.length) throw new Error('manifest: the layer objects is there, but "osm" does not say from which OpenStreetMap data: build the block again (npm run blocks -- build --osm)');
  if (typeof out.attribution === 'string') {
    const credits = currentCredits(out.attribution);
    if (credits !== out.attribution) changed.push('attribution: the credits of an earlier import in their full form');
    out.attribution = credits;
  }
  const m = out as unknown as WorldManifest;
  if (!isObject(m.terrain) || !Array.isArray(m.terrain.tiles)) throw new Error('the terrain layer must be published');
  if (!m.terrain.tiles.some((t) => t[0] === 0)) throw new Error('manifest: no root terrain tile is built');
  if (!isObject(m.origin) || !isObject(m.grid)) throw new Error('manifest: "origin" or "grid" is missing');
  if (!m.imagery) {
    const mask = TILE_FLAG_IMAGERY_LOW | TILE_FLAG_IMAGERY_HIGH;
    let cleared = 0;
    for (const t of m.terrain.tiles) if (t[5] & mask) (t[5] &= ~mask), cleared++;
    if (cleared) changed.push(`terrain: imagery flags cleared on ${cleared} tiles`);
  }
  if (!m.ground) {
    let cleared = 0;
    for (const t of m.terrain.tiles) if (t[5] & TILE_FLAG_GROUND) (t[5] &= ~TILE_FLAG_GROUND), cleared++;
    if (cleared) changed.push(`terrain: ground flags cleared on ${cleared} tiles`);
  }
  const raceBuild = publishedRaceBuild(m, (l) => !Object.hasOwn(raw, l) || layers.includes(l as Layer));
  if (raceBuild) {
    if (JSON.stringify(raceBuild) !== JSON.stringify(m.raceBuild)) changed.push('raceBuild: the layers not published taken out');
    m.raceBuild = raceBuild;
  }
  // (the credit WorldCover asks for has a slash between two spaces: that text alone is known to be no path)
  checkNoLocalStrings(typeof m.attribution === 'string' ? { ...m, attribution: m.attribution.replaceAll(WORLDCOVER_CREDIT, WORLDCOVER_CREDIT.replace(' / ', ', ')) } : m, '');
  return { manifest: { ...m }, diff: { removed, changed } };
}

const fill = (pattern: string, vars: Record<string, number | string>): string => pattern.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all));

function layerFiles(l: WorldLayer | undefined): string[] {
  return l ? l.tiles.map((t) => fill(l.files, { x: t[0], y: t[1] })) : [];
}

/** The package files each layer of a manifest references (the knowledge the viewer's streamer uses). */
export function manifestFiles(m: WorldManifest): Map<Layer, string[]> {
  const out = new Map<Layer, string[]>();
  const tiles = m.terrain.tiles;
  out.set('terrain', tiles.map(([level, x, y]) => fill(m.terrain.files, { level, x, y })));
  if (m.ground) out.set('ground', tiles.filter((t) => t[5] & TILE_FLAG_GROUND).map(([level, x, y]) => fill(m.ground!.files, { level, x, y })));
  if (m.imagery) {
    const sets = [['low', TILE_FLAG_IMAGERY_LOW], ['high', TILE_FLAG_IMAGERY_HIGH]] as const;
    out.set('imagery', sets.flatMap(([set, flag]) => tiles.filter((t) => t[5] & flag).map(([level, x, y]) => fill(m.imagery!.files, { set, level, x, y }))));
  }
  for (const k of ['buildings', 'buildingsFar', 'roads', 'roadLines', 'objects', 'walls'] as const) if (m[k]) out.set(k, layerFiles(m[k]));
  if (m.map) out.set('map', [...m.map.levels.flatMap((l) => l.tiles.map(([x, y]) => fill(l.files, { x, y }))), m.map.graph, m.map.places, ...(m.map.border ?? [])]);
  if (m.tunnels) out.set('tunnels', [...m.tunnels.files]);
  if (m.rails) out.set('rails', [...m.rails.files]);
  if (m.address) out.set('address', m.address.tiles.map(([x, y]) => fill(m.address!.files, { x, y })));
  return out;
}

async function walk(dir: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(dir, r)));
    else out.push(r);
  }
  return out;
}

const LOCAL_FILES: Record<string, string> = { 'build-state.json': 'build state (local)', 'block.json': 'block state (local)', 'manifest.json': 'replaced by the sanitized manifest' };

/**
 * The share-alike licences of the published layers. A layer that holds any data of such a source is under its licence as
 * a whole. In a block with OpenStreetMap roads or buildings that is every layer but the aerial imagery: the terrain is
 * fitted to the roads and cleared of the buildings, the tunnels follow the roads, and the ground, the map and the
 * address line are made from both. The rail paths are not, when the build says they are of
 * surveyed tracks only and does not name them in `osm`. OpenStreetMap data added to a block of other sources (`osm` of the manifest) puts
 * only the layers named there under it.
 */
export function layerLicences(sources: readonly SourceTerms[], published: readonly Layer[], osm?: OsmRecord, surveyedRails = false): LayerLicence[] {
  const all = published.filter((l) => l !== 'imagery' && !(l === 'rails' && surveyedRails));
  const added = published.filter((l) => Object.hasOwn(osm ?? {}, l));
  const licences = new Map<string, LayerLicence>();
  for (const [list, layers] of [[sources, all], [osmDatasets(osm).flatMap((d) => termsOf(d)!), added]] as const)
    for (const { shareAlike: l } of list) {
      if (!l || !layers.length) continue;
      const had = licences.get(l.licence)?.layers ?? [];
      licences.set(l.licence, { ...l, layers: published.filter((x) => had.includes(x) || layers.includes(x)), tools: TOOLS_URL });
    }
  return [...licences.values()];
}

/** The credits of a block's index: every source must have known terms and its credit in the manifest's attribution. */
function creditsOf(m: WorldManifest, published: readonly Layer[]): Credits {
  const datasets = [...(m.sources ?? []).map((s) => ({ dataset: s.dataset, collection: s.collection, dates: [...s.dates] })), ...surveyDatasets(m.survey), ...osmDatasets(m.osm)];
  const unknown = datasets.filter((d) => !termsOf(d));
  if (unknown.length) throw new Error(`no terms of use known for the source(s) ${unknown.map((d) => `${d.dataset} (${d.collection})`).join(', ')}: read them and add them to tools/lib/source-terms.ts`);
  const sources = [...new Set(datasets.flatMap((d) => termsOf(d)!))];
  // the sources the whole package is made from, without the data added to single layers
  const own = [...new Set((m.sources ?? []).flatMap((d) => termsOf(d)!))];
  const attribution = m.attribution || '© swisstopo';
  // the layers made from the roads file, whose source an older build may have left out; and no source that says share-alike by itself
  const fromRoads = published.filter((l) => ['ground', 'roads', 'roadLines', 'map', 'tunnels', 'address', 'rails', 'walls'].includes(l));
  if (lacksOpenRoads(m) && (fromRoads.length || !own.some((s) => s.shareAlike))) throw new Error(`the manifest names open data or OpenStreetMap, but not whether ${fromRoads.join(', ') || 'the terrain'} holds OpenStreetMap data: build the block again (npm run blocks -- build), which writes its sources anew`);
  const uncredited = [...new Set(datasets.flatMap((d) => termsOf(d)!.filter((s) => !s.credited(attribution, d.dates))))];
  if (uncredited.length) throw new Error(`the manifest's attribution lacks the credit of ${uncredited.map((s) => `${s.name} ("${s.credit}")`).join(', ')}: import the open data again (npm run osm:import) and build the block again`);
  const licences = layerLicences(own, published, m.osm, m.rails?.surveyed === true);
  return { attribution, datasets, terms: [...new Set(sources.flatMap((s) => s.terms))], ...(licences.length ? { licences } : {}) };
}

/**
 * The only files of a data folder that may leave: what tools/osm-additions cuts, and the files tools/osm-import writes
 * with OpenStreetMap data in them (never its rasters, and never a file of swisstopo's own download).
 */
const SOURCE_DATA = /^(org\.openstreetmap\.additions\/[A-Za-z0-9_-]+\.gpkg|ch\.swisstopo\.[a-z0-9_.-]+\/osm_[A-Za-z0-9_-]+\.(gpkg|citygml|csv)\.zip)$/;

/** The source files behind the layers under a share-alike licence, checked against what the build recorded (`osmFiles`). */
async function sourceData(raw: unknown, licences: readonly LayerLicence[], swisstopoDir: string | undefined): Promise<PlannedData[]> {
  if (!licences.length) return [];
  const layers = [...new Set(licences.flatMap((l) => l.layers))];
  const record = isObject(raw) ? raw : {};
  const isEntry = (e: unknown): e is { path: string; sha256: string; size: number } => isObject(e) && typeof e.path === 'string' && typeof e.sha256 === 'string' && /^[0-9a-f]{64}$/.test(e.sha256) && typeof e.size === 'number';
  const unrecorded = layers.filter((l) => !(Array.isArray(record[l]) && record[l].length && record[l].every(isEntry)));
  if (unrecorded.length) throw new Error(`the manifest does not say which files the layer(s) ${unrecorded.join(', ')} were made from, which the ODbL asks you to offer: build the block again (npm run blocks -- build)`);
  if (!swisstopoDir) throw new Error('the block has layers under the ODbL: name the data folder it was built from (--data-dir; swisstopoDir in the library), whose files are published with it');
  const out = new Map<string, PlannedData>();
  for (const e of layers.flatMap((l) => record[l] as { path: string; sha256: string; size: number }[])) {
    if (out.has(e.path)) continue;
    if (!SOURCE_DATA.test(e.path)) throw new Error(`manifest osmFiles: ${JSON.stringify(e.path)} is not a source file with OpenStreetMap data`);
    const bytes = await packageFile(swisstopoDir, e.path).then((f) => readFile(f), () => undefined);
    if (!bytes || sha256(bytes) !== e.sha256) throw new Error(`${e.path} is not in ${swisstopoDir} as the block was built from it: name its data folder with --data-dir, or build the block again`);
    const name = e.path.slice(e.path.lastIndexOf('/') + 1);
    out.set(e.path, { path: e.path, name, sha256: e.sha256, size: bytes.length, type: contentTypeFor(name) });
  }
  return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Plans one block: reads and hashes the files its manifest references; nothing is uploaded. */
export async function planBlock(mapDir: string, block: string, layers: readonly Layer[] = DEFAULT_LAYERS, swisstopoDir?: string): Promise<BlockPlan> {
  const id = parseBlockId(block);
  if (`${id.e / 1000}-${id.n / 1000}` !== block) throw new Error(`${block}: not a block id`);
  // the map folder may be a link (data/ is one); the block folder must be its real child, not a link elsewhere
  const realMap = await realpath(mapDir);
  const dir = await realpath(path.join(mapDir, block));
  if (dir !== path.join(realMap, block)) throw new Error(`${block}: the block folder is a link to ${dir}, outside ${realMap}; publish from the folder itself`);
  const readMeta = async (name: string): Promise<Record<string, unknown>> => {
    const st = await lstat(path.join(dir, name));
    if (!st.isFile()) throw new Error(`${block}: ${name} is not a plain file`);
    const v: unknown = JSON.parse(await readFile(path.join(dir, name), 'utf8'));
    if (!isObject(v)) throw new Error(`${block}: ${name} is not a JSON object`);
    return v;
  };
  const state = await readMeta('block.json');
  if (state.format !== 'your-map-block' || state.id !== block) throw new Error(`${block}: block.json is not the block state of ${block}`);
  const coverage = Array.isArray(state.cells) ? state.cells.filter((c): c is string => typeof c === 'string' && /^\d+,\d+$/.test(c)) : [];
  const raw = await readMeta('manifest.json');
  const { manifest, diff } = (() => {
    try {
      return sanitizeManifest(raw, layers);
    } catch (err) {
      throw new Error(`${block}: ${err instanceof Error ? err.message : String(err)}`);
    }
  })();
  // the package must be this block as the block build makes it: its grid root and its centre as origin (not a site package written into the folder)
  const g = manifest.grid;
  const half = BLOCK_SIZE / 2;
  if (g.originE !== id.e || g.originN !== id.n + BLOCK_SIZE || g.rootSize !== BLOCK_SIZE || g.cols !== 1 || g.rows !== 1 || (g.x0 ?? 0) !== 0 || (g.y0 ?? 0) !== 0 || manifest.origin.e0 !== id.e + half || manifest.origin.n0 !== id.n + half) {
    throw new Error(`${block}: manifest.json is not a block package of ${block} (grid or origin differ); rebuild it with npm run blocks -- build`);
  }

  // files that must never leave: the build's own files and the layers not published
  const notPublished = new Map<string, Layer>();
  const published = manifestFiles(manifest);
  // every file of a layer not published, whichever published layer may point at it
  for (const [layer, list] of manifestFiles(raw as unknown as WorldManifest)) if (!layers.includes(layer)) for (const p of list) notPublished.set(p, layer);
  const forbidden = (rel: string): string | undefined => (rel.startsWith('.cache/') ? 'build cache' : (LOCAL_FILES[rel] ?? (notPublished.has(rel) ? `layer ${notPublished.get(rel)} not published` : undefined)));

  const files: PlannedFile[] = [];
  const seen = new Set<string>();
  for (const [layer, list] of published) {
    for (const p of list) {
      if (seen.has(p)) continue;
      seen.add(p);
      const real = await packageFile(dir, p).catch((err: Error) => {
        throw new Error(`${block}: ${err.message}`);
      });
      const type = contentTypeFor(p);
      const target = path.relative(dir, real).split(path.sep).join('/');
      const why = forbidden(p) ?? forbidden(target);
      if (why) throw new Error(`${block}: ${p}${target !== p ? ` (a link to ${target})` : ''} is referenced by the published layer ${layer} but is excluded (${why})`);
      const bytes = new Uint8Array(await readFile(real));
      files.push({ path: p, layer, sha256: sha256(bytes), size: bytes.length, type });
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : 1));

  const excluded: ExcludedFile[] = [];
  for (const p of await walk(dir)) if (!seen.has(p)) excluded.push({ path: p, reason: forbidden(p) ?? 'not referenced by the manifest' });

  const manifestBytes = json(manifest);
  let credits: Credits;
  let data: PlannedData[];
  try {
    credits = creditsOf(manifest, LAYERS.filter((l) => published.get(l)?.length));
    data = await sourceData(raw.osmFiles, credits.licences ?? [], swisstopoDir);
  } catch (err) {
    throw new Error(`${block}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (data.length) {
    const offered = data.map(({ name, sha256, size, type }) => ({ name, sha256, size, type }));
    credits = { ...credits, licences: credits.licences!.map((l) => ({ ...l, data: offered })) };
  }
  const body = {
    format: BLOCK_INDEX_FORMAT,
    version: BLOCK_INDEX_VERSION as typeof BLOCK_INDEX_VERSION,
    block,
    grid: { crs: 'EPSG:2056' as const, blockSize: BLOCK_SIZE, cellSize: CELL_SIZE, e: id.e, n: id.n },
    origin: { e0: manifest.origin.e0, n0: manifest.origin.n0 },
    coverage,
    worldFormatVersion: manifest.version,
    credits,
    manifest: { sha256: sha256(manifestBytes), size: manifestBytes.length, type: 'application/json' },
    files: Object.fromEntries(files.map((f) => [f.path, { sha256: f.sha256, size: f.size, type: f.type }])),
  };
  const date = (Number.isNaN(Date.parse(manifest.created)) ? new Date(0) : new Date(manifest.created)).toISOString().slice(0, 10).replaceAll('-', '');
  const revision = `${date}-${sha256(json(body)).slice(0, 12)}`;
  const { format, version, block: b, ...rest } = body;
  const index: BlockIndex = { format, version, block: b, revision, ...rest };
  return { block, revision, index, indexBytes: json(index), manifestBytes, files, data, excluded, manifestDiff: diff };
}

export interface PublishOptions {
  /** The folder of block folders (`data/ch`). */
  mapDir: string;
  blocks: string[];
  store: ObjectWriter;
  /** The data folder's source files the blocks were built from (`data/swisstopo`): needed for blocks with ODbL layers. */
  swisstopoDir?: string;
  layers?: readonly Layer[];
  /** Plan and compare with the store, upload nothing. */
  dryRun?: boolean;
  /** Make the new revisions active in the catalog (default true). */
  activate?: boolean;
  /** Write the place overview of the catalog's active blocks (`Catalog.places`) when they changed (default true). */
  placeOverview?: boolean;
  /** Cache-Control `public` for the immutable objects (a public bucket or web server); default `private`. */
  publicCache?: boolean;
  /** Uploads at once (default 8). */
  concurrency?: number;
  /** New files read back byte for byte after the upload (default 16, plus the index and the manifest). */
  verifySample?: number;
  now?: () => Date;
  /** Waits between two reads of the catalog (tests: at once). */
  wait?: (ms: number) => Promise<unknown>;
  log?: (line: string) => void;
}

export interface BlockResult {
  block: string;
  revision: string;
  files: number;
  bytes: number;
  /** Key of the index object (`indexes/<block>/<revision>.json`), its SHA-256 and the manifest object's SHA-256: what a host registers. */
  indexKey: string;
  indexSha256: string;
  manifestSha256: string;
  /** Objects uploaded (or, in a dry run, that would be) and their bytes. */
  uploaded: number;
  uploadedBytes: number;
  present: number;
  perLayer: Record<string, { files: number; bytes: number; new: number }>;
  /** The source files behind the ODbL layers (also in the index, `credits.licences[].data`). */
  data: { name: string; size: number; new: boolean }[];
  excluded: ExcludedFile[];
  manifestDiff: BlockPlan['manifestDiff'];
  /** The credits, terms and layer licences of the block's index. */
  credits: Credits;
  indexUploaded: boolean;
}

export interface PublishResult {
  blocks: BlockResult[];
  catalog: Catalog;
  catalogWritten: boolean;
  dryRun: boolean;
}

async function pool<T>(items: readonly T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (!Number.isInteger(n) || n < 1) throw new Error(`concurrency must be a positive whole number, not ${n}`);
  let next = 0;
  // a flag, not the error: a promise may reject with undefined
  let failed = false;
  let reason: unknown;
  const worker = async () => {
    while (next < items.length && !failed) {
      const item = items[next++]!;
      try {
        await fn(item);
      } catch (err) {
        if (!failed) (failed = true), (reason = err);
      }
    }
  };
  // in-flight work of the other workers ends before the error is passed on
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  if (failed) throw reason ?? new Error('an upload task failed without a reason');
}

function sameBytes(a: Uint8Array | undefined, b: Uint8Array): boolean {
  return !!a && a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
}

async function readCatalog(store: ObjectWriter, now: Date): Promise<{ catalog: Catalog; bytes?: Uint8Array }> {
  const bytes = await store.getBytes(CATALOG_KEY);
  if (!bytes) return { catalog: { format: CATALOG_FORMAT, version: CATALOG_VERSION, updated: now.toISOString(), blocks: {} } };
  return { catalog: checkCatalog(JSON.parse(new TextDecoder().decode(bytes))), bytes };
}

/** The waits before `catalog.json` is read again: a storage may return the version before for a moment. */
export const CATALOG_WAITS_MS: readonly number[] = [500, 1000, 2000, 4000, 8000];

/**
 * Reads the catalog back until the storage returns what was written. It is the one object that is written again under
 * the same name, so only `before` (undefined: there was none) is worth another read. Anything else is the write of
 * somebody else: an error at once, and nothing is written over it.
 */
async function verifyCatalog(store: ObjectWriter, written: Uint8Array, before: Uint8Array | undefined, wait: (ms: number) => Promise<unknown>, log: (line: string) => void): Promise<void> {
  for (let read = 0; ; read++) {
    const got = await store.getBytes(CATALOG_KEY);
    if (sameBytes(got, written)) return;
    if (got ? !before || !sameBytes(got, before) : before) {
      throw new Error(`verify failed for catalog.json: the storage returns ${got ? 'another catalog, neither the new one nor the one before; perhaps a second publish ran at the same time' : 'no catalog, but there was one before'}. Look which blocks it names, then publish again`);
    }
    const ms = CATALOG_WAITS_MS[read];
    if (ms === undefined) {
      throw new Error(`verify failed for catalog.json: after ${read + 1} reads the storage still returns ${before ? 'the version before this publish' : 'no catalog'}. The files are there: run the same command again in a few minutes`);
    }
    log(`catalog.json: the storage still returns ${before ? 'the version before' : 'none'}, reading it again in ${ms / 1000} s`);
    await wait(ms);
  }
}

/**
 * Publishes blocks: every referenced file once by its content, an index per
 * block revision, then the catalog, last, once everything it names has been
 * verified. A run that stops leaves the old catalog; running it again skips
 * what is already there.
 */
export async function publishBlocks(opts: PublishOptions): Promise<PublishResult> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? (() => new Date());
  const layers = opts.layers ?? DEFAULT_LAYERS;
  for (const l of layers) if (!LAYERS.includes(l)) throw new Error(`unknown layer ${l} (layers: ${LAYERS.join(', ')})`);
  if (!layers.includes('terrain')) throw new Error('the terrain layer must be published');
  const store = opts.store;
  const cacheControl = immutableCacheControl(!opts.publicCache);
  const concurrency = opts.concurrency ?? 8;
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error(`concurrency must be a positive whole number, not ${concurrency}`);
  const sampleSize = opts.verifySample ?? 16;
  if (!Number.isInteger(sampleSize) || sampleSize < 0) throw new Error(`verifySample must be a whole number ≥ 0, not ${sampleSize}`);
  const { catalog, bytes: oldCatalogBytes } = await readCatalog(store, now());
  const results: BlockResult[] = [];

  for (const block of opts.blocks) {
    const plan = await planBlock(opts.mapDir, block, layers, opts.swisstopoDir);
    log(`${block}: revision ${plan.revision}, ${plan.files.length} files`);
    const dir = await realpath(path.join(opts.mapDir, block));
    // one object per content: files with the same bytes share it
    const objects = new Map<string, { key: string; path: string; source: string; size: number; type: string; sha256: string }>();
    const add = (f: IndexedFile & { path: string }, root: string): void => {
      const key = fileKey(f.sha256, f.path);
      objects.set(key, { key, path: f.path, source: path.join(root, ...f.path.split('/')), size: f.size, type: f.type, sha256: f.sha256 });
    };
    for (const f of plan.files) add(f, dir);
    for (const f of plan.data) add(f, opts.swisstopoDir!);
    const manifestKey = fileKey(plan.index.manifest.sha256, 'manifest.json');
    const missing = new Set<string>();
    await pool([...objects.values()], concurrency * 2, async (o) => {
      const h = await store.head(o.key);
      if (!h || h.size !== o.size) missing.add(o.key);
    });
    const manifestHead = await store.head(manifestKey);
    const manifestNew = !manifestHead || manifestHead.size !== plan.manifestBytes.length;
    const iKey = indexKey(block, plan.revision);
    const indexHead = await store.head(iKey);
    const indexNew = !indexHead || indexHead.size !== plan.indexBytes.length;

    const perLayer: BlockResult['perLayer'] = {};
    for (const f of plan.files) {
      const l = (perLayer[f.layer] ??= { files: 0, bytes: 0, new: 0 });
      l.files++;
      l.bytes += f.size;
      if (missing.has(fileKey(f.sha256, f.path))) l.new++;
    }
    const newObjects = [...objects.values()].filter((o) => missing.has(o.key));
    const result: BlockResult = {
      block,
      revision: plan.revision,
      files: plan.files.length,
      bytes: plan.files.reduce((a, f) => a + f.size, 0),
      indexKey: iKey,
      indexSha256: sha256(plan.indexBytes),
      manifestSha256: plan.index.manifest.sha256,
      uploaded: newObjects.length + (manifestNew ? 1 : 0) + (indexNew ? 1 : 0),
      uploadedBytes: newObjects.reduce((a, o) => a + o.size, 0) + (manifestNew ? plan.manifestBytes.length : 0) + (indexNew ? plan.indexBytes.length : 0),
      present: objects.size - newObjects.length,
      perLayer,
      data: plan.data.map((f) => ({ name: f.name, size: f.size, new: missing.has(fileKey(f.sha256, f.path)) })),
      excluded: plan.excluded,
      manifestDiff: plan.manifestDiff,
      credits: plan.index.credits,
      indexUploaded: indexNew,
    };
    results.push(result);
    if (opts.dryRun) continue;

    // files, then the manifest, then the index: an index never names an object that is not there
    let done = 0;
    await pool(newObjects, concurrency, async (o) => {
      const bytes = new Uint8Array(await readFile(o.source));
      if (sha256(bytes) !== o.sha256) throw new Error(`${block}: ${o.path} changed while publishing; run again`);
      await store.put(o.key, bytes, { contentType: o.type, cacheControl });
      if (++done % 500 === 0) log(`${block}: ${done}/${newObjects.length} uploaded`);
    });
    if (manifestNew) await store.put(manifestKey, plan.manifestBytes, { contentType: 'application/json', cacheControl });

    // verify: every new object by its size, a sample and the manifest byte for byte
    await pool(newObjects, concurrency * 2, async (o) => {
      const h = await store.head(o.key);
      if (!h || h.size !== o.size) throw new Error(`${block}: verify failed for ${o.path} (${o.key}): ${h ? `${h.size} bytes, expected ${o.size}` : 'missing'}`);
    });
    // the sample is drawn from all objects of the revision, new or already there, always the same ones (by hash):
    // an object that failed this check in an earlier run is checked again, and uploaded again when it still differs
    const sample = [...objects.values()].sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1)).slice(0, sampleSize);
    for (const o of sample) {
      const got = await store.getBytes(o.key);
      if (got && sha256(got) === o.sha256) continue;
      const bytes = new Uint8Array(await readFile(o.source));
      if (sha256(bytes) !== o.sha256) throw new Error(`${block}: ${o.path} changed while publishing; run again`);
      await store.put(o.key, bytes, { contentType: o.type, cacheControl });
      const again = await store.getBytes(o.key);
      if (!again || sha256(again) !== o.sha256) throw new Error(`${block}: verify failed for ${o.path} (${o.key}): the store returns other bytes than uploaded`);
      log(`${block}: ${o.path} differed in the store and was uploaded again`);
    }
    if (!sameBytes(await store.getBytes(manifestKey), plan.manifestBytes)) throw new Error(`${block}: verify failed for the manifest`);

    if (indexNew) await store.put(iKey, plan.indexBytes, { contentType: 'application/json', cacheControl });
    if (!sameBytes(await store.getBytes(iKey), plan.indexBytes)) throw new Error(`${block}: verify failed for the index ${iKey}`);
    log(`${block}: ${result.uploaded} objects uploaded (${result.present} already there), index ${iKey} verified`);

    const entry = (catalog.blocks[block] ??= { revisions: [] });
    if (!entry.revisions.includes(plan.revision)) entry.revisions.push(plan.revision);
    if (opts.activate !== false) {
      entry.active = plan.revision;
      entry.indexSha256 = sha256(plan.indexBytes);
    }
  }

  // the place overview of the active blocks, before the catalog that names it
  if (!opts.dryRun && opts.placeOverview !== false) {
    const active = Object.fromEntries(Object.entries(catalog.blocks).flatMap(([id, b]) => (b.active ? [[id, b.active]] : [])));
    const entry = await publishPlaceOverview(store, active, { current: catalog.places, cacheControl, log });
    if (entry) catalog.places = entry;
    else delete catalog.places;
  }

  // the catalog last, and only when it changed
  const changed = JSON.stringify({ ...catalog, updated: '' }) !== (oldCatalogBytes ? JSON.stringify({ ...checkCatalog(JSON.parse(new TextDecoder().decode(oldCatalogBytes))), updated: '' }) : '');
  let catalogWritten = false;
  if (!opts.dryRun && changed) {
    catalog.updated = now().toISOString();
    const bytes = json(catalog);
    await store.put(CATALOG_KEY, bytes, { contentType: 'application/json', cacheControl: 'no-cache' });
    await verifyCatalog(store, bytes, oldCatalogBytes, opts.wait ?? sleep, log);
    catalogWritten = true;
    log(`catalog.json written (${Object.keys(catalog.blocks).length} blocks)`);
  }
  return { blocks: results, catalog, catalogWritten, dryRun: !!opts.dryRun };
}

export interface PlaceOverviewOptions {
  /** The overview the catalog names now: kept as it is when it was made from the same revisions. */
  current?: IndexedFile;
  /** Cache-Control of the object (default immutable, `private`). */
  cacheControl?: string;
  log?: (line: string) => void;
}

/**
 * Writes the place overview of these block revisions (`active`: revision by block id) to the store, made from their
 * published place indexes (read from the store, so blocks published from another machine count too), and returns the
 * entry for `Catalog.places`; undefined when no block has a place index (`current` when none could be read). Nothing is read or written when `current`
 * was made from the same revisions. A block without a map layer, or whose place index cannot be read, is left out.
 */
export async function publishPlaceOverview(store: Pick<ObjectWriter, 'head' | 'put' | 'getBytes'>, active: Record<string, string>, opts: PlaceOverviewOptions = {}): Promise<IndexedFile | undefined> {
  const log = opts.log ?? (() => {});
  const readJson = async (key: string): Promise<unknown> => {
    const bytes = await store.getBytes(key);
    if (!bytes) throw new Error(`place overview: ${key} is missing in the store`);
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  };
  if (opts.current) {
    const old = (await store.getBytes(fileKey(opts.current.sha256, PLACE_OVERVIEW_PATH))) ?? undefined;
    const made = old && sha256(old) === opts.current.sha256 ? (JSON.parse(new TextDecoder().decode(old)) as Partial<PlaceOverview>).blocks : undefined;
    if (made && sameRevisions(made, active)) return opts.current;
  }
  const parts: PlaceOverviewPart[] = [];
  // the revisions the overview counts as made from: those read, and those without places; never one whose read failed
  const madeFrom: Record<string, string> = {};
  // the credits of the blocks read, and the licences of those whose map layer, and so its places, is share-alike: the overview is then too
  const attributions = new Set<string>();
  const licences = new Map<string, { licence: string; url: string }>();
  for (const [block, revision] of Object.entries(active).sort(([a], [b]) => (a < b ? -1 : 1))) {
    // a block whose index or places cannot be read is left out of the overview, never a reason to stop publishing; it is
    // not counted as made from, so the next run reads it again
    let places: PlacesFile | undefined;
    let origin: { e0: number; n0: number };
    let placesPath: string | undefined;
    let credits: { attribution: string; licences: LayerLicence[] };
    try {
      const index = checkBlockIndex(await readJson(indexKey(block, revision)));
      origin = index.origin;
      credits = checkCredits(index.credits);
      const manifest = (await readJson(fileKey(index.manifest.sha256, 'manifest.json'))) as Partial<WorldManifest>;
      placesPath = manifest.map?.places;
      const entry = placesPath ? index.files[placesPath] : undefined;
      if (!placesPath || !entry) {
        madeFrom[block] = revision;
        continue;
      }
      // unreadable or not JSON: reported below as not a places file
      places = (await readJson(fileKey(entry.sha256, placesPath)).catch(() => undefined)) as PlacesFile | undefined;
    } catch (err) {
      // our own reasons in full; a store error by its name only (its message can carry a key id)
      const why = err instanceof Error ? (err.message.startsWith('place overview:') ? err.message.slice('place overview: '.length) : err.name) : 'error';
      log(`place overview: ${block}/${revision} could not be read (${why}); block left out`);
      continue;
    }
    if (!places || !isFormat(places.format, PLACES_FORMAT) || !Array.isArray(places.places)) {
      log(`place overview: ${block}/${revision}: ${placesPath} is not a places file; block left out`);
      continue;
    }
    madeFrom[block] = revision;
    parts.push({ block, revision, places, origin });
    attributions.add(credits.attribution);
    for (const l of credits.licences) if (l.layers.includes('map')) licences.set(l.licence, { licence: l.licence, url: l.url });
  }
  // no block read (the store failing, not a map without places): the overview named now stays
  if (!parts.length) return Object.keys(madeFrom).length < Object.keys(active).length ? opts.current : undefined;
  const attribution = mergeAttributions([...attributions]);
  const overview: PlaceOverview = { ...buildPlaceOverview(parts), blocks: madeFrom, ...(licences.size ? { attribution, licences: [...licences.values()] } : {}) };
  const bytes = json(overview);
  const file: IndexedFile = { sha256: sha256(bytes), size: bytes.length, type: 'application/json' };
  const key = fileKey(file.sha256, PLACE_OVERVIEW_PATH);
  const head = await store.head(key);
  if (!head || head.size !== file.size) await store.put(key, bytes, { contentType: file.type, cacheControl: opts.cacheControl ?? immutableCacheControl(true) });
  if (!sameBytes(await store.getBytes(key), bytes)) throw new Error(`verify failed for the place overview ${key}`);
  log(`place overview: ${overview.places.length} places of ${parts.length} blocks, ${(file.size / 1024).toFixed(0)} KB (${key})`);
  return file;
}

/** The credits of a published index as the place overview needs them; throws when they are malformed. An index without `licences` has none. */
function checkCredits(c: unknown): { attribution: string; licences: LayerLicence[] } {
  const licences = isObject(c) ? (c.licences === undefined ? [] : c.licences) : undefined;
  const isLicence = (l: unknown): boolean => isObject(l) && typeof l.licence === 'string' && typeof l.url === 'string' && Array.isArray(l.layers) && l.layers.every((x) => typeof x === 'string');
  if (!isObject(c) || typeof c.attribution !== 'string' || !Array.isArray(licences) || !licences.every(isLicence)) throw new Error('place overview: its credits are malformed');
  return { attribution: c.attribution, licences: licences as LayerLicence[] };
}

function sameRevisions(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}
