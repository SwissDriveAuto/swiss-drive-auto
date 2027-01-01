/**
 * Loading the world: the map package and the house, the first view and where the visit starts, a map that grows while
 * the game runs, and where there is a map.
 */
import type { Group, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import type { ActionId } from './bindings.ts';
import { FINISHED_VIEW } from './finished-view.ts';
import type { GameCredits } from './game-credits.ts';
import type { makeGameHouse } from './game-house.ts';
import type { makeGameMap } from './game-map.ts';
import type { makeGameObjects } from './game-objects.ts';
import type { makeGameRaces } from './game-races.ts';
import type { GameSettings, makeGameSettings } from './game-settings.ts';
import { seatPosition } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { GameFeatures, GameOptions, LoadingScreen, StartPoint } from './game.ts';
import type { Hud } from './hud.ts';
import type { DesktopInput } from './input.ts';
import type { LastPlace } from './last-place.ts';
import type { Graphics } from './lighting.ts';
import { t } from './locale.ts';
import type { LocationHud } from './location-hud.ts';
import { AddressTiles, lv95Of, yawOf } from './location.ts';
import { packageFiles } from './manifest.ts';
import type { MapAt } from './map-screen.ts';
import type { Minimap } from './minimap.ts';
import { obstacleRules } from './obstacles.ts';
import { anchorWorld, toLocal } from './placement.ts';
import { RoomTracker } from './rooms.ts';
import { startGroundLook } from './scenery.ts';
import { treeSeason } from './settings.ts';
import { TerrainCut } from './terrain-cut.ts';
import type { TouchControls } from './touch-controls.ts';
import { Walker } from './walker.ts';
import { WorldEdge } from './world-edge.ts';
import { checkWorld, isWorldManifest, projectionOf, readOptionalJson, WorldStreamer, type TileSource } from './world-package.ts';
import type { CompositeWorld } from './world.ts';

/** At the start the picture near the player is waited for this long, ms. */
const START_WAIT_MS = 30_000;

export interface GameLoadHost {
  options: Pick<GameOptions, 'start' | 'house' | 'source' | 'userStore' | 'roadStyles' | 'placedObjects' | 'landmarks' | 'garages' | 'extraObjects' | 'plugins'>;
  features: Required<GameFeatures>;
  /** Where the house package is served (its files are relative to it). */
  houseUrl: string;
  /** The world package's files; `dispose` cancels every read. */
  worldSource: TileSource | undefined;
  /** The ground look for this visit (`visit.ground`). */
  visitGround: string | null;
  game: Pick<GameState, 'disposed' | 'loaded' | 'worldPkg' | 'scenery' | 'seats' | 'walker' | 'driving' | 'nav'>;
  signal: AbortSignal;
  splash: LoadingScreen;
  /** The line in the help that says what is loaded. */
  statusEl: HTMLElement;
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  /** At the feet of the player. */
  rig: Group;
  world: CompositeWorld;
  graphics: Graphics;
  desktop: DesktopInput;
  touch: TouchControls;
  hud: Hud;
  locationHud: LocationHud;
  minimap: Minimap;
  credits: Pick<GameCredits, 'show'>;
  prefs: GameSettings;
  applied: Pick<ReturnType<typeof makeGameSettings>, 'buildingStyle' | 'flySpeed' | 'renderHelpPanels'>;
  jumps: GameTeleport;
  houseArea: ReturnType<typeof makeGameHouse>;
  objectArea: Pick<ReturnType<typeof makeGameObjects>, 'showOwnObjects' | 'drawMapped' | 'setup' | 'editor'>;
  mapArea: Pick<ReturnType<typeof makeGameMap>, 'setupRoadTool' | 'setup'>;
  raceArea: Pick<ReturnType<typeof makeGameRaces>, 'setup'>;
  /** Give the game what was loaded; from then on `game` has it. */
  useWorld(world: WorldStreamer): void;
  useWalker(walker: Walker): void;
  useAddresses(tiles: AddressTiles | undefined): void;
  /** Whether roads and paths are drawn. */
  showRoads(): boolean;
  /** Throws when the game was disposed of meanwhile. */
  alive(): void;
  /** The key of an action for a note: the sign on a touch screen, else the key. */
  keys(id: ActionId): string;
  /** The note at the first start, then `after`; false when it is not shown. */
  tellHelpKey(after: string): boolean;
  /** A key hint that shows up on its own: only with all notes on. */
  showHint(text: string): void;
  setLevel(i: number): void;
  /** Puts the player back where an earlier visit ended. */
  placeBack(last: LastPlace, x: number, z: number): Promise<void>;
  /** Whether (x, z) lies over the house's lowest level outline. */
  overHouse(x: number, z: number): boolean;
  playerPosition(): { x: number; y: number; z: number; yaw: number } | undefined;
}

export function makeGameLoad(host: GameLoadHost) {
  const { options, features, houseUrl, worldSource, visitGround, game, signal, splash, statusEl, renderer, scene, camera, rig, world, graphics, desktop, touch, hud, locationHud, minimap } = host;
  const { credits, prefs, applied, jumps, houseArea, objectArea, mapArea, raceArea, useWorld, useWalker, useAddresses, showRoads, alive, keys, tellHelpKey, showHint, setLevel, placeBack, overHouse, playerPosition } = host;
  const { userStore } = options;

  /** The address layer of a package as this game uses it (none without the feature). */
  const addressLayer = (w: WorldStreamer | undefined) => (features.addresses ? w?.manifest.address : undefined);
  /** The host gives the URL of each file of the house instead. */
  const houseSource = options.house && 'resolve' in options.house ? options.house : undefined;
  /** Look of a world package's ground (Y): `visit.ground` (game, low, high; `imagery` is high) for one visit, else the stored choice, else the game look; only the game look without the imagery feature. */
  const groundParam = features.imagery ? (visitGround) : 'game';
  /** The point `start` asks for (undefined: over the house or the site centre); a function is asked in `load`. */
  let atParam: StartPoint | LastPlace | undefined = typeof options.start === 'function' ? undefined : options.start;
  /** The flying body stays this far above the terrain, m (feet; the eyes are a body height higher). */
  const FLY_CLEARANCE = 0.3;
  /** Haze of a world package (exponential squared fog density, per m): about 40 % at 10 km. */
  const WORLD_FOG = 7e-5;

  /** The JSON at `url`, or undefined when the server does not have it (404). */
  async function fetchOptionalJson(url: string): Promise<unknown> {
    const res = await fetch(url, { cache: 'no-store' });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  }

  async function load(): Promise<void> {
    splash.step(t('game.loading.packages'), 0, 0.05);
    const [checkedHouse, houseAtUrl, mapJson] = await Promise.all([
      houseSource ? houseArea.readChecked(houseSource) : undefined,
      options.house && !houseSource ? fetchOptionalJson(`${houseUrl}manifest.json`) : undefined,
      worldSource ? readOptionalJson(worldSource, 'manifest.json', { fresh: true }) : undefined,
    ]);
    alive();
    if (typeof options.start === 'function') {
      try {
        atParam = options.start();
      } catch (err) {
        console.error('[viewer] the start option failed; starting at the default place', err);
      }
    }
    const houseJson = checkedHouse?.manifest ?? houseAtUrl;
    if (!houseJson && !mapJson) throw houseArea.error ?? new Error('the server has neither a house nor a map package');
    const houseFiles = checkedHouse?.files ?? (houseJson ? packageFiles(houseJson, houseUrl) : undefined);
    const houseManifest = await houseArea.open(checkedHouse, houseJson, houseFiles, !!mapJson);
    const loader = new GLTFLoader();
    const info: string[] = [];

    if (mapJson && worldSource && isWorldManifest(mapJson)) {
      const egid = houseManifest?.building?.egid;
      const t0 = performance.now();
      const m = checkWorld(mapJson);
      const w = new WorldStreamer(m, { renderer, loader, graphics, world, source: worldSource, quality: () => graphics.quality, ...(options.landmarks ? { landmarks: options.landmarks } : {}), ...(options.garages ? { garages: options.garages } : {}), ...(options.extraObjects ? { extraObjects: options.extraObjects } : {}), ownObjects: !!options.plugins?.length, ...(houseManifest ? { terrainCut: new TerrainCut() } : {}) });
      // (where the package puts the house: the building it replaces stands there also when the player moved the house)
      if (typeof egid === 'number') w.hideEgids([egid], houseArea.ownOutline(m.origin));
      useWorld(w);
      void objectArea.showOwnObjects();
      const wo = prefs.options();
      w.treeCollisions = wo.treeCollisions;
      w.setObstacles(obstacleRules('free', wo));
      w.trains.enabled = wo.trains;
      w.showTrees = wo.trees;
      w.farBuildings = wo.farBuildings;
      w.treeDetail = wo.treeDetail;
      w.grassDetail = wo.grassDetail;
      w.pavements = wo.pavements;
      w.softShade = wo.softShade;
      w.photoLeaves = wo.photoLeaves;
      w.streetDetails = wo.streetDetails;
      w.treeSeason = treeSeason(wo);
      w.roads.visible = showRoads();
      applied.buildingStyle = w.setBuildingStyle(applied.buildingStyle);
      if (!features.imagery && !w.looks.includes('game')) throw new Error('this map package has no land cover for the game look, and this game shows no aerial imagery: build it with npm run map:world -- --layers ground');
      w.setLook(startGroundLook(groundParam, prefs.options().groundLook));
      scene.add(w.root);
      const e = w.extent;
      // a large area: a thinner haze, a wide fade at its edge, a far horizon
      const size = Math.max(e.maxX - e.minX, e.maxZ - e.minZ);
      // the haze thins out with the area (3.6e-4 at 3 km, about 7e-5 from 15 km); the edge fade widens with it (350 m at 3 km, 2 km at 40 km)
      worldArea = { size, atmosphere: { fogDensity: Math.max(WORLD_FOG, 3.6e-4 * Math.min(1, 3000 / size)), edgeWidth: Math.min(2000, Math.max(350, size * 0.05)) } };
      graphics.setArea(size, e, worldArea.atmosphere);
      worldEdge = new WorldEdge();
      graphics.dimAtNight(worldEdge.material);
      worldEdge.update(w);
      scene.add(worldEdge.root);
      camera.far = 60000;
      camera.updateProjectionMatrix();
      applied.flySpeed = prefs.options().flySpeed / 3.6;
      credits.show(w);
      if (atParam && 'mode' in atParam && w.outside(atParam.e - w.origin.e0, w.origin.n0 - atParam.n, 0)) atParam = undefined;
      // the tiles under the house (or the site centre) first: the house stands on them
      const start = atParam ? { x: atParam.e - w.origin.e0, z: w.origin.n0 - atParam.n } : houseManifest ? anchorWorld(houseManifest, w.origin) : { x: 0, z: 0 };
      rig.position.set(start.x, (w.groundBelow(start.x, start.z) ?? 0) + 20, start.z);
      statusEl.textContent = t('game.loading.tiles');
      await jumps.pictureFinished(START_WAIT_MS, (done, total) => splash.step(t('game.loading.tilesCount', { done, total }), 0.05, 0.6, total ? done / total : 0));
      alive();
      info.push(t('game.status.world', { width: ((e.maxX - e.minX) / 1000).toFixed(0), height: ((e.maxZ - e.minZ) / 1000).toFixed(0), tiles: m.terrain.tiles.length, levels: m.levels.length, seconds: ((performance.now() - t0) / 1000).toFixed(1) }));
      if (houseManifest) {
        houseArea.placeOnTerrain(w, houseManifest);
        w.settleCut();
      }
    } else if (mapJson) {
      throw new Error('the map package is not a world package (the single-square package of earlier versions is no longer read): build one with npm run map:world');
    }
    if (houseFiles && houseArea.plan) {
      splash.step(t('game.loading.house'), 0.7, 0.8);
      const surfaces = await houseArea.load(houseFiles, houseArea.plan, checkedHouse, loader);
      applied.renderHelpPanels(prefs.settings.bindings);
      info.push(t(houseArea.roof ? 'game.status.houseRoof' : 'game.status.house', { floors: houseArea.floors.length, surfaces }));
    }

    if (game.worldPkg) locationHud.setPackage(game.worldPkg.manifest.origin, addressLayer(game.worldPkg), game.worldPkg.source, projectionOf(game.worldPkg.manifest));
    const tunnels = game.worldPkg?.tunnels;
    locationHud.tunnelAt = tunnels ? (x, y, z) => tunnels.nameAt(x, y, z) : undefined;
    const rooms = houseArea.house && houseArea.plan?.rooms?.length ? new RoomTracker(houseArea.plan) : undefined;
    locationHud.roomAt = rooms
      ? (x, y, z) => {
          const local = toLocal(houseArea.placement, x, y, z);
          return rooms.nameAt(local.x, local.y, local.z);
        }
      : undefined;
    const walker = new Walker(world, { killY: (game.scenery?.lowest ?? 0) - 50 });
    useWalker(walker);
    const addresses = addressLayer(game.worldPkg);
    if (game.worldPkg && addresses) useAddresses(new AddressTiles(addresses, game.worldPkg.source));
    if (game.scenery) jumps.setup(game.scenery);
    // races are saved in the user store: without one there are none (no list, no designers, no start flags)
    if (game.worldPkg?.manifest.map && options.roadStyles) await mapArea.setupRoadTool(game.worldPkg, options.roadStyles);
    if (game.worldPkg?.manifest.objects) objectArea.drawMapped(game.worldPkg);
    if (game.worldPkg?.manifest.map && options.placedObjects) await objectArea.setup(game.worldPkg, options.placedObjects);
    if (game.scenery && userStore) raceArea.setup(game.scenery, userStore);
    if (game.worldPkg && userStore && houseManifest) houseArea.setupPlacer(userStore, houseManifest);
    if (game.worldPkg) mapArea.setup(game.worldPkg);
    if (game.worldPkg && options.source?.watch) {
      const w = game.worldPkg;
      const area = worldArea!;
      const stop = options.source.watch((m) => {
        if (game.disposed || game.worldPkg !== w) return;
        try {
          growWorld(w, checkWorld(m), area);
        } catch (err) {
          console.error('[world] the grown map could not be added', err);
        }
      });
      signal.addEventListener('abort', stop, { once: true });
    }
    if (game.scenery) {
      // flying stops at the terrain, except over the house, whose lower levels may lie below the ground around it
      const v = game.scenery;
      walker.flyFloor = (x, z, y) => {
        if (overHouse(x, z)) return undefined;
        // in a road tunnel its deck, not the hill above
        const g = v.terrainHeightAt(x, z);
        const tube = y === undefined ? undefined : game.worldPkg?.network.tunnelAt(x, z, y, g, 1, undefined, true);
        if (tube) return tube.deck + FLY_CLEARANCE;
        // in a garage its floor
        const below = y !== undefined && g !== undefined && y < g + FLY_CLEARANCE + 1 ? game.worldPkg?.garages?.groundAt(x, z, y, g) : undefined;
        if (below !== undefined && below < g!) return below + FLY_CLEARANCE;
        return g === undefined ? undefined : g + FLY_CLEARANCE;
      };
    }
    if (game.scenery) {
      // fly in over the site centre (a world package: the house), looking north at it
      const c = atParam ? { x: atParam.e - game.scenery.origin.e0, z: game.scenery.origin.n0 - atParam.n } : game.worldPkg && houseArea.house ? { x: houseArea.placement.x, z: houseArea.placement.z } : { x: 0, z: 0 };
      const known = game.scenery.terrainHeightAt(c.x, c.z);
      // (the ground may not be there yet, for example when the page loaded in a tab behind another one, which draws nothing)
      const ground = known ?? game.worldPkg?.groundBelow(c.x, c.z) ?? 0;
      const e = game.scenery.extent;
      const back = Math.min(400, (e.maxZ - e.minZ) / 8);
      walker.respawnTo.set(c.x, ground + 2, c.z);
      walker.fly = true;
      if (atParam && 'mode' in atParam) await placeBack(atParam, c.x, c.z);
      else if (atParam) {
        // yaw 0 looks north (−z); a heading turns clockwise seen from above
        jumps.put(c.x, ground + atParam.height, c.z, yawOf(atParam.heading));
        desktop.pitch = -0.15;
        if (known === undefined) void riseOverGround(c.x, c.z, atParam.height);
      } else {
        jumps.put(c.x, ground + 180, c.z + back, 0);
        desktop.pitch = -Math.atan2(180, back);
        if (known === undefined) void riseOverGround(c.x, c.z + back, 180);
      }
      const opening = walker.fly ? touch.inUse ? t('game.touch.hint.fly') : houseArea.ready ? t('game.hint.flying', { fly: keys('fly'), first: keys('level-0'), last: keys('level-8') }) : t('game.hint.flyingNoHouse', { fly: keys('fly') }) : '';
      if (!tellHelpKey(opening) && opening) showHint(opening);
      if (houseArea.error) hud.setNote(t('game.house.failed'));
    } else {
      const start = houseArea.spawns[0]!;
      walker.respawnTo.set(start.x, start.y, start.z);
      setLevel(0);
    }
    if (game.worldPkg) {
      // the opening view looks over a wider area than the tiles under the house: let it fill in behind the splash; what
      // is near the player is waited for longer
      lastNear = -Infinity;
      reportPosition(performance.now());
      const near = jumps.pictureFinished(START_WAIT_MS, () => undefined);
      await game.worldPkg.settled(15000, (done, total) => splash.step(t('game.loading.view'), 0.8, 1, total ? done / total : 0));
      await near;
      alive();
    }
    splash.done();
    statusEl.textContent = t('game.status.loaded', { info: info.join('; ') });
    console.info(`[viewer] loaded ${info.join('; ')}`);
  }

  /** The visit began before the ground at (x, z) was there: once it is, the player gets their height over it, unless they have left. */
  async function riseOverGround(x: number, z: number, height: number): Promise<void> {
    const waits = () => !game.disposed && !!game.walker?.fly && !game.driving?.active && game.walker.position.x === x && game.walker.position.z === z;
    while (waits()) {
      const ground = game.scenery?.terrainHeightAt(x, z);
      if (ground !== undefined) {
        game.walker!.respawnTo.y = ground + 2;
        return jumps.put(x, ground + height, z);
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /**
   * A neighbouring block joined the world (a published map that grows, published-world.ts): its tiles are added to the
   * streamer, and the haze's edge, the map, the routes and the address lookup cover the larger area. The player stays
   * where they are; the haze keeps the density it started with.
   */
  function growWorld(w: WorldStreamer, m: WorldManifest, area: { size: number; atmosphere: { fogDensity?: number; edgeWidth?: number } }): void {
    const before = w.tree.roots.length;
    // a manifest heard twice (a block that joined while the game was loading) adds nothing
    if (!w.extend(m)) return;
    // the fall limit follows the lowest ground of the larger world
    if (game.walker) game.walker.options.killY = Math.min(game.walker.options.killY, w.lowest - 50);
    graphics.setArea(area.size, w.extent, area.atmosphere);
    worldEdge?.update(w);
    const layer = addressLayer(w);
    locationHud.setPackage(w.manifest.origin, layer, w.source, projectionOf(w.manifest));
    useAddresses(layer ? new AddressTiles(layer, w.source) : undefined);
    game.nav?.setWorld(w.manifest.map, credits.show(w));
    objectArea.editor?.mapChanged();
    minimap.border?.add(w.manifest.map?.border);
    console.info(`[world] the map grew: ${w.tree.roots.length - before} more root tile(s), ${((w.extent.maxX - w.extent.minX) / 1000).toFixed(0)} × ${((w.extent.maxZ - w.extent.minZ) / 1000).toFixed(0)} km`);
  }

  /** Whether a world that grows can grow to (x, z) (a published map's block not open yet, or one open). */
  function worldReaches(x: number, z: number): boolean {
    if (!options.source?.reaches || !game.scenery) return false;
    // not rounded: a point just beside a seam is in its own block; a block that joined but has no ground yet counts too
    return !!game.worldPkg?.loadingAt(x, z) || options.source.reaches(game.scenery.origin.e0 + x, game.scenery.origin.n0 - z);
  }

  /** Whether there is a map at (x, z): inside the world now, or where it can grow to. */
  function hasMap(x: number, z: number): boolean {
    return mapAt(x, z) !== 'none';
  }

  /** Whether the world has a block at (x, z) that has ground (its extent may have gaps between blocks). */
  function covers(x: number, z: number): boolean {
    // (a source that does not say what it reaches: a block still loading its ground counts, there is no `far` for it)
    if (game.worldPkg) return !game.worldPkg.outside(x, z, 0) || (!options.source?.reaches && game.worldPkg.loadingAt(x, z));
    const e = game.scenery?.extent;
    return !!e && x >= e.minX && x <= e.maxX && z >= e.minZ && z <= e.maxZ;
  }

  function mapAt(x: number, z: number): MapAt {
    return covers(x, z) ? 'here' : worldReaches(x, z) ? 'far' : 'none';
  }

  /** Tells a world that grows (published-world.ts) where the player is, every half second: it opens the blocks within reach. */
  let lastNear = -Infinity;
  function reportPosition(time: number): void {
    if (!options.source?.near || !game.scenery || time - lastNear < 500) return;
    const p = playerPosition();
    if (!p) return;
    lastNear = time;
    const { e, n } = lv95Of(game.scenery.origin, p.x, p.z);
    // (behind a screen only the blocks that the picture needs: the connection is for its files)
    const within = jumps.jumpWait.waiting || !game.loaded ? FINISHED_VIEW.blocks : undefined;
    options.source.near(e, n, within);
    for (let i = 1; i < game.seats.length; i++) {
      const other = seatPosition(game.seats[i]!);
      const at = lv95Of(game.scenery.origin, other.x, other.z);
      options.source.near(at.e, at.n, within);
    }
  }

  /** The size and haze the world started with (a world that grows keeps them). */
  let worldArea: { size: number; atmosphere: { fogDensity?: number; edgeWidth?: number } } | undefined;
  /** The edge of the world's data, drawn where it ends (world-edge.ts). */
  let worldEdge: WorldEdge | undefined;

  return {
    load,
    /** Whether the visit starts at a point of its own, not at the house or the site centre. */
    get startsElsewhere() { return !!atParam; },
    worldReaches,
    hasMap,
    covers,
    mapAt,
    reportPosition,
    /** The next frame tells the source where the player is. */
    reportSoon: () => void (lastNear = -Infinity),
  };
}
