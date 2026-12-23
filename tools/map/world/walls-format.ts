/**
 * The walls of a world package: one GLB per road tile, shared by the build
 * (../walls.ts) and the viewer. See tools/map/README.md, "Walls".
 *
 * A file has one node per kind of wall it holds, with `WallExtras`. The
 * triangles begin with the upright sides along the walls: `sides` quads of six
 * indices, a b c, a c d, with a and b at the foot and c and d on the top over
 * b and a, seen from outside with a on the left. A viewer reads from them
 * where a car stops. TEXCOORD_0 is in metres: along the wall, and the height
 * above sea level (on the top: the distance from the side). `WALL_ATTRIBUTE`
 * holds two bytes, 0…1 in a shader: the code of the look (÷ 255), and a
 * number that differs from wall to wall.
 */

export const WALLS_FILES = 'walls/{x}_{y}.glb';

/**
 * What a node holds. `island`: a wall on a traffic island or inside a
 * roundabout, which an arcade race leaves out. Later kinds (guardrails,
 * fences, noise barriers) join this list; a viewer skips a kind it does not know.
 */
export const WALL_KINDS = ['wall', 'island'] as const;
export type WallKind = (typeof WALL_KINDS)[number];

/** The extras of a node. */
export interface WallExtras {
  kind: 'walls';
  tile: string;
  walls: WallKind;
  sides: number;
}

export const WALL_ATTRIBUTE = '_WALL';
/** What a wall is made of, and its code in `WALL_ATTRIBUTE`: stones of all sizes, cut stones in rows, or concrete. */
export const WALL_LOOKS = { rubble: 0, ashlar: 1, concrete: 2 } as const;
export type WallLook = keyof typeof WALL_LOOKS;
/** The plain colour, for a viewer without a material for walls. */
export const WALL_COLOUR = '#8a857b';
