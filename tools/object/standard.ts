/**
 * The standard for 3D objects that people make for the map (docs/make-an-object.md): the files, the fields of
 * `object.json`, the kinds and the limits. check.ts tests an object against it. Browser-safe: no Node imports.
 *
 * A new kind is a line in `KINDS`. A kind that needs more brings its own fields and its own rules: a vehicle has named
 * parts and materials (`VEHICLES`, vehicle.ts). Fields that this version does not know are kept and only noted, so the
 * files made before stay valid.
 */
import { formatId } from '../lib/format-id.ts';
import type { CalmingKind, PointKind } from '../map/world/objects-format.ts';
import type { ObjectGarage } from './garage-format.ts';

export const OBJECT_FORMAT = formatId('object');
export const OBJECT_VERSION = 1;

/** The files of an object, in its folder. */
export const OBJECT_JSON = 'object.json';
export const MODEL_GLB = 'model.glb';
export const LICENCE_TXT = 'LICENSE.txt';
/** What made the model: a script or a project file. Never run, never shown in the game. */
export const SOURCE_DIR = 'source/';

const KB = 1024;
const MB = 1024 * KB;

export interface ModelLimits {
  triangles: number;
  /** Different materials: the game draws each on its own. */
  materials: number;
  /** Images, and the longest side of each, px. */
  images: number;
  imageSide: number;
  /** Of `model.glb`, bytes. */
  bytes: number;
  /** The game shows its metal as metal: it mirrors the sky. Other objects are lit without that, and metal would be dark. */
  metal?: true;
}

/*
 * Measured in the game (1920 × 1080, quality "high", RTX 3070, December 2026): triangles cost little (15 million more,
 * drawn with their shadows, 1 ms), parts with a material of their own cost much (700 of them 4 ms), and a new image makes
 * one frame longer (512 px 1 ms, 1024 px 6 ms, 2048 px 35 ms). A small computer or a headset has much less room.
 */
/** Things that stand in the map in numbers. */
const MANY: ModelLimits = { triangles: 1500, materials: 3, images: 2, imageSide: 256, bytes: 500 * KB };
/** Things that stand alone or in small groups. */
const SINGLE: ModelLimits = { triangles: 5000, materials: 5, images: 4, imageSide: 512, bytes: 2 * MB };
/** One famous building or structure: there is only one of it. */
const LANDMARK: ModelLimits = { triangles: 30_000, materials: 8, images: 4, imageSide: 1024, bytes: 5 * MB };

/** The player drives one of it, and sees it from near all the time. */
const VEHICLE: ModelLimits = { triangles: 40_000, materials: 12, images: 2, imageSide: 512, bytes: 2 * MB, metal: true };

/** The kinds of objects. Those that the map has too carry the same id (tools/map/world/objects-format.ts). */
export const KINDS = {
  bench: MANY,
  'street-lamp': MANY,
  'traffic-light': MANY,
  /** Bins, bollards, bicycle racks, signs, planters. */
  'street-furniture': MANY,
  'bus-stop': SINGLE,
  fountain: SINGLE,
  playground: SINGLE,
  garden: SINGLE,
  animal: SINGLE,
  /** Large technical things: cranes, pylons, silos, towers. */
  structure: SINGLE,
  /** One building or monument that everybody knows. */
  landmark: LANDMARK,
  /** A car or a motorbike that the player can choose: a look only, every one of a type drives the same. */
  vehicle: VEHICLE,
  other: SINGLE,
} as const satisfies Record<Exclude<PointKind, 'crossing' | CalmingKind>, ModelLimits> & Record<string, ModelLimits>;
export type ModelKind = keyof typeof KINDS;

export const isKind = (v: unknown): v is ModelKind => typeof v === 'string' && Object.hasOwn(KINDS, v);

/** Of the whole object, unpacked, with `source/`; a zip may not be larger either. */
export const PACKAGE_LIMITS = { bytes: 30 * MB, files: 200, path: 200, json: 64 * KB } as const;
export const MAX_TEXT = { name: 80, author: 80, title: 200, url: 500, note: 300 } as const;
/** The largest side an object may have, m. */
export const MAX_SIDE = 500;
/** How far a part may go into the ground, m, so that the object also stands on a slope. */
export const MAX_FOOT = 5;

/** The types of vehicles that can come from a model file, by the ids that the game has for them (viewer/src/car-specs.ts `VehicleKind`, which has the go-kart too). */
export type VehicleType = 'car' | 'bike';

type Range = readonly [min: number, max: number];
export interface VehicleRules {
  /** The size of the whole model, m: it must fit the shape that the game uses for collisions, which is the same for all. */
  size: Readonly<Record<keyof ObjectSize, Range>>;
  /** The radius of the wheels and the distance between the axles, m. */
  radius: Range;
  wheelbase: Range;
  /** Nodes with a shape, which the game moves. */
  parts: readonly string[];
  optional: readonly string[];
  /** Nodes that only mark a place: how far each lies to the side (either side), over the ground, and in front of the middle, m. */
  places: Readonly<Record<string, readonly [side: Range, up: Range, front: Range]>>;
}
export const VEHICLES: Readonly<Record<VehicleType, VehicleRules>> = {
  car: {
    size: { width: [1.5, 2.1], length: [3.4, 4.7], height: [1, 1.9] },
    radius: [0.27, 0.42],
    wheelbase: [2.1, 2.9],
    parts: ['wheel-front-left', 'wheel-front-right', 'wheel-rear-left', 'wheel-rear-right'],
    optional: [],
    places: { seat: [[0, 0.7], [0.2, 1.2], [-1.2, 1]] },
  },
  bike: {
    size: { width: [0.4, 1.1], length: [1.7, 2.5], height: [0.8, 1.5] },
    radius: [0.24, 0.4],
    wheelbase: [1.2, 1.65],
    parts: ['wheel-front', 'wheel-rear', 'steering'],
    optional: ['fork', 'swingarm'],
    places: { seat: [[0, 0.05], [0.6, 1.1], [-0.6, 0.1]], grip: [[0.2, 0.5], [0.75, 1.3], [0, 0.6]], peg: [[0.1, 0.35], [0.2, 0.6], [-0.5, 0.2]] },
  },
};
export const isVehicleType = (v: unknown): v is VehicleType => typeof v === 'string' && Object.hasOwn(VEHICLES, v);
/** The materials that the game knows by name: the colour of the player, the lamps, and glass that mirrors the sky. */
export const VEHICLE_MATERIALS = { needed: ['paint', 'headlight', 'taillight'], optional: ['glass'] } as const;

export interface Licence {
  name: string;
  /** The author must be named. */
  credit?: true;
  /** A changed version keeps this licence. */
  shareAlike?: true;
  /** Only for use that earns no money. A host that earns some leaves these models out (viewer/ENGINE.md, "Objects made by others"). */
  nonCommercial?: true;
  /** Its text must be with the files. */
  text?: true;
  /** The terms of open data: a source can have it, a model cannot. */
  data?: true;
  /** Of these only for data that was measured (`"use": "measure"`): nothing under it is in a model. The credits name such a source. */
  measured?: true;
}
/** The licences that fit an object, by SPDX id. What this repository ships itself has fewer (AGENTS.md, "3D models and textures"). */
export const LICENCES: Readonly<Record<string, Licence>> = {
  'CC0-1.0': { name: 'CC0 1.0' },
  'CC-BY-4.0': { name: 'CC BY 4.0', credit: true },
  'CC-BY-3.0': { name: 'CC BY 3.0', credit: true },
  'CC-BY-SA-4.0': { name: 'CC BY-SA 4.0', credit: true, shareAlike: true },
  'CC-BY-SA-3.0': { name: 'CC BY-SA 3.0', credit: true, shareAlike: true },
  'CC-BY-NC-4.0': { name: 'CC BY-NC 4.0', credit: true, nonCommercial: true },
  'CC-BY-NC-3.0': { name: 'CC BY-NC 3.0', credit: true, nonCommercial: true },
  'CC-BY-NC-SA-4.0': { name: 'CC BY-NC-SA 4.0', credit: true, shareAlike: true, nonCommercial: true },
  'CC-BY-NC-SA-3.0': { name: 'CC BY-NC-SA 3.0', credit: true, shareAlike: true, nonCommercial: true },
  'LAL-1.3': { name: 'Free Art License 1.3', credit: true, shareAlike: true },
  MIT: { name: 'MIT', credit: true, text: true },
  'BSD-2-Clause': { name: 'BSD 2-Clause', credit: true, text: true },
  'BSD-3-Clause': { name: 'BSD 3-Clause', credit: true, text: true },
  'Apache-2.0': { name: 'Apache 2.0', credit: true, text: true },
  // https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices: use, change and pass on, and name the source
  'LicenseRef-swisstopo': { name: 'swisstopo open data', credit: true, data: true },
  // OpenStreetMap: a model whose measures come from it names it, so that all of them can be found
  'ODbL-1.0': { name: 'ODbL 1.0', credit: true, data: true, measured: true },
};
/** For a model that is all the author's own work. */
export const OWN_WORK: readonly string[] = ['CC0-1.0', 'CC-BY-4.0'];

/** What a source was used for: its shape or its picture is in the model, or it only gave the measures. */
export const SOURCE_USES = ['model', 'texture', 'measure'] as const;

export interface ObjectSource {
  use: (typeof SOURCE_USES)[number];
  title: string;
  /** Needed for a model or a texture, as are `url` and `licence`. */
  author?: string;
  url?: string;
  licence?: string;
}

/** Whether a source that only gave the measures has a licence that asks for its name (OpenStreetMap). Of other such sources the licence means nothing, and may be any text. */
export const isNamedMeasure = ({ use, licence }: Pick<ObjectSource, 'use' | 'licence'>): boolean => use === 'measure' && typeof licence === 'string' && Object.hasOwn(LICENCES, licence) && !!LICENCES[licence]!.measured;

/** Metres: x across, z from back to front, y up, from the ground. The whole model with everything that hangs over. */
export interface ObjectSize {
  width: number;
  length: number;
  height: number;
}

/** A simple shape on the ground that stops people and vehicles, in the model's own frame, m. */
export type CollisionShape =
  | { shape: 'box'; at: readonly [x: number, z: number]; width: number; length: number; height: number }
  | { shape: 'cylinder'; at: readonly [x: number, z: number]; radius: number; height: number }
  /** A box with a sloping top, for people to walk up (a vehicle stops at it): from `low` at one side to `height` at the side that `up` names. */
  | { shape: 'ramp'; at: readonly [x: number, z: number]; width: number; length: number; low: number; height: number; up: (typeof RAMP_SIDES)[number] };
/** The low side of a ramp can lie this far below the height 0 of the model, m, where the ground is lower there. */
export const RAMP_DEEP = 5;
export const RAMP_SIDES = ['-x', '+x', '-z', '+z'] as const;
export const MAX_SHAPES = 24;

/** Browser code reads shapes from lists of others too, so this is here and not with the rules. */
export function isCollisionShape(v: unknown): v is CollisionShape {
  const s = (v ?? {}) as Record<string, unknown>;
  const num = (n: unknown, min: number, max: number): boolean => typeof n === 'number' && n >= min && n <= max;
  const length = (n: unknown): boolean => num(n, 0.01, MAX_SIDE);
  if (!Array.isArray(s.at) || s.at.length !== 2 || !s.at.every((n) => num(n, -MAX_SIDE, MAX_SIDE)) || !length(s.height)) return false;
  if (s.shape === 'ramp') return length(s.width) && length(s.length) && num(s.low, -RAMP_DEEP, s.height as number) && (RAMP_SIDES as readonly unknown[]).includes(s.up);
  return s.shape === 'box' ? length(s.width) && length(s.length) : s.shape === 'cylinder' && length(s.radius);
}

/** The heights above the sea that `place.height` can have, m. */
export const HEIGHTS: readonly [min: number, max: number] = [-500, 5000];

/** Where the one real object stands, in the fields of a placed object (viewer/src/object-doc.ts). */
export interface ObjectPlace {
  /** The system of the coordinates: `lv95` in its rectangle (`LV95`: Switzerland and a strip around it), `wgs84` everywhere else (place.ts, `placeAt`). */
  map: string;
  /** The model's origin: east and north, m; with `wgs84` longitude and latitude, degrees. So is every `at` below. */
  at: readonly [east: number, north: number];
  /** Where its front looks: degrees clockwise from grid north. */
  heading: number;
  /** The height above the sea (LN02) of the model's height 0, m. Without it the model stands on the ground at `at`; one that replaces buildings takes the finest ground there once, and does not move when the ground gets coarser with the distance. */
  height?: number;
  /** The plain buildings of the map that this one stands for: they are not drawn where it is. Only for a landmark. */
  replaces?: readonly ReplacedBuilding[];
  /** What is gone from the map there. Only for a landmark. */
  clears?: ClearedPlace;
}

/** A building of the map as swissBUILDINGS3D has it. Its number finds it; when a new map has other numbers, its place and size do. */
export interface ReplacedBuilding {
  id: string;
  /** The middle of its box: east and north, m. */
  at: readonly [east: number, north: number];
  /** Its box: from west to east and from south to north, m. */
  size: readonly [width: number, depth: number];
}
export const MAX_REPLACED = 32;

/** What the map still has where a landmark stands, and what is gone: it is not drawn, and it is not solid. */
export interface ClearedPlace {
  /** Buildings that are gone, also those that the landmark took the place of with another shape. */
  buildings?: readonly ReplacedBuilding[];
  /** Pitches of the map whose middle lies in one of these boxes. */
  pitches?: readonly Pick<ReplacedBuilding, 'at' | 'size'>[];
}
/** Where LV95 coordinates can be. */
export const LV95 = { e: [2_480_000, 2_840_000], n: [1_070_000, 1_300_000] } as const;

/** What a side of a building is: as it really stands there; invented; or as it once was, when that is gone. */
export const REALITY_WORDS = ['real', 'made-up', 'former'] as const;
export type RealityWord = (typeof REALITY_WORDS)[number];
/** The kinds that can have `reality`: first only buildings. Another kind is a word here, and its own rule for where it can stand (object-json.ts, `checkReality`). */
export const REALITY_KINDS: readonly ModelKind[] = ['landmark'];

/** Which side of a building is real. An object without it is as `real` says, and nobody has said anything about its inside. */
export interface ObjectReality {
  /** Not `real`: then the object has `"real": false` and a place, which every check from before this field refuses. So an older program leaves it out. */
  outside: RealityWord;
  /** Left out: the model has no inside. */
  inside?: RealityWord;
  /** One line, words of the author. Always there when a side is `former`: when it stood there, and what is a guess. */
  note?: string;
}

/** What a game or a page has to say about an object, next to its name: undefined for nothing, because it is all real or has no `reality`. The note is a stranger's: show it as text. */
export function realityToShow({ reality }: { readonly reality?: ObjectReality }): ObjectReality | undefined {
  if (!reality || (reality.outside === 'real' && (reality.inside ?? 'real') === 'real')) return undefined;
  const { outside, inside, note } = reality;
  return { outside, ...(inside === undefined ? {} : { inside }), ...(note === undefined ? {} : { note }) };
}

/** Whether a source has the licence of a map (swisstopo, OpenStreetMap). The credits say of a made-up building that such a one gave its outline and its height. */
export const isMapData = ({ licence }: Pick<ObjectSource, 'licence'>): boolean => typeof licence === 'string' && Object.hasOwn(LICENCES, licence) && !!LICENCES[licence]!.data;

/** `object.json`. */
export interface ObjectFile {
  format: typeof OBJECT_FORMAT;
  version: typeof OBJECT_VERSION;
  /** The name of the folder; later the id of its type in the object catalogue. It never changes. */
  id: string;
  kind: ModelKind;
  name: string;
  size: ObjectSize;
  author: string;
  /** An id of `LICENCES`. */
  licence: string;
  sources: readonly ObjectSource[];
  /** True: it looks like one that really stands somewhere. False: invented, or gone (`reality` says which). */
  real: boolean;
  /** Only for an object that exists once. */
  place?: ObjectPlace;
  /** `none`: one can go through it. `box`: a box of the object's size. `replaced`: what it replaces stops people and vehicles, as before. */
  collision: 'none' | 'box' | 'replaced' | readonly CollisionShape[];
  /** Only for the kind `vehicle`, and necessary there. */
  vehicle?: VehicleType;
  /** An underground garage. Only for a real landmark or structure with a place in Swiss coordinates and a fixed height. */
  garage?: ObjectGarage;
  /** Only for a building at a place, when a side of it is made up or gone. */
  reality?: ObjectReality;
}
export const OBJECT_FIELDS: readonly string[] = ['format', 'version', 'id', 'kind', 'name', 'size', 'author', 'licence', 'sources', 'real', 'place', 'collision', 'vehicle', 'garage', 'reality'] satisfies (keyof ObjectFile)[];
