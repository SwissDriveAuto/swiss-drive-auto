/**
 * TypeScript view of the house schema. The JSON Schemas in `schema/` are the
 * contract; these types mirror them. See docs/house-schema.md.
 *
 * Frame: house-local, right-handed, metres, Y up. X = plan x, Z = plan y, so a
 * top view (looking down -Y) matches the drawn plan. Points in the plan are
 * `[x, z]` pairs.
 */

export type Vec2 = [number, number];

/** Marks guessed values: `true` = the whole element, or the names of the guessed fields. */
export type Assumed = boolean | string[];

/** Common optional fields on every element. */
export interface Annotated {
  notes?: string;
  assumed?: Assumed;
}

export interface Finish {
  /** sRGB colour, `#rrggbb`. */
  color: string;
  /** Free material class for later material libraries (e.g. `plaster`, `wood`). */
  material?: string;
}

export interface Level extends Annotated {
  id: string;
  name?: string;
  /** Height of the finished floor above the house origin (level 0 is usually 0). */
  elevation: number;
  /** Clear height from finished floor to ceiling. */
  ceilingHeight: number;
  /** Thickness of the floor slab below `elevation`. */
  slabThickness: number;
  /** False when there is no flat ceiling (e.g. the roof forms the ceiling). Default true. */
  hasCeiling?: boolean;
  ceilingFinish?: Finish;
}

/** Wall height: metres above the level floor, or `"roof"` = up to the roof underside. */
export type WallHeight = number | 'roof';

export interface Wall extends Annotated {
  id: string;
  level: string;
  /** Centre line start and end, `[x, z]`. */
  start: Vec2;
  end: Vec2;
  thickness: number;
  height?: WallHeight;
  /** Left / right as seen walking from start to end in the plan (top view). */
  left?: Finish;
  right?: Finish;
  source?: string;
}

export type OpeningType = 'door' | 'window' | 'opening';

export interface Opening extends Annotated {
  id: string;
  wall: string;
  type: OpeningType;
  /** Distance along the wall from its start to the centre of the opening. */
  offset: number;
  width: number;
  height: number;
  /** Height of the bottom of the opening above the level floor (0 for doors). */
  sill: number;
  /** Door leaves (0 = only a frame, at most 2) or window sashes (0 = a fixed pane). Default: 2 from 1.3 m width, else 1. */
  leaves?: number;
  /** End of the wall the leaf of a door hangs on. Default `start`. */
  hinge?: 'start' | 'end';
  /** Side of the wall a door opens to. Default: the inside of the house, else `left`. */
  opensTo?: 'left' | 'right';
  /** Colour of the door leaf and frame, or of the window frame. */
  finish?: Finish;
  source?: string;
}

export interface Room extends Annotated {
  id: string;
  level: string;
  name?: string;
  outline: Vec2[];
  source?: string;
}

export interface SlabHole extends Annotated {
  id: string;
  outline: Vec2[];
}

export interface Slab extends Annotated {
  id: string;
  level: string;
  outline: Vec2[];
  holes?: SlabHole[];
  floor?: Finish;
  underside?: Finish;
}

export interface Flight extends Annotated {
  type: 'flight';
  id: string;
  /** Centre of the front edge of the lowest step, `[x, z]`. */
  from: Vec2;
  /** Centre of the back edge of the highest tread, `[x, z]`. */
  to: Vec2;
  risers: number;
  width?: number;
}

export interface Landing extends Annotated {
  type: 'landing';
  id: string;
  outline: Vec2[];
}

export type StairPart = Flight | Landing;

export interface Stair extends Annotated {
  id: string;
  fromLevel: string;
  toLevel: string;
  riserHeight: number;
  width: number;
  /** Thickness of landings. Default 0.2. */
  thickness?: number;
  finish?: Finish;
  /** False: no railings on the stair and around its hole in the floor above. Default true. */
  railing?: boolean;
  /** Ordered from bottom to top. Each flight rises `risers × riserHeight`; landings are flat. */
  parts: StairPart[];
}

export type Side = '-x' | '+x' | '-z' | '+z';

export type Overhang = number | Partial<Record<Side, number>>;

export interface GableRoof extends Annotated {
  type: 'gable';
  id: string;
  /** Rectangle at the eave lines (without overhang). */
  min: Vec2;
  max: Vec2;
  /** Axis the ridge runs along; the ridge lies in the middle of the rectangle. */
  ridgeAxis: 'x' | 'z';
  /** Underside height at the two eave edges of the rectangle, above the roof level floor. */
  eaveHeight: number;
  /** Underside height at the ridge, above the roof level floor. */
  ridgeHeight: number;
  overhang?: Overhang;
}

export interface LeanToRoof extends Annotated {
  type: 'lean-to';
  id: string;
  min: Vec2;
  max: Vec2;
  /** Rectangle edge with the low end of the slope. */
  lowSide: Side;
  /** Underside height at the low edge / at the opposite edge, above the roof level floor. */
  lowHeight: number;
  highHeight: number;
  overhang?: Overhang;
}

/** A roof over any convex outline that rises from its edges to one ridge height: hipped, gabled at any angle, or flat. */
export interface SlopedRoof extends Annotated {
  type: 'sloped';
  id: string;
  /** Convex outline at the eave lines (without overhang). */
  outline: Vec2[];
  /** Edges that do not slope (gable walls), by the number of the corner they start at (0 = first corner to second). */
  gables?: number[];
  /** Underside height at the sloping edges / at the highest point, above the roof level floor. Equal = a flat roof. */
  eaveHeight: number;
  ridgeHeight: number;
  /** On all sides. */
  overhang?: number;
}

export type RoofPart = GableRoof | LeanToRoof | SlopedRoof;

export interface Roof extends Annotated {
  id: string;
  /** Level whose floor the part heights are measured from. */
  level: string;
  thickness: number;
  finish?: Finish;
  undersideFinish?: Finish;
  parts: RoofPart[];
}

export interface Defaults {
  wall?: Finish;
  floor?: Finish;
  ceiling?: Finish;
  slab?: Finish;
  stair?: Finish;
  roof?: Finish;
  roofUnderside?: Finish;
  door?: Finish;
  window?: Finish;
  railing?: Finish;
}

export interface Plan extends Annotated {
  $schema?: string;
  schemaVersion: 1;
  units: 'm';
  defaults?: Defaults;
  /** Whether `build` puts doors and windows into their openings. Default: true, but false when `interior.glb` has doors of its own. */
  fillOpenings?: boolean;
  levels: Level[];
  walls: Wall[];
  openings: Opening[];
  rooms?: Room[];
  slabs: Slab[];
  stairs?: Stair[];
  roof?: Roof;
}

/** The furniture in a package (one of them is shown): the file that a person made comes before the one that `house import-sh3d` makes, so none is ever overwritten. */
export const INTERIOR_FILES = ['interior.glb', 'furniture.glb'] as const;

export interface Manifest extends Annotated {
  $schema?: string;
  schemaVersion: 1;
  name?: string;
  building?: {
    /** Federal building ID, optional. */
    egid?: number | null;
  };
  /** Where the house sits in LV95 / LN02. See docs/house-schema.md. */
  anchor: {
    lv95_e: number;
    lv95_n: number;
    /** LN02 height of the house origin (y = 0), if known; null puts it on the terrain (docs/house-schema.md). */
    height_ln02?: number | null;
    /** Metres added to the height of the house origin, from `height_ln02` or the terrain; default 0. */
    height_offset?: number;
    /** House-local point `[x, z]` that sits at (lv95_e, lv95_n). */
    local: Vec2;
  };
  /** Right-handed rotation about +Y (counter-clockwise seen from above), degrees, house-local -> world. */
  rotation_deg: number;
  plan: string;
  floors: { level: string; name?: string; glb: string }[];
  roof?: { glb: string } | null;
  /** Size and SHA-256 of the files a viewer reads, by their path in the folder; optional (`house checksums`). */
  files?: Record<string, { size: number; sha256: string }>;
}
