/**
 * The settings in the game: what is loaded at the start, what each change does at once (the picture, the ground, the
 * buildings, the vehicles, the help, the sound), and the keys that change one setting and remember it. The settings
 * themselves are in settings.ts, their page in settings-page.ts.
 */
import type { Object3D, WebGLRenderer } from 'three';
import { AutoResolution } from './auto-resolution.ts';
import type { SweepItem } from './benchmark-report.ts';
import type { ActionId, Bindings } from './bindings.ts';
import { readKeyboardLayout } from './control-text.ts';
import { helpHidden, renderDriveKeys, renderHelp, renderPadLayout, renderTrainKeys, type TrainLine } from './controls-help.ts';
import type { Driving } from './drive.ts';
import { ENGINE_OPTION, engineChoices, nextEngine, type EngineSound } from './engine-sound.ts';
import type { GameFeatures, GameHandle, VisitOptions } from './game.ts';
import { physicsOf } from './game-races.ts';
import type { Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import type { PadOptions } from './gamepad.ts';
import { DEFAULT_QUALITY, deviceQuality, nextQuality, QUALITIES, type Quality } from './graphics.ts';
import type { Hud } from './hud.ts';
import { MOUSE_SENSITIVITY } from './input.ts';
import { lookOf } from './light-looks.ts';
import type { Graphics } from './lighting.ts';
import { t, type EngineKey } from './locale.ts';
import { obstacleRules, type ObstacleMode } from './obstacles.ts';
import type { PluginHost } from './plugins.ts';
import { BUILDING_LOOKS, type BuildingStyle, GROUND_LOOKS, nextBuildingStyle, nextGroundLook, startBuildingStyle } from './scenery.ts';
import { BIKE_TOP_SPEED_KMH, builtInBike, CAR_TOP_SPEED, chosenVehicle, defaultOptions, effectiveOptions, FLY_SPEED_MAX, loadSettings, nextHelpLevel, saveSettings, stepFlySpeed, treeSeason, VEHICLE_CHOICES, type Options, type Settings } from './settings.ts';
import { SplitChoices } from './split-choice.ts';
import { SplitPeople } from './split-people.ts';
import type { VehicleKind } from './vehicle.ts';
import type { VehicleList } from './vehicle-list.ts';
import { paintOf, paintVehicle } from './vehicle-paint.ts';
import type { GroundLookId } from './world-package.ts';

const FLY_SPEED = 4;
/** Shift multiplies any fly speed by FAST_FLY (over the map the speed is the `flySpeed` option, up to FLY_SPEED_MAX). */
export const FAST_FLY = 5;

/** The settings of the player, and those of this visit. */
export interface GameSettings {
  /** The defaults here: a phone starts on the lowest quality (graphics.ts `deviceQuality`), and a device used with a finger without the key help and the frame rate, which would lie over the picture; what is saved, or a visit's quality, wins. */
  readonly defaults: Readonly<Options>;
  /** The player's settings (the URL's options win over them for this visit, see settings.ts). */
  settings: Settings;
  /** The options that the visit sets. */
  readonly url: Partial<Options>;
  /** Those of a picture that is opened, for as long as it shows (`showPicture`); never saved. */
  view: Partial<Options> | undefined;
  /** The player's options now, with those of the visit: what plugins get, and what the player's vehicles show. */
  own(): Options;
  /** The options that the game shows now: the player's, and over them those of an opened picture. */
  options(): Options;
}

/** Reads the saved settings (before the renderer: its antialiasing, resolution and quality). `defaults`: those of the host, over the device's. */
export function loadGameSettings({ storage, visit, coarsePointer, defaults: ofHost = {} }: { storage: Storage | undefined; visit: Pick<VisitOptions, 'settings' | 'quality'>; coarsePointer: boolean; defaults?: Partial<Options> }): GameSettings {
  const defaults: Readonly<Options> = { ...defaultOptions(deviceQuality({ coarsePointer, width: window.screen.width, height: window.screen.height }), coarsePointer), ...ofHost };
  const stored = loadSettings(storage, defaults);
  // e.g. a saved binding that keeps a key a newer default wanted (settings.ts)
  if (stored.warnings.length) console.warn(`[viewer] saved settings: ${stored.warnings.join('; ')}`);
  /** The visit's own quality (`?quality=lowest`), held like the URL's options: shown on the settings page as set by the address. */
  const visitQuality = QUALITIES.indexOf((visit.quality ?? '').trim().toLowerCase() as Quality);
  const url: Partial<Options> = { ...(visit.settings ?? {}), ...(visitQuality >= 0 ? { quality: visitQuality } : {}) };
  return {
    defaults,
    settings: stored.settings,
    url,
    view: undefined,
    own() {
      return effectiveOptions(this.settings, url);
    },
    options() {
      return this.view ? { ...this.own(), ...this.view } : this.own();
    },
  };
}

export { chosenVehicle };
/** The one that the switch-vehicle key takes after `kind`. */
export const nextVehicle = (kind: VehicleKind): VehicleKind => VEHICLE_CHOICES[(VEHICLE_CHOICES.indexOf(kind) + 1) % VEHICLE_CHOICES.length]!;

export const padOptions = (o: Options): Partial<PadOptions> => ({ deadZone: o.deadZone, moveCurve: o.moveCurve, lookCurve: o.lookCurve, invertY: o.invertY, lookSpeed: o.padLook, moveSpeed: o.padMove, steerSensitivity: o.padSteer });

/** How many pixels are drawn: the resolution setting, the automatic one while it is on with the share it draws, and the benchmark's. */
export interface DrawnPixels {
  resolution: number;
  auto: AutoResolution | undefined;
  share: number;
  sweepScale: number;
}

export interface GameSettingsHost {
  /** An element of the game's page, by its id. */
  $<T extends HTMLElement = HTMLElement>(id: string): T;
  game: Pick<GameState, 'disposed' | 'worldPkg' | 'scenery' | 'seats' | 'walker' | 'driving' | 'nav' | 'races' | 'removals' | 'objectScene'>;
  features: Pick<GameFeatures, 'imagery'>;
  renderer: WebGLRenderer;
  graphics: Graphics;
  hud: Hud;
  helpEl: HTMLElement;
  driveKeysEl: HTMLElement;
  engineSound: EngineSound;
  vehicles: VehicleList;
  plugins: PluginHost<GameHandle>;
  storage: Storage | undefined;
  prefs: GameSettings;
  /** The render resolution now. */
  drawn: DrawnPixels;
  /** The pixel ratio to draw with: the screen's and the render resolution. */
  pixelRatio(): number;
  /** What the benchmark's sweep has switched off now. */
  sweptOff: ReadonlySet<SweepItem>;
  /** The look of the buildings for this visit. */
  visitBuildings: string | null;
  /** Actions of features this game runs without. */
  hiddenActions(): ReadonlySet<ActionId>;
  /** Whether the house loaded to the end. */
  houseReady(): boolean;
  leaveTrain(): void;
  /** The key of an action for a note: the sign on a touch screen, else the key. */
  keys(id: ActionId): string;
}

export function makeGameSettings(host: GameSettingsHost) {
  const { $, game, features, renderer, graphics, hud, helpEl, driveKeysEl, engineSound, vehicles, plugins } = host;
  const { storage, prefs, drawn, pixelRatio, sweptOff, visitBuildings, hiddenActions, houseReady, leaveTrain, keys } = host;
  const options = () => prefs.options();
  /** Key names of the keyboard layout, where the browser tells them (Chromium). */
  let keyLayout: ReadonlyMap<string, string> | undefined;
  /** Building look; `visitBuildings` (facades, coloured, plain) sets it for one visit, else the stored choice, else facades (set once the settings are read). */
  let buildingStyle: BuildingStyle = 'facades';
  /** The speed of flying now, m/s. */
  let flySpeed = FLY_SPEED;

  /** The rules of the world in a picture that is opened, in place of those of the race. */
  let viewRules: ObstacleMode | undefined;

  /** The ground look of the settings last applied (see useSettings). */
  let storedGround = -1;
  /** The building look of the settings last applied. */
  let storedBuilding = -1;
  /** The quality last taken from the settings (a change on the settings page applies it; `visit.quality` holds otherwise). */
  let storedQuality = options().quality;

  /** While a picture is opened: what the game showed before it, and the settings then. */
  let own: { ground: GroundLookId | undefined; buildings: BuildingStyle; quality: Quality; settings: Settings } | undefined;

  /** What each player on the split screen drives (split-choice.ts). */
  const choices = new SplitChoices({
    people: new SplitPeople(storage),
    options: () => prefs.own(),
    vehicles,
    show(place) {
      const seat = game.seats[place];
      if (!seat) return;
      useVehicleLooks();
      useVehicleOptions(seat, options());
    },
  });

  /** The keys, the mouse and the gamepad of a person as the settings say. */
  function useControls({ desktop, gamepad, driveHud }: Pick<Seat, 'desktop' | 'gamepad' | 'driveHud'>): void {
    const { bindings } = prefs.settings;
    const o = options();
    desktop.bindings = bindings;
    desktop.sensitivity = MOUSE_SENSITIVITY * o.mouseLook;
    desktop.invertY = o.invertMouseY;
    gamepad.mapper.bindings = bindings;
    Object.assign(gamepad.mapper.options, padOptions(o));
    if (driveHud) driveHud.showMap = o.minimap;
  }

  /** Puts settings to use: the inputs, the help, the pad layout and the driving hints. */
  function useSettings(s: Settings): void {
    // (they count when the picture is closed)
    if (own) return void (prefs.settings = s);
    const before = options();
    const wasRealistic = before.realisticRaces;
    prefs.settings = s;
    const o = options();
    if (o.showRemoved !== before.showRemoved) game.removals?.refresh();
    game.nav?.mapScreen?.settingsChanged();
    for (const seat of game.seats) useControls(seat);
    hud.statsVisible = o.showStats;
    hud.notesOff = o.notes === 2;
    if (hud.notesOff) hud.setNote('');
    hud.shortOff = !o.shortNotes;
    if (hud.shortOff) hud.setShortNote('');
    // the full help also hides while the mouse is locked and in VR; the setting only says what H last chose
    if (o.helpLevel < 2) helpEl.hidden = true;
    else if (!renderer.xr.isPresenting && document.pointerLockElement !== renderer.domElement) helpEl.hidden = false;
    driveKeysEl.hidden = o.helpLevel < 1;
    // the ground look when it was changed on the settings page (not otherwise: `visit.ground` holds for the visit)
    if (o.groundLook !== storedGround) {
      storedGround = o.groundLook;
      const look = features.imagery ? (GROUND_LOOKS[o.groundLook] ?? 'game') : 'game';
      if (game.worldPkg && look !== game.worldPkg.look) showGround(look, false);
    }
    if (game.worldPkg) {
      const before = game.worldPkg.treesStand;
      game.worldPkg.showTrees = o.trees;
      if (game.worldPkg.treesStand !== before || o.realisticRaces !== wasRealistic) game.races?.classChanged();
      useDetails(game.worldPkg, o);
    }
    if (o.quality !== storedQuality) {
      storedQuality = o.quality;
      // Graphics keeps the desktop choice through a WebXR session and shows it afterwards
      graphics.setQuality(QUALITIES[o.quality] ?? DEFAULT_QUALITY);
    }
    useLight(o);
    useResolution(o);
    if (game.scenery) flySpeed = o.flySpeed / 3.6;
    usePhysics(o);
    useVehicleLooks();
    for (const seat of game.seats) useVehicleOptions(seat, o);
    // the lists and panels of races show the times and the estimate of the vehicle
    if (o.vehicle !== before.vehicle) game.races?.classChanged();
    engineSound.volume = o.sound ? o.soundVolume : 0;
    engineSound.choice = { car: o.carSound, bike: o.bikeSound, kart: o.kartSound };
    // the building look when it was changed on the settings page (not at the start: `visit.buildings` holds for the visit)
    if (o.buildingLook !== storedBuilding) {
      const first = storedBuilding < 0;
      storedBuilding = o.buildingLook;
      const look = BUILDING_LOOKS[o.buildingLook];
      if (!first && look && look !== buildingStyle) {
        // before the world is loaded (a plugin's settings at the start): the load puts it on
        if (!game.scenery) buildingStyle = look;
        else if (game.scenery.hasBuildingColours) buildingStyle = game.scenery.setBuildingStyle(look);
      }
    }
    renderHelpPanels(s.bindings);
    renderKeyLine();
  }

  /** The line of keys near a train or on it, in place of the one for driving. */
  let trainLine: { line: TrainLine; pad: boolean } | undefined;

  function renderKeyLine(): void {
    const { bindings } = prefs.settings;
    if (trainLine) renderTrainKeys(driveKeysEl, bindings, trainLine.line, trainLine.pad, keyLayout);
    else renderDriveKeys(driveKeysEl, bindings, keyLayout);
    driveKeysEl.classList.toggle('for-train', !!trainLine);
  }

  /** The line of keys for a train (undefined: none), with the names of the device in use. */
  function showTrainLine(line: TrainLine | undefined, pad: boolean): void {
    trainLine = line && { line, pad };
    renderKeyLine();
  }

  function useDetails(w: NonNullable<GameState['worldPkg']>, o: Options): void {
    w.farBuildings = o.farBuildings;
    w.treeDetail = o.treeDetail;
    w.grassDetail = o.grassDetail;
    w.pavements = o.pavements;
    w.softShade = o.softShade;
    w.photoLeaves = o.photoLeaves;
    w.streetDetails = o.streetDetails;
    w.treeSeason = treeSeason(o);
  }

  function useLight(o: Options): void {
    graphics.setShadows(o.shadows);
    graphics.setSky(o.sky);
    graphics.setSurfaces(o.surfaces);
    graphics.setSkyPhoto(o.photoSky);
    graphics.setWaterMirror(o.waterMirror);
    graphics.setSnow(o.xmasEdition ? 1 : 0);
    graphics.setLook(...lookOf(o));
  }

  function useResolution(o: Options): void {
    if (o.resolution === drawn.resolution && o.autoResolution === !!drawn.auto) return;
    drawn.resolution = o.resolution;
    drawn.auto = o.autoResolution ? new AutoResolution() : undefined;
    drawn.share = 1;
    // three.js refuses resizing while presenting and restores its old ratio afterwards: the session's end applies it
    if (renderer.xr.isPresenting) return;
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(window.innerWidth, window.innerHeight);
  }

  /**
   * Shows the world with the options of a picture that is opened, by the rules it was taken with, or as before
   * (undefined). Only what one sees: the vehicles, a race and the saved settings stay as they are.
   */
  function showPicture(view: { options: Partial<Options>; rules: ObstacleMode } | undefined): void {
    const w = game.worldPkg;
    own ??= { ground: w?.look, buildings: buildingStyle, quality: graphics.quality, settings: prefs.settings };
    const before = own;
    prefs.view = view?.options;
    viewRules = view?.rules;
    const o = options();
    const ground = view ? (features.imagery ? GROUND_LOOKS[o.groundLook] : 'game') : before.ground;
    if (w) {
      if (ground && ground !== w.look) w.setLook(ground);
      w.showTrees = o.trees;
      useDetails(w, o);
    }
    graphics.setQuality(view ? (QUALITIES[o.quality] ?? DEFAULT_QUALITY) : before.quality);
    useLight(o);
    useResolution(o);
    const buildings = view ? BUILDING_LOOKS[o.buildingLook] : before.buildings;
    if (buildings && buildings !== game.scenery?.buildingStyle && game.scenery?.hasBuildingColours) game.scenery.setBuildingStyle(buildings);
    usePhysics(o);
    if (view) return;
    own = undefined;
    // (a plugin changed them meanwhile)
    const { settings } = prefs;
    if (settings === before.settings) return;
    prefs.settings = before.settings;
    useSettings(settings);
  }

  /** The help and the pad layout; without a house (also: not loaded yet, or failed to load) they name none of its keys. */
  function renderHelpPanels(b: Bindings): void {
    // (`vehicle-look` is for the split screen, which has no help)
    const hide = helpHidden([...hiddenActions(), 'vehicle-look'], houseReady());
    renderHelp($<HTMLTableElement>('help-keys'), $('help-drive'), $('help-lock'), b, keyLayout, hide);
    renderPadLayout($<HTMLTableElement>('help-pad-keys'), b, hide);
    // the engine's own catalog text, with its <kbd> tags
    $('help-vr').innerHTML = t(houseReady() ? 'game.help.vr' : 'game.help.vrNoHouse');
  }

  /** Applies and saves settings (the settings page, plugins) and tells the plugins. */
  function applySettings(s: Settings): boolean {
    useSettings(s);
    const saved = saveSettings(storage, s, prefs.defaults);
    plugins.events.emit('settingsChanged', { settings: s, options: prefs.own() });
    return saved;
  }

  /** The first use of the settings; again with the key names of the keyboard, when the browser tells them. */
  function start(): void {
    useSettings(prefs.settings);
    buildingStyle = startBuildingStyle(visitBuildings, options().buildingLook);
    void readKeyboardLayout()
      .then((m) => {
        if (game.disposed || !m) return;
        keyLayout = m;
        useSettings(prefs.settings);
      })
      .catch(() => undefined);
  }

  /** Top speeds and tree collisions as `physicsOf` says, and the obstacles that stand (again when a race begins, changes its class or ends). */
  function usePhysics(o: Options): void {
    const p = physicsOf(o, !!game.races?.raceRules);
    if (game.worldPkg) {
      game.worldPkg.treeCollisions = p.treeCollisions;
      const mode = viewRules ?? game.races?.obstacleMode ?? 'free';
      const rules = obstacleRules(mode, o);
      // the benchmark's sweep takes some kinds away for one step, never in a race
      const gone = { share: 0, solid: false };
      const swept = mode === 'free' ? sweptOff : new Set<SweepItem>();
      game.worldPkg.setObstacles({ ...rules, ...(swept.has('lampsAndCars') ? { parkedCars: gone, streetLamps: gone } : {}), ...(swept.has('streetObjects') ? { streetFurniture: gone } : {}) }, mode === 'realistic', mode !== 'free');
      // a race is the same for everyone: no trains
      game.worldPkg.trains.enabled = o.trains && mode === 'free';
      if (!game.worldPkg.trains.enabled && !viewRules) leaveTrain();
      // nor the objects that this player placed
      if (game.objectScene) game.objectScene.shown = mode === 'free';
      // nor what nobody has reviewed
      if (game.worldPkg.landmarks) game.worldPkg.landmarks.previews = mode === 'free';
      // (before the vehicle stands at the start: the street is whole there)
      game.worldPkg.takeGarages();
    }
    for (const { driving } of game.seats) {
      if (!driving) continue;
      driving.car.topSpeedScale = p.carTopSpeed / CAR_TOP_SPEED;
      driving.bike.topSpeedScale = p.bikeTopSpeed / BIKE_TOP_SPEED_KMH;
    }
  }

  /**
   * The looks and the rear lights, on the vehicles of each player and on the ghost; the paint, and a look from a model
   * file, on the players' alone: the ghost is a built-in one, whoever drove the run. Also while a picture is opened, when
   * a model file was read for it: what the picture shows is not on them.
   */
  function useVehicleLooks(): void {
    const o = prefs.own();
    for (const seat of game.seats) {
      const { driving } = seat;
      if (!driving) continue;
      giveLooks(driving, optionsOf(seat, o));
      if (driving.active) tellVehicleProblem(driving.kind, optionsOf(seat, o));
    }
    if (game.races) {
      game.races.scene.ghost.setBikeLook(builtInBike(o.bikeModel));
      game.races.scene.ghost.night = o.night;
      game.races.scene.ghost.bike.xmas = game.races.scene.ghost.kart.xmas = o.xmasEdition;
    }
  }

  /** The looks that the settings `o` of the one who drives them ask for, on their vehicles. */
  function giveLooks(driving: Driving, o: Options): void {
    if (driving.setCarLook(vehicles.car(o.carModel))) graphics.adopt(driving.model.root, { lamps: 'vehicle' });
    if (driving.setBikeLook(vehicles.bike(o.bikeModel) ?? builtInBike(o.bikeModel))) graphics.adopt(driving.bikeModel.root, { lamps: 'vehicle' });
    driving.night = o.night;
    driving.bikeModel.xmas = driving.kartModel.xmas = o.xmasEdition;
    for (const [{ root }, key] of [[driving.model, 'carPaint'], [driving.bikeModel, 'bikePaint'], [driving.kartModel, 'kartPaint']] as const) paintVehicle(root, paintOf(key, o, vehicles.paint(key, o)));
  }

  /** The vehicles of `seat` that are not in use yet get their looks, once the files of these are read; resolves with the one that the person chose. */
  async function dressVehicles(seat: Seat, driving: Driving): Promise<Object3D> {
    const own = (): Options => optionsOf(seat, prefs.own());
    await Promise.all([vehicles.available('car', own().carModel), vehicles.available('bike', own().bikeModel)]);
    giveLooks(driving, own());
    return { car: driving.model, bike: driving.bikeModel, kart: driving.kartModel }[chosenVehicle(own())].root;
  }

  /** Says once, while driving, that the chosen vehicle cannot be shown; false when there is nothing to say. */
  function tellVehicleProblem(kind: VehicleKind, o: Options): boolean {
    if (kind === 'kart') return false;
    const name = vehicles.problemOf(kind, kind === 'car' ? o.carModel : o.bikeModel);
    if (name) hud.setNote(t('game.vehicle.failed', { name }));
    return !!name;
  }

  /** The settings, on the split screen with the vehicles that the player in `seat` chose. */
  function optionsOf(seat: Seat, o: Options): Options {
    return game.seats.length > 1 ? { ...o, ...choices.of(game.seats.indexOf(seat)) } : o;
  }

  /** What the player in `seat` drives, or what they chose while they do not. */
  const vehicleOf = (seat: Seat): VehicleKind => (seat.driving?.active ? seat.driving.kind : chosenVehicle(optionsOf(seat, options())));

  /** The vehicle that the person chose (switching mid-race restarts the race with the other one). */
  function useVehicleOptions(seat: Seat, o: Options): void {
    if (seat.driving?.switchTo(chosenVehicle(optionsOf(seat, o))) && game.races?.racing) game.races.restart();
  }

  /** The switch-vehicle key of `seat`: the next vehicle, remembered in the settings, or on the split screen in their own choice. */
  function switchVehicle(seat: Seat): void {
    if (game.seats.length > 1) return choices.step(game.seats.indexOf(seat), 'vehicle', 1);
    const kind = nextVehicle(chosenVehicle(prefs.settings.options));
    applySettings({ ...prefs.settings, options: { ...prefs.settings.options, vehicle: VEHICLE_CHOICES.indexOf(kind) } });
    hud.setNote(game.driving?.active ? t(`game.vehicle.now.${kind}`) : prefs.settings.options.notes === 0 ? t(`game.vehicle.chosenKeys.${kind}`, { keys: keys('drive') }) : t(`game.vehicle.chosen.${kind}`));
  }

  /** The key for the next engine sound of the vehicle in use, remembered in the settings; on foot it does nothing. */
  function nextEngineSound(): void {
    if (!game.driving?.active) return;
    if (!prefs.options().sound) return hud.setNote(t('game.sound.off'));
    const key = ENGINE_OPTION[game.driving.kind];
    const names = engineChoices(game.driving.kind, engineSound.packs);
    const choice = nextEngine(names.length, prefs.settings.options[key]);
    applySettings({ ...prefs.settings, options: { ...prefs.settings.options, [key]: choice } });
    hud.setNote(t('game.sound.now', { name: names[choice]! }));
  }

  /** The faster / slower flying keys: the next speed on the ladder, remembered in the settings. */
  function stepFlying(dir: 1 | -1): void {
    if (!game.scenery || !game.walker?.fly || game.driving?.active) return;
    const kmh = stepFlySpeed(prefs.settings.options.flySpeed, dir);
    const next = { ...prefs.settings, options: { ...prefs.settings.options, flySpeed: kmh } };
    applySettings(next);
    hud.setNote(t('game.fly.speed', { kmh, max: Math.min(kmh * FAST_FLY, Math.max(kmh, FLY_SPEED_MAX)) }));
  }

  /** The help key: the next help level, kept in the settings (see nextHelpLevel). */
  function stepHelp(): void {
    const level = prefs.settings.options.helpLevel;
    const shown = helpEl.hidden ? Math.min(level, 1) : level;
    const next = nextHelpLevel(shown, !!game.driving?.active);
    const s = { ...prefs.settings, options: { ...prefs.settings.options, helpLevel: next } };
    applySettings(s);
    helpEl.hidden = next < 2;
    // no note: the level is visible on screen and in Settings → World
  }

  /** Switches a display option on or off and remembers it in the settings. */
  function toggleOption(key: 'showStats' | 'showCoords' | 'showAddress' | 'treeCollisions', label: EngineKey): void {
    const next = { ...prefs.settings, options: { ...prefs.settings.options, [key]: !prefs.settings.options[key] } };
    applySettings(next);
    hud.setNote(t(next.options[key] ? 'game.toggle.on' : 'game.toggle.off', { label: t(label) }));
  }

  /** The note of a ground look. */
  const groundNote = (look: GroundLookId): string => t(`game.ground.${look}`);

  /** Shows a ground look on the world package and says so; `remember` keeps it in the settings. */
  function showGround(look: GroundLookId, remember: boolean): void {
    if (!game.worldPkg) return;
    const before = { trees: game.worldPkg.treesStand, obstacles: game.worldPkg.obstaclesStand };
    const shown = game.worldPkg.setLook(look);
    if (game.worldPkg.treesStand !== before.trees || game.worldPkg.obstaclesStand !== before.obstacles) game.races?.classChanged();
    const note = groundNote(shown);
    hud.setNote(!game.worldPkg.hasGround ? t('game.ground.noLandCover', { note }) : !game.worldPkg.looks.includes('low') ? t('game.ground.oneImagery', { note }) : note);
    if (!remember) return;
    const next = { ...prefs.settings, options: { ...prefs.settings.options, groundLook: GROUND_LOOKS.indexOf(shown) } };
    applySettings(next);
  }

  /** Y: the ground in the game look (land cover and trees), or the aerial imagery low or high; remembered in the settings. */
  function toggleGround(): void {
    if (!features.imagery) {
      hud.setNote(t('game.ground.noImagery', { note: groundNote('game') }));
      return;
    }
    if (!game.worldPkg) {
      hud.setNote(game.scenery ? t('game.ground.needsWorld') : t('game.ground.noWorld'));
      return;
    }
    showGround(nextGroundLook(game.worldPkg.look, game.worldPkg.looks), true);
  }

  /** The next look of the buildings, remembered in the settings. */
  function nextBuildings(): void {
    if (!game.scenery) return;
    if (!game.scenery.hasBuildingColours) {
      hud.setNote(t('game.buildings.noColours'));
      return;
    }
    buildingStyle = game.scenery.setBuildingStyle(nextBuildingStyle(buildingStyle, game.scenery.hasFacades));
    hud.setNote(
      buildingStyle === 'facades'
        ? game.worldPkg && game.worldPkg.facadeTiles === 0 && game.worldPkg.buildings > 0
          ? t('game.buildings.facadesRoofs')
          : t('game.buildings.facades')
        : buildingStyle === 'coloured'
          ? t('game.buildings.coloured')
          : t('game.buildings.plain'),
    );
    const next = { ...prefs.settings, options: { ...prefs.settings.options, buildingLook: BUILDING_LOOKS.indexOf(buildingStyle) } };
    applySettings(next);
  }

  /** The next graphics quality. */
  function stepQuality(): void {
    graphics.setQuality(nextQuality(graphics.quality));
    hud.setNote(t(`game.quality.note.${graphics.quality}`));
    // remembered in the settings, like the ground look (not while the address sets it for the visit)
    if ('quality' in prefs.url) return;
    storedQuality = QUALITIES.indexOf(graphics.quality);
    applySettings({ ...prefs.settings, options: { ...prefs.settings.options, quality: storedQuality } });
  }

  return {
    get keyLayout() { return keyLayout; },
    /** The look of the buildings now; the load of a world package sets what that has. */
    get buildingStyle() { return buildingStyle; },
    set buildingStyle(style: BuildingStyle) { buildingStyle = style; },
    /** The speed of flying now, m/s. */
    get flySpeed() { return flySpeed; },
    set flySpeed(speed: number) { flySpeed = speed; },
    start,
    applySettings,
    showPicture,
    renderHelpPanels,
    showTrainLine,
    usePhysics,
    useVehicleLooks,
    dressVehicles,
    useControls,
    useVehicleOptions,
    tellVehicleProblem,
    choices,
    optionsOf,
    vehicleOf,
    switchVehicle,
    nextEngineSound,
    toggleOption,
    toggleGround,
    nextBuildings,
    stepFlying,
    stepHelp,
    stepQuality,
  };
}
