/**
 * The catalogue of the objects that can be placed on the map: what the picker lists, what the map tool lets the player
 * change, and what draws them. It does not know where objects stand (object-doc.ts) nor how they are drawn
 * (object-scene.ts).
 *
 * **A new category** is a file of its own like object-sports-types.ts that exports an `ObjectCategory`, and one line in
 * `CATEGORIES`. A new type is an `ObjectType` in its category and a name in every language (`edit.object.type.…`). The id
 * of a type is saved with each object: it never changes and is never used again for something else. viewer/README.md,
 * "Objects", has an example.
 *
 * **How a type can be placed** is what it has: a `PlotType` stands on a plot, one at a time, and with `row` also several
 * along a line; a `StripType` is one continuous piece along a line, such as a fence, and nothing else. So a football
 * pitch without `row` cannot be a line. What can stand in a row can also fill an area.
 *
 * **Two sorts of builders** of a `PlotType` give the same thing, a list of parts, so nothing else has to know the sort:
 *
 * - `code`: a function of the size and the options. For what the player can resize, and for simple shapes.
 * - `file`: a model `viewer/public/models/<file>.glb` for a fixed, complicated shape. The loader comes with the first
 *   file (docs/open-3d-models.md has the rules); until a file is there, a plain box of the object's size stands in.
 *   Saved objects name the type and never the file.
 */
import { BoxGeometry, type BufferGeometry, type Material } from 'three';
import type { EngineKey } from './locale.ts';
import { areaPlots } from './object-area.ts';
import { AREA_OBJECTS, LINE_LIMITS, pathOf, type OptionValue, type PlacedArea, type PlacedLine, type PlacedObject, type Size, type Thing } from './object-doc.ts';
import { GARDEN } from './object-garden-types.ts';
import { OUTDOOR } from './object-outdoor.ts';
import { rowPlots, type Point, type Row } from './object-line.ts';
import type { Plot, SizeLimits } from './object-plot.ts';
import { PATIO } from './object-patio-types.ts';
import { PLAYGROUND } from './object-playground-types.ts';
import { POOLS } from './object-pools-types.ts';
import { SPORTS } from './object-sports-types.ts';
import type { Species } from './trees.ts';
import { STREET } from './object-street-types.ts';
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
  /** It lies under all areas without this, its lines too: the ground round other places. */
  under?: true;
  /** The stripes of a mower across the area, m: the first one begins at `from` (z), and every second one is lighter. */
  stripes?: { from: number; wide: number };
  /** The surface of water: smooth, with light ripples, and it mirrors the sky far away. */
  water?: true;
}

/** Where a standing part has its foot, in the object's own frame: each stands on the ground there. */
export interface Foot {
  x: number;
  z: number;
  /** Degrees clockwise. */
  turn: number;
}

/** The materials that the game has for shapes made in code; all take the colours of the corners. `leaves` breaks them up like foliage, `lamp` lets the glass of a lamp shine at night (street-furniture.ts `LAMP_GLASS`). */
export type SharedMaterial = 'solid' | 'net' | 'leaves' | 'lamp';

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

/** A bar of a continuous piece: its cross-section is moved along the line. */
export interface StripBar {
  /** Convex: m to the right of the line, and m above the ground under the line. */
  outline: readonly (readonly [across: number, up: number])[];
  colour: Rgb;
}

/** What a continuous piece is made of. */
export interface StripParts {
  material: 'solid' | 'leaves';
  bars: readonly StripBar[];
  /** Square posts at both ends of each straight part and at most about `every` m apart, `half` m to each side, `from` … `to` m above the ground. The bars are straight between them; without posts they follow each dent of the ground. */
  posts?: { every: number; half: number; from: number; to: number; colour: Rgb };
}

/** A number that the player can change. */
export interface Amount {
  standard: number;
  range: readonly [min: number, max: number];
}

/** A choice of the player besides the size. Other sorts (a number of seats) join this union. */
export interface SwitchOption {
  sort: 'switch';
  id: string;
  name: EngineKey;
  standard: boolean;
}
export interface Colour {
  /** Saved with the object: never changed. One that the type does not have shows the standard one, and is kept. */
  id: string;
  name: EngineKey;
  rgb: Rgb;
}
/** A colour from a short list. */
export interface ColourOption {
  sort: 'colour';
  id: string;
  name: EngineKey;
  /** The id of one of the colours. */
  standard: string;
  colours: readonly Colour[];
}
export type ObjectOption = SwitchOption | ColourOption;

interface TypeBase {
  /** Saved with every object: never changed. */
  id: string;
  name: EngineKey;
  /** An `<svg>` in the style of ui-buttons.ts `ICONS`. */
  icon: string;
  options: readonly ObjectOption[];
  /** It grows: the tool does not place it on a road (object-roads.ts). */
  offRoad?: true;
}

/** Something that stands on a plot. */
export interface PlotType extends TypeBase {
  /** The sizes to choose from; the first is the standard one. */
  presets: readonly [Size, ...Size[]];
  /** The sizes the player can give it; undefined: only the presets. */
  limits?: SizeLimits;
  /** No grass grows on it, nor this far beside it, m; undefined: the grass stays. */
  bare?: number;
  /** Something round other places: whether a point of its own frame is on it, for an object of this size. The rest of its plot belongs to what lies there. */
  on?(size: Size, x: number, z: number): boolean;
  /** How far away it is drawn when that is not as usual (it is small, or many), m. */
  near?: number;
  /** It gives light at night: how far to its right and how high above the ground its light is, m, and how far it lights the ground when that is alike on all sides; undefined: as a lamp over a street, to its right. */
  light?: { out: number; up: number; round?: number };
  /** It is a tree of the forests of the map (trees.ts) of this species, whose crown is as wide as its size; its builder makes nothing. */
  tree?: Species;
  builder: CodeBuilder | FileBuilder;
  /** Several of it can stand along a line or fill an area. `every`: from the middle of one to the next, m. `turn`: how each is turned from the direction of the line, degrees clockwise. */
  row?: { every: Amount; turn: number };
}
export type RowType = PlotType & Required<Pick<PlotType, 'row'>>;

/** One continuous piece along a line. */
export interface StripType extends TypeBase {
  /** m across the line, for the map. */
  width: number;
  /** m above the ground. */
  height: Amount;
  strip(height: number, options: ObjectOptions): StripParts;
}

export type ObjectType = PlotType | StripType;
export type LineType = StripType | RowType;

export const isStrip = (type: ObjectType): type is StripType => 'strip' in type;
export const isRow = (type: ObjectType): type is RowType => 'row' in type && !!type.row;

/** Things to place together as a group, which can be changed like any other afterwards. */
export interface ReadyGroup {
  id: string;
  /** Also the name of the group that is placed. */
  name: EngineKey;
  icon: string;
  /** Their places are counted from the middle, m east and north. */
  of: readonly Thing[];
}

export interface ObjectCategory {
  id: string;
  name: EngineKey;
  types: readonly ObjectType[];
  groups?: readonly ReadyGroup[];
}

/** All categories, in the order of the picker. */
export const CATEGORIES: readonly ObjectCategory[] = [SPORTS, PLAYGROUND, STREET, GARDEN, PATIO, OUTDOOR, POOLS];

const TYPES = new Map(CATEGORIES.flatMap((c) => c.types).map((type) => [type.id, type]));

/** The type of an id; undefined for one that this catalogue does not have. */
export const objectType = (id: string): ObjectType | undefined => TYPES.get(id);
/** The type of a single object, if one of it can stand alone. */
export function plotType(id: string): PlotType | undefined {
  const type = objectType(id);
  return type && !isStrip(type) ? type : undefined;
}
/** The type of a line, if it can stand along one. */
export function lineType(id: string): LineType | undefined {
  const type = objectType(id);
  return type && (isStrip(type) || isRow(type)) ? type : undefined;
}

/** The categories with the types whose name or category has all the words of `query`; without case and accents. `nameOf`: a name in the player's language. */
export function searchObjects(query: string, nameOf: (key: EngineKey) => string, categories = CATEGORIES): ObjectCategory[] {
  const words = foldName(query).split(' ').filter(Boolean);
  return categories.flatMap((c) => {
    const found = ({ name }: { name: EngineKey }): boolean => {
      const text = foldName(`${nameOf(name)} ${nameOf(c.name)}`);
      return words.every((w) => text.includes(w));
    };
    const [types, groups] = [c.types.filter(found), (c.groups ?? []).filter(found)];
    return types.length || groups.length ? [{ ...c, types, groups }] : [];
  });
}

/** The value of each option of the type: what the object says where it fits, else the standard. */
export const optionsOf = (type: ObjectType, options: PlacedObject['options']): ObjectOptions =>
  Object.fromEntries(
    type.options.map((o) => {
      const v = options?.[o.id];
      return [o.id, (o.sort === 'switch' ? typeof v === 'boolean' : o.colours.some((c) => c.id === v)) ? v! : o.standard];
    }),
  );

/** How the objects of a line stand: what it says, else the standard of the type. */
export const rowOf = (type: RowType, line: PlacedLine): Row => ({
  every: line.every ?? type.row.every.standard,
  size: line.size ?? type.presets[0],
  heading: line.heading ?? type.row.turn,
  along: line.along ?? line.heading === undefined,
});

/** The plots of the single objects along a line or in an area with these points. */
export function plotsOf(type: RowType, item: PlacedLine | PlacedArea, points: readonly Point[]): Plot[] {
  if (item.kind === 'line') return rowPlots(pathOf(points, item.closed), rowOf(type, item), LINE_LIMITS.objects);
  const { every, heading, size = type.presets[0], scatter = 0, seed = 0 } = item;
  return areaPlots(points, { every, heading, size, scatter, seed }, AREA_OBJECTS);
}

/** The preset that is nearest a size. */
export const nearestPreset = (type: PlotType, [w, l]: Size): Size => [...type.presets].sort((a, b) => Math.hypot(a[0] - w, a[1] - l) - Math.hypot(b[0] - w, b[1] - l))[0]!;

const BOX: Rgb = [0.4, 0.4, 0.42];
/** The boxes that stand in for files, by size: equal ones are one shape. */
const boxes = new Map<string, BufferGeometry>();
function boxOf(w: number, h: number, l: number): BufferGeometry {
  const key = `${w} ${h} ${l}`;
  let box = boxes.get(key);
  if (!box) boxes.set(key, (box = coloured(new BoxGeometry(w, h, l).translate(0, h / 2, 0), BOX)));
  return box;
}

/** The parts of the last sizes and options of each type: equal objects share them. */
const made = new WeakMap<PlotType, Map<string, ObjectParts>>();
const MADE_LIMIT = 100;

/** What an object is made of. Equal objects get the same parts: do not change them. */
export function partsOf(type: PlotType, size: Size, options: PlacedObject['options']): ObjectParts {
  const b = type.builder;
  if (b.sort === 'file') return { standing: [{ geometry: boxOf(size[0], b.height, size[1]), material: 'solid', feet: [{ x: 0, z: 0, turn: 0 }] }] };
  let known = made.get(type);
  if (!known) made.set(type, (known = new Map()));
  const keyOf = (o: PlacedObject['options']): string => `${size[0]} ${size[1]} ${o ? JSON.stringify(o) : ''}`;
  // as it was asked for, which is quick for thousands of objects, else with the standard options filled in
  const asked = keyOf(options);
  let parts = known.get(asked);
  if (parts) return parts;
  const chosen = optionsOf(type, options);
  const full = keyOf(chosen);
  parts = known.get(full) ?? b.build(size, chosen);
  // (while the player pulls a corner, each step has a size of its own)
  if (known.size >= MADE_LIMIT) known.clear();
  known.set(full, parts).set(asked, parts);
  return parts;
}
