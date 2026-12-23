/**
 * The standard for 3D objects that people make for the map (docs/make-an-object.md): the files, the fields of
 * `object.json`, the kinds and the limits. check.ts tests an object against it. Browser-safe: no Node imports.
 *
 * A new kind is a line in `KINDS`. A kind that needs more (a vehicle: named wheels, the paint) brings its own fields and
 * its own rules. Fields that this version does not know are kept and only noted, so the files made before stay valid.
 */
import { formatId } from '../lib/format-id.ts';
import type { PointKind } from '../map/world/objects-format.ts';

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
  other: SINGLE,
} as const satisfies Record<Exclude<PointKind, 'crossing'>, ModelLimits> & Record<string, ModelLimits>;
export type ModelKind = keyof typeof KINDS;

export const isKind = (v: unknown): v is ModelKind => typeof v === 'string' && Object.hasOwn(KINDS, v);

/** Of the whole object, unpacked, with `source/`; a zip may not be larger either. */
export const PACKAGE_LIMITS = { bytes: 30 * MB, files: 200, path: 200, json: 64 * KB } as const;
export const MAX_TEXT = { name: 80, author: 80, title: 200, url: 500 } as const;
/** The largest side an object may have, m. */
export const MAX_SIDE = 500;
/** How far a part may go into the ground, m, so that the object also stands on a slope. */
export const MAX_FOOT = 5;

export interface Licence {
  name: string;
  /** The author must be named. */
  credit?: true;
  /** A changed version keeps this licence. */
  shareAlike?: true;
  /** Its text must be with the files. */
  text?: true;
}
/** The open licences that fit (AGENTS.md, "3D models and textures"), by SPDX id. */
export const LICENCES: Readonly<Record<string, Licence>> = {
  'CC0-1.0': { name: 'CC0 1.0' },
  'CC-BY-4.0': { name: 'CC BY 4.0', credit: true },
  'CC-BY-3.0': { name: 'CC BY 3.0', credit: true },
  'CC-BY-SA-4.0': { name: 'CC BY-SA 4.0', credit: true, shareAlike: true },
  'CC-BY-SA-3.0': { name: 'CC BY-SA 3.0', credit: true, shareAlike: true },
  'LAL-1.3': { name: 'Free Art License 1.3', credit: true, shareAlike: true },
  MIT: { name: 'MIT', credit: true, text: true },
  'BSD-2-Clause': { name: 'BSD 2-Clause', credit: true, text: true },
  'BSD-3-Clause': { name: 'BSD 3-Clause', credit: true, text: true },
  'Apache-2.0': { name: 'Apache 2.0', credit: true, text: true },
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

/** Metres: x across, z from back to front, y up, from the ground. The whole model with everything that hangs over. */
export interface ObjectSize {
  width: number;
  length: number;
  height: number;
}

/** A simple shape on the ground that stops people and vehicles, in the model's own frame, m. */
export type CollisionShape =
  | { shape: 'box'; at: readonly [x: number, z: number]; width: number; length: number; height: number }
  | { shape: 'cylinder'; at: readonly [x: number, z: number]; radius: number; height: number };
export const MAX_SHAPES = 16;

/** Where the one real object stands, in the fields of a placed object (viewer/src/object-doc.ts). */
export interface ObjectPlace {
  /** The system of the coordinates: `lv95` for all of Switzerland. */
  map: string;
  /** The model's origin: east and north, m. */
  at: readonly [east: number, north: number];
  /** Where its front looks: degrees clockwise from grid north. */
  heading: number;
}
/** Where LV95 coordinates can be. */
export const LV95 = { e: [2_480_000, 2_840_000], n: [1_070_000, 1_300_000] } as const;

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
  /** True: it looks like one that really stands somewhere. False: invented. */
  real: boolean;
  /** Only for an object that exists once. */
  place?: ObjectPlace;
  /** `none`: one can go through it. `box`: a box of the object's size. */
  collision: 'none' | 'box' | readonly CollisionShape[];
}
export const OBJECT_FIELDS: readonly string[] = ['format', 'version', 'id', 'kind', 'name', 'size', 'author', 'licence', 'sources', 'real', 'place', 'collision'] satisfies (keyof ObjectFile)[];
