/** What a host gives to `startGame` and gets from it (viewer/ENGINE.md): the options, the features and the handle. Hosts import them from `engine.ts`. */
import type { Garage } from './garage.ts';
import type { BenchmarkReport } from './benchmark-report.ts';
import type { BenchmarkOptions } from './benchmark-run.ts';
import type { CreditsSection } from './credits-page.ts';
import type { DataMessage } from './data-wait.ts';
import type { ExtraObject, ExtraObjects } from './extra-objects.ts';
import type { HouseSource } from './house-package.ts';
import type { Locale } from './i18n.ts';
import type { JumpScreen } from './jump-wait.ts';
import type { LandmarkSource } from './landmark-layer.ts';
import type { LastPlace, LastPlaceStore } from './last-place.ts';
import type { ColourMode } from './materials.ts';
import type { OpenPictureResult } from './game-open-picture.ts';
import type { PlacedObjectsStore } from './object-layer.ts';
import type { PictureRecipe } from './picture-recipe.ts';
import type { GamePlugin } from './plugins.ts';
import type { RoadStorage, RoadStore } from './road-design.ts';
import type { Options } from './settings.ts';
import type { UserStore } from './user-store.ts';
import type { VehicleSource } from './vehicle-list.ts';
import type { WorkCredit } from './works-credits.ts';
import type { TileSource } from './world-package.ts';

/** Where the house package is served, and whether to load its furniture: `interior.glb`, or the file that is named. */
export interface HouseOptions {
  /** Base URL of the package, ending in `/` (its manifest is `manifest.json` there). */
  url: string;
  interior: boolean | string;
}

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
   *
   * With `text` it is no jump: the game prepares something else (the split screen), and this whole sentence, in the
   * player's language, says what. For this the engine has a plain screen of its own when the method is missing.
   */
  jump?(label: string, text?: string): JumpScreen;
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
  /**
   * The game's name at the top of the help, shown as text, and in the names of saved pictures; undefined: "Swiss Drive Auto".
   */
  gameName?: string;
  /**
   * The address of the logo at the bottom left of the pictures that a player saves in the pause: an image with a size of
   * its own and a clear ground (PNG or SVG), from the page's own server or one that allows its use (CORS). Undefined:
   * no logo.
   */
  pictureLogo?: string;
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
  /**
   * Garages under the ground that one can drive and walk into (viewer/ENGINE.md, "Underground garages"), only on a map in
   * Swiss coordinates. An experiment: the format can change. Undefined: none, and nothing of them runs.
   */
  garages?: readonly Garage[];
  /** Where the settings and the best times are kept (local storage; undefined: for the visit only). */
  settingsStorage?: Storage;
  /**
   * The host's own defaults of the player's options, over those of the engine and of the device, for example
   * `{ carModel: 'ghepardo' }` for a car from its `vehicles`. What the player saved and what `visit` sets win.
   */
  defaults?: Partial<Options>;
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
  /**
   * Opens a picture that was saved in the pause: a file, or its recipe (`readRecipe`, for example from a list of your
   * own). The game pauses and shows the view as it was in the picture; what covers it closes. The player's own game waits
   * under it and is back after "Continue" or "Close". Resolves when the place is loaded, with what is different or missing,
   * or with why it was not opened; then nothing has changed.
   */
  openPicture(picture: Blob | PictureRecipe): Promise<OpenPictureResult>;
  /** The extra objects (`extraObjects`) that are drawn now, the nearest first: for credits of the host's own. */
  shownExtraObjects(): readonly ExtraObject[];
  /**
   * The underground garages that are open now. With `which`, only these may be open from now on: `'all'` (as at the start), or
   * those with one of these ids (of the object, or of a `Garage` in `garages`) or keys (`garageKey`). Before the map is loaded
   * it counts too. One closes only when nobody is in it, so it can be in the answer for a while.
   */
  openGarages(which?: 'all' | readonly string[]): readonly { id: string; key?: string }[];
  /** The console and test handle (the local app puts it on `window.vt`); its members are not a stable API. */
  readonly debug: Record<string, unknown>;
  /**
   * Runs the benchmark (viewer/ENGINE.md, "Benchmark") once the game is ready: the three parts of the map, the sweep
   * or an own route. Resolves with the report, which is also saved in the user store's `benchmarks` (or offered as a
   * download) unless `save: false`; rejects when it cannot run (a race, no map) or is stopped.
   */
  benchmark(options?: BenchmarkOptions): Promise<BenchmarkReport>;
}
