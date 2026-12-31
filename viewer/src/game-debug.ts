/** The console and test handle of the game (`GameHandle.debug`, `window.vt` in the local app); its members are not a stable API. */
import { Vector3, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import type { makeGameBenchmark } from './game-benchmark.ts';
import type { GameHills } from './game-hills.ts';
import type { makeGameHouse } from './game-house.ts';
import type { makeGameObjects } from './game-objects.ts';
import type { GameHandle } from './game-options.ts';
import type { GameOpenPicture } from './game-open-picture.ts';
import type { GamePause } from './game-pause.ts';
import type { makeRaceDialogs } from './game-race-dialogs.ts';
import type { makeGameRaces } from './game-races.ts';
import type { GameSettings } from './game-settings.ts';
import type { makeGameSplit } from './game-split.ts';
import type { SplitMaps } from './split-maps.ts';
import type { makeSplitRace } from './split-race.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { makeGameWalk } from './game-walk.ts';
import type { GamepadInput } from './gamepad.ts';
import { parseQuality } from './graphics.ts';
import type { Action, DesktopInput } from './input.ts';
import type { Graphics } from './lighting.ts';
import type { PluginHost } from './plugins.ts';
import type { SettingsPage } from './settings-page.ts';
import type { FrameSummary } from './stats.ts';
import type { TouchControls } from './touch-controls.ts';
import type { CompositeWorld } from './world.ts';

export interface GameDebugHost {
  game: GameState;
  ready: Promise<void>;
  dispose(): Promise<void>;
  plugins: PluginHost<GameHandle>;
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  world: CompositeWorld;
  graphics: Graphics;
  desktop: DesktopInput;
  gamepad: GamepadInput;
  touch: TouchControls;
  settingsPage: Pick<SettingsPage, 'isOpen'>;
  prefs: GameSettings;
  players: ReturnType<typeof makeRaceDialogs>['players'];
  jumps: GameTeleport;
  houseArea: ReturnType<typeof makeGameHouse>;
  objectArea: ReturnType<typeof makeGameObjects>;
  raceArea: ReturnType<typeof makeGameRaces>;
  hills: Pick<GameHills, 'list'>;
  walkArea: ReturnType<typeof makeGameWalk>;
  benchArea: ReturnType<typeof makeGameBenchmark>;
  pause: GamePause;
  split: ReturnType<typeof makeGameSplit>;
  splitMaps: SplitMaps;
  splitRace: ReturnType<typeof makeSplitRace>;
  openPicture: GameOpenPicture;
  toggleDriving(): Promise<void>;
  /** Measures the frame rate for `ms`. */
  measure(ms?: number): Promise<FrameSummary>;
  onAction(a: Action): void;
  /** The frame rate of the last second, and what the last frame drew. */
  stats(): Record<string, unknown>;
}

export function gameDebug(host: GameDebugHost): Record<string, unknown> {
  const { game, ready, dispose, plugins, renderer, scene, camera, world, graphics, desktop, gamepad, touch, settingsPage, prefs, players, jumps, houseArea, objectArea, raceArea, hills, walkArea, benchArea, pause, openPicture, split, splitMaps, splitRace, toggleDriving, measure, onAction, stats } = host;
  const { setLevel, walk, walkStairs } = walkArea;
  const { bench, startBenchmark, toggleRecording } = benchArea;
  return {
    ready,
    dispose,
    plugins,
    renderer,
    scene,
    camera,
    get walker() {
      return game.walker;
    },
    get plan() {
      return houseArea.plan;
    },
    get village() {
      return game.scenery && { kind: game.scenery.kind, manifest: game.worldPkg?.manifest ?? (game.scenery as { manifest?: unknown }).manifest, buildings: game.scenery.buildings, hidden: game.scenery.hidden, terrainHeightAt: game.scenery.terrainHeightAt, extent: game.scenery.extent };
    },
    /** Tile counts and memory of a world package (tests). */
    get world() {
      return game.worldPkg?.info();
    },
    /** The road network of the loaded centreline tiles of a world package (tests). */
    get worldRoads() {
      return game.worldPkg?.network;
    },
    /** The road tunnels of a world package (tests). */
    get worldTunnels() {
      return game.worldPkg?.tunnels;
    },
    /** Level of the world terrain tile drawn at (x, z), and the finest built there (tests). */
    worldLevelAt(x: number, z: number) {
      return game.worldPkg?.levelAt(x, z);
    },
    get placement() {
      return houseArea.placement;
    },
    /** Placing the house by hand (tests). */
    get housePlacer() {
      return houseArea.placer;
    },
    /** Placing an object of a plugin's own (tests). */
    get objectPlacer() {
      return objectArea.placer;
    },
    get buildingStyle() {
      return game.scenery?.buildingStyle;
    },
    get collisionParts() {
      return world.built;
    },
    get spawns() {
      return houseArea.spawns;
    },
    /** Driving mode state (undefined before the first V press). */
    get driving() {
      if (!game.driving) return undefined;
      const v = game.driving.vehicle;
      return {
        active: game.driving.active,
        view: game.driving.view,
        kind: game.driving.kind,
        wheelie: game.driving.bike.wheelie,
        crash: game.driving.bike.crash?.cause,
        lastLanding: game.driving.bike.lastLanding,
        x: v.position.x,
        y: v.position.y,
        z: v.position.z,
        yaw: v.yaw,
        pitch: v.pitch,
        roll: v.roll,
        speedKmh: v.speed * 3.6,
        /** Where and how it is drawn: between two steps of the physics. */
        drawn: v.drawn,
        surface: v.surface,
        grounded: v.grounded,
        onRoof: v.roof.carried,
        hit: v.hit,
        ground: game.driving.groundAt(v.position.x, v.position.z, v.position.y, v.level),
        /** The top speed scales in effect (race rules or the settings) and whether trunks collide now. */
        topSpeedScale: { car: game.driving.car.topSpeedScale, bike: game.driving.bike.topSpeedScale },
        /** All vehicles leave the ground as in every race before. */
        raceRules: game.driving.car.raceRules && game.driving.bike.raceRules && game.driving.kart.raceRules,
        treeCollisions: game.worldPkg?.treeCollisions,
      };
    },
    /** The nearest drivable road point `ahead` m in front of the car, with its direction (tests steer along it). */
    roadAhead(ahead: number) {
      if (!game.driving) return undefined;
      const v = game.driving.vehicle;
      const h = game.driving.world.roads.nearest(v.position.x - Math.sin(v.yaw) * ahead, v.position.z - Math.cos(v.yaw) * ahead, 100, v.yaw);
      return h && { x: h.x, z: h.z, yaw: h.yaw, distance: h.distance };
    },
    /** Push out of the obstacles (buildings, house) of a vertical capsule at the car, from `low` to `high` m above its wheels (tests). */
    probeObstacles(low: number, high: number, radius: number) {
      if (!game.driving) return undefined;
      const p = game.driving.vehicle.position;
      return game.driving.world.obstacles.pushOut(new Vector3(p.x, p.y + low, p.z), new Vector3(p.x, p.y + high, p.z), radius);
    },
    /** The tree trunks that collide now within `reach` of (x, z), in the game look of a world package (tests). */
    trunksNear(x: number, z: number, reach: number) {
      return game.worldPkg?.trunksNear(x, z, reach) ?? [];
    },
    /** The stored settings (bindings and options) and whether the settings page is open (tests). */
    get settings() {
      return { ...prefs.settings, open: settingsPage.isOpen };
    },
    /** Gamepad state: whether one is active, its name and this frame's intent (tests). */
    get gamepad() {
      return { active: gamepad.active, name: gamepad.name, intent: gamepad.intent };
    },
    /** The touch controls: whether they show, and what the fingers want (tests). */
    get touch() {
      return { shown: touch.shown, inUse: touch.inUse, intent: touch.intent };
    },
    /** Puts the car at (x, z) facing `yaw` (tests); `air`: at this height, falling, with this speed ahead, m/s. */
    placeCar(x: number, z: number, yaw: number, air?: { y: number; speed: number }) {
      const v = game.driving?.vehicle;
      v?.place(x, z, yaw);
      if (!v || !air) return;
      v.position.y = air.y;
      v.grounded = false;
      v.vx = -Math.sin(yaw) * air.speed;
      v.vz = -Math.cos(yaw) * air.speed;
    },
    toggleDriving,
    /** The trains of a world package: `vt.trains.test(5, vt.walker.position)` puts five moving trains on the tracks near the player, `test(0, …)` takes them away. */
    get trains() {
      return game.worldPkg?.trains;
    },
    /** The train the player goes with (tests). */
    get ride() {
      return game.ride;
    },
    /** Teleports to (x, z) by the rules of teleport.ts and closes the map (tests). */
    teleportTo: jumps.to,
    startRace: raceArea.startRace,
    get teleporter() {
      return jumps.teleporter;
    },
    /** What the teleport asks of the world: roads, blocked spots, the highest thing at a point (tests). */
    get teleportQueries() {
      return jumps.queries;
    },
    /** The little hills to jump from (tests). */
    get hills() {
      return hills.list;
    },
    /** Races, the 3D designer and the map's race panel (tests). */
    get players() {
      return players;
    },
    get races() {
      return game.races;
    },
    get designer() {
      return game.designer;
    },
    get raceMap() {
      return game.raceMap;
    },
    /** Removed buildings and trees (tests). */
    get removals() {
      return game.removals;
    },
    /** What is drawn of the placed objects (tests). */
    get objects() {
      return objectArea.scene;
    },
    /** What is drawn of the sports pitches of the map (tests). */
    get pitches() {
      return objectArea.mappedPitches?.scene;
    },
    /** What is drawn of the airports of the map (tests). */
    get airports() {
      return objectArea.mappedAirports?.scene;
    },
    get airportLights() {
      return objectArea.mappedAirports?.lights;
    },
    /** The world package's streamer (tests). */
    get worldStreamer() {
      return game.worldPkg;
    },
    /** The map and route state, with the map screen and place search (tests). */
    get nav() {
      return game.nav;
    },
    get floors() {
      return houseArea.floors.map((f) => ({ level: f.level, name: f.name }));
    },
    setLevel,
    teleport: jumps.put,
    walk,
    walkStairs,
    measure,
    /** Runs the benchmark (`{ kind: 'sweep' }`, `{ kind: 'route', route: id }`): resolves with its report. */
    benchmark: startBenchmark,
    /** Stops a benchmark run. */
    stopBenchmark: () => bench.stop(),
    /** Starts a recording while playing, or stops it and saves the report and the route (the record action). */
    record: toggleRecording,
    action: onAction,
    /** The pause (game-pause.ts): `begin`, `end`, `on`, and the picture as data, `view()` (tests). */
    pause,
    /** The split screen (game-split.ts): `start([one, two])` with what each plays, without the dialog; `end()` (tests). */
    split,
    /** The maps in its parts (split-maps.ts). */
    splitMaps,
    /** The race on the split screen (split-race.ts): `rules` while there is one (tests). */
    splitRace,
    /** Everybody at the screen (tests). */
    seats: game.seats,
    /** Opening a picture again (game-open-picture.ts): `open`, `view` (tests). */
    openPicture,
    setView(yaw: number, pitch = 0) {
      desktop.yaw = yaw;
      desktop.pitch = pitch;
    },
    stats,
    /** Graphics quality shown now, and a setter (tests). */
    get quality() {
      return graphics.quality;
    },
    setQuality: (q: string) => graphics.setQuality(parseQuality(q, graphics.quality)),
    graphics,
  };
}
