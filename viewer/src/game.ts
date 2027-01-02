/**
 * The game engine: `startGame(options)` builds the game into a container and returns a handle. It makes the
 * renderer, the scene, the input and the pages, and joins the areas of the game (`game-<area>.ts`: loading, the house,
 * driving, races, the map, the frame loop and more); where the world, the house and the user data come from, and which
 * optional features run, are options. The local app (main.ts) reads the URL and the local server and
 * starts it. See viewer/README.md, "Architecture".
 */
import { Scene, WebGLRenderer } from 'three';
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';
import type { Light } from 'three';
import { disposeObject, projectionOf, type WorldStreamer, type TileSource } from './world-package.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import type { Scenery } from './scenery.ts';
import { CompositeWorld } from './world.ts';
import { Hud, versionLines } from './hud.ts';
import { LocationHud } from './location-hud.ts';
import { DesktopInput, XrInput } from './input.ts';
import { Keyboard } from './keyboard.ts';
import { HELD_CLASS, InputHold } from './input-hold.ts';
import { GamepadInput } from './gamepad.ts';
import { keyText, type ActionId } from './bindings.ts';
import { cloneSettings, VEHICLE_CHOICES } from './settings.ts';
import { GameMenu } from './game-menu.ts';
import { SettingsPage, type LanguageChange } from './settings-page.ts';
import { makeGameBenchmark } from './game-benchmark.ts';
import { makeGameControls } from './game-controls.ts';
import { creditedSources } from './credits.ts';
import { makeGameCredits } from './game-credits.ts';
import { makeGameDataWait } from './game-data-wait.ts';
import { gameDebug } from './game-debug.ts';
import { makeGameDisplays } from './game-displays.ts';
import { AutoResolution } from './auto-resolution.ts';
import { makeGameHills } from './game-hills.ts';
import { makeGameFrame } from './game-frame.ts';
import { makeGameHouse } from './game-house.ts';
import { makeGameLastPlace } from './game-last-place.ts';
import { makeGameLoad } from './game-load.ts';
import { makeGameMap } from './game-map.ts';
import { makeGameObjects } from './game-objects.ts';
import { makeGameOpenPicture } from './game-open-picture.ts';
import { makeGamePaste } from './game-paste.ts';
import { makeGamePause, PAUSED_CLASS } from './game-pause.ts';
import { makeGameRecipe } from './game-recipe.ts';
import { makeGamePlacer } from './game-placer.ts';
import { DEFAULT_FEATURES, type GameFeatures, type GameHandle, type GameOptions, type LoadingScreen } from './game-options.ts';
import type { GameState } from './game-state.ts';
import { makeRaceDialogs } from './game-race-dialogs.ts';
import { makeGameRaces } from './game-races.ts';
import { chosenVehicle, loadGameSettings, makeGameSettings, padOptions, type DrawnPixels } from './game-settings.ts';
import { EYE_HEIGHT, makeSeat, seatFlies, type Seat } from './game-seat.ts';
import { makeGameSplit, SPLIT_CLASS } from './game-split.ts';
import { makeSplitGuides } from './split-guides.ts';
import { makeSplitFly } from './split-fly.ts';
import { makeSplitMaps } from './split-maps.ts';
import { SplitTimes } from './split-times.ts';
import { playerLabel } from './split-choice.ts';
import { makeSplitVehicles } from './split-vehicles.ts';
import { makeSplitRace } from './split-race.ts';
import { makeGameTeleport } from './game-teleport.ts';
import { makeGameVehicles } from './game-vehicles.ts';
import { makeGameWalk } from './game-walk.ts';
import { ConfirmDialog } from './confirm-dialog.ts';
import { HOUSE_PLACE_ACTIONS, noteKeys, padHintText } from './controls-help.ts';
import { ENGINE_OPTION, engineChoices, EngineSound } from './engine-sound.ts';
import { VehicleList } from './vehicle-list.ts';
import { DriveHud } from './drive-hud.ts';
import { WheelieMeter } from './bike-hud.ts';
import { DEFAULT_QUALITY, QUALITIES } from './graphics.ts';
import { Graphics } from './lighting.ts';
import { lookOf } from './light-looks.ts';
import { packageStamp } from './races.ts';
import { gameMarkup } from './game-markup.ts';
import { Minimap } from './minimap.ts';
import { Compass } from './compass.ts';
import { FINISHED_VIEW } from './finished-view.ts';
import { type AddressTiles, lv95Of, yawOf } from './location.ts';
import { TouchControls } from './touch-controls.ts';
import { gameLocale, saveLanguage, storedLanguage, t, useLocale } from './locale.ts';
import type { Locale } from './i18n.ts';
import { garageVisitors } from './people.ts';
import { playingMode, PluginHost, type TeleportTarget } from './plugins.ts';
import type { SweepItem } from './benchmark-report.ts';
import { still } from './still.ts';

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
  const prefs = loadGameSettings({ storage: settingsStorage, visit, coarsePointer, ...(options.defaults ? { defaults: options.defaults } : {}) });
  const startOptions = prefs.options();

  // ---------------------------------------------------------------- renderer, scene

  // a reversed (floating-point) depth buffer keeps far terrain and buildings apart up to the horizon; `visit.reversedDepth: false` turns it off
  const renderer = new WebGLRenderer({ antialias: startOptions.antialias, powerPreference: 'high-performance', reversedDepthBuffer: visit.reversedDepth ?? true });
  /** The render resolution: the resolution setting, the share of it that the automatic one draws while it is on, and the half of it for one step of the benchmark's sweep. */
  const drawn: DrawnPixels = { resolution: startOptions.resolution, auto: startOptions.autoResolution ? new AutoResolution() : undefined, share: 1, sweepScale: 1 };
  /** The screen's pixel ratio (at most 2) × the render resolution. */
  const pixelRatio = () => Math.min(window.devicePixelRatio, 2) * drawn.resolution * drawn.share * drawn.sweepScale;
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

  const scene = still(new Scene());
  // Lights, sky, fog and shadows by graphics quality (O cycles, `visit.quality`); WebXR always gets low (see lighting.ts).
  // the saved quality, unless the visit names one (`?quality=`, in `urlSettings`)
  const graphics = new Graphics(renderer, scene, QUALITIES[startOptions.quality] ?? DEFAULT_QUALITY);
  graphics.setSurfaces(startOptions.surfaces);
  graphics.setShadows(startOptions.shadows);
  graphics.setSky(startOptions.sky);
  graphics.setSnow(startOptions.xmasEdition ? 1 : 0);
  graphics.setLook(...lookOf(startOptions));

  window.addEventListener('resize', () => {
    // (each camera gets the shape of its part of the picture in the frame loop)
    // the pixel ratio changes when the window moves to another screen
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(window.innerWidth, window.innerHeight);
  }, { signal });

  // ---------------------------------------------------------------- state

  /** The scenery around the house: the world package (streamed by distance). */
  let scenery: Scenery | undefined;
  /** The same, when it is a world package. */
  let worldPkg: WorldStreamer | undefined;
  const world = new CompositeWorld();
  /** The running game, for the areas in files of their own. */
  const game: GameState = {
    get disposed() { return disposed; },
    get loaded() { return loaded; },
    get worldPkg() { return worldPkg; },
    get scenery() { return scenery; },
    get seats() { return seats; },
    get walker() { return seat.walker; },
    get driving() { return seat.driving; },
    get nav() { return mapArea.nav; },
    get objectScene() { return objectArea.scene; },
    get races() { return raceArea.races; },
    get raceMap() { return raceArea.raceMap; },
    get designer() { return raceArea.designer; },
    get removals() { return raceArea.removals; },
    get roadEditor() { return mapArea.roadEditor; },
    get objectEditor() { return objectArea.editor; },
    get addressTiles() { return addressTiles; },
    get ride() { return seat.ride; },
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

  const keyboard = new Keyboard();
  const desktop = new DesktopInput(keyboard, (a) => controlArea.onAction(seat, a), renderer.domElement);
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
  const xrInput = new XrInput((a) => controlArea.onAction(seat, a));
  /** Gamepad on the desktop; `visit.settings.invertY` makes pushing the right stick up look down (and other options, see settings.ts). */
  const gamepad = new GamepadInput((a) => controlArea.onAction(seat, a, 'pad'), padOptions(prefs.options()), prefs.settings.bindings);
  /** Who plays: everybody, and the first one, who does alone what one person does (`GameState.walker`). */
  const seat = makeSeat(scene, { desktop, gamepad, driveHud, wheelieMeter });
  const seats: [Seat, ...Seat[]] = [seat];
  /** Which garages may be open (`GameHandle.openGarages`). */
  let garagesAllowed: 'all' | readonly string[] = 'all';
  const { rig, camera } = seat;
  hud.attachTo(camera);
  /** The controls on a touch screen. */
  const touch = new TouchControls((a) => controlArea.onAction(seat, a), () => desktop.endTouch());
  container.appendChild(touch.root);

  /** The driving sounds. */
  const engineSound = new EngineSound();

  /** The vehicles from model files. */
  const vehicles = new VehicleList({
    sources: options.vehicles ?? [],
    signal,
    onChange: () => {
      useVehicleLooks();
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
    hud,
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
    leaveTrain: () => seats.forEach((s) => (s.ride = undefined)),
    keys,
  });
  const { applySettings, usePhysics, useVehicleLooks } = applied;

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
    keyboard.setPaused(inputHold.held || somethingOpen());
  }
  const somethingOpen = (): boolean => boardDialog.isOpen || !!playersDialog?.isOpen || split.dialog.isOpen || splitRace.result.isOpen || !!game.nav?.mapOpen || settingsPage.isOpen || menu.isOpen;
  /** A press that waited for a jump may act: one person plays (else its key may be somebody else's by then), and nothing is open. */
  const takesLateKeys = (): boolean => !split.on && !confirmDialog.isOpen && !somethingOpen();
  // (a key pressed on a host's own screen is for that screen)
  keyboard.waitsFor = () => (takesLateKeys() && !inputHold.several ? jumps.keysWaitFor : undefined);

  // before the settings page: its keys come first while it is open
  const confirmDialog = new ConfirmDialog();
  container.appendChild(confirmDialog.root);
  const splitTimes = new SplitTimes(settingsStorage);
  const { players, playersDialog, boardDialog, openBoard } = makeRaceDialogs({
    container,
    userStore,
    features,
    game,
    hud,
    plugins,
    confirmDialog,
    splitResults: (raceId) => splitTimes.resultsOf(raceId, applied.choices.names),
    updatePause,
  });
  /** Asks a yes / no question in a dialog (on the split screen No has the mark at first); `onYes` runs on yes. */
  function askConfirm(question: string, onYes: () => void): void {
    if (document.pointerLockElement) document.exitPointerLock();
    // (on the split screen a button of the other one could end the race of both)
    confirmDialog.ask(question, onYes, { noFirst: game.seats.length > 1 });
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
    modelPaint: (key) => vehicles.paint(key, prefs.options()),
    benchmark: { running: () => bench.running, routes: () => benchArea.routeIds, run: (o) => void startBenchmark(o).catch(() => undefined), stop: () => bench.stop() },
    choices: (key) => {
      const kind = VEHICLE_CHOICES.find((k) => ENGINE_OPTION[k] === key);
      return kind && engineChoices(kind, engineSound.packs);
    },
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
    pause: () => (loaded && !!seat.walker && !game.nav?.mapOpen && !renderer.xr.isPresenting ? pause.begin : undefined),
    race: () => splitRace.entry(),
    split: () => {
      const entry = split.entry();
      return entry?.ends ? { ...entry, run: splitRace.leaving(entry.run) } : entry;
    },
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
    pause.end();
    menu.close(false);
    boardDialog.close();
    playersDialog?.close();
    split.dialog.close();
    splitRace.dismiss();
    if (game.nav?.mapOpen) game.nav.toggleMap();
    settingsPage.openPage(page);
    return true;
  }
  /** Closes what lies over the 3D view. */
  function closeAll(): void {
    menu.close(false);
    boardDialog.close();
    playersDialog?.close();
    split.dialog.close();
    splitRace.dismiss();
    if (settingsPage.isOpen) settingsPage.close();
    if (game.nav?.mapOpen) game.nav.toggleMap();
  }
  /** A teleport for a plugin (`PluginContext.teleport`): that of the map, but a place without a map is always refused. */
  async function teleport({ e, n, heading, label = '', object }: TeleportTarget): Promise<boolean> {
    if (disposed || !loaded || !scenery || !Number.isFinite(e) || !Number.isFinite(n) || bench.running || houseArea.placingHouse()) return false;
    const x = e - scenery.origin.e0;
    const z = scenery.origin.n0 - n;
    if (!loadArea.hasMap(x, z)) {
      hud.setNote(label ? t('map.noMap', { place: label }) : t('map.noMapThere'));
      return false;
    }
    pause.end();
    closeAll();
    return (await jumps.go(x, z, { label, ...(object ? { object: { ...object.size, heading: heading ?? 0, ...(object.height === undefined ? {} : { foot: object.height }) } } : {}), ...(Number.isFinite(heading) ? { yaw: yawOf(heading!) } : {}) })) && !disposed;
  }

  /** The player gets out of the vehicle: who drives with them on a split screen cannot stay. */
  function leaveCar(): void {
    split.end();
    vehicleArea.leaveCar(seat);
  }

  const displayArea = makeGameDisplays({ game, renderer, eyeHeight: EYE_HEIGHT, desktop, hud, compass, minimap, paused: () => pause.on });
  const { playerPosition, navPlayer, heightToCopy } = displayArea;
  // (before the settings are used: they reach the races)
  const jumps = makeGameTeleport({
    options,
    // (the getters are read later, when the game has them)
    game,
    splash,
    holdInput,
    // (after the frame that ends it)
    jumpEnded: (jump) => queueMicrotask(() => keyboard.catchUp(jump, takesLateKeys)),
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
    leaveCar,
    placed: () => split.follow(),
    leaveTrain: () => void (seat.ride = undefined),
    stopAutopilot: () => walkArea.stopAutopilot(),
    recentreXr: () => walkArea.recentreXr(),
    reportSoon: () => loadArea.reportSoon(),
  });
  const raceArea = makeGameRaces({
    aimsAtTrain: () => vehicleArea.aimsAtTrain(seat),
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
    splitTimes,
    options: () => prefs.options(),
    bindings: () => prefs.settings.bindings,
    keys,
    boundKeys,
    askConfirm,
    navPlayer,
    placingHouse: () => split.refuses() || houseArea.placingHouse(),
    vehicle: () => applied.vehicleOf(seat),
    usePhysics,
    useVehicleLooks,
    toggleDriving: () => vehicleArea.toggleDriving(seat),
    leaveCar,
    startTogether: (race) => splitRace.start(race),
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
    paste: (text, same) => gamePaste.onMap(text, same),
    sayTo: (s, text) => splitMaps.say(s, text),
    choosing: (s) => splitMaps.busy(s),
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
    leaveCar,
    leaveTrain: () => void (seat.ride = undefined),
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
    placingHouse: () => split.refuses() || houseArea.placingHouse(),
    rayAt,
    aheadOf,
    placerView,
    leaveCar,
    leaveTrain: () => void (seat.ride = undefined),
  });
  const gameName = options.gameName ?? 'Swiss Drive Auto';
  const antialias = !!renderer.getContext().getContextAttributes()?.antialias;
  const stamp = () => worldPkg && packageStamp(worldPkg.manifest as Parameters<typeof packageStamp>[0]);
  const recipe = makeGameRecipe({
    game,
    prefs,
    optionsOf: applied.optionsOf,
    graphics,
    antialias,
    house: houseArea,
    objects: objectArea,
    stamp,
    revisions: () => options.source?.revisions,
    gameName,
    hostVersion: options.versionText,
    opened: () => openPicture.recipe(),
  });
  const pause = makeGamePause({
    container,
    game,
    renderer,
    scene,
    eyeHeight: EYE_HEIGHT,
    touch,
    hud,
    prefs,
    keyLayout: () => applied.keyLayout,
    canPause: () => loaded && !!seat.walker && !renderer.xr.isPresenting && !viewCovered() && !bench.running && !jumps.hold && !jumps.jumpWait.waiting,
    placingHouse,
    train() {
      const p = seat.ride?.train.end(seat.ride.train.dir);
      return p && { x: p.x, y: p.y + 2.5, z: p.z };
    },
    recipe,
    picture: { openFile: () => openPicture.choose(), plugins, waterMirror: graphics.waterMirror, logo: options.pictureLogo, gameName, credits: () => creditedSources(credits.sources).flatMap((s) => s.notices).join('\n') },
    onPause: () => placeArea.save(),
    onContinue(ms) {
      walkArea.delayAutopilot(ms);
      // the street's objects around the vehicle again, before its next step: the camera was elsewhere
      seats.forEach(({ driving }, i) => driving?.active && worldPkg?.placeObstacles(driving.vehicle.position.x, driving.vehicle.position.z, i));
    },
    endSplit: () => (splitRace.rules ? splitRace.leaving(split.end)() : askConfirm(t('game.split.askEnd'), split.end)),
    playerName: (place) => playerLabel(applied.choices, place),
    signal,
  });
  const openPicture = makeGameOpenPicture({
    container,
    game,
    renderer,
    scene,
    camera,
    graphics,
    hud,
    prefs,
    applied,
    vehicles,
    jumps,
    objects: objectArea,
    pause,
    revisions: () => options.source?.revisions,
    stamp,
    antialias,
    imagery: features.imagery,
    mapAt: (x, z) => loadArea.mapAt(x, z),
    free: () => loaded && !!seat.walker && !renderer.xr.isPresenting && !bench.running && !jumps.hold && !game.designer?.on && !placing(),
    clear: closeAll,
    signal,
  });
  const split = makeGameSplit({
    container,
    game,
    seats,
    scene,
    world,
    graphics,
    keyboard,
    hud,
    prefs,
    applied,
    vehicleArea: () => vehicleArea,
    jumps,
    coarsePointer,
    onAction: (s, a, source) => controlArea.onAction(s, a, source),
    raceKeys: () => [...new Set(game.seats.map((s) => splitRaceKey(s)))].join(' / '),
    canPlay: () => loaded && !!seat.walker && !game.nav?.mapOpen && !renderer.xr.isPresenting && !bench.running && !jumps.hold && (jumps.covering || !jumps.jumpWait.waiting),
    placingHouse,
    endPause: pause.end,
    updatePause,
    signal,
  });
  const splitMaps = makeSplitMaps({
    container,
    game,
    prefs,
    hud,
    credits,
    keyLayout: () => applied.keyLayout,
    makeNavigation: mapArea.navigationOf,
    asks: () => jumps.asks,
    covers: (x, z) => loadArea.covers(x, z),
    ...(options.source?.reaches ? { reaches: (x: number, z: number) => loadArea.worldReaches(x, z) } : {}),
    openShare(x, z) {
      const { e, n } = lv95Of(scenery!.origin, x, z);
      return options.source?.openShare?.(e, n) ?? 1;
    },
    joining(x, z) {
      const { e, n } = lv95Of(scenery!.origin, x, z);
      return options.source?.joining?.(e, n, FINISHED_VIEW.blocks) !== undefined;
    },
    reportSoon: () => loadArea.reportSoon(),
    beside: split.beside,
    // (the button can be the one of the trains too)
    change: (s) => void (vehicleArea.usedKey(s) || splitFly.change(s)),
    choosing: (s) => splitVehicles.busy(s),
    teleported(s, label) {
      // (what a plugin hears is about the first person)
      if (s !== seat) return;
      const { x, z } = navPlayer();
      plugins.events.emit('teleported', { x, z, ...lv95Of(scenery!.origin, x, z), label, mode: seatFlies(seat) ? 'fly' : 'drive' });
    },
    moving: () => !!jumps.teleporter?.holding || jumps.jumpWait.waiting,
    house: () => (houseArea.house ? { x: houseArea.placement.x, z: houseArea.placement.z } : undefined),
    signal,
  });
  const splitFly = makeSplitFly({ game, eyeHeight: EYE_HEIGHT, flySpeed: () => applied.flySpeed, trainSpeed: () => prefs.options().trainSpeed, leaveTrain: (s) => vehicleArea.flyAway(s), say: (s, text) => void splitMaps.say(s, text, true) });
  const splitVehicles = makeSplitVehicles({ container, game, choices: applied.choices, keyLayout: () => applied.keyLayout, signal });
  /** What somebody at the split screen presses for a race. */
  const splitRaceKey = (s: Seat): string => (s.gamepad.active ? padHintText(prefs.settings.bindings, 'drive') : boundKeys('race-start').split(' / ')[0]!);
  const splitRace = makeSplitRace({
    container,
    game,
    split,
    startRace: (id) => raceArea.startRace(id),
    askConfirm,
    hint: (s, id) => (s.gamepad.active ? padHintText(prefs.settings.bindings, id) : boundKeys(id).split(' / ')[0]!),
    startHint: splitRaceKey,
    gather() {
      splitMaps.settle();
      return splitFly.landAll();
    },
    stopJump: () => jumps.teleporter?.holding && jumps.cancel(),
    say: (text) => game.seats.forEach((s) => splitMaps.say(s, text, true)),
    keyLayout: () => applied.keyLayout,
    updatePause,
    changed: (now) => plugins.events.emit('splitScreenChanged', now),
  });
  applied.start();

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
    useWorld(w) {
      scenery = worldPkg = w;
      w.allowGarages(garagesAllowed);
      if (w.garages) w.garages.people = () => garageVisitors(seats, game.races);
    },
    useWalker: (w) => void (seat.walker = w),
    useAddresses: (tiles) => void (addressTiles = tiles),
    showRoads: () => controlArea.showRoads,
    alive,
    keys,
    tellHelpKey: (after) => controlArea.tellHelpKey(after),
    showHint: (text) => controlArea.showHint(text),
    setLevel: (i) => walkArea.setLevel(i),
    placeBack: (last, x, z) => placeArea.placeBack(last, x, z),
    overHouse: houseArea.overHouse,
    playerPosition,
  });

  /** Whether something of the game (a page, a dialog) is over the view and the map, and takes the keys. */
  const mapCovered = (): boolean => inputHold.held || settingsPage.isOpen || menu.isOpen || confirmDialog.isOpen || boardDialog.isOpen || !!playersDialog?.isOpen || split.dialog.isOpen || splitRace.result.isOpen;
  /** The same, or the map. */
  const viewCovered = (): boolean => !!game.nav?.mapOpen || mapCovered();

  // ---------------------------------------------------------------- teleport (teleport.ts)

  /** The address tiles for destination labels (a world package with the address layer). */
  let addressTiles: AddressTiles | undefined;
  // ---------------------------------------------------------------- driving, trains

  const hills = makeGameHills({
    game,
    scene,
    world,
    say: (s, text) => void (splitMaps.say(s, text) || hud.setNote(text)),
    sayShort: (s, text) => void (hud.shortOff || splitMaps.say(s, text, true, true) || hud.setShortNote(text)),
    strength: () => prefs.options().hillStrength,
    saveStrength: (hillStrength) => void applySettings({ ...prefs.settings, options: { ...prefs.settings.options, hillStrength } }),
    strengthPinned: () => prefs.url.hillStrength !== undefined,
    pictureOpen: () => !!openPicture.light(),
    padButton: (s, id) => (s.gamepad.active && !s.desktop.half ? padHintText(prefs.settings.bindings, id) : ''),
    measuring: () => bench.running,
  });
  const vehicleArea = makeGameVehicles({
    container,
    storage: settingsStorage,
    game,
    renderer,
    scene,
    eyeHeight: EYE_HEIGHT,
    world,
    graphics,
    touch,
    hud,
    prefs,
    applied,
    jumps,
    hills,
    keys,
    boundKeys,
    showHint: (text) => controlArea.showHint(text),
    say: (s, text) => void splitMaps.say(s, text),
    placingHouse,
    stopAutopilot: () => walkArea.stopAutopilot(),
  });
  const { trainAction } = vehicleArea;
  const toggleDriving = (back?: { x: number; y: number; z: number; yaw: number }) => vehicleArea.toggleDriving(seat, back);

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
    onTrain: () => !!seat.ride,
    leaveTrain: () => void (seat.ride = undefined),
    stopAutopilot: () => walkArea.stopAutopilot(),
  });
  const { bench, refreshRoutes, startBenchmark, toggleRecording } = benchArea;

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
    padIntent: () => seat.padIntent,
    leaveCar,
    leaveTrain: () => void (seat.ride = undefined),
  });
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
    pause,
    split,
    splitMaps,
    splitFly,
    splitVehicles,
    splitRace,
    hills,
    keys,
    askConfirm,
    trainAction,
    toggleDriving: (s) => vehicleArea.toggleDriving(s),
    toggleRecording,
    startMeasuring: () => frameArea.startMeasuring(),
  });
  const { showHint } = controlArea;
  const gamePaste = makeGamePaste({
    page: document,
    container,
    game,
    projection: () => worldPkg && projectionOf(worldPkg.manifest),
    mapAt: (x, z) => loadArea.mapAt(x, z),
    allPlaces: mapArea.allPlaces,
    free: () => loaded && !!jumps.teleporter && !renderer.xr.isPresenting && !viewCovered() && !pause.on && !bench.running && !game.designer?.on && !houseArea.placingHouse(),
    busy: (s) => splitMaps.busy(s) || splitMaps.asked(s) || splitVehicles.busy(s),
    coversMap: () => mapCovered() || pause.on || bench.running,
    teleports: () => jumps.count,
    plugins,
    teleport: (s, ...at) => (split.on ? splitMaps.teleport(s, at[0], at[1], at[2]) : jumps.to(...at)),
    say: (s, text) => void (splitMaps.say(s, text) || hud.setNote(text)),
    unsay: (text) => hud.replaceNote(text, ''),
    signal,
  });

  // ---------------------------------------------------------------- per frame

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
    pause,
    keys,
    showHint,
    playerPosition,
    overHouse: houseArea.overHouse,
    placing,
    alive,
    toggleDriving,
  });
  const waitForData = makeGameDataWait({ options, container, game, signal, jumps: (s) => splitMaps.jumps(s) });

  /** Whether `load` has finished (the loading screen is gone): the frame loop then marks the first frame and the first drivable moment. */
  let loaded = false;

  const frameArea = makeGameFrame({
    watchPaste: () => gamePaste.watch(),
    options,
    game,
    signal,
    renderer,
    drawn,
    pixelRatio,
    scene,
    eyeHeight: EYE_HEIGHT,
    graphics,
    touch,
    inputHold,
    hud,
    locationHud,
    version,
    aimEl,
    previewEl,
    engineSound,
    menu,
    settingsPage,
    confirmDialog,
    boardDialog,
    playersDialog,
    prefs,
    jumps,
    houseArea,
    objectArea,
    vehicleArea,
    walkArea,
    controlArea,
    displayArea,
    benchArea,
    loadArea,
    placeArea,
    pause,
    split,
    hills,
    splitGuides: makeSplitGuides({ container, game, options: () => prefs.options(), minimap, locationHud, navOf: splitMaps.navOf, height: (s) => splitFly.flight(s)?.height ?? 0 }),
    splitMaps,
    splitFly,
    splitVehicles,
    splitRace,
    openPicture,
    waitForData,
  });
  const { measure } = frameArea;
  renderer.setAnimationLoop(frameArea.frame);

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
      settings: { get: () => cloneSettings(prefs.settings), options: () => prefs.own(), apply: (s) => applySettings(cloneSettings(s)) },
      note: (text) => {
        hud.setNote(text);
        if (game.nav?.mapOpen) game.nav.mapScreen?.say(text);
      },
      openMenuPage,
      position() {
        const p = scenery && playerPosition();
        return p ? lv95Of(scenery!.origin, p.x, p.z) : undefined;
      },
      playing() {
        if (!loaded || !playerPosition()) return undefined;
        const { races, designer, nav, objectEditor, driving, ride, walker } = game;
        const run = races?.run;
        return playingMode({
          racing: !!run && !run.finished && !run.out,
          // (while a counted run or its result shows, the map edits no race)
          designing: !!designer?.on || (!!nav?.mapOpen && !!races?.editor && (!run || races.testing)),
          placing: placing() || (!!nav?.mapOpen && !!objectEditor?.isOpen),
          driving: !!driving?.active,
          onTrain: !!ride,
          flying: !!walker?.fly,
        });
      },
      showOnMap: mapArea.showOnMap,
      teleport,
      openPicture: openPicture.open,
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
    void vehicleArea.prepare(seat).catch((err: unknown) => console.warn('[viewer] the vehicles are not ready:', err));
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
    jumps.jumpWait.end();
    listening.abort();
    if (document.pointerLockElement === renderer.domElement) document.exitPointerLock();
    await renderer.xr.getSession()?.end().catch(() => undefined);
    keyboard.dispose();
    touch.dispose();
    confirmDialog.dispose();
    boardDialog.dispose();
    playersDialog?.dispose();
    splitRace.dispose();
    split.dispose();
    splitMaps.dispose();
    splitVehicles.dispose();
    hills.dispose();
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
    container.classList.remove('yourmap-game', HELD_CLASS, 'driving', 'gamepad', 'settings-open', 'cursor-idle', PAUSED_CLASS, SPLIT_CLASS);
  }

  const handle: GameHandle = {
    ready,
    dispose,
    benchmark: startBenchmark,
    holdInput,
    openPicture: openPicture.open,
    shownExtraObjects: () => objectArea.shownExtraObjects(),
    openGarages(which) {
      if (which) {
        garagesAllowed = which;
        worldPkg?.allowGarages(which);
      }
      return worldPkg?.garages?.list ?? [];
    },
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
      pause,
      split,
      splitMaps,
      splitRace,
      hills,
      openPicture,
      toggleDriving,
      measure,
      onAction: (a) => controlArea.onAction(seat, a),
      stats: frameArea.stats,
    }),
  };
  return handle;
}
