/**
 * The game engine: `startGame(options)` builds the game into a container and returns a handle. Everything that runs
 * the game lives here (renderer, scene, input, HUDs, settings page, loading, the house, the world package, driving,
 * races and their designers, the map, removals, the frame loop); where the world, the house and the user data come
 * from, and which optional features run, are options. The local app (main.ts) reads the URL and the local server and
 * starts it. See viewer/README.md, "Architecture".
 */
import {
  Group,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  BufferAttribute,
  BufferGeometry,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  Box3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';
import type { Plan, Vec2 } from '../../tools/house/types.ts';
import type { Light } from 'three';
import { mergeFurniture, prepareHinges, prepareInterior } from './interior.ts';
import { creditLine, mapCredits, type MapCredits } from './credits.ts';
import { creditsPage, type CreditsSection } from './credits-page.ts';
import { Collider } from './collider.ts';
import { anchorWorld, houseBox, IDENTITY, placeHouse, toLocal, toWorld, type HousePlacement } from './placement.ts';
import { houseFootprint, insetConvex, insideConvex, plinthGeometry, type Footprint } from './footprint.ts';
import { TerrainCut } from './terrain-cut.ts';
import { checkHousePlace, fromObjectPlace, houseId, placeDoc, placeOf, samePlace, toObjectPlace, withPlace, type HousePlace } from './house-place.ts';
import { HousePlacer, type HousePlacerHost } from './house-placer.ts';
import { rayGround } from './design-pick.ts';
import { BUILDING_LOOKS, type BuildingStyle, GROUND_LOOKS, nextBuildingStyle, nextGroundLook, startBuildingStyle, startGroundLook } from './scenery.ts';
import { checkWorld, disposeObject, isWorldManifest, projectionOf, readOptionalJson, WorldStreamer, type TileSource } from './world-package.ts';
import type { OpeningBox } from '../../tools/map/tunnels.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { WorldEdge } from './world-edge.ts';
import type { Scenery } from './scenery.ts';
import { CompositeWorld } from './world.ts';
import { Hud, versionLines } from './hud.ts';
import { LocationHud } from './location-hud.ts';
import { RoomTracker } from './rooms.ts';
import { DesktopInput, MOUSE_SENSITIVITY, SnapTurn, XrInput, type Action } from './input.ts';
import { HELD_CLASS, InputHold } from './input-hold.ts';
import { GamepadInput, NO_PAD_INTENT, type PadMode, type PadOptions } from './gamepad.ts';
import { keyChips, keyText, padChips, padText, type ActionId, type Bindings } from './bindings.ts';
import { areasInFrame, checkOverview, OutlineLayer, outlineShapes } from './map-overview.ts';
import { Navigation } from './navigation.ts';
import { checkPlaces } from './places.ts';
import { placesInFrame } from '../../tools/blocks/place-overview.ts';
import { groundOnLevel, levelByRoute, roadLevel, type Leg, type RoadLevel } from './gate-level.ts';
import { DrawnRoute, roadUnder } from './road-middle.ts';
import { findRoute, type NavGraph } from './route.ts';
import { obstacleRules } from './obstacles.ts';
import { TrainRide } from './train-ride.ts';
import { HELP_TOLD_KEY } from './storage-keys.ts';
import { BIKE_TOP_SPEED_KMH, builtInBike, CAR_TOP_SPEED, cloneSettings, RACE_TOP_SPEED_KMH, effectiveOptions, FLY_SPEED_MAX, defaultOptions, loadSettings, nextHelpLevel, raceStartsReach, saveSettings, stepFlySpeed, treeSeason, VEHICLE_CHOICES, type Options, type Settings } from './settings.ts';
import { GameMenu } from './game-menu.ts';
import { SettingsPage, type LanguageChange } from './settings-page.ts';
import { worksCredits } from './engine-credits.ts';
import type { GoToWork, WorkCredit } from './works-credits.ts';
import { ConfirmDialog } from './confirm-dialog.ts';
import { helpHidden, HOUSE_PLACE_ACTIONS, noteKeys, padHintText, renderDriveKeys, renderHelp, renderPadLayout } from './controls-help.ts';
import { readKeyboardLayout } from './control-text.ts';
import { openHouse, type HousePackage, type HouseSource } from './house-package.ts';
import { checkPlan, packageFiles, type PackageFiles } from './manifest.ts';
import { INTERIOR_FILES, type Manifest } from '../../tools/house/types.ts';
import { prepareSurfaces, setColourMode, type ColourMode } from './materials.ts';
import { computeSpawn, stairPath, type Spawn } from './spawn.ts';
import { FrameWindow, Measurement, type FrameSummary } from './stats.ts';
import { PathFollower, Walker } from './walker.ts';
import { DataWaitPanel, type DataMessage } from './data-wait.ts';
import { Driving } from './drive.ts';
import { engineChoices, EngineSound } from './engine-sound.ts';
import type { HeadlightPose } from './headlights.ts';
import { raceKind, type DriveKind, type VehicleInput } from './vehicle.ts';
import { paintOf, paintVehicle } from './vehicle-paint.ts';
import { objectCredits, type ExtraObject, type ExtraObjects } from './extra-objects.ts';
import type { LandmarkSource } from './landmark-layer.ts';
import { VehicleList, type VehicleSource } from './vehicle-list.ts';
import { DriveHud } from './drive-hud.ts';
import { rampLean } from './bike.ts';
import { WheelieMeter } from './bike-hud.ts';
import { DEFAULT_QUALITY, DETAIL_OFF, deviceQuality, nextQuality, parseQuality, QUALITIES, QUALITY_SETTINGS, type Quality } from './graphics.ts';
import type { GroundLookId } from './world-package.ts';
import { Graphics } from './lighting.ts';
import { packageStamp, Races } from './races.ts';
import { shownItems } from './object-doc.ts';
import { ObjectEditor } from './object-editor.ts';
import { ObjectLayer, type PlacedObjectsStore } from './object-layer.ts';
import { MappedAirports } from './mapped-airports.ts';
import { MappedPitches } from './mapped-pitches.ts';
import { ObjectScene } from './object-scene.ts';
import { DesignLayer, type RoadStorage, type RoadStore } from './road-design.ts';
import { RoadEditor } from './road-editor.ts';
import { roadSourceOf } from './road-facts.ts';
import { RaceMap } from './race-map.ts';
import { LeaderboardDialog } from './race-board-dialog.ts';
import { localLeaderboard, type LeaderboardSource } from './race-board.ts';
import { FIRST_PLAYER, LocalPlayers, PLAYER_COLOURS } from './players.ts';
import { PlayersDialog } from './players-dialog.ts';
import { Designer3d } from './race-design.ts';
import { testFrom, type Selection } from './race-editor.ts';
import type { Pose } from './race-model.ts';
import type { Level } from './roadnet.ts';
import { getListed, type UserStore } from './user-store.ts';
import { gameMarkup } from './game-markup.ts';
import { RemovalBook } from './removals.ts';
import { RemovalTool } from './removal-tool.ts';
import { stackOverlays, type MapAt, type MapOverlay } from './map-screen.ts';
import { BorderLine } from './border-line.ts';
import { Minimap, type MinimapLayers } from './minimap.ts';
import { Compass } from './compass.ts';
import { AddressTiles, describeLocation, headingOf, lv95Of, positionText, yawOf } from './location.ts';
import { resolvePlaceLabel, TOWN_REACH, townNear } from './place-label.ts';
import { TouchControls } from './touch-controls.ts';
import { addTouch } from './touch-mapper.ts';
import { LastPlaceSaver, type LastPlace, type LastPlaceStore } from './last-place.ts';
import { FINISHED_VIEW } from './finished-view.ts';
import { JUMP_WAIT, JumpWait, type JumpScreen } from './jump-wait.ts';
import { TELEPORT, Teleporter, type Arrival, type MoveMode, type PlaceQueries } from './teleport.ts';
import { teleportWorld } from './teleport-world.ts';
import { gameLocale, saveLanguage, storedLanguage, t, useLocale, type EngineKey } from './locale.ts';
import type { Locale } from './i18n.ts';
import { PluginHost, type GamePlugin, type PluginPage, type PluginRaces, type SlotSpecs, type PhysicsOptions, type RaceFinishedEvent, type RaceStartedEvent, type RaceRef } from './plugins.ts';
import { iconButton, titleRow } from './ui-buttons.ts';
import { Benchmark, type BenchmarkOptions } from './benchmark-run.ts';
import type { BenchmarkReport, MoveMode as PlayMode, SweepItem } from './benchmark-report.ts';
import { ENGINE_API_VERSION } from './version.ts';

const EYE_HEIGHT = 1.6;
/** Keyboard turn rate, radians per second. */
const TURN_SPEED = 1.8;
const WALK_SPEED = 1.4;
const RUN_SPEED = 3;
const FLY_SPEED = 4;
/** Shift multiplies any fly speed by FAST_FLY (over the map the speed is the `flySpeed` option, up to FLY_SPEED_MAX). */
const FAST_FLY = 5;
const VR_SPEED = 1.5;
/** Gamepad look rates at full right-stick deflection, radians per second. */
const PAD_TURN = 2.6;
const PAD_PITCH = 1.8;
const MEASURE_MS = 30_000;
/** The road tool shows the game's crossings this far around the player, m: about as far as roads and land cover are loaded. */
const CROSSINGS_REACH = 300;

/** Where the house package is served, and whether to load its furniture: `interior.glb`, or the file that is named. */
export interface HouseOptions {
  /** Base URL of the package, ending in `/` (its manifest is `manifest.json` there). */
  url: string;
  interior: boolean | string;
}

/** A player who comes back to their last place waits at most this long for the ground there, ms; then they start in the air over it. */
const PLACE_WAIT_MS = 30_000;
/** At the start the picture near the player is waited for this long, ms. */
const START_WAIT_MS = 30_000;
/** How long the note at the first start says which key shows all keys, ms. */
const HELP_NOTE_MS = 10_000;

/** A start over an LV95 point instead of over the house or the site centre. */
export interface StartPoint {
  e: number;
  n: number;
  /** Above the ground, m. */
  height: number;
  /** Degrees from north, clockwise. */
  heading: number;
}

/** Choices for one visit that do not go into the stored settings (the local app takes them from the URL). */
export interface VisitOptions {
  /** Options that win over the stored settings for this visit (settings.ts `urlOptions`). */
  settings?: Partial<Options>;
  /** Graphics quality for this visit: lowest, low, medium or high (graphics.ts `parseQuality`); default the saved setting. */
  quality?: string | null;
  /** A reversed floating-point depth buffer (default true). */
  reversedDepth?: boolean;
  /** WebXR eye buffer scale and foveation (default 1 and 1). */
  framebufferScale?: number;
  foveation?: number;
  /** House colours: by surface kind (default) or from the plan finishes. */
  colours?: ColourMode;
  /** Roads and paths drawn (default true). */
  roads?: boolean;
  /** Building look for this visit: facades, coloured or plain (scenery.ts `startBuildingStyle`); else the stored one. */
  buildings?: string | null;
  /** Ground look for this visit: game, low or high (scenery.ts `startGroundLook`); else the stored one. */
  ground?: string | null;
}

/** Optional features. Off: the feature's UI does not appear and its code does not run. */
export interface GameFeatures {
  /** The aerial imagery looks of the ground (Y, the settings choice); off: the game look only. */
  imagery: boolean;
  /** Removing buildings and trees for good (the designers' "everywhere", the settings tab); needs a user store. */
  removals: boolean;
  /** WebXR (the Enter VR button where a headset can be used). */
  xr: boolean;
  /** The package's address layer: the location line, building addresses as map destinations and removal labels; off: the layer is ignored even when the package has it. Optional (added in 0.1.1, default on), so features typed against 0.1.0 still compile. */
  addresses?: boolean;
  /** Several players on one computer (players.ts): a driver in the race start panel, the "Players" dialog, results per player and a local leaderboard of them; needs a user store, where the names are kept: turn it on only for a store that stays on the player's computer. Off: one player, no names. Optional (added in 0.3.0, default off). */
  localPlayers?: boolean;
  /** Saving the settings to a file and loading them ("Export settings" and "Import settings" on the settings page). Optional (added in 0.3.0, default on). */
  settingsFile?: boolean;
  /** The short note at the first start which key shows all keys; off: the host says it itself, for example on its loading screen. Optional (added in 0.3.0, default on). */
  helpNote?: boolean;
}

/** The local defaults of the features. */
export const DEFAULT_FEATURES: Readonly<Required<GameFeatures>> = { imagery: true, removals: true, xr: true, addresses: true, localPlayers: false, settingsFile: true, helpNote: true };

/** The loading screen the engine reports to (splash.ts `Splash` is one). */
export interface LoadingScreen {
  /** A step: its label, its span [from, to] of the whole bar, and the share done within it (0…1). */
  step(label: string, from: number, to: number, share?: number): void;
  done(): void;
  fail(message: string): void;
  /**
   * A jump (a teleport, the start of a race far away) waits for the world: show a screen that covers the game, also
   * after `done`. `label` names the place, '' when it has no name. The engine calls it only when the wait is not short,
   * takes the screen away with its `done`, and holds the player's input meanwhile (viewer/ENGINE.md, "Jumps").
   * Without this method the world is seen while it loads.
   */
  jump?(label: string): JumpScreen;
}

export interface GameOptions {
  /** The element the game builds its screen in (it gets the class `yourmap-game`; the HUD is fixed to the window). */
  container: HTMLElement;
  /** The host's own works by others (its models, textures, sounds), listed after the engine's on the page "Credits". */
  credits?: readonly WorkCredit[];
  /** The host's own sections on the page "Credits", after the sources of the map: for example where its map data can be had. */
  creditsSections?: readonly CreditsSection[];
  /** Something of the host at the top of the page "Credits", above the introduction, for example its logo. */
  creditsTop?: Element;
  /** The game's name at the top of the help, shown as text; undefined: "Swiss Drive Auto". */
  gameName?: string;
  /**
   * The host's version, for example a short commit hash: the last line of the frame-rate box, shown as text on one line
   * and cut when it is longer than 32 characters. Undefined or empty: no line.
   */
  versionText?: string;
  /** Where the world package's files come from (its `manifest.json` is read through it); undefined: no map. */
  source?: TileSource;
  /** The house package, under a base URL or with a URL from the host for each file (`resolve`); undefined: no house. */
  house?: HouseOptions | HouseSource;
  /**
   * The country outline for the full-screen map: the URL of an overview map file (`yourmap-overview`, e.g. the
   * engine's own `ch-overview.json`, package export `./engine/ch-overview.json`). Drawn where the world's map tiles
   * do not reach, and the map may be panned over all of it; undefined: the map shows the loaded area only.
   */
  outline?: string;
  /**
   * The country's places for the map's search and labels: the URL of a places file with an LV95 `origin` (e.g. the
   * engine's own `ch-places.json`, package export `./engine/ch-places.json`). Places the loaded area and the source's
   * place overview do not list are found too: where the world can reach them choosing one teleports there, elsewhere
   * the map shows them with "no map yet". Undefined: the search covers what the world has.
   */
  countryPlaces?: string;
  /** Where races, results, ghosts, drafts and removals are saved; undefined: no races and no removals. */
  userStore?: UserStore;
  /**
   * The player's road styles (surfaces and markings): in a user store (`{ store }`, collection `roads`), or as a text in
   * a storage of the page (`{ mapId, storage }`; without `setItem` they are only shown). Undefined: none.
   */
  roadStyles?: RoadStorage | RoadStore;
  /** Where the objects that the player places on the map are kept (`{ store }`, collection `objects`; a store without `put` only shows them). Undefined: none. */
  placedObjects?: PlacedObjectsStore;
  /**
   * Where the vehicles from model files come from (docs/make-a-vehicle.md), for the lists "Car" and "Motorbike" of the
   * settings; the first source that has an id wins. `vehicleFolder(url)` reads a folder of a web server, such as the
   * engine's own `models/vehicles/`. Undefined: the built-in vehicles only.
   */
  vehicles?: readonly VehicleSource[];
  /**
   * Where the landmarks come from: models that take the place of plain buildings on a map in Swiss coordinates
   * (viewer/ENGINE.md, "Landmarks"); the first source that has an id wins. `landmarkFolder(url)` reads a folder of a
   * web server, such as the engine's own `models/landmarks/`. Undefined: every building is plain.
   */
  landmarks?: readonly LandmarkSource[];
  /**
   * Objects of the host that are not in the map: a list, or a function that is asked for the areas around the player
   * (viewer/ENGINE.md, "Extra objects"). Drawn like the landmarks, also only on a map in Swiss coordinates. Undefined: none.
   */
  extraObjects?: ExtraObjects;
  /** Where the settings and the best times are kept (local storage; undefined: for the visit only). */
  settingsStorage?: Storage;
  /** Optional features; missing ones take `DEFAULT_FEATURES`. */
  features?: Partial<GameFeatures>;
  /**
   * Where to start; undefined: over the house or the site centre. A function is called once, when the world's manifest
   * has been read (a source that opens on its first read has opened by then), so a host can decide from what it learned
   * while opening; it returns the point, or undefined for the default. A last place (`readLastPlace`) puts the player
   * back there: in the same vehicle at rest, on foot or flying; one outside the map is the default.
   */
  start?: StartPoint | LastPlace | (() => StartPoint | LastPlace | undefined);
  /**
   * Where the player's place is saved while they play (last-place.ts), for the `start` of the next visit; undefined:
   * nowhere. Races, trains, teleports on their way, falls and editors are left out: the last good place stays.
   */
  lastPlace?: LastPlaceStore;
  visit?: VisitOptions;
  /** The loading screen to report progress to; undefined: none. */
  loading?: LoadingScreen;
  /** Plugins (plugins.ts, viewer/ENGINE.md), set up in this order before the world loads. */
  plugins?: readonly GamePlugin<GameHandle>[];
  /**
   * The language of the game's texts (i18n.ts `LOCALES`); undefined: the player's choice on the settings page, else
   * the browser's first supported language, else English (`gameLocale(settingsStorage)`).
   */
  locale?: Locale;
  /**
   * The host's own text for a message about map data on its way (data-wait.ts `DataMessage`: what it says, whether the
   * vehicle waits, the block ahead, why the last try failed); '' shows nothing, undefined the engine's text. Asked each
   * time the message changes.
   */
  dataMessage?: (message: DataMessage) => string | undefined;
}

export interface GameHandle {
  /** Resolves once the world (or the house) is loaded and the first view is ready. */
  readonly ready: Promise<void>;
  /** Stops the game and releases it (the container is emptied); `startGame` may then be called again. */
  dispose(): Promise<void>;
  /**
   * Holds the game's input while the host's own screen is over the game: keyboard, mouse, gamepad and VR controllers do
   * nothing, the picture goes on. Returns the release of this hold (several at once work; calling one again does
   * nothing). After the last release, a key or button still down acts only once it is pressed again.
   */
  holdInput(): () => void;
  /** The extra objects (`extraObjects`) that are drawn now, the nearest first: for credits of the host's own. */
  shownExtraObjects(): readonly ExtraObject[];
  /** The console and test handle (the local app puts it on `window.vt`); its members are not a stable API. */
  readonly debug: Record<string, unknown>;
  /**
   * Runs the benchmark (viewer/ENGINE.md, "Benchmark") once the game is ready: the three parts of the map, the sweep
   * or an own route. Resolves with the report, which is also saved in the user store's `benchmarks` (or offered as a
   * download) unless `save: false`; rejects when it cannot run (a race, no map) or is stopped.
   */
  benchmark(options?: BenchmarkOptions): Promise<BenchmarkReport>;
}

/**
 * How a vehicle drives (plugins.ts `PhysicsOptions`): the settings, or in a race (test drives too) the race's own: both
 * vehicles at `RACE_TOP_SPEED_KMH` and the trees' trunks always stopping them (trees switched off, or a ground without
 * trees, take their trunks with them: such a run is in the class without trees, race-model.ts `RaceClass`).
 */
const physicsOf = (o: Options, racing: boolean): PhysicsOptions =>
  racing ? { carTopSpeed: RACE_TOP_SPEED_KMH, bikeTopSpeed: RACE_TOP_SPEED_KMH, treeCollisions: true } : { carTopSpeed: o.carTopSpeed, bikeTopSpeed: o.bikeTopSpeed, treeCollisions: o.treeCollisions };

/** Thrown inside a load that `dispose` overtook. */
class GameDisposed extends Error {}

export async function startGame(options: GameOptions): Promise<GameHandle> {
  const { container, userStore, settingsStorage } = options;
  const visit = options.visit ?? {};
  // a feature given as undefined keeps its default
  const features: Required<GameFeatures> = { ...DEFAULT_FEATURES, ...Object.fromEntries(Object.entries(options.features ?? {}).filter(([, v]) => v !== undefined)) };
  /** The address layer of a package as this game uses it (none without the feature). */
  const addressLayer = (w: WorldStreamer | undefined) => (features.addresses ? w?.manifest.address : undefined);
  /** The point `start` asks for (undefined: over the house or the site centre); a function is asked in `load`. */
  let atParam: StartPoint | LastPlace | undefined = typeof options.start === 'function' ? undefined : options.start;
  /** Where the house package is served (its files are relative to it). */
  const houseUrl = options.house && 'url' in options.house ? options.house.url : '';
  /** The host gives the URL of each file of the house instead. */
  const houseSource = options.house && 'resolve' in options.house ? options.house : undefined;
  /** Aborted by `dispose`: removes every window and document listener the engine added itself. */
  const listening = new AbortController();
  const { signal } = listening;
  let disposed = false;
  /** The world package's files; every read (tiles, manifest, map, addresses, tunnels) is cancelled by `dispose`. */
  const worldSource: TileSource | undefined = options.source && {
    fetch: (file, own, opts) => options.source!.fetch(file, own ? AbortSignal.any([own, signal]) : signal, opts),
    ...(options.source.watch ? { watch: (fn: (m: WorldManifest) => void) => options.source!.watch!(fn) } : {}),
    ...(options.source.overviewPlaces ? { overviewPlaces: (own?: AbortSignal) => options.source!.overviewPlaces!(own ? AbortSignal.any([own, signal]) : signal) } : {}),
    ...(options.source.loadedAreas ? { loadedAreas: () => options.source!.loadedAreas!() } : {}),
  };
  // the language before any text is built (a catalog other than English is loaded first)
  const locale = await useLocale(options.locale ?? gameLocale(settingsStorage));
  container.classList.add('yourmap-game');
  container.innerHTML = gameMarkup();
  /** The game's own screen behind a plugin's menu page: it takes no focus while the page shows (the notes are still read out). */
  const behindPage = ([...container.children] as HTMLElement[]).filter((e) => e.id !== 'message');
  /** An element of the game's markup, by id. */
  const $ = <T extends HTMLElement = HTMLElement>(id: string): T => container.querySelector<T>(`#${id}`)!;
  const app = $('app');
  const statusEl = $('status');
  const splash: LoadingScreen = options.loading ?? { step() {}, done() {}, fail() {} };
  const helpEl = $('help');
  if (options.gameName !== undefined) $('help-title').textContent = options.gameName;
  const driveKeysEl = $('drive-keys');
  const attributionEl = $('attribution');
  const previewEl = $('preview-mark');
  const hud = new Hud($('stats'), $('stats-box'), $('message'), $('location'));
  const version = versionLines(options.versionText);
  $('stats-version').textContent = version[0] ?? '';
  const locationHud = new LocationHud(hud);
  const minimap = new Minimap($<HTMLCanvasElement>('minimap'));
  const compass = new Compass($<HTMLCanvasElement>('compass'));
  const driveHud = new DriveHud($('drive'), minimap, container);
  const wheelieMeter = new WheelieMeter($('drive-dash'));

  // ---------------------------------------------------------------- settings (before the renderer: its antialiasing, resolution and quality)

  /** The defaults here: a phone starts on the lowest quality (graphics.ts `deviceQuality`), and a device used with a finger without the key help and the frame rate, which would lie over the picture; what is saved, or a visit's quality, wins. */
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const defaults = defaultOptions(deviceQuality({ coarsePointer, width: window.screen.width, height: window.screen.height }), coarsePointer);
  /** Stored settings (the URL's options win over them for this visit, see settings.ts). */
  const storedSettings = loadSettings(settingsStorage, defaults);
  let settings: Settings = storedSettings.settings;
  // e.g. a saved binding that keeps a key a newer default wanted (settings.ts)
  if (storedSettings.warnings.length) console.warn(`[viewer] saved settings: ${storedSettings.warnings.join('; ')}`);
  /** The visit's own quality (`?quality=lowest`), held like the URL's options: shown on the settings page as set by the address. */
  const visitQuality = QUALITIES.indexOf((visit.quality ?? '').trim().toLowerCase() as Quality);
  const urlSettings: Partial<Options> = { ...(visit.settings ?? {}), ...(visitQuality >= 0 ? { quality: visitQuality } : {}) };
  const startOptions = effectiveOptions(settings, urlSettings);

  // ---------------------------------------------------------------- renderer, scene

  // a reversed (floating-point) depth buffer keeps far terrain and buildings apart up to the horizon; `visit.reversedDepth: false` turns it off
  const renderer = new WebGLRenderer({ antialias: startOptions.antialias, powerPreference: 'high-performance', reversedDepthBuffer: visit.reversedDepth ?? true });
  /** The render resolution: the screen's pixel ratio (at most 2) × the resolution setting. */
  let resolution = startOptions.resolution;
  /** The benchmark's sweep halves the resolution for one step. */
  let sweepScale = 1;
  const pixelRatio = () => Math.min(window.devicePixelRatio, 2) * resolution * sweepScale;
  renderer.setPixelRatio(pixelRatio());
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = features.xr;
  renderer.xr.setReferenceSpaceType('local-floor');
  // Quest 2: full-resolution eye buffers are affordable for a simple house; foveation keeps the edges cheap.
  renderer.xr.setFramebufferScaleFactor(visit.framebufferScale ?? 1);
  renderer.xr.setFoveation(visit.foveation ?? 1);
  app.appendChild(renderer.domElement);
  // the Enter VR button only where a headset can be used: no "VR not supported" otherwise
  if (features.xr)
    void navigator.xr
      ?.isSessionSupported('immersive-vr')
      .then((ok) => ok && !disposed && container.appendChild(VRButton.createButton(renderer)))
      .catch(() => undefined);

  // a headset session granted after `dispose` (the permission prompt was still open) ends at once
  renderer.xr.addEventListener('sessionstart', () => {
    if (disposed) void renderer.xr.getSession()?.end().catch(() => undefined);
  });

  const scene = new Scene();
  // Lights, sky, fog and shadows by graphics quality (O cycles, `visit.quality`); WebXR always gets low (see lighting.ts).
  // the saved quality, unless the visit names one (`?quality=`, in `urlSettings`)
  const graphics = new Graphics(renderer, scene, QUALITIES[startOptions.quality] ?? DEFAULT_QUALITY);
  graphics.setShadows(startOptions.shadows);
  graphics.setSky(startOptions.sky);
  graphics.setSnow(startOptions.xmasEdition ? 1 : 0);
  graphics.setLook(startOptions.snowing ? 'snowing' : 'sunny', startOptions.night);

  const rig = new Group(); // at the feet; the camera is the head
  const camera = new PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 500);
  camera.position.y = EYE_HEIGHT;
  rig.add(camera);
  scene.add(rig);
  hud.attachTo(camera);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    // the pixel ratio changes when the window moves to another screen
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(window.innerWidth, window.innerHeight);
  }, { signal });

  // ---------------------------------------------------------------- state

  interface Floor {
    level: string;
    name: string;
    root: Object3D;
  }
  let plan: Plan | undefined;
  let floors: Floor[] = [];
  let roof: Object3D | undefined;
  let house: Group | undefined;
  /** Whether the house loaded to the end: only then the help names its keys (a failed load leaves `house` half built). */
  let houseReady = false;
  /** The scenery around the house: the world package (streamed by distance). */
  let scenery: Scenery | undefined;
  /** The same, when it is a world package. */
  let worldPkg: WorldStreamer | undefined;
  /** Where the house-local frame sits in the world (identity without a map). */
  let placement: HousePlacement = IDENTITY;
  /** The house's lowest-level outline and door fronts (house-local), for its height on the terrain and its plinth. */
  let footprint: Footprint | undefined;
  let flySpeed = FLY_SPEED;
  let walker: Walker | undefined;
  const world = new CompositeWorld();
  let spawns: Spawn[] = [];
  let colourMode: ColourMode = visit.colours ?? 'kind';
  /** Roads and paths over the aerial imagery (`visit.roads: false` starts without them). */
  let showRoads = visit.roads ?? true;
  /** Building look; `visit.buildings` (facades, coloured, plain) sets it for one visit, else the stored choice, else facades (set once the settings are read). */
  let buildingStyle: BuildingStyle = 'facades';
  /** Look of a world package's ground (Y): `visit.ground` (game, low, high; `imagery` is high) for one visit, else the stored choice, else the game look; only the game look without the imagery feature. */
  const groundParam = features.imagery ? (visit.ground ?? null) : 'game';
  let autopilot: { path: PathFollower; resolve: (arrived: boolean) => void; until: number } | undefined;
  let measurement: Measurement | undefined;
  let lastSummary: FrameSummary | undefined;
  const frames = new FrameWindow(1000);
  let cpuMs = 0;
  let lastRender = { calls: 0, triangles: 0 };
  /** Driving mode, made on the first V press (undefined until then or without a map). */
  let driving: Driving | undefined;
  let drivingLoad: Promise<Driving | string> | undefined;
  /** The map, destination and route (M); made once the scenery is loaded. */
  let nav: Navigation | undefined;
  /** User-made races (races.ts), their designer on the map and in the world; made once the scenery is loaded. */
  let races: Races | undefined;
  let raceMap: RaceMap | undefined;
  let roadEditor: RoadEditor | undefined;
  /** The objects placed on the map: their tool there, and what is drawn of them; and the pitches that the map has. */
  let objectEditor: ObjectEditor | undefined;
  let objectScene: ObjectScene | undefined;
  let mappedPitches: MappedPitches | undefined;
  let mappedAirports: MappedAirports | undefined;
  let designer: Designer3d | undefined;
  /** Removing trees in the race designers, and the buildings removed earlier (removal-tool.ts); world packages only. */
  let removals: RemovalTool | undefined;
  /** Placing the house by hand (house-placer.ts); with a house, a world package and a user store only. */
  let housePlacer: HousePlacer | undefined;
  /** The tool that places an object of a plugin's own, while it is open. */
  let objectPlacer: HousePlacer | undefined;
  /** The id of that object. */
  let placedObject = '';
  /** The objects of the plugins' own, by plugin. */
  const ownObjects = new Map<object, readonly ExtraObject[]>();
  /** The settings page's "Removed objects" tab (filled once a world package is loaded). */
  const removedTab = Object.assign(document.createElement('div'), { textContent: t('game.removed.none') });
  /** The plugins: their events and slots (plugins.ts). */
  const plugins = new PluginHost<GameHandle>();
  /** The run now, for the plugin events: how it began and the physics options at its start (undefined: none). */
  /** The `race.finished` slot's box (shown after a finish, until the next run or leaving the car). */
  const finishedEl = Object.assign(document.createElement('div'), { id: 'race-finished', className: 'panel', hidden: true });
  finishedEl.addEventListener('pointerdown', (e) => e.stopPropagation());
  container.appendChild(finishedEl);

  /** The nodes the entries of a slot render (an entry that throws or gives nothing is left out). */
  function pluginNodes<S extends 'race.startPanel' | 'race.finished'>(slot: S, render: (entry: SlotSpecs[S]) => Node | undefined): Node[] {
    return plugins.slots.get(slot).flatMap((entry) => plugins.call(`a ${slot} entry`, () => render(entry)) ?? []);
  }

  /** Shows the `race.finished` slot's content for a finish, or hides it (undefined). */
  let finishShown: RaceFinishedEvent | undefined;
  function showFinished(result: RaceFinishedEvent | undefined): void {
    finishShown = result;
    const nodes = result ? pluginNodes('race.finished', (entry) => entry.render(structuredClone(result))) : [];
    // a counted run: the race's name with its "All times" first
    if (result?.counts) {
      const ref: RaceRef = { id: result.raceId, name: result.race.name, race: structuredClone(result.race) };
      nodes.unshift(titleRow(result.race.name, undefined, 'panel-title race-finished-head'));
      (nodes[0] as HTMLElement).append(iconButton('board', t('races.board.openTip'), () => openBoard(ref)));
    }
    finishedEl.replaceChildren(...nodes);
    finishedEl.hidden = !nodes.length;
  }

  /** The `hud.corner` slot: each entry's element as a line under the location box. */
  const cornerEl = $('hud-plugins');
  function renderCorner(): void {
    const lines = plugins.slots.get('hud.corner').map((entry) => {
      const line = Object.assign(document.createElement('div'), { className: 'panel small' });
      line.append(entry.element);
      return line;
    });
    cornerEl.replaceChildren(...lines);
  }
  /** The crosshair of the 3D race designer (the remove action picks what it points at). */
  const aimEl = Object.assign(document.createElement('div'), { id: 'design-aim', hidden: true });
  container.appendChild(aimEl);

  // ---------------------------------------------------------------- settings: bindings and look options

  /** Key names of the keyboard layout, where the browser tells them (Chromium). */
  let keyLayout: ReadonlyMap<string, string> | undefined;
  const keys = (id: ActionId) => touch.sign(id) ?? noteKeys(settings.bindings, id, keyLayout);
  /** The keys of an action, '' when none is bound (for hints that leave it out). */
  const boundKeys = (id: ActionId) => keyText(settings.bindings, id, keyLayout);
  const padOptions = (o: Options): Partial<PadOptions> => ({ deadZone: o.deadZone, moveCurve: o.moveCurve, lookCurve: o.lookCurve, invertY: o.invertY, lookSpeed: o.padLook, moveSpeed: o.padMove, steerSensitivity: o.padSteer });

  const desktop = new DesktopInput(renderer.domElement, onAction);
  // a click (a press without dragging the view) in the race designer selects what is under the mouse (locked: the middle of the view)
  {
    let down: { x: number; y: number; t: number } | undefined;
    renderer.domElement.addEventListener('pointerdown', (e) => {
      down = e.button === 0 ? { x: e.clientX, y: e.clientY, t: performance.now() } : undefined;
    });
    renderer.domElement.addEventListener('pointerup', (e) => {
      const d = down;
      down = undefined;
      if (!d || inputHold.held || !designer?.on || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || performance.now() - d.t > 500) return;
      designer.click(document.pointerLockElement === renderer.domElement ? undefined : { x: e.clientX, y: e.clientY });
    });
  }
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === renderer.domElement) helpEl.hidden = true;
  }, { signal });
  const xrInput = new XrInput(onAction);
  /** Gamepad on the desktop; `visit.settings.invertY` makes pushing the right stick up look down (and other options, see settings.ts). */
  const gamepad = new GamepadInput((a) => onAction(a, 'pad'), padOptions(effectiveOptions(settings, urlSettings)), settings.bindings);
  /** The controls on a touch screen. */
  const touch = new TouchControls((a) => onAction(a), () => desktop.endTouch());
  container.appendChild(touch.root);
  /** What the gamepad and the touch controls want in this frame. */
  let padIntent = NO_PAD_INTENT;

  /** The ground look of the settings last applied (see useSettings). */
  let storedGround = -1;
  /** The building look of the settings last applied. */
  let storedBuilding = -1;
  /** The quality last taken from the settings (a change on the settings page applies it; `visit.quality` holds otherwise). */
  let storedQuality = startOptions.quality;

  /** The driving sounds; `soundInput` holds the controls of a frame that drove (else the sound fades out). */
  const engineSound = new EngineSound();
  let soundInput: VehicleInput | undefined;

  /** The vehicles from model files. */
  const vehicles = new VehicleList({
    sources: options.vehicles ?? [],
    signal,
    onChange: () => {
      useVehicleLooks(effectiveOptions(settings, urlSettings));
      settingsPage.refresh();
    },
  });

  /** Puts settings to use: the inputs, the help, the pad layout and the driving hints. */
  function useSettings(s: Settings): void {
    const before = effectiveOptions(settings, urlSettings);
    const wasRealistic = before.realisticRaces;
    settings = s;
    const o = effectiveOptions(s, urlSettings);
    if (o.showRemoved !== before.showRemoved) removals?.refresh();
    nav?.mapScreen?.settingsChanged();
    desktop.bindings = s.bindings;
    desktop.sensitivity = MOUSE_SENSITIVITY * o.mouseLook;
    desktop.invertY = o.invertMouseY;
    hud.statsVisible = o.showStats;
    hud.notesOff = o.notes === 2;
    if (hud.notesOff) hud.setNote('');
    // the full help also hides while the mouse is locked and in VR; the setting only says what H last chose
    if (o.helpLevel < 2) helpEl.hidden = true;
    else if (!renderer.xr.isPresenting && document.pointerLockElement !== renderer.domElement) helpEl.hidden = false;
    driveKeysEl.hidden = o.helpLevel < 1;
    // the ground look when it was changed on the settings page (not otherwise: `visit.ground` holds for the visit)
    if (o.groundLook !== storedGround) {
      storedGround = o.groundLook;
      const look = features.imagery ? (GROUND_LOOKS[o.groundLook] ?? 'game') : 'game';
      if (worldPkg && look !== worldPkg.look) showGround(look, false);
    }
    if (worldPkg) {
      const before = worldPkg.treesStand;
      worldPkg.showTrees = o.trees;
      if (worldPkg.treesStand !== before || o.realisticRaces !== wasRealistic) races?.classChanged();
      worldPkg.farBuildings = o.farBuildings;
      worldPkg.treeDetail = o.treeDetail;
      worldPkg.grassDetail = o.grassDetail;
      worldPkg.treeSeason = treeSeason(o);
    }
    if (o.quality !== storedQuality) {
      storedQuality = o.quality;
      // Graphics keeps the desktop choice through a WebXR session and shows it afterwards
      graphics.setQuality(QUALITIES[o.quality] ?? DEFAULT_QUALITY);
    }
    graphics.setShadows(o.shadows);
    graphics.setSky(o.sky);
    graphics.setSnow(o.xmasEdition ? 1 : 0);
    graphics.setLook(o.snowing ? 'snowing' : 'sunny', o.night);
    if (o.resolution !== resolution) {
      resolution = o.resolution;
      // three.js refuses resizing while presenting and restores its old ratio afterwards: the session's end applies it
      if (!renderer.xr.isPresenting) {
        renderer.setPixelRatio(pixelRatio());
        renderer.setSize(window.innerWidth, window.innerHeight);
      }
    }
    if (scenery) flySpeed = o.flySpeed / 3.6;
    usePhysics(o);
    useVehicleLooks(o);
    if (driving) useVehicleOptions(driving, o);
    engineSound.volume = o.sound ? o.soundVolume : 0;
    engineSound.choice = { car: o.carSound, bike: o.bikeSound };
    driveHud.showMap = o.minimap;
    // the building look when it was changed on the settings page (not at the start: `visit.buildings` holds for the visit)
    if (o.buildingLook !== storedBuilding) {
      const first = storedBuilding < 0;
      storedBuilding = o.buildingLook;
      const look = BUILDING_LOOKS[o.buildingLook];
      if (!first && look && look !== buildingStyle) {
        // before the world is loaded (a plugin's settings at the start): the load puts it on
        if (!scenery) buildingStyle = look;
        else if (scenery.hasBuildingColours) buildingStyle = scenery.setBuildingStyle(look);
      }
    }
    gamepad.mapper.bindings = s.bindings;
    Object.assign(gamepad.mapper.options, padOptions(o));
    renderHelpPanels(s.bindings);
    renderDriveKeys(driveKeysEl, s.bindings, keyLayout);
  }

  /** The help and the pad layout; without a house (also: not loaded yet, or failed to load) they name none of its keys. */
  function renderHelpPanels(b: Bindings): void {
    const hide = helpHidden(hiddenActions, houseReady);
    renderHelp($<HTMLTableElement>('help-keys'), $('help-drive'), $('help-lock'), b, keyLayout, hide);
    renderPadLayout($<HTMLTableElement>('help-pad-keys'), b, hide);
    // the engine's own catalog text, with its <kbd> tags
    $('help-vr').innerHTML = t(houseReady ? 'game.help.vr' : 'game.help.vrNoHouse');
  }

  /** Applies and saves settings (the settings page, plugins) and tells the plugins. */
  function applySettings(s: Settings): boolean {
    useSettings(s);
    const saved = saveSettings(settingsStorage, s, defaults);
    plugins.events.emit('settingsChanged', { settings: s, options: effectiveOptions(s, urlSettings) });
    return saved;
  }

  /** A host's own screen over the game holds the input (`GameHandle.holdInput`). */
  const inputHold = new InputHold((held) => {
    if (disposed) return;
    container.classList.toggle(HELD_CLASS, held);
    if (held) {
      if (document.pointerLockElement === renderer.domElement) document.exitPointerLock();
      // Enter or Space would press a button of the game that has the focus
      const focused = document.activeElement;
      if (focused && container.contains(focused)) (focused as HTMLElement).blur();
    }
    updatePause();
  });
  const holdInput = (): (() => void) => (disposed ? () => undefined : inputHold.hold());

  /** Keys and the mouse move nothing while something is open over the game; nothing stays held (the throttle of a car behind it). */
  function updatePause(): void {
    desktop.setPaused(inputHold.held || boardDialog.isOpen || !!playersDialog?.isOpen || !!nav?.mapOpen || settingsPage.isOpen || menu.isOpen);
  }

  // before the settings page: its keys come first while it is open
  const confirmDialog = new ConfirmDialog();
  container.appendChild(confirmDialog.root);
  /** A race's "All times" dialog (race-board-dialog.ts), over everything; it takes the keys while it is open. */
  const boardDialog = new LeaderboardDialog();
  boardDialog.onToggle = (open) => {
    if (open && document.pointerLockElement) document.exitPointerLock();
    updatePause();
  };
  container.appendChild(boardDialog.root);
  /** Opens a race's "All times": the source of the first `races.leaderboard` entry with one, else the player's own results; the entries' tabs. */
  function openBoard(race: RaceRef): void {
    const entries = plugins.slots.get('races.leaderboard');
    let source: LeaderboardSource | undefined;
    for (const entry of entries) {
      source = plugins.call('a races.leaderboard entry', () => entry.source?.(structuredClone(race)));
      if (source) break;
    }
    const tabs = entries.flatMap((entry) => plugins.call('a races.leaderboard entry', () => entry.tabs?.(structuredClone(race))) ?? []);
    const local = players ? { list: players.list, me: players.current.id } : { list: [{ id: FIRST_PLAYER, name: t('races.board.you'), colour: PLAYER_COLOURS[0]! }], me: FIRST_PLAYER };
    boardDialog.open({ name: race.name, source: source ?? localLeaderboard(races?.allResultsOf(race.id), local.list, local.me), get build() { return races?.mapBuild; }, tabs });
  }
  /** The players of this computer (players.ts), with a user store and the feature on. */
  const players = userStore && features.localPlayers ? new LocalPlayers(userStore, t('races.players.firstName')) : undefined;
  /** The "Players" dialog (players-dialog.ts), over everything; it takes the keys while it is open. */
  const playersDialog = players
    ? new PlayersDialog({
        players,
        async merge(from, into) {
          if (!races) throw new Error('the races are not loaded');
          const r = races;
          await players.merge(from, into, (f, i) => r.mergePlayerResults(f, i));
        },
        ask(question, onYes, opts) {
          if (document.pointerLockElement) document.exitPointerLock();
          confirmDialog.ask(question, onYes, opts);
        },
        note: (text) => hud.setNote(text),
      })
    : undefined;
  if (players && playersDialog) {
    playersDialog.onToggle = (open) => {
      if (open && document.pointerLockElement) document.exitPointerLock();
      updatePause();
    };
    container.appendChild(playersDialog.root);
    players.subscribe(() => races?.driverChanged());
    void players.load().catch((err: unknown) => hud.setNote(t('races.players.failed', { error: err instanceof Error ? err.message : String(err) })));
  }
  /** Asks a yes / no question in a dialog (Enter or the pad's A is yes); `onYes` runs on yes. */
  function askConfirm(question: string, onYes: () => void): void {
    if (document.pointerLockElement) document.exitPointerLock();
    confirmDialog.ask(question, onYes);
  }

  /** Actions of features this game runs without: not in the help or the settings (removals need the feature and a user store). */
  const hiddenActions: ReadonlySet<ActionId> = new Set<ActionId>([...(features.removals && userStore ? [] : (['design-remove-map'] as const)), ...(players ? [] : (['race-driver'] as const)), ...(options.house && userStore ? [] : HOUSE_PLACE_ACTIONS)]);
  /** The works by others on the page "Credits": the host's, and before them the engine's once they are read. */
  const works: WorkCredit[] = [...(options.credits ?? [])];
  const settingsPage = new SettingsPage({
    hiddenActions,
    noFile: !features.settingsFile,
    settings: () => settings,
    url: urlSettings,
    defaults,
    storage: !!settingsStorage,
    // the player chooses the language where the host leaves it open (no `locale` option) and it can be stored
    ...(settingsStorage && options.locale === undefined
      ? {
          language: {
            active: locale,
            stored: () => storedLanguage(settingsStorage),
            choose: async (l: Locale | undefined): Promise<LanguageChange> => {
              // an edit the draft autosave has not written yet would be lost by the reload
              if (races && !(await races.flushDraft())) return 'draft-failed';
              if (!saveLanguage(settingsStorage, l)) return 'not-saved';
              location.reload();
              return 'reloading';
            },
          },
        }
      : {}),
    layout: () => keyLayout,
    apply: applySettings,
    pages: () => plugins.slots.get('settings.sections'),
    onOpen() {
      if (document.pointerLockElement) document.exitPointerLock();
      updatePause();
      container.classList.add('settings-open');
      void refreshRoutes();
    },
    onClose() {
      updatePause();
      container.classList.remove('settings-open');
      menu.returnFocus();
      creditsFrom?.focus();
      creditsFrom = undefined;
    },
    onPage(shown) {
      for (const e of behindPage) e.inert = shown;
      if (nav?.mapScreen) nav.mapScreen.root.inert = shown;
    },
    menu: { open: () => menu.open() },
    ...(features.removals && userStore ? { removed: removedTab } : {}),
    ...(features.imagery ? {} : { hidden: new Set(['groundLook'] as const) }),
    vehicles: (key) => vehicles.of(key === 'carModel' ? 'car' : 'bike'),
    modelPaint: (key) => {
      const o = effectiveOptions(settings, urlSettings);
      return (key === 'carPaint' ? vehicles.car(o.carModel) : key === 'bikePaint' ? vehicles.bike(o.bikeModel) : undefined)?.paint;
    },
    benchmark: { running: () => bench.running, routes: () => routeIds, run: (o) => void startBenchmark(o).catch(() => undefined), stop: () => bench.stop() },
    choices: (key) => (key === 'carSound' ? engineChoices('car', engineSound.packs) : key === 'bikeSound' ? engineChoices('bike', engineSound.packs) : undefined),
  });
  engineSound.onPacks = () => settingsPage.refresh();
  void worksCredits()
    .then((own) => {
      works.unshift(...own);
      if (credits.content.isConnected) renderCredits();
    })
    .catch((err: unknown) => console.warn('the credits of works by others could not be loaded', err));
  void engineSound.loadPacks();
  void vehicles.load();
  container.appendChild(settingsPage.root);
  /** The sources of the world now. */
  let mapSources: MapCredits = {};
  /** The page "Credits" of the menu, which the short line on the map opens too. */
  const credits: PluginPage = { id: 'credits', title: t('credits.title'), content: document.createElement('div'), onShow: renderCredits };
  /** The link that opened the page with the keyboard: it gets the focus back. */
  let creditsFrom: HTMLElement | undefined;
  function renderCredits(): void {
    credits.content.replaceChildren(creditsPage({ sources: mapSources, works: [...works, ...objectCredits(shownExtraObjects()).map((w) => ({ ...w, kind: 'object' as const }))], goTo: goToWork, sections: options.creditsSections ?? [], ...(options.creditsTop ? { top: options.creditsTop } : {}) }));
  }
  /** The way from the page "Credits" to a landmark or an object of the host. One whose area is not in the map yet says so. */
  function goToWork({ object, title }: WorkCredit): ReturnType<GoToWork> {
    const at = object === undefined ? undefined : worldPkg?.landmarks?.placeOf(object);
    if (!teleporter || !at) return undefined;
    if (!hasMap(at.x, at.z)) return { title: t('map.button.teleport.noArea', { place: title }) };
    const name = t('map.button.teleport.title', { place: title });
    return {
      title: races?.racing ? `${name}\n${t('map.button.teleport.endsRace')}` : name,
      go() {
        settingsPage.close();
        teleportTo(at.x, at.z, title, { aim: 'object' });
      },
    };
  }
  function openCredits(): void {
    const from = document.activeElement;
    creditsFrom = from instanceof HTMLElement && from.closest('.credit-line') && from.matches(':focus-visible') ? from : undefined;
    settingsPage.openPage(credits);
  }
  /** The button at the top right with the settings, the credits, and the plugins' pages and actions. */
  const menu = new GameMenu($<HTMLButtonElement>('settings-button'), {
    pages: () => plugins.slots.get('menu.pages'),
    actions: () => plugins.slots.get('menu.actions'),
    openPage: (page) => settingsPage.openPage(page),
    openSettings: () => settingsPage.open(),
    panelOpen: () => settingsPage.isOpen,
    views: () => [app, nav?.mapScreen?.canvas],
    openCredits,
    onToggle(open) {
      if (open && document.pointerLockElement) document.exitPointerLock();
      updatePause();
    },
  });
  container.appendChild(menu.root);
  /** The same menu in the top line of the map, which covers the button at the top right. */
  const mapMenuButton = document.createElement('button');
  mapMenuButton.type = 'button';
  mapMenuButton.className = 'map-menu-button';
  menu.addButton(mapMenuButton, () => !!nav?.mapOpen);

  /** Opens a plugin's menu page over the game (`PluginContext.openMenuPage`): what would cover it closes first. */
  function openMenuPage(id: string): boolean {
    const page = plugins.slots.get('menu.pages').find((p) => p.id === id);
    if (disposed || !page) return false;
    menu.close(false);
    boardDialog.close();
    playersDialog?.close();
    if (nav?.mapOpen) nav.toggleMap();
    settingsPage.openPage(page);
    return true;
  }
  useSettings(settings);
  buildingStyle = startBuildingStyle(visit.buildings ?? null, effectiveOptions(settings, urlSettings).buildingLook);
  void readKeyboardLayout()
    .then((m) => {
      if (disposed || !m) return;
      keyLayout = m;
      useSettings(settings);
    })
    .catch(() => undefined);
  let carWasHit = false;
  let carSpeed = 0;
  /** The keyboard's lean on the motorbike, ramped (bike.ts `rampLean`). */
  let keyLean = 0;
  /** The train the player goes with. */
  let ride: TrainRide | undefined;
  /** The time of the trains, s: it stands still while the map is open. */
  let trainTime = 0;
  /** The player on foot is at the end of a waiting train (the note comes once). */
  let atTrain = false;

  /** The vehicle chosen in the settings. */
  const chosenVehicle = (o: Options) => VEHICLE_CHOICES[o.vehicle] ?? 'car';

  /** What the benchmark's sweep has switched off now. */
  const sweptOff = new Set<SweepItem>();

  /** Top speeds and tree collisions as `physicsOf` says, and the obstacles that stand (again when a race begins, changes its class or ends). */
  function usePhysics(o: Options): void {
    const p = physicsOf(o, !!races?.raceRules);
    if (worldPkg) {
      worldPkg.treeCollisions = p.treeCollisions;
      const mode = races?.obstacleMode ?? 'free';
      const rules = obstacleRules(mode, o);
      // the benchmark's sweep takes some kinds away for one step, never in a race
      const gone = { share: 0, solid: false };
      const swept = mode === 'free' ? sweptOff : new Set<SweepItem>();
      worldPkg.setObstacles({ ...rules, ...(swept.has('lampsAndCars') ? { parkedCars: gone, streetLamps: gone } : {}), ...(swept.has('streetObjects') ? { streetFurniture: gone } : {}) }, mode === 'realistic');
      // a race is the same for everyone: no trains
      worldPkg.trains.enabled = o.trains && mode === 'free';
      if (!worldPkg.trains.enabled) ride = undefined;
      // nor the objects that this player placed
      if (objectScene) objectScene.shown = mode === 'free';
      // nor what nobody has reviewed
      if (worldPkg.landmarks) worldPkg.landmarks.previews = mode === 'free';
    }
    if (driving) {
      driving.car.topSpeedScale = p.carTopSpeed / CAR_TOP_SPEED;
      driving.bike.topSpeedScale = p.bikeTopSpeed / BIKE_TOP_SPEED_KMH;
    }
  }

  /**
   * The looks and the rear lights, on the player's vehicles and on the ghost; the paint, and a look from a model file, on
   * the player's alone: the ghost is a built-in one, whoever drove the run.
   */
  function useVehicleLooks(o: Options): void {
    const car = vehicles.car(o.carModel);
    const bike = vehicles.bike(o.bikeModel);
    if (driving?.setCarLook(car)) graphics.adopt(driving.model.root, { lamps: 'vehicle' });
    if (driving?.setBikeLook(bike ?? builtInBike(o.bikeModel))) graphics.adopt(driving.bikeModel.root, { lamps: 'vehicle' });
    races?.scene.ghost.setBikeLook(builtInBike(o.bikeModel));
    if (driving) {
      driving.night = o.night;
      driving.bikeModel.xmas = driving.kartModel.xmas = o.xmasEdition;
      paintVehicle(driving.model.root, paintOf('carPaint', o, car?.paint));
      paintVehicle(driving.bikeModel.root, paintOf('bikePaint', o, bike?.paint));
      paintVehicle(driving.kartModel.root, paintOf('kartPaint', o));
      if (driving.active) tellVehicleProblem(driving.kind, o);
    }
    if (races) {
      races.scene.ghost.night = o.night;
      races.scene.ghost.bike.xmas = o.xmasEdition;
    }
  }

  /** Says once, while driving, that the chosen vehicle cannot be shown; false when there is nothing to say. */
  function tellVehicleProblem(kind: DriveKind, o: Options): boolean {
    if (kind === 'kart') return false;
    const name = vehicles.problemOf(kind, kind === 'car' ? o.carModel : o.bikeModel);
    if (name) hud.setNote(t('game.vehicle.failed', { name }));
    return !!name;
  }

  /** The chosen vehicle, or in a run the one that a race has in its place (switching mid-race restarts the race with the other one). */
  function useVehicleOptions(d: Driving, o: Options): void {
    const kind = chosenVehicle(o);
    if (d.switchTo(races?.racing ? raceKind(kind) : kind) && races?.racing) races.restart();
  }

  /** The switch-vehicle key: the next vehicle (in a run only those of races), remembered in the settings; while driving it takes the place of the one in use. */
  function switchVehicle(): void {
    const all = VEHICLE_CHOICES.filter((k) => !races?.racing || k === raceKind(k));
    const now = races?.racing ? raceKind(chosenVehicle(settings.options)) : chosenVehicle(settings.options);
    const vehicle = VEHICLE_CHOICES.indexOf(all[(all.indexOf(now) + 1) % all.length]!);
    const next = { ...settings, options: { ...settings.options, vehicle } };
    applySettings(next);
    const kind = chosenVehicle(next.options);
    hud.setNote(driving?.active ? t(`game.vehicle.now.${kind}`) : settings.options.notes === 0 ? t(`game.vehicle.chosenKeys.${kind}`, { keys: keys('drive') }) : t(`game.vehicle.chosen.${kind}`));
  }
  const snap = new SnapTurn(30);
  let xrRecentre = false;

  // ---------------------------------------------------------------- loading

  async function fetchJson(url: string): Promise<unknown> {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  }

  /** The JSON at `url`, or undefined when the server does not have it (404). */
  async function fetchOptionalJson(url: string): Promise<unknown> {
    const res = await fetch(url, { cache: 'no-store' });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  }

  /** The plinth's sides stand this far inside the footprint, and the terrain is cut this far inside it, m (so the plinth always covers the cut edge). */
  const PLINTH_INSET = 0.02;
  const CUT_INSET = 0.05;
  /** The plinth reaches this far below the lowest ground under the footprint, m. */
  const PLINTH_DEPTH = 0.5;

  /** A plain base under the lowest level, from inside its slab down below the lowest ground under the house (house-local). */
  function shapePlinth(mesh: Mesh, fp: Footprint, groundMin: number | undefined): void {
    const top = fp.floor - fp.slab / 2;
    const bottom = (groundMin ?? Infinity) - PLINTH_DEPTH - placement.y;
    mesh.geometry.dispose();
    // no ground below the floor (a house in the air has ground, one off the map has none): nothing to stand on
    mesh.geometry = bottom < top ? plinthGeometry(insetConvex(fp.outline, PLINTH_INSET), top, bottom) : new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(0), 3));
  }

  /** The package's manifest (its own place), for placing the house again. */
  let housePackage: Manifest | undefined;
  let plinth: Mesh | undefined;
  /** What of the house collides, as one part of the world (its furniture is another). */
  let houseRoots: Object3D[] = [];

  /** The placement of the house at `place`, on the terrain as it is loaded now; the terrain is cut there. */
  function placeOnTerrain(w: WorldStreamer, m: Manifest): void {
    placement = placeHouse(m, w.origin, (x, z) => w.terrainHeightAt(x, z), footprint);
    if (footprint) w.cutTerrain(outlineInWorld(footprint, placement));
  }

  const outlineInWorld = (fp: Footprint, at: HousePlacement): Vec2[] =>
    insetConvex(fp.outline, CUT_INSET).map(([x, z]) => {
      const p = toWorld(at, x, 0, z);
      return [p.x, p.z];
    });

  /** Moves the house to a place at once: what one sees of it. Its walls stop nobody until `settleHouse`. */
  function showHouse(place: HousePlace): void {
    if (!house || !worldPkg || !housePackage) return;
    placeOnTerrain(worldPkg, withPlace(housePackage, place));
    if (plinth && footprint) shapePlinth(plinth, footprint, placement.ground?.min);
    house.position.set(placement.x, placement.y, placement.z);
    house.rotation.y = placement.yaw;
    house.updateMatrix();
    house.updateMatrixWorld(true);
    houseTop = houseInside = undefined;
    world.remove('house');
    world.remove('interior');
  }

  /** The house stands still at its new place: its walls, its furniture and doors, the levels' start points and the trees around it. */
  function settleHouse(): void {
    interior?.placed();
    addHouseCollision();
    placeSpawns();
    worldPkg?.settleCut();
    if (!atParam) walker?.respawnTo.set(placement.x, (worldPkg?.terrainHeightAt(placement.x, placement.z) ?? placement.y) + 2, placement.z);
  }

  /** The collision parts of the house where it stands now, each built the first time someone comes near. */
  function addHouseCollision(): void {
    const box = new Box3();
    for (const r of houseRoots) box.expandByObject(r);
    world.add({ name: 'house', box: box.expandByScalar(1), make: () => Collider.fromObjects(houseRoots) });
    const furniture = interior?.collider;
    if (interior && furniture) world.add({ name: 'interior', box: interior.bounds, make: () => furniture });
  }

  /** The start point of every level: computed in the house frame and placed in the world. */
  function placeSpawns(): void {
    const room = interior;
    const point = new Vector3();
    const clear = room ? (x: number, y: number, z: number) => room.spawnClear(house!.localToWorld(point.set(x, y, z))) : undefined;
    spawns = floors.map((f) => {
      const s = computeSpawn(plan!, f.level, 0.2, clear);
      const p = toWorld(placement, s.x, s.y, s.z);
      return { ...s, ...p, yaw: s.yaw + placement.yaw };
    });
  }

  let interior: ReturnType<typeof prepareInterior> | undefined;
  /** The doors of the house itself. */
  let houseDoors: ReturnType<typeof prepareHinges> | undefined;

  async function loadHouse(files: PackageFiles, housePlan: Plan, loader: Pick<GLTFLoader, 'loadAsync'>, interiorFile: string | undefined): Promise<number> {
    const [floorScenes, roofScene] = await Promise.all([Promise.all(files.floors.map((f) => loader.loadAsync(f.url))), files.roof ? loader.loadAsync(files.roof) : undefined]);
    if (disposed) {
      for (const g of [...floorScenes, roofScene]) if (g) disposeObject(g.scene);
      alive();
    }
    house = new Group();
    house.name = 'house';
    floors = files.floors.map((f, i) => ({ level: f.level, name: f.name, root: floorScenes[i]!.scene }));
    for (const f of floors) house.add(f.root);
    if (roofScene) {
      roof = roofScene.scene;
      house.add(roof);
    }
    const structure = [...house.children];
    if (scenery && footprint) {
      plinth = new Mesh(new BufferGeometry(), new MeshLambertMaterial({ color: 0x9a968d }));
      plinth.name = plinth.userData.kind = 'plinth';
      shapePlinth(plinth, footprint, placement.ground?.min);
      structure.push(plinth);
      house.add(plinth);
    }
    const surfaces = prepareSurfaces(house);
    setColourMode(house, colourMode);
    house.position.set(placement.x, placement.y, placement.z);
    house.rotation.y = placement.yaw;
    const roots: Object3D[] = [house];
    if (!scenery) {
      // A ground plane just below the lowest floor, so one can walk out of the door.
      const lowest = Math.min(...housePlan.levels.map((l) => l.elevation));
      const ground = new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: 0x7d9468 }));
      ground.position.y = lowest - 0.02;
      ground.name = 'ground';
      roots.push(ground);
    }
    for (const r of roots) graphics.adopt(r, { cast: r.name !== 'ground', ...(r.name === 'ground' ? {} : { lamps: 'rooms' }) });
    scene.add(...roots);
    // The house is static: compute matrices once.
    for (const root of roots) {
      root.updateMatrixWorld(true);
      root.traverse((o) => (o.matrixAutoUpdate = false));
    }
    houseDoors = prepareHinges(house);
    // the furniture has its own collision part; the doors are not solid
    houseRoots = [...structure, ...roots.slice(1)];
    // Attach after the static pass. Door hinges need live transforms.
    if (interiorFile) {
      try {
        const model = (await loader.loadAsync(houseUrl + interiorFile)).scene;
        if (disposed) {
          disposeObject(model);
          alive();
        }
        model.name = 'interior';
        house.add(model);
        interior = prepareInterior(model);
        mergeFurniture(model);
        graphics.adopt(model, { lamps: 'rooms' });
      } catch (error) {
        if (error instanceof GameDisposed) throw error;
        house.getObjectByName('interior')?.removeFromParent();
        interior = undefined;
        console.warn('[viewer] Could not load optional house interior', error);
      }
    }
    addHouseCollision();
    placeSpawns();
    return surfaces;
  }

  /** `own`: with those that plugins show. */
  function shownExtraObjects(own = false): ExtraObject[] {
    const p = driving?.active ? driving.vehicle.position : (walker?.position ?? rig.position);
    return worldPkg?.landmarks?.extrasShown(p.x, p.z, own) ?? [];
  }

  /** Says on the screen that an object that nobody has reviewed is drawn: the nearest one. */
  function markPreview(): void {
    const name = shownExtraObjects(true).find((o) => o.state === 'preview')?.name;
    const text = name === undefined ? '' : t('game.preview', { name });
    if (previewEl.textContent !== text) previewEl.textContent = text;
    previewEl.hidden = !text;
  }

  /** The sources of every block in the world now: their short line on screen, and all of them on the page "Credits". Again when the world grows. */
  function showCredits(w: WorldStreamer): MapCredits {
    mapSources = mapCredits(w.manifest, options.source?.credits, features);
    attributionEl.replaceChildren(creditLine({ sources: mapSources, credits: openCredits }));
    if (credits.content.isConnected) renderCredits();
    // with a map the credits are on the map (M), not over the 3D view
    attributionEl.hidden = !!w.manifest.map;
    return mapSources;
  }

  /** Ends a load that `dispose` overtook (the catch below swallows it). */
  function alive(): void {
    if (disposed) throw new GameDisposed();
  }

  /** Why the host's house (`house: { resolve }`) could not be loaded; the game then runs without it. */
  let houseError: unknown;

  /** The host's house, read and checked; undefined, with the reason in the console, when that fails. */
  async function readCheckedHouse(source: HouseSource): Promise<HousePackage | undefined> {
    try {
      const pkg = await openHouse(source, { signal });
      if (!pkg.checked) console.info('[viewer] house: its manifest has no checksums, so the content of its files is not checked (npm run house -- checksums <dir>)');
      return pkg;
    } catch (err) {
      houseError = err;
      if (!disposed) console.warn(`[viewer] the house could not be loaded, starting without it: ${err instanceof Error ? err.message : 'unknown error'}`);
      return undefined;
    }
  }

  async function load(): Promise<void> {
    splash.step(t('game.loading.packages'), 0, 0.05);
    const [checkedHouse, houseAtUrl, mapJson] = await Promise.all([
      houseSource ? readCheckedHouse(houseSource) : undefined,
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
    if (!houseJson && !mapJson) throw houseError ?? new Error('the server has neither a house nor a map package');
    const houseFiles = checkedHouse?.files ?? (houseJson ? packageFiles(houseJson, houseUrl) : undefined);
    housePackage = houseJson as Manifest | undefined;
    // where the player put it, if anywhere
    const savedPlace = housePackage && mapJson ? await readHousePlace(housePackage) : undefined;
    alive();
    const houseManifest = housePackage && savedPlace ? withPlace(housePackage, savedPlace) : housePackage;
    if (houseFiles) {
      plan = checkedHouse?.plan ?? checkPlan(await fetchJson(houseFiles.plan));
      alive();
      footprint = houseFootprint(plan);
    }
    const loader = new GLTFLoader();
    const info: string[] = [];

    if (mapJson && worldSource && isWorldManifest(mapJson)) {
      const egid = houseManifest?.building?.egid;
      const t0 = performance.now();
      const m = checkWorld(mapJson);
      const w = new WorldStreamer(m, { renderer, loader, graphics, world, source: worldSource, quality: () => graphics.quality, ...(options.landmarks ? { landmarks: options.landmarks } : {}), ...(options.extraObjects ? { extraObjects: options.extraObjects } : {}), ownObjects: !!options.plugins?.length, ...(houseManifest ? { terrainCut: new TerrainCut() } : {}) });
      // (where the package puts the house: the building it replaces stands there also when the player moved the house)
      if (typeof egid === 'number') w.hideEgids([egid], footprint && outlineInWorld(footprint, placeHouse(housePackage!, m.origin, () => undefined)));
      scenery = worldPkg = w;
      void showOwnObjects();
      const wo = effectiveOptions(settings, urlSettings);
      w.treeCollisions = wo.treeCollisions;
      w.setObstacles(obstacleRules('free', wo));
      w.trains.enabled = wo.trains;
      w.showTrees = wo.trees;
      w.farBuildings = wo.farBuildings;
      w.treeDetail = wo.treeDetail;
      w.grassDetail = wo.grassDetail;
      w.treeSeason = treeSeason(wo);
      w.roads.visible = showRoads;
      buildingStyle = w.setBuildingStyle(buildingStyle);
      if (!features.imagery && !w.looks.includes('game')) throw new Error('this map package has no land cover for the game look, and this game shows no aerial imagery: build it with npm run map:world -- --layers ground');
      w.setLook(startGroundLook(groundParam, effectiveOptions(settings, urlSettings).groundLook));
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
      flySpeed = effectiveOptions(settings, urlSettings).flySpeed / 3.6;
      showCredits(w);
      if (atParam && 'mode' in atParam && w.outside(atParam.e - w.origin.e0, w.origin.n0 - atParam.n, 0)) atParam = undefined;
      // the tiles under the house (or the site centre) first: the house stands on them
      const start = atParam ? { x: atParam.e - w.origin.e0, z: w.origin.n0 - atParam.n } : houseManifest ? anchorWorld(houseManifest, w.origin) : { x: 0, z: 0 };
      rig.position.set(start.x, (w.groundBelow(start.x, start.z) ?? 0) + 20, start.z);
      statusEl.textContent = t('game.loading.tiles');
      await pictureFinished(START_WAIT_MS, (done, total) => splash.step(t('game.loading.tilesCount', { done, total }), 0.05, 0.6, total ? done / total : 0));
      alive();
      info.push(t('game.status.world', { width: ((e.maxX - e.minX) / 1000).toFixed(0), height: ((e.maxZ - e.minZ) / 1000).toFixed(0), tiles: m.terrain.tiles.length, levels: m.levels.length, seconds: ((performance.now() - t0) / 1000).toFixed(1) }));
      if (houseManifest) {
        placeOnTerrain(w, houseManifest);
        w.settleCut();
      }
    } else if (mapJson) {
      throw new Error('the map package is not a world package (the single-square package of earlier versions is no longer read): build one with npm run map:world');
    }
    if (houseFiles && plan) {
      splash.step(t('game.loading.house'), 0.7, 0.8);
      const furnished = options.house?.interior;
      const surfaces = await loadHouse(houseFiles, plan, checkedHouse?.loader ?? loader, furnished === true ? (checkedHouse?.interior ?? INTERIOR_FILES[0]) : furnished || undefined);
      alive();
      houseReady = true;
      renderHelpPanels(settings.bindings);
      info.push(t(roof ? 'game.status.houseRoof' : 'game.status.house', { floors: floors.length, surfaces }));
    }

    if (worldPkg) locationHud.setPackage(worldPkg.manifest.origin, addressLayer(worldPkg), worldPkg.source, projectionOf(worldPkg.manifest));
    const tunnels = worldPkg?.tunnels;
    locationHud.tunnelAt = tunnels ? (x, y, z) => tunnels.nameAt(x, y, z) : undefined;
    const rooms = house && plan?.rooms?.length ? new RoomTracker(plan) : undefined;
    locationHud.roomAt = rooms
      ? (x, y, z) => {
          const local = toLocal(placement, x, y, z);
          return rooms.nameAt(local.x, local.y, local.z);
        }
      : undefined;
    walker = new Walker(world, { killY: (scenery?.lowest ?? 0) - 50 });
    const addresses = addressLayer(worldPkg);
    if (worldPkg && addresses) addressTiles = new AddressTiles(addresses, worldPkg.source);
    if (scenery) teleporter = makeTeleporter(scenery);
    // races are saved in the user store: without one there are none (no list, no designers, no start flags)
    if (worldPkg?.manifest.map && options.roadStyles) {
      const w = worldPkg;
      const projection = projectionOf(w.manifest);
      const layer = await DesignLayer.open(options.roadStyles, { origin: w.origin, ...(projection ? { projection } : {}) });
      alive();
      roadEditor = new RoadEditor(layer, {
        show(design) {
          if (!disposed) w.setRoadDesign(design);
        },
        showCrossings(crossings) {
          if (!disposed) w.setCrossings(crossings);
        },
        crossings() {
          const { x, z } = navPlayer();
          return w.crossingsAt(x, z, CROSSINGS_REACH);
        },
        linesAt: (x, z) => w.roadLinesAt(x, z),
        source: () => roadSourceOf(w.manifest),
        fit: (box, opts) => nav?.mapScreen?.fit(box, opts),
      });
      if (layer.notice) hud.setNote(layer.notice);
      if (!userStore) roadEditor.panel.classList.add('map-panel', 'map-races');
    }
    if (worldPkg?.manifest.objects) drawMapped(worldPkg);
    if (worldPkg?.manifest.map && options.placedObjects) await setupObjects(worldPkg, options.placedObjects);
    if (scenery && userStore) setupRaces(scenery, userStore);
    if (worldPkg && userStore && houseManifest) housePlacer = makeHousePlacer(userStore, placeOf(houseManifest));
    if (worldPkg) {
      nav = makeNavigation(worldPkg);
      minimap.border = new BorderLine(worldPkg.source);
      minimap.border.add(worldPkg.manifest.map?.border);
    }
    // the country's outline and places are in LV95: a world with its own frame lies elsewhere
    const swiss = !worldPkg || !projectionOf(worldPkg.manifest);
    if (nav && swiss && options.outline) void loadOutline(nav, options.outline, scenery!.origin);
    if (nav && swiss && options.countryPlaces) void loadCountryPlaces(nav, options.countryPlaces, scenery!.origin);
    if (roadEditor?.layer.changes.length) void nav?.load();
    if (worldPkg && options.source?.watch) {
      const w = worldPkg;
      const area = worldArea!;
      const stop = options.source.watch((m) => {
        if (disposed || worldPkg !== w) return;
        try {
          growWorld(w, checkWorld(m), area);
        } catch (err) {
          console.error('[world] the grown map could not be added', err);
        }
      });
      signal.addEventListener('abort', stop, { once: true });
    }
    if (scenery) {
      // flying stops at the terrain, except over the house, whose lower levels may lie below the ground around it
      const v = scenery;
      walker.flyFloor = (x, z, y) => {
        if (overHouse(x, z)) return undefined;
        // in a road tunnel its deck, not the hill above
        const g = v.terrainHeightAt(x, z);
        const tube = y === undefined ? undefined : worldPkg?.network.tunnelAt(x, z, y, g, 1, undefined, true);
        if (tube) return tube.deck + FLY_CLEARANCE;
        return g === undefined ? undefined : g + FLY_CLEARANCE;
      };
    }
    if (scenery) {
      // fly in over the site centre (a world package: the house), looking north at it
      const c = atParam ? { x: atParam.e - scenery.origin.e0, z: scenery.origin.n0 - atParam.n } : worldPkg && house ? { x: placement.x, z: placement.z } : { x: 0, z: 0 };
      const ground = scenery.terrainHeightAt(c.x, c.z) ?? 0;
      const e = scenery.extent;
      const back = Math.min(400, (e.maxZ - e.minZ) / 8);
      walker.respawnTo.set(c.x, ground + 2, c.z);
      walker.fly = true;
      if (atParam && 'mode' in atParam) await placeBack(atParam, c.x, c.z);
      else if (atParam) {
        // yaw 0 looks north (−z); a heading turns clockwise seen from above
        teleport(c.x, ground + atParam.height, c.z, yawOf(atParam.heading));
        desktop.pitch = -0.15;
      } else {
        teleport(c.x, ground + 180, c.z + back, 0);
        desktop.pitch = -Math.atan2(180, back);
      }
      const opening = walker.fly ? touch.inUse ? t('game.touch.hint.fly') : houseReady ? t('game.hint.flying', { fly: keys('fly'), first: keys('level-0'), last: keys('level-8') }) : t('game.hint.flyingNoHouse', { fly: keys('fly') }) : '';
      if (!tellHelpKey(opening) && opening) showHint(opening);
      if (houseError) hud.setNote(t('game.house.failed'));
    } else {
      const start = spawns[0]!;
      walker.respawnTo.set(start.x, start.y, start.z);
      setLevel(0);
    }
    if (worldPkg) {
      // the opening view looks over a wider area than the tiles under the house: let it fill in behind the splash; what
      // is near the player is waited for longer
      lastNear = -Infinity;
      reportPosition(performance.now());
      const near = pictureFinished(START_WAIT_MS, () => undefined);
      await worldPkg.settled(15000, (done, total) => splash.step(t('game.loading.view'), 0.8, 1, total ? done / total : 0));
      await near;
      alive();
    }
    splash.done();
    statusEl.textContent = t('game.status.loaded', { info: info.join('; ') });
    console.info(`[viewer] loaded ${info.join('; ')}`);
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
    if (walker) walker.options.killY = Math.min(walker.options.killY, w.lowest - 50);
    graphics.setArea(area.size, w.extent, area.atmosphere);
    worldEdge?.update(w);
    const layer = addressLayer(w);
    locationHud.setPackage(w.manifest.origin, layer, w.source, projectionOf(w.manifest));
    addressTiles = layer ? new AddressTiles(layer, w.source) : undefined;
    nav?.setWorld(w.manifest.map, showCredits(w));
    minimap.border?.add(w.manifest.map?.border);
    console.info(`[world] the map grew: ${w.tree.roots.length - before} more root tile(s), ${((w.extent.maxX - w.extent.minX) / 1000).toFixed(0)} × ${((w.extent.maxZ - w.extent.minZ) / 1000).toFixed(0)} km`);
  }

  /** Whether a world that grows can grow to (x, z) (a published map's block not open yet, or one open). */
  function worldReaches(x: number, z: number): boolean {
    if (!options.source?.reaches || !scenery) return false;
    // not rounded: a point just beside a seam is in its own block; a block that joined but has no ground yet counts too
    return !!worldPkg?.loadingAt(x, z) || options.source.reaches(scenery.origin.e0 + x, scenery.origin.n0 - z);
  }

  /** Whether there is a map at (x, z): inside the world now, or where it can grow to. */
  function hasMap(x: number, z: number): boolean {
    return mapAt(x, z) !== 'none';
  }

  /** Whether the world has a block at (x, z) that has ground (its extent may have gaps between blocks). */
  function covers(x: number, z: number): boolean {
    // (a source that does not say what it reaches: a block still loading its ground counts, there is no `far` for it)
    if (worldPkg) return !worldPkg.outside(x, z, 0) || (!options.source?.reaches && worldPkg.loadingAt(x, z));
    const e = scenery?.extent;
    return !!e && x >= e.minX && x <= e.maxX && z >= e.minZ && z <= e.maxZ;
  }

  function mapAt(x: number, z: number): MapAt {
    return covers(x, z) ? 'here' : worldReaches(x, z) ? 'far' : 'none';
  }

  /** Tells a world that grows (published-world.ts) where the player is, every half second: it opens the blocks within reach. */
  let lastNear = -Infinity;
  function reportPosition(time: number): void {
    if (!options.source?.near || !scenery || time - lastNear < 500) return;
    const p = playerPosition();
    if (!p) return;
    lastNear = time;
    const { e, n } = lv95Of(scenery.origin, p.x, p.z);
    // (behind a screen only the blocks that the picture needs: the connection is for its files)
    options.source.near(e, n, jumpWait?.waiting || !loaded ? FINISHED_VIEW.blocks : undefined);
  }

  /** The size and haze the world started with (a world that grows keeps them). */
  let worldArea: { size: number; atmosphere: { fogDensity?: number; edgeWidth?: number } } | undefined;
  /** The edge of the world's data, drawn where it ends (world-edge.ts). */
  let worldEdge: WorldEdge | undefined;

  /** Reads the country outline for the map (`options.outline`); the map works without it. */
  async function loadOutline(n: Navigation, url: string, origin: { e0: number; n0: number }): Promise<void> {
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ov = checkOverview(await res.json());
      // the open blocks of a published map, else the world's extent
      const covered = (): [number, number, number, number][] => {
        const areas = worldSource?.loadedAreas?.();
        if (areas) return areasInFrame(areas, origin);
        const e = scenery?.extent;
        return e ? [[e.minX, e.minZ, e.maxX, e.maxZ]] : [];
      };
      if (!disposed) n.setOutline(new OutlineLayer(outlineShapes(ov, origin), covered));
    } catch (err) {
      if (!disposed) console.warn('[map] the country outline could not be loaded; the map shows the loaded area only', err);
    }
  }

  /** Reads the country's places for the map's search (`options.countryPlaces`); the search works without them. */
  async function loadCountryPlaces(n: Navigation, url: string, origin: { e0: number; n0: number }): Promise<void> {
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const file = checkPlaces(await res.json());
      if (!file.origin) throw new Error('a places file without an origin');
      if (!disposed) n.setCountryPlaces({ file: placesInFrame(file, origin), reaches: hasMap });
    } catch (err) {
      if (!disposed) console.warn('[map] the country places could not be loaded; the search covers the map only', err);
    }
  }

  /** The map and routes over the scenery (a package without the map layer: the map key says so). */
  function makeNavigation(v: WorldStreamer): Navigation {
    return new Navigation({
      parent: container,
      map: worldPkg?.manifest.map,
      source: v.source,
      credits: mapSources,
      openCredits,
      menuButton: mapMenuButton,
      covered: () => settingsPage.isOpen || menu.isOpen,
      extent: v.extent,
      scene,
      roads: worldPkg?.network,
      player: () => {
        const d = driving?.active ? driving.vehicle : undefined;
        const p = d?.position ?? walker!.position;
        return { x: p.x, z: p.z, yaw: d ? d.yaw : desktop.yaw, driving: !!d, flying: !d && walker!.fly };
      },
      house: () => (house ? { x: placement.x, z: placement.z } : undefined),
      origin: v.origin,
      playerHeight: () => playerPosition() && { y: playerPosition()!.y, aboveGround: heightToCopy() },
      terrainHeightAt: (x, z) => v.terrainHeightAt(x, z),
      note: (text) => hud.setNote(text),
      location: () => (effectiveOptions(settings, urlSettings).showAddress ? locationHud.line : ''),
      isMapKey: (code) => settings.bindings.map.keys.includes(code),
      onMapOpen(open) {
        menu.close(false);
        if (open && document.pointerLockElement) document.exitPointerLock();
        if (open && roadEditor?.open) roadEditor.render();
        updatePause();
        if (!open) removals?.closePicked();
      },
      onGraph: (graph, covers) => roadEditor?.setGraph(graph, covers),
      ...(worldPkg ? { coverage: () => worldPkg!.coverage() } : {}),
      ...mapOverlay(),
      // the address lookup at the time of asking: a block with addresses may join later
      label: (x: number, z: number, kind: Parameters<typeof resolvePlaceLabel>[3]) => (addressTiles ? resolvePlaceLabel(addressTiles, x, z, kind) : Promise.resolve('')),
      teleport: teleportTo,
      racing: () => !!races?.racing,
      mapAt,
      held: () => !!teleporter?.holding,
      teleportBinding() {
        const b = settings.bindings['map-teleport'];
        const pad = /^b(\d+)$/.exec(b.pad[0] ?? '');
        return { keys: b.keys, pad: pad ? Number(pad[1]) : undefined, text: `${boundKeys('map-teleport')} | ${padText(settings.bindings, 'map-teleport')}` };
      },
    });
  }

  /** What is drawn and edited over the map, and the entries of its "Edit map" menu. */
  function mapOverlay(): { overlay?: MapOverlay } {
    const placer = housePlacer;
    const tools: MapOverlay | undefined = placer && {
      panel: Object.assign(document.createElement('div'), { hidden: true }),
      draw: () => undefined,
      mapTools: () => [{ id: 'house', label: t('edit.house.open'), disabled: !!races?.editor || !!races?.racing, open: () => void openHousePlacer(placer) }],
    };
    // (the tools whose clicks come first in front)
    const list = [objectEditor, removals, raceMap ?? roadEditor, tools].filter((o): o is NonNullable<typeof o> => !!o);
    return list.length > 1 ? { overlay: stackOverlays(...list) } : list[0] ? { overlay: list[0] } : {};
  }

  /** The sports pitches and the airports of the map; no grass grows on them nor on the placed objects. */
  function drawMapped(w: WorldStreamer): void {
    const { scene: drawn } = (mappedPitches = new MappedPitches((m) => graphics.fadeAtEdge(m)));
    const { scene: airports } = (mappedAirports = new MappedAirports((m) => graphics.fadeAtEdge(m)));
    scene.add(drawn.root, airports.root);
    w.grassMask = {
      bare: (x, z) => drawn.bare(x, z) || airports.bare(x, z) || !!objectScene?.bare(x, z),
      get version() {
        return drawn.version + airports.version + (objectScene?.version ?? 0);
      },
    };
  }

  /** The objects placed on the map: read, drawn and changed with the tool "Objects". */
  async function setupObjects(w: WorldStreamer, store: PlacedObjectsStore): Promise<void> {
    const layer = await ObjectLayer.open(store, projectionOf(w.manifest));
    alive();
    const drawn = new ObjectScene((m) => graphics.fadeAtEdge(m), graphics.night.vtStreetLight);
    objectScene = drawn;
    scene.add(drawn.root);
    w.grassMask ??= drawn;
    w.placed = drawn;
    objectEditor = new ObjectEditor({
      layer,
      origin: w.origin,
      busy: () => !!races?.editor || !!races?.racing,
      opening() {
        raceMap?.toggleList(false);
        roadEditor?.close();
      },
      confirm: askConfirm,
      roadsAt: (x, z) => w.roadLinesAt(x, z),
    });
    let shown: typeof layer.items | undefined;
    const show = () => {
      if (disposed || shown === layer.items) return;
      shown = layer.items;
      drawn.set(shownItems(layer.items), w.origin);
    };
    show();
    // seen over the game and over the map, with the tool open or closed, until it is saved
    const problem = document.createElement('div');
    problem.className = 'panel save-problem';
    problem.setAttribute('role', 'alert');
    problem.hidden = true;
    container.append(problem);
    layer.changed = () => {
      show();
      objectEditor?.layerChanged();
      problem.textContent = layer.state === 'failed' ? t('edit.object.saveFailed') : layer.state === 'conflict' ? t('edit.object.conflict') : '';
      problem.hidden = !problem.textContent;
    };
    window.addEventListener('online', () => layer.retry(), { signal });
    signal.addEventListener('abort', () => layer.close());
  }

  // ---------------------------------------------------------------- placing the house (house-placer.ts)

  /** Where the player put this package's house, if they did (undefined also when it cannot be read: a note says so). */
  async function readHousePlace(m: Manifest): Promise<HousePlace | undefined> {
    try {
      const doc = userStore && (await getListed(userStore, 'houses', houseId(m)));
      return doc === undefined ? undefined : checkHousePlace(doc);
    } catch (err) {
      console.error('[house] the saved place could not be read; the house stands at its own', err);
      hud.setNote(t('edit.house.loadFailed', { error: err instanceof Error ? err.message : String(err) }));
      return undefined;
    }
  }

  /** The distance from the house's middle to its farthest corner, m. */
  const houseReach = (): number => (footprint && housePackage ? Math.max(...footprint.outline.map(([x, z]) => Math.hypot(x - housePackage!.anchor.local[0], z - housePackage!.anchor.local[1]))) : 8);

  /** The ray through a point of the window (CSS pixels). */
  function rayAt(x: number, y: number): Raycaster {
    const rect = renderer.domElement.getBoundingClientRect();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1), camera);
    return ray;
  }

  /** A point (LV95) in front of the player, clear of something that reaches `reach` m; the view looks at it. */
  function aheadOf(reach: number): { e: number; n: number } {
    // from high up further ahead, so that the ground there is in view
    const p = driving?.active ? driving.vehicle.position : walker!.position;
    const { yaw } = driving?.active ? driving.vehicle : desktop;
    const high = Math.max(0, p.y - (worldPkg!.terrainHeightAt(p.x, p.z) ?? p.y));
    const far = Math.max(reach + 8, high);
    desktop.pitch = -Math.atan2(high, far);
    return lv95Of(worldPkg!.origin, p.x - Math.sin(yaw) * far, p.z - Math.cos(yaw) * far);
  }

  /** Whether something (the map, a page, a dialog) is over the view and takes the keys. */
  const viewCovered = (): boolean => inputHold.held || !!nav?.mapOpen || settingsPage.isOpen || menu.isOpen || confirmDialog.isOpen || boardDialog.isOpen || !!playersDialog?.isOpen;

  /** What the tool needs of the view and the controls, whatever it places. */
  function placerView(): Pick<HousePlacerHost, 'parent' | 'view' | 'camera' | 'held' | 'keys' | 'pad' | 'padActive' | 'covered' | 'confirm' | 'note'> {
    return {
      parent: container,
      view: app,
      camera: () => ({ yaw: desktop.yaw, pitch: desktop.pitch, pixel: (2 * Math.tan((camera.fov * Math.PI) / 360)) / renderer.domElement.clientHeight }),
      held() {
        const pad = gamepad.intent.place;
        return {
          forward: desktop.value('place-forward') + (pad?.forward ?? 0),
          side: desktop.value('place-side') + (pad?.side ?? 0),
          turn: desktop.value('place-turn') + (pad?.turn ?? 0),
          raise: desktop.value('place-raise') + (pad?.raise ?? 0),
          fine: desktop.held('place-fine') || !!pad?.fine,
        };
      },
      // the first keys of an action are enough here (the settings list them all)
      keys: (id) => keyChips(settings.bindings, id, keyLayout)[0]?.join(' ') ?? '',
      pad: (id) => padChips(settings.bindings, id),
      padActive: () => gamepad.active,
      covered: viewCovered,
      confirm: askConfirm,
      note: (text) => hud.setNote(text),
    };
  }

  function makeHousePlacer(store: UserStore, saved: HousePlace): HousePlacer {
    return new HousePlacer(
      {
        ...placerView(),
        kind: 'house',
        title: t('edit.house.open'),
        async save(place) {
          const id = houseId(housePackage!);
          if (samePlace(place, placeOf(housePackage!))) await store.remove('houses', id);
          else await store.put('houses', id, placeDoc(id, place));
          hud.setNote(t('edit.house.saved'));
        },
        own: placeOf(housePackage!),
        show: showHouse,
        settle: settleHouse,
        hit: (x, y) => house && rayAt(x, y).intersectObject(house, true)[0]?.distance,
        ahead: () => aheadOf(houseReach()),
      },
      saved,
    );
  }

  /** The "Your house" entry of the "Edit map" menu: to the house, flying beside it, with the tool on. A house that stands off the map comes to the player. */
  async function openHousePlacer(placer: HousePlacer): Promise<void> {
    if (placing() || !walker || renderer.xr.isPresenting) return;
    if (nav?.mapOpen) nav.toggleMap();
    if (driving?.active) leaveCar();
    ride = undefined;
    walker.fly = true;
    if (!covers(placement.x, placement.z)) {
      placer.open();
      placer.bringHere();
      return;
    }
    const back = houseReach() + 14;
    if (Math.hypot(walker.position.x - placement.x, walker.position.z - placement.z) > back + 30) {
      if (!(await teleportGo(placement.x, placement.z + back, { yaw: 0, above: 9, label: t('edit.house.open') })) || disposed) return;
      desktop.pitch = -0.3;
    }
    placer.open();
  }

  const placing = (): boolean => !!objectPlacer || !!housePlacer?.on;

  /** While the house or an object is placed: says that this must end first. */
  function placingHouse(): boolean {
    if (!placing()) return false;
    hud.setNote(t(objectPlacer ? 'edit.own.first' : 'edit.house.first'));
    return true;
  }

  // ---------------------------------------------------------------- objects of the plugins' own (try-object.ts)

  /** Hands what the plugins show to the world. */
  async function showOwnObjects(): Promise<void> {
    if (!worldPkg?.landmarks) return;
    const all = [...ownObjects.values()].flat();
    // only now: without such objects the check is never loaded
    const { checkExtraObject } = all.length ? await import('./extra-object-file.ts') : {};
    if (disposed || !worldPkg?.landmarks) return;
    // (a newer list has come meanwhile, and its own call shows it)
    const now = [...ownObjects.values()].flat();
    if (now.length !== all.length || now.some((o, i) => o !== all[i])) return;
    worldPkg.landmarks.setOwn(
      all.flatMap((raw) => {
        const checked = checkExtraObject!(raw);
        if (typeof checked !== 'string') return [checked.entry];
        console.warn(`own objects: ${checked}`);
        return [];
      }),
    );
  }

  function groundPlace(at?: { x: number; y: number }, reach = 0): ExtraObject['place'] | undefined {
    const w = worldPkg;
    if (!w?.landmarks || !walker) return undefined;
    const terrain = (x: number, z: number): number | undefined => w.terrainHeightAt(x, z);
    const ray = at && !viewCovered() ? rayAt(at.x, at.y).ray : undefined;
    const hit = ray && rayGround(ray.origin, ray.direction, terrain, 500);
    const p = driving?.active ? driving.vehicle.position : walker.position;
    // (a large object is put as far away as it needs)
    const far = hit ? Math.hypot(hit.x - p.x, hit.z - p.z) : 0;
    const away = far > 0.1 ? Math.max(1, (reach + 3) / far) : 1;
    const { e, n } = hit && far > 0.1 ? lv95Of(w.origin, p.x + (hit.x - p.x) * away, p.z + (hit.z - p.z) * away) : aheadOf(reach);
    // (its front looks at the player)
    return { map: 'lv95', at: [Math.round(e * 1000) / 1000, Math.round(n * 1000) / 1000], heading: (headingOf(driving?.active ? driving.vehicle.yaw : desktop.yaw) + 180) % 360 };
  }

  /** Opens the tool for an object that is shown: `PluginObjects.move`. */
  async function moveOwnObject(id: string, save: (place: ExtraObject['place']) => Promise<void>): Promise<boolean> {
    const find = (): ExtraObject | undefined => [...ownObjects.values()].flat().find((o) => o.id === id);
    const object = find();
    const w = worldPkg;
    if (!object || !w?.landmarks || !walker || renderer.xr.isPresenting || placingHouse()) return false;
    if (races?.racing) {
      hud.setNote(t('edit.own.racing', { keys: keys('race-abort') }));
      return false;
    }
    menu.close(false);
    if (settingsPage.isOpen) settingsPage.close();
    boardDialog.close();
    playersDialog?.close();
    if (designer?.on) await designer.toggle(false);
    if (disposed || designer?.on) return false;
    if (nav?.mapOpen) nav.toggleMap();
    if (driving?.active) leaveCar();
    ride = undefined;
    const x = object.place.at[0] - w.origin.e0;
    const z = w.origin.n0 - object.place.at[1];
    const reach = Math.hypot(object.size.width, object.size.length) / 2;
    const p = walker.position;
    const high = p.y - (w.terrainHeightAt(x, z) ?? p.y);
    // too far away to see how it stands: the player goes near, also down from high up
    if (Math.hypot(p.x - x, p.z - z, high) > reach * 6 + 40) {
      const above = object.size.height * 0.7 + 2;
      if (!(await teleportGo(x, z + reach + 6, { yaw: 0, above, label: object.name })) || disposed || placing() || !find()) return false;
      desktop.pitch = walker.fly ? -Math.atan2(above - object.size.height / 2, reach + 6) : 0;
    }
    // near, but not in view: the player turns to it
    const yaw = Math.atan2(p.x - x, p.z - z);
    if (Math.cos(yaw - desktop.yaw) < 0.8) desktop.yaw = yaw;
    const layer = w.landmarks;
    return new Promise<boolean>((resolve) => {
      const placer = new HousePlacer(
        {
          ...placerView(),
          kind: 'own',
          title: object.name,
          async save(place) {
            await save(toObjectPlace(place));
            hud.setNote(t('edit.own.saved'));
          },
          show: (place) => void layer.moveOwn(id, toObjectPlace(place)),
          settle: () => undefined,
          hit(px, py) {
            const root = layer.ownRoot(id);
            return root && rayAt(px, py).intersectObject(root, true)[0]?.distance;
          },
          ahead: () => aheadOf(reach),
          closed() {
            objectPlacer = undefined;
            placer.dispose();
            resolve(true);
          },
        },
        fromObjectPlace(object.place),
      );
      objectPlacer = placer;
      placedObject = id;
      placer.open();
    });
  }

  // ---------------------------------------------------------------- teleport (teleport.ts)

  /** The address tiles for destination labels (a world package with the address layer). */
  let addressTiles: AddressTiles | undefined;
  /** Where the player is held while the world loads after a teleport (no physics until then). */
  let teleportHold: { x: number; y: number; z: number; yaw: number } | undefined;
  /** Where the last teleport put the player, and how they moved then. */
  let placedAt: { x: number; z: number; mode: MoveMode } | undefined;
  /** The teleport asked for last took the player along: held over its point, or placed at once. */
  let taken = false;
  let teleporter: Teleporter | undefined;
  /** The teleport on its way ended a race: its notes say so. */
  let raceLeft = false;
  let teleportQueries: PlaceQueries | undefined;

  /** The screen of a jump that waits for the world, when the host has one (jump-wait.ts). */
  const jumpWait = options.loading?.jump && new JumpWait({ open: (label) => splash.jump!(label), holdInput });
  /** The jump that waits goes to a block that must be opened first: the opening is this share of its progress. */
  let opens = false;
  const OPENING_SHARE = 0.25;
  /** The picture near the player was finished behind the screen, at the last frame. */
  let pictureReady = false;

  /** What the engine draws of the placed and the mapped objects, near the ground. */
  const drawnObjects = () => [objectScene, mappedPitches?.scene, mappedAirports?.scene].filter((s) => s !== undefined);

  /** A screen covers the game: the world makes the picture near the player first, and quickly. */
  function coverWorld(): void {
    const covered = !loaded || !!jumpWait?.waiting;
    worldPkg?.coverView(covered);
    for (const s of drawnObjects()) s.covered = covered;
  }

  /** Whether nothing near the player changes any more, after a jump and at the start, and how many of its files are there (finished-view.ts). */
  function pictureNear(): { ready: boolean; done: number; total: number } {
    const view = worldPkg!.view;
    const p = playerPosition();
    const at = p && lv95Of(worldPkg!.origin, p.x, p.z);
    // a hill behind the place may belong to a block that is on its way
    const joins = at && options.source?.joining?.(at.e, at.n, FINISHED_VIEW.blocks) !== undefined;
    return { ...view, ready: view.ready && !joins && !drawnObjects().some((s) => s.laying) };
  }

  /** Resolves when the picture near the player is finished, or after `limitMs`. */
  async function pictureFinished(limitMs: number, onProgress: (done: number, total: number) => void): Promise<void> {
    for (const until = performance.now() + limitMs; performance.now() < until && !disposed; ) {
      const { ready, done, total } = pictureNear();
      onProgress(done, total);
      if (ready) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /** Every frame, after the world has heard where the player is. */
  function updateJump(now: number): void {
    if (!jumpWait) return;
    // there is no page to see in VR
    if (renderer.xr.isPresenting) return jumpWait.end();
    const p = playerPosition();
    if (!p || !worldPkg) return jumpWait.update(now, !teleporter?.holding, 0);
    if (!jumpWait.waiting) return void (pictureReady = false);
    const { ready, done, total } = pictureNear();
    pictureReady = ready;
    // (while its block opens, its files are not known yet)
    const { e, n } = lv95Of(worldPkg.origin, p.x, p.z);
    const opened = opens ? (options.source?.openShare?.(e, n) ?? 1) : 1;
    const files = opened < 1 || !total || worldPkg.outside(p.x, p.z) ? 0 : done / total;
    jumpWait.update(now, ready && !teleporter?.holding && !teleporter?.rising, opens ? OPENING_SHARE * opened + (1 - OPENING_SHARE) * files : files);
  }

  function moveMode(): MoveMode {
    return driving?.active ? 'drive' : walker?.fly ? 'fly' : 'walk';
  }

  function makeTeleporter(v: Scenery): Teleporter {
    const tw = teleportWorld({
      world,
      terrainAt: (x, z) => v.terrainHeightAt(x, z),
      roads: () => driving?.world.roads ?? worldPkg?.network,
      ...(worldPkg ? { trunksNear: (x: number, z: number, reach: number) => worldPkg!.trunksNear(x, z, reach), streamer: worldPkg } : {}),
    });
    teleportQueries = tw.queries;
    return new Teleporter({
      mode: moveMode,
      player() {
        const d = driving?.active ? driving.vehicle : undefined;
        const p = d?.position ?? walker!.position;
        return { x: p.x, y: p.y, z: p.z, yaw: d ? d.yaw : desktop.yaw };
      },
      leave() {
        if (!races?.racing) return;
        races.abort('');
        raceLeft = true;
      },
      extent: v.extent,
      covers,
      ...(options.source?.reaches ? { reaches: worldReaches } : {}),
      ...tw,
      hold(x, y, z, yaw) {
        taken = true;
        teleportHold = { x, y, z, yaw };
        ride = undefined;
        autopilot?.resolve(false);
        autopilot = undefined;
        walker!.position.set(x, y, z);
        walker!.velocityY = 0;
        // the streamer loads around the vehicle while driving: it waits at the point too
        if (driving?.active) driving.vehicle.position.set(x, y, z);
      },
      place(p) {
        taken = true;
        teleportHold = undefined;
        const w = walker!;
        if (p.mode === 'drive' && driving?.active) {
          driving.placeClear(p.x, p.z, p.yaw);
          w.position.copy(driving.vehicle.position);
          desktop.yaw = desktop.pitch = 0;
        } else if (p.mode === 'fly') {
          // over a building: the vehicle stays below, as when one gets out
          if (driving?.active) leaveCar();
          w.fly = true;
          w.position.set(p.x, p.y!, p.z);
          w.velocityY = 0;
          desktop.yaw = p.yaw;
          if (p.pitch !== undefined) desktop.pitch = p.pitch;
        } else {
          w.fly = false;
          w.teleport(p.x, (v.terrainHeightAt(p.x, p.z) ?? w.position.y) + 0.05, p.z);
          desktop.yaw = p.yaw;
          desktop.pitch = 0;
        }
        rig.position.copy(w.position);
        if (p.mode !== 'drive') rig.rotation.y = desktop.yaw;
        nav?.teleported();
        xrRecentre = true;
        // the `teleported` event reports this point, not where the player has moved by the time it is sent
        const at = navPlayer();
        placedAt = { x: at.x, z: at.z, mode: moveMode() };
      },
      setFlyY(y) {
        walker!.position.y = y;
        rig.position.y = y;
      },
      backKey: (mode) => boundKeys(mode === 'drive' ? 'drive' : 'fly'),
      note: (text) => hud.setNote(raceLeft ? `${t('races.run.ended')} · ${text}` : text),
    });
  }

  /** Teleports to (x, z) (the map's Teleport here, a race start, a removed object) and closes the map. A race being driven ends, without a time. */
  function teleportTo(x: number, z: number, label: string, arrival?: Arrival): void {
    if (!teleporter) return;
    if (nav?.mapOpen) nav.toggleMap();
    void teleportGo(x, z, { ...arrival, label });
  }

  /** A teleport (teleport.ts `go`); tells the plugins when it arrived. Resolves when the screen of the jump is gone. */
  async function teleportGo(x: number, z: number, opts: Parameters<Teleporter['go']>[2]): Promise<boolean> {
    if (!teleporter || !scenery) return false;
    placedAt = undefined;
    taken = false;
    const from = playerPosition();
    const near = !!from && Math.hypot(x - from.x, z - from.z) <= JUMP_WAIT.near;
    const going = teleporter.go(x, z, opts);
    // (a refused one takes the player nowhere)
    if (taken) {
      // a block that must be opened first may take longer (and who cannot get there is back before the screen goes)
      opens = teleporter.far;
      jumpWait?.begin(opts?.label ?? '', performance.now(), opens ? TELEPORT.farHoldMs + 500 : JUMP_WAIT.maxMs, near ? JUMP_WAIT.nearDelayMs : JUMP_WAIT.delayMs);
      lastNear = -Infinity;
    }
    const ok = await going;
    raceLeft = false;
    if (ok && !disposed) {
      const p = placedAt ?? { ...navPlayer(), mode: moveMode() };
      const { e, n } = lv95Of(scenery.origin, p.x, p.z);
      plugins.events.emit('teleported', { x: p.x, z: p.z, e, n, label: opts?.label ?? '', mode: p.mode });
      await jumpWait?.over();
    }
    return ok;
  }

  /** The Start button of the Races list or a start flag: to the start in the current vehicle (getting in when on foot), then the race starts. */
  async function startRace(id: string): Promise<void> {
    const r = races;
    if (!r || !teleporter || placingHouse()) return;
    const action = r.promptFor(id, 'drive')?.action?.id;
    if (!action || action === 'edit') return hud.setNote(r.promptFor(id, 'drive')?.reason ?? t('game.race.cannotStart'));
    if (nav?.mapOpen) nav.toggleMap();
    const race = await r.prepare(id, action);
    if (disposed || !race?.start) return;
    if (r.racing) r.abort('');
    const p = driving?.active ? driving.vehicle.position : walker!.position;
    // far away: the world at the start is loaded first (and the roads, to put the vehicle on the line)
    // (also while a teleport holds the player over its point: the race's own replaces it)
    const far = teleporter.holding || Math.hypot(p.x - race.start.x, p.z - race.start.z) > 200;
    if (far && !(await teleportGo(race.start.x, race.start.z, { yaw: race.start.yaw, roads: true, label: t('races.dest.teleport', { name: race.name }) }))) return;
    if (disposed) return;
    await r.start(race, { how: far ? 'teleport' : 'normal' });
  }

  /** Races over the scenery: saved in the user store, the 2D and 3D designers. */
  function setupRaces(v: Scenery, store: UserStore): void {
    // on foot before the first drive the roads of the map are there already
    const roadsNow = () => driving?.world.roads ?? worldPkg?.network;
    const groundAt = (x: number, z: number, on?: RoadLevel): number | undefined => {
      const t = v.terrainHeightAt(x, z);
      const roads = roadsNow();
      if (t === undefined || !roads) return t;
      const at = (y: number, level?: Level) => (driving ? driving.groundAt(x, z, y, level) : roads.groundAt(x, z, y, t, undefined, level));
      if (on) return groundOnLevel(roads, x, z, on, at) ?? t;
      // a junction on a bridge is meant, not the road under it
      const near = Math.max(t, roads.junctionAt(x, z) ?? t);
      // over a low tunnel without a road on top, the road in the tunnel
      const tube = roads.tubeAt(x, z, near);
      return at(tube && !roads.coversTunnel(x, z, near + 1, t, tube.deck, true) ? tube.deck : near) ?? t;
    };
    // the road of a gate; the route's answers are kept, the gates near the camera ask every second
    let routed: { graph?: NavGraph; levels: Map<string, RoadLevel | undefined> } = { levels: new Map() };
    const levelAt = (pose: Pose & { width?: number }, leg?: Leg): RoadLevel | undefined => {
      const roads = roadsNow();
      return roads && roadLevel(roads, pose, (levels) => {
        const graph = nav?.roads;
        if (!graph || !leg) return undefined;
        if (routed.graph !== graph || routed.levels.size > 600) routed = { graph, levels: new Map() };
        const key = JSON.stringify([pose.x, pose.z, pose.yaw, leg.before, leg.after, levels.map((l) => l.y.toFixed(1))]);
        if (!routed.levels.has(key)) routed.levels.set(key, levelByRoute(graph, levels, pose, leg));
        return routed.levels.get(key);
      });
    };
    const stamp = packageStamp((worldPkg?.manifest ?? (v as { manifest?: object }).manifest) as Parameters<typeof packageStamp>[0]);
    const r = new Races({
      store,
      parent: container,
      // the town a new race is named after (the address layer as it is now)
      async locality(x, z) {
        const address = addressTiles;
        return address ? townNear(await address.load(x, z, TOWN_REACH), x, z) : '';
      },
      stamp,
      raceBuilds: () => worldPkg?.manifest.raceBuild,
      objectsKnown: (x, z) => worldPkg?.objectsKnownAt(x, z) ?? true,
      scene,
      world,
      adopt: (root) => graphics.adopt(root, { lamps: 'marks' }),
      keepBright: (root) => graphics.lightTree(root, 'marks'),
      groundAt,
      levelAt,
      async enterCar() {
        if (!driving?.active) await toggleDriving();
        // a run puts the car on its line: a teleport still waiting must not take it back to its point
        if (driving?.active && teleporter?.holding) {
          teleporter.cancel();
          teleportHold = undefined;
        }
        return driving?.active ? driving : t('game.race.noRoad');
      },
      leaveCar,
      driving: () => driving,
      canDrive: () => v.hasRoads,
      player() {
        const d = driving?.active ? driving.vehicle : undefined;
        const p = d?.position ?? walker!.position;
        return { x: p.x, y: p.y, z: p.z, yaw: d ? d.yaw : desktop.yaw, driving: !!d, flying: !d && walker!.fly };
      },
      vehicle: () => (driving?.active ? driving.kind : chosenVehicle(effectiveOptions(settings, urlSettings))),
      // a finger taps the panel's buttons
      startKeys: () => (touch.inUse ? { key: '', pad: '' } : { key: boundKeys('race-start').split(' / ')[0]!, pad: padText(settings.bindings, 'drive'), driver: boundKeys('race-driver').split(' / ')[0]! }),
      ...(players && playersDialog ? { driver: () => players.current, openPlayers: () => playersDialog.open() } : {}),
      editOnMap(id) {
        void r.edit(id).then(() => {
          const st = r.current(id)?.start;
          if (disposed || !nav) return;
          if (!nav.mapOpen) nav.toggleMap();
          if (st) nav.mapScreen?.show(st.x, st.z, 2);
        });
      },
      note: (text) => hud.setNote(text),
      hint(id) {
        const sign = id === 'race-start' && touch.inUse ? t('races.prompt.start') : touch.sign(id);
        if (sign) return sign;
        const b = settings.bindings;
        // at a start the pad's get-in button (Y) starts the race
        const pad = id === 'race-start' ? padText(b, 'drive') : gamepad.active ? padHintText(b, id) : '';
        return [pad, boundKeys(id).split(' / ')[0]].filter((x) => x).join(' / ');
      },
      rumble: (strong, weak, ms) => gamepad.rumble(strong, weak, ms),
      ghostOn: () => effectiveOptions(settings, urlSettings).ghostCar,
      startsReach: () => raceStartsReach(effectiveOptions(settings, urlSettings)),
      trees: () => !!worldPkg?.treesStand,
      realistic: () => effectiveOptions(settings, urlSettings).realisticRaces,
      obstaclesStand: () => !!worldPkg?.obstaclesStand,
      // at once, before the vehicle is placed on the line: the race's physics and obstacles, and every building standing
      rulesChanged() {
        usePhysics(effectiveOptions(settings, urlSettings));
        removals?.syncPlay();
      },
      placeObstacles: (x, z) => worldPkg?.placeObstacles(x, z),
      route(a, b) {
        const g = nav?.roads;
        const from = g && roadUnder(g, a.x, a.z, a.yaw);
        const to = g && roadUnder(g, b.x, b.z);
        const route = g && from && to ? findRoute(g, from, to, 'car', b) : undefined;
        if (!g || !route) return undefined;
        const drawn = new DrawnRoute(g, route, worldPkg?.network);
        return { length: route.length, at: (s) => drawn.point(s).slice(0, 2) as [number, number], pts: route.pts };
      },
      onRun(e) {
        // the race's physics; the trunks stop the vehicle while the trees stand (the run's class)
        const physics: PhysicsOptions = { ...physicsOf(effectiveOptions(settings, urlSettings), true), treeCollisions: e.trees };
        if (e.type === 'ready' || e.type === 'go') {
          if (e.type === 'ready') showFinished(undefined);
          const ev: RaceStartedEvent = { raceId: e.race.id, race: e.race, vehicle: e.vehicle, trees: e.trees, realistic: e.realistic, start: e.start, counts: e.counts, stamp, physics, ...(e.fromGate !== undefined ? { fromGate: e.fromGate } : {}) };
          plugins.events.emit(e.type === 'ready' ? 'raceReady' : 'raceStarted', ev);
          return;
        }
        const ev: RaceFinishedEvent = { raceId: e.race.id, race: e.race, vehicle: e.vehicle, trees: e.trees, realistic: e.realistic, start: e.start, counts: e.counts, time: e.time, splits: e.splits, record: e.record, stamp, ...(e.build ? { build: e.build } : {}), physics, physicsModified: e.realistic || !e.trees };
        plugins.events.emit('raceFinished', ev);
        // told after the earlier runs are saved: the player may have left or started again meanwhile
        if (r.run?.run.state === 'finished') showFinished(ev);
      },
      beforeRun: (race, how) => plugins.beforeRun({ raceId: race.id, race, start: how === 'teleport' ? 'teleport' : 'normal' }),
      openBoard: (id) => void r.whole(id).then((race) => race && !disposed && openBoard({ id, name: r.current(id)?.name ?? '', race: structuredClone(race) })),
      promptExtra: (id) => pluginNodes('race.startPanel', (entry) => entry.render({ id, name: r.current(id)?.name ?? '', race: structuredClone(r.race(id)) })),
    });
    races = r;
    useVehicleLooks(effectiveOptions(settings, urlSettings));
    // the finished box goes with the run (aborted, left the car, a new run)
    r.subscribe(() => {
      if (r.racing) return;
      showFinished(undefined);
      // the go-kart comes back when its race with the car is over
      if (driving) useVehicleOptions(driving, effectiveOptions(settings, urlSettings));
    });
    const testDrive = (sel?: Selection) => {
      if (nav?.mapOpen) nav.toggleMap();
      if (r.editor) void r.start(r.editor.race, { ...testFrom(r.editor.race, sel), test: true });
    };
    if (worldPkg && features.removals) setupRemovals(worldPkg, r, store);
    designer = new Designer3d({
      races: r,
      parent: container,
      pose() {
        const d = driving?.active ? driving.vehicle : undefined;
        const p = d?.position ?? walker!.position;
        return { x: p.x, z: p.z, yaw: d ? d.yaw : desktop.yaw, viewYaw: rig.rotation.y, driving: !!d };
      },
      snap(x, z, yaw) {
        const hit = (driving?.world.roads ?? worldPkg?.network)?.nearest(x, z, 15, yaw);
        return hit && hit.distance <= hit.segment.half + 0.5 ? { x: hit.x, z: hit.z, yaw: hit.yaw } : undefined;
      },
      note: (text) => hud.setNote(text),
      keys: (id) => keys(id),
      testDrive,
      openMap: () => nav?.toggleMap(),
      ray(at) {
        if (!at) return { origin: camera.getWorldPosition(new Vector3()), dir: camera.getWorldDirection(new Vector3()) };
        const rect = renderer.domElement.getBoundingClientRect();
        const ray = new Raycaster();
        ray.setFromCamera(new Vector2(((at.x - rect.left) / rect.width) * 2 - 1, -((at.y - rect.top) / rect.height) * 2 + 1), camera);
        return { origin: ray.ray.origin, dir: ray.ray.direction };
      },
      groundAt,
      ...(removals ? { objects: removals } : {}),
    });
    raceMap = new RaceMap({
      roadEditor,
      races: r,
      roads: () => nav?.roads,
      linesAt: async (x, z) => (await worldPkg?.roadLinesAt(x, z)) ?? [],
      player: () => nav ? { ...navPlayer() } : { x: 0, z: 0, yaw: 0 },
      setDestination: (x, z, label) => nav?.setDestination(x, z, label, { named: label }, { aim: 'ground' }),
      startRace: (id) => void startRace(id),
      teleport: (x, z, label) => teleportTo(x, z, label, { aim: 'ground' }),
      design3d() {
        if (nav?.mapOpen) nav.toggleMap();
        if (!placingHouse()) void designer?.toggle(true);
      },
      testDrive,
      // without the removals feature the designer has no Remove object tool
      ...(removals ? { removeAt: (x: number, z: number, mpp: number) => removals?.mapClick(x, z, mpp), removalPanel: (toolOn: boolean) => removals?.designerPanel('map', toolOn) } : {}),
      closeMap: () => nav?.mapOpen && nav.toggleMap(),
      closeOthers: () => objectEditor?.close(),
      centre: (x, z) => nav?.mapScreen?.show(x, z, 4),
      fit: (box, opts) => nav?.mapScreen?.fit(box, opts),
      confirm: askConfirm,
      keys: (id) => keys(id),
      tabs: () => plugins.slots.get('races.tabs'),
      raceButtons: (race) =>
        plugins.slots.get('races.raceActions').flatMap((entry) =>
          (plugins.call('a races.raceActions entry', () => entry.buttons(structuredClone(race))) ?? []).map((b) => ({ ...b, onClick: () => void plugins.call(`the race button "${b.label}"`, () => b.onClick()) })),
        ),
      hasStats: () => plugins.slots.get('races.stats').length > 0,
      loadStats: (ids) => {
        const entry = plugins.slots.get('races.stats')[0];
        return entry ? entry.load(ids) : Promise.resolve({});
      },
      openBoard,
      hasBoards: () => plugins.slots.get('races.board').length > 0,
      board: (race) => {
        for (const entry of plugins.slots.get('races.board')) {
          const b = plugins.call('a races.board entry', () => entry.board(structuredClone(race)));
          if (b) return b;
        }
        return undefined;
      },
    });
    void r.load();
  }

  /** Removed buildings and trees: the records in the user store, the tool in both designers, the map markers and the settings list. */
  function setupRemovals(w: WorldStreamer, r: Races, store: UserStore): void {
    const book = new RemovalBook(store);
    const tool = new RemovalTool({
      book,
      world: w,
      races: r,
      scene,
      note: (text) => hud.setNote(text),
      keys: (id) => keys(id),
      async label(x, z) {
        // the address lookup of the world as it is now (it grows when a block joins)
        const address = addressTiles;
        if (!address) return '';
        // the address tiles load on demand: wait a little for them
        let tiles = address.near(x, z, 100);
        for (let i = 0; i < 15 && !tiles.length; i++) {
          await new Promise((res) => setTimeout(res, 100));
          tiles = address.near(x, z, 100);
        }
        return describeLocation(tiles, { x, z, driving: false, aboveGround: 0 }).text;
      },
      mapBuildingAt: (x, z) => nav?.mapScreen?.data.buildingAt(x, z),
      showRemoved: () => effectiveOptions(settings, urlSettings).showRemoved,
      removeTool: () => !!raceMap?.removing,
      roadTool: () => !!roadEditor?.open,
      teleport(x, z, label) {
        settingsPage.close();
        teleportTo(x, z, label);
      },
      showOnMap(x, z) {
        settingsPage.close();
        if (!nav) return;
        if (!nav.mapOpen) nav.toggleMap();
        nav.mapScreen?.show(x, z, 1.5);
      },
      changed() {
        designer?.render();
        raceMap?.render();
      },
    });
    removals = tool;
    removedTab.replaceChildren(tool.list);
    void book.load().catch((err: unknown) => {
      console.error('[removals] could not load', err);
      hud.setNote(t('game.removed.loadFailed', { message: err instanceof Error ? err.message : String(err) }));
    });
  }

  function navPlayer(): { x: number; z: number; yaw: number } {
    const d = driving?.active ? driving.vehicle : undefined;
    const p = d?.position ?? walker!.position;
    return { x: p.x, z: p.z, yaw: d ? d.yaw : desktop.yaw };
  }

  // ---------------------------------------------------------------- actions

  function currentLevelIndex(): number {
    if (!walker || !plan) return 0;
    const y = walker.position.y - placement.y + 0.3;
    let best = 0;
    floors.forEach((f, i) => {
      const elev = plan!.levels.find((l) => l.id === f.level)?.elevation ?? 0;
      const bestElev = plan!.levels.find((l) => l.id === floors[best]!.level)?.elevation ?? 0;
      if (elev <= y && elev >= bestElev) best = i;
    });
    return best;
  }

  function teleport(x: number, y: number, z: number, yaw?: number): void {
    if (!walker) return;
    ride = undefined;
    if (walker.fly) walker.position.set(x, y, z);
    else walker.teleport(x, y, z);
    if (yaw !== undefined) {
      desktop.yaw = yaw;
      desktop.pitch = 0;
      rig.rotation.y = yaw;
    }
    rig.position.copy(walker.position);
    xrRecentre = true;
  }

  function setLevel(i: number): void {
    const s = spawns[i];
    if (!s) return;
    autopilot = undefined;
    // over the map, jumping to a level means landing in the house
    if (scenery && walker) walker.fly = false;
    teleport(s.x, s.y, s.z, s.yaw);
    hud.setNote(t('game.level', { name: floors[i]!.name }));
  }

  /** Walks the walker along `points` with normal collision; resolves with whether it arrived. */
  function walk(points: Vec2[], speed = 1.2, maxSeconds = 60): Promise<boolean> {
    autopilot?.resolve(false);
    return new Promise((resolve) => {
      autopilot = { path: new PathFollower(points, speed), resolve, until: performance.now() + maxSeconds * 1000 };
    });
  }

  /** Walks the stair that starts (or, going down, ends) on the current level. */
  function walkStairs(): Promise<boolean> {
    if (!plan) return Promise.resolve(false);
    const level = floors[currentLevelIndex()]!.level;
    const up = (plan.stairs ?? []).find((s) => s.fromLevel === level);
    const down = (plan.stairs ?? []).find((s) => s.toLevel === level);
    const stair = up ?? down;
    if (!stair) {
      hud.setNote(t('game.stairs.none', { level }));
      return Promise.resolve(false);
    }
    const path = stairPath(stair).map(([x, z]): Vec2 => {
      const p = toWorld(placement, x, 0, z);
      return [p.x, p.z];
    });
    if (!up) path.reverse();
    hud.setNote(t(up ? 'game.stairs.up' : 'game.stairs.down', { id: stair.id }));
    return walk([[walker!.position.x, walker!.position.z], ...path]).then((ok) => {
      const p = walker!.position;
      hud.setNote(t(ok ? 'game.stairs.arrived' : 'game.stairs.stuck', { x: p.x.toFixed(2), y: p.y.toFixed(2), z: p.z.toFixed(2) }));
      return ok;
    });
  }

  const formatSummary = (s: FrameSummary): string =>
    t('game.stats.summary', { seconds: s.seconds.toFixed(1), count: s.frames, fps: s.avgFps.toFixed(1), ms: s.avgFrameMs.toFixed(1), low: s.low1Fps.toFixed(1), p99: s.p99FrameMs.toFixed(1), max: s.maxFrameMs.toFixed(1) });

  function measure(ms = MEASURE_MS): Promise<FrameSummary> {
    return new Promise((resolve, reject) => {
      if (disposed) return reject(new Error('the game was disposed'));
      // the frames stop with `dispose`: the measurement ends there too
      signal.addEventListener('abort', () => reject(new Error('the game was disposed')), { once: true });
      hud.setNote(t('game.measure.start', { seconds: ms / 1000 }));
      measurement = new Measurement(ms, (s) => {
        lastSummary = s;
        const presenting = renderer.xr.isPresenting;
        const text = t(presenting ? 'game.measure.vr' : 'game.measure.desktop', { summary: formatSummary(s), calls: lastRender.calls, triangles: lastRender.triangles });
        console.info(`[viewer] frame-rate measurement: ${text}`, { ...s, ...lastRender, presenting });
        hud.setNote(text);
        measurement = undefined;
        resolve(s);
      });
    });
  }

  function onAction(a: Action, source?: 'pad'): void {
    if (a === 'settings') return settingsPage.toggle();
    if (!walker) return;
    if (a === 'record') return toggleRecording();
    // the benchmark moves the camera: the settings page stops it
    if (bench.running) return;
    if (a === 'map') {
      if (renderer.xr.isPresenting) return hud.setNote(t('game.map.desktopOnly'));
      return nav ? nav.toggleMap() : hud.setNote(t('game.map.none'));
    }
    if (driving?.active && (a === 'fly' || a === 'jump' || a === 'crouch' || a === 'stairs' || a.startsWith('level-'))) {
      // Space is the handbrake while driving; moving the walker waits until one is out of the car
      if (a !== 'jump') hud.setNote(t('game.leaveCar', { keys: keys('drive') }));
      return;
    }
    if (trainAction(a)) return;
    if (a.startsWith('level-') && /\d$/.test(a)) return setLevel(Number(a.slice('level-'.length)));
    if (a.startsWith('design-')) {
      designer?.action(a as ActionId);
      return;
    }
    if (a.startsWith('place-')) {
      (objectPlacer ?? housePlacer)?.action(a as ActionId);
      return;
    }
    switch (a) {
      case 'drive':
        // the pad's Y at a race start: the start panel's action (start; on foot: get in and start); elsewhere, and V, as before
        if (source === 'pad' && races && !races.racing && ['start', 'get-in-start', 'close-editor-start', 'save-start'].includes(races.prompt?.action?.id ?? '')) void races.act();
        else void toggleDriving();
        break;
      case 'race-start':
        if (races?.racing) hud.setNote(t('game.race.on'));
        else if (!races?.prompt) hud.setNote(t('game.race.noStart'));
        else if (!races.prompt.action) hud.setNote(races.prompt.reason);
        else void races.act();
        break;
      case 'map-teleport': {
        // outside the map: to the destination chosen on it
        const d = nav?.state.destination;
        if (d) teleportTo(d.x, d.z, d.label, d.arrival);
        else hud.setNote(t('game.teleport.howTo', { keys: keys('map') }));
        break;
      }
      case 'race-driver':
        if (!players) break;
        if (races?.racing) hud.setNote(t('game.race.on'));
        else if (!races?.prompt) hud.setNote(t('game.race.noStart'));
        else
          void players.next().then(
            (p) => hud.setNote(t('races.players.nowDriving', { name: p.name })),
            (err: unknown) => hud.setNote(t('races.players.failed', { error: err instanceof Error ? err.message : String(err) })),
          );
        break;
      case 'race-abort':
        if (races?.racing) askConfirm(t(races.run?.counts ? 'game.race.abortRace' : 'game.race.abortTest'), () => races?.racing && races.abort());
        else races?.abort();
        break;
      case 'design':
        if (!placingHouse()) void designer?.toggle();
        break;
      case 'vehicle':
        switchVehicle();
        break;
      case 'drive-view':
        if (!driving?.active) break;
        driving.view = driving.view === 'chase' ? 'hood' : 'chase';
        desktop.yaw = desktop.pitch = 0;
        break;
      case 'drive-reset':
        if (!driving?.active) break;
        hud.setNote(driving.reset() ? t('game.drive.reset') : t('game.drive.noReset'));
        break;
      case 'drive-run':
        // restarts a race; driving around, the key does nothing
        if (driving?.active && races?.racing) races.restart();
        break;
      case 'fly':
        walker.fly = !walker.fly;
        hud.setNote(walker.fly ? t('game.fly.on') : t('game.fly.off'));
        break;
      case 'roof':
        if (roof) roof.visible = !roof.visible;
        break;
      case 'colours':
        colourMode = colourMode === 'kind' ? 'finish' : 'kind';
        if (house) setColourMode(house, colourMode);
        hud.setNote(colourMode === 'kind' ? t('game.colours.kind') : t('game.colours.finish'));
        break;
      case 'roads':
        if (!scenery) break;
        showRoads = !showRoads;
        scenery.roads.visible = showRoads;
        hud.setNote(scenery.hasRoads ? (showRoads ? t('game.roads.on') : t('game.roads.off')) : t('game.roads.none'));
        break;
      case 'buildings':
        if (!scenery) break;
        if (!scenery.hasBuildingColours) {
          hud.setNote(t('game.buildings.noColours'));
          break;
        }
        buildingStyle = scenery.setBuildingStyle(nextBuildingStyle(buildingStyle, scenery.hasFacades));
        hud.setNote(
          buildingStyle === 'facades'
            ? worldPkg && worldPkg.facadeTiles === 0 && worldPkg.buildings > 0
              ? t('game.buildings.facadesRoofs')
              : t('game.buildings.facades')
            : buildingStyle === 'coloured'
              ? t('game.buildings.coloured')
              : t('game.buildings.plain'),
        );
        {
          const next = { ...settings, options: { ...settings.options, buildingLook: BUILDING_LOOKS.indexOf(buildingStyle) } };
          applySettings(next);
        }
        break;
      case 'ground':
        toggleGround();
        break;
      case 'measure':
        if (!measurement) void measure();
        break;
      case 'stats':
        toggleOption('showStats', 'game.toggle.stats');
        break;
      case 'coords':
        toggleOption('showCoords', 'game.toggle.coords');
        break;
      case 'address':
        toggleOption('showAddress', locationHud.hasAddresses ? 'game.toggle.address' : features.addresses ? 'game.toggle.addressNoLayer' : 'game.toggle.addressOff');
        break;
      case 'tree-collisions':
        toggleOption('treeCollisions', worldPkg?.look === 'game' ? 'game.toggle.trees' : 'game.toggle.treesNotShown');
        break;
      case 'fly-faster':
      case 'fly-slower':
        stepFlying(a === 'fly-faster' ? 1 : -1);
        break;
      case 'quality':
        if (renderer.xr.isPresenting) break;
        graphics.setQuality(nextQuality(graphics.quality));
        hud.setNote(t(`game.quality.note.${graphics.quality}`));
        // remembered in the settings, like the ground look (not while the address sets it for the visit)
        if ('quality' in urlSettings) break;
        storedQuality = QUALITIES.indexOf(graphics.quality);
        applySettings({ ...settings, options: { ...settings.options, quality: storedQuality } });
        break;
      case 'help':
        stepHelp();
        break;
      case 'hud':
        hud.panel.visible = !hud.panel.visible;
        break;
      case 'level-up':
        setLevel((currentLevelIndex() + 1) % floors.length);
        break;
      case 'level-down':
        setLevel((currentLevelIndex() - 1 + floors.length) % floors.length);
        break;
      case 'stairs':
        void walkStairs();
        break;
      case 'crouch':
        if (!walker.fly) {
          const changed = walker.toggleCrouch();
          hud.setNote(changed ? (walker.crouched ? t('game.crouch.on') : t('game.crouch.off')) : t('game.crouch.tooLow'));
        }
        break;
      case 'jump':
        if (walker.fly) break;
        walker.jump();
        break;
    }
  }

  renderer.xr.addEventListener('sessionstart', () => {
    graphics.setXr(true);
    if (driving?.active) leaveCar();
    ride = undefined;
    xrRecentre = true;
    hud.panel.visible = true;
    helpEl.hidden = true;
  });
  renderer.xr.addEventListener('sessionend', () => {
    graphics.setXr(false);
    // after three.js restored the size from before the session: the resolution chosen since
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(window.innerWidth, window.innerHeight);
    hud.panel.visible = false;
    camera.position.set(0, EYE_HEIGHT, 0);
    camera.quaternion.identity();
    rig.rotation.set(0, desktop.yaw, 0);
    if (walker) rig.position.copy(walker.position);
  });

  // ---------------------------------------------------------------- driving

  /** Loads the road centrelines and makes the driving mode, or says why it cannot. */
  async function makeDriving(): Promise<Driving | string> {
    if (!scenery) return t('game.drive.needsMap');
    const dr = await scenery.driveRoads();
    if (typeof dr === 'string') return dr;
    // a world package: wait for the road tiles around the player
    if (dr.around && walker) {
      hud.setNote(t('game.drive.loadingRoads'));
      await dr.around(walker.position.x, walker.position.z);
    }
    const d = new Driving(
      {
        roads: dr.roads,
        terrainHeightAt: scenery.terrainHeightAt,
        ...(dr.barriers ? { barriers: dr.barriers } : {}),
        ...(dr.collarRoofAt ? { collarRoofAt: dr.collarRoofAt } : {}),
        // buildings, the house and tree trunks stop the car; the terrain is its ground, not a wall;
        // a race's ramps are the car's ground and walls through the race (races.ts `attach`), not this mesh
        obstacles: world.subset((name) => name === 'house' || name.startsWith('buildings/') || name === 'trees' || name === 'street' || name === 'tunnels' || name === 'trains'),
        cameraObstacles: world.subset((name) => name === 'house' || name.startsWith('buildings/') || name === 'tunnels'),
      },
    );
    graphics.adopt(d.model.root, { lamps: 'vehicle' });
    graphics.adopt(d.bikeModel.root, { lamps: 'vehicle' });
    graphics.adopt(d.kartModel.root, { lamps: 'vehicle' });
    scene.add(d.model.root, d.bikeModel.root, d.kartModel.root);
    d.bike.onCrash = (cause) => {
      hud.setNote(t(`game.crash.${cause}`));
      gamepad.rumble(1, 0.8, 450);
    };
    for (const v of [d.car, d.kart])
      v.onCrash = () => {
        hud.setNote(t(`game.crash.${v.kind}Fast`));
        gamepad.rumble(1, 0.8, 450);
      };
    races?.attach(d);
    return d;
  }

  /** Gets in or out; `back`: in, where the vehicle stood on an earlier visit. */
  async function toggleDriving(back?: { x: number; y: number; z: number; yaw: number }): Promise<void> {
    if (!walker) return;
    if (renderer.xr.isPresenting) return; // desktop only
    if (driving?.active) return leaveCar();
    if (placingHouse()) return;
    ride = undefined;
    autopilot?.resolve(false);
    autopilot = undefined;
    drivingLoad ??= makeDriving().catch((err: unknown) => {
      drivingLoad = undefined;
      return t('game.drive.roadsFailed', { message: err instanceof Error ? err.message : String(err) });
    });
    const d = await drivingLoad;
    if (disposed) return;
    if (typeof d === 'string') {
      // not kept: the roads may come later (a neighbouring block joins)
      drivingLoad = undefined;
      hud.setNote(d);
      return;
    }
    // someone who got on a train meanwhile stays there
    if (ride) return;
    driving = d;
    usePhysics(effectiveOptions(settings, urlSettings));
    useVehicleLooks(effectiveOptions(settings, urlSettings));
    useVehicleOptions(d, effectiveOptions(settings, urlSettings));
    const msg = d.enter(walker, desktop.yaw, back);
    if (msg) {
      hud.setNote(msg);
      return;
    }
    // while driving, the mouse look turns the camera around the car
    desktop.yaw = desktop.pitch = 0;
    driveHud.visible = true;
    if (touch.inUse) {
      if (!tellVehicleProblem(d.kind, effectiveOptions(settings, urlSettings))) showHint(t('game.touch.hint.drive'));
      return;
    }
    const b = settings.bindings;
    const hint = (id: ActionId, text: EngineKey) => {
      const k = gamepad.active ? padText(b, id, true) : boundKeys(id);
      return k ? t(text, { keys: k }) : '';
    };
    const bike = d.kind === 'bike';
    const list = [
      hint('throttle', 'game.drive.hint.throttle'),
      hint('steer', 'game.drive.hint.steer'),
      bike ? (gamepad.active ? t('game.drive.hint.leanPad') : hint('lean', 'game.drive.hint.lean')) : '',
      hint('handbrake', bike ? 'game.drive.hint.rearBrake' : 'game.drive.hint.handbrake'),
      hint('drive-view', 'game.drive.hint.camera'),
      hint('vehicle', bike ? 'game.drive.hint.toKart' : d.kind === 'kart' ? 'game.drive.hint.toCar' : 'game.drive.hint.toBike'),
      hint('drive-reset', 'game.drive.hint.reset'),
      hint('drive', 'game.drive.hint.exit'),
    ]
      .filter(Boolean)
      .join(', ');
    if (!tellVehicleProblem(d.kind, effectiveOptions(settings, urlSettings))) showHint(t(`game.drive.hint.${d.kind}`, { list }));
  }

  function leaveCar(): void {
    if (!driving || !walker) return;
    // the run ends first: the walker is put clear of the free drive's obstacles, not of the race's
    if (races?.racing) races.abort(t('races.run.leftCar'));
    const yaw = driving.exit(walker);
    driveHud.visible = false;
    desktop.yaw = yaw;
    desktop.pitch = 0;
    rig.position.copy(walker.position);
    rig.rotation.y = yaw;
    camera.rotation.set(0, 0, 0);
    showHint(touch.inUse ? t('game.touch.hint.foot') : t('game.hint.onFoot', { fly: keys('fly'), drive: keys('drive') }));
  }

  /** A frame of driving: the vehicle (unless `hold`: it waits for the map data under it, `waitForData`), then the camera, which follows it either way (the streaming loads around the camera). */
  function updateDriving(dt: number, now: number, hold = false): void {
    const d = driving!;
    const k = desktop;
    const pad = padIntent;
    const bike = d.kind === 'bike';
    if (!hold) {
      // keyboard and pad add up; the pad's triggers and stick stay analogue
      const throttle = Math.max(-1, Math.min(1, k.value('throttle') + pad.throttle));
      const steer = Math.max(-1, Math.min(1, k.value('steer') + pad.steer));
      // the motorbike: the lean keys ramp (a held key gives a controllable wheelie), the pad's right stick up / down is analogue
      keyLean = rampLean(keyLean, bike ? Math.max(-1, Math.min(1, k.value('lean'))) : 0, dt);
      const lean = Math.max(-1, Math.min(1, keyLean + (bike ? pad.lean : 0)));
      soundInput = { throttle, steer, handbrake: k.held('handbrake') || pad.handbrake, lean };
      d.update(dt, soundInput, walker);
      // a knock on the pad when the car runs into something at more than a crawl, as hard as the speed before the hit
      const hit = d.vehicle.hit;
      if (hit && !carWasHit && carSpeed > 1.5) gamepad.rumble(Math.min(1, 0.2 + carSpeed / 15), 0.5, 220);
      carWasHit = hit;
      carSpeed = Math.abs(d.vehicle.speed);
    }
    // the right stick looks around the car (on the motorbike its up / down leans instead)
    const lookY = bike ? 0 : pad.look.y;
    k.yaw -= pad.look.x * PAD_TURN * dt;
    k.pitch = Math.max(-1.5, Math.min(1.5, k.pitch + lookY * PAD_PITCH * dt));
    // the camera swings back behind the car once the mouse and the stick are let go (in a jump it stays where it was looking until the landing)
    if (!k.dragging && !pad.look.x && !lookY && d.vehicle.grounded) {
      const back = Math.exp(-2 * dt);
      k.yaw = Math.atan2(Math.sin(k.yaw), Math.cos(k.yaw)) * back;
      k.pitch *= back;
    }
    const pose = d.camera(dt, k.yaw, k.pitch);
    camera.position.y = EYE_HEIGHT;
    rig.position.set(pose.x, pose.y - EYE_HEIGHT, pose.z);
    rig.rotation.y = pose.yaw;
    camera.rotation.set(pose.pitch, 0, -(pose.roll ?? 0));
    driveHud.route = nav?.minimapRoute;
    driveHud.race = races?.hud();
    driveHud.update(d, now, camera);
    wheelieMeter.update(bike ? d.bike : undefined);
  }

  // ---------------------------------------------------------------- trains

  /** What a key does at the end of a waiting train, and with a train; true when it was for the train. */
  function trainAction(a: Action): boolean {
    const trains = worldPkg?.trains;
    if (!trains || !walker || driving?.active || renderer.xr.isPresenting) return false;
    if (!ride) {
      const cab = a === 'drive' && !walker.fly && !races?.racing ? trains.cabAt(walker.position) : undefined;
      if (!cab) return false;
      if (!trains.start(cab.train, cab.dir)) hud.setNote(t('game.train.lineEnds'));
      else {
        autopilot?.resolve(false);
        autopilot = undefined;
        ride = new TrainRide(cab.train, (x, z) => worldPkg?.terrainHeightAt(x, z));
        desktop.yaw = desktop.pitch = 0;
        // no button on the screen stops the train; the one that gets off shows
        if (touch.inUse) hud.setNote('');
        else hud.setNote(t('game.train.riding', { stop: keys('jump'), leave: keys('drive') }));
      }
      return true;
    }
    if (a === 'jump') {
      const { train } = ride;
      if (train.moving) {
        trains.stop(train);
        hud.setNote(t('game.train.stops'));
      } else hud.setNote(trains.goOn(train) ? t('game.train.goesOn') : t('game.train.lineEnds'));
      return true;
    }
    if (a === 'drive') {
      const door = ride.door();
      if (!door) hud.setNote(t('game.train.noExit'));
      else {
        teleport(door.x, door.y + 0.1, door.z, door.yaw);
        atTrain = true;
      }
      return true;
    }
    // the feet and the levels of the house wait until one is off the train
    return a === 'fly' || a === 'crouch' || a === 'stairs' || a.startsWith('level-') || a.startsWith('design');
  }

  /** The trains of a frame, before the camera that may follow one. */
  function updateTrains(dt: number): void {
    const trains = worldPkg?.trains;
    if (!trains || !walker) return;
    trainTime += dt;
    trains.update(trainTime, camera.getWorldPosition(camPos), driving?.active ? driving.vehicle.position : walker.position);
    if (ride || driving?.active || walker.fly || races?.racing) return;
    const at = !!trains.cabAt(walker.position);
    if (at && !atTrain) hud.setNote(t('game.train.start', { keys: keys('drive') }));
    atTrain = at;
  }

  /** A frame with a train: the camera follows it, and the world loads around it. */
  function updateRide(r: TrainRide, dt: number): void {
    const pad = padIntent;
    desktop.yaw -= desktop.value('turn') * TURN_SPEED * dt + pad.look.x * PAD_TURN * dt;
    desktop.pitch = Math.max(-1.1, Math.min(0.2, desktop.pitch + desktop.value('look') * TURN_SPEED * 0.6 * dt + pad.look.y * PAD_PITCH * dt));
    const pose = r.camera(dt, desktop.yaw, desktop.pitch);
    walker!.position.set(pose.x, pose.y - EYE_HEIGHT, pose.z);
    walker!.velocityY = 0;
    rig.position.copy(walker!.position);
    rig.rotation.y = pose.yaw;
    camera.position.y = EYE_HEIGHT;
    camera.rotation.set(pose.pitch, 0, 0);
  }

  // ---------------------------------------------------------------- benchmark

  /** Whether the walker flew before a benchmark run. */
  let flewBefore = false;
  const bench = new Benchmark({
    async routeData() {
      if (!worldPkg) return undefined;
      await nav?.load().catch((err: unknown) => console.warn('[viewer] benchmark: the road graph could not be loaded', err));
      return { manifest: worldPkg.manifest, graph: nav?.roads };
    },
    blocked: () => (!walker ? t('game.bench.notReady') : races?.racing ? t('game.bench.racing') : undefined),
    begin() {
      if (driving?.active) leaveCar();
      ride = undefined;
      autopilot?.resolve(false);
      autopilot = undefined;
      if (nav?.mapOpen) nav.toggleMap();
      settingsPage.close();
      flewBefore = !!walker?.fly;
      if (walker) walker.fly = true;
      settingsPage.refresh();
    },
    end() {
      if (walker) walker.fly = flewBefore;
      settingsPage.refresh();
    },
    settle: (ms) => worldPkg?.settled(ms) ?? Promise.resolve(),
    counts() {
      const i = worldPkg?.info();
      return i && { tiles: i.terrain.reduce((a, b) => a + b, 0) + i.imagery + i.buildings + i.far + i.roads + i.lines + i.ground, loading: i.loading, gpuMB: i.gpuMB };
    },
    header() {
      const gl = renderer.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      const m = worldPkg?.manifest;
      const stamp = packageStamp(m as Parameters<typeof packageStamp>[0]);
      return {
        gpu,
        software: /swiftshader|llvmpipe|softpipe|software/i.test(gpu),
        gpuTimer: bench.gpuTimer.available,
        browser: navigator.userAgent,
        window: { width: window.innerWidth, height: window.innerHeight },
        pixelRatio: renderer.getPixelRatio(),
        devicePixelRatio: window.devicePixelRatio,
        quality: graphics.quality,
        settings: { ...effectiveOptions(settings, urlSettings), buildingStyle, groundShown: worldPkg?.look ?? null },
        map: { revision: m ? mapRevision(JSON.stringify([m.raceBuild ?? null, m.totals, stamp.data])) : 'none', blocks: m?.raceBuild?.length ?? (m ? 1 : 0), data: stamp.data },
        game: ENGINE_API_VERSION,
      };
    },
    sweep: sweepItem,
    stamp: () => packageStamp(worldPkg?.manifest as Parameters<typeof packageStamp>[0]),
    finished(report, where) {
      hud.setNote(t(where === 'saved' ? 'game.bench.saved' : 'game.bench.downloaded', { id: report.id }));
      plugins.events.emit('benchmarkFinished', { report });
      void refreshRoutes();
    },
    progress: (step, count) => hud.setNote(t('game.bench.step', { step, count })),
    store: userStore,
    gl: renderer.getContext() as WebGL2RenderingContext,
  });

  /** A short id of a map's build, the same for the same map (FNV-1a of `text`, 8 hex digits). */
  function mapRevision(text: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  /** Switches a kind of object off for a step of the sweep, or back as the settings say; false where it cannot be. */
  function sweepItem(item: SweepItem, off: boolean): boolean {
    if (off) sweptOff.add(item);
    else sweptOff.delete(item);
    const done = switchSweepItem(item, off);
    // an item that cannot be switched here is not off (usePhysics reads sweptOff later)
    if (!done) sweptOff.delete(item);
    return done;
  }

  function switchSweepItem(item: SweepItem, off: boolean): boolean {
    const o = effectiveOptions(settings, urlSettings);
    switch (item) {
      case 'trees':
        if (!worldPkg?.treesStand && off) return false;
        if (worldPkg) worldPkg.showTrees = !off && o.trees;
        return true;
      case 'grass':
        if (!worldPkg || worldPkg.look !== 'game' || (off && o.grassDetail === DETAIL_OFF)) return false;
        worldPkg.grassDetail = off ? DETAIL_OFF : o.grassDetail;
        return true;
      case 'lampsAndCars':
      case 'streetObjects':
        if (!worldPkg?.obstaclesStand) return false;
        usePhysics(o);
        return true;
      case 'farBuildings':
        if (!worldPkg || (off && !o.farBuildings)) return false;
        worldPkg.farBuildings = !off && o.farBuildings;
        return true;
      case 'facades':
        if (!scenery?.hasFacades || buildingStyle !== 'facades') return false;
        scenery.setBuildingStyle(off ? 'coloured' : buildingStyle);
        return true;
      case 'shadows':
        if (off && (!o.shadows || !QUALITY_SETTINGS[graphics.quality].shadows)) return false;
        graphics.setShadows(!off && o.shadows);
        return true;
      case 'haze':
        if (off && (!o.sky || !QUALITY_SETTINGS[graphics.quality].atmosphere)) return false;
        graphics.setSky(!off && o.sky);
        return true;
      case 'halfResolution':
        sweepScale = off ? 0.5 : 1;
        renderer.setPixelRatio(pixelRatio());
        renderer.setSize(window.innerWidth, window.innerHeight);
        return true;
      case 'antialias':
        // a context attribute: only a new start of the game changes it (tools/benchmark measures it so)
        return false;
    }
  }

  /** The ids of the routes recorded while playing (for the settings page). */
  let routeIds: string[] = [];
  async function refreshRoutes(): Promise<void> {
    if (!userStore) return;
    try {
      routeIds = (await userStore.list('routes')).map((e) => e.id).reverse();
    } catch {
      routeIds = [];
    }
    if (!disposed) settingsPage.refresh();
  }

  /** Starts a run from the page or the URL: its end, or why it stopped, is told in a note. */
  function startBenchmark(opts: BenchmarkOptions = {}): Promise<BenchmarkReport> {
    const run = ready.then(() => bench.run(opts));
    run.catch((err: unknown) => {
      console.warn('[viewer] benchmark', err);
      if (!disposed) hud.setNote(t('game.bench.failed', { reason: err instanceof Error ? err.message : String(err) }));
    });
    return run;
  }

  /** The record action: starts a recording while playing, or stops it and saves the report and the route. */
  function toggleRecording(): void {
    if (bench.running) return;
    const starting = !bench.recording;
    void bench.toggleRecording().catch((err: unknown) => hud.setNote(t('game.bench.failed', { reason: err instanceof Error ? err.message : String(err) })));
    if (starting) hud.setNote(boundKeys('record') ? t('game.record.onKeys', { keys: boundKeys('record') }) : t('game.record.on'));
  }

  /** Puts the camera where an automated benchmark run has it. */
  function placeBenchCamera(p: { x: number; y: number; z: number; yaw: number; pitch: number; roll?: number }): void {
    const w = walker!;
    w.position.set(p.x, p.y - EYE_HEIGHT, p.z);
    w.velocityY = 0;
    rig.position.copy(w.position);
    rig.rotation.y = desktop.yaw = p.yaw;
    desktop.pitch = p.pitch;
    camera.position.y = EYE_HEIGHT;
    camera.rotation.set(p.pitch, 0, -(p.roll ?? 0));
    const near = bench.mode === 'drive' ? 0.2 : 0.5;
    if (camera.near !== near) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }

  /** How the player moves now (for the recorder). */
  const playMode = (): PlayMode => bench.mode ?? (races?.racing ? 'race' : driving?.active ? 'drive' : ride ? 'train' : walker?.fly ? 'fly' : 'walk');

  // ---------------------------------------------------------------- per frame

  const head = new Vector3();
  const look = new Vector3();

  function autopilotWish(dt: number): Vec2 | undefined {
    if (!autopilot || !walker) return undefined;
    const wish = autopilot.path.wish(walker.position, dt);
    if (autopilot.path.done || performance.now() > autopilot.until) {
      autopilot.resolve(autopilot.path.done);
      autopilot = undefined;
      return [0, 0];
    }
    if (!renderer.xr.isPresenting && Math.hypot(wish[0], wish[1]) > 1e-6) {
      desktop.yaw = Math.atan2(-wish[0], -wish[1]);
      desktop.pitch = 0;
    }
    return wish;
  }

  function updateDesktop(dt: number): void {
    const w = walker!;
    rig.rotation.y = desktop.yaw;
    camera.rotation.set(desktop.pitch, 0, 0);
    let wish = autopilotWish(dt);
    let dy = 0;
    if (!wish) {
      // A/D and the left/right arrows turn; Q/E step sideways (default keys, see bindings.ts).
      const pad = padIntent;
      const turn = desktop.value('turn');
      desktop.yaw -= Math.sign(turn) * TURN_SPEED * dt + pad.look.x * PAD_TURN * dt;
      rig.rotation.y = desktop.yaw;
      // I/K look up and down from the keyboard; the right stick too.
      desktop.tilt(desktop.value('look') * TURN_SPEED * 0.6 * dt + pad.look.y * PAD_PITCH * dt);
      camera.rotation.set(desktop.pitch, 0, 0);
      // keys give full steps, the left stick analogue ones; together at most a full step
      let fwd = Math.sign(desktop.value('forward'));
      let side = desktop.value('strafe');
      const keyLen = Math.hypot(fwd, side) || 1;
      fwd = fwd / keyLen + pad.move.y;
      side = side / keyLen + pad.move.x;
      const len = Math.max(1, Math.hypot(fwd, side));
      fwd /= len;
      side /= len;
      const shift = desktop.held('run') || pad.fast;
      const speed = w.fly ? Math.min(flySpeed * (shift ? FAST_FLY : 1), Math.max(flySpeed, FLY_SPEED_MAX / 3.6)) : shift ? RUN_SPEED : WALK_SPEED;
      const s = Math.sin(desktop.yaw);
      const c = Math.cos(desktop.yaw);
      // forward = (-sin, -cos), right = (cos, -sin)
      wish = [(-s * fwd + c * side) * speed * dt, (-c * fwd - s * side) * speed * dt];
      if (w.fly) {
        // Flying follows the view: looking up or down while moving forward climbs or descends.
        const climb = fwd * Math.sin(desktop.pitch) + desktop.value('climb') + pad.climb;
        dy = climb * speed * dt;
      }
    }
    w.step(dt, wish[0], wish[1], dy);
    camera.position.y = w.fly ? EYE_HEIGHT : w.eyeHeight;
    rig.position.copy(w.position);
  }

  function updateXr(dt: number): void {
    const w = walker!;
    const session = renderer.xr.getSession();
    if (!session) return;
    xrInput.update(session, inputHold.held);
    camera.getWorldPosition(head);
    if (xrRecentre) {
      // Put the head (not the play-area centre) on the walker.
      rig.position.x += w.position.x - head.x;
      rig.position.z += w.position.z - head.z;
      rig.position.y = w.position.y;
      xrRecentre = false;
      return;
    }
    camera.getWorldDirection(look);
    look.y = 0;
    if (look.lengthSq() < 1e-6) look.set(0, 0, -1);
    look.normalize();
    const speed = (w.fly ? flySpeed : VR_SPEED) * dt;
    const stick = xrInput.move;
    let wish = autopilotWish(dt) ?? [(look.x * -stick.y + -look.z * stick.x) * speed, (look.z * -stick.y + look.x * stick.x) * speed];
    // Physical steps in the room move the walker too, so walls stop them as well.
    wish = [wish[0] + head.x - w.position.x, wish[1] + head.z - w.position.z];
    w.options.height = Math.min(2.1, Math.max(1.0, camera.position.y + 0.1));
    w.step(dt, wish[0], wish[1]);
    rig.position.x += w.position.x - head.x;
    rig.position.z += w.position.z - head.z;
    rig.position.y = w.position.y;

    const turn = snap.update(xrInput.turn);
    if (turn !== 0) {
      // Rotate the rig about the head, so the view turns in place.
      const ox = rig.position.x - w.position.x;
      const oz = rig.position.z - w.position.z;
      const c = Math.cos(turn);
      const s = Math.sin(turn);
      rig.position.x = w.position.x + ox * c + oz * s;
      rig.position.z = w.position.z - ox * s + oz * c;
      rig.rotation.y += turn;
    }
  }

  /** Name of the house level one is on; over the map only near the house. */
  function levelLabel(p: Vector3): string {
    if (scenery && Math.hypot(p.x - placement.x, p.z - placement.z) > 40) return '';
    return floors[currentLevelIndex()]?.name ?? '';
  }

  /** When the mouse last moved: the cursor hides after a while with the pad in use or while driving, and comes back when the mouse moves. */
  let mouseMovedAt = performance.now();
  const CURSOR_IDLE_MS = 1500;
  window.addEventListener('mousemove', () => {
    mouseMovedAt = performance.now();
    container.classList.remove('cursor-idle');
  }, { signal });

  function hideIdleCursor(): void {
    const idle = performance.now() - mouseMovedAt > CURSOR_IDLE_MS && (gamepad.active || !!driving?.active);
    container.classList.toggle('cursor-idle', idle);
  }

  /** Reads the gamepad for this frame; says on the overlay when one becomes active or goes away. */
  function pollGamepad(held: boolean): void {
    const mode: PadMode = driving?.active ? 'drive' : walker?.fly ? 'fly' : 'walk';
    desktop.mode = mode;
    desktop.layer = designer?.on ? 'design' : placing() ? 'place' : undefined;
    const covered = held || menu.isOpen || settingsPage.isOpen || confirmDialog.isOpen || boardDialog.isOpen || !!playersDialog?.isOpen || !!nav?.mapOpen;
    const change = gamepad.poll(mode, covered, desktop.layer);
    const run = races?.run?.run;
    touch.update(
      // an editor in the 3D view and the benchmark have no controls on a touch screen
      covered || desktop.layer || bench.running
        ? undefined
        : { mode: ride ? 'ride' : mode, bike: (driving?.active ? driving.kind : chosenVehicle(effectiveOptions(settings, urlSettings))) === 'bike', roads: !!scenery?.hasRoads, map: !!nav, racing: !!run && run.state !== 'finished', finished: run?.state === 'finished' },
      gamepad.active && !!gamepad.raw?.buttons.some((b) => b.pressed),
    );
    padIntent = addTouch(gamepad.intent, touch.intent);
    hideIdleCursor();
    if (change.activated) {
      container.classList.add('gamepad');
      const help = padText(settings.bindings, 'help', true);
      const name = gamepad.name.replace(/\s*\(.*$/, '') || t('game.pad.fallbackName');
      const settingsButton = padText(settings.bindings, 'settings', true);
      if (settings.options.notes > 0) hud.setNote(t('game.pad.active', { name }));
      else hud.setNote(help ? t('game.pad.activeHelp', { name, help, settings: settingsButton }) : t('game.pad.activeNoHelp', { name, settings: settingsButton }));
    } else if (change.lost) {
      container.classList.remove('gamepad');
      hud.setNote(t('game.pad.lost'));
    }
  }

  /** A key hint that shows up on its own (not an answer to a key press): only with all notes on. */
  function showHint(text: string): void {
    if (settings.options.notes === 0) hud.setNote(text);
  }

  /**
   * The note at the first start: which key shows all keys, for a few seconds, then `after`. False when it is not shown:
   * told before, the full help is open or cannot be opened, notes are off, or a finger is used.
   */
  function tellHelpKey(after: string): boolean {
    const o = effectiveOptions(settings, urlSettings);
    const key = keys('help');
    if (!features.helpNote || touch.inUse || coarsePointer || o.helpLevel === 2 || o.notes > 0 || !settings.bindings.help.keys.length) return false;
    try {
      if (settingsStorage?.getItem(HELP_TOLD_KEY)) return false;
      settingsStorage?.setItem(HELP_TOLD_KEY, '1');
    } catch {
      // storage full or blocked: it is told again at the next start
    }
    const note = t('game.hint.help', { key });
    hud.setNote(note);
    const timer = setTimeout(() => hud.replaceNote(note, after), HELP_NOTE_MS);
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    return true;
  }

  /** The faster / slower flying keys: the next speed on the ladder, remembered in the settings. */
  function stepFlying(dir: 1 | -1): void {
    if (!scenery || !walker?.fly || driving?.active) return;
    const kmh = stepFlySpeed(settings.options.flySpeed, dir);
    const next = { ...settings, options: { ...settings.options, flySpeed: kmh } };
    applySettings(next);
    hud.setNote(t('game.fly.speed', { kmh, max: Math.min(kmh * FAST_FLY, Math.max(kmh, FLY_SPEED_MAX)) }));
  }

  /** The help key: the next help level, kept in the settings (see nextHelpLevel). */
  function stepHelp(): void {
    const level = settings.options.helpLevel;
    const shown = helpEl.hidden ? Math.min(level, 1) : level;
    const next = nextHelpLevel(shown, !!driving?.active);
    const s = { ...settings, options: { ...settings.options, helpLevel: next } };
    applySettings(s);
    helpEl.hidden = next < 2;
    // no note: the level is visible on screen and in Settings → World
  }

  $('stats-close').addEventListener('click', () => {
    if (settings.options.showStats) toggleOption('showStats', 'game.toggle.stats');
  });

  /** Switches a display option on or off and remembers it in the settings. */
  function toggleOption(key: 'showStats' | 'showCoords' | 'showAddress' | 'treeCollisions', label: EngineKey): void {
    const next = { ...settings, options: { ...settings.options, [key]: !settings.options[key] } };
    applySettings(next);
    hud.setNote(t(next.options[key] ? 'game.toggle.on' : 'game.toggle.off', { label: t(label) }));
  }

  /** The note of a ground look. */
  const groundNote = (look: GroundLookId): string => t(`game.ground.${look}`);

  /** Shows a ground look on the world package and says so; `remember` keeps it in the settings. */
  function showGround(look: GroundLookId, remember: boolean): void {
    if (!worldPkg) return;
    const before = { trees: worldPkg.treesStand, obstacles: worldPkg.obstaclesStand };
    const shown = worldPkg.setLook(look);
    if (worldPkg.treesStand !== before.trees || worldPkg.obstaclesStand !== before.obstacles) races?.classChanged();
    const note = groundNote(shown);
    hud.setNote(!worldPkg.hasGround ? t('game.ground.noLandCover', { note }) : !worldPkg.looks.includes('low') ? t('game.ground.oneImagery', { note }) : note);
    if (!remember) return;
    const next = { ...settings, options: { ...settings.options, groundLook: GROUND_LOOKS.indexOf(shown) } };
    applySettings(next);
  }

  /** Y: the ground in the game look (land cover and trees), or the aerial imagery low or high; remembered in the settings. */
  function toggleGround(): void {
    if (!features.imagery) {
      hud.setNote(t('game.ground.noImagery', { note: groundNote('game') }));
      return;
    }
    if (!worldPkg) {
      hud.setNote(scenery ? t('game.ground.needsWorld') : t('game.ground.noWorld'));
      return;
    }
    showGround(nextGroundLook(worldPkg.look, worldPkg.looks), true);
  }

  const camPos = new Vector3();

  /** Camera height above the ground, for how far the sun shadows reach: near the ground on foot and driving; flying, over the lowest ground of the chunk below (cheap, no terrain query). */
  /** Where the player is: the car while driving, else the walker. */
  /** Metres from the player to the edge of the minimap while flying (zoomed out: the road lines are loaded 1.5 km around). */
  const FLY_MAP_RANGE = 1200;
  /** The roads for the minimap while flying (the driving roads, loaded once asked for). */
  let flyRoads: MinimapLayers['roads'] | 'loading' | undefined;
  let lastFlyMap = 0;

  /** The compass and the zoomed-out minimap while flying (the minimap while driving is the driving HUD's). */
  function updateFlyingHud(o: Options, time: number, paused: boolean): void {
    const flying = !!walker?.fly && !driving?.active && !renderer.xr.isPresenting && !paused;
    compass.visible = flying && o.compass;
    if (flying && o.compass) compass.draw(desktop.yaw);
    if (driving?.active) return;
    const map = flying && o.minimap && !!scenery;
    minimap.visible = map;
    if (!map || time - lastFlyMap < 100) return;
    lastFlyMap = time;
    if (flyRoads === undefined && scenery) {
      flyRoads = 'loading';
      void scenery.driveRoads().then((dr) => (flyRoads = typeof dr === 'string' ? undefined : dr.roads), () => (flyRoads = undefined));
    }
    const p = walker!.position;
    minimap.draw(
      { x: p.x, z: p.z, yaw: desktop.yaw, range: FLY_MAP_RANGE },
      { ...(typeof flyRoads === 'object' ? { roads: flyRoads } : {}), ...(nav?.minimapRoute ? { route: nav.minimapRoute } : {}), starts: races?.hud().starts ?? [] },
      time / 1000,
    );
  }

  function playerPosition(): { x: number; y: number; z: number; yaw: number } | undefined {
    const car = driving?.active ? driving.vehicle : undefined;
    const p = car?.position ?? walker?.position;
    return p && { x: p.x, y: p.y, z: p.z, yaw: car ? car.yaw : desktop.yaw };
  }

  // the copy icons after the coordinates: the position with a link that opens the viewer there
  hud.copyText = () => {
    const p = playerPosition();
    if (!p || !scenery) return t('game.stats.noPosition');
    return positionText(scenery.origin, { ...p, aboveGround: heightToCopy() });
  };

  /** The height above the ground in a copied link: the player's own over the terrain, as the start and the teleport read it. */
  function heightToCopy(): number {
    const p = playerPosition();
    if (!p || !walker?.fly || driving?.active) return 5;
    const g = scenery?.terrainHeightAt(p.x, p.z);
    return g === undefined ? heightAboveGround() : p.y - g;
  }

  function heightAboveGround(): number {
    if (!scenery || !walker?.fly) return 0;
    camera.getWorldPosition(camPos);
    const g = scenery.groundBelow(camPos.x, camPos.z);
    return g !== undefined ? camPos.y - g : 0;
  }

  /** Whether the camera is inside the house (its lowest level's outline, below the top of the house). */
  function insideHouse(): boolean {
    if (!house || !footprint || driving?.active) return false;
    camera.getWorldPosition(camPos);
    const top = houseTop ?? (houseTop = new Box3().setFromObject(house).max.y);
    if (camPos.y < placement.y + footprint.floor - 0.5 || camPos.y > top) return false;
    return overHouse(camPos.x, camPos.z);
  }

  /** Whether (x, z) lies over the house's lowest level outline. */
  function overHouse(x: number, z: number): boolean {
    if (!house || !footprint) return false;
    const local = toLocal(placement, x, 0, z);
    return insideConvex([local.x, local.z], footprint.outline);
  }

  /** The headlights of the vehicle in use, also where it was left, and whether it stands in a tunnel. */
  function vehicleLight(): { headlights?: HeadlightPose; inTunnel?: boolean } {
    if (!driving?.placed) return {};
    const { x, y, z } = driving.vehicle.position;
    return { headlights: driving.headlights(), inTunnel: !!driving.world.roads.tubeAt(x, z, y + 0.5) };
  }

  let houseInside: OpeningBox | undefined;

  /** Where no snow falls within r of (x, z): the tunnels and the house (the box around its lowest level, up to its top). */
  function shelters(x: number, z: number, r: number): OpeningBox[] {
    const found = worldPkg?.tunnels?.insides(x, z, r) ?? [];
    if (house && plan && !houseInside) {
      const fp = footprint ?? houseFootprint(plan);
      houseTop ??= new Box3().setFromObject(house).max.y;
      if (fp) houseInside = houseBox(fp, placement, houseTop);
    }
    if (houseInside && Math.hypot(houseInside[0] - x, houseInside[1] - z) <= r + Math.hypot(houseInside[4], houseInside[5])) found.unshift(houseInside);
    return found;
  }

  /** The flying body stays this far above the terrain, m (feet; the eyes are a body height higher). */
  const FLY_CLEARANCE = 0.3;
  let houseTop: number | undefined;

  let last = performance.now();
  let lastHud = 0;
  let lastEdgeNote = 0;
  /** Haze of a world package (exponential squared fog density, per m): about 40 % at 10 km. */
  const WORLD_FOG = 7e-5;

  /** A soft boundary at the edge of a world package: the walker is held inside, with a note. */
  function keepInside(w: WorldStreamer, time: number): void {
    const p = walker!.position;
    if (!w.outside(p.x, p.z, 2)) return;
    // a joined block whose ground is still loading: a flyer, or a teleport waiting there, stays (a walker is held out)
    if ((walker!.fly || teleportHold) && w.loadingAt(p.x, p.z)) return;
    // a teleport waiting over a block of the map that is still opening (teleport.ts holds it, or brings the player back)
    if (teleportHold && worldReaches(p.x, p.z)) return;
    const q = w.nearestInside(p.x, p.z, 2);
    p.x = q.x;
    p.z = q.z;
    rig.position.x = p.x;
    rig.position.z = p.z;
    if (time - lastEdgeNote > 4000) {
      lastEdgeNote = time;
      hud.setNote(t('game.map.edge'));
    }
  }

  // ---------------------------------------------------------------- the last place (last-place.ts)

  /** Puts the player back where an earlier visit ended: (x, z) in the world, at the level of the saved height. */
  async function placeBack(last: LastPlace, x: number, z: number): Promise<void> {
    const w = worldPkg!;
    const yaw = yawOf(last.heading);
    teleport(x, last.y, z, yaw);
    desktop.pitch = (last.pitch * Math.PI) / 180;
    if (last.mode === 'fly') return;
    // what the player stands on: the finest ground, the bridges and the tunnels
    const ready = () => w.readyAt(x, z, true) && w.drivableAt(x, z).ok;
    for (const until = performance.now() + PLACE_WAIT_MS; !ready() && performance.now() < until; ) await new Promise((r) => setTimeout(r, 50));
    alive();
    const ground = w.terrainHeightAt(x, z);
    // (nothing to stand on: the player stays in the air there)
    if (ground === undefined || !ready()) return;
    if (last.mode !== 'walk') {
      const vehicle = VEHICLE_CHOICES.indexOf(last.mode);
      if (settings.options.vehicle !== vehicle) applySettings({ ...settings, options: { ...settings.options, vehicle } });
      return toggleDriving({ x, y: last.y, z, yaw });
    }
    walker!.fly = false;
    walker!.teleport(x, last.y, z);
    // the floor there moved: the tunnel at about that height, else the ground (nobody stands on a bridge on foot: its deck carries vehicles only)
    if (!walker!.onGround) walker!.teleport(x, (w.network.tunnelAt(x, z, last.y, ground, 3)?.deck ?? ground) + 0.05, z);
    rig.position.copy(walker!.position);
    showHint(touch.inUse ? t('game.touch.hint.foot') : t('game.hint.onFoot', { fly: keys('fly'), drive: keys('drive') }));
  }

  /** The place of the player now, if they can start there again: undefined in a race, on a train, in an editor, falling, or while the map there loads. */
  function goodPlace(): LastPlace | undefined {
    const w = worldPkg;
    const p = playerPosition();
    if (!w || !walker || !p || !loaded || renderer.xr.isPresenting) return undefined;
    if (races?.racing || ride || bench.running || teleportHold || teleporter?.holding || designer?.on || placing()) return undefined;
    if (w.outside(p.x, p.z, 0) || !w.drivableAt(p.x, p.z).ok) return undefined;
    const d = driving?.active ? driving : undefined;
    if (d ? !d.vehicle.grounded || (d.kind === 'bike' && !!d.bike.crash) : !walker.fly && !walker.onGround) return undefined;
    // under the ground, and neither in a tunnel nor in the cellar
    const ground = w.terrainHeightAt(p.x, p.z);
    if (ground !== undefined && p.y < ground - 3 && !w.network.tubeAt(p.x, p.z, p.y + 0.5) && !overHouse(p.x, p.z)) return undefined;
    const { origin } = w;
    const degrees = (rad: number) => (rad * 180) / Math.PI;
    return { e: origin.e0 + p.x, n: origin.n0 - p.z, y: p.y, heading: ((degrees(-p.yaw) % 360) + 360) % 360, pitch: d ? 0 : degrees(desktop.pitch), mode: d ? (races?.run ? chosenVehicle(effectiveOptions(settings, urlSettings)) : d.kind) : walker.fly ? 'fly' : 'walk' };
  }

  /** Not at every frame; and when the page is hidden, closed or loaded again. */
  const SAVE_PLACE_MS = 2000;
  const placeSaver = options.lastPlace && new LastPlaceSaver(options.lastPlace);
  let placeSaved = -Infinity;
  function savePlace(): void {
    const place = placeSaver && goodPlace();
    if (!place) return;
    placeSaved = performance.now();
    placeSaver.save(place);
  }
  if (placeSaver) {
    window.addEventListener('pagehide', savePlace, { signal });
    document.addEventListener('visibilitychange', () => document.hidden && savePlace(), { signal });
  }

  // ---------------------------------------------------------------- waiting for map data

  /** A block that is being opened is named to a driver within this distance of it, m. */
  const JOINING_NEAR = 1000;
  const askAgain = () => {
    options.source?.retry?.();
    worldPkg?.retryFailed();
  };
  const dataWait = new DataWaitPanel(container, options.dataMessage, askAgain, signal);
  window.addEventListener('online', askAgain, { signal });
  /** The vehicle waited since the obstacles around it were last placed for it. */
  let dataWaited = false;

  /**
   * Whether the vehicle must wait: the terrain or the roads under it are not loaded yet. It then stands still where it
   * is (never falls through the ground), and after a moment a panel says why (data-wait.ts; failed files are tried
   * again by themselves).
   */
  function waitForData(now: number, active: boolean): boolean {
    const v = active && driving?.active && worldPkg ? driving.vehicle.position : undefined;
    const state = v && worldPkg!.drivableAt(v.x, v.z);
    const block = v && state!.ok && scenery ? options.source?.joining?.(scenery.origin.e0 + v.x, scenery.origin.n0 - v.z, JOINING_NEAR) : undefined;
    dataWait.update(now, state && { waiting: !state.ok, online: navigator.onLine, networkErrors: state.networkErrors, reason: state.reason, lost: state.lost, block });
    if (state && !state.ok) return (dataWaited = true);
    if (v && dataWaited) {
      // what stands there is placed before the vehicle drives on
      dataWaited = false;
      worldPkg!.placeObstacles(v.x, v.z);
      races?.dataReady();
    }
    return false;
  }

  /** Whether `load` has finished (the loading screen is gone): the frame loop then marks the first frame and the first drivable moment. */
  let loaded = false;
  const marks = { frame: false, drivable: false };

  /**
   * Performance marks for measurements (`performance.getEntriesByName(...)`): `yourmap:first-frame` once the first
   * frame after the loading screen is drawn, `yourmap:drivable` once the terrain and roads under the player are loaded
   * well enough to drive there (a car could be taken and driven at once).
   */
  function markProgress(): void {
    if (!loaded) return;
    if (!marks.frame) {
      marks.frame = true;
      performance.mark('yourmap:first-frame');
    }
    if (!marks.drivable && worldPkg) {
      const p = playerPosition();
      if (p && worldPkg.drivableAt(p.x, p.z).ok) {
        marks.drivable = true;
        performance.mark('yourmap:drivable');
      }
    }
  }

  renderer.setAnimationLoop((time) => {
    const frameMs = time - last;
    last = time;
    if (frameMs > 0 && frameMs < 1000) {
      frames.push(frameMs);
      measurement?.push(frameMs);
    }
    const dt = Math.min(Math.max(frameMs, 0) / 1000, 0.1);
    const t0 = performance.now();
    const readsPad = !!walker && !renderer.xr.isPresenting;
    const padHeld = inputHold.padSilent(readsPad);
    if (readsPad) pollGamepad(padHeld);
    else touch.update(undefined);
    /** A question or a dialog is over the map, the settings and the menu, and takes the gamepad. */
    const dialogOpen = confirmDialog.isOpen || boardDialog.isOpen || !!playersDialog?.isOpen;
    settingsPage.update(performance.now(), padHeld || dialogOpen);
    menu.update(padHeld || dialogOpen);
    confirmDialog.update(padHeld);
    if (nav?.mapScreen) nav.mapScreen.padPaused = padHeld || dialogOpen || settingsPage.isOpen || menu.isOpen;
    nav?.update(performance.now());
    // the map pauses the game: nothing moves and the 3D view is not drawn behind it
    const paused = !!nav?.mapOpen;
    const held = !!teleporter?.update(performance.now(), pictureReady) && !!teleportHold;
    // every frame, so the panel goes when the player leaves the vehicle or enters XR
    const dataHold = waitForData(performance.now(), !!walker && !paused && !held && !renderer.xr.isPresenting && !!driving?.active);
    const benchPose = walker && !renderer.xr.isPresenting ? bench.pose(performance.now()) : undefined;
    if (walker && !paused && benchPose) placeBenchCamera(benchPose);
    else if (walker && !paused && held) {
      // held over a teleport's point while the world there loads: nothing moves, the camera looks on
      const h = teleportHold!;
      rig.position.set(h.x, h.y, h.z);
      // (behind a screen nobody looks round: what they will see is loaded)
      rig.rotation.y = desktop.yaw = driving?.active || jumpWait ? h.yaw : desktop.yaw;
      camera.position.y = EYE_HEIGHT;
      camera.rotation.set(-0.12, 0, 0);
    } else if (walker && !paused) {
      updateTrains(dt);
      if (renderer.xr.isPresenting) updateXr(dt);
      else if (driving?.active) updateDriving(dt, time / 1000, dataHold);
      else if (ride) updateRide(ride, dt);
      else updateDesktop(dt);
      houseDoors?.update(driving?.active ? rig.position : walker.position, dt);
      interior?.update(driving?.active ? rig.position : walker.position, dt, roof?.visible ?? true);
      if (scenery) {
        // a far-reaching view needs a larger near plane while flying, to keep depth precision
        const near = walker.fly || ride ? 0.5 : driving?.active ? 0.2 : 0.1;
        if (camera.near !== near) {
          camera.near = near;
          camera.updateProjectionMatrix();
        }
      }
    }
    if (!paused && !held && !dialogOpen) (objectPlacer ?? housePlacer)?.update(performance.now());
    if (scenery?.update) {
      if (worldPkg && walker && !driving?.active && !benchPose) keepInside(worldPkg, time);
      if (loaded) reportPosition(time);
      rig.updateMatrixWorld(true);
      coverWorld();
      scenery.update(camera, driving?.active ? driving.vehicle.position : (walker?.position ?? rig.position), performance.now());
    }
    // (also once more after the last one is gone)
    if (options.extraObjects || ownObjects.size || !previewEl.hidden) markPreview();
    if (worldPkg && (objectScene || mappedPitches)) {
      camera.getWorldPosition(camPos);
      objectScene?.update(camPos, worldPkg);
      mappedPitches?.update(camPos, worldPkg, objectScene, graphics.quality);
      mappedAirports?.update(camPos, worldPkg, graphics.dark ? graphics.quality : undefined);
    }
    if (races && walker) {
      camera.getWorldPosition(camPos);
      races.update(time / 1000, camPos.x, camPos.z, camPos.y);
    }
    removals?.update();
    engineSound.update(dt, soundInput && driving?.active ? driving.vehicle : undefined, soundInput, driving?.kind === 'bike' && !!driving.bike.crash);
    soundInput = undefined;
    aimEl.hidden = !designer?.on || paused;
    graphics.update(camera, { heightAboveGround: heightAboveGround(), indoor: insideHouse(), gameGround: !scenery || worldPkg?.look === 'game', shelters, ...vehicleLight() }, dt);
    const timed = bench.measuring && !renderer.xr.isPresenting;
    if (timed) bench.gpuTimer.begin();
    updateJump(performance.now());
    // a jump that waits keeps the last picture until its screen is there
    if ((!paused && !jumpWait?.keepsPicture) || renderer.xr.isPresenting) renderer.render(scene, camera);
    if (timed) bench.gpuTimer.end();
    markProgress();
    if (placeSaver && performance.now() - placeSaved > SAVE_PLACE_MS) savePlace();
    const jsMs = performance.now() - t0;
    cpuMs = cpuMs * 0.9 + jsMs * 0.1;
    lastRender = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    if (bench.measuring && walker && frameMs > 0) {
      camera.getWorldPosition(camPos);
      const car = driving?.active ? driving.vehicle : undefined;
      const waiting = bench.running ? bench.waits && !!worldPkg && !worldPkg.drivableAt(camPos.x, camPos.z).ok : dataHold;
      bench.frame(
        { frameMs, jsMs, ...lastRender, mode: playMode(), x: camPos.x, y: camPos.y, z: camPos.z, ...(car ? { car: { y: car.drawn.position.y, grounded: car.grounded } } : {}), waiting },
        { x: camPos.x, y: camPos.y, z: camPos.z, yaw: rig.rotation.y, pitch: camera.rotation.x, roll: -camera.rotation.z },
        performance.now(),
      );
    }

    if (walker) {
      const o = effectiveOptions(settings, urlSettings);
      const car = driving?.active ? driving.vehicle : undefined;
      const p = car?.position ?? walker.position;
      locationHud.update(performance.now(), { coords: o.showCoords, address: o.showAddress }, { x: p.x, y: p.y, z: p.z, driving: !!car, aboveGround: heightAboveGround() });
      updateFlyingHud(o, time, paused);
    }
    if (time - lastHud > 500) {
      lastHud = time;
      const s = frames.summary();
      const p = walker?.position;
      const q = scenery && playerPosition();
      const { e, n } = q ? lv95Of(scenery!.origin, q.x, q.z) : { e: 0, n: 0 };
      // numbers of a fixed width: what follows them must not jump
      const speed = [
        t('game.stats.frame', { fps: s.avgFps.toFixed(0).padStart(3), ms: s.avgFrameMs.toFixed(1).padStart(4), cpu: cpuMs.toFixed(1).padStart(4) }),
        t(renderer.xr.isPresenting ? 'game.stats.renderVr' : 'game.stats.render', { draws: String(lastRender.calls).padStart(4), tris: (lastRender.triangles / 1000).toFixed(1).padStart(6), quality: t(`game.quality.${graphics.quality}`) }),
      ];
      const local = p ? `${levelLabel(p)}  ${scenery ? `x ${p.x.toFixed(0)} z ${p.z.toFixed(0)} ` : ''}y ${p.y.toFixed(2)}${walker!.fly ? `  ${t('game.stats.fly')}` : ''}${driving?.active ? `  ${t('game.stats.drive')}` : ''}`.trimStart() : t('game.stats.loading');
      const position = q ? t('game.stats.position', { e, n, height: String(Math.round(q.y)).padStart(4), heading: String(headingOf(q.yaw)).padStart(3) }) : undefined;
      const measured = measurement ? t('game.stats.measuring', { percent: (measurement.progress * 100).toFixed(0) }) : lastSummary ? t('game.stats.last', { avg: lastSummary.avgFps.toFixed(1), low: lastSummary.low1Fps.toFixed(1) }) : undefined;
      const map = scenery?.stats?.();
      const last = measured ? [measured] : [];
      hud.setStats(
        { speed: [...speed, ...(map ? [map.load] : []), ...last], position, local, map: map?.groups.flat() ?? [] },
        // the VR panel has room for seven lines: the details of the map come last
        [...speed, local, ...(position ? [position] : []), ...last, ...(map ? [map.load, ...map.groups.map((g) => g.join('  '))] : []), ...version],
      );
    }
  });
  // ---------------------------------------------------------------- debug handle (console and automated tests)

  // the slots draw again when a plugin adds or removes content
  plugins.slots.watch((slot) => {
    if (disposed) return;
    if (slot === 'settings.sections') settingsPage.refreshTabs();
    else if (slot === 'menu.pages' || slot === 'menu.actions') {
      menu.refresh();
      settingsPage.refreshPage([credits, ...plugins.slots.get('menu.pages')]);
    }
    else if (slot === 'races.tabs' || slot === 'races.raceActions' || slot === 'races.board' || slot === 'races.stats') raceMap?.render();
    else if (slot === 'race.startPanel') races?.refreshPrompt();
    else if (slot === 'race.finished' && finishShown) showFinished(finishShown);
    else if (slot === 'hud.corner') renderCorner();
  });

  /** The plugins' `beforeStart` entries, each in its own full-screen element above the loading screen. */
  function beforeStart(): Promise<void> {
    return plugins.beforeStart(() => {
      const element = Object.assign(document.createElement('div'), { className: 'yourmap-before-start' });
      container.appendChild(element);
      return { element, remove: () => element.remove() };
    });
  }

  /** What plugins do with races (plugins.ts `PluginRaces`): answers that there are none until the game has a user store and a world. */
  const pluginRaces: PluginRaces = {
    addShared: async (race) => (races ? races.addShared(race) : t('game.race.unavailable')),
    removeShared: (id) => races?.removeShared(id),
    async goToStart(id) {
      const race = await races?.whole(id);
      if (!races || !race?.start) return false;
      if (nav?.mapOpen) nav.toggleMap();
      return teleportGo(race.start.x, race.start.z, { yaw: race.start.yaw, roads: true, label: t('races.dest.teleport', { name: race.name }) });
    },
    start: (id) => startRace(id),
    async courseLength(race) {
      if (!races || !nav) return undefined;
      await nav.load();
      // a graph that could not be loaded is not a course without roads: the host tries again
      if (!nav.roads) throw new Error('the road graph is not loaded');
      return races.courseLength(race);
    },
    refreshList() {
      if (disposed) return;
      raceMap?.render();
      raceMap?.redraw?.();
    },
  };

  /** Plugins, then the world; `worldReady` once it is loaded. */
  async function start(): Promise<void> {
    // the handle exists before the plugins see it
    await Promise.resolve();
    await plugins.setup(options.plugins ?? [], {
      game: handle,
      container,
      userStore,
      races: pluginRaces,
      // copies both ways: a plugin changes the engine's settings only through apply
      settings: { get: () => cloneSettings(settings), options: () => effectiveOptions(settings, urlSettings), apply: (s) => applySettings(cloneSettings(s)) },
      note: (text) => hud.setNote(text),
      openMenuPage,
      position() {
        const p = scenery && playerPosition();
        return p ? lv95Of(scenery!.origin, p.x, p.z) : undefined;
      },
      showOnMap({ minE, minN, maxE, maxN }) {
        if (disposed || !nav || !scenery) return false;
        const { e0, n0 } = scenery.origin;
        settingsPage.close();
        if (!nav.mapOpen) nav.toggleMap();
        nav.mapScreen?.fit({ minX: minE - e0, maxX: maxE - e0, minZ: n0 - maxN, maxZ: n0 - minN });
        return nav.mapOpen;
      },
      holdInput,
      objects: {
        get available() {
          return !!worldPkg?.landmarks;
        },
        show(objects, owner) {
          if (objects.length) ownObjects.set(owner, [...objects]);
          else ownObjects.delete(owner);
          if (objectPlacer && ![...ownObjects.values()].flat().some((o) => o.id === placedObject)) objectPlacer.drop();
          void showOwnObjects();
        },
        ground: groundPlace,
        move: moveOwnObject,
      },
      locale,
      signal,
    });
    alive();
    // a dispose during a beforeStart (a sign-in left open) ends the start quietly instead of waiting for it
    // (the abort is watched before beforeStart runs: an entry may dispose the game at once)
    const aborted = new Promise<void>((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true })));
    await Promise.race([beforeStart(), aborted]);
    alive();
    await load();
    loaded = true;
    const origin = scenery?.origin;
    plugins.events.emit('worldReady', { world: !!scenery, house: !!house, ...(origin ? { origin: { e0: origin.e0, n0: origin.n0 } } : {}), ...(worldPkg ? { stamp: packageStamp(worldPkg.manifest as Parameters<typeof packageStamp>[0]) } : {}) });
  }

  const ready = start().catch((err: unknown) => {
    // a load that `dispose` overtook ends quietly
    if (disposed) return;
    const msg = err instanceof Error ? err.message : String(err);
    statusEl.textContent = t('game.loadFailed', { message: msg });
    statusEl.className = 'error';
    // the line is in the help, which is closed at the start: a host without a loading screen has no other place for it
    helpEl.hidden = false;
    splash.fail(msg);
    console.error('[viewer]', err);
    throw err;
  });

  let disposing: Promise<void> | undefined;
  /** Stops the game for good: the frame loop, the listeners, the sound, the streaming; frees the GPU and empties the container. Every call waits for the same teardown. */
  function dispose(): Promise<void> {
    return (disposing ??= teardown());
  }

  async function teardown(): Promise<void> {
    disposed = true;
    // an edit not yet written by the draft autosave is kept
    if (races) await Promise.race([races.flushDraft().catch(() => false), new Promise((resolve) => setTimeout(resolve, 2000))]);
    plugins.dispose();
    renderer.setAnimationLoop(null);
    // what waits for frames that no longer come: a walk, a teleport
    autopilot?.resolve(false);
    autopilot = undefined;
    teleporter?.cancel();
    jumpWait?.end();
    listening.abort();
    if (document.pointerLockElement === renderer.domElement) document.exitPointerLock();
    await renderer.xr.getSession()?.end().catch(() => undefined);
    desktop.dispose();
    touch.dispose();
    confirmDialog.dispose();
    boardDialog.dispose();
    playersDialog?.dispose();
    menu.dispose();
    settingsPage.dispose();
    nav?.dispose();
    designer?.dispose();
    housePlacer?.dispose();
    objectPlacer?.dispose();
    engineSound.dispose();
    worldPkg?.dispose();
    objectScene?.dispose();
    mappedPitches?.scene.dispose();
    mappedAirports?.dispose();
    scene.traverse((o) => (o as Light).isLight && (o as Light).dispose());
    disposeObject(scene);
    renderer.dispose();
    renderer.forceContextLoss();
    container.replaceChildren();
    container.classList.remove('yourmap-game', HELD_CLASS, 'driving', 'gamepad', 'settings-open', 'cursor-idle');
  }

  const handle: GameHandle = {
    ready,
    dispose,
    benchmark: startBenchmark,
    holdInput,
    shownExtraObjects: () => shownExtraObjects(),
    debug: {
      ready,
      dispose,
      plugins,
      renderer,
      scene,
      camera,
      get walker() {
        return walker;
      },
      get plan() {
        return plan;
      },
      get village() {
        return scenery && { kind: scenery.kind, manifest: worldPkg?.manifest ?? (scenery as { manifest?: unknown }).manifest, buildings: scenery.buildings, hidden: scenery.hidden, terrainHeightAt: scenery.terrainHeightAt, extent: scenery.extent };
      },
      /** Tile counts and memory of a world package (tests). */
      get world() {
        return worldPkg?.info();
      },
      /** The road network of the loaded centreline tiles of a world package (tests). */
      get worldRoads() {
        return worldPkg?.network;
      },
      /** The road tunnels of a world package (tests). */
      get worldTunnels() {
        return worldPkg?.tunnels;
      },
      /** Level of the world terrain tile drawn at (x, z), and the finest built there (tests). */
      worldLevelAt(x: number, z: number) {
        return worldPkg?.levelAt(x, z);
      },
      get placement() {
        return placement;
      },
      /** Placing the house by hand (tests). */
      get housePlacer() {
        return housePlacer;
      },
      /** Placing an object of a plugin's own (tests). */
      get objectPlacer() {
        return objectPlacer;
      },
      get buildingStyle() {
        return scenery?.buildingStyle;
      },
      get collisionParts() {
        return world.built;
      },
      get spawns() {
        return spawns;
      },
      /** Driving mode state (undefined before the first V press). */
      get driving() {
        if (!driving) return undefined;
        const v = driving.vehicle;
        return {
          active: driving.active,
          view: driving.view,
          kind: driving.kind,
          wheelie: driving.bike.wheelie,
          crash: driving.bike.crash?.cause,
          lastLanding: driving.bike.lastLanding,
          x: v.position.x,
          y: v.position.y,
          z: v.position.z,
          yaw: v.yaw,
          pitch: v.pitch,
          roll: v.roll,
          speedKmh: v.speed * 3.6,
          surface: v.surface,
          grounded: v.grounded,
          hit: v.hit,
          ground: driving.groundAt(v.position.x, v.position.z, v.position.y, v.level),
          /** The top speed scales in effect (race rules or the settings) and whether trunks collide now. */
          topSpeedScale: { car: driving.car.topSpeedScale, bike: driving.bike.topSpeedScale },
          /** Both vehicles leave the ground as in every race before. */
          raceRules: driving.car.raceRules && driving.bike.raceRules,
          treeCollisions: worldPkg?.treeCollisions,
        };
      },
      /** The nearest drivable road point `ahead` m in front of the car, with its direction (tests steer along it). */
      roadAhead(ahead: number) {
        if (!driving) return undefined;
        const v = driving.vehicle;
        const h = driving.world.roads.nearest(v.position.x - Math.sin(v.yaw) * ahead, v.position.z - Math.cos(v.yaw) * ahead, 100, v.yaw);
        return h && { x: h.x, z: h.z, yaw: h.yaw, distance: h.distance };
      },
      /** Push out of the obstacles (buildings, house) of a vertical capsule at the car, from `low` to `high` m above its wheels (tests). */
      probeObstacles(low: number, high: number, radius: number) {
        if (!driving) return undefined;
        const p = driving.vehicle.position;
        return driving.world.obstacles.pushOut(new Vector3(p.x, p.y + low, p.z), new Vector3(p.x, p.y + high, p.z), radius);
      },
      /** The tree trunks that collide now within `reach` of (x, z), in the game look of a world package (tests). */
      trunksNear(x: number, z: number, reach: number) {
        return worldPkg?.trunksNear(x, z, reach) ?? [];
      },
      /** The stored settings (bindings and options) and whether the settings page is open (tests). */
      get settings() {
        return { ...settings, open: settingsPage.isOpen };
      },
      /** Gamepad state: whether one is active, its name and this frame's intent (tests). */
      get gamepad() {
        return { active: gamepad.active, name: gamepad.name, intent: gamepad.intent };
      },
      /** The touch controls: whether they show, and what the fingers want (tests). */
      get touch() {
        return { shown: touch.shown, inUse: touch.inUse, intent: touch.intent };
      },
      /** Puts the car at (x, z) facing `yaw` (tests). */
      placeCar(x: number, z: number, yaw: number) {
        driving?.vehicle.place(x, z, yaw);
      },
      toggleDriving,
      /** The trains of a world package: `vt.trains.test(5, vt.walker.position)` puts five moving trains on the tracks near the player, `test(0, …)` takes them away. */
      get trains() {
        return worldPkg?.trains;
      },
      /** The train the player goes with (tests). */
      get ride() {
        return ride;
      },
      /** Teleports to (x, z) by the rules of teleport.ts and closes the map (tests). */
      teleportTo,
      startRace,
      get teleporter() {
        return teleporter;
      },
      /** What the teleport asks of the world: roads, blocked spots, the highest thing at a point (tests). */
      get teleportQueries() {
        return teleportQueries;
      },
      /** Races, the 3D designer and the map's race panel (tests). */
      get players() {
        return players;
      },
      get races() {
        return races;
      },
      get designer() {
        return designer;
      },
      get raceMap() {
        return raceMap;
      },
      /** Removed buildings and trees (tests). */
      get removals() {
        return removals;
      },
      /** What is drawn of the placed objects (tests). */
      get objects() {
        return objectScene;
      },
      /** What is drawn of the sports pitches of the map (tests). */
      get pitches() {
        return mappedPitches?.scene;
      },
      /** What is drawn of the airports of the map (tests). */
      get airports() {
        return mappedAirports?.scene;
      },
      get airportLights() {
        return mappedAirports?.lights;
      },
      /** The world package's streamer (tests). */
      get worldStreamer() {
        return worldPkg;
      },
      /** The map and route state, with the map screen and place search (tests). */
      get nav() {
        return nav;
      },
      get floors() {
        return floors.map((f) => ({ level: f.level, name: f.name }));
      },
      setLevel,
      teleport,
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
      setView(yaw: number, pitch = 0) {
        desktop.yaw = yaw;
        desktop.pitch = pitch;
      },
      stats: () => ({ ...frames.summary(), ...lastRender, cpuMs }),
      /** Graphics quality shown now, and a setter (tests). */
      get quality() {
        return graphics.quality;
      },
      setQuality: (q: string) => graphics.setQuality(parseQuality(q, graphics.quality)),
      graphics,
    },
  };
  return handle;
}
