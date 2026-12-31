/**
 * The viewer's settings (pure, no DOM): the input bindings and the look and
 * stick options, kept in the browser's `localStorage` under one versioned key.
 * Only differences from the defaults are stored, so a later change of a
 * default reaches everyone who did not change that binding. Loading never
 * throws: unknown actions and malformed entries are left out (with a
 * warning), and data of an unknown version gives the defaults.
 */
import { HILL_STRENGTHS } from './jump-hill.ts';
import { LEGACY_SETTINGS_KEY, readMigrated, SETTINGS_KEY } from './storage-keys.ts';
import { CAR_TOP_SPEED, RACE_TOP_SPEED_KMH } from './car-specs.ts';
import { DEFAULT_QUALITY, DETAIL_OFF, QUALITIES, type Quality } from './graphics.ts';
import { isSlug } from '../../tools/lib/slug.ts';
import { ACTIONS, actionSpec, canBind, cloneBindings, defaultBinding, defaultBindings, findConflicts, keyName, MAX_KEYS, MAX_PAD_SOURCES, padName, parsePad, RESERVED_KEYS, type ActionId, type Bindings, type Field } from './bindings.ts';

export { CAR_TOP_SPEED, RACE_TOP_SPEED_KMH };

export const SETTINGS_VERSION = 1;

export interface Options {
  /** Mouse look speed, × the built-in rate. */
  mouseLook: number;
  /** Moving the mouse up looks down. */
  invertMouseY: boolean;
  /** Right-stick look speed (turn and up / down), × the built-in rate. */
  padLook: number;
  /** Left-stick walking and flying speed, × (full stick still runs with RT). */
  padMove: number;
  /** Left-stick steering sensitivity: lower is gentler around the centre, full stick still gives full lock. */
  padSteer: number;
  /** Response-curve exponents of the sticks (1 linear; higher: finer near the centre). */
  moveCurve: number;
  lookCurve: number;
  /** Pushing the right stick up looks down. */
  invertY: boolean;
  /** Radial stick dead zone, fraction of full deflection. */
  deadZone: number;
  /** World packages: the ground's look (Y cycles it, also on the page): 0 the game look (land cover, trees), 1 the aerial imagery of the low set, 2 of the high set (GROUND_LOOKS). */
  groundLook: number;
  /** The building look (toggled with its key, not on the page): 0 facades, 1 coloured, 2 plain (BUILDING_LOOKS). */
  buildingLook: number;
  /** Snow on the land, the roofs, the trees and the street objects in the game look ("Xmas Edition"); the look only, grip and collisions stay. */
  xmasEdition: boolean;
  /** The weather: a closed grey sky and falling snow instead of the sunny day; the look only, grip and speed stay. */
  snowing: boolean;
  /** The low sun of the evening instead of the late morning's; the look only. The night and falling snow win over it. */
  evening: boolean;
  /** Night instead of day, with the headlights on; the look only, as the weather. */
  night: boolean;
  /** The leaves of the broadleaf trees in the game look: an index into TREE_SEASONS (0 automatic: winter with the Xmas Edition, else summer). The look only: places, trunks and collisions stay. */
  treeSeason: number;
  /** The frame-rate box at the top left (H does not touch it; its own key and its × do). */
  showStats: boolean;
  /** How much key help is on screen (H steps through it): 2 the full help, 1 only the driving keys line, 0 none . */
  helpLevel: number;
  /** The notes at the top: 0 all, 1 without the key hints that show up on their own (the start, getting in and out of the car, a gamepad connected), 2 none. */
  notes: number;
  /** The notes that go by themselves after a few seconds (`Hud.setShortNote`), whatever `notes` says. */
  shortNotes: boolean;
  /** The coordinates line (WGS84, LV95 and height). */
  showCoords: boolean;
  /** The location line (address, street, motorway and exit, locality) of world packages with the address layer. */
  showAddress: boolean;
  /** The minimap at the bottom right while driving (close up) and flying (zoomed out). */
  minimap: boolean;
  /** The compass tape at the top while flying. */
  compass: boolean;
  /** The speed while the player goes with a train. */
  trainSpeed: boolean;
  /** The map always marks the removed trees and buildings; off: only on request, with the race designer's "Remove object" tool. */
  showRemoved: boolean;
  /** The trunks of the game look's trees stop the walker and the car (flying never collides); in races they always do. */
  treeCollisions: boolean;
  /** Free drives: how many of the parked cars stand along town streets: 0 many, 1 few (the default), 2 none (graphics.ts `PARKED_CARS_CHOICES`). */
  parkedCars: number;
  /** Free drives: the guardrails of bridges and the walls beside the roads stop the vehicle; in races they always do. */
  guardrails: boolean;
  /** Free drives: the trees and mounds of roundabouts stand (and later the humps of the roads); off: a clear, level way. */
  roadHumps: boolean;
  /** Trains wait at the stations and can be started, on maps with railway tracks. */
  trains: boolean;
  /** Races: parked cars, street lamps and the like stand and stop the vehicle (a race class of its own); off (arcade): they are gone while racing. */
  realisticRaces: boolean;
  /** Races: a translucent ghost car replays the best run. */
  ghostCar: boolean;
  /** Race starts show (`raceStarts` says where); off: only that of the race that the player chose on the map (race-choice.ts). */
  showRaceStarts: boolean;
  /** Where race starts show in the world and on the minimap: 0 only near them (within `raceStartsRange`), 1 everywhere (RACE_STARTS_CHOICES). */
  raceStarts: number;
  /** How near a race start must be to show, m (with `raceStarts` 0). */
  raceStartsRange: number;
  /** The car's top speed on paved roads, km/h (other surfaces scale with it); not in races (`RACE_TOP_SPEED_KMH`). */
  carTopSpeed: number;
  /** The motorbike's top speed on paved roads, km/h (other surfaces scale with it); not in races (`RACE_TOP_SPEED_KMH`). */
  bikeTopSpeed: number;
  /** The vehicle one gets into: 0 the car, 1 the motorbike, 2 the go-kart (VEHICLE_CHOICES; the switch key changes it). */
  vehicle: number;
  /** How strong the hill is that one puts in front of the vehicle: the index in `HILL_STRENGTHS` (jump-hill.ts; its key changes it). */
  hillStrength: number;
  /**
   * How the car and the motorbike look: the id of a built-in look (CAR_LOOKS, BIKE_LOOKS) or of a vehicle from a model
   * file (vehicle-list.ts). An id that is not there now is kept, and shows a built-in one. Only the look: all drive the same.
   */
  carModel: string;
  bikeModel: string;
  /** The paint of the car, of the motorbike and of the go-kart: an sRGB colour (0xRRGGBB), or `MODEL_COLOUR` (-1): the colour of the model (vehicle-paint.ts). Only the look. */
  carPaint: number;
  bikePaint: number;
  kartPaint: number;
  /** Driving sounds (engine, tyres, wind) on or off. */
  sound: boolean;
  /** Their volume, 0–1. */
  soundVolume: number;
  /** The engine of the car, of the motorbike and of the go-kart: an index into engine-sound.ts `engineChoices`; past the end, the first. */
  carSound: number;
  bikeSound: number;
  kartSound: number;
  /** Flying speed over the map, km/h (the run key multiplies it by five, up to FLY_SPEED_MAX). */
  flySpeed: number;
  /** Graphics quality: an index into graphics.ts QUALITIES (0 lowest … 3 high); the quality key cycles it. */
  quality: number;
  /** Render resolution, × the screen's (pixel ratio capped at 2): below 1 draws fewer pixels and scales them up. */
  resolution: number;
  /** Draws fewer pixels than `resolution` says while the game runs slowly, and all of them when there is time (auto-resolution.ts). */
  autoResolution: boolean;
  /** The game look's trees (3D trees and the cards beyond them). */
  trees: boolean;
  /** How many 3D trees and cards, and how far: a detail level (`DETAIL_OPTIONS`) without off (the `trees` switch is off). */
  treeDetail: number;
  /** The grass at the camera in the game look: a detail level (`DETAIL_OPTIONS`). */
  grassDetail: number;
  /** Streets, lawns, walls and roofs with photographs of real ones (medium and high; photo-surfaces.ts). */
  surfaces: boolean;
  /** Real leaves, needles and bark on the trees near the player (medium and high; leafy-trees.ts). */
  photoLeaves: boolean;
  /** Kerbs with raised pavements along the streets of towns (medium and high; sidewalks.ts). */
  pavements: boolean;
  /** Road signs, covers in the road and bins in towns (medium and high), and the nearest parked cars in detail (street-details.ts). */
  streetDetails: boolean;
  /** The soft shade on the ground at the foot of buildings (medium and high; foot-shade.ts). */
  softShade: boolean;
  /** The clouds (and their shadows) and the haze of medium and high; off: a clear sky. */
  sky: boolean;
  /** Real clouds from photographs of the sky, by day (medium and high; sky-photo.ts). */
  photoSky: boolean;
  /** Houses, trees and bridges mirrored in the water near the player (medium and high; water-mirror.ts). */
  waterMirror: boolean;
  /** The distant buildings: simple boxes beyond the detailed ones. */
  farBuildings: boolean;
  /** Sun shadows (medium and high have them; low and lowest never). */
  shadows: boolean;
  /** Smoothed edges (multisampling); takes effect at the next start of the game. */
  antialias: boolean;
}

/**
 * The help level after a press of the help key. `shown` is the level on screen now (the full help also hides while the
 * mouse is locked). Driving steps full → driving keys only → none → full; on foot the driving keys line is not on screen,
 * so the key just hides or shows the full help.
 */
export function nextHelpLevel(shown: number, driving: boolean): number {
  if (!driving) return shown >= 2 ? 1 : 2;
  return shown <= 0 ? 2 : shown - 1;
}

/** The `raceStarts` choices. */
export const RACE_STARTS_CHOICES = ['nearby', 'everywhere'] as const;

/** How far race starts show, m: the range with "only nearby", undefined (no limit) with "everywhere", and with the starts off: the start of the chosen race shows from everywhere. */
export const raceStartsReach = (o: Pick<Options, 'showRaceStarts' | 'raceStarts' | 'raceStartsRange'>): number | undefined => (!o.showRaceStarts || RACE_STARTS_CHOICES[o.raceStarts] === 'everywhere' ? undefined : o.raceStartsRange);

/** The `treeSeason` choices (stored by index: add new ones at the end). */
export const TREE_SEASONS = ['auto', 'summer', 'winter'] as const;
export type TreeSeason = Exclude<(typeof TREE_SEASONS)[number], 'auto'>;

/** The season the trees show: the chosen one, or with "automatic" winter in the Xmas Edition and summer otherwise. */
export function treeSeason(o: Pick<Options, 'treeSeason' | 'xmasEdition'>): TreeSeason {
  const chosen = TREE_SEASONS[o.treeSeason] ?? 'auto';
  return chosen === 'auto' ? (o.xmasEdition ? 'winter' : 'summer') : chosen;
}

/** The vehicles in the order of the `vehicle` option. */
export const VEHICLE_CHOICES = ['car', 'bike', 'kart'] as const;
/** The vehicle chosen in the settings. */
export const chosenVehicle = (o: Pick<Options, 'vehicle'>): (typeof VEHICLE_CHOICES)[number] => VEHICLE_CHOICES[o.vehicle] ?? 'car';
/** The ids of the car's own looks. */
export const CAR_LOOKS = ['coupe'] as const;
/** The ids of the motorbike's own looks, in the order of `bikeLook`, the number that earlier versions saved. */
export const BIKE_LOOKS = ['motocross', 'naked'] as const;
export type BikeLook = (typeof BIKE_LOOKS)[number];
/** The built-in motorbike for a `bikeModel`: itself, or the first in place of one from a file. */
export const builtInBike = (id: string): BikeLook => BIKE_LOOKS.find((look) => look === id) ?? BIKE_LOOKS[0];
/** A colour option that keeps the colour of the model. */
export const MODEL_COLOUR = -1;
/** The speed the built-in motorbike reaches on paved roads, km/h (as bike.ts BIKE_TOP_SPEED). */
export const BIKE_TOP_SPEED_KMH = 100;
/** The fastest flight, km/h, with or without the run key. */
export const FLY_SPEED_MAX = 2000;
/** The steps of the faster / slower flying keys, km/h. */
export const FLY_SPEEDS: readonly number[] = [20, 40, 70, 100, 144, 200, 300, 500, 700, 1000, 1500, 2000];

/** The next flying speed above (`dir` 1) or below (-1) `kmh` on the ladder. */
export function stepFlySpeed(kmh: number, dir: 1 | -1): number {
  if (dir > 0) return FLY_SPEEDS.find((v) => v > kmh + 0.5) ?? FLY_SPEEDS[FLY_SPEEDS.length - 1]!;
  return FLY_SPEEDS.findLast((v) => v < kmh - 0.5) ?? FLY_SPEEDS[0]!;
}

export const DEFAULT_OPTIONS: Readonly<Options> = { mouseLook: 1, invertMouseY: false, padLook: 1, padMove: 1, padSteer: 1, moveCurve: 1.5, lookCurve: 2, invertY: false, deadZone: 0.15, groundLook: 0, buildingLook: 0, xmasEdition: false, snowing: false, evening: false, night: false, treeSeason: 0, showStats: true, helpLevel: 1, notes: 0, shortNotes: true, showCoords: false, showAddress: true, minimap: true, compass: true, trainSpeed: true, showRemoved: false, treeCollisions: true, parkedCars: 1, guardrails: true, roadHumps: false, trains: true, realisticRaces: false, ghostCar: true, showRaceStarts: true, raceStarts: 0, raceStartsRange: 50, carTopSpeed: RACE_TOP_SPEED_KMH, bikeTopSpeed: RACE_TOP_SPEED_KMH, vehicle: 0, hillStrength: 4, carModel: 'coupe', bikeModel: 'motocross', carPaint: MODEL_COLOUR, bikePaint: MODEL_COLOUR, kartPaint: MODEL_COLOUR, sound: true, soundVolume: 0.6, carSound: 0, bikeSound: 0, kartSound: 0, flySpeed: 144, quality: 3, resolution: 1, autoResolution: false, trees: true, treeDetail: 0, grassDetail: 0, surfaces: true, photoLeaves: true, pavements: true, streetDetails: true, softShade: true, sky: true, photoSky: true, waterMirror: true, farBuildings: true, shadows: true, antialias: true };

/**
 * The defaults of a device: those above, with the quality that this device starts on (graphics.ts `deviceQuality`),
 * and without the help of the keys and the frame rate where the first pointer is a finger.
 * Stored settings are the differences from these, so the device's own default is never written, and a chosen quality
 * always is when it differs from it.
 */
export const defaultOptions = (quality: Quality = DEFAULT_QUALITY, coarsePointer = false): Readonly<Options> => ({ ...DEFAULT_OPTIONS, quality: QUALITIES.indexOf(quality), ...(coarsePointer ? { helpLevel: 0, showStats: false } : {}) });

/** Ranges of the number options (the settings page's sliders); `colour`: a whole number 0xRRGGBB or `MODEL_COLOUR` (a colour picker); `id`: the id of a vehicle. */
export const OPTION_RANGES: Readonly<Record<keyof Options, { min: number; max: number; step: number } | 'boolean' | 'colour' | 'id'>> = {
  mouseLook: { min: 0.2, max: 3, step: 0.05 },
  invertMouseY: 'boolean',
  padLook: { min: 0.2, max: 1.5, step: 0.05 },
  padMove: { min: 0.2, max: 1, step: 0.05 },
  padSteer: { min: 0.2, max: 1.5, step: 0.05 },
  moveCurve: { min: 1, max: 3, step: 0.1 },
  lookCurve: { min: 1, max: 3, step: 0.1 },
  invertY: 'boolean',
  deadZone: { min: 0.05, max: 0.4, step: 0.01 },
  groundLook: { min: 0, max: 2, step: 1 },
  buildingLook: { min: 0, max: 2, step: 1 },
  xmasEdition: 'boolean',
  snowing: 'boolean',
  evening: 'boolean',
  night: 'boolean',
  treeSeason: { min: 0, max: TREE_SEASONS.length - 1, step: 1 },
  showStats: 'boolean',
  helpLevel: { min: 0, max: 2, step: 1 },
  notes: { min: 0, max: 2, step: 1 },
  shortNotes: 'boolean',
  showCoords: 'boolean',
  showAddress: 'boolean',
  minimap: 'boolean',
  compass: 'boolean',
  trainSpeed: 'boolean',
  showRemoved: 'boolean',
  treeCollisions: 'boolean',
  parkedCars: { min: 0, max: 2, step: 1 },
  guardrails: 'boolean',
  roadHumps: 'boolean',
  trains: 'boolean',
  realisticRaces: 'boolean',
  ghostCar: 'boolean',
  showRaceStarts: 'boolean',
  raceStarts: { min: 0, max: 1, step: 1 },
  raceStartsRange: { min: 10, max: 2000, step: 10 },
  carTopSpeed: { min: 50, max: 400, step: 10 },
  bikeTopSpeed: { min: 50, max: 300, step: 10 },
  vehicle: { min: 0, max: VEHICLE_CHOICES.length - 1, step: 1 },
  hillStrength: { min: 0, max: HILL_STRENGTHS.length - 1, step: 1 },
  carModel: 'id',
  bikeModel: 'id',
  carPaint: 'colour',
  bikePaint: 'colour',
  kartPaint: 'colour',
  sound: 'boolean',
  soundVolume: { min: 0.05, max: 1, step: 0.05 },
  carSound: { min: 0, max: 15, step: 1 },
  bikeSound: { min: 0, max: 15, step: 1 },
  kartSound: { min: 0, max: 15, step: 1 },
  flySpeed: { min: 20, max: FLY_SPEED_MAX, step: 10 },
  quality: { min: 0, max: 3, step: 1 },
  resolution: { min: 0.25, max: 1, step: 0.05 },
  autoResolution: 'boolean',
  trees: 'boolean',
  treeDetail: { min: 0, max: DETAIL_OFF - 1, step: 1 },
  grassDetail: { min: 0, max: DETAIL_OFF, step: 1 },
  surfaces: 'boolean',
  photoLeaves: 'boolean',
  pavements: 'boolean',
  streetDetails: 'boolean',
  softShade: 'boolean',
  sky: 'boolean',
  photoSky: 'boolean',
  waterMirror: 'boolean',
  farBuildings: 'boolean',
  shadows: 'boolean',
  antialias: 'boolean',
};

/**
 * The options that are a detail level: an index into graphics.ts `DETAIL_CHOICES`, 0 "as the quality level" (the
 * default), resolved with `detailLevel`. A switch saved before it became a level loads as "as the quality level" (on)
 * or off.
 */
export const DETAIL_OPTIONS: ReadonlySet<keyof Options> = new Set(['treeDetail', 'grassDetail']);

export interface Settings {
  bindings: Bindings;
  options: Options;
}

/** What is stored: the version and the differences from the defaults. */
export interface StoredSettings {
  version: number;
  bindings?: Partial<Record<ActionId, Partial<Record<Field, string[]>>>>;
  options?: Partial<Options>;
}

export const defaultSettings = (defaults: Readonly<Options> = DEFAULT_OPTIONS): Settings => ({ bindings: defaultBindings(), options: { ...defaults } });

const FIELDS: readonly Field[] = ['keys', 'neg', 'pad'];
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The stored form: only what differs from the defaults. */
export function toStored(s: Settings, defaults: Readonly<Options> = DEFAULT_OPTIONS): StoredSettings {
  const bindings: NonNullable<StoredSettings['bindings']> = {};
  for (const a of ACTIONS) {
    const d = defaultBinding(a.id);
    for (const f of FIELDS) {
      if (!sameList(s.bindings[a.id][f], d[f])) (bindings[a.id] ??= {})[f] = [...s.bindings[a.id][f]];
    }
  }
  const options: Partial<Options> = {};
  for (const k of Object.keys(DEFAULT_OPTIONS) as (keyof Options)[]) {
    if (s.options[k] !== defaults[k]) (options as Record<string, unknown>)[k] = s.options[k];
  }
  const out: StoredSettings = { version: SETTINGS_VERSION };
  if (Object.keys(bindings).length) out.bindings = bindings;
  if (Object.keys(options).length) out.options = options;
  return out;
}

/** Upgrades stored data of an older version, one version at a time (none yet: v1 is the first). */
const MIGRATIONS: Readonly<Record<number, (data: Record<string, unknown>) => Record<string, unknown>>> = {};

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** A valid entry for one list of an action, or why not. */
function checkList(id: ActionId, field: Field, value: unknown): string[] | string {
  const spec = actionSpec(id);
  if (!Array.isArray(value) || !value.every((x) => typeof x === 'string')) return 'not a list of strings';
  const list = [...new Set(value as string[])];
  if (field === 'pad') {
    if (!canBind(spec, 'pad') && list.length) return 'cannot be bound on the gamepad';
    if (list.length > (spec.kind === 'axis' ? MAX_PAD_SOURCES : 1)) return 'too many gamepad inputs';
    if (list.some((x) => !parsePad(spec.kind, x))) return 'malformed gamepad input';
    return list;
  }
  if (field === 'neg' && spec.kind !== 'axis' && list.length) return 'only axes have a second direction';
  if (!canBind(spec, 'keys') && list.length) return 'cannot be bound on the keyboard';
  if (list.length > MAX_KEYS) return 'too many keys';
  if (list.some((k) => !/^[A-Za-z0-9]{1,24}$/.test(k) || RESERVED_KEYS[k])) return 'malformed or reserved key';
  return list;
}

/**
 * Settings from stored (or imported) data. Never throws: what cannot be read
 * is left at its default and listed in `warnings`.
 */
export function fromStored(raw: unknown, defaults: Readonly<Options> = DEFAULT_OPTIONS): { settings: Settings; warnings: string[] } {
  const settings = defaultSettings(defaults);
  const warnings: string[] = [];
  if (!isRecord(raw)) return { settings, warnings: raw === undefined || raw === null ? [] : ['the saved settings are not an object; defaults used'] };
  let data = raw;
  let version = typeof data.version === 'number' ? data.version : NaN;
  while (version < SETTINGS_VERSION && MIGRATIONS[version]) data = { ...MIGRATIONS[version]!(data), version: ++version };
  if (version !== SETTINGS_VERSION) return { settings, warnings: [`settings of an unknown version (${String(raw.version)}); defaults used`] };
  /** The lists the stored data set (the user's own choices). */
  const own = new Set<string>();
  if (isRecord(data.bindings)) {
    for (const [id, entry] of Object.entries(data.bindings)) {
      if (!ACTIONS.some((a) => a.id === id)) {
        warnings.push(`unknown action "${id}"`);
        continue;
      }
      const spec = actionSpec(id as ActionId);
      if (!isRecord(entry) || spec.fixed) {
        warnings.push(`binding of "${id}" ignored`);
        continue;
      }
      for (const f of FIELDS) {
        if (!(f in entry)) continue;
        const list = checkList(id as ActionId, f, entry[f]);
        if (typeof list === 'string') warnings.push(`${id}.${f}: ${list}; default kept`);
        else {
          settings.bindings[id as ActionId][f] = list;
          own.add(`${id}.${f}`);
        }
      }
    }
    warnings.push(...yieldDefaults(settings.bindings, own));
  } else if (data.bindings !== undefined) warnings.push('bindings are not an object; defaults used');
  if (isRecord(data.options)) {
    for (const [k, v] of Object.entries(data.options)) {
      const ok = setOption(settings.options, k, v);
      if (!ok) warnings.push(`option "${k}" ignored`);
    }
  }
  return { settings, warnings };
}

/**
 * A default key or pad input that one of the user's own bindings already uses
 * (where both act) is taken from the action that still has its defaults: the
 * user's choice wins. This happens when a new version gives an action a
 * default the user had already chosen for another one (the map took M from
 * the colours: someone who had put M on another action keeps
 * it there, and the map is then reached with its on-screen button until a
 * key is set on the settings page). Changes `b`; returns warnings.
 */
function yieldDefaults(b: Bindings, own: ReadonlySet<string>): string[] {
  const warnings: string[] = [];
  for (const a of ACTIONS) {
    for (const f of FIELDS) {
      if (own.has(`${a.id}.${f}`)) continue;
      const list = b[a.id][f];
      for (let i = list.length - 1; i >= 0; i--) {
        const clash = findConflicts(b, { id: a.id, field: f, index: i }, list[i]!).find((c) => own.has(`${c.id}.${c.field}`));
        if (!clash) continue;
        const name = f === 'pad' ? padName(parsePad(a.kind, list[i]!)!) : keyName(list[i]!);
        warnings.push(`${a.id}: ${name} is used by your own binding of ${clash.id}, so ${a.id} lost it; set another one on the settings page`);
        list.splice(i, 1);
      }
    }
  }
  return warnings;
}

/** Sets one option from an untrusted value, clamped to its range; false when the name or type is wrong. */
function setOption(o: Options, name: string, v: unknown): boolean {
  // in earlier versions the ground was a switch between the imagery (the default then) and the game look, now the default: dropped quietly
  if (name === 'gameGround') return typeof v === 'boolean';
  // the motorbike's look was a number before there were vehicles from files
  if (name === 'bikeLook') {
    const look = typeof v === 'number' ? BIKE_LOOKS[v] : undefined;
    if (look) o.bikeModel = look;
    return !!look;
  }
  if (!Object.hasOwn(OPTION_RANGES, name)) return false;
  const key = name as keyof Options;
  const range = OPTION_RANGES[key];
  if (range === 'boolean') {
    if (typeof v !== 'boolean') return false;
    (o as unknown as Record<string, boolean>)[key] = v;
    return true;
  }
  if (range === 'id') {
    if (typeof v !== 'string' || !isSlug(v)) return false;
    (o as unknown as Record<string, string>)[key] = v;
    return true;
  }
  if (range === 'colour') {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < MODEL_COLOUR || v > 0xffffff) return false;
    (o as unknown as Record<string, number>)[key] = v;
    return true;
  }
  // a switch that became a detail level: on follows the quality level, off stays off
  if (typeof v === 'boolean' && DETAIL_OPTIONS.has(key)) v = v ? 0 : DETAIL_OFF;
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  if (key === 'hillStrength' && !HILL_STRENGTHS[v]) return false;
  (o as unknown as Record<string, number>)[key] = Math.min(range.max, Math.max(range.min, v));
  return true;
}

/** Some options from stored data, each checked as in `fromStored`; what is missing or cannot be read is as in `defaults`. */
export function readOptions<K extends keyof Options>(raw: unknown, keys: readonly K[], defaults: Partial<Options> = {}): Pick<Options, K> {
  const all: Options = { ...DEFAULT_OPTIONS, ...defaults };
  if (isRecord(raw)) for (const k of keys) if (Object.hasOwn(raw, k)) setOption(all, k, raw[k]);
  return Object.fromEntries(keys.map((k) => [k, all[k]])) as Pick<Options, K>;
}

/** The storage the settings live in; undefined where the browser blocks it (some private modes). */
export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function loadSettings(storage: SettingsStorage | undefined, defaults: Readonly<Options> = DEFAULT_OPTIONS): { settings: Settings; warnings: string[] } {
  if (!storage) return { settings: defaultSettings(defaults), warnings: [] };
  let text: string | null = null;
  try {
    text = readMigrated(storage, SETTINGS_KEY, LEGACY_SETTINGS_KEY);
  } catch {
    return { settings: defaultSettings(defaults), warnings: ['the browser did not let the page read its settings'] };
  }
  if (text === null) return { settings: defaultSettings(defaults), warnings: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { settings: defaultSettings(defaults), warnings: ['the saved settings are not valid JSON; defaults used'] };
  }
  return fromStored(raw, defaults);
}

/**
 * Saves the settings (removes the entry when everything is at its default); false when the browser refuses.
 * An entry under the old key is removed too, so a reset cannot bring old settings back on the next load.
 */
export function saveSettings(storage: SettingsStorage | undefined, s: Settings, defaults: Readonly<Options> = DEFAULT_OPTIONS): boolean {
  if (!storage) return false;
  const stored = toStored(s, defaults);
  try {
    storage.removeItem(LEGACY_SETTINGS_KEY);
    if (!stored.bindings && !stored.options) storage.removeItem(SETTINGS_KEY);
    else storage.setItem(SETTINGS_KEY, JSON.stringify(stored));
    return true;
  } catch {
    return false;
  }
}

/** URL parameters for options (they win over the stored settings for this visit; they are not saved). */
export const URL_OPTIONS: Readonly<Partial<Record<keyof Options, string>>> = { invertY: 'invertY', deadZone: 'deadZone', padLook: 'padLook', padSteer: 'padSteer', mouseLook: 'mouseLook', quality: 'quality', antialias: 'antialias', evening: 'evening' };

/** The options the URL sets explicitly (`?invertY=1`, `?padLook=0.5`, …); malformed values are ignored. */
export function urlOptions(params: URLSearchParams): Partial<Options> {
  const out: Options = { ...DEFAULT_OPTIONS };
  const set: Partial<Options> = {};
  for (const [key, param] of Object.entries(URL_OPTIONS) as [keyof Options, string][]) {
    if (!params.has(param)) continue;
    const text = params.get(param)!;
    const value = OPTION_RANGES[key] === 'boolean' ? (text === '1' || text === 'true' ? true : text === '0' || text === 'false' ? false : undefined) : text.trim() === '' ? undefined : Number(text);
    if (value !== undefined && setOption(out, key, value)) (set as Record<string, unknown>)[key] = out[key];
  }
  return set;
}

/** The options in effect: the stored ones, overridden by those the URL sets. */
export const effectiveOptions = (s: Settings, url: Partial<Options>): Options => ({ ...s.options, ...url });

/** A copy of settings (the page edits copies). */
export const cloneSettings = (s: Settings): Settings => ({ bindings: cloneBindings(s.bindings), options: { ...s.options } });
