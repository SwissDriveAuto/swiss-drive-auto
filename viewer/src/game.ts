/**
 * The game engine: `startGame(options)` builds the game into a container and returns a handle. Everything that runs
 * the game lives here (renderer, scene, input, HUDs, settings page, loading, the house, the world package, driving,
 * races and their designers, the map, removals, the frame loop); where the world, the house and the user data come
 * from, and which optional features run, are options. The local app (main.ts) reads the URL and the local server and
 * starts it. See viewer/README.md, "Architecture".
 */
import { Group, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';
import type { Light } from 'three';
import type { CreditsSection } from './credits-page.ts';
import { toLocal } from './placement.ts';
import { insideConvex } from './footprint.ts';
import { disposeObject, type WorldStreamer, type TileSource } from './world-package.ts';
import type { OpeningBox } from '../../tools/map/tunnels.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import type { Scenery } from './scenery.ts';
import { CompositeWorld } from './world.ts';
import { Hud, versionLines } from './hud.ts';
import { LocationHud } from './location-hud.ts';
import { DesktopInput, XrInput } from './input.ts';
import { HELD_CLASS, InputHold } from './input-hold.ts';
import { GamepadInput } from './gamepad.ts';
import { keyText, type ActionId } from './bindings.ts';
import { TrainRide } from './train-ride.ts';
import { cloneSettings, VEHICLE_CHOICES, type Options } from './settings.ts';
import { GameMenu } from './game-menu.ts';
import { SettingsPage, type LanguageChange } from './settings-page.ts';
import { makeGameBenchmark } from './game-benchmark.ts';
import { makeGameControls } from './game-controls.ts';
import { makeGameCredits } from './game-credits.ts';
import { makeGameDisplays } from './game-displays.ts';
import { makeGameHouse } from './game-house.ts';
import { makeGameLoad } from './game-load.ts';
import { makeGameMap } from './game-map.ts';
import { makeGameObjects } from './game-objects.ts';
import { makeGamePlacer } from './game-placer.ts';
import type { GameState } from './game-state.ts';
import { makeRaceDialogs } from './game-race-dialogs.ts';
import { makeGameRaces } from './game-races.ts';
import { chosenVehicle, loadGameSettings, makeGameSettings, padOptions } from './game-settings.ts';
import { makeGameTeleport } from './game-teleport.ts';
import { makeGameVehicles } from './game-vehicles.ts';
import { makeGameWalk } from './game-walk.ts';
import type { WorkCredit } from './works-credits.ts';
import { ConfirmDialog } from './confirm-dialog.ts';
import { HOUSE_PLACE_ACTIONS, noteKeys } from './controls-help.ts';
import type { HouseSource } from './house-package.ts';
import type { ColourMode } from './materials.ts';
import { FrameWindow, Measurement, type FrameSummary } from './stats.ts';
import type { Walker } from './walker.ts';
import { DataWaitPanel, type DataMessage } from './data-wait.ts';
import { Driving } from './drive.ts';
import { engineChoices, EngineSound } from './engine-sound.ts';
import type { HeadlightPose } from './headlights.ts';
import type { VehicleInput } from './vehicle.ts';
import type { ExtraObject, ExtraObjects } from './extra-objects.ts';
import type { LandmarkSource } from './landmark-layer.ts';
import { VehicleList, type VehicleSource } from './vehicle-list.ts';
import { DriveHud } from './drive-hud.ts';
import { WheelieMeter } from './bike-hud.ts';
import { DEFAULT_QUALITY, parseQuality, QUALITIES } from './graphics.ts';
import { Graphics } from './lighting.ts';
import { packageStamp } from './races.ts';
import type { PlacedObjectsStore } from './object-layer.ts';
import type { RoadStorage, RoadStore } from './road-design.ts';
import type { UserStore } from './user-store.ts';
import { gameMarkup } from './game-markup.ts';
import { Minimap } from './minimap.ts';
import { Compass } from './compass.ts';
import { type AddressTiles, headingOf, lv95Of, yawOf } from './location.ts';
import { TouchControls } from './touch-controls.ts';
import { LastPlaceSaver, type LastPlace, type LastPlaceStore } from './last-place.ts';
import type { JumpScreen } from './jump-wait.ts';
import { gameLocale, saveLanguage, storedLanguage, t, useLocale } from './locale.ts';
import type { Locale } from './i18n.ts';
import { PluginHost, type GamePlugin } from './plugins.ts';
import type { BenchmarkOptions } from './benchmark-run.ts';
import type { BenchmarkReport, SweepItem } from './benchmark-report.ts';

const EYE_HEIGHT = 1.6;
const MEASURE_MS = 30_000;

/** Where the house package is served, and whether to load its furniture: `interior.glb`, or the file that is named. */
export interface HouseOptions {
  /** Base URL of the package, ending in `/` (its manifest is `manifest.json` there). */
  url: string;
  interior: boolean | string;
}

/** A player who comes back to their last place waits at most this long for the ground there, ms; then they start in the air over it. */
const PLACE_WAIT_MS = 30_000;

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

/** Thrown inside a load that `dispose` overtook. */
class GameDisposed extends Error {}

export async function startGame(options: GameOptions): Promise<GameHandle> {
  const { container, userStore, settingsStorage } = options;
  const visit = options.visit ?? {};
  // a feature given as undefined keeps its default
  const features: Required<GameFeatures> = { ...DEFAULT_FEATURES, ...Object.fromEntries(Object.entries(options.features ?? {}).filter(([, v]) => v !== undefined)) };
  /** Where the house package is served (its files are relative to it). */
  const houseUrl = options.house && 'url' in options.house ? options.house.url : '';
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

  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  /** The settings: the player's own, and those of this visit. */
  const prefs = loadGameSettings({ storage: settingsStorage, visit, coarsePointer });
  const startOptions = prefs.options();

  // ---------------------------------------------------------------- renderer, scene

  // a reversed (floating-point) depth buffer keeps far terrain and buildings apart up to the horizon; `visit.reversedDepth: false` turns it off
  const renderer = new WebGLRenderer({ antialias: startOptions.antialias, powerPreference: 'high-performance', reversedDepthBuffer: visit.reversedDepth ?? true });
  /** The render resolution: the resolution setting, and the half of it for one step of the benchmark's sweep. */
  const drawn = { resolution: startOptions.resolution, sweepScale: 1 };
  /** The screen's pixel ratio (at most 2) × the render resolution. */
  const pixelRatio = () => Math.min(window.devicePixelRatio, 2) * drawn.resolution * drawn.sweepScale;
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

  /** The scenery around the house: the world package (streamed by distance). */
  let scenery: Scenery | undefined;
  /** The same, when it is a world package. */
  let worldPkg: WorldStreamer | undefined;
  let walker: Walker | undefined;
  const world = new CompositeWorld();
  let measurement: Measurement | undefined;
  let lastSummary: FrameSummary | undefined;
  const frames = new FrameWindow(1000);
  let cpuMs = 0;
  let lastRender = { calls: 0, triangles: 0 };
  /** Driving mode, made on the first V press (undefined until then or without a map). */
  let driving: Driving | undefined;
  /** The running game, for the areas in files of their own. */
  const game: GameState = {
    get disposed() { return disposed; },
    get loaded() { return loaded; },
    get worldPkg() { return worldPkg; },
    get scenery() { return scenery; },
    get walker() { return walker; },
    get driving() { return driving; },
    get nav() { return mapArea.nav; },
    get objectScene() { return objectArea.scene; },
    get races() { return raceArea.races; },
    get raceMap() { return raceArea.raceMap; },
    get designer() { return raceArea.designer; },
    get removals() { return raceArea.removals; },
    get roadEditor() { return mapArea.roadEditor; },
    get objectEditor() { return objectArea.editor; },
    get addressTiles() { return addressTiles; },
    get ride() { return ride; },
  };
  /** The settings page's "Removed objects" tab (filled once a world package is loaded). */
  const removedTab = Object.assign(document.createElement('div'), { textContent: t('game.removed.none') });
  /** The plugins: their events and slots (plugins.ts). */
  const plugins = new PluginHost<GameHandle>();
  /** The `race.finished` slot's box (shown after a finish, until the next run or leaving the car). */
  const finishedEl = Object.assign(document.createElement('div'), { id: 'race-finished', className: 'panel', hidden: true });
  finishedEl.addEventListener('pointerdown', (e) => e.stopPropagation());
  container.appendChild(finishedEl);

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

  const keys = (id: ActionId) => touch.sign(id) ?? noteKeys(prefs.settings.bindings, id, applied.keyLayout);
  /** The keys of an action, '' when none is bound (for hints that leave it out). */
  const boundKeys = (id: ActionId) => keyText(prefs.settings.bindings, id, applied.keyLayout);

  const desktop = new DesktopInput(renderer.domElement, (a) => controlArea.onAction(a));
  // a click (a press without dragging the view) in the race designer selects what is under the mouse (locked: the middle of the view)
  {
    let down: { x: number; y: number; t: number } | undefined;
    renderer.domElement.addEventListener('pointerdown', (e) => {
      down = e.button === 0 ? { x: e.clientX, y: e.clientY, t: performance.now() } : undefined;
    });
    renderer.domElement.addEventListener('pointerup', (e) => {
      const d = down;
      down = undefined;
      if (!d || inputHold.held || !game.designer?.on || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || performance.now() - d.t > 500) return;
      game.designer.click(document.pointerLockElement === renderer.domElement ? undefined : { x: e.clientX, y: e.clientY });
    });
  }
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === renderer.domElement) helpEl.hidden = true;
  }, { signal });
  const xrInput = new XrInput((a) => controlArea.onAction(a));
  /** Gamepad on the desktop; `visit.settings.invertY` makes pushing the right stick up look down (and other options, see settings.ts). */
  const gamepad = new GamepadInput((a) => controlArea.onAction(a, 'pad'), padOptions(prefs.options()), prefs.settings.bindings);
  /** The controls on a touch screen. */
  const touch = new TouchControls((a) => controlArea.onAction(a), () => desktop.endTouch());
  container.appendChild(touch.root);

  /** The driving sounds; `soundInput` holds the controls of a frame that drove (else the sound fades out). */
  const engineSound = new EngineSound();
  let soundInput: VehicleInput | undefined;

  /** The vehicles from model files. */
  const vehicles = new VehicleList({
    sources: options.vehicles ?? [],
    signal,
    onChange: () => {
      useVehicleLooks(prefs.options());
      settingsPage.refresh();
    },
  });

  /** What the benchmark's sweep has switched off now. */
  const sweptOff = new Set<SweepItem>();
  const applied = makeGameSettings({
    $,
    game,
    features,
    renderer,
    graphics,
    desktop,
    gamepad,
    hud,
    driveHud,
    helpEl,
    driveKeysEl,
    engineSound,
    vehicles,
    plugins,
    storage: settingsStorage,
    prefs,
    drawn,
    pixelRatio,
    sweptOff,
    visitBuildings: visit.buildings ?? null,
    hiddenActions: () => hiddenActions,
    houseReady: () => houseArea.ready,
    leaveTrain: () => void (ride = undefined),
    keys,
  });
  const { applySettings, usePhysics, useVehicleLooks, useVehicleOptions, tellVehicleProblem, toggleOption } = applied;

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
    desktop.setPaused(inputHold.held || boardDialog.isOpen || !!playersDialog?.isOpen || !!game.nav?.mapOpen || settingsPage.isOpen || menu.isOpen);
  }

  // before the settings page: its keys come first while it is open
  const confirmDialog = new ConfirmDialog();
  container.appendChild(confirmDialog.root);
  const { players, playersDialog, boardDialog, openBoard } = makeRaceDialogs({ container, userStore, features, game, hud, plugins, confirmDialog, updatePause });
  /** Asks a yes / no question in a dialog (Enter or the pad's A is yes); `onYes` runs on yes. */
  function askConfirm(question: string, onYes: () => void): void {
    if (document.pointerLockElement) document.exitPointerLock();
    confirmDialog.ask(question, onYes);
  }

  /** Actions of features this game runs without: not in the help or the settings (removals need the feature and a user store). */
  const hiddenActions: ReadonlySet<ActionId> = new Set<ActionId>([...(features.removals && userStore ? [] : (['design-remove-map'] as const)), ...(players ? [] : (['race-driver'] as const)), ...(options.house && userStore ? [] : HOUSE_PLACE_ACTIONS)]);
  const settingsPage = new SettingsPage({
    hiddenActions,
    noFile: !features.settingsFile,
    settings: () => prefs.settings,
    url: prefs.url,
    defaults: prefs.defaults,
    storage: !!settingsStorage,
    // the player chooses the language where the host leaves it open (no `locale` option) and it can be stored
    ...(settingsStorage && options.locale === undefined
      ? {
          language: {
            active: locale,
            stored: () => storedLanguage(settingsStorage),
            choose: async (l: Locale | undefined): Promise<LanguageChange> => {
              // an edit the draft autosave has not written yet would be lost by the reload
              if (game.races && !(await game.races.flushDraft())) return 'draft-failed';
              if (!saveLanguage(settingsStorage, l)) return 'not-saved';
              location.reload();
              return 'reloading';
            },
          },
        }
      : {}),
    layout: () => applied.keyLayout,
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
      credits.returnFocus();
    },
    onPage(shown) {
      for (const e of behindPage) e.inert = shown;
      if (game.nav?.mapScreen) game.nav.mapScreen.root.inert = shown;
    },
    menu: { open: () => menu.open() },
    ...(features.removals && userStore ? { removed: removedTab } : {}),
    ...(features.imagery ? {} : { hidden: new Set(['groundLook'] as const) }),
    vehicles: (key) => vehicles.of(key === 'carModel' ? 'car' : 'bike'),
    modelPaint: (key) => {
      const o = prefs.options();
      return (key === 'carPaint' ? vehicles.car(o.carModel) : key === 'bikePaint' ? vehicles.bike(o.bikeModel) : undefined)?.paint;
    },
    benchmark: { running: () => bench.running, routes: () => benchArea.routeIds, run: (o) => void startBenchmark(o).catch(() => undefined), stop: () => bench.stop() },
    choices: (key) => (key === 'carSound' ? engineChoices('car', engineSound.packs) : key === 'bikeSound' ? engineChoices('bike', engineSound.packs) : undefined),
  });
  engineSound.onPacks = () => settingsPage.refresh();
  const credits = makeGameCredits({
    options,
    features,
    line: attributionEl,
    settingsPage,
    world: () => worldPkg,
    extraObjects: () => objectArea.shownExtraObjects(),
    canTeleport: () => !!jumps.teleporter,
    hasMap: (x, z) => loadArea.hasMap(x, z),
    racing: () => !!game.races?.racing,
    teleportTo: (...at) => jumps.to(...at),
  });
  void engineSound.loadPacks();
  void vehicles.load();
  container.appendChild(settingsPage.root);
  /** The button at the top right with the settings, the credits, and the plugins' pages and actions. */
  const menu = new GameMenu($<HTMLButtonElement>('settings-button'), {
    pages: () => plugins.slots.get('menu.pages'),
    actions: () => plugins.slots.get('menu.actions'),
    openPage: (page) => settingsPage.openPage(page),
    openSettings: () => settingsPage.open(),
    panelOpen: () => settingsPage.isOpen,
    views: () => [app, game.nav?.mapScreen?.canvas],
    openCredits: credits.open,
    onToggle(open) {
      if (open && document.pointerLockElement) document.exitPointerLock();
      updatePause();
    },
  });
  container.appendChild(menu.root);

  /** Opens a plugin's menu page over the game (`PluginContext.openMenuPage`): what would cover it closes first. */
  function openMenuPage(id: string): boolean {
    const page = plugins.slots.get('menu.pages').find((p) => p.id === id);
    if (disposed || !page) return false;
    menu.close(false);
    boardDialog.close();
    playersDialog?.close();
    if (game.nav?.mapOpen) game.nav.toggleMap();
    settingsPage.openPage(page);
    return true;
  }
  const displayArea = makeGameDisplays({ game, renderer, camera, desktop, hud, compass, minimap });
  const { playerPosition, navPlayer, heightToCopy, heightAboveGround, updateFlyingHud } = displayArea;
  // (before the settings are used: they reach the races)
  const jumps = makeGameTeleport({
    options,
    // (the getters are read later, when the game has them)
    game,
    splash,
    holdInput,
    renderer,
    rig,
    desktop,
    hud,
    world,
    plugins,
    boundKeys,
    covers: (x, z) => loadArea.covers(x, z),
    worldReaches: (x, z) => loadArea.worldReaches(x, z),
    position: playerPosition,
    place: navPlayer,
    drawnObjects: () => [objectArea.scene, objectArea.mappedPitches?.scene, objectArea.mappedAirports?.scene].filter((s) => s !== undefined),
    leaveCar: () => vehicleArea.leaveCar(),
    leaveTrain: () => void (ride = undefined),
    stopAutopilot: () => walkArea.stopAutopilot(),
    recentreXr: () => walkArea.recentreXr(),
    reportSoon: () => loadArea.reportSoon(),
  });
  const raceArea = makeGameRaces({
    container,
    game,
    userStore,
    features,
    renderer,
    scene,
    camera,
    rig,
    desktop,
    gamepad,
    touch,
    graphics,
    world,
    hud,
    plugins,
    jumps,
    settingsPage,
    players,
    playersDialog,
    openBoard,
    finishedEl,
    removedTab,
    options: () => prefs.options(),
    bindings: () => prefs.settings.bindings,
    keys,
    boundKeys,
    askConfirm,
    navPlayer,
    placingHouse: () => houseArea.placingHouse(),
    chosenVehicle,
    usePhysics,
    useVehicleLooks,
    toggleDriving: () => vehicleArea.toggleDriving(),
    leaveCar: () => vehicleArea.leaveCar(),
  });
  const mapArea = makeGameMap({
    options,
    container,
    game,
    signal,
    renderer,
    scene,
    desktop,
    hud,
    locationHud,
    minimap,
    menu,
    settingsPage,
    credits,
    jumps,
    loadedAreas: () => worldSource?.loadedAreas?.(),
    prefs,
    keys,
    boundKeys,
    updatePause,
    alive,
    navPlayer,
    playerPosition,
    heightToCopy,
    house: () => (houseArea.house ? { x: houseArea.placement.x, z: houseArea.placement.z } : undefined),
    housePlacer: () => houseArea.placer,
    openHousePlacer: (placer) => houseArea.openPlacer(placer),
    hasMap: (x, z) => loadArea.hasMap(x, z),
    mapAt: (x, z) => loadArea.mapAt(x, z),
  });
  const { rayAt, aheadOf, placerView } = makeGamePlacer({ app, container, game, renderer, camera, desktop, gamepad, hud, prefs, keyLayout: () => applied.keyLayout, viewCovered: () => viewCovered(), askConfirm });
  const houseArea = makeGameHouse({
    options,
    houseUrl,
    colours: visit.colours ?? 'kind',
    game,
    signal,
    renderer,
    scene,
    desktop,
    graphics,
    world,
    hud,
    jumps,
    alive,
    isDisposal: (err) => err instanceof GameDisposed,
    startsElsewhere: () => loadArea.startsElsewhere,
    objectPlacer: () => objectArea.placer,
    rayAt,
    aheadOf,
    placerView,
    covers: (x, z) => loadArea.covers(x, z),
    leaveCar: () => vehicleArea.leaveCar(),
    leaveTrain: () => void (ride = undefined),
  });
  const { placing, placingHouse } = houseArea;
  const objectArea = makeGameObjects({
    container,
    game,
    signal,
    renderer,
    scene,
    rig,
    desktop,
    graphics,
    hud,
    previewEl,
    menu,
    settingsPage,
    boardDialog,
    playersDialog,
    jumps,
    keys,
    askConfirm,
    alive,
    viewCovered: () => viewCovered(),
    placing: houseArea.placing,
    placingHouse: houseArea.placingHouse,
    rayAt,
    aheadOf,
    placerView,
    leaveCar: () => vehicleArea.leaveCar(),
    leaveTrain: () => void (ride = undefined),
  });
  applied.start();
  /** The train the player goes with. */
  let ride: TrainRide | undefined;

  // ---------------------------------------------------------------- loading

  /** Ends a load that `dispose` overtook (the catch below swallows it). */
  function alive(): void {
    if (disposed) throw new GameDisposed();
  }

  const loadArea = makeGameLoad({
    options,
    features,
    houseUrl,
    worldSource,
    visitGround: visit.ground ?? null,
    game,
    signal,
    splash,
    statusEl,
    renderer,
    scene,
    camera,
    rig,
    world,
    graphics,
    desktop,
    touch,
    hud,
    locationHud,
    minimap,
    credits,
    prefs,
    applied,
    jumps,
    houseArea,
    objectArea,
    mapArea,
    raceArea,
    useWorld: (w) => void (scenery = worldPkg = w),
    useWalker: (w) => void (walker = w),
    useAddresses: (tiles) => void (addressTiles = tiles),
    showRoads: () => controlArea.showRoads,
    alive,
    keys,
    tellHelpKey: (after) => controlArea.tellHelpKey(after),
    showHint: (text) => controlArea.showHint(text),
    setLevel: (i) => walkArea.setLevel(i),
    placeBack,
    overHouse,
    playerPosition,
  });
  const { worldReaches, reportPosition } = loadArea;

  /** Whether something (the map, a page, a dialog) is over the view and takes the keys. */
  const viewCovered = (): boolean => inputHold.held || !!game.nav?.mapOpen || settingsPage.isOpen || menu.isOpen || confirmDialog.isOpen || boardDialog.isOpen || !!playersDialog?.isOpen;

  // ---------------------------------------------------------------- teleport (teleport.ts)

  /** The address tiles for destination labels (a world package with the address layer). */
  let addressTiles: AddressTiles | undefined;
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

  // ---------------------------------------------------------------- driving, trains

  const vehicleArea = makeGameVehicles({
    game,
    renderer,
    scene,
    camera,
    rig,
    eyeHeight: EYE_HEIGHT,
    world,
    graphics,
    desktop,
    gamepad,
    touch,
    hud,
    driveHud,
    wheelieMeter,
    prefs,
    applied,
    jumps,
    keys,
    boundKeys,
    showHint: (text) => controlArea.showHint(text),
    placingHouse,
    padIntent: () => controlArea.padIntent,
    useDriving: (d) => void (driving = d),
    useControls: (input) => void (soundInput = input),
    ride: () => ride,
    useRide: (r) => void (ride = r),
    stopAutopilot: () => walkArea.stopAutopilot(),
  });
  const { toggleDriving, leaveCar, updateDriving, trainAction, updateTrains, updateRide } = vehicleArea;

  // ---------------------------------------------------------------- benchmark

  const benchArea = makeGameBenchmark({
    game,
    userStore,
    renderer,
    camera,
    rig,
    eyeHeight: EYE_HEIGHT,
    desktop,
    graphics,
    hud,
    plugins,
    settingsPage,
    prefs,
    applied,
    drawn,
    pixelRatio,
    sweptOff,
    ready: () => ready,
    boundKeys,
    leaveCar,
    onTrain: () => !!ride,
    leaveTrain: () => void (ride = undefined),
    stopAutopilot: () => walkArea.stopAutopilot(),
  });
  const { bench, playMode, refreshRoutes, startBenchmark, toggleRecording, placeBenchCamera } = benchArea;

  // ---------------------------------------------------------------- walking, keys and gamepad

  const walkArea = makeGameWalk({
    game,
    renderer,
    camera,
    rig,
    eyeHeight: EYE_HEIGHT,
    graphics,
    desktop,
    xrInput,
    inputHold,
    hud,
    helpEl,
    applied,
    jumps,
    houseArea,
    pixelRatio,
    padIntent: () => controlArea.padIntent,
    leaveCar,
    leaveTrain: () => void (ride = undefined),
  });
  const { setLevel, walk, walkStairs, levelLabel, updateDesktop, updateXr } = walkArea;
  const controlArea = makeGameControls({
    $,
    container,
    game,
    features,
    signal,
    storage: settingsStorage,
    startsWithRoads: visit.roads ?? true,
    coarsePointer,
    renderer,
    desktop,
    gamepad,
    touch,
    hud,
    locationHud,
    menu,
    settingsPage,
    confirmDialog,
    boardDialog,
    players,
    playersDialog,
    prefs,
    applied,
    walkArea,
    houseArea,
    mapArea,
    objectArea,
    bench,
    keys,
    askConfirm,
    trainAction,
    toggleDriving,
    toggleRecording,
    startMeasuring: () => void (measurement ?? measure()),
  });
  const { onAction, pollGamepad, showHint } = controlArea;

  // ---------------------------------------------------------------- per frame

  const camPos = new Vector3();

  /** Whether the camera is inside the house (its lowest level's outline, below the top of the house). */
  function insideHouse(): boolean {
    if (!houseArea.house || !houseArea.footprint || driving?.active) return false;
    camera.getWorldPosition(camPos);
    const top = houseArea.top(houseArea.house);
    if (camPos.y < houseArea.placement.y + houseArea.footprint.floor - 0.5 || camPos.y > top) return false;
    return overHouse(camPos.x, camPos.z);
  }

  /** Whether (x, z) lies over the house's lowest level outline. */
  function overHouse(x: number, z: number): boolean {
    if (!houseArea.house || !houseArea.footprint) return false;
    const local = toLocal(houseArea.placement, x, 0, z);
    return insideConvex([local.x, local.z], houseArea.footprint.outline);
  }

  /** The headlights of the vehicle in use, also where it was left, and whether it stands in a tunnel. */
  function vehicleLight(): { headlights?: HeadlightPose; inTunnel?: boolean } {
    if (!driving?.placed) return {};
    const { x, y, z } = driving.vehicle.position;
    return { headlights: driving.headlights(), inTunnel: !!driving.world.roads.tubeAt(x, z, y + 0.5) };
  }

  /** Where no snow falls within r of (x, z): the tunnels and the house (the box around its lowest level, up to its top). */
  function shelters(x: number, z: number, r: number): OpeningBox[] {
    const found = worldPkg?.tunnels?.insides(x, z, r) ?? [];
    const houseInside = houseArea.inside();
    if (houseInside && Math.hypot(houseInside[0] - x, houseInside[1] - z) <= r + Math.hypot(houseInside[4], houseInside[5])) found.unshift(houseInside);
    return found;
  }


  let last = performance.now();
  let lastHud = 0;
  let lastEdgeNote = 0;

  /** A soft boundary at the edge of a world package: the walker is held inside, with a note. */
  function keepInside(w: WorldStreamer, time: number): void {
    const p = walker!.position;
    if (!w.outside(p.x, p.z, 2)) return;
    // a joined block whose ground is still loading: a flyer, or a teleport waiting there, stays (a walker is held out)
    if ((walker!.fly || jumps.hold) && w.loadingAt(p.x, p.z)) return;
    // a teleport waiting over a block of the map that is still opening (teleport.ts holds it, or brings the player back)
    if (jumps.hold && worldReaches(p.x, p.z)) return;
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
    jumps.put(x, last.y, z, yaw);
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
      if (prefs.settings.options.vehicle !== vehicle) applySettings({ ...prefs.settings, options: { ...prefs.settings.options, vehicle } });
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
    if (game.races?.racing || ride || bench.running || jumps.hold || jumps.teleporter?.holding || game.designer?.on || placing()) return undefined;
    if (w.outside(p.x, p.z, 0) || !w.drivableAt(p.x, p.z).ok) return undefined;
    const d = driving?.active ? driving : undefined;
    if (d ? !d.vehicle.grounded || (d.kind === 'bike' && !!d.bike.crash) : !walker.fly && !walker.onGround) return undefined;
    // under the ground, and neither in a tunnel nor in the cellar
    const ground = w.terrainHeightAt(p.x, p.z);
    if (ground !== undefined && p.y < ground - 3 && !w.network.tubeAt(p.x, p.z, p.y + 0.5) && !overHouse(p.x, p.z)) return undefined;
    const { origin } = w;
    const degrees = (rad: number) => (rad * 180) / Math.PI;
    return { e: origin.e0 + p.x, n: origin.n0 - p.z, y: p.y, heading: ((degrees(-p.yaw) % 360) + 360) % 360, pitch: d ? 0 : degrees(desktop.pitch), mode: d ? (game.races?.run ? chosenVehicle(prefs.options()) : d.kind) : walker.fly ? 'fly' : 'walk' };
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
      game.races?.dataReady();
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
    if (game.nav?.mapScreen) game.nav.mapScreen.padPaused = padHeld || dialogOpen || settingsPage.isOpen || menu.isOpen;
    game.nav?.update(performance.now());
    // the map pauses the game: nothing moves and the 3D view is not drawn behind it
    const paused = !!game.nav?.mapOpen;
    const held = !!jumps.teleporter?.update(performance.now(), jumps.pictureReady) && !!jumps.hold;
    // every frame, so the panel goes when the player leaves the vehicle or enters XR
    const dataHold = waitForData(performance.now(), !!walker && !paused && !held && !renderer.xr.isPresenting && !!driving?.active);
    const benchPose = walker && !renderer.xr.isPresenting ? bench.pose(performance.now()) : undefined;
    if (walker && !paused && benchPose) placeBenchCamera(benchPose);
    else if (walker && !paused && held) {
      // held over a teleport's point while the world there loads: nothing moves, the camera looks on
      const h = jumps.hold!;
      rig.position.set(h.x, h.y, h.z);
      // (behind a screen nobody looks round: what they will see is loaded)
      rig.rotation.y = desktop.yaw = driving?.active || jumps.jumpWait ? h.yaw : desktop.yaw;
      camera.position.y = EYE_HEIGHT;
      camera.rotation.set(-0.12, 0, 0);
    } else if (walker && !paused) {
      updateTrains(dt);
      if (renderer.xr.isPresenting) updateXr(dt);
      else if (driving?.active) updateDriving(dt, time / 1000, dataHold);
      else if (ride) updateRide(ride, dt);
      else updateDesktop(dt);
      houseArea.doors?.update(driving?.active ? rig.position : walker.position, dt);
      houseArea.interior?.update(driving?.active ? rig.position : walker.position, dt, houseArea.roof?.visible ?? true);
      if (scenery) {
        // a far-reaching view needs a larger near plane while flying, to keep depth precision
        const near = walker.fly || ride ? 0.5 : driving?.active ? 0.2 : 0.1;
        if (camera.near !== near) {
          camera.near = near;
          camera.updateProjectionMatrix();
        }
      }
    }
    if (!paused && !held && !dialogOpen) (objectArea.placer ?? houseArea.placer)?.update(performance.now());
    if (scenery?.update) {
      if (worldPkg && walker && !driving?.active && !benchPose) keepInside(worldPkg, time);
      if (loaded) reportPosition(time);
      rig.updateMatrixWorld(true);
      jumps.coverWorld();
      scenery.update(camera, driving?.active ? driving.vehicle.position : (walker?.position ?? rig.position), performance.now());
    }
    // (also once more after the last one is gone)
    if (options.extraObjects || objectArea.ownObjects.size || !previewEl.hidden) objectArea.markPreview();
    if (worldPkg && (objectArea.scene || objectArea.mappedPitches)) {
      camera.getWorldPosition(camPos);
      objectArea.scene?.update(camPos, worldPkg);
      objectArea.mappedPitches?.update(camPos, worldPkg, objectArea.scene, graphics.quality);
      objectArea.mappedAirports?.update(camPos, worldPkg, graphics.dark ? graphics.quality : undefined);
    }
    if (game.races && walker) {
      camera.getWorldPosition(camPos);
      game.races.update(time / 1000, camPos.x, camPos.z, camPos.y);
    }
    game.removals?.update();
    engineSound.update(dt, soundInput && driving?.active ? driving.vehicle : undefined, soundInput, driving?.kind === 'bike' && !!driving.bike.crash);
    soundInput = undefined;
    aimEl.hidden = !game.designer?.on || paused;
    graphics.update(camera, { heightAboveGround: heightAboveGround(), indoor: insideHouse(), gameGround: !scenery || worldPkg?.look === 'game', shelters, ...vehicleLight() }, dt);
    const timed = bench.measuring && !renderer.xr.isPresenting;
    if (timed) bench.gpuTimer.begin();
    jumps.updateJump(performance.now());
    // a jump that waits keeps the last picture until its screen is there
    if ((!paused && !jumps.jumpWait?.keepsPicture) || renderer.xr.isPresenting) renderer.render(scene, camera);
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
      const o = prefs.options();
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
      settingsPage.refreshPage([credits.page, ...plugins.slots.get('menu.pages')]);
    }
    else if (slot === 'races.tabs' || slot === 'races.raceActions' || slot === 'races.board' || slot === 'races.stats') game.raceMap?.render();
    else if (slot === 'race.startPanel') game.races?.refreshPrompt();
    else if (slot === 'race.finished') raceArea.refreshFinished();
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

  /** Plugins, then the world; `worldReady` once it is loaded. */
  async function start(): Promise<void> {
    // the handle exists before the plugins see it
    await Promise.resolve();
    await plugins.setup(options.plugins ?? [], {
      game: handle,
      container,
      userStore,
      races: raceArea.forPlugins,
      // copies both ways: a plugin changes the engine's settings only through apply
      settings: { get: () => cloneSettings(prefs.settings), options: () => prefs.options(), apply: (s) => applySettings(cloneSettings(s)) },
      note: (text) => hud.setNote(text),
      openMenuPage,
      position() {
        const p = scenery && playerPosition();
        return p ? lv95Of(scenery!.origin, p.x, p.z) : undefined;
      },
      showOnMap: mapArea.showOnMap,
      holdInput,
      objects: objectArea.forPlugins,
      locale,
      signal,
    });
    alive();
    // a dispose during a beforeStart (a sign-in left open) ends the start quietly instead of waiting for it
    // (the abort is watched before beforeStart runs: an entry may dispose the game at once)
    const aborted = new Promise<void>((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true })));
    await Promise.race([beforeStart(), aborted]);
    alive();
    await loadArea.load();
    loaded = true;
    const origin = scenery?.origin;
    plugins.events.emit('worldReady', { world: !!scenery, house: !!houseArea.house, ...(origin ? { origin: { e0: origin.e0, n0: origin.n0 } } : {}), ...(worldPkg ? { stamp: packageStamp(worldPkg.manifest as Parameters<typeof packageStamp>[0]) } : {}) });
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
    if (game.races) await Promise.race([game.races.flushDraft().catch(() => false), new Promise((resolve) => setTimeout(resolve, 2000))]);
    plugins.dispose();
    renderer.setAnimationLoop(null);
    // what waits for frames that no longer come: a walk, a teleport
    walkArea.stopAutopilot();
    jumps.teleporter?.cancel();
    jumps.jumpWait?.end();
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
    game.nav?.dispose();
    game.designer?.dispose();
    houseArea.placer?.dispose();
    objectArea.placer?.dispose();
    engineSound.dispose();
    worldPkg?.dispose();
    objectArea.scene?.dispose();
    objectArea.mappedPitches?.scene.dispose();
    objectArea.mappedAirports?.dispose();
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
    shownExtraObjects: () => objectArea.shownExtraObjects(),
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
        return houseArea.plan;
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
        return scenery?.buildingStyle;
      },
      get collisionParts() {
        return world.built;
      },
      get spawns() {
        return houseArea.spawns;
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
          /** All vehicles leave the ground as in every race before. */
          raceRules: driving.car.raceRules && driving.bike.raceRules && driving.kart.raceRules,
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
      teleportTo: jumps.to,
      startRace: raceArea.startRace,
      get teleporter() {
        return jumps.teleporter;
      },
      /** What the teleport asks of the world: roads, blocked spots, the highest thing at a point (tests). */
      get teleportQueries() {
        return jumps.queries;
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
        return worldPkg;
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
