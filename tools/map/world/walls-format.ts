/**
 * The walls of a world package: one GLB per road tile, shared by the build
 * (../walls.ts) and the viewer. See tools/map/README.md, "Walls".
 *
 * A file has one node per kind of wall it holds, with `WallExtras`. The
 * triangles begin with the upright sides along the walls: `sides` quads of six
 * indices, a b c, a c d, with a and b at the foot and c and d on the top over
 * b and a, seen from outside with a on the left. A viewer reads from them
 * where a car stops. TEXCOORD_0 is in metres: along the wall, and the height
 * above sea level (on the top: the distance from the side), of a barrier the
 * height above its road. `WALL_ATTRIBUTE`
 * holds two bytes, 0…1 in a shader: the code of the look (÷ 255; of a
 * barrier: `BARRIER_CODES`), and a
 * number that differs from wall to wall.
 */

export const WALLS_FILES = 'walls/{x}_{y}.glb';

/**
 * What a node holds. `island`: a wall on a traffic island or inside a
 * roundabout, which an arcade race leaves out. `barrier`: guardrails, concrete
 * barriers, noise barriers and fences (../road-barriers.ts), and
 * `island-barrier` those on an island. A viewer skips a kind it does not know.
 */
export const WALL_KINDS = ['wall', 'island', 'barrier', 'island-barrier'] as const;
export type WallKind = (typeof WALL_KINDS)[number];

/** What a piece of a `barrier` node is. */
export const BARRIER_KINDS = ['guardrail', 'concrete', 'noise', 'fence'] as const;
export type BarrierKind = (typeof BARRIER_KINDS)[number];

/** A piece of a `barrier` node: its first side (it goes on to that of the next piece), what it is, and its OpenStreetMap id. One without an id is guessed by the rule for motorways: it must never go to OpenStreetMap. */
export interface BarrierPiece {
  side: number;
  kind: BarrierKind;
  osm?: string;
}

/** The extras of a node. */
export interface WallExtras {
  kind: 'walls';
  tile: string;
  walls: WallKind;
  sides: number;
  /** Of a node with barriers. */
  pieces?: BarrierPiece[];
}

/** The code of a barrier in `WALL_ATTRIBUTE`, apart from those of the walls. */
export const BARRIER_CODES: Readonly<Record<BarrierKind, number>> = { guardrail: 8, concrete: 9, noise: 10, fence: 11 };

export const WALL_ATTRIBUTE = '_WALL';
/** What a wall is made of, and its code in `WALL_ATTRIBUTE`: stones of all sizes, cut stones in rows, or concrete. */
export const WALL_LOOKS = { rubble: 0, ashlar: 1, concrete: 2 } as const;
export type WallLook = keyof typeof WALL_LOOKS;
/** The plain colour, for a viewer without a material for walls. */
export const WALL_COLOUR = '#8a857b';
