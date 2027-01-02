/**
 * Streams a world package (tools/map/world): terrain tiles of a quadtree,
 * chosen by screen-space error (tiles.ts), building, far-building and road
 * tiles by distance. Each frame `update`:
 *
 * 1. chooses the terrain tiles to draw and to load, and the layer tiles;
 * 2. starts loads (at most `maxLoads` at once, most urgent first); a load
 *    fetches the GLB and parses it, the JPEG decoded off the main thread
 *    (GLTFLoader's ImageBitmapLoader);
 * 3. uploads a few parsed tiles' textures to the GPU (`uploadsPerFrame`),
 *    so no frame takes them all at once;
 * 4. shows the chosen tiles (a tile stands in for its children until all of
 *    them are ready: no holes) and unloads the least recently used ones over
 *    the memory budget, disposing their GPU resources.
 *
 * Collision: the terrain is a height field of the finest ready tile under a
 * point (no triangle BVH); buildings are collision parts of about 250 m,
 * their BVH built when the walker or the car first comes near.
 *
 * Road tunnels (packages with tunnels, tunnels.ts): the portals are
 * loaded at start, the tubes with the centreline tiles; the terrain
 * materials open the hill at the portals near the camera.
 *
 * Three looks of the ground (`setLook`): the game look (the default): the
 * terrain shaded from the package's land cover (ground-material.ts), with
 * trees near the camera (trees.ts); or the aerial imagery as a reference, in
 * the low or the high set. In the game look the land-cover files of the
 * wanted terrain tiles are loaded too.
 *
 * Packages of format version 2 keep the imagery apart from the terrain: a
 * terrain tile is its heights (the mesh is made here), and in an imagery look
 * each shown tile gets the image of the nearest tile at or above it that has
 * one in the set (tiles.ts `imageryOwner`), loaded as a JPEG of its own and
 * shared on the GPU by every tile under it (a part of it, by the texture's
 * offset and scale); while a finer image loads, the coarser one stands in.
 * Switching the look never reloads the terrain. Version 1 packages (terrain
 * GLBs with their image inside) have one imagery set: in the game look their
 * tiles are loaded without the image (not decoded, no GPU memory), and a tile
 * without its image needed for the imagery again is loaded once more in the
 * background and swapped in when ready, showing the game look meanwhile.
 *
 * Tile sources are pluggable (`TileSource`); a `fallback` source is asked
 * for files the package does not have and may add terrain tiles beyond the
 * package's area. That is the hook for streaming swisstopo data beyond the
 * downloaded area later; this version has no such source.
 */
import { AirportFences } from './airport-fences.ts';
import { isPitch } from './mapped-pitches.ts';
import { AirportGround } from './airport-ground.ts';
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  SRGBColorSpace,
  Texture as ThreeTexture,
  Vector2,
  Vector3,
  type Camera,
  type DataTexture,
  type Material,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Vec2 } from '../../tools/house/types.ts';
import type { RoadLinesFile, RoadSurface } from '../../tools/map/types.ts';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import type { LocalFrame } from '../../tools/lib/tmerc.ts';
import { tileFile } from '../../tools/map/world/quadtree.ts';
import { clearanceAt, decodeGround, groundShare, hardGroundOf, type GroundTile } from '../../tools/map/world/ground-format.ts';
import type { PlacesFile } from '../../tools/map/world/nav-format.ts';
import type { BuildingTileExtras, WorldManifest, WorldTerrainTile } from '../../tools/map/world/types.ts';
import { TILE_FLAG_GROUND, TILE_FLAG_NO_IMAGERY, TILE_FLAG_ROADS_FITTED, WORLD_FORMAT } from '../../tools/map/world/types.ts';
import { decodeTerrain, terrainIndices, terrainPositions, terrainUvs, shortSkirtPosts, thinPostsSteps, thinTerrainIndices, type ThinPosts } from '../../tools/map/world/terrain-format.ts';
import { BOX_STRIDE, boxCentre, buildingBoxes, buildingHull, buildingPlan, FAR_BOX_TRIANGLES, farBoxCentres, insideBuilding, insideConvex, nearestFarBox, rayBox, rayBuilding, type TileBuilding } from './building-plans.ts';
import { GROUND_ATTRIBUTES, groundFacades, TOPS_ATTRIBUTE } from './facade-ground.ts';
import { FootShade, type FootSource, type Strips, TileFeet } from './foot-shade.ts';
import { DepthFirst } from './depth-first.ts';
import { createFacadeMaterials, prepareFacadeGeometry, WALL_DEPTH, type FacadeMaterials } from './facade-material.ts';
import { stripGlbImages } from './glb.ts';
import { GroundLook, gridNormals, groundTextures, setPostHeights, type GroundTextures } from './ground-material.ts';
import { Vines, VINES_BY_QUALITY, type VineSource, type VineTile } from './vines.ts';
import { inSwitzerland } from './in-switzerland.ts';
import { ImpostorLayer } from './tree-impostors.ts';
import { bareGround, Grass, GRASS_BY_QUALITY, type GrassGround, type GrassSource, PATCHES_KEPT } from './grass.ts';
import type { ObstacleRules } from './obstacles.ts';
import { LIGHT_REACH, SPILL_REACH, StreetLights, type PlacedLamp, type TileSpill } from './street-lights.ts';
import { townLightsOn, windowSpill } from './town-lights.ts';
import { STREET_REACH, crossingsNear, StreetLife, type Crossing, type StreetGround, type StreetSource } from './street-life.ts';
import { SpeedTableLayer, SpeedTables } from './speed-tables.ts';
import { readStreetObjects, StreetObjects } from './street-objects.ts';
import type { TreeSeason } from './settings.ts';
import { PICTURE_BUDGETS, PLANT_MARGIN, TREE_BUDGETS, TreeLayer, type TreeBudget, TrunkCollision, type Box2, type CellRequest, type GroundPiece, type PickedTree, type PlacedTree, type TreeEdits, type TreeSource, type TreeView } from './trees.ts';
import { Collider, type CollisionWorld } from './collider.ts';
import { createWallMaterial, type WallMaterial } from './wall-material.ts';
import { cutWalls, type GoneWalls } from './gone-walls.ts';
import { isBarrier, WallBarriers, wallExtras } from './walls.ts';
import { mirroredOf, type WaterWorld } from './water-mirror.ts';
import { createBarrierMaterial, type BarrierMaterial } from './barrier-material.ts';
import type { WallExtras } from '../../tools/map/world/walls-format.ts';
import type { ExtraObjects } from './extra-objects.ts';
import { type FoundGround, LandmarkLayer, type Landmark, type LandmarkSource } from './landmark-layer.ts';
import { highest } from './teleport.ts';
import { groundReach, shareUnder, type BuildingUnder, type ObjectGround } from './buildings-under.ts';
import { matchReplaced, type BuildingBox } from './landmarks.ts';
import { leafPhotos } from './leafy-trees.ts';
import { takeTreePictures, type TreePictures } from './tree-pictures.ts';
import type { Graphics } from './lighting.ts';
import { detailLevel, LOWEST_VIEW, type Quality } from './graphics.ts';
import { BusyGate, failureOf, failureOfResponse, LoadError, type LoadFailureReason } from './load-failure.ts';
import { packageUrl } from './manifest.ts';
import { matchObjects, matchTolerance } from './removals.ts';
import { RIM, snowOn, snowRims } from './snow-cover.ts';
import { bridgeMesh, pathBridgeMeshes } from './bridge-mesh.ts';
import type { Bridge } from './bridge.ts';
import type { PlacedCrossing } from './road-crossings.ts';
import { RibbonDesign, updateRibbon } from './road-ribbon.ts';
import { createRoadMaterials, prepareRoadMesh, showPathSides } from './road-material.ts';
import { checkRoadLines, RoadNetwork, type Extent, type GroundHeights } from './roadnet.ts';
import { insideRing, islandPosts, Islands, type IslandPosts, type Ring } from './roundabouts.ts';
import { checkRails, RailNet } from './rail-paths.ts';
import { OverheadLines, type LineSource } from './overhead-lines.ts';
import { BALLAST_HALF, RailTracks } from './rail-tracks.ts';
import { Trains } from './trains.ts';
import type { TerrainCut } from './terrain-cut.ts';
import { checkTunnels, PORTAL_BLOCK_REACH, Tunnels } from './tunnels.ts';
import { blockFileArea } from './block-stitch.ts';
import type { TunnelsFile } from '../../tools/map/tunnels.ts';
import type { Garage } from './garage.ts';
import { Garages } from './garages.ts';
import type { RailsFile } from '../../tools/map/world/rails-format.ts';
import type { BuildingStyle, DriveRoads, GroundLookId, Scenery } from './scenery.ts';
import { boxDistance, boxDistanceXz, imageryOwner, layerTiles, nearestDistance, nearestDistanceXz, planUnload, selectLayer, selectTerrain, terrainPositionBytes, textureBytes, TileTree, type Box3Like, type LayerTile, type Point3Like, type Resident, type TileNode } from './tiles.ts';
import { FINISHED_VIEW, neededForView, type ViewItem } from './finished-view.ts';
import { followViews, type StreamView, type WorldView } from './stream-view.ts';
import type { CompositeWorld } from './world.ts';
import { isFormat } from '../../tools/lib/format-id.ts';
import { t } from './locale.ts';
import { still } from './still.ts';

// ------------------------------------------------------------------ sources

/** Where tile files come from. */
export interface TileSource {
  /**
   * The bytes of a package file (package-relative path, never a URL), or undefined when the source does not have it.
   * `fresh` asks for the current copy, not a cached one (the manifest). A failure that is a `LoadError` (load-failure.ts)
   * tells the engine why: what the player reads and when the file is asked for again depend on it.
   */
  fetch(file: string, signal?: AbortSignal, opts?: FetchOptions): Promise<ArrayBuffer | undefined>;
  /** Credits the source's data must be shown with, when it knows them (a published map's index): the engine shows the text and a link to each terms page. */
  readonly credits?: SourceCredits;
  /**
   * A world that grows while playing (a published map whose neighbouring blocks join, published-world.ts): the engine
   * tells it where the player is (LV95, every half second or so) ... `within`: only what is this near, m, for now: the
   * player waits for the place itself, and nothing else should take the connection.
   */
  near?(e: number, n: number, within?: number): void;
  /** ... and hears the grown manifest (same frame, more tiles) each time; returns the way to stop listening. */
  watch?(listener: (manifest: WorldManifest) => void): () => void;
  /** The id of the nearest block within `within` m of (e, n) (LV95) that is being opened: the player is told that it is on its way. */
  joining?(e: number, n: number, within: number): string | undefined;
  /** The player asks for failed files again, or the browser is back online: a source that leaves a busy server alone lets one request through. */
  retry?(): void;
  /** Whether the world has or can grow to (e, n) (LV95): a teleport there waits for it to load. */
  reaches?(e: number, n: number): boolean;
  /**
   * Places beyond the area loaded now, to search for (a published map's place overview), in the world frame; the
   * engine searches them with the loaded area's own index. Undefined when there are none.
   */
  overviewPlaces?(signal?: AbortSignal): Promise<PlacesFile | undefined>;
  /** How far the block at (e, n) (LV95) is opened, 0…1 (1: its files can be read): a part of the loading screen's progress after a jump there. */
  openShare?(e: number, n: number): number;
  /** The areas loaded now (LV95 rectangles, a published map's open blocks): the map draws its country outline elsewhere. */
  loadedAreas?(): { minE: number; minN: number; maxE: number; maxN: number }[];
  /** The revisions of the blocks that are open now (a published map), by their ids: a saved picture remembers those that it shows. */
  readonly revisions?: Readonly<Record<string, { revision: string }>>;
}

export interface SourceCredits {
  /** The text to show with the map, e.g. "© swisstopo". */
  attribution: string;
  /** Pages with the terms of use of the data (http or https). */
  terms?: readonly string[];
}

export interface FetchOptions {
  /** Do not use a cached copy. */
  fresh?: boolean;
}

/** The JSON of a package file; throws when the source does not have it. */
export async function readJson(source: TileSource, file: string, opts?: FetchOptions): Promise<unknown> {
  const json = await readOptionalJson(source, file, opts);
  if (json === undefined) throw new Error(`${file}: missing`);
  return json;
}

/** The JSON of a package file, or undefined when the source does not have it. */
export async function readOptionalJson(source: TileSource, file: string, opts?: FetchOptions): Promise<unknown> {
  const buf = await source.fetch(file, undefined, opts);
  return buf ? (JSON.parse(new TextDecoder().decode(buf)) as unknown) : undefined;
}

/**
 * A source for what the package lacks: tiles beyond its area or never built.
 * Not implemented in this version (see the file comment).
 */
export interface TileFallback extends TileSource {
  /** Terrain tiles it can supply beyond the manifest's, as manifest tuples (asked once at start). */
  terrainTiles?(manifest: WorldManifest): WorldTerrainTile[];
}

/** The package served over HTTP at `baseUrl`. */
export class PackageSource implements TileSource {
  private readonly baseUrl: string;
  private readonly gate = new BusyGate();
  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }
  retry(): void {
    this.gate.retry();
  }
  async fetch(file: string, signal?: AbortSignal, opts?: FetchOptions): Promise<ArrayBuffer | undefined> {
    const init: RequestInit = {};
    if (signal) init.signal = signal;
    if (opts?.fresh) init.cache = 'no-store';
    return this.gate.run(file, signal, () => false, async () => {
      const res = await fetch(packageUrl(this.baseUrl, file), init);
      if (res.status === 404) return undefined;
      if (!res.ok) throw new LoadError(`${file}: HTTP ${res.status}`, failureOfResponse(res));
      return res.arrayBuffer();
    });
  }
}

/** Asks `primary` first, then `fallback`. */
export function chainSources(primary: TileSource, fallback?: TileSource): TileSource {
  if (!fallback) return primary;
  return { fetch: async (file, signal, opts) => (await primary.fetch(file, signal, opts)) ?? fallback.fetch(file, signal, opts) };
}

// ------------------------------------------------------------------ budgets

/** Terrain roots farther than this are left out, m: beyond the fog (a national base has hundreds of roots). */
const TERRAIN_HORIZON = 45000;

export interface StreamBudget {
  /** Screen pixels one image pixel may cover before a terrain tile is refined. */
  tau: number;
  /** GPU memory for terrain textures and geometry, bytes (the error threshold rises to stay within it). */
  terrainBytes: number;
  /** Detailed buildings within this distance, m. */
  buildingRadius: number;
  /** Far-building boxes within this distance, m. */
  farRadius: number;
  /** Road meshes within this distance, m (the terrain under them is kept at the levels fitted to the roads). */
  roadRadius: number;
  /** Loads at once. */
  maxLoads: number;
  /** Tile uploads (texture to the GPU) per frame. */
  uploadsPerFrame: number;
  /** Terrain beyond this horizontal distance is left out, m (the fog hides the edge). */
  horizon: number;
}

/** Budgets per graphics quality (desktop GPU of about 8 GB at high; WebXR uses low). */
export const STREAM_BUDGETS: Record<Quality, StreamBudget> = {
  lowest: { tau: 8, terrainBytes: 400e6, buildingRadius: 700, farRadius: 3000, roadRadius: 400, maxLoads: 3, uploadsPerFrame: 1, horizon: LOWEST_VIEW },
  low: { tau: 3, terrainBytes: 600e6, buildingRadius: 1200, farRadius: 6000, roadRadius: 800, maxLoads: 4, uploadsPerFrame: 1, horizon: TERRAIN_HORIZON },
  medium: { tau: 2, terrainBytes: 900e6, buildingRadius: 2000, farRadius: 10000, roadRadius: 1200, maxLoads: 6, uploadsPerFrame: 1, horizon: TERRAIN_HORIZON },
  high: { tau: 1.5, terrainBytes: 1200e6, buildingRadius: 2500, farRadius: 14000, roadRadius: 1500, maxLoads: 6, uploadsPerFrame: 2, horizon: TERRAIN_HORIZON },
};

/** Road centrelines (for driving and the nearest road) within this distance of the player, m. */
const LINES_RADIUS = 1500;
/** Files of road lines kept for the road tool (`roadLinesAt`), and of land cover for the course of a race (`hardGroundFileAt`). */
const LINE_FILES_KEPT = 12;
const GROUND_FILES_KEPT = 4;
/** Terrain tiles whose heights are kept for `readGround`. */
const GROUND_READS_KEPT = 12;
/** The land cover says where hard ground is only in tiles with pixels up to this, m: a coarser one makes a road wider than it is. */
const HARD_GROUND_PIXEL = 4;
const HYSTERESIS = 1.2;
/** Side of the squares whose trees are planted again when a placed one in them changes, m. */
const PLACED_SQUARE = 50;
/** Fitted terrain levels start here (posts of 8 m and finer): roads are drawn only over them. */
const ROADS_FITTED_LEVEL_DEFAULT = 3;

// ------------------------------------------------------------------ manifest

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const isWorldManifest = (v: unknown): boolean => isObject(v) && isFormat(v.format, WORLD_FORMAT);

/** The projection of a world with its own frame (outside Switzerland); undefined where the coordinates are LV95. */
export const projectionOf = (m: WorldManifest): LocalFrame | undefined => (m.crs?.horizontal === 'local' ? m.crs.projection : undefined);

export function checkWorld(manifest: unknown): WorldManifest {
  if (!isObject(manifest) || !isFormat(manifest.format, WORLD_FORMAT)) throw new Error('world: not a world manifest');
  if (manifest.version !== 1 && manifest.version !== 2) throw new Error(`world: unsupported version ${String(manifest.version)}`);
  const m = manifest as unknown as WorldManifest;
  if (!isObject(m.origin) || !isObject(m.grid) || !Array.isArray(m.levels) || !isObject(m.terrain) || !Array.isArray(m.terrain.tiles)) throw new Error('world: "origin", "grid", "levels" or "terrain" is missing');
  if (!m.terrain.tiles.some((t) => t[0] === 0)) throw new Error('world: no root terrain tile is built yet');
  for (const pattern of [m.terrain.files, m.imagery?.files.replace('{set}', 'low'), m.buildings?.files, m.buildingsFar?.files, m.roads?.files, m.roadLines?.files, m.objects?.files, m.walls?.files]) if (pattern) packageUrl('/', tileFile(pattern, { level: 0, x: 0, y: 0 }));
  return m;
}

// ------------------------------------------------------------------ loaded items

type ItemKind = 'terrain' | 'imagery' | 'buildings' | 'far' | 'roads' | 'walls' | 'lines' | 'objects' | 'ground';

export type { GroundLookId };

/** Colour of a terrain tile loaded without its image until its land cover is there (sRGB). */
const NO_IMAGE_COLOUR = 0x7d8466;
/** Terrain roots farther than this are not loaded, m: the haze hides them (a national base has hundreds of 16 km roots). */
/** A load that failed before its bytes arrived (network, storage) is tried again after this, doubling up to `RETRY_MAX_MS`, ms. */
const RETRY_FIRST_MS = 2000;
const RETRY_MAX_MS = 30000;
/** A file that was missing or broken this many times in a row is given up: nothing waits for it any more, and it is asked for only now and then. */
const LOST_TRIES = 3;
const LOST_RETRY_MS = 300000;
/** Failures longer ago than this say nothing about the connection now, ms (longer than the longest wait between two tries). */
const TROUBLE_MS = 60000;
/** The tunnels' meshes are built for about this long per frame, ms. */
const TUNNEL_BUILD_MS = 3;
/** Nobody placed any. */
const NO_LAMPS: readonly PlacedLamp[] = [];
/** While a screen covers the game, this long per frame for each kind of thing made here (uploads, trees, grass, vines, tunnels), ms: nobody sees the slower frames. */
const COVERED_BUDGET_MS = 10;
/**
 * The doors and windows of the buildings this near are put on the real ground, m. The finest terrain there is loaded for
 * it, whatever level is drawn, so they do not move when finer ground is drawn; farther away they are too small to see
 * (at most this many metres on a pixel: facade-material.ts, `detail`).
 */
const OPENINGS_REACH = 250;
const OPENINGS_PIXEL = 0.32;
/** That shares this much of a frame, ms. */
const OPENINGS_MS = 0.5;
/** As long can the shade at the foot of buildings take, a few times each second, ms. */
const FEET_MS = 1.5;
/** Then what the picture near the player does not need is loaded after all that it needs (added to the priority). */
const LATER = 1e5;
/**
 * Who flies while somebody else drives: their tiles are as urgent as if they were twice as far away, and this much later.
 * So the ground, the roads and the houses near the driver come first, then what is near the flyer, and their far view last.
 */
const FLYER = { times: 2, later: 1500 } as const;
/** Road centreline tiles within this of a point must be loaded before a vehicle may drive there, m. */
const DRIVE_LINES_REACH = 100;
/** So must the tiles of the walls this near: every racer meets the same ones, m. */
const DRIVE_WALLS_REACH = 60;
/** … and for the buildings this near, on whose roofs it can land, m. */
const DRIVE_BUILDINGS_REACH = 40;
/** In a race a vehicle waits until it is known whether the short bridges of paths so near to it are low, and so much further ahead that is asked, m. Asked again after so many metres. */
const LOW_PATHS = { near: 60, ahead: 250, again: 20 };
/** The walls are drawn as far as the roads, but no farther than this, m: beyond, they are a pixel high. */
const WALLS_RADIUS = 800;
/**
 * In a realistic race, so must the mapped street objects there, and the tunnels and rails, where no car is parked, but a
 * vehicle waits for them no longer than this, ms: then it drives on without them, and the run is not one on the map's
 * build (`objectsKnownAt`).
 */
const OBJECTS_WAIT_MS = 10000;
/** Object tiles are loaded this much farther than the centrelines, m: beside every road that is loaded it is known what is mapped (street-objects.ts). */
const OBJECTS_MARGIN = 100;
/** At most this many object files on their way at once, beside the other loads: a slow one holds nothing up. */
const OBJECT_LOADS = 2;
/** In a race, so must the land cover within this (it says where squares and car parks are, and places the parked cars and lamps of a realistic one), m; it is loaded from farther. */
const DRIVE_COVER_REACH = 100;
const COVER_LOAD_REACH = 400;

/** Whether two boxes come within `reach` m of each other in plan. */
const boxesMeet = (a: Box3Like, b: Box3Like, reach: number): boolean => a.minX - reach <= b.maxX && a.maxX + reach >= b.minX && a.minZ - reach <= b.maxZ && a.maxZ + reach >= b.minZ;

/** The failed loads of a file since it last arrived. */
interface FileTrouble {
  /** In a row. */
  tries: number;
  /** The last of them that were network errors, in a row; and that were a missing or broken file. */
  network: number;
  lost: number;
  reason: LoadFailureReason;
  /** The last one, performance.now() ms. */
  at: number;
}

/** Once its files are there, the trees and the grass around one of several people get this long, ms. */
const PLANT_MS = 1200;

/** What a vehicle waits for (`drivableAt`). */
export interface DriveData {
  ok: boolean;
  /** A file it waits for could not be loaded and is tried again later; else it is on its way. */
  failed: boolean;
  /** Network errors in a row of the files it waits for (the most of one file), and why the last try of one failed. */
  networkErrors: number;
  reason: LoadFailureReason | undefined;
  /** Terrain, road and (in a realistic race) land cover files here that are missing or broken for good: the vehicle drives without them. */
  lost: string[];
}

/** A wall or barrier of the map that is loaded; `whole`: what it was before a part was cut out. */
interface MapWall {
  extras: WallExtras;
  mesh: Mesh;
  whole?: { extras: WallExtras; geometry: BufferGeometry };
}

interface Item {
  key: string;
  kind: ItemKind;
  id: string;
  file: string;
  box: Box3Like;
  state: 'loading' | 'parsed' | 'ready' | 'failed' | 'missing';
  /** Failed: when it may be loaded again (performance.now() ms; Infinity: its bytes arrived but could not be read, never). */
  retryAt?: number;
  object?: Object3D;
  textures: Texture[];
  /** Ground: the same textures by what they show. */
  look?: GroundTextures;
  bytes: number;
  lastUsed: number;
  priority: number;
  abort?: AbortController;
  /** Terrain: the height field (positions of the posts). */
  heights?: HeightField;
  /** Terrain: the posts on the islands of roundabouts. */
  islands?: Map<Ring, IslandPosts>;
  /** Terrain of a version 2 package: its mesh, the posts it always needs (`shortSkirtPosts`), which it can do without (made when first asked for), and what it is drawn with now (`thinLevel`, and whether roads lie on it). */
  thin?: { mesh: Mesh; keep: number[]; posts?: ThinPosts; steps?: ReturnType<typeof thinPostsSteps>; level: number; roads: boolean };
  /** Walls: the meshes that this version knows. */
  barriers?: MapWall[];
  /** Buildings: count shown. */
  count?: number;
  /** Buildings: whether the walls carry facade attributes (absent in older tiles). */
  facades?: boolean;
  /** Buildings: which of them have the ground beside their facades (`groundFacades`), 1 each. */
  grounded?: Uint8Array;
  /** Buildings: the lower edges of their walls as they are drawn now, once asked for, and the shade beside them (foot-shade.ts). */
  feet?: TileFeet;
  /** Buildings: what their windows light on the ground at night, once worked out. */
  spill?: TileSpill;
  /** Terrain came in near it since: to be worked out again (until then the light stays as it is). */
  spillStale?: boolean;
  /** Far: the hide mask uniform. */
  hide?: { value: number[] };
  lines?: RoadLinesFile;
  /** Objects: the street objects of the tile. */
  objects?: MapObject[];
  /** Objects: the package names the file, but it is not there or cannot be read: the tile counts as empty. */
  flawed?: boolean;
  bridge?: { data: Bridge; detail: boolean; meshes: Mesh[]; paths: boolean };
  /** Terrain: its own (unlit) materials, also disposed when it goes (the overlay may show a photo copy). */
  materials?: Material[];
  /** Terrain: whether it was loaded with its aerial image. */
  hasImage?: boolean;
  /** Terrain: the game look's material while it is shown with it. */
  game?: Material;
  /** Ground: the decoded land cover. */
  ground?: GroundTile;
  /** Terrain of a version 2 package: the key of the imagery item it shows ('' none), and the texture sharing that item's image. */
  image?: string;
  shown?: ThreeTexture;
  /** Buildings: the tile's buildings and its two meshes. */
  extras?: BuildingTileExtras;
  walls?: Mesh;
  roofs?: Mesh;
  /** The roofs have their distances to the edges for the snow, or cannot have them. */
  rims?: boolean;
  /** Buildings: each building's box (`BOX_STRIDE` values), measured on the untouched triangles. */
  boxes?: Float32Array;
  /** Buildings and far boxes: the triangles as loaded, kept once something was hidden in the tile, so a restored object comes back. */
  base?: (ArrayLike<number> & { slice(): ArrayLike<number> })[];
  /** Buildings: those that a landmark stands for are not drawn, but they stay solid: the triangles with them (the same corners, an own index), and which are left out now. */
  solid?: { walls?: BufferGeometry; roofs?: BufferGeometry };
  leftOut?: string;
  /** Buildings: which of them each landmark near the tile stands for (`matchReplaced`), by its list. */
  landmarks?: WeakMap<readonly BuildingBox[], number[]>;
  /** Buildings: those that an object of the player's own stands on, by the place that it covers. */
  under?: WeakMap<ObjectGround, readonly { j: number; share: number }[]>;
  /** Buildings: those that are not there at all, removed ones and those under the player's house (indices into `extras.buildings`). */
  gone?: ReadonlySet<number>;
  /** Buildings: the buildings hidden as removed (indices into `extras.buildings`). */
  removed?: Set<number>;
  /** Far: the centre of each box's top in plan. */
  farCentres?: Float32Array;
}

/** A building removed by the player (removals.ts), in the world frame: its id in the tile data if known, its plan's centre and extent. */
export interface HiddenBuilding {
  /** The removal record's id. */
  key: string;
  ref?: string;
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Those of the buildings that can be in a tile. */
const near = <T extends { x: number; z: number }>(box: Box3Like, list: readonly T[]): T[] => list.filter((h) => nearBox(box, h.x, h.z, REMOVAL_MARGIN));

/** A building of a loaded tile found by a ray or a point. */
export interface PickedBuilding {
  tile: string;
  index: number;
  /** Its id in the tile data. */
  ref: string;
  /** From the ray's origin, m (0 for a point). */
  distance: number;
  /** Its box (world frame) and its plan's convex outline [x, z]. */
  min: Vector3;
  max: Vector3;
  hull: Vec2[];
}

/** Removed buildings this far outside a tile are still matched against it, m. */
const REMOVAL_MARGIN = 60;
/** A building belongs to the tile of its middle, and can go this far beyond it, m: a tile this near that is not loaded can have one that counts. */
const BUILDING_REACH = 300;
/** The 3D trees' cells: this many along each side of a finest terrain tile. */
const LEAF_CELLS = 2;

const groundKey = (id: string) => `ground:${id}`;
const imageryKey = (set: 'low' | 'high', id: string) => `imagery:${set}:${id}`;

/** Gunzips bytes in the browser. */
/** A place in a tile, 0–1 from its north-west corner. */
interface CoverPlace {
  node: TileNode;
  u: number;
  v: number;
}

const hardGroundIn = (ground: GroundTile, { node, u, v }: CoverPlace): RoadSurface | undefined => ((node.box.maxX - node.box.minX) / ground.size > HARD_GROUND_PIXEL ? undefined : hardGroundOf(ground, u, v));

/** What `read` gives for a file, kept for the last `most` files; not when it failed: the next one who asks reads again. */
function kept<T>(files: Map<string, Promise<T>>, file: string, most: number, read: () => Promise<T>): Promise<T> {
  const known = files.get(file);
  if (known) return known;
  const reading = read();
  files.set(file, reading);
  reading.catch(() => files.delete(file));
  for (const old of [...files.keys()].slice(0, -most)) files.delete(old);
  return reading;
}

/** The ground of one file, read for places (`readGround`): its heights, or until when it counts as lost. */
interface GroundRead {
  heights?: HeightField;
  lostUntil?: number;
  /** Lost only because the server refused it. */
  refused?: boolean;
  /** How many wait for it. */
  users: number;
  reading: Promise<HeightField | 'refused' | undefined>;
  abort: AbortController;
}

/** The heights of a terrain tile as its file has them, also while the islands of roundabouts in it are level. */
function ownHeights({ heights: g, islands }: Item): HeightField | undefined {
  if (!g || !islands) return g;
  const own = g.heights.slice();
  for (const p of islands.values()) p.posts.forEach((k, i) => (own[k] = p.own[i]!));
  return new HeightField(g.x0, g.z0, g.dx, g.dz, g.n, own);
}

/** Waits, or rejects as soon as `signal` ends it. */
const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });

const gunzip = async (buf: ArrayBuffer): Promise<Uint8Array> => new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

/** The texture coordinates and triangles of version 2 terrain tiles, shared by every tile of a post count (one GPU buffer each). */
const sharedTerrain = new Map<number, { uv: BufferAttribute; index: BufferAttribute }>();
/** The ground is drawn with fewer triangles where that is off by less than this on the screen, px. */
const THIN_PX = 0.3;
/** The errors allowed are this times a power of two, m; close by it is half of it, whatever that is on the screen. */
const THIN_FROM = 0.02;
/** Under roads, which lie on the ground, it rises by no more than this, m. */
const THIN_ROAD = 0.02;
/** A tile that was just loaded has all its triangles. */
const THIN_NEW = -2;
/** So long a frame looks through the triangles of a new tile, ms. */
const THIN_MS = 1.5;
/** Which error a terrain tile is drawn with where `allowed` m do not show: the power of two of `THIN_FROM`, from -1 (as near as can be) on. */
export const thinLevel = (allowed: number, now: number): number => {
  const level = (e: number) => Math.max(-1, Math.min(8, Math.floor(Math.log2(e / THIN_FROM))));
  const l = level(allowed);
  // coarser only once well beyond the step, so a camera at its edge does not go back and forth
  return l > now ? Math.max(now, level(allowed / 1.25)) : l;
};
function terrainBuffers(n: number): { uv: BufferAttribute; index: BufferAttribute } {
  let b = sharedTerrain.get(n);
  if (!b) {
    b = { uv: new BufferAttribute(terrainUvs(n), 2), index: new BufferAttribute(terrainIndices(n), 1) };
    sharedTerrain.set(n, b);
  }
  return b;
}

/**
 * A texture showing part of `src`'s image: the same source, so the same GPU
 * texture and no upload (its version is set without marking the source for
 * upload), scaled by `k` and offset by (ox, oy) in texture coordinates.
 */
function shareTexture(src: ThreeTexture, k: number, ox: number, oy: number): ThreeTexture {
  const version = src.source.version;
  const t = src.clone();
  src.source.version = version;
  t.repeat.set(k, k);
  t.offset.set(ox, oy);
  return t;
}
/** A terrain tile loaded again with its image, to replace one loaded without. */
const UPGRADE = 'upgrade:';

/** The posts of a terrain tile: heights on a regular grid, triangulated as the build does. */
export class HeightField {
  readonly x0: number;
  readonly z0: number;
  readonly dx: number;
  readonly dz: number;
  readonly n: number;
  readonly heights: Float32Array;
  constructor(x0: number, z0: number, dx: number, dz: number, n: number, heights: Float32Array) {
    this.x0 = x0;
    this.z0 = z0;
    this.dx = dx;
    this.dz = dz;
    this.n = n;
    this.heights = heights;
  }

  /** From a terrain tile's position attribute: (n+1)² posts row by row first, then the skirt. */
  static fromPositions(pos: ArrayLike<number>, n: number): HeightField {
    const stride = n + 1;
    const x0 = pos[0]!;
    const z0 = pos[2]!;
    const dx = (pos[n * 3]! - x0) / n;
    const dz = (pos[n * stride * 3 + 2]! - z0) / n;
    const h = new Float32Array(stride * stride);
    for (let k = 0; k < h.length; k++) h[k] = pos[k * 3 + 1]!;
    return new HeightField(x0, z0, dx, dz, n, h);
  }

  /** The height of the post in column i and row j, 0 … n. */
  post(i: number, j: number): number {
    return this.heights[j * (this.n + 1) + i]!;
  }

  /** Height at (x, z) on the tile's triangles, or undefined outside it. */
  at(x: number, z: number): number | undefined {
    const fx = (x - this.x0) / this.dx;
    const fz = (z - this.z0) / this.dz;
    const n = this.n;
    if (!(fx >= -1e-6 && fz >= -1e-6 && fx <= n + 1e-6 && fz <= n + 1e-6)) return undefined;
    const i = Math.min(n - 1, Math.max(0, Math.floor(fx)));
    const j = Math.min(n - 1, Math.max(0, Math.floor(fz)));
    const u = fx - i;
    const v = fz - j;
    const s = n + 1;
    const h = this.heights;
    const h00 = h[j * s + i]!;
    const h10 = h[j * s + i + 1]!;
    const h01 = h[(j + 1) * s + i]!;
    const h11 = h[(j + 1) * s + i + 1]!;
    // triangles (i,j)(i,j+1)(i+1,j) and (i+1,j)(i,j+1)(i+1,j+1): the diagonal runs from (i+1, j) to (i, j+1)
    return u + v <= 1 ? h00 + u * (h10 - h00) + v * (h01 - h00) : h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
  }
}

/** Whether (x, z) is inside the convex outline `ring` (positive signed area in x, z). */
function insideOutline(ring: readonly Vec2[], x: number, z: number): boolean {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false;
  }
  return true;
}

// ------------------------------------------------------------------ the streamer

export interface WorldOptions {
  renderer: WebGLRenderer;
  loader: GLTFLoader;
  graphics: Graphics;
  /** Collision parts are added here and removed when their tile is unloaded. */
  world: CompositeWorld;
  source: TileSource;
  fallback?: TileFallback;
  quality: () => Quality;
  /** Overrides the quality's budget (tests, measurements). */
  budget?: Partial<StreamBudget>;
  /** Draws the cut-out of the house into the terrain's materials (terrain-cut.ts); undefined: no house. */
  terrainCut?: Pick<TerrainCut, 'set' | 'patch'>;
  /** Models in the place of plain buildings (landmark-layer.ts), for a map in Swiss coordinates; undefined: none. */
  landmarks?: readonly LandmarkSource[];
  /** Models of the host that are not in the map (extra-objects.ts), also only for a map in Swiss coordinates. */
  extraObjects?: ExtraObjects;
  /** Objects of the player's own can come later (`landmarks.setOwn`). */
  ownObjects?: boolean;
  /** Garages under the ground (garages.ts), only for a map in Swiss coordinates; undefined: none. */
  garages?: readonly Garage[];
}

const PLAIN = { wall: 0xe6e0d3, roof: 0x9a5546 } as const;

/** The tiles are chosen again after this many ms at the latest, when nothing asks for it before (`choiceHolds`): about every third frame. */
const CHOICE_MS = 90;

/** What to have loaded, with priorities (smaller first). */
type Wanted = Map<string, { kind: ItemKind; id: string; file: string; box: Box3Like; priority: number; bytes: number }>;

interface Choice {
  /** When it was made, ms, and for how many views. */
  at: number;
  views: number;
  wanted: Wanted;
  /** Behind a screen: what the picture near the player needs. */
  needed: Set<string> | undefined;
}

export class WorldStreamer implements Scenery {
  readonly kind = 'world' as const;
  /** The package's manifest (a grown one after `extend`). */
  manifest: WorldManifest;
  readonly tree: TileTree;
  readonly root = new Group();
  readonly roads = new Group();
  hasRoads: boolean;
  readonly origin: { e0: number; n0: number };
  readonly extent: Extent;
  lowest: number;
  private readonly hiddenIds = new Set<string>();
  readonly hasBuildingColours = true;
  readonly hasFacades = true;
  buildingStyle: BuildingStyle = 'coloured';
  /** The road network of the loaded centreline tiles (driving, minimap, nearest road). */
  readonly network = new RoadNetwork();
  /** The mapped street objects of the loaded tiles. */
  private readonly streetObjects = new StreetObjects();
  /** The road tunnels, in packages that have them (or a world that may grow). */
  readonly tunnels: Tunnels | undefined;
  /** The garages under the ground, when the host has any. */
  readonly garages: Garages | undefined;
  /** The railway tracks, in packages that have them, once their files are read. */
  rails: RailNet | undefined;
  private tracks: RailTracks | undefined;
  /** The wires over the tracks of trams, and their poles. */
  private overhead: OverheadLines | undefined;
  /** The trains on them (`Trains.enabled` switches them off). */
  readonly trains: Trains;
  private readonly railFiles = new Map<string, RailsFile | undefined>();
  /** The tunnel files read so far, in manifest order (undefined while one is on its way or could not be read). */
  private readonly tunnelFiles = new Map<string, TunnelsFile | undefined>();
  /** Root tiles of joined blocks whose terrain has not loaded yet: not ground to stand on (`outside`, `nearestInside`). */
  private readonly pendingRoots = new Set<string>();

  private readonly items = new Map<string, Item>();
  private buildingTiles: LayerTile[];
  private farTiles: LayerTile[];
  private roadTiles: LayerTile[];
  private lineTiles: LayerTile[];
  private objectTiles: LayerTile[] = [];
  private wallTiles: LayerTile[] = [];
  /** The walls beside the roads: where they stop somebody, and their material (made with the first tile). */
  private readonly barriers = new WallBarriers();
  private wallMaterial: WallMaterial | undefined;
  /** Walls that are not there in reality. */
  private goneWalls: GoneWalls[] = [];
  private barrierMaterial: BarrierMaterial | undefined;
  private readonly wallMat = new MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: DoubleSide });
  private readonly roofMat = new MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: DoubleSide });
  /** The facade look's wall and roof materials, and the far boxes' switch to their facade tone. */
  private readonly facadeMats: FacadeMaterials;
  private readonly depthFirst: DepthFirst;
  private readonly farLook = { value: 0 };
  private readonly roadMats;
  private design?: RibbonDesign;

  setRoadDesign(design?: RibbonDesign): void {
    if (!this.design && !design) return;
    this.design = design;
    for (const it of this.items.values()) if (it.kind === 'roads' && it.object) {
      it.object.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh || (m.material !== this.roadMats.textured && m.material !== this.roadMats.designed)) return;
        m.material = updateRibbon(m, design) ? this.roadMats.designed : this.roadMats.textured;
        // only the swapped ribbon: adopting the whole tile again would patch the photo
        // copies of plain roads a second time (a broken shader) and the bridge decks
        this.opts.graphics.adoptTerrain(m);
      });
      this.choosePathSides(it);
    }
  }
  /** Paints the player's crossings, and leaves out those that the player hid. */
  setCrossings(crossings: readonly PlacedCrossing[]): void {
    this.streetSource.crossings = crossings;
    this.crossingsVersion++;
  }

  /** The crossings on the loaded roads around a point; asked again while nothing changed, the same list. */
  crossingsAt(x: number, z: number, reach: number): readonly Crossing[] {
    const key = [x, z, reach, this.streetSource.version()].join();
    if (this.crossingsFound?.key !== key) this.crossingsFound = { key, list: crossingsNear(this.streetSource, x, z, reach) };
    return this.crossingsFound.list;
  }
  private crossingsFound?: { key: string; list: readonly Crossing[] };
  /** Where the package's files come from. */
  readonly source: TileSource;
  private readonly fittedLevel: number;
  private refined = new Set<string>();
  /** The choice of tiles that the frames share while it holds (`choiceHolds`); undefined after a change of what is loaded. */
  private choice: Choice | undefined;
  /** The terrain tiles that are drawn. */
  private readonly shownTerrain: TileNode[] = [];
  private display = new Set<string>();
  private loading = 0;
  private objectsLoading = 0;
  /** Since when the vehicle of each seat in a realistic race waits for street objects (performance.now() ms). */
  private readonly objectsWait: (number | undefined)[] = [];
  private frame = 0;
  private hideEgidSet = new Set<number>();
  private cut: Vec2[] | undefined;
  private cutBox: { minX: number; maxX: number; minZ: number; maxZ: number } | undefined;
  /** `cutBox` when the trees around it were last planted (`settleCut`). */
  private settledCutBox: { minX: number; maxX: number; minZ: number; maxZ: number } | undefined;
  /** The outline of the building that the house replaces, at the place of the house package. */
  private replaced: Vec2[] | undefined;
  /** The terrain is as fine as a picture of this height asks, pixels (a picture that is saved can have more of them than the screen); undefined: the screen's. */
  viewHeight: number | undefined;
  /** The views of the last `update`, the first seat's first: all tiles are chosen, loaded, shown and unloaded for all of them. */
  private readonly views: StreamView[] = [];
  /** Where their players are (`StreamView.focus`), in the same order. */
  private readonly focuses: Vector3[] = [];
  private readonly size = new Vector2();
  /** The terrain tiles that a frame wants only for doors and windows. */
  private readonly doorTiles = new Set<string>();
  private settleWaiters: { resolve: () => void; until: number; onProgress?: (done: number, total: number) => void }[] = [];
  /** Set by `dispose`: nothing streams any more. */
  private closed = false;
  private loadedBytes = 0;
  private counters = { loaded: 0, unloaded: 0, failed: 0 };
  /** Failed loads, by item key (the backoff before the next try, what the player is told). */
  private readonly failures = new Map<string, FileTrouble>();
  /** Tunnel and rail files whose read failed, waiting to be read again. */
  private readonly rereads = new Map<string, { run: () => void; timer: ReturnType<typeof setTimeout> }>();
  /** Those being read: no car is parked and no lamp stands at a portal or on the tracks. */
  private readonly clearingsComing = new Set<string>();
  /** A screen covers the game until the picture near the player is finished (`coverView`). */
  private covered = false;
  /** The files of that picture that are there (one that failed or is missing counts), and for how many updates all of them have been. */
  private picture = { done: 0, total: 0, whole: 0, built: false };
  /** The views whose picture is waited for while the others go on (`watchView`); `since`: when all its files were there first, ms. */
  private readonly watched = new Map<number, { ready: boolean; done: number; total: number; since: number | undefined }>();
  private lastSelection = { terrainWanted: 0, tau: 0, bytes: 0 };
  private readonly opts: WorldOptions;
  /** The ground look shown; `hasGround` when the package has the land cover for the game look. */
  look: GroundLookId = 'game';
  hasGround: boolean;
  /** The ground looks this package can show (version 1 has one imagery set, shown as high). */
  looks: GroundLookId[];
  /** Format version 2: terrain heights and a separate imagery layer. */
  private readonly separateImagery: boolean;
  private groundLook: GroundLook | undefined;
  /** The vines of the vineyards near the camera, in the game look. */
  vines: Vines | undefined;
  private readonly vineSource: VineSource;
  private readonly trees: TreeLayer;
  private readonly cards: ImpostorLayer;
  private season: TreeSeason = 'summer';
  private readonly street: StreetLife;
  private readonly streetSource: StreetSource;
  /** The same land for the overhead lines, which have to know whether it is still to come. */
  private readonly lineSource: LineSource;
  private readonly speedTables: SpeedTables;
  private readonly speedTableLayer: SpeedTableLayer;
  /** The street lamps' light for each view; by day a view that came has none yet. */
  private readonly lights: StreetLights[] = [];
  private lampShare = 1;
  /** What the windows light near each view, and the list that `spillsNear` fills. */
  private readonly spills: TileSpill[][] = [];
  private readonly spilling: TileSpill[] = [];
  /** The soft shade on the ground at the foot of the buildings, and how often a tile's drawn buildings changed. */
  private readonly footShade: FootShade;
  private readonly footSource: FootSource = { version: () => this.counters.loaded + this.counters.unloaded + this.footVersion, strips: (eyes, reach, end, out) => this.footStrips(eyes, reach, end, out) };
  private footVersion = 0;
  /** The building tiles in detail that are there (`wallFrom`), as long as none comes or goes. */
  private walled: { version: number; tiles: Item[] } = { version: -1, tiles: [] };
  private readonly grass: Grass;
  private readonly grassSource: GrassSource;
  private readonly treeSource: TreeSource;
  /** The roundabouts whose road lines have been loaded, and whether their trees and mounds stand (obstacles.ts `roundabouts`). */
  private readonly islands = new Islands();
  private islandsStand = true;
  /** Rings with a tree that is left out: only their cells are planted again when the trees come back. */
  private readonly clearedOfTrees = new Set<Ring>();
  /** Counts terrain and land-cover tiles made ready or unloaded (the trees look again when it changes). */
  private loadVersion = 0;
  private grassVersion = 0;
  /** Counts the changes of where nothing may grow besides what the land cover says: the ballast of the tracks, the tunnels and the ground of the house. */
  private closedVersion = 0;
  /** Counts the road and street object files loaded. */
  private linesVersion = 0;
  /** Counts the player's changes of crossings. */
  private crossingsVersion = 0;
  /** Counts the building tiles loaded in detail. */
  private wallsVersion = 0;
  /** A vehicle waits for the mapped obstacles near it, and for the land cover (`setObstacles`). */
  private obstaclesAwaited = false;
  private coverAwaited = false;
  /** The mapped sports pitches of the tiles that are loaded, and the count of their changes. */
  private allPitches: readonly MapObject[] = [];
  pitchesVersion = 0;
  /** Those that are still there: a landmark can stand where one was. */
  get pitches(): readonly MapObject[] {
    return this.allPitches.filter((o) => !this.landmarks?.clearsPitch(o.x, o.z));
  }

  /** The airports of the tiles that are loaded: what is drawn of them, and their paved ground. */
  readonly airports = new AirportGround();
  private readonly fences = new AirportFences((x, z) => this.terrainHeightAt(x, z));
  /** Counts the changes of which terrain tiles are drawn (`drawnGround`). */
  drawnVersion = 0;
  /** The lamps and the trees that the player placed; each list is another one when it changes. */
  placed: { readonly lamps: readonly PlacedLamp[]; readonly trees: readonly PlacedTree[] } | undefined;
  private treesPlaced: readonly PlacedTree[] = [];
  /** Where no blades of grass stand besides what the land cover says (placed objects); `version` grows with each change. Only the picture. */
  grassMask: { bare(x: number, z: number): boolean; readonly version: number } | undefined;
  /** Whether the trees' trunks stop the walker and the car (game look only; flying never collides). */
  treeCollisions = true;
  /** Whether the trees (3D trees and cards) are drawn at all; off saves their planting, drawing and land-cover loads. */
  private treesOn = true;
  /** Real leaves (leafy-trees.ts): wanted, asked for, and their photographs once they are there. */
  private leavesWanted = true;
  private leavesAsked = false;
  private leavesMissing = false;
  /** The trees with them, for the cards of those further away. */
  private treePictures: TreePictures | undefined;
  private leaves: DataTexture | undefined;
  /** Whether the distant buildings (far boxes) are loaded. */
  farBuildings = true;
  /** The detail levels of the trees and the grass: the settings' choices (graphics.ts `DETAIL_CHOICES`, 0 as the quality level). */
  treeDetail = 0;
  grassDetail = 0;
  /** Whether kerbs with raised pavements run along the streets (medium and high). */
  get pavements(): boolean {
    return this.street.pavements;
  }
  set pavements(on: boolean) {
    this.street.pavements = on;
  }
  /** Whether covers, signs and bins are in the streets, and the nearest parked cars have all their detail. */
  get streetDetails(): boolean {
    return this.street.details;
  }
  set streetDetails(on: boolean) {
    this.street.details = on;
    this.roadMats.setStreetDetails(on);
  }
  /** Whether the ground has a soft shade at the foot of buildings (medium and high). */
  get softShade(): boolean {
    return this.footShade.on;
  }
  set softShade(on: boolean) {
    this.footShade.on = on;
  }
  private treeEdits: TreeEdits | undefined;
  private buildingRemovals: HiddenBuilding[] = [];
  /** The landmarks and the extra objects near the players; undefined: the host has none, or the map is not in Swiss coordinates. */
  readonly landmarks: LandmarkLayer | undefined;
  /** Called when a removed building without an id was found by its position (the record can take the id). */
  onBuildingResolved: ((key: string, ref: string) => void) | undefined;
  private readonly treeView: TreeView = { eyes: this.views, now: 0, worldNow: 0 };

  constructor(manifest: WorldManifest, opts: WorldOptions) {
    this.opts = opts;
    const extra = opts.fallback?.terrainTiles?.(manifest) ?? [];
    this.manifest = extra.length ? { ...manifest, terrain: { ...manifest.terrain, tiles: [...manifest.terrain.tiles, ...extra] } } : manifest;
    this.tree = new TileTree(this.manifest);
    this.source = chainSources(opts.source, opts.fallback);
    this.root.name = 'world';
    this.roads.name = 'roads';
    still(this.root).add(still(this.roads));
    this.roadMats = createRoadMaterials(opts.renderer.capabilities.getMaxAnisotropy());
    // (bound to the shared amount here: with the facades shown, no tile brings this material to `Graphics`)
    opts.graphics.snowOn(this.roofMat, { rims: true });
    // (and to the edge fade and the night's lights, as `adoptBuildings` does for what a tile shows)
    townLightsOn(this.wallMat);
    for (const m of [this.wallMat, this.roofMat]) {
      opts.graphics.fadeAtEdge(m);
      m.shadowSide = DoubleSide;
    }
    this.facadeMats = createFacadeMaterials(opts.renderer.capabilities.getMaxAnisotropy(), (m) => opts.graphics.fadeAtEdge(m));
    this.depthFirst = new DepthFirst(WALL_DEPTH);
    const m = this.manifest;
    this.origin = m.origin;
    this.extent = { minX: m.area.minX, maxX: m.area.maxX, minZ: m.area.minZ, maxZ: m.area.maxZ };
    this.lowest = Math.min(...m.terrain.tiles.filter((t) => t[0] === 0).map((t) => t[3]));
    this.buildingTiles = layerTiles(m, m.buildings);
    this.farTiles = layerTiles(m, m.buildingsFar);
    this.roadTiles = layerTiles(m, m.roads);
    this.lineTiles = layerTiles(m, m.roadLines);
    this.wallTiles = layerTiles(m, m.walls);
    this.setObjectTiles(m);
    this.hasRoads = this.roadTiles.length > 0;
    this.fittedLevel = m.levels.find((l) => l.roadsFitted)?.level ?? ROADS_FITTED_LEVEL_DEFAULT;
    this.separateImagery = m.version === 2;
    this.hasGround = false;
    this.looks = [];
    this.setLooks(m);
    // (extra objects can bring garages later: the materials are ready for them from the start)
    if ((opts.garages?.length || opts.extraObjects || opts.ownObjects) && !projectionOf(m)) {
      this.garages = new Garages(opts.garages ?? [], m.origin, this.terrainHeightAt, opts.graphics.night);
      this.garages.people = () => this.views.map((v) => v.eye);
      this.garages.onChange = (box) => this.garagesChanged(box);
      this.root.add(this.garages.root);
      this.goneWalls = this.garages.goneWalls();
      opts.world.add(this.garages.part());
    }
    /** What stands on the ground stops nobody who is in a garage. */
    const above = (world: CollisionWorld): CollisionWorld => this.garages?.above(world) ?? world;
    // what grows has its foot in the ground, and that may be the ceiling of a garage
    const plant = (mat: Material): void => {
      opts.graphics.fadeAtEdge(mat);
      this.garages?.keepOut(mat);
    };
    this.trees = new TreeLayer(plant);
    this.root.add(this.trees.root);
    this.cards = new ImpostorLayer(this.trees.uniforms, (mat) => opts.graphics.fadeAtEdge(mat));
    this.root.add(this.cards.root);
    this.treeSource = {
      cellsNear: (x, z, r, kind) => this.treeCellsNear(x, z, r, kind),
      heights: (box) => this.heightsOver(box),
      levelOver: (box) => this.heightsOver(box)?.level ?? -1,
      version: () => this.loadVersion,
      blocked: (x, z) => this.closedAt(x, z) || this.islandCleared(x, z),
      edits: () => (this.treesPlaced.length ? { removed: this.treeEdits?.removed ?? [], placed: [...(this.treeEdits?.placed ?? []), ...this.treesPlaced] } : this.treeEdits),
    };
    // the trunks of the trees drawn near the player: a collision part over the whole area
    const trunks = new TrunkCollision(this.trees, () => this.treeCollisions && this.plantsTrees);
    opts.world.add({ name: 'trees', box: { min: { x: -1e9, y: -1e9, z: -1e9 }, max: { x: 1e9, y: 1e9, z: 1e9 } }, make: () => trunks });
    this.street = new StreetLife((mat) => opts.graphics.fadeAtEdge(mat), opts.graphics.night.vtStreetLight);
    this.root.add(this.street.root);
    this.speedTables = new SpeedTables(this.network);
    this.network.finestGround = this.finestGround;
    this.network.paved = (x, z) => this.airports.pavedAt(x, z);
    this.network.hardGround = (x, z) => this.hardGroundAt(x, z);
    this.speedTableLayer = new SpeedTableLayer(this.speedTables, this.network, this.roadMats.textured, (mat) => opts.graphics.fadeAtEdge(mat));
    // (it can be drawn before the first road, whose material it has)
    opts.graphics.adoptTerrain(this.speedTableLayer.root);
    this.root.add(this.speedTableLayer.root);
    this.addLights();
    this.streetSource = { roads: this.network, ground: (x, z) => this.streetGround(x, z), terrain: (x, z) => this.terrainHeightAt(x, z), wallFrom: (x, y, z, dx, dz, most) => this.wallFrom(x, y, z, dx, dz, most), mapped: this.streetObjects, yellowAt: inSwitzerland(m.origin, projectionOf(m)), origin: m.origin, version: () => this.loadVersion + this.linesVersion + this.crossingsVersion + this.wallsVersion, detail: () => this.groundLook?.detailB };
    this.lineSource = { ground: (x, z) => this.streetGround(x, z) ?? (this.coverKnownAt(x, z) ? { paved: 0, clear: 0 } : undefined), terrain: this.streetSource.terrain };
    this.footShade = new FootShade(opts.graphics.sunlight);
    this.root.add(this.footShade.mesh);
    this.grass = new Grass(plant);
    this.root.add(this.grass.mesh);
    this.vineSource = {
      tiles: (box) => this.vineTiles(box),
      drawn: (box) => this.drawnGround(box),
      blocked: (x, z) => this.closedAt(x, z) || !!this.rails?.onBallast(x, z, BALLAST_HALF) || !!this.grassMask?.bare(x, z),
      version: () => `${this.loadVersion},${this.drawnVersion},${this.vineSource.blockedVersion()}`,
      blockedVersion: () => this.closedVersion + (this.grassMask?.version ?? 0),
      origin: m.origin,
    };
    this.grassSource = { ground: (x, z) => this.grassGround(x, z), version: () => this.grassVersion + (this.grassMask?.version ?? 0), detail: () => this.groundLook?.detailB };
    opts.world.add({ name: 'walls', box: { min: { x: -1e9, y: -1e9, z: -1e9 }, max: { x: 1e9, y: 1e9, z: 1e9 } }, make: () => above(this.barriers) });
    opts.world.add({ name: 'fences', box: { min: { x: -1e9, y: -1e9, z: -1e9 }, max: { x: 1e9, y: 1e9, z: 1e9 } }, make: () => above(this.fences) });
    const parked = new TrunkCollision(this.street, () => this.treeCollisions && this.obstaclesStand);
    opts.world.add({ name: 'street', box: { min: { x: -1e9, y: -1e9, z: -1e9 }, max: { x: 1e9, y: 1e9, z: 1e9 } }, make: () => parked });
    if ((opts.landmarks?.length || opts.extraObjects || opts.ownObjects) && !projectionOf(m)) {
      this.landmarks = new LandmarkLayer({
        sources: opts.landmarks ?? [],
        ...(opts.extraObjects ? { extras: opts.extraObjects } : {}),
        origin: m.origin,
        world: opts.world,
        ground: (x, z) => this.terrainHeightAt(x, z),
        hasGround: (x, z) => this.tree.loadableAt(x, z) !== undefined,
        finestGround: (x, z, signal) => this.readGround(x, z, signal),
        adopt: async (root) => {
          for (const mesh of root.children as Mesh<BufferGeometry, MeshLambertMaterial>[]) {
            const { material } = mesh;
            if (material.map) material.map.anisotropy = opts.renderer.capabilities.getMaxAnisotropy();
            if (!material.userData.sheltered) opts.graphics.snowOn(material);
            opts.graphics.glowAtNight(material);
          }
          opts.graphics.adoptBuildings(root);
          // (the walls of a model reach below the ground, and that may be the ceiling of a garage)
          for (const mesh of root.children as Mesh<BufferGeometry, MeshLambertMaterial>[]) this.garages?.keepOut(mesh.material, { ramps: true });
          // (the shaders beside the game, where the browser can: they would hold the first frame with it)
          const camera = this.views[0]?.camera;
          if (camera && this.root.parent) await opts.renderer.compileAsync(root, camera, this.root.parent as Scene);
        },
        above,
        onGarages: () => this.takeGarages(),
        release: (root) => {
          opts.graphics.release(root);
          disposeObject(root);
        },
        onList: () => {
          for (const it of this.items.values()) if (it.object && (it.state === 'ready' || it.state === 'parsed')) this.hide(it, this.landmarks!.cleared);
          this.showLandmarks();
          this.pitchesVersion++;
        },
      });
      this.root.add(this.landmarks.root);
    }
    this.trains = new Trains((mat) => opts.graphics.fadeAtEdge(mat));
    opts.world.add({ name: 'trains', box: { min: { x: -1e9, y: -1e9, z: -1e9 }, max: { x: 1e9, y: 1e9, z: 1e9 } }, make: () => this.trains });
    // the terrain collides as a height field: one part over the whole area
    const big = 1e5;
    opts.world.add({
      name: 'terrain',
      // the whole plane: the world may grow (a neighbouring block joins)
      box: { min: { x: -1e9, y: -big, z: -1e9 }, max: { x: 1e9, y: big, z: 1e9 } },
      make: () => ({
        groundAt: (x, z, fromY, depth) => {
          if (this.cut && this.cutBox && x >= this.cutBox.minX && x <= this.cutBox.maxX && z >= this.cutBox.minZ && z <= this.cutBox.maxZ && insideOutline(this.cut, x, z)) return undefined;
          const h = this.terrainHeightAt(x, z) ?? this.edgeHeight(x, z);
          // not where a tunnel portal opens the hill
          if (h !== undefined && (this.tunnels?.hidesTerrain(x, h, z) || this.garages?.hidesTerrain(x, z))) return undefined;
          return h !== undefined && h <= fromY && h >= fromY - depth ? h : undefined;
        },
        pushOut: () => undefined,
      }),
    });
    if (m.tunnels?.files.length || opts.source.watch) {
      const tunnels = new Tunnels(this.network, this.terrainHeightAt, this.opts.graphics.night);
      this.tunnels = tunnels;
      this.root.add(tunnels.root);
      opts.world.add({ name: 'tunnels', box: { min: { x: -1e9, y: -1e9, z: -1e9 }, max: { x: 1e9, y: 1e9, z: 1e9 } }, make: () => tunnels.collision() });
      this.readTunnels(m.tunnels?.files ?? []);
    }
    this.readRails(m.rails?.files ?? []);
  }

  /** Reads tunnel files not read yet and applies each as it arrives. */
  private readTunnels(files: readonly string[]): void {
    const tunnels = this.tunnels;
    if (!tunnels) return;
    for (const f of files) {
      if (this.tunnelFiles.has(f)) continue;
      this.tunnelFiles.set(f, undefined);
      this.clearingsComing.add(f);
      void this.readOnce(f, () => {
        this.tunnelFiles.delete(f);
        this.readTunnels([f]);
      }).then((buf) => {
        this.clearingsComing.delete(f);
        if (!buf || this.closed) return;
        try {
          const file = checkTunnels(JSON.parse(new TextDecoder().decode(buf)));
          this.tunnelFiles.set(f, file);
          tunnels.setPortals([...this.tunnelFiles.values()].filter((f): f is TunnelsFile => !!f));
          this.clearGrowth(tunnels.growthAt(file));
          this.closedVersion++;
        } catch (err) {
          this.tunnelFiles.delete(f);
          console.warn(`[world] ${f}:`, err);
        }
      });
    }
  }

  /** Unread files that could clear space for obstacles near the vehicle, including at a block edge. */
  private clearingsAwaitedAt(x: number, z: number): string[] {
    if (!this.obstaclesAwaited || (!this.clearingsComing.size && !this.rereads.size)) return [];
    const m = this.manifest;
    const awaiting = (files: readonly string[] | undefined, reach: number): string[] => (files ?? []).filter((f) =>
      (this.clearingsComing.has(f) || this.rereads.has(f)) && nearBox(blockFileArea(m, f), x, z, DRIVE_LINES_REACH + reach),
    );
    return [...awaiting(m.rails?.files, BALLAST_HALF), ...awaiting(m.tunnels?.files, PORTAL_BLOCK_REACH)];
  }

  /** Reads rail files not read yet and adds their tracks; a package without any never gets the layer. */
  private readRails(files: readonly string[]): void {
    for (const f of files) {
      if (this.railFiles.has(f)) continue;
      this.railFiles.set(f, undefined);
      this.clearingsComing.add(f);
      void this.readOnce(f, () => {
        this.railFiles.delete(f);
        this.readRails([f]);
      }).then((buf) => {
        this.clearingsComing.delete(f);
        if (!buf || this.closed) return;
        try {
          const file = checkRails(JSON.parse(new TextDecoder().decode(buf)));
          this.rails ??= new RailNet([]);
          this.rails.add(file);
          this.railFiles.set(f, file);
        } catch (err) {
          this.railFiles.delete(f);
          console.warn(`[world] ${f}:`, err);
          return;
        }
        if (!this.tracks) {
          const adopt = (m: Material): void => {
            this.opts.graphics.snowOn(m);
            this.opts.graphics.fadeAtEdge(m);
          };
          this.tracks = new RailTracks(adopt, this.opts.renderer.capabilities.getMaxAnisotropy());
          this.overhead = new OverheadLines(adopt);
          this.root.add(this.tracks.root, this.overhead.root, this.trains.root);
        }
        this.tracks.grow(this.rails);
        this.overhead?.grow(this.rails);
        this.trains.setNet(this.rails);
        // The grass and the vines keep off the ballast.
        this.groundChanged();
        this.closedVersion++;
      });
    }
  }

  /** Nothing grows or stands at (x, z): the house, or a tunnel's mouth. */
  private closedAt(x: number, z: number): boolean {
    return (!!this.cut && !!this.cutBox && x >= this.cutBox.minX - 2 && x <= this.cutBox.maxX + 2 && z >= this.cutBox.minZ - 2 && z <= this.cutBox.maxZ + 2) || !!this.tunnels?.blocked(x, z) || !!this.garages?.blocked(x, z);
  }

  /** A tree at (x, z) is left out: it stands in a roundabout, and those are clear. */
  private islandCleared(x: number, z: number): boolean {
    const ring = this.islandsStand ? undefined : this.islands.at(x, z);
    if (ring) this.clearedOfTrees.add(ring);
    return !!ring;
  }

  /** Clears the roundabouts of their trees and mounds, or puts them back, in all that is loaded. */
  private setIslands(stand: boolean): void {
    if (stand === this.islandsStand) return;
    this.islandsStand = stand;
    for (const it of this.items.values()) for (const p of it.islands?.values() ?? []) this.setIslandHeights(it, p);
    if (stand) {
      this.clearGrowth([...this.clearedOfTrees].map(({ box }) => ({ box })));
      this.clearedOfTrees.clear();
    } else this.clearGrowth(this.islands.rings.map((r) => ({ box: r.box, blocked: (x, z) => insideRing(r, x, z) })));
    this.groundChanged();
  }

  /** Finds the posts of a terrain tile on the islands of `rings`, and levels them where the islands are clear. */
  private addIslands(it: Item, rings: readonly Ring[]): void {
    if (!it.heights) return;
    for (const r of rings) {
      const posts = boxesMeet(it.box, { ...it.box, ...r.box }, 0) ? islandPosts(r, it.heights) : undefined;
      if (!posts) continue;
      (it.islands ??= new Map()).set(r, posts);
      if (!this.islandsStand) this.setIslandHeights(it, posts);
    }
  }

  private setIslandHeights(it: Item, p: IslandPosts): void {
    const heights = this.islandsStand ? p.own : p.level;
    p.posts.forEach((k, i) => (it.heights!.heights[k] = heights[i]!));
    if (it.thin) Object.assign(it.thin, { posts: undefined, steps: undefined, level: THIN_NEW });
    it.object?.traverse((o) => {
      if ((o as Mesh).isMesh) setPostHeights((o as Mesh).geometry, it.heights!.n, p.posts, heights);
    });
  }

  /** Plants the cells again whose trees stand where `blocked` is true (a tunnel that has come since: the same trees whatever was loaded first), or all over `box`. */
  private clearGrowth(places: readonly { box: Box2; blocked?: (x: number, z: number) => boolean }[]): void {
    for (const { box, blocked } of places) {
      this.trees.replant(box, blocked);
      this.cards.replant(box, blocked);
    }
  }

  /**
   * Adds what a grown manifest has more (a neighbouring block joined the world: the same frame and grid, more tiles):
   * its terrain, building, road and road-line tiles, its tunnels, and the larger extent. Nothing loaded is dropped and
   * the player is not moved. Returns the number of terrain tiles added (0: nothing new).
   */
  extend(manifest: WorldManifest): number {
    if (this.closed) return 0;
    const extra = this.opts.fallback?.terrainTiles?.(manifest) ?? [];
    const m = extra.length ? { ...manifest, terrain: { ...manifest.terrain, tiles: [...manifest.terrain.tiles, ...extra] } } : manifest;
    this.manifest = m;
    const nodes = this.tree.extend(m);
    // a joined block's ground counts once its root terrain is there (before, its side stays an edge)
    for (const n of nodes) if (n.level === 0) this.pendingRoots.add(n.id);
    const added = nodes.length;
    this.setLooks(m);
    // in place: the driving keeps a reference to the extent as its bounds
    Object.assign(this.extent, { minX: m.area.minX, maxX: m.area.maxX, minZ: m.area.minZ, maxZ: m.area.maxZ });
    this.lowest = Math.min(...m.terrain.tiles.filter((t) => t[0] === 0).map((t) => t[3]));
    this.buildingTiles = layerTiles(m, m.buildings);
    this.farTiles = layerTiles(m, m.buildingsFar);
    this.roadTiles = layerTiles(m, m.roads);
    this.lineTiles = layerTiles(m, m.roadLines);
    this.wallTiles = layerTiles(m, m.walls);
    this.setObjectTiles(m);
    this.hasRoads = this.roadTiles.length > 0;
    this.readTunnels(m.tunnels?.files ?? []);
    this.readRails(m.rails?.files ?? []);
    return added;
  }

  private setObjectTiles(m: WorldManifest): void {
    this.objectTiles = layerTiles(m, m.objects);
    this.streetObjects.expect(this.objectTiles);
  }

  /** The ground looks the manifest's layers allow (a grown world may bring the land cover or the imagery). */
  private setLooks(m: WorldManifest): void {
    this.hasGround = !!m.ground && m.terrain.tiles.some((t) => t[5] & TILE_FLAG_GROUND);
    const imagery = this.separateImagery ? !!m.imagery : true;
    this.looks = [...(this.hasGround ? (['game'] as const) : []), ...(imagery && this.separateImagery ? (['low'] as const) : []), ...(imagery ? (['high'] as const) : [])];
  }

  private get budget(): StreamBudget {
    return { ...STREAM_BUDGETS[this.opts.quality()], ...this.opts.budget };
  }

  get hidden(): string[] {
    return [...this.hiddenIds];
  }

  get buildings(): number {
    let n = 0;
    for (const it of this.items.values()) if (it.kind === 'buildings' && it.state === 'ready' && it.object?.visible) n += it.count ?? 0;
    return n;
  }

  /** Terrain or land cover came or went (`box`), or what stands on it changed. */
  private groundChanged(box?: Box3Like): void {
    this.loadVersion++;
    // the grass is planted again only for the ground near the camera
    if (!box || nearestDistanceXz(box, this.views) <= PATCHES_KEPT + 10) this.grassVersion++;
  }

  // ---------------------------------------------------------------- queries

  /** The finest ready terrain tile under (x, z), also below a level that is not loaded (as the drawing does). */
  private readyTileAt(x: number, z: number): Item | undefined {
    let best: Item | undefined;
    let list = this.tree.roots;
    for (;;) {
      const n = list.find((t) => x >= t.box.minX && x <= t.box.maxX && z >= t.box.minZ && z <= t.box.maxZ);
      if (!n) return best;
      const it = this.items.get(`terrain:${n.id}`);
      if (it?.state === 'ready' && it.heights) best = it;
      list = n.children;
    }
  }


  /** The heights of the terrain tiles that are drawn now and meet the box (coarser ones far away), with their ids. */
  drawnGround(box: { minX: number; maxX: number; minZ: number; maxZ: number }): { id: string; heights: HeightField }[] {
    const out: { id: string; heights: HeightField }[] = [];
    const visit = (list: readonly TileNode[]): void => {
      for (const n of list) {
        if (n.box.maxX <= box.minX || n.box.minX >= box.maxX || n.box.maxZ <= box.minZ || n.box.minZ >= box.maxZ) continue;
        const heights = this.display.has(n.id) ? this.items.get(`terrain:${n.id}`)?.heights : undefined;
        if (heights) out.push({ id: n.id, heights });
        else visit(n.children);
      }
    };
    visit(this.tree.roots);
    return out;
  }

  terrainHeightAt = (x: number, z: number): number | undefined => this.readyTileAt(x, z)?.heights?.at(x, z);

  /** Beyond the package's area (also in a gap between blocks): the height at the nearest point of its edge (an invisible floor, so nobody falls). */
  private edgeHeight(x: number, z: number): number | undefined {
    if (!this.outside(x, z)) return undefined;
    const q = this.nearestInside(x, z, 0.5);
    return this.terrainHeightAt(q.x, q.z);
  }

  /** Whether (x, z) lies on a root tile of the world (a block's square), at least `margin` inside it. */
  private onRoot(x: number, z: number, margin: number): boolean {
    const covered = (px: number, pz: number) => this.tree.roots.some((r) => r.level === 0 && !this.pendingRoots.has(r.id) && px >= r.box.minX && px <= r.box.maxX && pz >= r.box.minZ && pz <= r.box.maxZ);
    // the blocks are squares of one grid: the corners of the margin's square tell (a point on a seam is inside)
    return covered(x - margin, z - margin) && covered(x + margin, z - margin) && covered(x - margin, z + margin) && covered(x + margin, z + margin);
  }

  /** The squares of the world as they are now, also those whose ground is still loading; the answer stays the same when the world grows. */
  coverage(): (x: number, z: number) => boolean {
    const boxes = this.tree.roots.filter((r) => r.level === 0).map((r) => r.box);
    const e = { ...this.extent };
    return (x, z) => x >= e.minX && x <= e.maxX && z >= e.minZ && z <= e.maxZ && boxes.some((b) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ);
  }

  private readonly lineFiles = new Map<string, Promise<RoadLinesFile>>();

  /** The files of road lines within `reach` m of a point (10: a carriageway may be drawn in the next tile), read when they are not kept from the last times; rejects when one cannot be read, but only when all have been tried. `each` gets every file as soon as it is there. */
  async roadLinesAt(x: number, z: number, reach = 10, each: (file: RoadLinesFile) => void = () => {}): Promise<RoadLinesFile[]> {
    const near = this.lineTiles.filter((lt) => boxDistanceXz(lt.box, x, z) <= reach);
    const files = near.map(async ({ file }) => {
      const lines = await kept(this.lineFiles, file, LINE_FILES_KEPT, () => readJson(this.source, file).then(checkRoadLines));
      each(lines);
      return lines;
    });
    await Promise.allSettled(files);
    return Promise.all(files);
  }

  private readonly groundFiles = new Map<string, Promise<GroundTile | undefined>>();

  /** The hard ground at a point (`hardGroundAt`), also far from the player: its file is read when it is not kept from the last times; rejects when it cannot be read. */
  async hardGroundFileAt(x: number, z: number): Promise<RoadSurface | undefined> {
    const at = this.coverAt(x, z);
    const files = this.manifest.ground?.files;
    if (!at || !files || !this.hasGroundFile(at.node.id)) return undefined;
    const file = tileFile(files, at.node);
    const ground = this.readyGround(at.node.id) ?? (await kept(this.groundFiles, file, GROUND_FILES_KEPT, async () => {
      const buf = await this.source.fetch(file);
      return buf && decodeGround(await gunzip(buf));
    }));
    return ground && hardGroundIn(ground, at);
  }

  /** The point lies on the root tile of a joined block whose terrain is still loading. */
  loadingAt(x: number, z: number): boolean {
    return this.tree.roots.some((r) => this.pendingRoots.has(r.id) && x >= r.box.minX && x <= r.box.maxX && z >= r.box.minZ && z <= r.box.maxZ);
  }

  /** The nearest point `margin` inside the world's extent and its root tiles (the point itself when it is inside). */
  nearestInside(x: number, z: number, margin = 0): { x: number; z: number } {
    // the extent first: a package's area may be smaller than its root tiles
    const e = this.extent;
    const inExtent = (px: number, pz: number) => ({ x: Math.min(e.maxX - margin, Math.max(e.minX + margin, px)), z: Math.min(e.maxZ - margin, Math.max(e.minZ + margin, pz)) });
    ({ x, z } = inExtent(x, z));
    if (this.onRoot(x, z, margin)) return { x, z };
    let best = { x, z };
    let bd = Infinity;
    for (const r of this.tree.roots) {
      if (r.level !== 0 || this.pendingRoots.has(r.id)) continue;
      const cx = Math.min(r.box.maxX - margin, Math.max(r.box.minX + margin, x));
      const cz = Math.min(r.box.maxZ - margin, Math.max(r.box.minZ + margin, z));
      const d = (cx - x) ** 2 + (cz - z) ** 2;
      if (d < bd) {
        bd = d;
        best = { x: cx, z: cz };
      }
    }
    // no root tiles (a package of orphans): the extent
    return bd === Infinity ? { x, z } : inExtent(best.x, best.z);
  }

  groundBelow(x: number, z: number): number | undefined {
    const n = this.tree.finestAt(x, z);
    return n?.box.minY;
  }

  /** Whether (x, z) is outside the package's area: its extent, or a gap between its blocks (the soft boundary in game.ts uses it). */
  outside(x: number, z: number, margin = 0): boolean {
    const e = this.extent;
    if (x < e.minX + margin || x > e.maxX - margin || z < e.minZ + margin || z > e.maxZ - margin) return true;
    return this.tree.roots.some((r) => r.level === 0 && !this.pendingRoots.has(r.id)) && !this.onRoot(x, z, margin);
  }

  // ---------------------------------------------------------------- the house

  hideEgids(egids: readonly number[], outline?: readonly Vec2[]): void {
    for (const e of egids) this.hideEgidSet.add(e);
    this.replaced = outline && [...outline];
  }

  cutTerrain(outline: readonly Vec2[]): void {
    this.cut = outline.map((p): Vec2 => [p[0], p[1]]);
    const xs = this.cut.map((p) => p[0]);
    const zs = this.cut.map((p) => p[1]);
    this.cutBox = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
    this.opts.terrainCut?.set(this.cut);
  }

  /** After `cutTerrain`, once the house stands still: what grows and stands around it now and where it was before, and the far boxes. */
  settleCut(): void {
    const now = this.cutBox;
    if (!now) return;
    // the trees keep 2 m off the house
    const boxes = [now, ...(this.settledCutBox ? [this.settledCutBox] : [])].map((b) => ({ minX: b.minX - 2, maxX: b.maxX + 2, minZ: b.minZ - 2, maxZ: b.maxZ + 2 }));
    this.settledCutBox = now;
    for (const box of boxes) {
      this.trees.replant(box);
      this.cards.replant(box);
    }
    // the grass, the vines, the lamps and the parked cars look at the ground again
    this.groundChanged();
    this.closedVersion++;
    for (const it of this.items.values()) if (it.kind === 'far' && it.object) this.hideFarBoxes(it);
  }

  /** The outlines whose far boxes are hidden and that meet `b`: the house's, and the one of the building it replaces. */
  private houseRings(b: Box3Like): (readonly Vec2[])[] {
    return [this.cut, this.replaced].filter((r): r is Vec2[] => !!r && r.some(([x, z]) => x > b.minX - 10 && x < b.maxX + 10 && z > b.minZ - 10 && z < b.maxZ + 10));
  }

  setBuildingStyle(style: BuildingStyle): BuildingStyle {
    const coloured = style !== 'plain';
    for (const [mat, plain] of [
      [this.wallMat, PLAIN.wall],
      [this.roofMat, PLAIN.roof],
    ] as const) {
      mat.vertexColors = coloured;
      mat.color.set(coloured ? 0xffffff : plain);
      mat.needsUpdate = true;
    }
    this.buildingStyle = style;
    this.farLook.value = style === 'facades' ? 1 : 0;
    for (const it of this.items.values()) if (it.kind === 'buildings' && it.object) this.setBuildingMaterials(it);
    return style;
  }

  /** Gives the roofs of one more building tile in view the edges its snow stops at (about a millisecond per tile, up to 14 ms for the largest, so one per frame; nothing without snow). */
  private rimRoofs(): void {
    for (const it of this.items.values()) {
      if (it.kind !== 'buildings' || it.rims || it.state !== 'ready' || !it.object?.visible) continue;
      it.rims = true;
      const g = it.roofs?.geometry;
      const rims = g && snowRims(solidOf(it).roofs ?? g);
      if (!rims) continue;
      g.setAttribute(RIM, rims);
      it.bytes += rims.array.byteLength;
      this.loadedBytes += rims.array.byteLength;
      return;
    }
  }

  /** The height of the finest terrain that the map has at a point, undefined while it is not loaded. */
  private readonly finestHeight = (x: number, z: number): number | undefined => {
    const n = this.tree.finestAt(x, z);
    const it = n && this.items.get(`terrain:${n.id}`);
    return it?.state === 'ready' ? it.heights?.at(x, z) : undefined;
  };

  /** The ground that was read for places, by file. */
  private readonly groundReads = new Map<string, GroundRead>();

  /**
   * The height of the finest ground that can be drawn at a point, for what takes it once; at once when its tile is known.
   * What it reads is kept apart from the tiles of the world: it changes neither what is drawn nor what one stands on. A tile
   * that cannot be read leaves it to the next coarser one; `again`: when the first one that the server refused is asked for again.
   */
  private readGround(x: number, z: number, signal: AbortSignal, maxLevel = Infinity, again?: number): FoundGround | Promise<FoundGround> {
    const n = this.tree.loadableAt(x, z, maxLevel);
    if (!n) return { height: undefined, again };
    const it = this.items.get(`terrain:${n.id}`);
    const known = this.groundReads.get(n.file);
    const heights = it?.state === 'ready' ? ownHeights(it) : undefined;
    const from = (read: GroundRead): FoundGround | Promise<FoundGround> =>
      read.heights ? { height: read.heights.at(x, z), again } : this.readGround(x, z, signal, n.level - 1, read.refused ? Math.min(again ?? Infinity, read.lostUntil!) : again);
    if (heights) return { height: heights.at(x, z), again };
    if (known && (known.heights || (known.lostUntil ?? 0) > performance.now())) return from(known);
    return this.sharedHeights(n, signal).then(from);
  }

  /** The heights of the finest ground that can be drawn at some points, the same whatever is loaded (`RoadNetwork.finestGround`). Undefined when one of its tiles is not there or cannot be read; `later` while road lines around the points are not loaded. */
  private readonly finestGround = (points: readonly (readonly [number, number])[]): GroundHeights | Promise<GroundHeights> => {
    if (this.lineTiles.some((t) => !this.network.hasTile(t.id) && !this.isLost(`lines:${t.id}`) && points.some(([x, z]) => boxDistanceXz(t.box, x, z) < 1))) return 'later';
    const nodes = points.map(([x, z]) => this.tree.loadableAt(x, z));
    const own = new Map<TileNode, HeightField>();
    const reads: Promise<void>[] = [];
    for (const n of new Set(nodes)) {
      if (!n) return undefined;
      const it = this.items.get(`terrain:${n.id}`);
      const heights = (it?.state === 'ready' ? ownHeights(it) : undefined) ?? this.groundReads.get(n.file)?.heights;
      if (heights) own.set(n, heights);
      else reads.push(this.sharedHeights(n, this.ended.signal).then((read) => void (read.heights && own.set(n, read.heights))));
    }
    const all = () => {
      const heights = points.map(([x, z], i) => own.get(nodes[i]!)?.at(x, z));
      return heights.every((h) => h !== undefined) ? heights : undefined;
    };
    return reads.length ? Promise.all(reads).then(all) : all();
  };

  /** Ends with the world: what was read for it stops. */
  private readonly ended = new AbortController();

  /** The heights of a tile, read once for all who want them at the same time, and stopped when none of them does any more. */
  private async sharedHeights(n: TileNode, signal: AbortSignal): Promise<GroundRead> {
    signal.throwIfAborted();
    const reads = this.groundReads;
    let read = reads.get(n.file);
    if (!read || read.lostUntil !== undefined) {
      const abort = new AbortController();
      read = { users: 0, abort, reading: this.readHeights(n, abort.signal) };
      reads.set(n.file, read);
      for (const [file, { users }] of [...reads].slice(0, -GROUND_READS_KEPT)) if (!users) reads.delete(file);
    }
    const mine = read;
    mine.users++;
    let ended = (): void => undefined;
    try {
      const heights = await Promise.race([mine.reading, new Promise<never>((_, stop) => signal.addEventListener('abort', (ended = () => stop(signal.reason as Error)), { once: true }))]);
      if (heights instanceof HeightField) mine.heights = heights;
      else {
        mine.refused = heights === 'refused';
        mine.lostUntil ??= performance.now() + LOST_RETRY_MS;
      }
      return mine;
    } finally {
      signal.removeEventListener('abort', ended);
      if (!--mine.users && !mine.heights && mine.lostUntil === undefined) {
        mine.abort.abort();
        // (after a "Retry" there can be a new one)
        if (reads.get(n.file) === mine) reads.delete(n.file);
      }
    }
  }

  /** The heights of a terrain tile from its file; undefined: it is missing or broken; `refused`: the server said no several times, which can change. Without an answer, or when the server is busy, it asks again, until `signal`. */
  private async readHeights(n: TileNode, signal: AbortSignal): Promise<HeightField | 'refused' | undefined> {
    for (let tries = 1, lost = 0, refusals = 0; ; tries++) {
      let buf: ArrayBuffer | undefined;
      try {
        buf = await this.source.fetch(n.file, signal);
      } catch (err) {
        signal.throwIfAborted();
        const { reason, retryAfterMs = 0 } = failureOf(err);
        if (reason === 'missing' || reason === 'broken') lost++;
        else if (reason !== 'network' && reason !== 'busy') refusals++;
        if (lost + refusals >= LOST_TRIES) return refusals ? 'refused' : undefined;
        await pause(Math.max(retryAfterMs, Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (tries - 1))), signal);
        continue;
      }
      try {
        return buf && (await this.heightsIn(buf, n.box));
      } catch {
        return undefined;
      }
    }
  }

  private async heightsIn(buf: ArrayBuffer, box: Box3Like): Promise<HeightField | undefined> {
    const { posts } = this.manifest;
    if (this.separateImagery) return HeightField.fromPositions(terrainPositions(decodeTerrain(await gunzip(buf)), box), posts);
    // version 1: a model
    const { scene } = await this.opts.loader.parseAsync(stripGlbImages(buf), '');
    const meshes: Mesh[] = [];
    scene.traverse((o) => void ((o as Mesh).isMesh && meshes.push(o as Mesh)));
    const heights = meshes[0] && HeightField.fromPositions(meshes[0].geometry.getAttribute('position').array, posts);
    disposeObject(scene);
    return heights;
  }

  /** How near to a view the doors and windows are put on the real ground, m (0: they are not shown). */
  private openingsReach(view: StreamView): number {
    return this.buildingStyle === 'facades' && this.separateImagery ? Math.min(OPENINGS_REACH, view.focal * OPENINGS_PIXEL) : 0;
  }

  /**
   * Puts the doors and windows of the buildings within `openingsReach` of each view on the ground beside them, for up to `ms` together. A building is
   * done once, when the finest terrain around it is loaded, so its openings stay where they are.
   */
  private groundOpenings(ms: number): void {
    const end = performance.now() + ms;
    for (let i = 0; i < this.views.length; i++) this.groundOpeningsNear(this.views[i]!, end);
  }

  private groundOpeningsNear(view: StreamView, end: number): void {
    const { x, z, openings: was } = view;
    const reach = this.openingsReach(view);
    // nothing left to do until the camera moves or something loads
    if (was.done && was.reach === reach && was.loaded === this.counters.loaded && Math.hypot(x - was.x, z - was.z) < 10) return;
    was.done = false;
    was.reach = reach;
    was.loaded = this.counters.loaded;
    was.x = x;
    was.z = z;
    if (!reach) return;
    for (const it of this.items.values()) {
      if (it.kind !== 'buildings' || it.state !== 'ready' || !it.facades || !it.extras || boxDistanceXz(it.box, x, z) > reach) continue;
      const list = it.extras.buildings;
      const done = (it.grounded ??= new Uint8Array(list.length));
      const b = this.boxesOf(it);
      for (let i = 0; i < list.length; i++) {
        const o = i * BOX_STRIDE;
        if (done[i] || Math.hypot(Math.max(b[o]! - x, 0, x - b[o + 3]!), Math.max(b[o + 2]! - z, 0, z - b[o + 5]!)) > reach) continue;
        const known = this.finestHeight((b[o]! + b[o + 3]!) / 2, (b[o + 2]! + b[o + 5]!) / 2) !== undefined;
        if (known && this.groundBuilding(it, i)) done[i] = 1;
        if (performance.now() > end) return;
      }
    }
    was.done = true;
  }

  /** Writes the ground beside the facades of building `i` of a tile; false while its terrain is not all there. */
  private groundBuilding(it: Item, i: number): boolean {
    const g = it.walls!.geometry;
    const range = it.extras!.buildings[i]!.walls;
    const index = (solidOf(it).walls ?? g).index!.array;
    const count = g.getAttribute('position').count;
    if (!g.hasAttribute(GROUND_ATTRIBUTES[0])) {
      // (zeros: not known yet)
      for (const name of [...GROUND_ATTRIBUTES, TOPS_ATTRIBUTE]) g.setAttribute(name, new BufferAttribute(new Int16Array(count * 4), 4));
      it.bytes += count * 24;
      this.loadedBytes += count * 24;
    }
    const [a, b, tops] = [...GROUND_ATTRIBUTES, TOPS_ATTRIBUTE].map((name) => g.getAttribute(name) as BufferAttribute) as [BufferAttribute, BufferAttribute, BufferAttribute];
    if (!groundFacades({ position: g.getAttribute('position').array, facade: g.getAttribute('vtFacade').array, shape: g.getAttribute('vtFacadeShape').array, index }, range, this.finestHeight, [a.array as Int16Array, b.array as Int16Array], tops.array as Int16Array)) return false;
    // only this building's corners go to the graphics card
    let [from, to] = [Infinity, -1];
    for (let k = range[0] * 3; k < (range[0] + range[1]) * 3; k++) {
      from = Math.min(from, index[k]!);
      to = Math.max(to, index[k]!);
    }
    if (to >= from)
      for (const x of [a, b, tops]) {
        x.addUpdateRange(from * 4, (to - from + 1) * 4);
        x.needsUpdate = true;
      }
    return true;
  }

  /** Other buildings of a tile are drawn now: the shade beside them has to be worked out again. */
  private dropFeet(it: Item): void {
    delete it.feet;
    this.footVersion++;
  }

  /** The lower edges of the walls of a building tile; undefined while it is not there, and for a far one. */
  private feetOf(it: Item): TileFeet | undefined {
    const g = it.kind === 'buildings' && it.state === 'ready' && it.extras ? it.walls?.geometry : undefined;
    return g?.index ? (it.feet ??= new TileFeet({ position: g.getAttribute('position').array, index: g.index.array }, it.extras!.buildings.map((x) => x.walls), this.boxesOf(it))) : undefined;
  }

  /** The first wall that a way meets (`KerbSource.wallFrom`). */
  private wallFrom(x: number, y: number, z: number, dx: number, dz: number, most: number): number | undefined {
    const version = this.counters.loaded + this.counters.unloaded + this.footVersion;
    if (this.walled.version !== version) this.walled = { version, tiles: [...this.items.values()].flatMap((it) => (this.feetOf(it) ? [it] : [])) };
    let first = most;
    let known = false;
    for (const it of this.walled.tiles) {
      if (boxDistanceXz(it.box, x, z) > most * Math.hypot(dx, dz)) continue;
      known = true;
      first = Math.min(first, this.feetOf(it)!.wallFrom(x, y, z, dx, dz, first));
    }
    return known ? first : undefined;
  }

  /** The shade beside the buildings near the cameras (`FootSource.strips`). */
  private footStrips(eyes: readonly { x: number; z: number }[], reach: number, end: number, out: Strips[]): boolean {
    let whole = true;
    for (const it of this.items.values()) {
      const feet = eyes.some((e) => boxDistanceXz(it.box, e.x, e.z) <= reach) ? this.feetOf(it) : undefined;
      if (feet && !feet.near(eyes, reach, end, this.finestHeight, out)) whole = false;
    }
    return whole;
  }

  /** The street lamps give light: by night, where they can stand. */
  private get lampsShine(): boolean {
    return this.opts.graphics.dark && this.obstaclesStand;
  }

  /** The street lamps of one more view. */
  private addLights(): void {
    const lights = new StreetLights(this.opts.graphics.night);
    lights.setShare(this.lampShare);
    this.lights.push(lights);
    this.root.add(lights.mesh);
  }

  /** The street lamps shine around each view; `aim` shows those of one. */
  private updateLights(now: number): void {
    while (this.lights.length < this.views.length) this.addLights();
    this.spillsNear();
    for (let i = 0; i < this.views.length; i++) {
      const lights = this.lights[i]!;
      lights.setSpills(this.spills[i]!);
      lights.setPlaced(this.placed?.lamps ?? NO_LAMPS);
      lights.update(this.views[i]!, this.opts.quality(), this.streetSource, now);
    }
  }

  /** What the windows near each view light on the ground (the facades have some), worked out for one more building tile per frame; the same arrays while nothing changed. */
  private spillsNear(): readonly (readonly TileSpill[])[] {
    this.spills.length = Math.min(this.spills.length, this.views.length);
    const out = this.spilling;
    let busy = false;
    for (let i = 0; i < this.views.length; i++) {
      const v = this.views[i]!;
      out.length = 0;
      for (const it of this.buildingStyle === 'facades' ? this.items.values() : []) {
        const g = it.walls?.geometry;
        if (it.kind !== 'buildings' || it.state !== 'ready' || !it.facades || !g?.index || boxDistanceXz(it.box, v.x, v.z) > SPILL_REACH) continue;
        if ((!it.spill || it.spillStale) && !busy) {
          busy = true;
          it.spillStale = false;
          const spill = windowSpill(g.getAttribute('position').array, g.getAttribute('vtFacade').array, g.getAttribute('vtFacadeShape').array, g.index.array, this.terrainHeightAt, g.getAttribute('vtFacadeLook')?.array);
          // (the same light: the same object, so nothing is painted again)
          if (!it.spill || it.spill.spill.length !== spill.length || it.spill.spill.some((v, i) => v !== spill[i])) it.spill = { spill };
        }
        if (it.spill) out.push(it.spill);
      }
      const was = this.spills[i];
      if (!was || out.length !== was.length || out.some((s, k) => s !== was[k])) this.spills[i] = out.slice();
    }
    out.length = 0;
    return this.spills;
  }

  /** Whether any loaded building tile has facades (none: the package is older than the facades). */
  get facadeTiles(): number {
    let n = 0;
    for (const it of this.items.values()) if (it.kind === 'buildings' && it.facades) n++;
    return n;
  }

  /** The materials of a building tile's walls and roofs for the current look (the facade walls only where the tile has the attributes). */
  private setBuildingMaterials(it: Item): void {
    const facades = this.buildingStyle === 'facades';
    it.object?.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      if (m.userData.kind === 'building-roofs' || m.name === 'roofs') m.material = facades ? this.facadeMats.roofs : this.roofMat;
      else m.material = facades && it.facades ? this.facadeMats.walls : this.wallMat;
      this.depthFirst.add(m, m.material === this.facadeMats.walls);
    });
  }

  /** Switches the look of the ground; returns the look shown (the nearest the package has: version 1 shows its imagery as high, a package without land cover its imagery). */
  setLook(look: GroundLookId): GroundLookId {
    this.look = this.looks.includes(look) ? look : look === 'low' && this.looks.includes('high') ? 'high' : (this.looks[0] ?? 'high');
    this.tree.setLook(this.look);
    if (this.look === 'game') {
      this.groundLook ??= new GroundLook(this.opts.renderer.capabilities.getMaxAnisotropy());
      if (!this.vines) {
        this.vines = new Vines(this.groundLook.bare, (mat) => this.opts.graphics.fadeAtEdge(mat));
        this.groundLook.vineReach = this.vines.reach;
        this.root.add(this.vines.group);
      }
      this.showSeason();
    } else {
      this.vines?.clear();
      this.trees.clear();
      this.cards.clear();
    }
    this.trees.root.visible = this.cards.root.visible = this.plantsTrees;
    this.street.root.visible = this.obstaclesStand;
    if (this.look !== 'game') this.grass.clear();
    return this.look;
  }

  /** The street's objects (parked cars, lamps) can stand: they are placed by the game look's land cover, with or without trees. */
  get obstaclesStand(): boolean {
    return this.look === 'game';
  }

  /**
   * Which obstacles are drawn and stop the vehicle (obstacles.ts), at once; `awaited`: a vehicle waits until those near it can be placed (`drivableAt`), so every racer meets the same.
   * `race`: it waits for the land cover, which says where the ground beside the roads is hard (`hardGroundAt`).
   */
  setObstacles(rules: ObstacleRules, awaited = false, race = awaited): void {
    if (awaited && !this.obstaclesAwaited) this.objectsWait.length = 0;
    this.obstaclesAwaited = awaited;
    this.coverAwaited = race;
    this.street.setRules(rules);
    this.lampShare = rules.streetLamps.share;
    for (const lights of this.lights) lights.setShare(this.lampShare);
    this.network.railsSolid = rules.bridgeRails.solid;
    this.network.lowPathsOpen = rules.bridgeRails.solid && !rules.lowPathRails.solid;
    this.setIslands(rules.roundabouts.solid);
    if (rules.speedTables.solid !== this.speedTables.on) {
      this.speedTables.on = rules.speedTables.solid;
      // (the crossings on them go up or down)
      this.linesVersion++;
    }
    this.barriers.setRule('wall', rules.walls);
    this.fences.solid = rules.walls.solid;
    this.barriers.setRule('barrier', rules.barriers);
    for (const kind of ['island', 'island-barrier'] as const) this.barriers.setRule(kind, rules.islandWalls);
    for (const it of this.items.values()) if (it.barriers) this.showWalls(it);
  }

  /** Cuts out of a wall of the map what is gone now, from the whole wall. */
  private cutWall(wall: MapWall): MapWall {
    const { extras, geometry } = wall.whole ?? { extras: wall.extras, geometry: wall.mesh.geometry };
    const cut = this.goneWalls.length && !isBarrier(extras.walls) ? cutWalls(geometry, extras.sides, this.goneWalls) : undefined;
    // (what is not drawn now leaves the graphics card; it can come back)
    if (cut || wall.whole) wall.mesh.geometry.dispose();
    wall.mesh.geometry = cut?.geometry ?? geometry;
    return cut ? { extras: { ...extras, sides: cut.sides }, mesh: wall.mesh, whole: { extras, geometry } } : { extras, mesh: wall.mesh };
  }

  /** The garages of the extra objects that are there now: each frame, and at once when a race begins. */
  takeGarages(): void {
    if (this.garages && this.landmarks) this.garages.want(this.landmarks.garages());
  }

  /** Which garages may be open (garages.ts `allow`). */
  allowGarages(which: 'all' | readonly string[]): void {
    if (this.landmarks) this.landmarks.garagesAllowed = which;
    this.garages?.allow(which);
    // (one that is not allowed any more can leave its place to another one)
    this.takeGarages();
  }

  /** Garages opened or closed: the walls of the map that are loaded are cut again, and nothing grows in a new opening. */
  private garagesChanged(box: { minX: number; maxX: number; minZ: number; maxZ: number }): void {
    this.goneWalls = this.garages!.goneWalls();
    const wide = { minX: box.minX - 2, maxX: box.maxX + 2, minZ: box.minZ - 2, maxZ: box.maxZ + 2 };
    for (const it of this.items.values()) {
      if (!it.barriers) continue;
      // (a wall can reach out of its tile: one that is cut is always looked at again)
      const apart = it.box.minX > wide.maxX || it.box.maxX < wide.minX || it.box.minZ > wide.maxZ || it.box.maxZ < wide.minZ;
      if (apart && !it.barriers.some((w) => w.whole)) continue;
      it.barriers = it.barriers.map((w) => this.cutWall(w));
      if (it.state === 'ready') this.barriers.addTile(it.id, it.barriers);
    }
    this.trees.replant(wide);
    this.cards.replant(wide);
    this.groundChanged();
    this.closedVersion++;
  }

  private showWalls(it: Item): void {
    for (const { extras, mesh } of it.barriers ?? []) mesh.visible = this.barriers.isShown(extras.walls);
  }

  private makeWallMaterial(): WallMaterial {
    return this.inWorld(createWallMaterial(this.opts.renderer.capabilities.getMaxAnisotropy()));
  }

  /** The snow and the light of the world on a material of the walls. */
  private inWorld<T extends { material: Material }>(made: T): T {
    // (before the light of the world, as for the roofs)
    snowOn(made.material);
    this.opts.graphics.fadeAtEdge(made.material);
    return made;
  }

  /** Places the street's objects around (x, z) now, from all that is loaded: before the camera of `seat` is there, or before its vehicle that waited drives on. What stands around the others stays. */
  placeObstacles(x: number, z: number, seat = 0): void {
    if (this.obstaclesStand) this.street.place(seat, { x, y: this.terrainHeightAt(x, z) ?? this.views[seat]?.y ?? 0, z }, this.opts.quality(), this.streetSource, performance.now());
  }

  /** The finest tiles within `reach` of (x, z). */
  private finestNear(x: number, z: number, reach: number): TileNode[] {
    const out: TileNode[] = [];
    const visit = (list: readonly TileNode[]): void => {
      for (const n of list) {
        if (boxDistanceXz(n.box, x, z) > reach) continue;
        if (n.children.length) visit(n.children);
        else out.push(n);
      }
    };
    visit(this.tree.roots);
    return out;
  }

  /** Those with land cover: what `streetGround` and `hardGroundAt` read. */
  private coverNear(x: number, z: number, reach: number): TileNode[] {
    return this.finestNear(x, z, reach).filter((n) => this.hasGroundFile(n.id));
  }

  /** The trees stand: drawn (the game look with trees on), so their trunks can stop a vehicle. */
  get treesStand(): boolean {
    return this.plantsTrees;
  }

  /** The trees' budget at their detail level (they have no level off: `showTrees` switches them off). */
  private treeBudget(): TreeBudget {
    return (this.cards.likeNear ? PICTURE_BUDGETS : TREE_BUDGETS)[this.treeLevel()];
  }

  private treeLevel(): Quality {
    const q = this.opts.quality();
    const level = detailLevel(this.treeDetail, q, this.opts.graphics.inXr);
    return level === 'off' ? q : level;
  }

  private get plantsTrees(): boolean {
    return this.look === 'game' && this.treesOn;
  }

  /** Switches the trees on or off (off clears the planted ones). */
  set showTrees(on: boolean) {
    if (on === this.treesOn) return;
    this.treesOn = on;
    if (!on) {
      this.trees.clear();
      this.cards.clear();
    }
    this.trees.root.visible = this.cards.root.visible = this.plantsTrees;
  }

  get showTrees(): boolean {
    return this.treesOn;
  }

  /** Real leaves on the trees around the players (leafy-trees.ts) at the levels with textures, or the painted ones. */
  set photoLeaves(on: boolean) {
    if (on === this.leavesWanted) return;
    this.leavesWanted = on;
    // (they did not come: whoever switches them on again gives it another try)
    if (on && this.leavesMissing) this.leavesAsked = this.leavesMissing = false;
    this.trees?.setLeaves(on ? this.leaves : undefined);
  }

  get photoLeaves(): boolean {
    return this.leavesWanted;
  }

  /** Fetches the photographs of the leaves, when trees with them are first to be seen. */
  private askLeaves(): void {
    this.leavesAsked = true;
    void leafPhotos().then(async (t) => {
      this.leaves = t;
      this.leavesMissing = !t;
      if (!t || this.closed) return;
      this.trees.setLeaves(t);
      const shapes = this.trees.leafyShapes!;
      if (!this.leavesWanted) this.trees.setLeaves(undefined);
      this.treePictures = await takeTreePictures(this.opts.renderer, t, shapes);
      if (this.closed) this.freePictures();
    }).catch((e: unknown) => console.info(`no pictures of the trees: ${e instanceof Error ? e.message : String(e)}`));
  }

  private freePictures(): void {
    this.treePictures?.colour.dispose();
    this.treePictures?.normal.dispose();
    this.treePictures = undefined;
  }

  /** The season the trees show, at once: near trees, far cards and the forest beyond. Their places, sizes and trunks stay. */
  set treeSeason(season: TreeSeason) {
    if (season === this.season) return;
    this.season = season;
    this.showSeason();
  }

  get treeSeason(): TreeSeason {
    return this.season;
  }

  /** The generated trees beside the roads are drawn lower, so that one sees the mountains (a free drive), or in their full size (a race); near trees and far cards. The trunks stay. */
  set lowRoadside(low: boolean) {
    this.trees.lowRoadside = low;
  }

  private showSeason(): void {
    const bare = this.season === 'winter';
    this.trees.setBare(bare);
    this.cards.setBare(bare);
    this.grass.blooms = !bare;
    if (this.groundLook) this.groundLook.bare.value = bare ? 1 : 0;
  }

  /** The tree trunks that collide now within `reach` of (x, z) (tests). */
  trunksNear(x: number, z: number, reach: number): { x: number; z: number; y0: number; y1: number; r: number }[] {
    const out: { x: number; z: number; y0: number; y1: number; r: number }[] = [];
    if (this.plantsTrees) this.trees.trunksNear(x, z, reach, (tx, tz, y0, y1, r) => { if (Math.hypot(tx - x, tz - z) <= reach) out.push({ x: tx, z: tz, y0, y1, r }); });
    return out;
  }

  /**
   * A designer tool's tree edits (removed spots, placed trees): the cells over
   * `changed` (or all) are planted again. The edits are kept by the tool.
   */
  setTreeEdits(edits: TreeEdits | undefined, changed?: Box2 | readonly Box2[]): void {
    this.treeEdits = edits;
    for (const box of Array.isArray(changed) ? changed : [changed as Box2 | undefined]) {
      this.trees.replant(box);
      this.cards.replant(box);
    }
  }

  /** Plants the trees of `placed` when they changed: the cells over the new ones and those that are gone. */
  private takePlacedTrees(): void {
    const trees = this.placed?.trees ?? [];
    const before = this.treesPlaced;
    if (trees === before || (!trees.length && !before.length)) return;
    this.treesPlaced = trees;
    const [now, was] = [new Set(trees), new Set(before)];
    // (once for all in a square: a long row is one change)
    const boxes = new Map<string, Box2>();
    for (const t of [...trees.filter((t) => !was.has(t)), ...before.filter((t) => !now.has(t))]) {
      const [i, j] = [Math.floor(t.x / PLACED_SQUARE), Math.floor(t.z / PLACED_SQUARE)];
      boxes.set(`${i} ${j}`, { minX: i * PLACED_SQUARE, maxX: (i + 1) * PLACED_SQUARE, minZ: j * PLACED_SQUARE, maxZ: (j + 1) * PLACED_SQUARE });
    }
    this.setTreeEdits(this.treeEdits, [...boxes.values()]);
  }

  // ---------------------------------------------------------------- removed objects

  /** The 3D tree drawn now that the ray from `o` along the unit `dir` meets first within `far` m (game look only). */
  pickTree(o: Vector3, dir: Vector3, far: number): PickedTree | undefined {
    return this.plantsTrees ? this.trees.pickTree(o, dir, far) : undefined;
  }

  /**
   * The buildings removed by the player: hidden from the detailed tiles
   * (their triangles collapsed, so no drawing, shadow or collision) and from
   * the far boxes. Records are matched to a tile's buildings by id, then by
   * the centre of their plan (removals.ts `matchObjects`). Only the tiles
   * near a changed record are touched; tiles loaded later apply the list then.
   */
  setBuildingRemovals(list: readonly HiddenBuilding[]): void {
    const same = (a: HiddenBuilding, b: HiddenBuilding | undefined) => !!b && a.x === b.x && a.z === b.z && a.ref === b.ref;
    const before = new Map(this.buildingRemovals.map((h) => [h.key, h]));
    const after = new Map(list.map((h) => [h.key, h]));
    // a record that only took its id counts as unchanged (it was found already)
    const changed = [...list.filter((h) => !before.has(h.key) || (!same(h, before.get(h.key)) && !(before.get(h.key)!.ref === undefined && h.ref !== undefined))), ...this.buildingRemovals.filter((h) => !after.has(h.key))];
    this.buildingRemovals = [...list];
    if (!changed.length) return;
    for (const it of this.items.values()) if (it.object && (it.state === 'ready' || it.state === 'parsed')) this.hide(it, changed);
    this.showLandmarks();
  }

  /** Hides again what is not shown of a tile of buildings, when one of the `changed` ones is near it. */
  private hide(it: Item, changed: readonly { x: number; z: number }[]): void {
    if (!near(it.box, changed).length) return;
    if (it.kind === 'buildings') this.hideBuildings(it);
    else if (it.kind === 'far') this.hideFarBoxes(it);
  }

  /** The boxes of a building tile's buildings (measured once, before anything of it is hidden as removed). */
  private boxesOf(it: Item): Float32Array {
    it.boxes ??= buildingBoxes(it.walls?.geometry, it.roofs?.geometry, it.extras?.buildings ?? []);
    return it.boxes;
  }

  /** Puts the tile's triangles back as loaded (once something was hidden), or keeps them as loaded when something is about to be. */
  private resetIndices(it: Item, geometries: BufferGeometry[], hiding: boolean): void {
    if (it.base) {
      geometries.forEach((g, k) => (g.index!.array as unknown as { set(a: ArrayLike<number>): void }).set(it.base![k]!));
      for (const g of geometries) g.index!.needsUpdate = true;
    } else if (hiding) it.base = geometries.map((g) => g.index!.array.slice());
  }

  /**
   * Hides the buildings the house replaces and the removed ones in a
   * building tile (from its triangles as loaded) and gives it fresh
   * collision parts of about 250 m (each built on first use).
   */
  private hideBuildings(it: Item): void {
    const extras = it.extras;
    if (!extras) return;
    const walls = it.walls?.geometry;
    const roofs = it.roofs?.geometry;
    const geometries = [walls, roofs].filter((g): g is BufferGeometry => !!g?.index);
    this.leaveOut(it, []);
    this.dropFeet(it);
    delete it.under;
    const wanted = near(it.box, this.buildingRemovals);
    const cleared = near(it.box, this.landmarks?.cleared ?? []);
    this.resetIndices(it, geometries, wanted.length + cleared.length > 0);
    const removed = new Set<number>(cleared.length ? matchReplaced(cleared, this.boxList(it)).filter((j) => j >= 0) : []);
    if (wanted.length) {
      const boxes = this.boxesOf(it);
      const found = matchObjects(
        wanted,
        extras.buildings.map((b, i) => ({ ref: b.id, ...boxCentre(boxes, i) })),
        matchTolerance('building'),
      );
      found.forEach((j, i) => {
        if (j < 0) return;
        removed.add(j);
        if (wanted[i]!.ref === undefined) this.onBuildingResolved?.(wanted[i]!.key, extras.buildings[j]!.id);
      });
    }
    let count = 0;
    const gone = new Set(removed);
    extras.buildings.forEach((b, j) => {
      const egids = b.egids ?? (b.egid !== undefined ? [b.egid] : []);
      const house = egids.some((e) => this.hideEgidSet.has(e));
      if (house || removed.has(j)) {
        if (walls) degenerate(walls, b.walls);
        if (roofs) degenerate(roofs, b.roofs);
        if (house) this.hiddenIds.add(b.id);
        gone.add(j);
      } else count++;
    });
    it.removed = removed;
    it.gone = gone;
    delete it.spill;
    // (a building that comes back was perhaps hidden when the others got their ground; the same values are written again)
    delete it.grounded;
    it.count = count;
    // collision per group of about 250 m, built on first use
    for (let k = 0; this.opts.world.remove(`buildings/${it.id}/${k}`); k++);
    extras.groups.forEach((g, k) => {
      this.opts.world.add({
        name: `buildings/${it.id}/${k}`,
        box: { min: { x: g.min[0], y: g.min[1], z: g.min[2] }, max: { x: g.max[0], y: g.max[1], z: g.max[2] } },
        make: () => {
          const s = solidOf(it);
          const solid = new Collider([s.walls && rangeGeometry(s.walls, g.walls), s.roofs && rangeGeometry(s.roofs, g.roofs)].filter((x): x is BufferGeometry => !!x));
          return this.garages?.above(solid) ?? solid;
        },
      });
    });
  }

  /**
   * Shows each landmark whose model is there when every plain building that it stands for is drawn now, and leaves
   * exactly those out of the picture; else the plain ones are drawn, all of them. So it is one or the other in every
   * frame: never both, never none. When the player removed one of them, or put a house there, the landmark is gone and
   * what is left is plain. Beyond the detailed buildings the far boxes stand for it, as for every building.
   *
   * What is solid does not change: the landmark has the collision of the plain buildings, for everybody, whether its
   * model is there or not.
   *
   * An extra object that one of the player's own stands for (`insteadOf`, or `hidesBuildings` over it) is not shown, and its buildings do not come back.
   * Last, an object of the player's own can hide the plain buildings that it stands on (`hidesBuildings`): it takes none from a landmark.
   */
  private showLandmarks(): void {
    if (!this.landmarks) return;
    const out = new Map<Item, number[]>();
    for (const l of this.landmarks.ready) {
      // (one on free ground: the layer itself shows it)
      if (!l.replaces.length) continue;
      const found = new Set<number>();
      const there: [Item, number[]][] = [];
      let gone = !!l.ground || (l.rank <= 0 && !this.landmarks.previews);
      for (const [it, list] of this.tilesWith(l.replaces)) {
        list.forEach((j, k) => {
          if (j < 0) return;
          if (it.object?.visible) found.add(k);
          // (removed, or another one has taken its place: `ready` has the first in front)
          if (it.gone?.has(j) || out.get(it)?.includes(j)) gone = true;
        });
        there.push([it, list.filter((j) => j >= 0)]);
      }
      const show = !gone && found.size === l.replaces.length;
      // (one that an own object stands for keeps its buildings: no other model comes in its place)
      l.root.visible = show && !this.landmarks.isCovered(l);
      if (show) for (const [it, list] of there) out.set(it, [...(out.get(it) ?? []), ...list]);
    }
    for (const replaces of this.landmarks.hideCovered())
      for (const [it, list] of this.tilesWith(replaces)) {
        const before = out.get(it) ?? [];
        out.set(it, [...before, ...list.filter((j) => j >= 0 && !it.gone?.has(j) && !before.includes(j))]);
      }
    for (const ground of this.landmarks.hidingGrounds())
      for (const [it, list] of this.tilesUnder(ground)) {
        const before = out.get(it) ?? [];
        out.set(it, [...before, ...list.flatMap(({ j }) => (before.includes(j) ? [] : [j]))]);
      }
    for (const it of this.items.values()) if (it.kind === 'buildings' && it.state === 'ready') this.leaveOut(it, out.get(it) ?? []);
  }

  /** The loaded building tiles, with those of their buildings that an object of the player's own stands on (measured once for each place; not those that are gone). */
  private *tilesUnder(g: ObjectGround): Generator<[Item, readonly { j: number; share: number }[]]> {
    for (const it of this.items.values()) {
      if (it.kind !== 'buildings' || it.state !== 'ready' || !it.extras) continue;
      it.under ??= new WeakMap();
      let list = it.under.get(g);
      if (!list) {
        const { walls, roofs } = solidOf(it);
        // (the boxes of the groups are those of the buildings themselves, which can go beyond the tile)
        const near = it.extras.groups.some(({ min, max }) => nearBox({ minX: min[0], minZ: min[2], maxX: max[0], maxZ: max[2] }, g.x, g.z, groundReach(g)));
        const boxes = near ? this.boxesOf(it) : undefined;
        list = !boxes ? [] : it.extras.buildings.flatMap((b, j) => {
          const share = it.gone?.has(j) ? undefined : shareUnder(() => buildingPlan(walls, roofs, b), boxes, j, g);
          return share === undefined ? [] : [{ j, share }];
        });
        it.under.set(g, list);
      }
      yield [it, list];
    }
  }

  /** The plain buildings that an object of the player's own stands on (plugins.ts `PluginObjects.buildingsUnder`); undefined: it is not drawn, or the buildings there are not loaded, or cannot be read. */
  buildingsUnder(id: string): BuildingUnder[] | undefined {
    const g = this.landmarks?.ownGround(id);
    if (!g) return undefined;
    const there = (t: LayerTile): boolean => {
      const it = this.items.get(`buildings:${t.id}`);
      return it?.state === 'ready' && !!it.extras;
    };
    if (this.buildingTiles.some((t) => nearBox(t.box, g.x, g.z, groundReach(g) + BUILDING_REACH) && !there(t))) return undefined;
    const cm = (v: number): number => Math.round(v * 100) / 100;
    const { e0, n0 } = this.origin;
    return [...this.tilesUnder(g)].flatMap(([it, list]) =>
      list.map(({ j, share }) => {
        const { min, max, ref } = this.describeBuilding(it, j, 0);
        return { id: ref, at: [cm(e0 + (min.x + max.x) / 2), cm(n0 - (min.z + max.z) / 2)] as const, size: [cm(max.x - min.x), cm(max.z - min.z)] as const, height: cm(max.y - min.y), share };
      }),
    );
  }

  /** The buildings of a tile with their places and sizes. */
  private boxList(it: Item): BuildingBox[] {
    const boxes = this.boxesOf(it);
    return it.extras!.buildings.map((b, i) => ({ ref: b.id, ...boxCentre(boxes, i), w: boxes[i * BOX_STRIDE + 3]! - boxes[i * BOX_STRIDE]!, d: boxes[i * BOX_STRIDE + 5]! - boxes[i * BOX_STRIDE + 2]! }));
  }

  /** The building tiles near these buildings, with the index of each in the tile, or -1. */
  private tilesWith(replaces: readonly BuildingBox[]): [Item, number[]][] {
    const out: [Item, number[]][] = [];
    for (const it of this.items.values()) {
      if (it.kind !== 'buildings' || it.state !== 'ready' || !it.extras || !replaces.some((r) => nearBox(it.box, r.x, r.z, r.w + r.d))) continue;
      it.landmarks ??= new WeakMap();
      let list = it.landmarks.get(replaces);
      if (!list) {
        list = matchReplaced(replaces, this.boxList(it));
        it.landmarks.set(replaces, list);
      }
      out.push([it, list]);
    }
    return out;
  }

  /** Draws a building tile without these of its buildings; they stay solid, and the player can still point at them. */
  private leaveOut(it: Item, list: readonly number[]): void {
    const key = list.join();
    if ((it.leftOut ?? '') === key) return;
    it.leftOut = key;
    this.dropFeet(it);
    const walls = it.walls?.geometry;
    const roofs = it.roofs?.geometry;
    if (it.solid) {
      for (const [drawn, solid] of [[walls, it.solid.walls], [roofs, it.solid.roofs]] as const) {
        if (!drawn?.index || !solid?.index) continue;
        (drawn.index.array as Uint32Array).set(solid.index.array as Uint32Array);
        drawn.index.needsUpdate = true;
      }
    } else it.solid = { ...(walls ? { walls: solidCopy(walls) } : {}), ...(roofs ? { roofs: solidCopy(roofs) } : {}) };
    if (!list.length) delete it.solid;
    for (const j of list) {
      const b = it.extras!.buildings[j]!;
      if (walls) degenerate(walls, b.walls);
      if (roofs) degenerate(roofs, b.roofs);
    }
    it.spillStale = true;
  }

  /** Hides the far boxes under the house and those of the removed buildings (the box whose top's centre is nearest the building's, within half its size, at least 3 m). */
  private hideFarBoxes(it: Item): void {
    const geometries: BufferGeometry[] = [];
    it.object?.traverse((o) => {
      if ((o as Mesh).isMesh && (o as Mesh).geometry.index) geometries.push((o as Mesh).geometry);
    });
    const g = geometries[0];
    if (!g) return;
    const wanted = near(it.box, [...this.buildingRemovals, ...(this.landmarks?.cleared ?? [])]);
    const rings = this.houseRings(it.box);
    if (!wanted.length && !rings.length && !it.base) return;
    this.resetIndices(it, [g], wanted.length > 0 || rings.length > 0);
    for (const ring of rings) hideBoxesInside(g, ring);
    it.farCentres ??= farBoxCentres(g.getAttribute('position').array);
    for (const h of wanted) {
      const k = nearestFarBox(it.farCentres, h.x, h.z, Math.min(10, Math.max(3, Math.min(h.w, h.d) / 2)));
      if (k >= 0) degenerate(g, [k * FAR_BOX_TRIANGLES, FAR_BOX_TRIANGLES]);
    }
    g.index!.needsUpdate = true;
  }

  /** What is known of building `i` of a loaded tile. */
  private describeBuilding(it: Item, i: number, distance: number): PickedBuilding {
    const boxes = this.boxesOf(it);
    const o = i * BOX_STRIDE;
    return {
      tile: it.id,
      index: i,
      ref: it.extras!.buildings[i]!.id,
      distance,
      min: new Vector3(boxes[o]!, boxes[o + 1]!, boxes[o + 2]!),
      max: new Vector3(boxes[o + 3]!, boxes[o + 4]!, boxes[o + 5]!),
      hull: buildingHull(solidOf(it).walls, solidOf(it).roofs, it.extras!.buildings[i]!),
    };
  }

  /** The shown building that the ray from `o` along the unit `dir` meets first within `far` m (not a removed one). */
  pickBuilding(o: Vector3, dir: Vector3, far: number): PickedBuilding | undefined {
    let best: { it: Item; i: number; d: number } | undefined;
    const tileBox = new Float32Array(BOX_STRIDE);
    for (const it of this.items.values()) {
      if (it.kind !== 'buildings' || it.state !== 'ready' || !it.object?.visible || !it.extras) continue;
      const b = it.box;
      tileBox.set([b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ]);
      if (rayBox(o, dir, tileBox, 0, far) === Infinity) continue;
      const boxes = this.boxesOf(it);
      const hits: [number, number][] = [];
      for (let i = 0; i < it.extras.buildings.length; i++) {
        if (it.removed?.has(i)) continue;
        const t = rayBox(o, dir, boxes, i, far);
        if (t < Infinity) hits.push([t, i]);
      }
      hits.sort((p, q) => p[0] - q[0]);
      for (const [t, i] of hits) {
        if (best && t > best.d) break;
        const d = rayBuilding(o, dir, solidOf(it).walls, solidOf(it).roofs, it.extras.buildings[i]!, far);
        if (d < (best?.d ?? Infinity)) best = { it, i, d };
      }
    }
    return best && this.describeBuilding(best.it, best.i, best.d);
  }

  /** The loaded buildings whose box holds (x, z) in plan, without the removed ones; `area`: that of the box, m². */
  private *boxedAt(x: number, z: number): Generator<{ it: Item; i: number; b: TileBuilding; area: number }> {
    for (const it of this.items.values()) {
      if (it.kind !== 'buildings' || (it.state !== 'ready' && it.state !== 'parsed') || !it.extras || !nearBox(it.box, x, z, 0)) continue;
      const boxes = this.boxesOf(it);
      for (let i = 0; i < it.extras.buildings.length; i++) {
        const o = i * BOX_STRIDE;
        if (it.removed?.has(i) || x < boxes[o]! || x > boxes[o + 3]! || z < boxes[o + 2]! || z > boxes[o + 5]!) continue;
        yield { it, i, b: it.extras.buildings[i]!, area: (boxes[o + 3]! - boxes[o]!) * (boxes[o + 5]! - boxes[o + 2]!) };
      }
    }
  }

  /** The loaded building whose plan holds (x, z) (the smallest, if several), not a removed one. */
  buildingAt(x: number, z: number): PickedBuilding | undefined {
    let best: { it: Item; i: number; area: number } | undefined;
    for (const { it, i, b, area } of this.boxedAt(x, z)) {
      if (best && area >= best.area) continue;
      if (insideConvex(buildingHull(solidOf(it).walls, solidOf(it).roofs, b), x, z)) best = { it, i, area };
    }
    return best && this.describeBuilding(best.it, best.i, 0);
  }

  /** Whether a point is inside a loaded building or landmark: under its roof and between its walls. */
  insideBuilding(x: number, y: number, z: number): boolean {
    const p = new Vector3(x, y, z);
    for (const { it, b } of this.boxedAt(x, z)) if (insideBuilding(p, solidOf(it).walls, solidOf(it).roofs, b)) return true;
    return !!this.landmarks?.solidAt(x, y, z);
  }

  /** The highest point of the whole building or landmark at (x, z), not only of the roof there; undefined: none, or it is not loaded. */
  objectTopAt(x: number, z: number): number | undefined {
    return highest(this.buildingAt(x, z)?.max.y, this.landmarkTopAt(x, z));
  }

  /** The same of a landmark only: a plain building is none. */
  landmarkTopAt(x: number, z: number): number | undefined {
    return this.landmarks?.topAt(x, z, (px, pz) => this.buildingAt(px, pz)?.max.y);
  }

  /** No imagery lies under the tile (the national base): the imagery looks show the game ground there. */
  private noImagery(id: string): boolean {
    return ((this.tree.byId.get(id)?.flags ?? 0) & TILE_FLAG_NO_IMAGERY) !== 0;
  }

  private hasGroundFile(id: string): boolean {
    return !!this.manifest.ground && ((this.tree.byId.get(id)?.flags ?? 0) & TILE_FLAG_GROUND) !== 0;
  }

  /** The finest tile at (x, z), and where in it the point is (0–1 from its north-west corner). */
  private coverAt(x: number, z: number): CoverPlace | undefined {
    const inside = (t: TileNode) => x >= t.box.minX && x < t.box.maxX && z >= t.box.minZ && z < t.box.maxZ;
    let n = this.tree.roots.find(inside);
    while (n?.children.length) n = n.children.find(inside);
    return n && { node: n, u: (x - n.box.minX) / (n.box.maxX - n.box.minX), v: (z - n.box.minZ) / (n.box.maxZ - n.box.minZ) };
  }

  /** The hard ground at (x, z) by the land cover, for races: squares, car parks, yards; undefined on open ground, and where it is not loaded. */
  private hardGroundAt(x: number, z: number): RoadSurface | undefined {
    const at = this.coverAt(x, z);
    const ground = at && this.readyGround(at.node.id);
    return ground && hardGroundIn(ground, at);
  }

  /** The land cover at (x, z) is loaded, or it will not come: there is none, it is lost, or nothing asks for it (an imagery look without trees). */
  coverKnownAt(x: number, z: number): boolean {
    const id = this.coverAt(x, z)?.node.id;
    if (id === undefined || !this.hasGroundFile(id) || (this.look !== 'game' && !this.plantsTrees)) return true;
    return !!this.readyGround(id) || this.isLost(groundKey(id));
  }

  /** The height of the finest ground that is loaded at (x, z). */
  groundHeight(x: number, z: number): number | undefined {
    return this.finestHeight(x, z);
  }

  /** What water can mirror (water-mirror.ts). */
  mirrored(x: number, z: number, reach: number): Object3D[] {
    return mirroredOf(this.items.values(), [this.trees.root, this.cards.root, this.landmarks?.root], x, z, reach);
  }

  /** This map for the mirror in its water; undefined in the looks with an image, whose water mirrors nothing. */
  get water(): WaterWorld | undefined {
    return this.look === 'game' ? this : undefined;
  }

  /** The land cover has more than `share` of water at (x, z); false where it is not loaded (the aerial image needs none). */
  waterAt(x: number, z: number, share = 0.3): boolean {
    const c = this.coverAt(x, z);
    const g = c && this.readyGround(c.node.id);
    if (!c || !g) return false;
    return groundShare(g, 'water', Math.min(g.size - 1, Math.floor(c.u * g.size)), Math.min(g.size - 1, Math.floor(c.v * g.size))) > share;
  }

  /** What the land cover says beside a street: the paved share, and the room to the nearest building or road; undefined where it is not loaded, or nothing may stand. */
  private streetGround(x: number, z: number): StreetGround | undefined {
    // (nor a lamp or a car on the tracks beside a street)
    if (this.closedAt(x, z) || this.rails?.onBallast(x, z, BALLAST_HALF)) return undefined;
    const c = this.coverAt(x, z);
    const g = c && this.readyGround(c.node.id);
    if (!c || !g) return undefined;
    const { u, v } = c;
    const clear = clearanceAt(g, u, v, 0);
    const px = Math.min(g.size - 1, Math.floor(u * g.size));
    const py = Math.min(g.size - 1, Math.floor(v * g.size));
    return clear === undefined ? undefined : { paved: groundShare(g, 'asphalt', px, py), clear };
  }

  /** The finest land cover over a square, for the vines; undefined while a part of it is not loaded. */
  private vineTiles(box: { minX: number; maxX: number; minZ: number; maxZ: number }): VineTile[] | undefined {
    const out: VineTile[] = [];
    let whole = true;
    const visit = (list: readonly TileNode[]): void => {
      for (const n of list) {
        if (n.box.maxX <= box.minX || n.box.minX >= box.maxX || n.box.maxZ <= box.minZ || n.box.minZ >= box.maxZ) continue;
        if (n.children.length) visit(n.children);
        else {
          const it = this.items.get(groundKey(n.id));
          if (it?.state === 'ready' && it.ground) out.push({ ground: it.ground, box: n.box });
          else if (it?.state !== 'missing') whole = false;
        }
      }
    };
    visit(this.tree.roots);
    return whole ? out : undefined;
  }

  /** What the blades of grass ask of the ground: the share of grass, the room to roads, buildings and paths, the height. */
  private grassGround(x: number, z: number): GrassGround | undefined {
    const c = this.coverAt(x, z);
    const g = c && this.readyGround(c.node.id);
    const y = this.terrainHeightAt(x, z);
    if (!c || !g || y === undefined) return undefined;
    // (with its height: the grass asks it under the camera too)
    if (this.closedAt(x, z) || this.rails?.onBallast(x, z, BALLAST_HALF) || this.grassMask?.bare(x, z)) return bareGround(y);
    const { u, v } = c;
    const at = Math.min(g.size - 1, Math.floor(v * g.size)) * g.size + Math.min(g.size - 1, Math.floor(u * g.size));
    const o = at * 4;
    let other = 0;
    for (let k = 0; k < 4; k++) other += g.a[o + k]! + g.b[o + k]!;
    return { grass: 1 - other / 255, forest: g.a[o]! / 255, clear: Math.min(clearanceAt(g, u, v, 0) ?? 9, clearanceAt(g, u, v, 1) ?? 9), y, ...(g.lawn && g.lawn[at]! > 127 ? { lawn: true } : {}) };
  }

  /** The ground item of tile `id` once decoded. */
  private readyGround(id: string): GroundTile | undefined {
    const it = this.items.get(groundKey(id));
    return it?.state === 'ready' ? it.ground : undefined;
  }

  /**
   * The trees' cells within `radius` of (x, z): the finest tiles (500 m) for
   * the 3D trees, with their own land cover; the tiles one level up (1 km)
   * for the cards, with the finest land cover loaded over them (their
   * children's where all four are loaded, else the tile's own or an
   * ancestor's).
   */
  private treeCellsNear(x: number, z: number, radius: number, kind: 'leaf' | 'card'): CellRequest[] {
    const leaf = this.manifest.levels.length - 1;
    const level = kind === 'leaf' ? leaf : leaf - 1;
    const out: CellRequest[] = [];
    const visit = (list: TileNode[]) => {
      for (const t of list) {
        if (boxDistance(t.box, x, t.box.minY, z) > radius) continue;
        if (t.level < level) {
          visit(t.children);
          continue;
        }
        if (kind === 'leaf') {
          if (!this.hasGroundFile(t.id)) continue;
          const g = this.readyGround(t.id);
          const ground = g && [{ box: t.box, ground: g }];
          // in quarters: a cell is drawn in one level of detail, so a small one spends the fine shapes only near the camera
          const w = (t.box.maxX - t.box.minX) / LEAF_CELLS;
          const d = (t.box.maxZ - t.box.minZ) / LEAF_CELLS;
          for (let j = 0; j < LEAF_CELLS; j++)
            for (let i = 0; i < LEAF_CELLS; i++) {
              const box = { minX: t.box.minX + i * w, maxX: i + 1 === LEAF_CELLS ? t.box.maxX : t.box.minX + (i + 1) * w, minZ: t.box.minZ + j * d, maxZ: j + 1 === LEAF_CELLS ? t.box.maxZ : t.box.minZ + (j + 1) * d };
              if (Math.hypot(Math.max(box.minX - x, 0, x - box.maxX), Math.max(box.minZ - z, 0, z - box.maxZ)) <= radius) out.push({ id: `${t.id}/${i}${j}`, box, ground, groundLevel: t.level });
            }
          continue;
        }
        const pieces: GroundPiece[] = [];
        let fineQuarters = 0;
        for (const [i, c] of t.children.entries()) {
          const g = this.readyGround(c.id);
          if (!g) continue;
          pieces.push({ box: c.box, ground: g });
          fineQuarters |= 1 << i;
        }
        let groundLevel = leaf;
        if (pieces.length < 4) {
          let a: TileNode | undefined = t;
          while (a && !this.readyGround(a.id)) a = a.parent;
          groundLevel = a?.level ?? -1;
          if (a) pieces.push({ box: a.box, ground: this.readyGround(a.id)! });
        }
        out.push({ id: t.id, box: t.box, ground: groundLevel >= 0 ? pieces : undefined, groundLevel, fineQuarters });
      }
    };
    visit(this.tree.roots);
    return out;
  }

  /** The finest loaded terrain tile covering all of `box`: its heights and level (for planting trees). */
  private heightsOver(box: Box2): { at: (x: number, z: number) => number | undefined; level: number } | undefined {
    const cx = (box.minX + box.maxX) / 2;
    const cz = (box.minZ + box.maxZ) / 2;
    let best: Item | undefined;
    let level = -1;
    let list = this.tree.roots;
    for (;;) {
      const n = list.find((t) => t.box.minX <= box.minX + 1e-6 && t.box.maxX >= box.maxX - 1e-6 && t.box.minZ <= box.minZ + 1e-6 && t.box.maxZ >= box.maxZ - 1e-6 && cx >= t.box.minX && cx <= t.box.maxX && cz >= t.box.minZ && cz <= t.box.maxZ);
      if (!n) break;
      const it = this.items.get(`terrain:${n.id}`);
      if (it?.state === 'ready' && it.heights) {
        best = it;
        level = n.level;
      }
      list = n.children;
    }
    const h = best?.heights;
    return h && { at: (x, z) => h.at(x, z), level };
  }

  // ---------------------------------------------------------------- per frame

  /**
   * How urgent a tile is for the view that needs it most: `base`, its distance, `extra`, and `behind` when it is not in
   * that view (a smaller number loads first).
   */
  private urgency(box: Box3Like, base: number, extra: number, behind: number): number {
    let least = Infinity;
    for (let i = 0; i < this.views.length; i++) {
      const v = this.views[i]!;
      least = Math.min(least, base + boxDistance(box, v.x, v.y, v.z) * (v.yields ? FLYER.times : 1) + extra + (v.inView(box) ? 0 : behind) + (v.yields ? FLYER.later : 0));
    }
    return least;
  }

  /** The same for what is around the people (not their cameras), by the distance in plan. */
  private nearness(box: Box3Like): number {
    let least = Infinity;
    for (const { focus, yields } of this.views) least = Math.min(least, boxDistanceXz(box, focus.x, focus.z) * (yields ? FLYER.times : 1) + (yields ? FLYER.later : 0));
    return least;
  }

  /** Whether only somebody in the air wants what is in `box`, not somebody who drives within `reach` of it. */
  private onlyFlyer(box: Box3Like, reach: number): boolean {
    return this.views.some((v) => v.yields) && !this.views.some((v) => !v.yields && boxDistanceXz(box, v.focus.x, v.focus.z) <= reach);
  }

  /**
   * One frame for all `views` together: there is one choice of tiles, one queue and one budget. So it is called once,
   * with everybody who plays: what a view that is left out needs is not wanted any more, and its loads are cancelled.
   */
  update(views: readonly WorldView[], now: number, worldNow = now): void {
    if (this.closed || !views.length) return;
    this.frame++;
    const low = this.opts.quality() === 'low' || this.opts.quality() === 'lowest';
    this.facadeMats.setLow(low);
    this.depthFirst.on = !low;
    this.trees?.setPlain(low);
    if (!low && this.leavesWanted && !this.leavesAsked && this.plantsTrees) this.askLeaves();
    this.cards?.setPictures(low || !this.leavesWanted ? undefined : this.treePictures);
    followViews(this.views, views, this.viewHeight ?? this.opts.renderer.getDrawingBufferSize(this.size).y, now);
    const { focuses } = this;
    focuses.length = 0;
    for (let i = 0; i < this.views.length; i++) focuses.push(this.views[i]!.focus);
    this.treeView.now = now;
    this.treeView.worldNow = worldNow;
    this.street.setTime(worldNow);
    if (this.street.runInto(this.views, worldNow)) this.opts.graphics.renewShadows();
    const b = this.budget;
    const fresh = !this.choiceHolds(now);
    const { wanted, needed } = fresh ? this.choose(now, b) : this.choice!;

    // uploads: a few per frame, most urgent first
    this.landmarks?.update(this.views, b.buildingRadius);
    this.takeGarages();
    const parsed = [...this.items.values()].filter((it) => it.state === 'parsed').sort((a, z) => a.priority - z.priority);
    let uploads = 0;
    let made = false;
    const t0 = performance.now();
    for (const it of parsed) {
      if (it.kind !== 'lines' && it.kind !== 'objects' && (needed ? performance.now() - t0 > COVERED_BUDGET_MS : uploads >= b.uploadsPerFrame || performance.now() - t0 > 6)) break;
      this.makeReady(it);
      made = true;
      if (it.textures.length) uploads++;
    }

    this.groundOpenings(needed ? COVERED_BUDGET_MS : OPENINGS_MS);
    this.footShade.update(this.views, this.opts.quality(), this.footSource, needed ? COVERED_BUDGET_MS : FEET_MS, !!needed);
    if (fresh || made) this.applyVisibility(wanted);
    // (in every frame: previews go when a race starts)
    this.showLandmarks();
    this.thinTerrain();
    this.tunnels?.update(this.views, needed ? COVERED_BUDGET_MS : TUNNEL_BUILD_MS);
    this.garages?.update(this.views);
    this.tracks?.update(this.views, this.opts.quality());
    this.overhead?.update(this.views, this.opts.quality(), this.lineSource, this.obstaclesStand && this.streetDetails);
    this.takePlacedTrees();
    if (this.plantsTrees) {
      const tb = this.treeBudget();
      // planting shares about 2 ms per frame, the 3D trees first
      const ms = needed ? COVERED_BUDGET_MS : 2;
      this.treeView.covered = !!needed;
      const spent = this.trees.update(this.treeView, tb, this.treeSource, ms);
      this.cards.update(this.treeView, tb, this.treeSource, Math.max(0.5, ms - spent));
    }
    if (this.opts.graphics.snowLies) this.rimRoofs();
    if (this.obstaclesStand) this.street.update(this.views, this.opts.quality(), this.streetSource, now, this.picture.whole > 0 && !this.street.current(this.streetSource));
    this.speedTableLayer.update(this.views, STREET_REACH[this.opts.quality()], this.linesVersion);
    while (this.lights.length > this.views.length) this.lights.pop()!.dispose();
    if (this.lampsShine) this.updateLights(now);
    else for (const lights of this.lights) lights.off();
    if (this.look === 'game') this.grass.update(this.views, detailLevel(this.grassDetail, this.opts.quality(), this.opts.graphics.inXr, GRASS_BY_QUALITY), this.grassSource, needed && COVERED_BUDGET_MS);
    if (this.look === 'game') this.vines?.update(this.views, detailLevel(this.grassDetail, this.opts.quality(), this.opts.graphics.inXr, VINES_BY_QUALITY), this.vineSource, needed && COVERED_BUDGET_MS);
    this.aim(0);
    if (needed) this.lookAtPicture(needed);
    for (const view of this.watched.keys()) this.lookAtView(view, wanted, now);
    if (fresh) this.unload(wanted, b);
    if (this.settleWaiters.length) {
      const done = this.settledCount(wanted);
      for (const w of this.settleWaiters) {
        w.onProgress?.(done, wanted.size);
        if (now > w.until || done === wanted.size) w.resolve();
      }
      this.settleWaiters = this.settleWaiters.filter((w) => !(now > w.until || done === wanted.size));
    }
  }

  /** Whether the choice of tiles of the last frames still serves: nothing was loaded or dropped since, and nobody moved or turned much. */
  private choiceHolds(now: number): boolean {
    const c = this.choice;
    // (behind a screen, and while somebody waits for the tiles, every frame counts)
    if (!c || c.needed || this.covered || this.watched.size || this.settleWaiters.length) return false;
    return now >= c.at && now - c.at < CHOICE_MS && c.views === this.views.length && !this.views.some((v) => v.strayed);
  }

  /** Chooses the tiles to have and to draw, starts the loads that are missing and cancels those that nobody wants any more. */
  private choose(now: number, b: StreamBudget): Choice {
    const { focuses } = this;
    const ready = (id: string) => this.items.get(`terrain:${id}`)?.state === 'ready';
    const sel = selectTerrain(this.tree, this.views, { tau: b.tau, hysteresis: HYSTERESIS, outOfView: 4, minRefine: { level: this.fittedLevel, distance: b.roadRadius }, budgetBytes: b.terrainBytes, horizon: b.horizon }, ready, this.refined);
    this.refined = sel.refined;
    const before = this.display;
    this.display = new Set(sel.display.map((t) => t.id));
    if (before.size !== this.display.size || [...this.display].some((id) => !before.has(id))) this.drawnVersion++;
    this.lastSelection = { terrainWanted: sel.want.length, tau: sel.tau, bytes: sel.bytes ?? 0 };

    // what to have loaded, with priorities (smaller first)
    const wanted: Wanted = new Map();
    sel.want.forEach((t: TileNode, i) => {
      // coarse levels first (they stand in for the rest), then by distance; the selection order breaks ties
      wanted.set(`terrain:${t.id}`, { kind: 'terrain', id: t.id, file: t.file, box: t.box, priority: this.urgency(t.box, t.level * 400, i * 1e-3, 3000), bytes: t.bytes });
    });
    const loaded = (key: string) => this.items.has(key);
    for (const [kind, tiles, radius, extra] of [
      ['buildings', this.buildingTiles, b.buildingRadius, 500],
      ['far', this.farTiles, this.farBuildings ? b.farRadius : -1, 1500],
      ['roads', this.roadTiles, b.roadRadius, 300],
      ['walls', this.wallTiles, Math.min(b.roadRadius, WALLS_RADIUS), 350],
    ] as const)
      for (const t of selectLayer(tiles, this.views, radius, HYSTERESIS, (id) => loaded(`${kind}:${id}`))) wanted.set(`${kind}:${t.id}`, { kind, id: t.id, file: t.file, box: t.box, priority: this.urgency(t.box, 0, extra, 2000), bytes: 0 });
    // centrelines around the players (walker or car), not the cameras
    for (const t of selectLayer(this.lineTiles, focuses, LINES_RADIUS, HYSTERESIS, (id) => loaded(`lines:${id}`)))
      wanted.set(`lines:${t.id}`, { kind: 'lines', id: t.id, file: t.file, box: t.box, priority: this.nearness(t.box) * 0.5, bytes: 0 });
    // and those a vehicle there waits for (drivableAt), whatever their height
    for (const t of this.lineTiles)
      if (nearestDistanceXz(t.box, focuses) <= DRIVE_LINES_REACH && !wanted.has(`lines:${t.id}`)) wanted.set(`lines:${t.id}`, { kind: 'lines', id: t.id, file: t.file, box: t.box, priority: this.onlyFlyer(t.box, DRIVE_LINES_REACH) ? FLYER.later : 0, bytes: 0 });
    // the walls that stop it there
    for (const t of this.wallTiles)
      if (nearestDistanceXz(t.box, focuses) <= DRIVE_WALLS_REACH) wanted.set(`walls:${t.id}`, { kind: 'walls', id: t.id, file: t.file, box: t.box, priority: this.onlyFlyer(t.box, DRIVE_WALLS_REACH) ? FLYER.later : 0, bytes: 0 });
    for (const t of this.buildingTiles)
      if (nearestDistanceXz(t.box, focuses) <= DRIVE_BUILDINGS_REACH && !wanted.has(`buildings:${t.id}`)) wanted.set(`buildings:${t.id}`, { kind: 'buildings', id: t.id, file: t.file, box: t.box, priority: this.onlyFlyer(t.box, DRIVE_BUILDINGS_REACH) ? FLYER.later : 0, bytes: 0 });
    // what is mapped beside all of them, and a little beyond
    for (const t of selectLayer(this.objectTiles, focuses, LINES_RADIUS + OBJECTS_MARGIN, HYSTERESIS, (id) => loaded(`objects:${id}`)))
      wanted.set(`objects:${t.id}`, { kind: 'objects', id: t.id, file: t.file, box: t.box, priority: this.nearness(t.box) * 0.5, bytes: 0 });
    for (const t of this.objectTiles)
      if (nearestDistanceXz(t.box, focuses) <= DRIVE_LINES_REACH + OBJECTS_MARGIN && !wanted.has(`objects:${t.id}`)) wanted.set(`objects:${t.id}`, { kind: 'objects', id: t.id, file: t.file, box: t.box, priority: this.onlyFlyer(t.box, DRIVE_LINES_REACH + OBJECTS_MARGIN) ? FLYER.later : 0, bytes: 0 });
    // roots stay (those within the horizon)
    for (const r0 of this.tree.roots) if (nearestDistanceXz(r0.box, this.views) <= b.horizon) wanted.set(`terrain:${r0.id}`, { kind: 'terrain', id: r0.id, file: r0.file, box: r0.box, priority: -1, bytes: r0.bytes });
    // the finest ground beside the buildings near each camera, for their doors and windows
    const doors = this.doorTiles;
    doors.clear();
    for (const v of this.views) {
      const reach = this.openingsReach(v);
      const near = reach ? [...wanted.values()].filter((w) => w.kind === 'buildings' && boxDistanceXz(w.box, v.x, v.z) <= reach) : [];
      for (const t of near.length ? this.finestNear(v.x, v.z, reach) : []) {
        const priority = boxDistanceXz(t.box, v.x, v.z) + 1000 + (v.inView(t.box) ? 0 : 3000) + (v.yields ? FLYER.later : 0);
        const had = wanted.get(`terrain:${t.id}`);
        if (had) {
          // (the drawn ones keep their order; one that is there for another view's doors is as urgent as for the nearer)
          if (doors.has(t.id)) had.priority = Math.min(had.priority, priority);
        } else if (near.some((w) => boxesMeet(w.box, t.box, 0))) {
          doors.add(t.id);
          wanted.set(`terrain:${t.id}`, { kind: 'terrain', id: t.id, file: t.file, box: t.box, priority, bytes: t.bytes });
        }
      }
    }
    // the land cover of the wanted terrain tiles in the game look (and of tiles loaded without their image), and the trees' cells near the cameras
    const ground = this.manifest.ground;
    if (ground) {
      const want = (t: TileNode, priority: number) => {
        if (this.hasGroundFile(t.id)) wanted.set(groundKey(t.id), { kind: 'ground', id: t.id, file: tileFile(ground.files, t), box: t.box, priority, bytes: 0 });
      };
      for (const [key, w] of [...wanted]) {
        if (w.kind !== 'terrain') continue;
        const it = this.items.get(key);
        if (this.look === 'game' || (it && it.hasImage === false) || this.noImagery(w.id)) want(this.tree.byId.get(w.id)!, w.priority + 0.5);
        // back in the imagery look: tiles loaded without their image are loaded again with it
        if (this.look !== 'game' && it?.state === 'ready' && it.hasImage === false) wanted.set(UPGRADE + w.id, { ...w, priority: w.priority + 1 });
      }
      // by night, what says where the lamps stand as far as they shine (most of it is there for the trees)
      if (this.lampsShine)
        for (const { x, z, yields } of this.views)
          for (const n of this.coverNear(x, z, LIGHT_REACH[this.opts.quality()])) {
            const priority = boxDistanceXz(n.box, x, z) + 200 + (yields ? FLYER.later : 0);
            if ((wanted.get(groundKey(n.id))?.priority ?? Infinity) > priority) want(n, priority);
          }
      // what the vehicle of a race waits for (drivableAt), whatever level of the terrain is drawn
      if (this.coverAwaited)
        for (const { x, z } of focuses)
          for (const n of this.coverNear(x, z, COVER_LOAD_REACH)) {
            const priority = boxDistanceXz(n.box, x, z) * 0.5;
            if ((wanted.get(groundKey(n.id))?.priority ?? Infinity) > priority) want(n, priority);
          }
      if (this.plantsTrees) {
        // the land cover of the 3D trees' cells, a margin beyond their radius and ahead of the motion (also where cards show the trees: lamps and grass stand in it too)
        const { radius } = TREE_BUDGETS[this.treeLevel()];
        for (const v of this.views)
          for (const [at, r] of [
            [v, radius + PLANT_MARGIN],
            [v.ahead, radius],
          ] as const)
            for (const c of this.treeCellsNear(at.x, at.z, r, 'leaf')) {
              // the tile the cell is a part of
              const id = c.id.slice(0, c.id.lastIndexOf('/'));
              const n = this.tree.byId.get(id)!;
              const key = groundKey(id);
              const priority = Math.min(boxDistance(n.box, v.x, n.box.minY, v.z), boxDistance(n.box, v.ahead.x, n.box.minY, v.ahead.z)) + 200 + (v.yields ? FLYER.later : 0);
              if (!wanted.has(key) || (wanted.get(key)!.priority > priority)) want(n, priority);
            }
      }
    }

    // version 2 in an imagery look: the image each wanted terrain tile shows (its own or an ancestor's), as soon as the tile itself
    const imagery = this.manifest.imagery;
    if (imagery && this.separateImagery && this.look !== 'game') {
      for (const [, w] of [...wanted]) {
        if (w.kind !== 'terrain') continue;
        const owner = imageryOwner(this.tree.byId.get(w.id)!, this.look);
        if (!owner) continue;
        const key = imageryKey(owner.set, owner.node.id);
        const priority = w.priority + 0.1;
        const had = wanted.get(key);
        if (had) had.priority = Math.min(had.priority, priority);
        else wanted.set(key, { kind: 'imagery', id: owner.node.id, file: tileFile(imagery.files.replace('{set}', owner.set), owner.node), box: owner.node.box, priority, bytes: 0 });
      }
    }

    // behind a screen: first all that the picture near the player needs, and nothing else beside it
    const needed = this.covered ? neededForView({ wanted, tile: (id) => this.tree.byId.get(id), refined: this.refined, views: this.views, fittedLevel: this.fittedLevel, looks: (t) => this.looksOf(t) }) : undefined;
    const first = needed && !this.picture.whole ? needed : undefined;
    if (needed) for (const [key, w] of wanted) if (!needed.has(key)) w.priority += LATER;

    // a failed load whose wait is over is forgotten, so it starts again below if still wanted
    for (const it of this.items.values()) if (it.state === 'failed' && (it.retryAt ?? Infinity) <= now) this.items.delete(it.key);
    // start loads, most urgent first
    for (const [key, w] of wanted) {
      const it = this.items.get(key);
      if (it) {
        it.lastUsed = this.frame;
        it.priority = w.priority;
      }
    }
    if (this.loading < b.maxLoads || this.objectsLoading < OBJECT_LOADS) {
      const todo = [...wanted.entries()].filter(([k]) => !this.items.has(k) && (!first || first.has(k))).sort((a, z) => a[1].priority - z[1].priority);
      // (one load stays free for what somebody who drives comes to)
      for (const [key, w] of todo) if (w.kind === 'objects' ? this.objectsLoading < OBJECT_LOADS : this.loading < b.maxLoads - (this.onlyFlyer(w.box, b.roadRadius) ? 1 : 0)) this.startLoad(key, w);
    }
    // a load that is no longer wanted is cancelled
    for (const it of this.items.values()) if (it.state === 'loading' && !wanted.has(it.key) && it.abort) it.abort.abort();
    for (const v of this.views) v.settle();
    return (this.choice = { at: now, views: this.views.length, wanted, needed });
  }

  /** The cameras of the last `update`, the first seat's first: what is near one of them is there. The same list in every frame. */
  get eyes(): readonly Point3Like[] {
    return this.views;
  }

  /**
   * Sets what the shaders take for one view only, before it is drawn: the trees thin out with the distance from its
   * camera, the lamps shine around it, and the ground is open where tunnels are near it. `view`: its place in the list
   * of the last `update`, which has set the first one; who draws several calls this before each of them.
   */
  aim(view: number): void {
    const v = this.views[view];
    if (!v) return;
    this.trees.aim(v.eye);
    this.tunnels?.aim(view);
    this.garages?.aim(view);
    // (the glows of the others are hidden)
    for (let i = 0; i < this.lights.length; i++) this.lights[i]!.aim(i === view);
  }

  /** How many of the wanted items are done: ready, missing or failed. */
  private settledCount(wanted: ReadonlyMap<string, unknown> | ReadonlySet<string>): number {
    let n = 0;
    for (const key of wanted.keys()) {
      const state = this.items.get(key)?.state;
      if (state === 'ready' || state === 'missing' || state === 'failed') n++;
    }
    return n;
  }

  /** Resolves when every item the view wants is done (or after the timeout); `onProgress` hears the count each frame meanwhile. */
  settled(timeoutMs = 30000, onProgress?: (done: number, total: number) => void): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise((resolve) => this.settleWaiters.push({ resolve, until: performance.now() + timeoutMs, onProgress }));
  }

  private startLoad(key: string, w: { kind: ItemKind; id: string; file: string; box: Box3Like; priority: number }): void {
    const abort = new AbortController();
    const it: Item = { key, kind: w.kind, id: w.id, file: w.file, box: w.box, state: 'loading', textures: [], bytes: 0, lastUsed: this.frame, priority: w.priority, abort };
    this.items.set(key, it);
    const counter = w.kind === 'objects' ? 'objectsLoading' : 'loading';
    this[counter]++;
    const done = () => {
      this[counter]--;
      it.abort = undefined;
    };
    /** The bytes arrived: a failure after this is in the data, and trying again would not help. */
    let fetched = false;
    this.source
      .fetch(w.file, abort.signal)
      .then(async (buf) => {
        fetched = true;
        this.failures.delete(key);
        if (it.kind === 'objects') {
          const objects = buf && readStreetObjects(buf);
          if (!objects) {
            it.flawed = true;
            console.warn(`[world] ${w.file}: ${buf ? 'not a file this version can read' : 'missing'}; no street objects are mapped there, and a realistic race through it is not one on this build of the map`);
          }
          it.objects = objects ?? [];
          it.bytes = buf?.byteLength ?? 0;
          this.turn(it, 'parsed');
          return;
        }
        if (!buf) {
          this.turn(it, 'missing');
          return;
        }
        if (it.kind === 'lines') {
          it.lines = checkRoadLines(JSON.parse(new TextDecoder().decode(buf)));
          it.bytes = buf.byteLength;
          this.turn(it, 'parsed');
          return;
        }
        if (it.kind === 'ground') {
          it.ground = decodeGround(await gunzip(buf));
          it.look = groundTextures(it.ground, { e0: this.origin.e0 + it.box.minX, n0: this.origin.n0 - it.box.minZ }, this.opts.renderer.capabilities.getMaxAnisotropy());
          it.textures = Object.values(it.look);
          it.bytes = (2 + (it.ground.lawn ? 0.25 : 0) + (it.ground.vines ? 0.625 : 0)) * textureBytes(it.ground.size) + it.ground.trees.byteLength;
          this.turn(it, 'parsed');
          return;
        }
        if (it.kind === 'imagery') {
          // decoded off the main thread; uploaded in makeReady
          const bitmap = await createImageBitmap(new Blob([buf], { type: 'image/jpeg' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
          if (this.items.get(key) !== it) {
            bitmap.close();
            return;
          }
          const tex = new ThreeTexture(bitmap);
          tex.flipY = false;
          tex.colorSpace = SRGBColorSpace;
          tex.anisotropy = this.opts.renderer.capabilities.getMaxAnisotropy();
          tex.needsUpdate = true;
          it.textures = [tex];
          it.bytes = textureBytes(bitmap.width);
          this.turn(it, 'parsed');
          return;
        }
        if (it.kind === 'terrain' && this.separateImagery) {
          const t = decodeTerrain(await gunzip(buf));
          if (this.items.get(key) !== it) return;
          const geometry = new BufferGeometry();
          geometry.setAttribute('position', new BufferAttribute(terrainPositions(t, it.box), 3));
          const shared = terrainBuffers(t.n);
          geometry.setAttribute('uv', shared.uv);
          geometry.setIndex(shared.index);
          geometry.userData.shared = true;
          const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: NO_IMAGE_COLOUR, side: DoubleSide }));
          mesh.name = 'terrain';
          // after the buildings and trees that hide much of it
          mesh.renderOrder = 10;
          it.thin = { mesh, keep: shortSkirtPosts(t), level: THIN_NEW, roads: false };
          it.object = new Group().add(mesh);
          this.prepare(it);
          this.turn(it, 'parsed');
          return;
        }
        // version 1: the game look does not show the aerial image: not decoded, not uploaded
        it.hasImage = !(it.kind === 'terrain' && !key.startsWith(UPGRADE) && this.look === 'game' && this.hasGroundFile(it.id));
        const gltf = await this.opts.loader.parseAsync(it.hasImage ? buf : stripGlbImages(buf), '');
        if (this.items.get(key) !== it) {
          disposeObject(gltf.scene);
          return;
        }
        it.object = gltf.scene;
        this.prepare(it);
        this.turn(it, 'parsed');
      })
      .catch((err: unknown) => {
        if (abort.signal.aborted) {
          if (this.items.get(key) === it) this.items.delete(key);
          this.choice = undefined;
          return;
        }
        this.turn(it, 'failed');
        this.counters.failed++;
        const { delay, tries: n } = this.countFailure(key, err);
        it.retryAt = fetched ? Infinity : performance.now() + delay;
        // the first failure of a file is worth a line; its retries while the network is down are not
        if (n === 1) console.warn(`[world] ${w.file}:`, err);
      })
      .finally(done);
  }

  private turn(it: Item, state: Item['state']): void {
    it.state = state;
    this.choice = undefined;
  }

  /** Counts a failed load; returns when to try again, ms from now. */
  private countFailure(key: string, err: unknown): { delay: number; tries: number } {
    const had = this.failures.get(key);
    const { reason, retryAfterMs = 0 } = failureOf(err);
    const tries = (had?.tries ?? 0) + 1;
    // a file given up stays so until its bytes arrive, whatever fails next
    const given = (had?.lost ?? 0) >= LOST_TRIES;
    const lost = given || reason === 'missing' || reason === 'broken' ? (had?.lost ?? 0) + 1 : 0;
    this.failures.set(key, { tries, network: reason === 'network' ? (had?.network ?? 0) + 1 : 0, lost, reason, at: performance.now() });
    return { tries, delay: Math.max(retryAfterMs, lost >= LOST_TRIES ? LOST_RETRY_MS : Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (tries - 1))) };
  }

  /** The bytes of a tunnel or rail file; when the read fails, `again` runs after a while. */
  private async readOnce(file: string, again: () => void): Promise<ArrayBuffer | undefined> {
    const key = `file:${file}`;
    try {
      const buf = await this.source.fetch(file);
      this.failures.delete(key);
      return buf;
    } catch (err) {
      if (!this.closed) {
        const { delay, tries } = this.countFailure(key, err);
        clearTimeout(this.rereads.get(file)?.timer);
        const run = () => {
          this.rereads.delete(file);
          again();
        };
        this.rereads.set(file, { run, timer: setTimeout(run, delay) });
        if (tries === 1) console.warn(`[world] ${file}:`, err);
      }
      return undefined;
    }
  }

  /** Materials, the house's hidden buildings, the far-box mask: before upload. */
  private prepare(it: Item): void {
    const obj = it.object!;
    obj.name = `${it.kind}/${it.id}`;
    obj.updateMatrixWorld(true);
    const aniso = this.opts.renderer.capabilities.getMaxAnisotropy();
    if (it.kind === 'terrain') {
      obj.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        const mat = m.material as MeshBasicMaterial;
        if (!mat.map) mat.color.set(NO_IMAGE_COLOUR);
        (it.materials ??= []).push(mat);
        if (mat.map) {
          mat.map.anisotropy = aniso;
          it.textures.push(mat.map);
          it.bytes += textureBytes((mat.map.image as { width?: number } | undefined)?.width ?? 2048);
        }
        const pos = m.geometry.getAttribute('position');
        if (m.geometry.userData.shared) it.bytes += terrainPositionBytes(this.manifest.posts, false);
        else it.bytes += (m.geometry.index ? m.geometry.index.array.byteLength : 0) + pos.array.byteLength * 2;
        it.heights = HeightField.fromPositions(pos.array, this.manifest.posts);
        this.tunnels?.patch(mat);
        this.garages?.patch(mat);
        this.opts.terrainCut?.patch(mat);
      });
      this.opts.graphics.adoptTerrain(obj);
    } else if (it.kind === 'buildings') {
      const extras = findExtras(obj);
      obj.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        (m.material as Material).dispose();
        if (m.userData.kind === 'building-roofs' || m.name === 'roofs') it.roofs = m;
        else {
          it.walls = m;
          it.facades = prepareFacadeGeometry(m.geometry);
        }
        // and the facade attributes: 8 shorts per vertex
        it.bytes += m.geometry.getAttribute('position').array.byteLength * 3 + (it.facades && m === it.walls ? m.geometry.getAttribute('position').count * 16 : 0);
      });
      this.setBuildingMaterials(it);
      it.count = 0;
      if (extras) {
        it.extras = extras;
        // the house's buildings and the removed ones, and the collision parts
        this.hideBuildings(it);
      }
      this.opts.graphics.adoptBuildings(obj);
    } else if (it.kind === 'far') {
      const hide = { value: new Array<number>(16).fill(0) };
      it.hide = hide;
      obj.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        (m.material as Material).dispose();
        const uv = m.geometry.getAttribute('uv');
        if (uv) {
          m.geometry.setAttribute('vtCell', uv);
          m.geometry.deleteAttribute('uv');
        }
        // the facade look's tone (tiles without facade attributes: the colours)
        const tone = m.geometry.getAttribute('_tone');
        m.geometry.setAttribute('vtTone', tone ?? m.geometry.getAttribute('color'));
        if (tone) m.geometry.deleteAttribute('_tone');
        m.material = farMaterial(hide, this.farLook);
        m.castShadow = false;
        it.bytes += m.geometry.getAttribute('position').array.byteLength * 3;
      });
      this.hideFarBoxes(it);
      this.opts.graphics.adoptBuildings(obj, { cast: false });
    } else if (it.kind === 'roads') {
      obj.traverse((o) => {
        const m = o as Mesh;
        if (m.isMesh) {
          if (prepareRoadMesh(m, this.roadMats) && this.design && updateRibbon(m, this.design)) m.material = this.roadMats.designed;
          it.bytes += m.geometry.getAttribute('position').array.byteLength * 3;
        }
      });
      this.opts.graphics.adoptTerrain(obj);
    }
    if (it.kind === 'walls') {
      const known: { extras: WallExtras; mesh: Mesh }[] = [];
      obj.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        (m.material as Material).dispose();
        const extras = wallExtras(m);
        if (extras && isBarrier(extras.walls)) {
          const mats = (this.barrierMaterial ??= this.inWorld(createBarrierMaterial()));
          m.material = mats.material;
          m.customDepthMaterial = mats.depth;
        } else m.material = (this.wallMaterial ??= this.makeWallMaterial()).material;
        // (a kind of a later version is neither drawn nor solid)
        if (extras) known.push(this.cutWall({ extras, mesh: m }));
        else m.visible = false;
        it.bytes += m.geometry.getAttribute('position').count * 36 + (m.geometry.index?.array.byteLength ?? 0);
      });
      it.barriers = known;
      this.showWalls(it);
      this.opts.graphics.adoptBuildings(obj);
    }
    obj.traverse((o) => (o.matrixAutoUpdate = false));
  }

  /** Uploads the item's textures and puts it in the scene (hidden until chosen). */
  private makeReady(it: Item): void {
    if (it.kind === 'lines' || it.kind === 'objects') {
      if (it.lines) {
        this.network.addTile(it.id, it.lines);
        this.tunnels?.addTile(it.id, it.lines);
        // trees planted before the tile came
        const tubes = this.tunnels?.growth(it.id) ?? [];
        this.clearGrowth(tubes);
        if (tubes.length) this.closedVersion++;
        const rings = this.islands.addTile(it.id, it.lines.lines);
        for (const t of rings.length ? this.items.values() : []) if (t.kind === 'terrain' && t.state === 'ready') this.addIslands(t, rings);
        if (rings.length && !this.islandsStand) {
          this.clearGrowth(rings.map((r) => ({ box: r.box, blocked: (x, z) => insideRing(r, x, z) })));
          this.groundChanged();
        }
      }
      if (it.objects) {
        this.streetObjects.addTile(it.id, it.box, it.objects);
        this.speedTables.addTile(it.id, it.objects);
        this.airports.addTile(it.id, it.objects);
        this.fences.addTile(it.id, it.objects);
        const pitches = it.objects.filter(isPitch);
        if (pitches.length) {
          this.allPitches = [...this.allPitches, ...pitches];
          this.pitchesVersion++;
        }
      }
      this.linesVersion++;
      this.turn(it, 'ready');
      this.counters.loaded++;
      return;
    }
    for (const t of it.textures) this.opts.renderer.initTexture(t);
    if (it.kind === 'ground' || it.kind === 'terrain') this.groundChanged(it.box);
    if (it.kind === 'buildings' && it.extras) this.wallsVersion++;
    if (it.kind === 'terrain') {
      this.addIslands(it, this.islands.rings);
      this.pendingRoots.delete(it.id);
      // which walls stand on the ground: the houses' walls can reach over the edge of their tile
      for (const b of this.items.values()) if (b.spill && boxesMeet(b.box, it.box, 100)) b.spillStale = true;
    }
    if (it.kind === 'ground' || it.kind === 'imagery') {
      this.turn(it, 'ready');
      this.loadedBytes += it.bytes;
      this.counters.loaded++;
      return;
    }
    if (it.key.startsWith(UPGRADE)) return this.swapIn(it);
    const obj = it.object!;
    obj.visible = false;
    if (it.kind === 'roads') this.roads.add(obj);
    else this.root.add(obj);
    if (it.barriers) this.barriers.addTile(it.id, it.barriers);
    this.turn(it, 'ready');
    this.loadedBytes += it.bytes;
    this.counters.loaded++;
  }

  /** A terrain tile loaded again with its image takes the place of the one without (same geometry): no hole. */
  private swapIn(up: Item): void {
    this.items.delete(up.key);
    this.choice = undefined;
    const old = this.items.get(`terrain:${up.id}`);
    if (!old?.object) {
      this.opts.graphics.release(up.object!);
      disposeObject(up.object!);
      return;
    }
    const visible = old.object.visible;
    this.setGame(old, undefined);
    old.object.removeFromParent();
    this.opts.graphics.release(old.object);
    disposeObject(old.object);
    for (const m of old.materials ?? []) m.dispose();
    this.loadedBytes += up.bytes - old.bytes;
    Object.assign(old, { object: up.object, textures: up.textures, bytes: up.bytes, heights: up.heights, islands: up.islands, materials: up.materials, hasImage: true });
    old.object!.visible = visible;
    this.root.add(old.object!);
  }

  /** Shows a terrain tile with the game look's material (from its ground item), or its own again. */
  private setGame(it: Item, ground: Item | undefined): void {
    if (!it.object) return;
    if (ground && !it.game) {
      const mat = this.groundLook!.material(ground.look!, ground.ground!.size, it.box.maxX - it.box.minX);
      this.opts.terrainCut?.patch(mat);
      this.tunnels?.patch(mat);
      this.garages?.patch(mat);
      it.game = mat;
    } else if (!ground && it.game) {
      it.game.dispose();
      it.game = undefined;
    }
    const game = it.game;
    it.object.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      if (game) gridNormals(m.geometry, this.manifest.posts);
      this.opts.graphics.setTerrainMaterial(m, game);
    });
  }

  /**
   * Version 2: gives a terrain tile the image it should show in the current
   * look: its own or its nearest ancestor's of the set, or while that is not
   * loaded the nearest coarser one that is; none in the game look.
   */
  private setImage(it: Item): void {
    let src: Item | undefined;
    let owner: TileNode | undefined;
    if (this.look !== 'game') {
      for (let n: TileNode | undefined = this.tree.byId.get(it.id); n; n = n.parent) {
        const o = imageryOwner(n, this.look);
        if (!o) break;
        const cand = this.items.get(imageryKey(o.set, o.node.id));
        if (cand?.state === 'ready') {
          src = cand;
          owner = o.node;
          break;
        }
        n = o.node;
      }
    }
    const key = src?.key ?? '';
    if ((it.image ?? '') === key) return;
    it.shown?.dispose();
    it.shown = undefined;
    it.image = key;
    const node = this.tree.byId.get(it.id)!;
    if (src && owner) {
      const d = node.level - owner.level;
      const k = 1 / 2 ** d;
      it.shown = shareTexture(src.textures[0]!, k, (node.x - (owner.x << d)) * k, (node.y - (owner.y << d)) * k);
    }
    it.object?.traverse((o) => {
      if ((o as Mesh).isMesh) this.opts.graphics.setTerrainMap(o as Mesh, it.shown ?? null, it.shown ? 0xffffff : NO_IMAGE_COLOUR);
    });
  }

  private setImageNone(it: Item): void {
    it.shown?.dispose();
    it.shown = undefined;
    it.image = '';
    it.object?.traverse((o) => {
      if ((o as Mesh).isMesh) this.opts.graphics.setTerrainMap(o as Mesh, null, NO_IMAGE_COLOUR);
    });
  }

  /**
   * Draws the ground with the fewest triangles that look the same: off by
   * less than `THIN_PX` at the tile's nearest point, in every view (or by a
   * centimetre). Under roads it never rises above them. One tile a frame, those that need more
   * triangles first. The heights things stand on stay exact.
   */
  private thinTerrain(): void {
    const roads: Box3Like[] = [];
    for (const it of this.items.values()) if (it.kind === 'roads' && it.object?.visible) roads.push(it.box);
    let next: { it: Item; level: number; roads: boolean } | undefined;
    for (const t of this.shownTerrain) {
      const it = this.items.get(`terrain:${t.id}`);
      if (!it?.thin || !it.heights) continue;
      const b = it.box;
      let allowed = Infinity;
      for (let i = 0; i < this.views.length; i++) {
        const v = this.views[i]!;
        allowed = Math.min(allowed, (THIN_PX * boxDistance(b, v.x, v.y, v.z)) / v.focal);
      }
      const level = thinLevel(allowed, it.thin.level);
      const under = roads.some((r) => r.maxX > b.minX && r.minX < b.maxX && r.maxZ > b.minZ && r.minZ < b.maxZ);
      if (level === it.thin.level && (under === it.thin.roads || THIN_FROM * 2 ** level <= THIN_ROAD)) continue;
      if (!next || level - it.thin.level < next.level - next.it.thin!.level) next = { it, level, roads: under };
    }
    if (!next) return;
    const thin = next.it.thin!;
    if (!thin.posts) {
      // (it takes 15 ms and more: over several frames, and the triangles are cut in the one after)
      thin.steps ??= thinPostsSteps(next.it.heights!.heights, this.manifest.posts, thin.keep);
      const until = performance.now() + THIN_MS;
      do {
        const step = thin.steps.next();
        if (!step.done) continue;
        thin.posts = step.value;
        thin.steps = undefined;
        break;
      } while (performance.now() < until);
      return;
    }
    thin.level = next.level;
    thin.roads = next.roads;
    const shared = terrainBuffers(this.manifest.posts);
    const allowed = THIN_FROM * 2 ** next.level;
    const index = thinTerrainIndices(this.manifest.posts, thin.posts, next.roads ? Math.min(allowed, THIN_ROAD) : allowed, allowed);
    const use = index.length < 0.9 * shared.index.count ? new BufferAttribute(index, 1) : shared.index;
    const g = thin.mesh.geometry;
    if (g.index === use) return;
    // another size of buffer: the geometry's GPU state is made anew
    disposeTerrain(g);
    g.setAttribute('uv', shared.uv);
    g.setIndex(use);
  }

  private applyVisibility(wanted: Map<string, unknown>): void {
    const b = this.budget;
    // terrain: the chosen cover
    const { shownTerrain } = this;
    shownTerrain.length = 0;
    for (const it of this.items.values()) {
      if (it.state !== 'ready' || !it.object) continue;
      if (it.kind === 'terrain' && !it.key.startsWith(UPGRADE)) {
        const show = this.display.has(it.id);
        it.object.visible = show;
        if (show) shownTerrain.push(this.tree.byId.get(it.id)!);
        // the game look where its land cover is ready (also stands in for a missing image)
        const g = this.items.get(groundKey(it.id));
        const useGame = (this.look === 'game' || it.hasImage === false || this.noImagery(it.id)) && g?.state === 'ready' && !!this.groundLook;
        if (useGame !== !!it.game) this.setGame(it, useGame ? g : undefined);
        if (this.separateImagery && (show || this.look === 'game')) this.setImage(it);
      }
    }
    // buildings: within the radius; far boxes where the detailed tile is not shown
    const shownCells = new Set<string>();
    for (const it of this.items.values()) {
      if (it.kind !== 'buildings' || it.state !== 'ready' || !it.object) continue;
      const show = wanted.has(it.key) && nearestDistance(it.box, this.views) <= b.buildingRadius * HYSTERESIS;
      it.object.visible = show;
      if (show) shownCells.add(it.id);
    }
    const layer = this.manifest.buildings?.level ?? 4;
    const farLevel = this.manifest.buildingsFar?.level ?? 2;
    const k = 2 ** (layer - farLevel);
    for (const it of this.items.values()) {
      if (it.kind !== 'far' || it.state !== 'ready' || !it.object || !it.hide) continue;
      const [fx, fy] = it.id.split('_').map(Number) as [number, number];
      let all = true;
      for (let j = 0; j < k; j++)
        for (let i = 0; i < k; i++) {
          const h = shownCells.has(`${fx * k + i}_${fy * k + j}`) ? 1 : 0;
          it.hide.value[j * k + i] = h;
          if (!h) all = false;
        }
      it.object.visible = !all && wanted.has(it.key);
    }
    // roads and the walls beside them: only over terrain fitted to the roads
    let bridges = 0;
    for (const it of this.items.values()) {
      if ((it.kind !== 'roads' && it.kind !== 'walls') || it.state !== 'ready' || !it.object) continue;
      let ok = wanted.has(it.key);
      if (ok)
        for (const t of shownTerrain) {
          const tb = t.box;
          if (tb.maxX <= it.box.minX || tb.minX >= it.box.maxX || tb.maxZ <= it.box.minZ || tb.minZ >= it.box.maxZ) continue;
          if (t.level < this.fittedLevel && !(t.flags & TILE_FLAG_ROADS_FITTED)) {
            ok = false;
            break;
          }
        }
      it.object.visible = ok;
      if (!ok || it.kind === 'walls') continue;
      const data = this.network.bridgeTile(it.id);
      const detail = nearestDistanceXz(it.box, this.views) < 300;
      if (it.bridge && it.bridge.data === data && it.bridge.detail === detail) continue;
      // (one in a frame, except behind a screen; until it is its turn, the one that is there stays)
      if (data && bridges++ && !this.covered && !this.settleWaiters.length) {
        this.choice = undefined;
        continue;
      }
      if (!data && !it.bridge) continue;
      if (it.bridge) {
        for (const mesh of it.bridge.meshes) {
          it.object.remove(mesh);
          disposeObject(mesh);
        }
        delete it.bridge;
      }
      if (data) {
        const paths = this.network.pathDecks(it.id);
        const meshes = [...(data.slabs.length ? [bridgeMesh(data, detail)] : []), ...(paths.length ? pathBridgeMeshes(paths, detail) : [])];
        for (const mesh of meshes) {
          this.opts.graphics.snowOn(mesh.material, { rims: true });
          this.opts.graphics.lightAtNight(mesh.material);
          it.object.add(still(mesh));
        }
        it.bridge = { data, detail, meshes, paths: paths.length > 0 };
      }
      this.choosePathSides(it);
    }
  }

  /** The package's sides of path bridges stay where there is no road line to draw a bridge from. */
  private choosePathSides(it: Item): void {
    const own = new Set<Object3D>(it.bridge?.meshes);
    it.object?.traverse((o) => {
      if ((o as Mesh).isMesh && !own.has(o)) showPathSides((o as Mesh).geometry, !it.bridge?.paths);
    });
  }

  private unload(wanted: Map<string, unknown>, b: StreamBudget): void {
    const resident: Resident[] = [];
    for (const it of this.items.values()) {
      if (it.state === 'loading') continue;
      resident.push({ id: it.key, bytes: Math.max(it.bytes, 1), lastUsed: it.lastUsed, distance: nearestDistance(it.box, this.views) });
    }
    const keep = new Set<string>([...wanted.keys()]);
    for (const id of this.display) {
      keep.add(`terrain:${id}`);
      // and the image a shown tile uses (it may be a coarser one standing in)
      const image = this.items.get(`terrain:${id}`)?.image;
      if (image) keep.add(image);
    }
    // everything not wanted for a while goes once over the budget; layers have their own share
    const budget = b.terrainBytes * 1.5 + 600e6;
    const go = planUnload(resident, keep, budget);
    // and tiles not wanted for 20 s whatever the budget, lines and missing ones included
    for (const r of resident) if (!keep.has(r.id) && this.frame - r.lastUsed > 1200 && !go.includes(r.id)) go.push(r.id);
    for (const key of go) this.unloadItem(key);
  }

  private unloadItem(key: string): void {
    const it = this.items.get(key);
    if (!it) return;
    this.items.delete(key);
    this.choice = undefined;
    if (it.kind === 'ground' || it.kind === 'terrain') this.groundChanged(it.box);
    if (it.kind === 'lines') {
      this.network.removeTile(it.id);
      this.islands.removeTile(it.id);
      this.tunnels?.removeTile(it.id);
    } else if (it.kind === 'objects') {
      this.streetObjects.removeTile(it.id);
      this.speedTables.removeTile(it.id);
      this.airports.removeTile(it.id);
      this.fences.removeTile(it.id);
      const gone = new Set(it.objects?.filter(isPitch));
      if (gone.size) {
        this.allPitches = this.allPitches.filter((o) => !gone.has(o));
        this.pitchesVersion++;
      }
      this.linesVersion++;
    } else if (it.kind === 'ground') {
      const t = this.items.get(`terrain:${it.id}`);
      if (t?.game) this.setGame(t, undefined);
      for (const tex of it.textures) tex.dispose();
    } else if (it.kind === 'imagery') {
      // tiles showing a part of it lose it (they take a coarser one next frame)
      for (const t of this.items.values()) if (t.image === key) this.setImageNone(t);
      for (const tex of it.textures) {
        tex.dispose();
        (tex.image as ImageBitmap | undefined)?.close?.();
      }
    } else if (it.object) {
      it.object.removeFromParent();
      this.opts.graphics.release(it.object);
      if (it.kind === 'walls') this.barriers.removeTile(it.id);
      if (it.kind === 'buildings') {
        let k = 0;
        while (this.opts.world.remove(`buildings/${it.id}/${k}`)) k++;
      }
      if (it.game) this.setGame(it, undefined);
      it.shown?.dispose();
      for (const { whole } of it.barriers ?? []) whole?.geometry.dispose();
      disposeObject(it.object, it.kind === 'buildings' ? [this.wallMat, this.roofMat, this.facadeMats.walls, this.facadeMats.roofs] : it.kind === 'roads' ? [this.roadMats.textured, this.roadMats.designed, this.roadMats.plain] : it.kind === 'walls' ? [this.wallMaterial, this.barrierMaterial].flatMap((m) => (m ? [m.material] : [])) : []);
      for (const m of it.materials ?? []) m.dispose();
    }
    if (it.state === 'ready') this.loadedBytes -= it.bytes;
    this.counters.unloaded++;
  }

  /** Stops streaming for good: aborts the loads in flight, frees every tile, lets waiting `settled` calls go and leaves the scene. */
  dispose(): void {
    this.closed = true;
    this.ended.abort();
    for (const { timer } of this.rereads.values()) clearTimeout(timer);
    this.rereads.clear();
    for (const it of this.items.values()) it.abort?.abort();
    for (const key of [...this.items.keys()]) this.unloadItem(key);
    for (const w of this.settleWaiters) w.resolve();
    this.settleWaiters = [];
    // the layers that outlive single tiles, and the materials the tiles share
    this.landmarks?.dispose();
    this.trees.dispose();
    this.cards.dispose();
    this.freePictures();
    this.street.dispose();
    this.speedTableLayer.dispose();
    this.footShade.dispose();
    for (const lights of this.lights.splice(0)) lights.dispose();
    this.grass.dispose();
    this.vines?.dispose();
    this.tunnels?.dispose();
    this.garages?.dispose();
    this.tracks?.dispose();
    this.overhead?.dispose();
    this.trains.dispose();
    this.groundLook?.detailA.dispose();
    this.groundLook?.detailB.dispose();
    this.roadMats.dispose();
    this.wallMaterial?.dispose();
    this.barrierMaterial?.dispose();
    this.facadeMats.dispose();
    this.depthFirst.dispose();
    this.wallMat.dispose();
    this.roofMat.dispose();
    this.root.removeFromParent();
  }

  // ---------------------------------------------------------------- driving

  async driveRoads(): Promise<DriveRoads | string> {
    if (!this.lineTiles.length) return t('world.drive.noRoads');
    return {
      roads: this.network,
      barriers: { push: (x, y, z, radius, dx, dz) => (this.garages?.holds(x, y, z) ? undefined : (this.barriers.push(x, y, z, radius, dx, dz) ?? this.fences.push(x, y, z, radius, dx, dz))) },
      around: (x, z) => this.linesAround(x, z),
      collarRoofAt: (x, z, y, level) => this.tunnels?.collarRoofAt(x, z, y, level),
      ...(this.garages ? { underground: this.garages } : {}),
    };
  }

  /** Resolves once the centreline tiles within 600 m of (x, z) are loaded (or after 10 s). */
  private linesAround(x: number, z: number): Promise<void> {
    const near = this.lineTiles.filter((t) => boxDistance(t.box, x, t.box.minY, z) < 600);
    const until = performance.now() + 10000;
    return new Promise((resolve) => {
      const check = () => {
        if (near.every((t) => ['ready', 'missing', 'failed'].includes(this.items.get(`lines:${t.id}`)?.state ?? '')) || performance.now() > until) resolve();
        else setTimeout(check, 100);
      };
      check();
    });
  }

  // ---------------------------------------------------------------- teleport (teleport.ts)

  /**
   * Whether what a teleport to (x, z) stands on is loaded: the finest
   * terrain tile built there, the buildings tile over the point, and with
   * `roads` the centreline tiles within 600 m (a failed or missing tile
   * counts as loaded).
   */
  readyAt(x: number, z: number, roads = false): boolean {
    // a joined block counts as part of the world only once its root has ground (`outside`)
    if (this.loadingAt(x, z) || this.landmarks?.knownAt(x, z) === false) return false;
    const done = (key: string) => ['ready', 'missing', 'failed'].includes(this.items.get(key)?.state ?? '');
    const t = this.readyTileAt(x, z);
    const level = t ? (this.tree.byId.get(t.id)?.level ?? 0) : -1;
    if (level < (this.tree.loadableAt(x, z)?.level ?? 0)) return false;
    const b = this.buildingTiles.find((bt) => x >= bt.box.minX && x <= bt.box.maxX && z >= bt.box.minZ && z <= bt.box.maxZ);
    if (b && !done(`buildings:${b.id}`)) return false;
    return !roads || this.lineTiles.filter((lt) => boxDistance(lt.box, x, lt.box.minY, z) < 600).every((lt) => done(`lines:${lt.id}`));
  }

  /**
   * A screen covers the game (a jump, the start): until it goes, what the picture near the player needs is loaded and
   * made first, and `view` says when that is drawn.
   */
  coverView(on: boolean): void {
    if (on === this.covered) return;
    this.covered = on;
    this.picture = { done: 0, total: 0, whole: 0, built: false };
  }

  /**
   * How far the picture near the player is, as the last `update` drew it behind the screen (`coverView`): `ready` when
   * nothing near them changes any more, and how many of its files are there. A file that failed or is missing
   * counts as there: a lost connection holds no screen.
   */
  get view(): { ready: boolean; done: number; total: number } {
    const { done, total, whole, built } = this.picture;
    // (the tiles to draw are chosen before the last file is taken in: the update after it draws them)
    return { ready: whole > 1 && built, done, total };
  }

  /**
   * One person at the screen waits behind a screen of their own, while the others see their pictures: `viewPicture`
   * says from the next `update` on how far the picture of `view` is (again from the beginning), until this is off.
   * Unlike with `coverView`, nothing is loaded or made faster: the others must not notice it.
   */
  watchView(view: number, on: boolean): void {
    if (on) this.watched.set(view, { ready: false, done: 0, total: 0, since: undefined });
    else this.watched.delete(view);
  }

  /** How far the picture of a watched view is, as `view` says it for all. */
  viewPicture(view: number): { ready: boolean; done: number; total: number } | undefined {
    return this.watched.get(view);
  }

  private lookAtView(view: number, wanted: ReadonlyMap<string, ViewItem>, now: number): void {
    const w = this.watched.get(view)!;
    const v = this.views[view];
    const f = this.focuses[view];
    if (!v || !f) return;
    const needed = neededForView({ wanted, tile: (id) => this.tree.byId.get(id), refined: this.refined, views: [v], fittedLevel: this.fittedLevel, looks: (t) => this.looksOf(t) });
    w.done = this.settledCount(needed);
    w.total = needed.size;
    const there = w.done === w.total && this.landmarks?.knownAt(f.x, f.z) !== false && (v.openings.done || !v.openings.reach) && !this.landmarks?.comingNear(f.x, f.z, FINISHED_VIEW.buildings);
    if (!there) w.since = undefined;
    // (the trees and the grass are planted for everybody: around a vehicle that drives they are never finished)
    else w.ready = now - (w.since ??= now) >= PLANT_MS;
  }

  /** The files that give a terrain tile its look now: its land cover, or the image it shows. */
  private looksOf(t: TileNode): string[] {
    if (this.look === 'game' || !this.separateImagery || this.noImagery(t.id)) return [groundKey(t.id)];
    const owner = imageryOwner(t, this.look);
    return owner ? [imageryKey(owner.set, owner.node.id)] : [];
  }

  /** Counts what the picture needs, and looks whether what is made from it (trees, grass, street objects, tunnels, tracks) is there. */
  private lookAtPicture(needed: ReadonlySet<string>): void {
    const done = this.settledCount(needed);
    const whole = done === needed.size && this.focuses.every((f) => this.landmarks?.knownAt(f.x, f.z) !== false) ? this.picture.whole + 1 : 0;
    const built =
      this.views.every(({ openings: o }) => o.done || !o.reach) &&
      !(this.plantsTrees && (this.trees.planting || this.cards.planting)) &&
      !(this.look === 'game' && (this.grass.planting || this.vines?.count.waiting)) &&
      !(this.obstaclesStand && !this.street.current(this.streetSource)) &&
      !this.footShade.waiting &&
      !this.tunnels?.buildingNear &&
      !this.tracks?.laying &&
      !this.focuses.some((f) => this.landmarks?.comingNear(f.x, f.z, FINISHED_VIEW.buildings));
    this.picture = { done, total: needed.size, whole, built };
  }

  /** Whether the file is missing or cannot be read, for good (its bytes, or several tries, said so). */
  private isLost(key: string): boolean {
    const it = this.items.get(key);
    return it?.state === 'missing' || (it?.state === 'failed' && it.retryAt === Infinity) || (it?.state !== 'ready' && it?.state !== 'parsed' && (this.failures.get(key)?.lost ?? 0) >= LOST_TRIES);
  }

  /**
   * Whether a vehicle may drive at (x, z): the terrain under it is loaded at the level the roads are fitted to (or the
   * finest built there, if coarser), and so are the road centrelines near it (the driving surface, bridge decks,
   * tunnels), the walls beside them and the buildings close to it (it can land on a roof, and must not stand inside one that comes later), in a race the land cover and the ground under short bridges of paths too, and in a realistic one for a while (`OBJECTS_WAIT_MS`) the mapped street objects, and the tunnels and rails that keep places clear of parked cars. A file that is missing or broken for good
   * is not waited for. The lists of the landmarks and the extra objects are waited for too, as long as they are tried. Outside the package's tiles there is nothing to wait for. `seat`: whose vehicle asks (each waits for itself).
   */
  drivableAt(x: number, z: number, seat = 0): DriveData {
    const need = this.tree.loadableAt(x, z, this.fittedLevel);
    const data: DriveData = { ok: true, failed: false, networkErrors: 0, reason: undefined, lost: [] };
    if (!need) return data;
    // what is solid of the landmarks and the extra objects is in their lists
    if (this.landmarks && !this.landmarks.knownAt(x, z)) data.ok = false;
    const now = performance.now();
    /** done: loaded or lost for good (nothing to wait for); failed: to be tried again. */
    const status = (key: string): 'done' | 'failed' | 'wait' => {
      const it = this.items.get(key);
      if (it?.state === 'ready' || this.isLost(key)) return 'done';
      return it?.state === 'failed' ? 'failed' : 'wait';
    };
    /** Counts the file at `key`; returns whether the vehicle need not wait for it. */
    const has = (key: string): boolean => {
      const s = status(key);
      if (s === 'done') return true;
      data.ok = false;
      if (s === 'failed') data.failed = true;
      const f = this.failures.get(key);
      if (f && now - f.at < TROUBLE_MS) {
        data.networkErrors = Math.max(data.networkErrors, f.network);
        data.reason = f.reason;
      }
      return false;
    };
    // the tile the physics uses (readyTileAt): at the needed level or finer; else waiting for the needed one (a coarser one is not fitted to the roads)
    const t = this.readyTileAt(x, z);
    const drivable = !!t && (this.tree.byId.get(t.id)?.level ?? -1) >= need.level;
    if (!drivable && has(`terrain:${need.id}`)) data.lost.push(`terrain:${need.id}`);
    for (const lt of this.lineTiles) {
      if (boxDistanceXz(lt.box, x, z) > DRIVE_LINES_REACH) continue;
      const key = `lines:${lt.id}`;
      if (has(key) && this.isLost(key)) data.lost.push(key);
    }
    for (const wt of this.wallTiles) {
      if (boxDistanceXz(wt.box, x, z) > DRIVE_WALLS_REACH) continue;
      const key = `walls:${wt.id}`;
      if (has(key) && this.isLost(key)) data.lost.push(key);
    }
    for (const bt of this.buildingTiles) {
      if (boxDistanceXz(bt.box, x, z) > DRIVE_BUILDINGS_REACH) continue;
      const key = `buildings:${bt.id}`;
      if (has(key) && this.isLost(key)) data.lost.push(key);
    }
    if (this.lowPathsAwaited(x, z, seat)) data.ok = false;
    if (this.coverAwaited)
      for (const n of this.coverNear(x, z, DRIVE_COVER_REACH)) {
        const key = groundKey(n.id);
        if (has(key) && this.isLost(key)) data.lost.push(key);
      }
    if (this.obstaclesAwaited && this.obstaclesStand) {
      const waiting = [...this.objectsNear(x, z).map((o) => `objects:${o.id}`), ...this.clearingsAwaitedAt(x, z).map((f) => `file:${f}`)].filter((k) => status(k) !== 'done');
      if (!waiting.length) this.objectsWait[seat] = undefined;
      else if (performance.now() - (this.objectsWait[seat] ??= performance.now()) < OBJECTS_WAIT_MS) for (const k of waiting) has(k);
    }
    return data;
  }

  /** Where the bridges of paths were last asked whether they are low, per seat. */
  private readonly lowPathsAsked: ({ x: number; z: number; changes: number; waits?: number } | undefined)[] = [];

  /** Whether a vehicle at (x, z) waits for the ground under a short bridge of a path: its railings must not change while somebody is on it, and be the same for all racers. Not for ever (`OBJECTS_WAIT_MS`): then the bridge holds. */
  private lowPathsAwaited(x: number, z: number, seat: number): boolean {
    const { network } = this;
    if (!network.lowPathsOpen) return false;
    const { near, ahead, again } = LOW_PATHS;
    const asked = this.lowPathsAsked[seat];
    const same = asked && asked.changes === network.changes && Math.hypot(x - asked.x, z - asked.z) < again;
    if (same && asked.waits === undefined) return false;
    const now = performance.now();
    const waits = network.lowPathsAwaited(x, z, near + again, same ? near + again : ahead) ? (asked?.waits ?? now) : undefined;
    const awaited = waits !== undefined && now - waits < OBJECTS_WAIT_MS;
    this.lowPathsAsked[seat] = { ...(same ? asked : { x, z, changes: network.changes }), waits: awaited ? waits : undefined };
    if (waits !== undefined && !awaited) network.holdAwaited(x, z, near + again);
    return awaited;
  }

  private objectsNear(x: number, z: number): LayerTile[] {
    return this.objectTiles.filter((t) => boxDistanceXz(t.box, x, z) <= DRIVE_LINES_REACH);
  }

  /** Whether the declared rail files that could clear space for nearby obstacles have been applied. */
  railsKnownAt(x: number, z: number): boolean {
    const m = this.manifest;
    return (m.rails?.files ?? []).every((f) => this.railFiles.get(f) || !nearBox(blockFileArea(m, f), x, z, DRIVE_LINES_REACH + BALLAST_HALF));
  }

  /** Whether what stands near (x, z) is the package's: false while a file of the street objects, or one of the tunnels and rails that keep places clear, is not loaded, and where one, or the land cover that places the parked cars, lamps and trees, is missing or cannot be read. */
  objectsKnownAt(x: number, z: number): boolean {
    if (this.clearingsAwaitedAt(x, z).length) return false;
    if (this.coverNear(x, z, DRIVE_COVER_REACH).some((n) => this.isLost(groundKey(n.id)))) return false;
    return this.objectsNear(x, z).every((t) => {
      const it = this.items.get(`objects:${t.id}`);
      return it?.state === 'ready' && !it.flawed;
    });
  }

  /** Tries the failed loads again at the next update (a player's "Retry"), without waiting for their backoff. */
  retryFailed(): void {
    for (const it of this.items.values()) if (it.state === 'failed' && it.retryAt !== Infinity) it.retryAt = 0;
    for (const { run, timer } of [...this.rereads.values()]) {
      clearTimeout(timer);
      run();
    }
    for (const [file, { heights }] of [...this.groundReads]) if (!heights) this.groundReads.delete(file);
    this.landmarks?.retryGround();
  }

  /** A safe upper bound of everything at (x, z) from the tile boxes, before the tiles are loaded: the highest terrain of the finest terrain tile there, the tallest building of the buildings tile, and the landmarks on free ground. */
  heightBound(x: number, z: number): number | undefined {
    const ground = (px: number, pz: number): number | undefined => this.tree.finestAt(px, pz)?.box.maxY;
    const b = this.buildingTiles.find((bt) => x >= bt.box.minX && x <= bt.box.maxX && z >= bt.box.minZ && z <= bt.box.maxZ);
    const top = b && b.count > 0 ? b.box.maxY : undefined;
    return highest(ground(x, z), top, this.landmarks?.heightBound(x, z, ground));
  }

  // ---------------------------------------------------------------- statistics

  /** Level of the terrain tile drawn at (x, z) now, and the finest built there (tests: does loading keep up?). */
  levelAt(x: number, z: number): { shown: number | undefined; built: number | undefined } {
    let shown: number | undefined;
    let list = this.tree.roots;
    for (;;) {
      const n = list.find((t) => x >= t.box.minX && x <= t.box.maxX && z >= t.box.minZ && z <= t.box.maxZ);
      if (!n) break;
      if (this.display.has(n.id)) shown = n.level;
      list = n.children;
    }
    return { shown, built: this.tree.finestAt(x, z)?.level };
  }

  /** Counts for the overlay and tests. */
  info(): { terrain: number[]; shown: number; imagery: number; buildings: number; far: number; roads: number; lines: number; ground: number; trees: number; cards: number; look: GroundLookId; loading: number; parsed: number; gpuMB: number; wantMB: number; tau: number; loaded: number; unloaded: number; failed: number } {
    const terrain = this.manifest.levels.map(() => 0);
    let buildings = 0;
    let far = 0;
    let roads = 0;
    let lines = 0;
    let ground = 0;
    let imagery = 0;
    let parsed = 0;
    for (const it of this.items.values()) {
      if (it.state === 'parsed') parsed++;
      if (it.state !== 'ready') continue;
      if (it.kind === 'terrain') terrain[Number(it.id.split('/')[0])]!++;
      else if (it.kind === 'ground') ground++;
      else if (it.kind === 'imagery') imagery++;
      else if (it.kind === 'buildings') buildings++;
      else if (it.kind === 'far') far++;
      else if (it.kind === 'roads') roads++;
      else lines++;
    }
    return { terrain, shown: this.display.size, imagery, buildings, far, roads, lines, ground, trees: this.trees.count, cards: this.cards.count, look: this.look, loading: this.loading, parsed, gpuMB: Math.round((this.loadedBytes + this.trees.bytes + this.cards.bytes) / 1e6), wantMB: Math.round(this.lastSelection.bytes / 1e6), tau: this.lastSelection.tau, ...this.counters };
  }

  stats(): { load: string; groups: string[][] } {
    const i = this.info();
    return {
      load: `gpu ~${String(i.gpuMB).padStart(4)} MB  loading ${String(i.loading).padStart(3)}${i.parsed ? ` +${i.parsed} to upload` : ''}`,
      groups: [
        ...(i.tau > this.budget.tau * 1.01 ? [['detail cut: budget']] : []),
        [`tiles ${i.terrain.join('/')} (${i.shown} shown)${i.imagery ? `  img ${i.imagery}` : ''}`],
        [`bld ${i.buildings}+${i.far} far`, `roads ${i.roads}/${i.lines}`],
        ...(i.look === 'game' ? [[`ground ${i.ground}`, `trees ${(i.trees / 1000).toFixed(1)}k + ${(i.cards / 1000).toFixed(1)}k far`]] : []),
      ],
    };
  }
}

// ------------------------------------------------------------------ helpers

function findExtras(obj: Object3D): BuildingTileExtras | undefined {
  let out: BuildingTileExtras | undefined;
  obj.traverse((o) => {
    if (!out && (o.userData as Partial<BuildingTileExtras>).kind === 'buildings' && Array.isArray(o.userData.buildings)) out = o.userData as BuildingTileExtras;
  });
  return out;
}

/** What of a building tile is solid: what is drawn, and what landmarks stand for. */
const solidOf = (it: Item): { walls?: BufferGeometry | undefined; roofs?: BufferGeometry | undefined } => it.solid ?? { walls: it.walls?.geometry, roofs: it.roofs?.geometry };

/** The same corners with an own copy of the triangles; never drawn. */
function solidCopy(g: BufferGeometry): BufferGeometry {
  const out = new BufferGeometry();
  out.setAttribute('position', g.getAttribute('position'));
  if (g.index) out.setIndex(new BufferAttribute(g.index.array.slice(), 1));
  return out;
}

/** Whether (x, z) lies within `margin` of a box in plan. */
const nearBox = (b: Extent, x: number, z: number, margin: number): boolean => x >= b.minX - margin && x <= b.maxX + margin && z >= b.minZ - margin && z <= b.maxZ + margin;

/** Collapses the triangles [first, first + count) of an indexed geometry to points (not drawn, no collision). */
function degenerate(g: BufferGeometry, [first, count]: [number, number]): void {
  const index = g.index;
  if (!index || count <= 0) return;
  const a = index.array;
  for (let t = first; t < first + count; t++) {
    const v = a[t * 3]!;
    a[t * 3 + 1] = v;
    a[t * 3 + 2] = v;
  }
  index.needsUpdate = true;
}

/** A geometry of the triangles [first, first + count) (positions shared, world space: the tiles sit at the origin). */
function rangeGeometry(g: BufferGeometry, [first, count]: [number, number]): BufferGeometry | undefined {
  if (count <= 0 || !g.index) return undefined;
  const out = new BufferGeometry();
  out.setAttribute('position', g.getAttribute('position'));
  const idx = g.index.array.slice(first * 3, (first + count) * 3);
  out.setIndex(new BufferAttribute(idx, 1));
  return out;
}

/** Vertices and indices per far box (tools/map/world/jobs.ts `addBox`: four walls of 4 vertices, then the top's 4). */
const BOX_VERTICES = 20;
const BOX_INDICES = 30;

/** Collapses the far boxes whose top centre lies within 3 m of the convex ring `ring` (the house's footprint). */
function hideBoxesInside(g: BufferGeometry, ring: readonly Vec2[]): void {
  const pos = g.getAttribute('position');
  const index = g.index;
  if (!index || pos.count % BOX_VERTICES !== 0) return;
  const xs = ring.map((p) => p[0]);
  const zs = ring.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs) - 3, Math.max(...xs) + 3, Math.min(...zs) - 3, Math.max(...zs) + 3];
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  let changed = false;
  for (let k = 0; k < pos.count / BOX_VERTICES; k++) {
    let x = 0;
    let z = 0;
    for (let v = 16; v < 20; v++) {
      x += pos.getX(k * BOX_VERTICES + v) / 4;
      z += pos.getZ(k * BOX_VERTICES + v) / 4;
    }
    if (x < x0 || x > x1 || z < z0 || z > z1) continue;
    // inside the ring, or its centre within the footprint's box (a box is larger than the footprint it replaces)
    if (!insideOutline(ring, x, z) && Math.hypot(x - cx, z - cz) > 3) continue;
    degenerate(g, [(k * BOX_INDICES) / 3, BOX_INDICES / 3]);
    changed = true;
  }
  if (changed) index.needsUpdate = true;
}

/**
 * Far boxes: vertex colours, or in the facade look their facade tone
 * (`look` 1), and the 1 km cells whose detailed buildings are shown are moved
 * out of view in the vertex shader.
 */
function farMaterial(hide: { value: number[] }, look: { value: number }): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.vtFarHide = hide;
    shader.uniforms.vtFacadeLook = look;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 vtCell;\nattribute vec3 vtTone;\nuniform float vtFarHide[16];\nuniform float vtFacadeLook;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb = mix(vColor.rgb, vtTone, vtFacadeLook);')
      .replace('#include <project_vertex>', '#include <project_vertex>\nif (vtFarHide[int(vtCell.x + 0.5)] > 0.5) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);');
  };
  m.customProgramCacheKey = () => 'vt-far-boxes';
  snowOn(m);
  townLightsOn(m);
  return m;
}

/** Frees a version 2 terrain tile's GPU buffers; the texture coordinates and triangles shared by every tile stay. */
function disposeTerrain(g: BufferGeometry): void {
  const uv = g.getAttribute('uv');
  g.deleteAttribute('uv');
  for (const b of sharedTerrain.values()) if (b.uv === uv && b.index === g.index) g.setIndex(null);
  g.dispose();
}

/** Disposes the geometries, materials and textures under `root`, except the shared materials in `keep`. */
export function disposeObject(root: Object3D, keep: readonly Material[] = []): void {
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    if (m.geometry.userData.shared) disposeTerrain(m.geometry);
    else m.geometry.dispose();
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      if (keep.includes(mat)) continue;
      const map = (mat as MeshBasicMaterial).map;
      map?.dispose();
      const img = map?.image as { close?: () => void } | undefined;
      img?.close?.();
      mat.dispose();
    }
  });
}
