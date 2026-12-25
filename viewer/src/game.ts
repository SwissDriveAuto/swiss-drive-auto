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
import { cloneSettings } from './settings.ts';
import { GameMenu } from './game-menu.ts';
import { SettingsPage, type LanguageChange } from './settings-page.ts';
import { makeGameBenchmark } from './game-benchmark.ts';
import { makeGameControls } from './game-controls.ts';
import { makeGameCredits } from './game-credits.ts';
import { makeGameDataWait } from './game-data-wait.ts';
import { gameDebug } from './game-debug.ts';
import { makeGameDisplays } from './game-displays.ts';
import { makeGameHouse } from './game-house.ts';
import { makeGameLastPlace } from './game-last-place.ts';
import { makeGameLoad } from './game-load.ts';
import { makeGameMap } from './game-map.ts';
import { makeGameObjects } from './game-objects.ts';
import { makeGamePlacer } from './game-placer.ts';
import { DEFAULT_FEATURES, type GameFeatures, type GameHandle, type GameOptions, type LoadingScreen } from './game-options.ts';
import type { GameState } from './game-state.ts';
import { makeRaceDialogs } from './game-race-dialogs.ts';
import { makeGameRaces } from './game-races.ts';
import { chosenVehicle, loadGameSettings, makeGameSettings, padOptions } from './game-settings.ts';
import { makeGameTeleport } from './game-teleport.ts';
import { makeGameVehicles } from './game-vehicles.ts';
import { makeGameWalk } from './game-walk.ts';
import { ConfirmDialog } from './confirm-dialog.ts';
import { HOUSE_PLACE_ACTIONS, noteKeys } from './controls-help.ts';
import { FrameWindow, Measurement, type FrameSummary } from './stats.ts';
import type { Walker } from './walker.ts';
import { Driving } from './drive.ts';
import { engineChoices, EngineSound } from './engine-sound.ts';
import type { HeadlightPose } from './headlights.ts';
import type { VehicleInput } from './vehicle.ts';
import { VehicleList } from './vehicle-list.ts';
import { DriveHud } from './drive-hud.ts';
import { WheelieMeter } from './bike-hud.ts';
import { DEFAULT_QUALITY, QUALITIES } from './graphics.ts';
import { Graphics } from './lighting.ts';
import { packageStamp } from './races.ts';
import { gameMarkup } from './game-markup.ts';
import { Minimap } from './minimap.ts';
import { Compass } from './compass.ts';
import { type AddressTiles, headingOf, lv95Of } from './location.ts';
import { TouchControls } from './touch-controls.ts';
import { gameLocale, saveLanguage, storedLanguage, t, useLocale } from './locale.ts';
import type { Locale } from './i18n.ts';
import { PluginHost } from './plugins.ts';
import type { SweepItem } from './benchmark-report.ts';

const EYE_HEIGHT = 1.6;
const MEASURE_MS = 30_000;

export { DEFAULT_FEATURES } from './game-options.ts';
export type { GameFeatures, GameHandle, GameOptions, HouseOptions, LoadingScreen, StartPoint, VisitOptions } from './game-options.ts';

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
    placeBack: (last, x, z) => placeArea.placeBack(last, x, z),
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

  const placeArea = makeGameLastPlace({
    store: options.lastPlace,
    game,
    signal,
    renderer,
    rig,
    desktop,
    touch,
    prefs,
    applied,
    jumps,
    bench,
    keys,
    showHint,
    playerPosition,
    overHouse,
    placing,
    alive,
    toggleDriving,
  });
  const waitForData = makeGameDataWait({ options, container, game, signal });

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
    placeArea.update();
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
    debug: gameDebug({
      game,
      ready,
      dispose,
      plugins,
      renderer,
      scene,
      camera,
      world,
      graphics,
      desktop,
      gamepad,
      touch,
      settingsPage,
      prefs,
      players,
      jumps,
      houseArea,
      objectArea,
      raceArea,
      walkArea,
      benchArea,
      toggleDriving,
      measure,
      onAction,
      stats: () => ({ ...frames.summary(), ...lastRender, cpuMs }),
    }),
  };
  return handle;
}
