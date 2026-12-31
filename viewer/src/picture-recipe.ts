/**
 * The recipe of a picture: everything that changes what one sees in a picture of the pause, as plain JSON with a version
 * number. It is saved inside the picture file (png-text.ts), so the file alone is enough to make the same picture again.
 * Pure: no page, no three.js, also for a server. The game fills it in (game-recipe.ts).
 *
 * - **Places** are in the coordinates of the map itself (`coordinates`: LV95 in Switzerland) with absolute heights, never
 *   relative to the ground, to the start block or to a version of the map. So a recipe opens on every version of the map,
 *   newer or older, with the same framing; `versions.map` only remembers which one it was.
 * - **Angles** are in degrees: `heading` clockwise from grid north, `pitch` up, `roll` to the right.
 * - **Reading** (`checkRecipe`, `readRecipe`) trusts nothing: each value is checked against its type and its range, what
 *   is not known is left out, and all else throws a `RecipeError`. A text in it is never HTML and never an address.
 * - **Later versions:** a new field is optional, so version 1 stays. `version` is raised when a field changes its meaning.
 */
import { formatId } from '../../tools/lib/format-id.ts';
import type { LocalFrame } from '../../tools/lib/tmerc.ts';
import type { VehicleKind } from './car-specs.ts';
import { asThing, type ObjectItem, type PlacedArea, type PlacedLine, type PlacedObject } from './object-doc.ts';
import { PICTURE_FORMATS, type PictureFormat } from './pause-picture.ts';
import { PngError, pngText, withPngText } from './png-text.ts';
import { isRunBuild } from './race-build.ts';
import { GATE_TONES, isObj, isSlug, type GateLook } from './race-model.ts';
import { RAMP_LIMITS } from './ramp.ts';
import { checkRoads, isCrossingChange, isStyleChange, ROADS_FORMAT, ROADS_VERSION, type CrossingChange, type RoadChange, type StyleChange } from './road-changes.ts';
import { MODEL_COLOUR, OPTION_RANGES, VEHICLE_CHOICES, type Options } from './settings.ts';

export const RECIPE_FORMAT = formatId('picture');
export const RECIPE_VERSION = 1;
/** The longest recipe, bytes; the longest file that is read. */
export const RECIPE_BYTES = 512 * 1024;
export const PICTURE_BYTES = 64 * 1024 * 1024;

// ---------------------------------------------------------------- the options

/** The options that change what a picture shows. */
export const PICTURE_OPTIONS = [
  'groundLook', 'buildingLook', 'xmasEdition', 'snowing', 'evening', 'night', 'treeSeason',
  'parkedCars', 'guardrails', 'roadHumps', 'trains', 'realisticRaces', 'ghostCar', 'showRaceStarts', 'raceStarts', 'raceStartsRange',
  'vehicle', 'carModel', 'bikeModel', 'carPaint', 'bikePaint', 'kartPaint',
  'quality', 'resolution', 'trees', 'treeDetail', 'grassDetail', 'surfaces', 'photoLeaves', 'pavements', 'streetDetails', 'softShade', 'sky', 'photoSky', 'waterMirror', 'farBuildings', 'shadows', 'antialias',
] as const satisfies readonly (keyof Options)[];
export type PictureOption = (typeof PICTURE_OPTIONS)[number];

/** The options that do not: the controls, the sounds, the panels (hidden in a picture), the map, what only the physics know, and the automatic resolution (a picture has all its pixels). */
export const OTHER_OPTIONS = [
  'mouseLook', 'invertMouseY', 'padLook', 'padMove', 'padSteer', 'moveCurve', 'lookCurve', 'invertY', 'deadZone',
  'showStats', 'helpLevel', 'notes', 'shortNotes', 'showCoords', 'showAddress', 'minimap', 'compass', 'trainSpeed', 'showRemoved',
  'treeCollisions', 'carTopSpeed', 'bikeTopSpeed', 'hillStrength', 'flySpeed', 'autoResolution',
  'sound', 'soundVolume', 'carSound', 'bikeSound', 'kartSound',
] as const satisfies readonly (keyof Options)[];

/** Fails the type check when an option is in neither list: decide whether one sees it in a picture. */
type Missing = Exclude<keyof Options, PictureOption | (typeof OTHER_OPTIONS)[number]>;
const everyOptionIsListed: [Missing] extends [never] ? true : Missing = true;
void everyOptionIsListed;

export type PictureOptions = Pick<Options, PictureOption>;
export const pictureOptions = (o: Options): PictureOptions => Object.fromEntries(PICTURE_OPTIONS.map((k) => [k, o[k]])) as unknown as PictureOptions;

// ---------------------------------------------------------------- the recipe

/** A place: east and north in the coordinates of the recipe, and the height above sea level, m. */
export interface RecipePlace {
  e: number;
  n: number;
  height: number;
}

/** The system of the places: that of the map (its manifest's `crs`). */
export type RecipeCoordinates = { horizontal: 'EPSG:2056'; vertical: 'LN02' } | { horizontal: 'local'; vertical: 'EGM2008'; projection: LocalFrame };

export interface RecipeVehicle extends RecipePlace {
  kind: VehicleKind;
  /** The id of its look, as in the options `carModel` and `bikeModel`. */
  model?: string;
  /** 0xRRGGBB, or -1: the colour of the model. */
  paint: number;
  heading: number;
  pitch: number;
  roll: number;
  /** Somebody drives it (else it was left standing, with its lights as such). */
  driven: boolean;
  /** m/s. */
  speed: number;
  /** The front wheels, to the right. */
  steer: number;
  /** How far the wheels have turned. */
  wheels: number;
  braking: boolean;
  grounded: boolean;
  /** Of the motorbike: the angle over the ground (up: a wheelie), the ground's own, how far the suspension is pressed (0 to 1), and the rider who was thrown off. */
  bike?: { wheelie: number; ground: number; compress: number; thrown?: RecipePlace & { side: 'left' | 'right'; tumble: number } };
}

export interface RecipeTrain extends RecipePlace {
  kind: 'regional' | 'long-distance';
  /** Where its first car looks. */
  heading: number;
  /** m/s, negative: backwards. */
  speed: number;
}

export interface RecipeGate extends RecipePlace {
  heading: number;
  width: number;
  look: GateLook;
  /** `next`: with its column of light; `design`, `selected`: in the race editor. */
  state: 'next' | 'after' | 'design' | 'selected';
}

export interface RecipeRamp extends RecipePlace {
  heading: number;
  length: number;
  width: number;
  /** Its rise, degrees (0: a pad on the road). */
  angle: number;
  /** The height of the ground under its upper end. */
  top: number;
  boost: boolean;
}

export interface RecipeStart extends RecipePlace {
  heading: number;
  width: number;
  /** The name of the race, when it can be read over the start in the picture. */
  name?: string;
  drivable: boolean;
}

export type RecipeGhost = RecipePlace & Pick<RecipeVehicle, 'kind' | 'heading' | 'pitch' | 'roll'>;

type Bare<T> = Omit<T, 'id' | 'group' | 'name'>;
/** Something that the player placed, without its id, its group and the player's name for it. */
export type RecipeObject = Bare<PlacedObject> | Bare<PlacedLine> | Bare<PlacedArea>;
/** A change of the player to a road (road-changes.ts), without its id. */
export type RecipeRoad = Omit<StyleChange, 'id'> | Omit<CrossingChange, 'id'>;

export interface RecipeWorld {
  /** What the player removed: trees as [east, north], and buildings with their id in the map data. */
  removed: { trees: [e: number, n: number][]; buildings: { e: number; n: number; ref?: string }[] };
  objects: RecipeObject[];
  /** In the order of the changes: a later one lies on top. */
  roads: RecipeRoad[];
  trains: RecipeTrain[];
  /** What the races show. `rules`: which obstacles stand (`free`: no race). */
  race: { rules: 'free' | 'arcade' | 'realistic'; gates: RecipeGate[]; ramps: RecipeRamp[]; starts: RecipeStart[]; ghost?: RecipeGhost };
}

/** Which parts of a view are not, or not all, in the recipe: how many things near the camera were over the limit, and what is never saved. */
export interface RecipeLeftOut {
  trees?: number;
  buildings?: number;
  objects?: number;
  roads?: number;
  /** A house of the player's own is near. It is private, and never in a file. */
  house?: boolean;
  /** Models of plugins near the player, for example from a file that they dropped on the game. */
  models?: number;
}

/** The recipe of a picture. Raise `version` when a field changes its meaning. */
export interface PictureRecipe {
  format: typeof RECIPE_FORMAT;
  version: typeof RECIPE_VERSION;
  versions: {
    /** Of the engine. */
    engine: string;
    /** The game's name, and the host's own version. */
    game?: string;
    host?: string;
    /** The sources of the map and their years, and of each block in the view its published revision and the ids of its layers. */
    map: { data: string; blocks: Record<string, { revision?: string; layers?: Record<string, string> }> };
  };
  coordinates: RecipeCoordinates;
  picture: { format: PictureFormat; width: number; height: number };
  /** `fov` from the top to the bottom of the picture, `aspect` its width for each of its height, `distance` from the point that the free camera turns around, m. */
  camera: RecipePlace & { heading: number; pitch: number; fov: number; aspect: number; distance: number };
  /** Where the player is, and how. */
  player: RecipePlace & { mode: 'drive' | 'walk' | 'fly' | 'train' };
  /** One for each person at the screen, the first person's first; empty when none is there. */
  vehicles: RecipeVehicle[];
  /** The settings that one sees (`PICTURE_OPTIONS`), as they were in effect. One that is missing is newer than the picture. */
  options: Partial<PictureOptions>;
  /** The clocks of the world, s: `lights` moves the traffic lights, the trees and the light columns, `water` the waves, the grass and the clouds. */
  moment: { lights: number; water: number };
  world: RecipeWorld;
  leftOut: RecipeLeftOut;
}

// ---------------------------------------------------------------- checking

/** `not-png`: no PNG, or cut off. `too-large`: over the limits. `no-recipe`: a picture without one (a network removes it). `newer`: of a later version of the game. `broken`: a value is wrong. */
export type RecipeProblem = 'not-png' | 'too-large' | 'no-recipe' | 'newer' | 'broken';

/** Why a recipe cannot be read. `message` is for the console; say it to the player by `problem`. */
export class RecipeError extends Error {
  readonly problem: RecipeProblem;
  constructor(problem: RecipeProblem, message: string) {
    super(message);
    this.name = 'RecipeError';
    this.problem = problem;
  }
}

type Check<T> = (v: unknown, path: string) => T;

const wrong = (path: string, what: string): never => {
  throw new RecipeError('broken', `${path}: not ${what}`);
};
const num = (min: number, max: number): Check<number> => (v, path) => (typeof v === 'number' && v >= min && v <= max ? v : wrong(path, `a number from ${min} to ${max}`));
const whole = (min: number, max: number): Check<number> => (v, path) => (Number.isInteger(num(min, max)(v, path)) ? (v as number) : wrong(path, 'a whole number'));
const flag: Check<boolean> = (v, path) => (typeof v === 'boolean' ? v : wrong(path, 'true or false'));
/** A text on one line. */
const text = (max: number): Check<string> => (v, path) => (typeof v === 'string' && v.length <= max && !/[\p{Cc}\u2028\u2029]/u.test(v) ? v : wrong(path, `a line of at most ${max} characters`));
const slug: Check<string> = (v, path) => (typeof v === 'string' && isSlug(v) ? v : wrong(path, 'an id'));
const oneOf = <T extends string>(...list: readonly T[]): Check<T> => (v, path) => (list.includes(v as T) ? (v as T) : wrong(path, `one of ${list.join(', ')}`));
const optional = <T>(check: Check<T>): Check<T | undefined> => (v, path) => (v === undefined ? undefined : check(v, path));
const list = <T>(check: Check<T>, max: number): Check<T[]> => (v, path) => (Array.isArray(v) && v.length <= max ? v.map((x, i) => check(x, `${path}[${i}]`)) : wrong(path, `a list of at most ${max}`));
/** An object with these fields; others that it has are left out. */
const shape = <T extends object>(fields: { [K in keyof T]-?: Check<T[K]> }): Check<T> => (v, path) => {
  if (!isObj(v)) return wrong(path, 'an object');
  const out: Record<string, unknown> = {};
  for (const [k, check] of Object.entries(fields) as [string, Check<unknown>][]) {
    const value = check(Object.hasOwn(v, k) ? v[k] : undefined, `${path}.${k}`);
    if (value !== undefined) out[k] = value;
  }
  return out as T;
};

/** The most of each kind in a recipe. */
export const RECIPE_LIMITS = { trees: 3000, buildings: 300, objects: 600, roads: 300, trains: 40, gates: 210, ramps: 200, starts: 100, vehicles: 4, blocks: 64 } as const;

const coordinate = num(-10_000_000, 10_000_000);
const height = num(-10_000, 100_000);
const place = { e: coordinate, n: coordinate, height };
const heading = num(-360, 360);
const tilt = num(-360, 360);
const metres = num(0, 1000);
const speed = num(-10_000, 10_000);

/** An option is what the settings allow (settings.ts `OPTION_RANGES`). */
function option(key: PictureOption): Check<boolean | number | string> {
  const range = OPTION_RANGES[key];
  if (range === 'boolean') return flag;
  if (range === 'id') return slug;
  if (range === 'colour') return whole(MODEL_COLOUR, 0xffffff);
  return (range.step >= 1 ? whole : num)(range.min, range.max);
}
const options = shape(Object.fromEntries(PICTURE_OPTIONS.map((k) => [k, optional(option(k))])) as { [K in PictureOption]: Check<never> }) as Check<Partial<PictureOptions>>;

const OBJECT_FIELDS = {
  object: ['kind', 'type', 'at', 'heading', 'size', 'options'],
  line: ['kind', 'type', 'points', 'closed', 'height', 'every', 'size', 'heading', 'along', 'options'],
  area: ['kind', 'type', 'points', 'every', 'heading', 'size', 'scatter', 'seed', 'options'],
} as const;

/** The choices of an object: names and plain values. */
const choices: Check<Record<string, boolean | number | string>> = (v, path) => {
  const entries = isObj(v) ? Object.entries(v) : wrong(path, 'an object');
  if (entries.length > 40) return wrong(path, 'at most 40 choices');
  return Object.fromEntries(
    entries.map(([k, x]) => {
      if (!/^[a-zA-Z][a-zA-Z0-9-]{0,39}$/.test(k)) return wrong(path, 'names of choices');
      return [k, typeof x === 'number' ? num(-1e9, 1e9)(x, `${path}.${k}`) : typeof x === 'string' ? text(80)(x, `${path}.${k}`) : flag(x, `${path}.${k}`)];
    }),
  );
};

/** A placed thing by the rules of its document (object-doc.ts). Its type may be one that this engine does not have. */
const object: Check<RecipeObject> = (v, path) => {
  const thing = isObj(v) ? asThing({ ...v, id: 'x', name: undefined } as unknown as ObjectItem) : undefined;
  if (!thing) return wrong(path, 'a placed object');
  slug(thing.type, `${path}.type`);
  if (thing.options) choices(thing.options, `${path}.options`);
  const from = thing as unknown as Record<string, unknown>;
  return Object.fromEntries(OBJECT_FIELDS[thing.kind].flatMap((k) => (from[k] === undefined ? [] : [[k, from[k]]]))) as unknown as RecipeObject;
};

/** An item of the placed objects as a recipe has it; undefined: nothing that can be drawn. */
export function bareObject(item: object): RecipeObject | undefined {
  try {
    return object(item, 'object');
  } catch {
    return undefined;
  }
}

/** The changes by the rules of their document (road-changes.ts). */
const roads: Check<RecipeRoad[]> = (v, path) => {
  const changes = list((c, at) => (isObj(c) ? c : wrong(at, 'an object')), RECIPE_LIMITS.roads)(v, path);
  try {
    const doc = checkRoads({ format: ROADS_FORMAT, version: ROADS_VERSION, id: 'recipe', revision: 'recipe', copied: [], changes: changes.map((c, i) => ({ ...c, id: `c-${i}` })) });
    return doc.changes.flatMap((c) => bareRoad(c) ?? []);
  } catch (err) {
    return wrong(path, `changes of roads (${err instanceof Error ? err.message : String(err)})`);
  }
};

/** A change of a road as a recipe has it; undefined: of a kind that this engine does not draw. */
export function bareRoad(c: RoadChange): RecipeRoad | undefined {
  const stretch = ({ line, cls, flags, against }: CrossingChange['at']) => ({ line, cls, flags, ...(against ? { against } : {}) });
  if (isStyleChange(c)) return { kind: c.kind, layout: c.layout, surface: c.surface, paint: c.paint, parts: c.parts.map((p) => ({ ...stretch(p), phase: p.phase })) };
  return isCrossingChange(c) ? { kind: c.kind, at: stretch(c.at) } : undefined;
}

const coordinates: Check<RecipeCoordinates> = (v, path) =>
  isObj(v) && v.horizontal === 'local'
    ? shape<Extract<RecipeCoordinates, { horizontal: 'local' }>>({
        horizontal: oneOf('local'),
        vertical: oneOf('EGM2008'),
        projection: shape<LocalFrame>({ kind: oneOf('tmerc'), lat0: num(-90, 90), lon0: num(-180, 180), e0: coordinate, n0: coordinate, k0: optional(num(0.9, 1.1)) }),
      })(v, path)
    : shape<Extract<RecipeCoordinates, { horizontal: 'EPSG:2056' }>>({ horizontal: oneOf('EPSG:2056'), vertical: oneOf('LN02') })(v, path);

/** Blocks by their ids: a revision is a plain token, the ids of the layers are those of a race build. */
const blocks: Check<PictureRecipe['versions']['map']['blocks']> = (v, path) => {
  const entries = isObj(v) ? Object.entries(v) : wrong(path, 'an object');
  if (entries.length > RECIPE_LIMITS.blocks) return wrong(path, `at most ${RECIPE_LIMITS.blocks} blocks`);
  const token = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(x);
  return Object.fromEntries(
    entries.map(([id, b]) => {
      if (!token(id) || !isObj(b)) return wrong(path, 'blocks');
      if (b.revision !== undefined && !token(b.revision)) return wrong(`${path}.${id}.revision`, 'a revision');
      if (b.layers !== undefined && !isRunBuild({ '0-0': b.layers })) return wrong(`${path}.${id}.layers`, 'ids of layers');
      return [id, { ...(b.revision === undefined ? {} : { revision: b.revision as string }), ...(b.layers === undefined ? {} : { layers: { ...(b.layers as Record<string, string>) } }) }];
    }),
  );
};

const vehicleKind = oneOf<VehicleKind>(...VEHICLE_CHOICES);
const count = optional(whole(0, 1_000_000));
const recipe = shape<PictureRecipe>({
  format: oneOf(RECIPE_FORMAT),
  version: whole(1, RECIPE_VERSION) as Check<typeof RECIPE_VERSION>,
  versions: shape<PictureRecipe['versions']>({ engine: text(40), game: optional(text(80)), host: optional(text(80)), map: shape<PictureRecipe['versions']['map']>({ data: text(2000), blocks }) }),
  coordinates,
  picture: shape<PictureRecipe['picture']>({ format: oneOf(...PICTURE_FORMATS), width: whole(1, 32_768), height: whole(1, 32_768) }),
  camera: shape<PictureRecipe['camera']>({ ...place, heading, pitch: num(-90, 90), fov: num(1, 170), aspect: num(0.01, 100), distance: metres }),
  player: shape<PictureRecipe['player']>({ ...place, mode: oneOf('drive', 'walk', 'fly', 'train') }),
  vehicles: list(
    shape<RecipeVehicle>({
      ...place,
      kind: vehicleKind,
      model: optional(slug),
      paint: whole(MODEL_COLOUR, 0xffffff),
      heading,
      pitch: tilt,
      roll: tilt,
      driven: flag,
      speed,
      steer: tilt,
      wheels: num(-1e12, 1e12),
      braking: flag,
      grounded: flag,
      bike: optional(
        shape<NonNullable<RecipeVehicle['bike']>>({
          wheelie: tilt,
          ground: tilt,
          compress: num(0, 1),
          thrown: optional(shape<NonNullable<NonNullable<RecipeVehicle['bike']>['thrown']>>({ ...place, side: oneOf('left', 'right'), tumble: num(-1e9, 1e9) })),
        }),
      ),
    }),
    RECIPE_LIMITS.vehicles,
  ),
  options,
  moment: shape<PictureRecipe['moment']>({ lights: num(0, 1e10), water: num(0, 1e10) }),
  world: shape<RecipeWorld>({
    removed: shape<RecipeWorld['removed']>({
      trees: list((v, path) => (Array.isArray(v) && v.length === 2 ? [coordinate(v[0], path), coordinate(v[1], path)] : wrong(path, '[east, north]')), RECIPE_LIMITS.trees),
      buildings: list(shape<{ e: number; n: number; ref?: string }>({ e: coordinate, n: coordinate, ref: optional(text(80)) }), RECIPE_LIMITS.buildings),
    }),
    objects: list(object, RECIPE_LIMITS.objects),
    roads,
    trains: list(shape<RecipeTrain>({ ...place, kind: oneOf('regional', 'long-distance'), heading, speed }), RECIPE_LIMITS.trains),
    race: shape<RecipeWorld['race']>({
      rules: oneOf('free', 'arcade', 'realistic'),
      gates: list(shape<RecipeGate>({ ...place, heading, width: metres, look: oneOf<GateLook>('checkpoint', 'start', 'finish', ...GATE_TONES), state: oneOf('next', 'after', 'design', 'selected') }), RECIPE_LIMITS.gates),
      ramps: list(shape<RecipeRamp>({ ...place, heading, length: num(RAMP_LIMITS.length.min, RAMP_LIMITS.length.max), width: num(RAMP_LIMITS.width.min, RAMP_LIMITS.width.max), angle: num(RAMP_LIMITS.angle.min, RAMP_LIMITS.angle.max), top: height, boost: flag }), RECIPE_LIMITS.ramps),
      starts: list(shape<RecipeStart>({ ...place, heading, width: metres, name: optional(text(80)), drivable: flag }), RECIPE_LIMITS.starts),
      ghost: optional(shape<RecipeGhost>({ ...place, kind: vehicleKind, heading, pitch: tilt, roll: tilt })),
    }),
  }),
  leftOut: shape<RecipeLeftOut>({ trees: count, buildings: count, objects: count, roads: count, house: optional(flag), models: count }),
});

/** A recipe from a file or from a host's server, with only what is known and right in it; throws a `RecipeError`. */
export function checkRecipe(json: unknown): PictureRecipe {
  if (!isObj(json) || json.format !== RECIPE_FORMAT) throw new RecipeError('broken', 'not the recipe of a picture');
  if (typeof json.version === 'number' && json.version > RECIPE_VERSION) throw new RecipeError('newer', `the recipe has version ${json.version}, this game reads up to ${RECIPE_VERSION}`);
  return recipe(json, 'recipe');
}

// ---------------------------------------------------------------- in a file

/** The PNG with the recipe inside, in the place of one that it has. The picture stays the same. Throws a `RecipeError`. */
export async function writeRecipe(png: Blob, made: PictureRecipe): Promise<Blob> {
  // (what is written can be read)
  const json = JSON.stringify(checkRecipe(made));
  if (new TextEncoder().encode(json).length > RECIPE_BYTES) throw new RecipeError('too-large', 'the recipe is too long');
  const bytes = await bytesOf(png);
  return new Blob([orPngProblem(() => withPngText(bytes, RECIPE_FORMAT, json)) as Uint8Array<ArrayBuffer>], { type: 'image/png' });
}

/** The recipe in a picture file, which can come from anybody. Throws a `RecipeError`. */
export async function readRecipe(file: Blob): Promise<PictureRecipe> {
  const bytes = await bytesOf(file);
  const json = orPngProblem(() => pngText(bytes, RECIPE_FORMAT, RECIPE_BYTES + 100));
  if (json === undefined) throw new RecipeError('no-recipe', 'the picture has no recipe');
  let read: unknown;
  try {
    read = JSON.parse(json);
  } catch {
    throw new RecipeError('broken', 'the recipe is not JSON');
  }
  return checkRecipe(read);
}

async function bytesOf(file: Blob): Promise<Uint8Array> {
  if (file.size > PICTURE_BYTES) throw new RecipeError('too-large', `the file has more than ${PICTURE_BYTES} bytes`);
  return new Uint8Array(await file.arrayBuffer());
}

function orPngProblem<T>(read: () => T): T {
  try {
    return read();
  } catch (err) {
    if (!(err instanceof PngError)) throw err;
    throw new RecipeError(/^the text/.test(err.message) ? 'broken' : 'not-png', err.message);
  }
}

// ---------------------------------------------------------------- what is near

/** What is this near the camera belongs to the view, m. */
export const RECIPE_REACH = 5000;

/**
 * The things of a view: those within `RECIPE_REACH` m, the nearest ones when there are more than `most` or their text is
 * longer than `bytes`; in the order in which they came. `left`: how many within the reach are not in it.
 */
export function nearest<T>(things: readonly T[], distance: (t: T) => number, most: number, bytes = Infinity): { kept: T[]; left: number } {
  const near = things.map((t, i) => ({ t, i, d: distance(t) })).filter((x) => x.d <= RECIPE_REACH).sort((a, b) => a.d - b.d);
  const kept: typeof near = [];
  let size = 0;
  for (const x of near) {
    if (kept.length === most) break;
    const more = bytes === Infinity ? 0 : JSON.stringify(x.t).length + 1;
    // (a smaller one farther away may still fit)
    if (size + more > bytes) continue;
    size += more;
    kept.push(x);
  }
  return { kept: kept.sort((a, b) => a.i - b.i).map((x) => x.t), left: near.length - kept.length };
}

/** The view goes about this far, m. */
const FAR = 20_000;

/** Which of the areas (rectangles, m) a camera sees in plan, the one it stands in included. */
export function areasInView<T extends { minE: number; minN: number; maxE: number; maxN: number }>({ e, n, heading: to, fov, aspect }: Pick<PictureRecipe['camera'], 'e' | 'n' | 'heading' | 'fov' | 'aspect'>, areas: readonly T[]): T[] {
  const half = Math.atan(Math.tan((fov * Math.PI) / 360) * aspect);
  const seen = new Set<T>();
  for (let ray = -4; ray <= 4; ray++) {
    const a = (to * Math.PI) / 180 + (half * ray) / 4;
    for (let d = 0; d <= FAR; d += 500) {
      const [x, y] = [e + Math.sin(a) * d, n + Math.cos(a) * d];
      for (const area of areas) if (x >= area.minE && x < area.maxE && y >= area.minN && y < area.maxN) seen.add(area);
    }
  }
  return areas.filter((a) => seen.has(a));
}
