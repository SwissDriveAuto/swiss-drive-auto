/**
 * The catalogue of the objects that can be placed on the map: what the picker lists, what the map tool lets the player
 * change, and what draws them. It does not know where objects stand (object-doc.ts) nor how they are drawn
 * (object-scene.ts).
 *
 * **A new category** is a file of its own like object-sports.ts that exports an `ObjectCategory`, and one line in
 * `CATEGORIES`. A new type is an `ObjectType` in its category and a name in every language (`edit.object.type.…`). The id
 * of a type is saved with each object: it never changes and is never used again for something else.
 *
 * **Two sorts of builders** give the same thing, a list of parts, so nothing else has to know the sort:
 *
 * - `code`: a function of the size and the options. For what the player can resize, and for simple shapes.
 * - `file`: a model `viewer/public/models/<file>.glb` for a fixed, complicated shape. The loader comes with the first
 *   file (docs/open-3d-models.md has the rules); until a file is there, a plain box of the object's size stands in.
 *   Saved objects name the type and never the file.
 */
import { BoxGeometry, type BufferGeometry, type Material } from 'three';
import type { EngineKey } from './locale.ts';
import type { OptionValue, PlacedObject, Size } from './object-doc.ts';
import type { SizeLimits } from './object-plot.ts';
import { SPORTS } from './object-sports.ts';
import { coloured } from './street-furniture.ts';
import { foldName } from '../../tools/map/world/nav-format.ts';

export type Rgb = readonly [number, number, number];

/** Something flat on the ground, in one colour: it follows every slope (object-drape.ts). Later areas cover earlier ones only as `line`. */
export interface GroundArea {
  /** A convex outline in the object's own frame, m. */
  ring: readonly (readonly [x: number, z: number])[];
  colour: Rgb;
  /** A line painted on the areas. */
  line?: true;
  /** The stripes of a mower across the area, m: the first one begins at `from` (z), and every second one is lighter. */
  stripes?: { from: number; wide: number };
}

/** Where a standing part has its foot, in the object's own frame: each stands on the ground there. */
export interface Foot {
  x: number;
  z: number;
  /** Degrees clockwise. */
  turn: number;
}

/** The materials that the game has for shapes made in code; both take the colours of the corners. */
export type SharedMaterial = 'solid' | 'net';

/** Something that stands upright. Equal parts of all objects are drawn as instances: give the same geometry object for the same shape. */
export interface StandingPart {
  geometry: BufferGeometry;
  /** A file brings its own. */
  material: SharedMaterial | Material;
  feet: readonly Foot[];
}

export interface ObjectParts {
  ground?: readonly GroundArea[];
  standing?: readonly StandingPart[];
}

export type ObjectOptions = Readonly<Record<string, OptionValue>>;

export interface CodeBuilder {
  sort: 'code';
  build(size: Size, options: ObjectOptions): ObjectParts;
}
export interface FileBuilder {
  sort: 'file';
  /** The name in `models/`, without `.glb`. */
  file: string;
  /** Of the box that stands in for it, m. */
  height: number;
}

/** A choice of the player besides the size. Other sorts (a number of seats, a colour) join this union. */
export interface SwitchOption {
  sort: 'switch';
  id: string;
  name: EngineKey;
  standard: boolean;
}
export type ObjectOption = SwitchOption;

export interface ObjectType {
  /** Saved with every object: never changed. */
  id: string;
  name: EngineKey;
  /** An `<svg>` in the style of ui-buttons.ts `ICONS`. */
  icon: string;
  /** The sizes to choose from; the first is the standard one. */
  presets: readonly [Size, ...Size[]];
  /** The sizes the player can give it; undefined: only the presets. */
  limits?: SizeLimits;
  options: readonly ObjectOption[];
  /** No grass grows on it, nor this far beside it, m; undefined: the grass stays. */
  bare?: number;
  builder: CodeBuilder | FileBuilder;
}

export interface ObjectCategory {
  id: string;
  name: EngineKey;
  types: readonly ObjectType[];
}

/** All categories, in the order of the picker. */
export const CATEGORIES: readonly ObjectCategory[] = [SPORTS];

const TYPES = new Map(CATEGORIES.flatMap((c) => c.types).map((type) => [type.id, type]));

/** The type of an id; undefined for one that this catalogue does not have. */
export const objectType = (id: string): ObjectType | undefined => TYPES.get(id);

/** The categories with the types whose name or category has all the words of `query`; without case and accents. `nameOf`: a name in the player's language. */
export function searchObjects(query: string, nameOf: (key: EngineKey) => string, categories = CATEGORIES): ObjectCategory[] {
  const words = foldName(query).split(' ').filter(Boolean);
  return categories.flatMap((c) => {
    const types = c.types.filter((type) => {
      const text = foldName(`${nameOf(type.name)} ${nameOf(c.name)}`);
      return words.every((w) => text.includes(w));
    });
    return types.length ? [{ ...c, types }] : [];
  });
}

/** The value of each option of the type: what the object says where it fits, else the standard. */
export const optionsOf = (type: ObjectType, options: PlacedObject['options']): ObjectOptions =>
  Object.fromEntries(type.options.map((o) => [o.id, typeof options?.[o.id] === 'boolean' ? options[o.id]! : o.standard]));

/** The preset that is nearest a size. */
export const nearestPreset = (type: ObjectType, [w, l]: Size): Size => [...type.presets].sort((a, b) => Math.hypot(a[0] - w, a[1] - l) - Math.hypot(b[0] - w, b[1] - l))[0]!;

const BOX: Rgb = [0.4, 0.4, 0.42];
/** The boxes that stand in for files, by size: equal ones are one shape. */
const boxes = new Map<string, BufferGeometry>();
function boxOf(w: number, h: number, l: number): BufferGeometry {
  const key = `${w} ${h} ${l}`;
  let box = boxes.get(key);
  if (!box) boxes.set(key, (box = coloured(new BoxGeometry(w, h, l).translate(0, h / 2, 0), BOX)));
  return box;
}

/** What an object is made of. */
export function partsOf(type: ObjectType, size: Size, options: PlacedObject['options']): ObjectParts {
  const b = type.builder;
  if (b.sort === 'code') return b.build(size, optionsOf(type, options));
  return { standing: [{ geometry: boxOf(size[0], b.height, size[1]), material: 'solid', feet: [{ x: 0, z: 0, turn: 0 }] }] };
}
