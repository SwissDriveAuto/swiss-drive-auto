/**
 * Trees of the game look: simple low-poly broadleaf and conifer shapes,
 * instanced, planted from the land cover of the world package near the
 * camera (tools/map/world/ground-format.ts), and far away as cards
 * (tree-impostors.ts).
 *
 * - **Planting** (`plantTrees`, pure): candidates on a jittered grid of about
 *   6 m, each kept with the forest share at its spot (open forest and shrub
 *   forest get fewer), never on water, roads, paths, the ground around
 *   buildings, rock or snow, nor inside the house's cut; plus the single
 *   trees of swissTLM3D. Everything is seeded by the world position, so the
 *   same tree stands in the same place every time, whichever cell plants it.
 *   Conifers become likelier with height.
 * - **Clearance:** where the land cover carries the clearance
 *   plane (ground-format.ts), a generated tree keeps its whole crown, plus
 *   `CLEARANCE_MARGIN`, off every road, track and bridge 2 m wide or more and
 *   off the buildings' plans, and its trunk off narrow paths (the canopy may
 *   close over a footpath). The plane is part of the land cover both steps
 *   plant from, so the 3D trees and the cards keep the same trees. Mapped
 *   single trees are real: they stay where mapped (the build only moves one
 *   whose trunk stands in a carriageway).
 * - **Lower beside a road** (`roadsideSize`): in a wood the generated trees
 *   next to a road are drawn smaller, as at a real edge of a wood, so the
 *   mountains show over them. It is a look of the free drive only: the
 *   planting and the trunks are the same, the size is a number of its own per
 *   tree, and `vtTreeLow` says how much of it counts (0 while a race is in
 *   play: every tree has its full size).
 * - **Edits** (`TreeEdits`): the hook for a designer tool: spots where no tree
 *   may stand, and trees placed by hand, which no rule removes. Those are
 *   only a picture: they have no trunk for the collision (`Planted.byHand`).
 * - **Ranks:** every tree has a rank, and density by distance keeps the
 *   trees whose rank is below `treeDensity(distance)`. The ranks are nested
 *   in blocks of 2 × 2, 4 × 4, … grid points (`representative`): each block
 *   has one representative, chosen from its four sub-blocks' ones, and a
 *   point's rank band is the largest block it represents. So the trees below
 *   any rank are spread evenly (a jittered grid of a wider spacing), and a
 *   cell far away plants only those, visiting one point per block.
 * - **Density by distance:** the vertex shader keeps a tree only while its
 *   rank is below the density at its distance, and makes the remaining trees
 *   larger with distance. So that nobody sees one come, more trees than that
 *   have begun to grow, and each grows slowly (`treeGrowth`). Up to `full`
 *   all trees, then (full / distance)²; beyond `radius` the curve goes on more
 *   slowly, (radius / distance)^IMPOSTOR_FALLOFF, out to the card step's
 *   radius. The 3D trees
 *   dither out over the last part of their radius (`BAND`), before whole cards.
 *   Each cell draws only the instances that can be shown (sorted by rank).
 * - **Detail by distance** (tree-near.ts): the trees around the cameras are
 *   gathered from their cells, and each is drawn in the detail that its own
 *   distance asks for. The cells draw the rest, in the simplest shape. Only
 *   the gathered trees cast shadows, within the shadow distance.
 * - **Shapes:** a broadleaf's crown is several masses of leaves
 *   (`CROWN_LOBES`) on a forked trunk, a conifer layers of drooping branches
 *   (`coniferTiers`); the cards of the far trees are painted from the same.
 * - **Leaves** (medium and high): near the camera (`TWIG_DISTANCE`) the crown
 *   is made of cards of twigs that turn towards the eye; farther away its
 *   solid masses get clusters of leaves from a small procedural texture laid
 *   on from three sides: shade between them, normals turned by them, and a
 *   ragged outline where the crown turns away from the eye. Crowns sway a
 *   little in the wind.
 * - **Real leaves** (`TreeLayer.setLeaves`, leafy-trees.ts): with the
 *   photographs of leaves, needles and bark the gathered trees have other
 *   shapes and materials; the painted ones stay for those beyond, for bare
 *   trees, and where the photographs are missing or not wanted.
 * - **Winter** (`TreeLayer.setBare`): broadleaf trees without leaves, with the
 *   same trunks and the same planting: limbs, and cards of bare twigs that
 *   keep the direction of their branch (bare-trees.ts). They have materials
 *   of their own, made when first needed; the cells keep their trees and only
 *   change their shapes.
 * - **Instances** carry their position, size, turn, rank and size beside a road only (28 bytes);
 *   the shader turns, scales and tints them, so building a cell is no work
 *   per tree.
 *
 * Collision: `trunksNear` gives the trunks (thin vertical cylinders, no
 * crowns) of the planted trees near a point, from a spatial hash per cell
 * built on first use (`TrunkCollision`, a collision part for walker and car).
 */
import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshDepthMaterial,
  MeshLambertMaterial,
  Quaternion,
  RGBADepthPacking,
  Sphere,
  Vector3,
  Vector4,
  type DataTexture,
  type Material,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clearanceAt, type GroundTile } from '../../tools/map/world/ground-format.ts';
import type { Quality } from './graphics.ts';
import { BARE_ALPHA_GLSL, SPRAY_SIZE, bareCrown, bareTwigTexture, twigColour, type BranchPoint } from './bare-trees.ts';
import { leafyBroadleaf, leafyConifer, leafyMaterials, type LeafUniforms } from './leafy-trees.ts';
import { LastEyes, nearestEye, type Eye } from './eyes.ts';
import { SNOW_GLSL } from './ground-material.ts';
import { SNOW_UP_GLSL } from './snow-cover.ts';
import type { CollisionWorld } from './collider.ts';
import { byte, cellular, fbm, hash, tilingTexture } from './procedural.ts';
import type { Point3Like } from './tiles.ts';
import { still } from './still.ts';
import { FAR, LOD_DISTANCE, NearTrees, type NearLook, type NearUniforms } from './tree-near.ts';
import { BAND, EARLY, GROWTH, SMALL, calm, FACING_LIGHT, FRAGMENT_BODY, FRAGMENT_HEAD, SCREEN_BODY, SHADOW_BODY, VERTEX_BODY, VERTEX_HEAD, type TreeUniforms } from './tree-shaders.ts';

export { BAND, DENSITY_GLSL, type TreeUniforms } from './tree-shaders.ts';

export interface TreeBudget {
  /** Full density within this distance, m; beyond, (full / distance)² … */
  full: number;
  /** … as far as this, m, and then more slowly (`IMPOSTOR_FALLOFF`). */
  radius: number;
  /** 3D trees within this distance of the camera, m. */
  solid: number;
  /** From this share of `solid` to `solid` the cards and the 3D trees take turns (default `BAND`). */
  band?: number;
  /** Trees closer than this cast shadows, m (0: none). */
  shadows: number;
  /** Cards (impostors) from the end of the 3D trees out to this distance, m (0: none). */
  impostors: number;
}

export const TREE_BUDGETS: Record<Quality, TreeBudget> = {
  lowest: { full: 100, radius: 300, solid: 300, shadows: 0, impostors: 1200 },
  low: { full: 160, radius: 600, solid: 600, shadows: 0, impostors: 2500 },
  medium: { full: 260, radius: 900, solid: 900, shadows: 200, impostors: 4500 },
  high: { full: 360, radius: 1200, solid: 1200, shadows: 300, impostors: 7000 },
};

/** The cards begin here when they show the trees as they are close by (tree-pictures.ts), m. */
export const PICTURED = 120;
/** … and take turns with the 3D trees over a longer way than the painted ones: both show the same tree. */
const PICTURED_BAND = 0.6;
const pictured = { solid: PICTURED, band: PICTURED_BAND };
/** Nearer than this a budget has no cards, m. */
export const cardsFrom = (b: TreeBudget): number => b.solid * (b.band ?? BAND);
/** The budgets with such cards: fewer trees in 3D, and all of them out to where one is so small that nobody sees it come. */
export const PICTURE_BUDGETS: Record<Quality, TreeBudget> = {
  lowest: { ...TREE_BUDGETS.lowest, ...pictured },
  low: { ...TREE_BUDGETS.low, ...pictured },
  medium: { ...TREE_BUDGETS.medium, ...pictured, full: 850, radius: 2400 },
  high: { ...TREE_BUDGETS.high, ...pictured, full: 1150, radius: 3500 },
};

/** 3D trees are planted this far, m: also where cards show them, as far as they throw shadows. */
const planted = (b: TreeBudget): number => Math.max(b.solid, LOD_DISTANCE);

/** Beyond the radius of the budget the density falls as (radius / distance)^this: slower than (full / distance)², so the canopy keeps its shape. */
export const IMPOSTOR_FALLOFF = 1;

/** Spacing of the planting grid, m (a closed forest: about one tree per 40 m²). */
export const TREE_SPACING = 6.3;
/** Levels of nested blocks for the ranks: up to 2^8 grid points (1.6 km). */
export const RANK_LEVELS = 8;

export type Species = 'broadleaf' | 'conifer';
export const SPECIES: readonly Species[] = ['broadleaf', 'conifer'];

/** Per species, the planted trees: x, y, z, scale, turn (radians), rank, `roadsideSize`, sorted by rank. */
export interface Planted extends Readonly<Record<Species, Float32Array>> {
  /** The feet of those placed by hand (`footOf`): only a picture, without a trunk to drive into. Absent when there are none. */
  byHand?: ReadonlySet<string>;
}
/** A tree's place as its list has it. */
const footOf = (x: number, z: number): string => `${Math.fround(x)} ${Math.fround(z)}`;
export const STRIDE = 7;

export interface Box2 {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** A land-cover image and the square it covers. */
export interface GroundPiece {
  box: Box2;
  ground: GroundTile;
}

/** A tree placed by hand (designer tool): planted whatever the land cover and the rules say. It is only a picture: nothing drives into its trunk. */
export interface PlacedTree {
  x: number;
  z: number;
  species: Species;
  /** Size, 1 = the shape's own (about 14 m broadleaf, 18 m conifer); default 1. */
  scale?: number;
  /** Turn about the vertical, radians; default from the position. */
  turn?: number;
}

/** A spot where no tree may stand: any generated or mapped tree whose trunk is within `r` of (x, z) is left out. */
export interface TreeRemoval {
  x: number;
  z: number;
  /** m; default `REMOVAL_RADIUS`. */
  r?: number;
}

/** Changes a designer tool makes to the planting (not stored here; the tool keeps them). */
export interface TreeEdits {
  removed: readonly TreeRemoval[];
  placed: readonly PlacedTree[];
}

export const REMOVAL_RADIUS = 1.5;

/** A planted tree found by a ray (the designer's removal tool). */
export interface PickedTree {
  x: number;
  y: number;
  z: number;
  species: Species;
  scale: number;
  rank: number;
  /** From the ray's origin, m. */
  distance: number;
}

/** Height of each shape at scale 1 (about), m: the picking cylinder's. */
export const TREE_HEIGHT: Readonly<Record<Species, number>> = { broadleaf: 14, conifer: 18 };

/** Horizontal reach of each shape's crown at scale 1 (the broadleaf's bumps reach 1.15 × 4.3 m; the conifer's lowest tier), m. */
export const CROWN_RADIUS: Readonly<Record<Species, number>> = { broadleaf: 4.95, conifer: 3.3 };
/** Radius of each shape's trunk at its foot at scale 1, m. */
export const TRUNK_RADIUS: Readonly<Record<Species, number>> = { broadleaf: 0.38, conifer: 0.32 };
/** Generated trees keep this much more than their crown off roads and buildings (their trunk off paths), m. */
export const CLEARANCE_MARGIN = 0.5;

const fract = (v: number): number => v - Math.floor(v);
/** The horizontal stretch the shaders give a tree from its turn (the larger of `vtTreeAxes` x and z). */
export const treeSpread = (turn: number): number => {
  const r = turn / (Math.PI * 2);
  return Math.max(0.88 + 0.24 * fract(r * 13.7), 0.88 + 0.24 * fract(r * 5.1));
};

/** Generated trees nearer than this to a road or a building are lower in a free drive, m (within the reach of the clearance plane). */
export const ROADSIDE = 23.5;

/**
 * The share of its size that a generated tree at (x, z), `clear` m from the nearest road or building, keeps in a free drive.
 * No even hedge: every tree has its own share, and in patches of about 60 m the trees stay taller.
 */
export function roadsideSize(clear: number, x: number, z: number): number {
  if (clear >= ROADSIDE) return 1;
  const u = x / 60;
  const v = z / 60;
  const [i, k] = [Math.floor(u), Math.floor(v)];
  const [s, t] = [smoothstep(0, 1, u - i), smoothstep(0, 1, v - k)];
  const h = (a: number, b: number) => hash(i + a, k + b, 401);
  const patch = (h(0, 0) * (1 - s) + h(1, 0) * s) * (1 - t) + (h(0, 1) * (1 - s) + h(1, 1) * s) * t;
  const low = 0.4 + 0.2 * hash(Math.round(x * 16), Math.round(z * 16), 402);
  return 1 - (1 - low) * smoothstep(ROADSIDE, 16, clear) * (0.3 + 0.7 * smoothstep(0.15, 0.45, patch));
}

export interface PlantOptions {
  /** World-frame square to plant (trees whose position falls inside it). */
  box: Box2;
  /** The land cover over the box: one tile of exactly the box, or pieces (the first that holds a point is used: list finer pieces first). */
  ground: GroundTile | GroundPiece[];
  /** Terrain height at (x, z), or undefined where none is loaded. */
  heightAt: (x: number, z: number) => number | undefined;
  /** No tree where this is true (the house). */
  blocked?: (x: number, z: number) => boolean;
  /** A designer tool's removals and placed trees (all of them; those outside the box are ignored). */
  edits?: TreeEdits;
  /** Only trees with a rank below this (cells far away need few). */
  maxRank?: number;
  spacing?: number;
}

/** Probability of a conifer at height h (m above sea level). */
export const coniferShare = (h: number): number => 0.08 + 0.84 * Math.min(1, Math.max(0, (h - 750) / 700));

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** How many trees have begun to grow at distance d, as a share of all: more than 1 where the last of them have grown for a while. */
function begun(d: number, b: TreeBudget): number {
  const dd = Math.max(d, 1);
  const near = (b.full / Math.min(dd, b.radius)) ** 2 * (EARLY + (1 - EARLY) * past(dd, b));
  if (!b.impostors) return dd >= b.solid ? 0 : near * smoothstep(b.solid, cardsFrom(b), dd);
  const far = dd <= b.radius ? near : near * (b.radius / dd) ** IMPOSTOR_FALLOFF;
  return far * smoothstep(b.impostors, b.impostors * 0.8, dd);
}

/** 0 up to the radius of the budget, 1 from twice as far. */
const past = (d: number, b: TreeBudget): number => Math.min(1, Math.max(0, d / b.radius - 1));

/** Share of the trees shown at distance d, also those that have only begun to grow. */
export const treeDensity = (d: number, b: TreeBudget): number => Math.min(1, begun(d, b));

/** How much of its size the tree of a rank has at distance d (the shaders compute the same, `DENSITY_GLSL`). */
export function treeGrowth(d: number, rank: number, b: TreeBudget): number {
  const density = begun(d, b);
  if (rank >= density) return 0;
  const grown = (1 - rank / density) / (GROWTH[0] + (GROWTH[1] - GROWTH[0]) * past(d, b));
  return Math.min(1, Math.max(0, (1 - rank) / SMALL)) * Math.min(1, Math.max(0, grown));
}

/** The smallest rank band holding every rank below r: plant blocks of 2^k points. */
export function rankLevel(r: number): number {
  let k = 0;
  while (k < RANK_LEVELS && 4 ** -(k + 1) >= r) k++;
  return k;
}

/** The highest rank planted for a cell that needs ranks below r (whole bands, so a cell is planted again only after the density at least quadruples). */
export const bandTop = (r: number): number => (r >= 1 ? 1 : 4 ** -rankLevel(r));

/** The grid point representing block (bx, bz) of 2^k × 2^k points: one of its four sub-blocks' representatives, chosen by hash. */
export function representative(k: number, bx: number, bz: number): [number, number] {
  for (let j = k; j > 0; j--) {
    const c = (hash(bx, bz, 500 + j) * 4) | 0;
    bx = bx * 2 + (c & 1);
    bz = bz * 2 + (c >> 1);
  }
  return [bx, bz];
}

/** Rank of the representative (gx, gz) of block (bx, bz) at level k: in [4^-(L+1), 4^-L) for the largest level L ≥ k it represents. */
function rankOf(k: number, bx: number, bz: number, gx: number, gz: number): number {
  while (k < RANK_LEVELS) {
    const px = bx >> 1;
    const pz = bz >> 1;
    const c = (hash(px, pz, 500 + k + 1) * 4) | 0;
    if (px * 2 + (c & 1) !== bx || pz * 2 + (c >> 1) !== bz) break;
    bx = px;
    bz = pz;
    k++;
  }
  const h = hash(gx, gz, 104);
  return k >= RANK_LEVELS ? h * 4 ** -RANK_LEVELS : 4 ** -(k + 1) * (1 + 3 * h);
}

/** Plants the trees of one square; undefined when the terrain under it is not loaded. */
export function plantTrees(o: PlantOptions): Planted | undefined {
  const work = planting(o);
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}

/** A planting pauses after looking at this many places (about 0.2 ms). */
const PORTION = 256;

/** The same in portions, so that a large cell does not hold up a frame. */
function* planting(o: PlantOptions): Generator<undefined, Planted | undefined> {
  const { box } = o;
  const g = o.spacing ?? TREE_SPACING;
  const maxRank = o.maxRank ?? 1;
  const pieces: GroundPiece[] = Array.isArray(o.ground) ? o.ground : [{ box, ground: o.ground }];
  const lists: Record<Species, number[]> = { broadleaf: [], conifer: [] };
  const inBox = (x: number, z: number) => x >= box.minX && x < box.maxX && z >= box.minZ && z < box.maxZ;
  const removed = (o.edits?.removed ?? []).filter((r) => {
    const rr = r.r ?? REMOVAL_RADIUS;
    return r.x + rr >= box.minX && r.x - rr < box.maxX && r.z + rr >= box.minZ && r.z - rr < box.maxZ;
  });
  const isRemoved = (x: number, z: number) => removed.some((r) => Math.hypot(x - r.x, z - r.z) < (r.r ?? REMOVAL_RADIUS));
  /** The piece of land cover holding (x, z). */
  const pieceAt = (x: number, z: number): GroundPiece | undefined => {
    for (const p of pieces) if (x >= p.box.minX && x < p.box.maxX && z >= p.box.minZ && z < p.box.maxZ) return p;
    return undefined;
  };
  /** How far a generated tree of this crown and trunk stands from the nearest road or building, m (Infinity without the clearance plane); undefined when it is not clear of them and of the paths. */
  const clear = (p: GroundPiece, x: number, z: number, crown: number, trunk: number): number | undefined => {
    const u = (x - p.box.minX) / (p.box.maxX - p.box.minX);
    const v = (z - p.box.minZ) / (p.box.maxZ - p.box.minZ);
    const roads = clearanceAt(p.ground, u, v, 0);
    if (roads === undefined) return Infinity;
    return roads >= crown + CLEARANCE_MARGIN && clearanceAt(p.ground, u, v, 1)! >= trunk + CLEARANCE_MARGIN ? roads : undefined;
  };
  /** Adds a tree; false when the terrain under it is not loaded (the cell waits), undefined when the clearance rule leaves it out. */
  const add = (x: number, z: number, seed: number, rank: number, sizeScale: number, rule?: GroundPiece, fixed?: PlacedTree): boolean | undefined => {
    const y = o.heightAt(x, z);
    if (y === undefined) return false;
    const h = (k: number) => hash(Math.round(x * 16), Math.round(z * 16), seed + k);
    const species: Species = fixed?.species ?? (h(1) < coniferShare(y) ? 'conifer' : 'broadleaf');
    const scale = fixed ? (fixed.scale ?? 1) : (0.72 + 0.56 * h(2)) * sizeScale;
    const turn = fixed?.turn ?? h(3) * Math.PI * 2;
    const off = rule ? clear(rule, x, z, CROWN_RADIUS[species] * scale * treeSpread(turn), TRUNK_RADIUS[species] * scale) : Infinity;
    if (off === undefined) return undefined;
    lists[species].push(x, y, z, scale, turn, rank, roadsideSize(off, x, z));
    return true;
  };
  const k0 = rankLevel(maxRank);
  const step = 2 ** k0;
  const bx0 = Math.floor(Math.floor(box.minX / g) / step);
  const bx1 = Math.floor(Math.floor(box.maxX / g) / step);
  const bz0 = Math.floor(Math.floor(box.minZ / g) / step);
  const bz1 = Math.floor(Math.floor(box.maxZ / g) / step);
  let looked = 0;
  for (let bz = bz0; bz <= bz1; bz++)
    for (let bx = bx0; bx <= bx1; bx++) {
      if (++looked % PORTION === 0) yield;
      const [gx, gz] = representative(k0, bx, bz);
      const x = (gx + 0.1 + 0.8 * hash(gx, gz, 101)) * g;
      const z = (gz + 0.1 + 0.8 * hash(gx, gz, 102)) * g;
      if (!inBox(x, z)) continue;
      const p = pieceAt(x, z);
      if (!p) continue;
      const n = p.ground.size;
      const pb = p.box;
      const px = Math.min(n - 1, Math.floor(((x - pb.minX) / (pb.maxX - pb.minX)) * n));
      const pz = Math.min(n - 1, Math.floor(((z - pb.minZ) / (pb.maxZ - pb.minZ)) * n));
      const k = (pz * n + px) * 4;
      const a = p.ground.a;
      const b = p.ground.b;
      const forest = a[k]! / 255;
      if (forest < 0.05 || hash(gx, gz, 103) >= forest) continue;
      // rock, snow, water, wetland, gravel (ground round buildings, paths), asphalt
      if (a[k + 1]! > 128 || a[k + 3]! > 76 || b[k]! > 38 || b[k + 2]! > 64 || b[k + 3]! > 38) continue;
      const rank = rankOf(k0, bx, bz, gx, gz);
      if (rank >= maxRank) continue;
      if (o.blocked?.(x, z) || isRemoved(x, z)) continue;
      if (add(x, z, 200, rank, forest > 0.8 ? 1 : 0.85, p) === false) return undefined;
    }
  // the single trees: they stand out of the fields, so they are kept further away (lower rank)
  for (const p of pieces) {
    const pb = p.box;
    const t = p.ground.trees;
    for (let i = 0; i < t.length; i += 2) {
      const x = pb.minX + (t[i]! / 65536) * (pb.maxX - pb.minX);
      const z = pb.minZ + (t[i + 1]! / 65536) * (pb.maxZ - pb.minZ);
      // inside the box, and from the piece that covers the point (finer pieces win)
      if (!inBox(x, z) || pieceAt(x, z) !== p) continue;
      const rank = hash(Math.round(x * 16), Math.round(z * 16), 304) * 0.4;
      if (rank >= maxRank || o.blocked?.(x, z) || isRemoved(x, z)) continue;
      if (add(x, z, 300, rank, 0.9) === false) return undefined;
    }
  }
  // trees placed by hand: always (no rule, no removal), ranked like the single trees
  const byHand = new Set<string>();
  for (const t of o.edits?.placed ?? []) {
    if (!inBox(t.x, t.z)) continue;
    const rank = hash(Math.round(t.x * 16), Math.round(t.z * 16), 304) * 0.4;
    if (rank >= maxRank) continue;
    if (add(t.x, t.z, 300, rank, 1, undefined, t) === false) return undefined;
    byHand.add(footOf(t.x, t.z));
  }
  const sorted = {} as Record<Species, Float32Array>;
  for (const s of SPECIES) {
    yield;
    sorted[s] = sortByRank(lists[s]);
  }
  yield;
  return { ...sorted, ...(byHand.size ? { byHand } : {}) };
}

function sortByRank(list: number[]): Float32Array {
  const count = list.length / STRIDE;
  // the rank and the place in the list in one number, since plain numbers are sorted much faster (the bits of positive floats are in the order of the floats)
  const ranks = new Float32Array(count);
  for (let i = 0; i < count; i++) ranks[i] = list[i * STRIDE + 5]!;
  const bits = new Uint32Array(ranks.buffer);
  const order = new Float64Array(count);
  for (let i = 0; i < count; i++) order[i] = bits[i]! * 2 ** 20 + i;
  order.sort();
  const arr = new Float32Array(list.length);
  for (let dst = 0; dst < count; dst++) {
    const src = order[dst]! % 2 ** 20;
    for (let k = 0; k < STRIDE; k++) arr[dst * STRIDE + k] = list[src * STRIDE + k]!;
  }
  return arr;
}

/** Instances with a rank below `rank`: the prefix of a planted (rank-sorted) list. */
export function countBelow(list: Float32Array, rank: number): number {
  let lo = 0;
  let hi = list.length / STRIDE;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid * STRIDE + 5]! < rank) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 3D trees of a list that are wanted at `distance`: those with a rank below the density there (none beyond the last of them). */
export function visibleCount(list: Float32Array, distance: number, b: TreeBudget): number {
  if (distance >= planted(b)) return 0;
  return countBelow(list, treeDensity(distance, b));
}

// ------------------------------------------------------------------ shaders

/** The leaf texture's side, px, and the metres of crown it covers. */
const LEAF_SIZE = 128;
const LEAF_METRES = 5;

/** R: clusters of leaves (light in the middle, dark gaps); G, B: noise that turns the normals. */
export function leafTexture(): DataTexture {
  const n = LEAF_SIZE;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = x / n;
      const v = y / n;
      const big = cellular(u, v, 7, 601);
      const small = cellular(u, v, 22, 607);
      const o = (y * n + x) * 4;
      data[o] = byte(0.5 * Math.min(1, (big.f2 - big.f1) * 1.5) * (0.7 + 0.5 * big.id) + 0.5 * Math.min(1, (small.f2 - small.f1) * 2) * (0.6 + 0.6 * small.id));
      data[o + 1] = byte(0.5 + (fbm(u, v, 10, 3, 613) - 0.5) * 1.9);
      data[o + 2] = byte(0.5 + (fbm(u, v, 10, 3, 617) - 0.5) * 1.9);
      data[o + 3] = 255;
    }
  return tilingTexture(data, n, 2);
}

/** A twig's leaves on a card. R: light and shade of the single leaves; G, B: how they turn; A: where there is a leaf. */
export function twigTexture(): DataTexture {
  const n = LEAF_SIZE;
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) data.set([110, 128, 128, 0], i * 4);
  const leaves = 190;
  for (let i = 0; i < leaves; i++) {
    // dense in the middle, single leaves at the rim; the later (upper) ones are lighter
    const a = hash(i, 1, 951) * Math.PI * 2;
    const d = 0.43 * hash(i, 2, 951) ** 0.62 * (0.82 + 0.18 * Math.sin(a * 5 + 1));
    const cx = (0.5 + d * Math.cos(a)) * n;
    const cy = (0.5 + d * Math.sin(a)) * n;
    const turn = hash(i, 3, 951) * Math.PI * 2;
    const long = n * (0.042 + 0.024 * hash(i, 4, 951));
    const wide = long * (0.45 + 0.2 * hash(i, 5, 951));
    const light = 0.3 + 0.45 * (i / leaves) + 0.25 * hash(i, 6, 951);
    const [gx, gy] = [hash(i, 7, 951), hash(i, 8, 951)];
    for (let y = Math.max(0, Math.floor(cy - long)); y <= Math.min(n - 1, cy + long); y++)
      for (let x = Math.max(0, Math.floor(cx - long)); x <= Math.min(n - 1, cx + long); x++) {
        const p = ((x - cx) * Math.cos(turn) + (y - cy) * Math.sin(turn)) / long;
        const q = (-(x - cx) * Math.sin(turn) + (y - cy) * Math.cos(turn)) / wide;
        // pointed at both ends
        if (Math.abs(q) > 1 - p * p) continue;
        data.set([byte(light * (Math.abs(q) < 0.14 ? 1.12 : 1 - 0.18 * Math.abs(q))), byte(0.2 + 0.6 * gx), byte(0.2 + 0.6 * gy), 255], (y * n + x) * 4);
      }
  }
  const tex = tilingTexture(data, n, 2);
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  return tex;
}

const LEAF_VERTEX_HEAD = /* glsl */ `
varying vec3 vtLeafP;
varying vec3 vtLeafN;
varying float vtLeafD;`;

const LEAF_FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D vtLeafTex;
uniform sampler2D vtTwigTex;
varying vec3 vtLeafP;
varying vec3 vtLeafN;
varying float vtLeafD;
float vtCrown;
vec3 vtLeaf;`;

// bark: upright furrows; a solid crown: leaves laid on from three sides; a twig card: its own leaves
const LEAF_COLOUR = /* glsl */ `
  vtCrown = step(-1.5, vtTwigUv.x);
  {
    vec3 w = abs(normalize(vtLeafN));
    w /= w.x + w.y + w.z;
    vec3 q = vtLeafP * ${(1 / LEAF_METRES).toFixed(3)};
    vtLeaf = texture2D(vtLeafTex, q.zy).rgb * w.x + texture2D(vtLeafTex, q.xz).rgb * w.y + texture2D(vtLeafTex, q.xy).rgb * w.z;
    vec3 bark = texture2D(vtLeafTex, vec2((q.x + q.z) * 2.3, q.y * 0.35)).rgb;
    vec4 twig = texture2D(vtTwigTex, vtTwigUv);
    float card = step(-0.5, vtTwigUv.x);
    // (the smaller mip levels lose leaves: keep the crown's cover)
    if (card > 0.5 && twig.a * (1.0 + 0.6 * smoothstep(25.0, 160.0, vtLeafD)) < 0.5) discard;
    vtLeaf = mix(vtLeaf, twig.rgb, card);
    diffuseColor.rgb *= mix(0.55 + 0.95 * bark.r, mix(0.42 + 1.45 * vtLeaf.r, 0.35 + 1.25 * vtLeaf.r, card), vtCrown);
  }`;

/** How much of a bare spray of twigs is snow, seen from too far to tell its upper side; the far cards use it too. */
export const TWIG_SNOW = 0.4;

// snow on the crowns (before the light), ragged by the leaves
const CROWN_SNOW = /* glsl */ `
  if (vtSnow > 0.0 && vtTwigUv.x > -1.5) {
    float up = vtSnowUp(normalize(vNormal));
    #ifdef VT_PLAIN_TREES
    float rough = 0.0;
    #else
    // (the mean of each leaf texture taken off, so a crown of cards carries as much as a solid one)
    float rough = vtLeaf.r - (vtTwigUv.x > -0.5 ? 0.68 : 0.42);
    #endif
    // a conifer carries it on every layer of branches, a crown in leaf only a little
    float lie = vtTwigUv.y < -2.5 ? 0.85 * smoothstep(0.42, 0.72, up + 0.3 * rough) : 0.5 * smoothstep(0.1, 0.7, up + 0.9 * rough);
    diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_GLSL}, lie * vtSnow);
  }`;

const LEAF_NORMAL = /* glsl */ `
  if (vtCrown > 0.5) {
    // the outline: leaves stick out, the gaps between them show what is behind
    float vtFacing = dot(normal, normalize(vViewPosition));
    if (vtTwigUv.x < -0.5 && vtFacing < 0.42 * (1.0 - vtLeaf.r * 1.35) * smoothstep(260.0, 120.0, vtLeafD)) discard;
    normal = normalize(normal + (vtLeaf.gbr - 0.5) * vec3(1.1, 1.1, 0.5));
  }`;

const FACING_EYE = /* glsl */ `
      vec3 vtTo = normalize(vtTreeEye - transformed + vec3(1e-3, 0.0, 1e-3));
      vec3 vtSide = normalize(vec3(vtTo.z, 0.0, -vtTo.x));
      vec3 vtAbove = cross(vtTo, vtSide);`;
/** A card of bare twigs keeps the direction of its branch (the shape's normal) and only rolls about it, towards `vtTo`. */
const FACING_BARE = /* glsl */ `
      vec3 vtAbove = vtTurn(normal * vtTreeAxes(vtR), vtTree2.x);
      vec3 vtSide = normalize(cross(vtAbove, VT_TO) + vec3(1e-4, 0.0, 0.0));`;
// (and which way on the card is up, for its snow)
const FACING_BARE_EYE = `${FACING_BARE.replace('VT_TO', 'vtTreeEye - transformed')}
      vtTwigUp = normalize(vec2(vtSide.y, vtAbove.y) + 1e-4);`;
// (mirrored and moved back like the leaves')
const FACING_BARE_LIGHT = `${FACING_BARE.replace('VT_TO', '-vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])')}
      transformed -= vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) * 1.6;`;

/** What the bare trees' own fragment shaders share: the share of a pixel their twigs cover. */
const BARE_FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D vtTwigTex;
varying float vtSeed;
${BARE_ALPHA_GLSL}
// (close up, where a texel is larger than a pixel, the twigs keep crisp edges)
float vtTwigCover(float a) {
  float w = clamp(length(fwidth(vtTwigUv)) * ${(SPRAY_SIZE / Math.SQRT2).toFixed(1)}, 0.2, 1.0);
  return clamp((a - 0.5) / w + 0.5, 0.0, 1.0);
}`;

// bark: upright furrows (not on low quality); a card: its twigs
const BARE_COLOUR = /* glsl */ `
  {
    vec4 twig = texture2D(vtTwigTex, vtTwigUv);
    if (vtTwigUv.x > -0.5) {
      diffuseColor.rgb *= 2.0 * twig.r;
      diffuseColor.a = vtBareAlpha(vtTwigCover(twig.a), vtSeed);
      if (diffuseColor.a < 0.01) discard;
    }
    #ifndef VT_PLAIN_TREES
    else diffuseColor.rgb *= 0.55 + 0.95 * texture2D(vtLeafTex, vec2((vtLeafP.x + vtLeafP.z) * ${(2.3 / LEAF_METRES).toFixed(3)}, vtLeafP.y * ${(0.35 / LEAF_METRES).toFixed(3)})).r;
    #endif
  }`;

// snow on the bare tree: on the upper side of the limbs, and a line along the upper edge of the twigs, which from afar is a share of them
const BARE_SNOW = /* glsl */ `
  {
    vec2 dx = dFdx(vtTwigUv);
    vec2 dy = dFdy(vtTwigUv);
    if (vtSnow > 0.0) {
      float lie = smoothstep(0.2, 0.6, vtSnowUp(normalize(vNormal)));
      if (vtTwigUv.x > -0.5) {
        float k = smoothstep(0.7, 1.6, length(dx) * ${SPRAY_SIZE.toFixed(1)});
        lie = ${TWIG_SNOW.toFixed(2)};
        // (a second look at the twigs only where it shows)
        if (k < 1.0) lie = mix(1.0 - smoothstep(0.35, 0.75, textureGrad(vtTwigTex, vtTwigUv + vtTwigUp * ${(2.2 / SPRAY_SIZE).toFixed(5)}, dx, dy).a), lie, k);
      }
      diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_GLSL}, 0.95 * lie * vtSnow);
    }
  }`;

/** The materials of the bare trees: `colour` or, for the shadow pass, depth. */
function patchBareTrees(material: Material, uniforms: TreeUniforms, colour: boolean, leaf: { value: DataTexture | null }, twig: { value: DataTexture | null }): void {
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer) => {
    Object.assign(shader.uniforms, uniforms, { vtTwigTex: twig, vtLeafTex: leaf });
    const body = VERTEX_BODY.replace('VT_SHADOW', colour ? SCREEN_BODY : SHADOW_BODY)
      .replace('VT_FACING', colour ? FACING_BARE_EYE : FACING_BARE_LIGHT)
      // a card's length follows the tree's own stretch, as the limbs do
      .replace('VT_LEAF', `vtSeed = fract(vtR * 61.0 + dot(normal, vec3(7.1, 3.3, 5.7)));${colour ? ' vtLeafP = position * vtTree.w + vec3(vtR * 37.0);' : ''}`);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}\nvarying float vtSeed;${colour ? '\nvarying vec3 vtLeafP;\nvarying vec2 vtTwigUp;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${body}`);
    let f = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}${BARE_FRAGMENT_HEAD}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>${FRAGMENT_BODY}`);
    if (colour) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  objectNormal = vtTurn(objectNormal, vtTree2.x);')
        .replace('#include <color_vertex>', '#include <color_vertex>\n  vColor.rgb *= vtBareTint(vtTree2.x / 6.28318530718);');
      if (renderer.getContext().getContextAttributes()?.antialias) f = `#define VT_MSAA\n${f}`;
      f = f.replace('#include <common>', `#include <common>\nuniform sampler2D vtLeafTex;\nvarying vec3 vtLeafP;\nvarying vec2 vtTwigUp;${SNOW_UP_GLSL}`)
        .replace('#include <color_fragment>', `#include <color_fragment>${BARE_COLOUR}`)
        .replace('#include <lights_lambert_fragment>', `${BARE_SNOW}\n#include <lights_lambert_fragment>`);
    } else f = f.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n  if (vtTwigUv.x > -0.5 && vtBareAlpha(texture2D(vtTwigTex, vtTwigUv).a, vtSeed) < 0.5) discard;');
    shader.fragmentShader = f;
  };
  material.customProgramCacheKey = () => `vt-trees-bare${colour ? '' : '-depth'}${'VT_PLAIN_TREES' in (material.defines ?? {}) ? '-plain' : ''}`;
}

function patchTrees(material: Material, uniforms: TreeUniforms, key: string, colour: boolean, leaf: { value: DataTexture | null }, twig: { value: DataTexture | null }): void {
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    let v = shader.vertexShader.replace('#include <common>', `#include <common>${VERTEX_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_BODY.replace('VT_SHADOW', colour ? SCREEN_BODY : SHADOW_BODY).replace('VT_FACING', colour ? FACING_EYE : FACING_LIGHT).replace('VT_LEAF', colour ? 'vtLeafP = position * vtTree.w + vec3(vtR * 37.0); vtLeafN = normal; vtLeafD = vtD;' : '')}`);
    shader.uniforms.vtTwigTex = twig;
    if (colour) {
      shader.uniforms.vtLeafTex = leaf;
      v = v
        .replace('#include <common>', `#include <common>${LEAF_VERTEX_HEAD}`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  objectNormal = vtTurn(objectNormal, vtTree2.x);')
        .replace('#include <color_vertex>', '#include <color_vertex>\n  vColor.rgb *= vtTreeTint(vtTree2.x / 6.28318530718);');
    }
    shader.vertexShader = v;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`).replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>${FRAGMENT_BODY}`);
    if (!colour)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D vtTwigTex;')
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n  if (texture2D(vtTwigTex, vtTwigUv).a < 0.4 && vtTwigUv.x > -0.5) discard;');
    if (colour) shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${SNOW_UP_GLSL}`).replace('#include <lights_lambert_fragment>', `${CROWN_SNOW}\n#include <lights_lambert_fragment>`);
    if (colour && !('VT_PLAIN_TREES' in (material.defines ?? {})))
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>${LEAF_FRAGMENT_HEAD}`)
        .replace('#include <color_fragment>', `#include <color_fragment>${LEAF_COLOUR}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${LEAF_NORMAL}`);
  };
  material.customProgramCacheKey = () => `${key}${'VT_PLAIN_TREES' in (material.defines ?? {}) ? '-plain' : ''}`;
}

// ------------------------------------------------------------------ shapes

/** What a vertex belongs to, kept in `uv.x`: bark, a solid crown, or (0 … 1) a point of a twig card. */
const BARK = -2;
const SOLID = -1;
/** Kept in `uv.y` of a conifer's crown, whose layers carry more snow (the other parts repeat `uv.x`). */
const CONIFER = -3;

/** Colours a part of a tree and marks it (`uv`), with no card corner; every part has the same attributes, so they can be merged. */
const paint = (geo: BufferGeometry, colour: (x: number, y: number, z: number) => [number, number, number], mark = SOLID, kind = mark): BufferGeometry => {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) col.set(colour(pos.getX(i), pos.getY(i), pos.getZ(i)), i * 3);
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(pos.count * 2).map((_, i) => (i % 2 ? kind : mark)), 2));
  g.setAttribute('twig', new BufferAttribute(new Float32Array(pos.count * 2), 2));
  return g;
};

/** Gives a crown soft, rounded lighting: normals from its centre (scaled like the crown), not per facet. */
function roundNormals(g: BufferGeometry, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): void {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set((pos.getX(i) - cx) / (sx * sx), (pos.getY(i) - cy) / (sy * sy), (pos.getZ(i) - cz) / (sz * sz)).normalize();
    // a little of the facet normal keeps some structure
    v.lerp(new Vector3(nor.getX(i), nor.getY(i), nor.getZ(i)), 0.08).normalize();
    nor.setXYZ(i, v.x, v.y, v.z);
  }
}

const TRUNK: [number, number, number] = [0.078, 0.072, 0.052];

/** The masses of leaves a broadleaf crown is made of, shared by all its shapes and the far pictures: centre x, y, z and radius, m. */
export const CROWN_LOBES: readonly (readonly [number, number, number, number])[] = [
  [0, 8.3, 0, 2.9],
  [2.2, 7.5, 0.7, 2.05],
  [-1.5, 6.9, 1.9, 2.1],
  [-1.0, 7.8, -2.2, 2.05],
  [1.2, 6.3, -1.9, 1.7],
  [1.0, 10.3, 0.8, 1.95],
  [-1.2, 10.1, 0.1, 2.0],
  [0.2, 11.7, -0.4, 1.55],
];

/** A broadleaf's leaves at a height: shaded and cool low inside, lighter and yellower at the top. */
export function leafColour(y: number, v: number): [number, number, number] {
  const t = Math.min(1, Math.max(0, (y - 4.5) / 8.5));
  return [(0.032 + 0.046 * t) * v, (0.052 + 0.058 * t) * v, (0.015 + 0.016 * t) * v];
}

/** A conifer's needles at a share `t` of a branch layer's height. */
export function needleColour(t: number, v: number): [number, number, number] {
  return [(0.018 + 0.022 * t) * v, (0.034 + 0.034 * t) * v, (0.018 + 0.014 * t) * v];
}

/** Cards of twigs per lobe of a near crown. */
const TWIGS_PER_LOBE = 7;

/** Cards of twigs over the crown's lobes: each a square around its centre (`position`), its corners in `twig`, spread by the shader to face the eye. */
function twigCards(): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const uv: number[] = [];
  const twig: number[] = [];
  CROWN_LOBES.forEach(([lx, ly, lz, r], l) => {
    for (let i = 0; i < TWIGS_PER_LOBE; i++) {
      // spread evenly over the lobe (a spiral), a little uneven
      const u = 1 - (2 * (i + 0.5)) / TWIGS_PER_LOBE;
      const a = i * 2.39996 + l * 1.7 + 0.5 * hash(i, l, 921);
      const s = Math.sqrt(1 - u * u);
      const n = new Vector3(s * Math.cos(a), u, s * Math.sin(a));
      const k = r * (0.66 + 0.2 * hash(i, l, 923));
      const p = [lx + n.x * k, ly + n.y * k, lz + n.z * k] as const;
      // deep inside the crown a card would not be seen
      if (CROWN_LOBES.some(([x, y, z, q], m) => m !== l && Math.hypot(p[0] - x, p[1] - y, p[2] - z) < q * 0.6)) continue;
      // lit as part of its lobe and of the whole crown
      n.lerp(new Vector3(p[0] / 4.3, (p[1] - 7.6) / 4.6, p[2] / 4.3).normalize(), 0.55).normalize();
      const c = leafColour(p[1], 0.85 + 0.3 * hash(i, l, 927));
      const half = 1.15 + 0.35 * hash(i, l, 929);
      const turn = hash(i, l, 931) * Math.PI * 2;
      const corners = [0, 1, 2, 0, 2, 3].map((q) => [q === 1 || q === 2 ? 1 : 0, q >= 2 ? 1 : 0] as const);
      for (const [cu, cv] of corners) {
        const cx = (cu * 2 - 1) * half;
        const cy = (cv * 2 - 1) * half;
        position.push(...p);
        normal.push(n.x, n.y, n.z);
        color.push(...c);
        uv.push(cu, cv);
        twig.push(cx * Math.cos(turn) - cy * Math.sin(turn), cx * Math.sin(turn) + cy * Math.cos(turn));
      }
    }
  });
  const g = new BufferGeometry();
  for (const [name, data, n] of [['position', position, 3], ['normal', normal, 3], ['color', color, 3], ['uv', uv, 2], ['twig', twig, 2]] as const) g.setAttribute(name, new BufferAttribute(new Float32Array(data), n));
  return g;
}

/** One solid mass of leaves. */
function leafLobe([x, y, z, r]: readonly [number, number, number, number], grow: number, shade: number): BufferGeometry {
  const g = new IcosahedronGeometry(r * grow, 0).rotateY(x * 3).rotateX(z * 2).translate(x, y, z);
  roundNormals(g, x * 0.45, y * 0.45 + 7.6 * 0.55, z * 0.45, 1, 1, 1);
  return paint(g, (px, py, pz) => leafColour(py, shade * (0.85 + 0.3 * hash(Math.round(px * 10), Math.round(py * 10), Math.round(pz * 10) + 7))));
}

/** A straight piece of a limb between two points along it, a thin cone with three sides. */
function limb([ax, ay, az, ra]: BranchPoint, [bx, by, bz, rb]: BranchPoint, colour: () => [number, number, number]): BufferGeometry {
  const along = new Vector3(bx - ax, by - ay, bz - az);
  const length = along.length();
  const g = new CylinderGeometry(rb, ra, length, 3, 1, true).translate(0, length / 2, 0);
  g.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), along.normalize())).translate(ax, ay, az);
  return paint(g, colour, BARK);
}

/** The broadleaf's trunk, the same in every season. */
const broadleafTrunk = (detail: TreeDetail): BufferGeometry => paint(new CylinderGeometry(0.2, 0.36, 6.5, detail === 2 ? 4 : 6, 1, true).translate(0, 2.25, 0), () => TRUNK, BARK);

/** How detailed a shape is: 0 near (cards of twigs), 1 in between (solid masses of leaves), 2 far away. */
export type TreeDetail = 0 | 1 | 2;

/** A broadleaf tree about 14 m high: a trunk that forks into a crown of several masses of leaves. */
export function broadleafGeometry(detail: TreeDetail = 0): BufferGeometry {
  const parts: BufferGeometry[] = [broadleafTrunk(detail)];
  if (detail === 2) {
    // one lumpy mass
    const crown = new IcosahedronGeometry(1, 0);
    const pos = crown.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      const k = 0.95 + 0.2 * hash(Math.round(x * 100), Math.round(y * 100), Math.round(z * 100));
      pos.setXYZ(i, x * 4.1 * k, y * 4.4 * k + 8.5, z * 4.1 * k);
    }
    crown.computeVertexNormals();
    roundNormals(crown, 0, 8.5, 0, 4.1, 4.4, 4.1);
    parts.push(paint(crown, (x, y, z) => leafColour(y, 0.85 + 0.3 * hash(Math.round(x * 10), Math.round(y * 10), Math.round(z * 10) + 7))));
  } else {
    // the limbs, from the top of the trunk into the lower masses
    for (const l of detail === 0 ? [1, 2, 3, 4] : []) {
      const [x, y, z] = CROWN_LOBES[l]!;
      parts.push(limb([0, 3.6, 0, 0.17], [x, y, z, 0.06], () => TRUNK));
    }
    if (detail === 0) {
      // a dark heart behind the twigs, so the sky only shows through at the rim
      parts.push(leafLobe([0, 8.2, 0, 2.6], 1, 0.5), twigCards());
    } else for (const lobe of CROWN_LOBES) parts.push(leafLobe(lobe, 1.12, 1));
  }
  return mergeGeometries(parts)!;
}

/** The same tree in winter: the trunk, limbs and cards of bare twigs. A card's `position` is the foot of its spray, its `normal` the way it grows, `twig` its corners across and along. */
export function bareBroadleafGeometry(detail: TreeDetail = 0): BufferGeometry {
  const crown = bareCrown(CROWN_LOBES, detail);
  const parts: BufferGeometry[] = [broadleafTrunk(detail)];
  const wood = () => twigColour(0.9);
  // farther away a limb is one straight piece
  for (const b of [crown.leader, ...crown.limbs]) {
    const points = detail === 0 ? b : [b[0]!, b[b.length - 1]!];
    for (let i = 1; i < points.length; i++) parts.push(limb(points[i - 1]!, points[i]!, wood));
  }
  const n = crown.sprays.length * 6;
  const [position, normal, color] = [new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 3)];
  const [uv, twig] = [new Float32Array(n * 2), new Float32Array(n * 2)];
  crown.sprays.forEach(({ base, axis, length, width, shade }, s) =>
    [0, 1, 2, 0, 2, 3].forEach((q, k) => {
      const i = s * 6 + k;
      const [u, v] = [q === 1 || q === 2 ? 1 : 0, q >= 2 ? 1 : 0];
      base.toArray(position, i * 3);
      axis.toArray(normal, i * 3);
      color.set(twigColour(shade), i * 3);
      uv.set([u, v], i * 2);
      twig.set([(u - 0.5) * width, v * length], i * 2);
    }),
  );
  const cards = new BufferGeometry();
  for (const [name, data, size] of [['position', position, 3], ['normal', normal, 3], ['color', color, 3], ['uv', uv, 2], ['twig', twig, 2]] as const) cards.setAttribute(name, new BufferAttribute(data, size));
  parts.push(cards);
  return mergeGeometries(parts)!;
}

/** The layers of a conifer's branches, shared with the far pictures: radius, height and foot, m; `detail` 2 has fewer. */
export function coniferTiers(detail: TreeDetail = 0): [number, number, number][] {
  const n = detail === 2 ? 4 : 8;
  return Array.from({ length: n }, (_, i) => {
    const t = i / n;
    return [3.3 * (1 - t) ** 0.85 * (0.92 + 0.16 * hash(i, n, 941)), detail === 2 ? 5.6 - 1.6 * t : 4.2 - 1.6 * t, 1.9 + 12.6 * t];
  });
}

/** A conifer about 18 m high: a trunk and layers of drooping branches with gaps between their tips. */
export function coniferGeometry(detail: TreeDetail = 0): BufferGeometry {
  const parts: BufferGeometry[] = [paint(new CylinderGeometry(0.12, 0.32, 5, detail === 2 ? 3 : 5, 1, true).translate(0, 1.5, 0), () => TRUNK, BARK)];
  const branches = detail === 2 ? 4 : detail === 1 ? 6 : 8;
  coniferTiers(detail).forEach(([r, h, y0], i) => {
    const cone = new ConeGeometry(r, h, branches * 2, 1, true).translate(0, y0 + h / 2, 0);
    const pos = cone.getAttribute('position');
    for (let k = 0; k < pos.count; k++) {
      if (pos.getY(k) > y0 + 0.01) continue;
      // every second corner of the rim is the gap between two branches: drawn in and up
      const turn = Math.round((Math.atan2(pos.getX(k), pos.getZ(k)) / (Math.PI * 2)) * branches * 2 + branches * 2) % (branches * 2);
      const gap = turn % 2 === 1;
      const reach = gap ? 0.58 : 0.88 + 0.24 * hash(turn, i, 943);
      pos.setXYZ(k, pos.getX(k) * reach, y0 + (gap ? 0.28 * h : -0.06 * h * hash(turn, i, 947)), pos.getZ(k) * reach);
    }
    cone.rotateY(i * 0.9);
    // lit as a round layer, not per facet
    const nor = cone.getAttribute('normal');
    for (let k = 0; k < nor.count; k++) {
      const n = new Vector3(pos.getX(k), 0.45 * r, pos.getZ(k)).normalize();
      nor.setXYZ(k, n.x, n.y, n.z);
    }
    parts.push(paint(cone, (x, y, z) => needleColour(Math.min(1, Math.hypot(x, z) / r), 0.85 + 0.3 * hash(Math.round(x * 10), Math.round(y * 10), Math.round(z * 10) + 11)), SOLID, CONIFER));
  });
  return mergeGeometries(parts)!;
}

// ------------------------------------------------------------------ cells

/** One square of planted trees and its meshes. */
export interface TreeCell {
  id: string;
  box: Box2;
  planted: Planted;
  /** Ranks below this are planted. */
  rank: number;
  /** Quality of the inputs (the coarser of the terrain and land-cover levels): planted again when finer ones are loaded. */
  detail: number;
  /** The land cover it was planted from: only the finest has every single tree. */
  cover: Cover;
  /** Quarters that still have the single trees of fine land cover, but not in all ranks: planted again when it is loaded. */
  kept: number;
  /** The terrain that its trees stand on: they go up or down with what is loaded, in every cell alike. Another object each time that the heights change. */
  terrain: Cover;
  meshes: Mesh[];
  /** When it started to fade in (ms, performance.now), and the rank below which its trees were already shown before (planted again with more ranks: only the new ones fade in). */
  born: number;
  shownRank: number;
  /** (fade, shown rank), read by the shaders as `vtCell`; the fade is negative while the cell leaves (crossfading to a planting from finer inputs). */
  fade: Float32Array;
  /** The `vtCell` attribute of each of its meshes: a plain vertex attribute holding `fade` at every vertex (an instance attribute with a large divisor is emulated slowly by ANGLE), written only while it changes. */
  fadeAttributes: BufferAttribute[];
  /** Planted again at the next update (the tree edits changed). */
  stale?: boolean;
}

/** Sets a cell's (fade, shown rank) and its meshes' `vtCell` attributes when they change; `mark`: added to the rank there (tree-near.ts). */
function writeFade(cell: TreeCell, fade: number, shown: number, mark: number): void {
  if (cell.fade[0] === fade && cell.fade[1] === shown) return;
  cell.fade[0] = fade;
  cell.fade[1] = shown;
  for (const attr of cell.fadeAttributes) {
    const a = attr.array as Float32Array;
    for (let i = 0; i < a.length; i += 2) {
      a[i] = fade;
      a[i + 1] = shown + mark;
    }
    attr.needsUpdate = true;
  }
}

/** A cell planted again from finer inputs fades out over the same time as its replacement fades in. */
interface Leaving {
  cell: TreeCell;
  /** Its fade when it started to leave. */
  from: number;
  at: number;
}

/** A cell wanted near the camera, with what it can be planted from (once loaded). */
export interface CellRequest {
  id: string;
  box: Box2;
  /** Land cover, finest first; undefined while none is loaded. */
  ground: GroundPiece[] | undefined;
  /** Level of the coarsest land cover used. */
  groundLevel: number;
  /** Which quarters have the finest land cover, a bit for each (`quarterOf`; none without). */
  fineQuarters?: number;
}

/** What the trees need from the world streamer. */
export interface TreeSource {
  /** The cells within `radius` of (x, z): 500 m cells ('leaf') for the 3D trees, 1 km cells ('card') for the cards. */
  cellsNear(x: number, z: number, radius: number, kind: 'leaf' | 'card'): CellRequest[];
  /** The finest loaded terrain over `box`: its heights, the level of the coarsest part, and which quarters are finer (as `CellRequest.fineQuarters`). */
  heights(box: Box2): { at: (x: number, z: number) => number | undefined; level: number; fineQuarters?: number } | undefined;
  /** Changes whenever terrain or land cover is loaded or unloaded. */
  version(): number;
  blocked?(x: number, z: number): boolean;
  /** A designer tool's edits (removed spots, placed trees). */
  edits?(): TreeEdits | undefined;
}

/** Where a camera is and where it is heading: `ahead` is where it will be in about `LOOKAHEAD_S` (the eye when still). */
export interface TreeEye extends Eye {
  readonly ahead: Eye;
}

/** Whom the trees stand for in a frame. */
export interface TreeView {
  /** The cameras of everybody at the screen; the same list until the next update. */
  eyes: readonly TreeEye[];
  /** ms (performance.now). */
  now: number;
  /** The time of the wind, ms: it stands still in a pause (default `now`). */
  worldNow?: number;
  /** A screen covers the game: new trees stand at once, nobody sees them come. */
  covered?: boolean;
}

export const boxDist = (b: Box2, p: { x: number; z: number }): number => Math.hypot(Math.max(b.minX - p.x, 0, p.x - b.maxX), Math.max(b.minZ - p.z, 0, p.z - b.maxZ));
const farDist = (b: Box2, p: { x: number; z: number }): number => Math.hypot(Math.max(p.x - b.minX, b.maxX - p.x), Math.max(p.z - b.minZ, b.maxZ - p.z));

/** The cells are looked up again after the camera has moved this far, m. */
const REFRESH_DISTANCE = 20;
/** Cells are planted for the density they will need this much closer than they are (a ring beyond each step's radius), m. */
export const PLANT_MARGIN = 60;
/** Planting looks this far ahead along the camera's motion, s (at most `LOOKAHEAD_MAX` m). */
export const LOOKAHEAD_S = 1.5;
export const LOOKAHEAD_MAX = 600;
/** A newly shown cell (or the new ranks of one planted again) fades in over this time, ms. */
export const FADE_MS = 700;

/** The fade of a cell at time `now`: 0 → 1 over FADE_MS from its birth. */
export const fadeAt = (born: number, now: number): number => Math.min(1, Math.max(0, (now - born) / FADE_MS));

/** How fine the land cover or the terrain of a cell is: the level of the coarsest piece, and the quarters that have the finest (bits, `quarterOf`). */
interface Cover {
  level: number;
  fine: number;
}

/** Whether `a` has something finer than `b`; what it has lost does not count. */
const finerCover = (a: Cover, b: Cover): boolean => a.level > b.level || (a.fine & ~b.fine) !== 0;

/** Whether two plantings of a cell come from the same terrain and land cover. */
const sameInputs = (a: { detail: number; cover: Cover }, b: { detail: number; cover: Cover }): boolean => a.detail === b.detail && sameCover(a.cover, b.cover);
const sameCover = (a: Cover, b: Cover): boolean => a.level === b.level && a.fine === b.fine;

/** Which quarter of `box` holds (x, z): its bit. */
export const quarterOf = (box: Box2, x: number, z: number): number => 1 << ((2 * x >= box.minX + box.maxX ? 1 : 0) + (2 * z >= box.minZ + box.maxZ ? 2 : 0));

/** `fresh` with the trees of `old` in the quarters `lost`, whose fine land cover is loaded no more: of `fresh` only the ranks that `old` had not. */
function withQuarters(fresh: Planted, old: TreeCell, lost: number, maxRank: number): Planted {
  const merged = (s: Species): Float32Array => {
    const lists = [old.planted[s], fresh[s]] as const;
    const out = new Float32Array(lists[0].length + lists[1].length);
    const at = [0, 0];
    /** The next tree of a list that stays, from where it is. */
    const next = (k: 0 | 1): number => {
      const list = lists[k];
      for (let i = at[k]!; i < list.length; i += STRIDE) {
        const ofOld = list[i + 5]! < old.rank && (quarterOf(old.box, list[i]!, list[i + 2]!) & lost) !== 0;
        if (ofOld === (k === 0) && list[i + 5]! < maxRank) return (at[k] = i);
      }
      return (at[k] = list.length);
    };
    let n = 0;
    // (both are in the order of their ranks)
    for (let a = next(0), b = next(1); a < lists[0].length || b < lists[1].length; n += STRIDE) {
      const k = b >= lists[1].length || (a < lists[0].length && lists[0][a + 5]! <= lists[1][b + 5]!) ? 0 : 1;
      for (let c = 0; c < STRIDE; c++) out[n + c] = lists[k][at[k]! + c]!;
      at[k]! += STRIDE;
      if (k === 0) a = next(0);
      else b = next(1);
    }
    return out.slice(0, n);
  };
  return { ...fresh, broadleaf: merged('broadleaf'), conifer: merged('conifer') };
}

/** The heights of a cell that is only partly settled. */
const unsettled = (): Cover => ({ level: -1, fine: 0 });

/** Puts the trees of a cell on the ground `at`, in portions; they stay where they are in plan. */
function* settling(cell: TreeCell, at: (x: number, z: number) => number | undefined, done: () => void): Generator<undefined, undefined> {
  // (given up half way, it is done again)
  cell.terrain = unsettled();
  const buffers = cell.meshes.map((m) => (m.geometry.getAttribute('vtTree') as InterleavedBufferAttribute).data);
  const lists = new Set([...SPECIES.map((s) => cell.planted[s]), ...buffers.map((b) => b.array as Float32Array)]);
  let looked = 0;
  for (const list of lists)
    for (let i = 0; i < list.length; i += STRIDE) {
      if (++looked % PORTION === 0) yield;
      list[i + 1] = at(list[i]!, list[i + 2]!) ?? list[i + 1]!;
    }
  for (const b of buffers) b.needsUpdate = true;
  for (const m of cell.meshes) m.geometry.boundingSphere!.copy(cellSphere(cell.box, [...lists], m.userData.grow as number));
  done();
}

/** Whether a planted tree in `box` stands where `where` is true. */
function treeWhere(planted: Planted, box: Box2 | undefined, where: (x: number, z: number) => boolean): boolean {
  for (const s of SPECIES) {
    const list = planted[s];
    for (let i = 0; i < list.length; i += STRIDE) {
      const [x, z] = [list[i]!, list[i + 2]!];
      if ((!box || (x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ)) && where(x, z)) return true;
    }
  }
  return false;
}

/**
 * The cells of one step around the camera (around all of them, each cell once,
 * for the camera that needs it most): plants them nearest first (by the
 * nearer of the camera and the point ahead of it) within a time budget per
 * frame, for the density they will need a little closer, plants a cell again
 * when it needs more ranks or finer inputs are loaded, and drops cells out of
 * range. A new cell fades in over FADE_MS; one planted again with more ranks
 * fades in only the new ones; one planted again from finer inputs crossfades
 * with the old planting, one fade after the other. The cells are looked up again only when the camera
 * has moved a little, the source has changed or planting is pending; every
 * frame sets the fades and, for a share of the cells, how many trees each
 * draws.
 */
export class CellSet {
  readonly cells = new Map<string, TreeCell>();
  readonly leaving = new Map<string, Leaving>();
  private readonly kind: 'leaf' | 'card';
  private readonly build: (cell: TreeCell) => Mesh[];
  private readonly draw: (cell: TreeCell, near: number) => void;
  private readonly last = new LastEyes();
  private lastVersion = -1;
  private lastRadius = 0;
  private pending = true;
  /** When the first cell that waits for the end of its fade can be planted again. */
  private again = Infinity;
  private frame = 0;
  /** Each cell's draw count is set every this many frames. */
  private readonly stagger: number;
  /** What its meshes' `vtCell` has besides the shown rank: these are the far shapes of the trees. */
  private readonly mark: number;
  /** Counts the plantings that came, went or were made again. */
  changes = 0;
  /** The cell that is being planted, over as many frames as it needs. */
  private work: { id: string; box: Box2; rank: number; detail: number; cover: Cover; terrain: Cover; trees: Generator<undefined, Planted | undefined> } | undefined;

  constructor(kind: 'leaf' | 'card', build: (cell: TreeCell) => Mesh[], draw: (cell: TreeCell, near: number) => void, stagger = 1) {
    this.kind = kind;
    this.build = build;
    this.draw = draw;
    this.stagger = stagger;
    this.mark = kind === 'leaf' ? FAR : 0;
  }

  /** `need(near, far)`: the rank needed by a cell whose nearest and farthest points are that far away (0: none). Returns the time spent planting, ms. */
  update(view: TreeView, radius: number, need: (near: number, far: number) => number, src: TreeSource, budgetMs: number): number {
    const t0 = performance.now();
    const { eyes, now, covered } = view;
    // a teleport, or another quality: what is in work may not be wanted any more
    const inWork = this.work?.box;
    if (inWork && (radius !== this.lastRadius || eyes.every((e) => boxDist(inWork, e) > radius + LOOKAHEAD_MAX + PLANT_MARGIN))) this.giveUp();
    // (nothing else is looked up before the cell in work stands)
    const working = !!this.work;
    const busy = !this.goOn(view, t0 + budgetMs);
    let spent = working ? performance.now() - t0 : 0;
    const version = src.version();
    const refreshed = !busy && (this.pending || now >= this.again || version !== this.lastVersion || radius !== this.lastRadius || this.last.moved(eyes, REFRESH_DISTANCE));
    if (refreshed) {
      this.last.take(eyes);
      this.lastVersion = version;
      this.lastRadius = radius;
      this.pending = false;
      this.again = Infinity;
      const soon = REFRESH_DISTANCE + PLANT_MARGIN;
      /** How far around an eye the cells are looked up. */
      const around = (e: TreeEye) => radius + soon + Math.hypot(e.ahead.x - e.x, e.ahead.z - e.z);
      const found = new Map<string, CellRequest>();
      for (const e of eyes) for (const c of src.cellsNear(e.x, e.z, around(e), this.kind)) found.set(c.id, c);
      for (const [id, cell] of this.cells) if (!found.has(id) && eyes.every((e) => boxDist(cell.box, e) > around(e) * 1.1)) this.drop(id);
      /** How far a cell is, for what an eye needs and when: the nearer of the camera and the point ahead. */
      const dist = (b: Box2, e: TreeEye) => Math.min(boxDist(b, e), boxDist(b, e.ahead));
      const nearest = (b: Box2) => eyes.reduce((d, e) => Math.min(d, dist(b, e)), Infinity);
      const near = [...found.values()].sort((p, q) => nearest(p.box) - nearest(q.box));
      const edits = src.edits?.();
      for (const c of near) {
        // the rank needed soon, by the eye that needs the most: as if the camera were already a little closer
        const want = eyes.reduce((rank, e) => Math.max(rank, need(Math.max(0, dist(c.box, e) - soon), Math.max(farDist(c.box, e), farDist(c.box, e.ahead)) + soon)), 0);
        const cell = this.cells.get(c.id);
        if (!(want > 0) || !c.ground) continue;
        const h = src.heights(c.box);
        if (!h) continue;
        const detail = Math.min(h.level, c.groundLevel);
        const cover: Cover = { level: c.groundLevel, fine: c.fineQuarters ?? 0 };
        const terrain: Cover = { level: h.level, fine: h.fineQuarters ?? 0 };
        const finer = !cell || detail > cell.detail || finerCover(cover, cell.cover);
        const planted = !finer && !cell.stale && cell.rank >= want;
        // from other inputs it crossfades: not before its last fade is over, or the planting that one still sees would go at once
        const waits = !!cell && !planted && !cell.stale && !covered && now < cell.born + FADE_MS && !sameInputs(cell, { detail, cover });
        if (waits) this.again = Math.min(this.again, cell.born + FADE_MS);
        if ((planted || waits) && sameCover(cell.terrain, terrain)) continue;
        if (spent >= budgetMs) {
          this.pending = true;
          break;
        }
        const rank = bandTop(Math.max(want, finer ? 0 : cell.rank));
        const settled = () => {
          cell!.terrain = terrain;
          this.changes++;
        };
        const trees = planted || waits ? settling(cell, h.at, settled) : planting({ box: c.box, ground: c.ground, heightAt: h.at, maxRank: rank, ...(src.blocked ? { blocked: (x, z) => src.blocked!(x, z) } : {}), ...(edits ? { edits } : {}) });
        this.work = { id: c.id, box: c.box, rank, detail, cover, terrain, trees };
        if (!this.goOn(view, t0 + budgetMs)) {
          this.pending = true;
          break;
        }
        spent = performance.now() - t0;
      }
    }
    // fades: cells coming in, cells leaving
    for (const cell of this.cells.values()) if (cell.fade[0] !== 1 || cell.fade[1] !== 0) this.setFade(cell, now);
    for (const [id, l] of this.leaving) {
      const a = l.from * (1 - fadeAt(l.at, now));
      if (a <= 0.01) this.dispose(this.leaving.get(id)!.cell, () => this.leaving.delete(id));
      else writeFade(l.cell, -a, 0, this.mark);
    }
    // how many trees each cell draws: a share of the cells per frame (the shader thins the trees in between)
    const k = this.frame++ % this.stagger;
    let i = 0;
    for (const cell of this.cells.values()) {
      if (refreshed || i++ % this.stagger === k) this.draw(cell, this.nearestNeed(cell.box, eyes, need));
    }
    for (const l of this.leaving.values()) this.draw(l.cell, this.nearestNeed(l.cell.box, eyes, need));
    return spent;
  }

  /** The cell in work is not finished; what is needed is looked up again. */
  private giveUp(): void {
    this.work = undefined;
    this.pending = true;
  }

  /** Plants the cell in work until `end` (performance.now); false when it is not ready by then. */
  private goOn({ now, covered }: TreeView, end: number): boolean {
    const { work } = this;
    if (!work) return true;
    let step = work.trees.next();
    while (!step.done) {
      if (performance.now() >= end) return false;
      step = work.trees.next();
    }
    this.work = undefined;
    if (!step.value) return true;
    const old = this.cells.get(work.id);
    let { cover, terrain } = work;
    let planted = step.value;
    // finer land cover came to one quarter after that of another one had gone: its single trees stay
    const lost = old && !old.stale ? (old.cover.fine | old.kept) & ~cover.fine : 0;
    let kept = 0;
    if (old && lost && cover.fine !== 15) {
      planted = withQuarters(planted, old, lost, work.rank);
      // (its new ranks are from coarse land cover: they are planted again with the fine one)
      if (old.rank >= work.rank) cover = { ...cover, fine: cover.fine | (lost & old.cover.fine) };
      kept = lost & ~cover.fine;
      // (and these trees stand on the terrain of their time: looked at again)
      if (!sameCover(old.terrain, terrain)) terrain = unsettled();
      this.pending = true;
    }
    const fresh: TreeCell = { id: work.id, box: work.box, planted, rank: work.rank, detail: work.detail, cover, kept, terrain, meshes: [], born: covered ? now - FADE_MS : now, shownRank: 0, fade: new Float32Array([-2, 0]), fadeAttributes: [] };
    if (old) this.replace(old, fresh, now, covered);
    this.equip(fresh);
    this.cells.set(work.id, fresh);
    this.setFade(fresh, now);
    return true;
  }

  /** The distance of a cell from the nearest eye that needs it, m: the shaders thin what is drawn for each view by its own. */
  private nearestNeed(b: Box2, eyes: readonly Eye[], need: (near: number, far: number) => number): number {
    let nearest = Infinity;
    for (let i = 0; i < eyes.length; i++) {
      const d = boxDist(b, eyes[i]!);
      if (d < nearest && need(d, farDist(b, eyes[i]!)) > 0) nearest = d;
    }
    return nearest;
  }

  /** Looks at what is needed again, at the next update: the needs changed, but nothing that `update` sees. */
  refresh(): void {
    this.pending = true;
  }

  /** Cells wait to be planted, or an old planting still fades out. */
  get planting(): boolean {
    return this.pending || this.again < Infinity || this.leaving.size > 0;
  }

  /** Builds a cell's meshes and their fade attributes. */
  private equip(cell: TreeCell): void {
    this.changes++;
    cell.meshes = this.build(cell);
    cell.fadeAttributes = cell.meshes.map((m) => {
      const data = new Float32Array(m.geometry.getAttribute('position').count * 2);
      for (let i = 0; i < data.length; i++) data[i] = cell.fade[i % 2]! + (i % 2 ? this.mark : 0);
      const attr = new BufferAttribute(data, 2);
      m.geometry.setAttribute('vtCell', attr);
      return attr;
    });
  }

  /** Builds the meshes of every cell again, at once (their shapes changed): the same trees, with their fades. */
  rebuild(): void {
    // (what is in work may be putting trees into the meshes that go now)
    this.giveUp();
    for (const cell of [...this.cells.values(), ...[...this.leaving.values()].map((l) => l.cell)]) {
      this.dispose(cell);
      this.equip(cell);
    }
    // sets what every cell draws at the next update
    this.pending = true;
  }

  /** A cell planted again: with more ranks from the same inputs, the new one keeps the old one's fade and fades in only its new ranks; from other inputs it crossfades. */
  private replace(old: TreeCell, fresh: TreeCell, now: number, covered?: boolean): void {
    const t = fadeAt(old.born, now);
    if (!old.stale && sameInputs(fresh, old)) {
      if (t >= 1) fresh.shownRank = old.rank;
      else {
        fresh.born = old.born;
        fresh.shownRank = old.shownRank;
      }
      this.drop(old.id);
      return;
    }
    this.cells.delete(old.id);
    if (t < 0.05 || covered) {
      this.dispose(old);
      return;
    }
    const prev = this.leaving.get(old.id);
    if (prev) this.dispose(prev.cell);
    this.leaving.set(old.id, { cell: old, from: t, at: now });
  }

  private setFade(cell: TreeCell, now: number): void {
    const t = fadeAt(cell.born, now);
    writeFade(cell, t, t >= 1 ? 0 : cell.shownRank, this.mark);
  }

  /** Bytes of the instances' buffers (GPU memory). */
  get bytes(): number {
    const arrays = new Set<ArrayBufferView>();
    for (const c of [...this.cells.values(), ...[...this.leaving.values()].map((l) => l.cell)]) for (const m of c.meshes) arrays.add((m.geometry.getAttribute('vtTree') as InterleavedBufferAttribute).data.array as ArrayBufferView);
    let n = 0;
    for (const a of arrays) n += a.byteLength;
    return n;
  }

  /** Plants the cells over `box` (all without) again at the next update; with `where`, only those with a tree in the box where it is true. */
  replant(box?: Box2, where?: (x: number, z: number) => boolean): void {
    const apart = (b: Box2) => !!box && (b.maxX < box.minX || b.minX > box.maxX || b.maxZ < box.minZ || b.minZ > box.maxZ);
    // (what is in work there started from the old rules)
    if (this.work && !apart(this.work.box)) this.giveUp();
    for (const c of this.cells.values()) {
      if (apart(c.box)) continue;
      if (where && !c.stale && !treeWhere(c.planted, box, where)) continue;
      c.stale = true;
      this.pending = true;
    }
  }

  drop(id: string): void {
    const cell = this.cells.get(id);
    if (cell) {
      this.cells.delete(id);
      this.dispose(cell);
    }
  }

  private dispose(cell: TreeCell, after?: () => void): void {
    this.changes++;
    for (const m of cell.meshes) {
      m.removeFromParent();
      // the shape's attributes are shared with other cells: only the instances' own (vt…) buffers go
      const geo = m.geometry;
      for (const name of Object.keys(geo.attributes)) if (!name.startsWith('vt')) geo.deleteAttribute(name);
      geo.setIndex(null);
      geo.dispose();
    }
    cell.meshes = [];
    after?.();
  }

  clear(): void {
    this.work = undefined;
    for (const id of [...this.cells.keys()]) this.drop(id);
    for (const l of this.leaving.values()) this.dispose(l.cell);
    this.leaving.clear();
    // plant again at the next update, even where nothing else changed (trees switched back on in place)
    this.pending = true;
  }
}

/** Bounds of a cell's trees for culling (the shader places them): the box, the trees' heights, room for `grow` × a tree. */
export function cellSphere(box: Box2, lists: Float32Array[], grow: number): Sphere {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const list of lists)
    for (let i = 1; i < list.length; i += STRIDE) {
      minY = Math.min(minY, list[i]!);
      maxY = Math.max(maxY, list[i]!);
    }
  if (minY > maxY) minY = maxY = 0;
  const c = new Vector3((box.minX + box.maxX) / 2, (minY + maxY) / 2 + 9 * grow, (box.minZ + box.maxZ) / 2);
  const r = Math.hypot((box.maxX - box.minX) / 2 + 6 * grow, (maxY - minY) / 2 + 10 * grow, (box.maxZ - box.minZ) / 2 + 6 * grow);
  return new Sphere(c, r);
}

/** Per-instance attributes from a planted list: vtTree (x, y, z, scale) and vtTree2 (turn, rank, size beside a road). */
export function instanceAttributes(geo: InstancedBufferGeometry, list: Float32Array | InstancedInterleavedBuffer): void {
  const buf = list instanceof InstancedInterleavedBuffer ? list : new InstancedInterleavedBuffer(list, STRIDE, 1);
  geo.setAttribute('vtTree', new InterleavedBufferAttribute(buf, 4, 0));
  geo.setAttribute('vtTree2', new InterleavedBufferAttribute(buf, 3, 4));
  geo.instanceCount = 0;
}

// ------------------------------------------------------------------ trunks (collision)

/** Height of each shape's trunk at scale 1 (above it the crown, which does not collide), m. */
export const TRUNK_HEIGHT: Readonly<Record<Species, number>> = { broadleaf: 5.5, conifer: 4 };
/** Collision radius of a trunk: its foot's, kept within these, m. */
export const TRUNK_COLLISION = { min: 0.2, max: 0.5 } as const;
/** Side of the spatial hash's squares, m. */
const TRUNK_GRID = 8;

/** A cell's trunks for collision (not those of the trees placed by hand): x, z, foot, top, radius, rank per trunk, in squares of `TRUNK_GRID`. */
export class TrunkHash {
  readonly data: Float32Array;
  private readonly squares = new Map<number, number[]>();

  constructor(planted: Planted) {
    const n = (planted.broadleaf.length + planted.conifer.length) / STRIDE;
    this.data = new Float32Array(n * 6);
    let k = 0;
    for (const s of SPECIES) {
      const list = planted[s];
      for (let i = 0; i < list.length; i += STRIDE) {
        const x = list[i]!;
        const z = list[i + 2]!;
        if (planted.byHand?.has(footOf(x, z))) continue;
        const scale = list[i + 3]!;
        // the shader sinks the tree 0.3 m into the ground
        this.data.set([x, z, list[i + 1]! - 0.3, list[i + 1]! - 0.3 + TRUNK_HEIGHT[s] * scale, Math.min(TRUNK_COLLISION.max, Math.max(TRUNK_COLLISION.min, TRUNK_RADIUS[s] * scale)), list[i + 5]!], k * 6);
        const key = TrunkHash.key(Math.floor(x / TRUNK_GRID), Math.floor(z / TRUNK_GRID));
        let sq = this.squares.get(key);
        if (!sq) this.squares.set(key, (sq = []));
        sq.push(k);
        k++;
      }
    }
  }

  private static key(i: number, j: number): number {
    return (i + 32768) * 65536 + (j + 32768);
  }

  /** Calls `visit` with the index (into `data`, × 6) of every trunk whose square meets the square of side 2 × `reach` around (x, z). */
  near(x: number, z: number, reach: number, visit: (k: number) => void): void {
    const i0 = Math.floor((x - reach) / TRUNK_GRID);
    const i1 = Math.floor((x + reach) / TRUNK_GRID);
    const j0 = Math.floor((z - reach) / TRUNK_GRID);
    const j1 = Math.floor((z + reach) / TRUNK_GRID);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const k of this.squares.get(TrunkHash.key(i, j)) ?? []) visit(k * 6);
  }
}

/** Where the trunks come from: the trees drawn now near a point. */
export interface TrunkSource {
  /** Calls `visit` for each trunk drawn now within `reach` of (x, z) (roughly: the caller tests the distance). */
  trunksNear(x: number, z: number, reach: number, visit: (x: number, z: number, y0: number, y1: number, r: number) => void): void;
}

/**
 * The trees' trunks as a collision part (world.ts): vertical cylinders that
 * push a vertical capsule out sideways, the largest push per direction as
 * the colliders do. Nothing to stand on; switched off by `enabled`.
 */
export class TrunkCollision implements CollisionWorld {
  private readonly src: TrunkSource;
  private readonly enabled: () => boolean;

  constructor(src: TrunkSource, enabled: () => boolean) {
    this.src = src;
    this.enabled = enabled;
  }

  groundAt(): number | undefined {
    return undefined;
  }

  pushOut(bottom: Vector3, top: Vector3, radius: number): { x: number; z: number } | undefined {
    if (!this.enabled()) return undefined;
    // the capsules here are vertical (walker, car body, probes): one axis point in plan
    const cx = (bottom.x + top.x) / 2;
    const cz = (bottom.z + top.z) / 2;
    const lo = Math.min(bottom.y, top.y) - radius;
    const hi = Math.max(bottom.y, top.y) + radius;
    let px = 0;
    let pz = 0;
    let touched = false;
    this.src.trunksNear(cx, cz, radius + TRUNK_COLLISION.max, (x, z, y0, y1, r) => {
      if (y1 < lo || y0 > hi) return;
      const dx = cx - x;
      const dz = cz - z;
      const d = Math.hypot(dx, dz);
      const depth = radius + r - d;
      if (depth <= 0) return;
      touched = true;
      // on the axis: out along x
      const hx = d > 1e-6 ? (dx / d) * depth : depth;
      const hz = d > 1e-6 ? (dz / d) * depth : 0;
      if (Math.abs(hx) > Math.abs(px)) px = hx;
      if (Math.abs(hz) > Math.abs(pz)) pz = hz;
    });
    return touched ? { x: px, z: pz } : undefined;
  }
}

// ------------------------------------------------------------------ the layer

export class TreeLayer implements TrunkSource {
  readonly root = new Group();
  /** The trees around the cameras (the cells draw the others). */
  private readonly near = new NearTrees<Species>(this.root, SPECIES);
  readonly uniforms: TreeUniforms & NearUniforms = { ...this.near.uniforms, vtTreeEye: { value: new Vector3() }, vtTreeBudget: { value: new Vector4(300, 1200, 0, IMPOSTOR_FALLOFF) }, vtTreeSolidTo: { value: 1200 }, vtTreeSolidFrom: { value: 1200 * BAND }, vtTreeShadow: { value: 300 }, vtTreeTime: { value: 0 }, vtTreeLow: { value: 1 } };
  private readonly leaf = { value: leafTexture() };
  private readonly twig = { value: twigTexture() };
  private plain = false;
  /** Per species the shapes near, in between and beyond `LOD_DISTANCE`, and their materials. */
  private readonly looks: Record<Species, NearLook>;
  private readonly material: MeshLambertMaterial;
  private readonly depth: MeshDepthMaterial;
  private readonly cells: CellSet;
  private budget: TreeBudget = TREE_BUDGETS.high;
  private readonly fade: ((m: Material) => void) | undefined;
  /** The broadleaf trees stand without leaves. */
  private bare = false;
  /** The trees beside the roads are lower (a free drive); in a race every tree has its full size. It follows within `FADE_MS`. The trunks are the same. */
  lowRoadside = true;
  private updated = -Infinity;
  /** Their shapes and materials, made with the first cell that shows them. */
  private winter: { geometry: readonly BufferGeometry[]; material: MeshLambertMaterial; depth: MeshDepthMaterial; twig: DataTexture } | undefined;
  /** The near trees with real leaves (leafy-trees.ts), made when their picture is there. */
  private leafy: Record<Species, NearLook> | undefined;
  private readonly leaves: LeafUniforms = { vtLeaves: { value: null } };

  /** `fade`: patches the leaf material like the rest of the world (the edge fade of lighting.ts). */
  constructor(fade?: (m: Material) => void) {
    this.root.name = 'trees';
    still(this.root);
    this.fade = fade;
    this.material = new MeshLambertMaterial({ vertexColors: true });
    this.material.name = 'trees';
    this.material.defines = {};
    patchTrees(this.material, this.uniforms, 'vt-trees', true, this.leaf, this.twig);
    fade?.(this.material);
    this.depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
    patchTrees(this.depth, calm(this.uniforms), 'vt-trees-depth', false, this.leaf, this.twig);
    const look = (geometry: (detail: TreeDetail) => BufferGeometry): NearLook => ({ geometry: ([0, 1, 2] as const).map(geometry), material: this.material, depth: this.depth });
    this.looks = { broadleaf: look(broadleafGeometry), conifer: look(coniferGeometry) };
    this.cells = new CellSet(
      'leaf',
      (cell) => this.buildCell(cell),
      (cell, near) => this.drawCell(cell, near),
      2,
    );
  }

  /** Low quality: smooth crowns without the leaf texture. */
  setPlain(plain: boolean): void {
    this.plain = plain;
    for (const m of [this.material, this.winter?.material]) {
      if (!m || 'VT_PLAIN_TREES' in m.defines! === plain) continue;
      if (plain) m.defines!.VT_PLAIN_TREES = '';
      else delete m.defines!.VT_PLAIN_TREES;
      m.needsUpdate = true;
    }
  }

  /** Broadleaf trees without leaves (winter) or with them, at once; the trees themselves stay. */
  setBare(bare: boolean): void {
    if (bare === this.bare) return;
    this.bare = bare;
    this.cells.rebuild();
  }

  /** Real leaves on the trees around the cameras, from `photos` (leafy-trees.ts `leafPhotos`), or the painted ones (undefined). The texture is not this layer's to free. */
  setLeaves(photos: DataTexture | undefined): void {
    this.leaves.vtLeaves.value = photos ?? null;
    if (photos && !this.leafy) {
      const look = leafyMaterials({ ...this.uniforms, ...this.leaves }, this.fade);
      this.leafy = { broadleaf: { ...look, geometry: ([0, 1] as const).map((d) => leafyBroadleaf(CROWN_LOBES, d)) }, conifer: { ...look, geometry: ([0, 1] as const).map(leafyConifer) } };
    }
  }

  /** The shapes of the trees with real leaves as they are close by, while they are shown. */
  get leafyShapes(): Record<Species, BufferGeometry> | undefined {
    return this.leafy && { broadleaf: this.leafy.broadleaf.geometry[0]!, conifer: this.leafy.conifer.geometry[0]! };
  }

  private makeWinter(): NonNullable<TreeLayer['winter']> {
    const twig = bareTwigTexture();
    const material = new MeshLambertMaterial({ vertexColors: true, alphaToCoverage: true });
    material.name = 'trees-bare';
    material.defines = this.plain ? { VT_PLAIN_TREES: '' } : {};
    patchBareTrees(material, this.uniforms, true, this.leaf, { value: twig });
    this.fade?.(material);
    const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
    patchBareTrees(depth, calm(this.uniforms), false, this.leaf, { value: twig });
    return { geometry: ([0, 1, 2] as const).map(bareBroadleafGeometry), material, depth, twig };
  }

  get count(): number {
    let n = 0;
    for (const c of this.cells.cells.values()) for (const m of c.meshes) if (m.visible) n += (m.geometry as InstancedBufferGeometry).instanceCount;
    return n;
  }

  /** Estimated GPU memory of the trees' instances, bytes. */
  get bytes(): number {
    return this.cells.bytes + this.near.bytes;
  }

  /** By the heights that they were made with (`TreeCell.terrain`). */
  private readonly trunks = new WeakMap<TreeCell['terrain'], TrunkHash>();
  /** The cameras of the last update. */
  private eyes: readonly Eye[] = [];

  /** The trunks of the 3D trees drawn now (rank below the density at their distance from the nearest camera) near (x, z). */
  trunksNear(x: number, z: number, reach: number, visit: (x: number, z: number, y0: number, y1: number, r: number) => void): void {
    // (asked for dozens of times in a frame: no square roots for the cells far away)
    for (const cell of this.cells.cells.values()) {
      const b = cell.box;
      if (b.minX > x + reach || b.maxX < x - reach || b.minZ > z + reach || b.maxZ < z - reach) continue;
      let h = this.trunks.get(cell.terrain);
      if (!h) this.trunks.set(cell.terrain, (h = new TrunkHash(cell.planted)));
      const d = h.data;
      h.near(x, z, reach, (k) => {
        if (d[k + 5]! >= treeDensity(nearestEye(this.eyes, d[k]!, d[k + 1]!), this.budget)) return;
        visit(d[k]!, d[k + 1]!, d[k + 2]!, d[k + 3]!, d[k + 4]!);
      });
    }
  }

  /**
   * The 3D tree drawn now (rank below the density at its distance) that the
   * ray from `o` along the unit `dir` meets first within `far` m, each tree
   * taken as an upright cylinder of three quarters of its crown's reach. One
   * placed by hand is not found: it is not the map's.
   */
  pickTree(o: Vector3, dir: Vector3, far: number): PickedTree | undefined {
    const hd = Math.hypot(dir.x, dir.z);
    let best: PickedTree | undefined;
    let bestT = far;
    for (const cell of this.cells.cells.values()) {
      if (boxDist(cell.box, o) > far) continue;
      for (const s of SPECIES) {
        const list = cell.planted[s];
        for (let i = 0; i < list.length; i += STRIDE) {
          const x = list[i]!;
          const z = list[i + 2]!;
          const ex = x - o.x;
          const ez = z - o.z;
          if (cell.planted.byHand?.has(footOf(x, z))) continue;
          const scale = list[i + 3]!;
          const shown = scale * (1 + (list[i + 6]! - 1) * this.uniforms.vtTreeLow.value);
          const r = CROWN_RADIUS[s] * shown * 0.75;
          if (ex * ex + ez * ez > (far + r) ** 2 || list[i + 5]! >= treeDensity(nearestEye(this.eyes, x, z), this.budget)) continue;
          // the part of the ray inside the infinite cylinder, then within its height
          let t0: number;
          let t1: number;
          if (hd < 1e-9) {
            if (ex * ex + ez * ez > r * r) continue;
            t0 = 0;
            t1 = far;
          } else {
            const along = (ex * dir.x + ez * dir.z) / hd;
            const off2 = ex * ex + ez * ez - along * along;
            if (off2 > r * r) continue;
            const half = Math.sqrt(r * r - off2);
            t0 = (along - half) / hd;
            t1 = (along + half) / hd;
          }
          const y0 = list[i + 1]!;
          const y1 = y0 + TREE_HEIGHT[s] * shown;
          if (Math.abs(dir.y) > 1e-9) {
            const a = (y0 - o.y) / dir.y;
            const b = (y1 - o.y) / dir.y;
            t0 = Math.max(t0, Math.min(a, b));
            t1 = Math.min(t1, Math.max(a, b));
          } else if (o.y < y0 || o.y > y1) continue;
          t0 = Math.max(t0, 0);
          if (t0 > t1 || t0 >= bestT) continue;
          bestT = t0;
          best = { x, y: y0, z, species: s, scale, rank: list[i + 5]!, distance: t0 };
        }
      }
    }
    return best;
  }

  /** Sets the shaders of the 3D trees and the cards for the view of a camera, before it is drawn: they thin the trees by the distance from it. */
  aim(eye: Point3Like): void {
    this.uniforms.vtTreeEye.value.copy(eye);
  }

  /** Plants, thins and drops cells around the cameras, planting for at most `budgetMs` (the rest next time); returns the time spent planting. */
  update(view: TreeView, b: TreeBudget, src: TreeSource, budgetMs = 2): number {
    this.budget = b;
    this.eyes = view.eyes;
    this.uniforms.vtTreeBudget.value.set(b.full, b.radius, b.impostors, IMPOSTOR_FALLOFF);
    this.uniforms.vtTreeSolidTo.value = b.solid;
    this.uniforms.vtTreeSolidFrom.value = cardsFrom(b);
    this.uniforms.vtTreeShadow.value = Math.min(b.shadows, LOD_DISTANCE);
    this.uniforms.vtTreeTime.value = (view.worldNow ?? view.now) / 1000;
    const low = this.uniforms.vtTreeLow;
    const step = view.covered ? 1 : Math.max(0, view.now - this.updated) / FADE_MS;
    low.value = Math.min(1, Math.max(0, low.value + (this.lowRoadside ? step : -step)));
    this.updated = view.now;
    const far = planted(b);
    const rank = (d: number) => (d >= far ? 0 : treeDensity(d, b));
    const spent = this.cells.update(view, far, rank, src, budgetMs);
    this.near.update(view.eyes, () => this.stands(), [this.cells.changes, this.plain, this.bare, !!this.leaves.vtLeaves.value, b.radius, b.solid, b.full, b.shadows].join(), {
      plain: this.plain,
      shadows: b.shadows > 0,
      seen: b.solid,
      look: (s) => (s === 'broadleaf' && this.bare) || this.plain || !this.leaves.vtLeaves.value ? this.lookOf(s) : this.leafy![s],
      below: (list, d) => visibleCount(list, d, b),
      rank,
    });
    return spent;
  }

  /** Everything that is planted, also what an other planting takes the place of. */
  private *stands(): Generator<TreeCell> {
    yield* this.cells.cells.values();
    for (const l of this.cells.leaving.values()) yield l.cell;
  }

  /** What a species is drawn with in this season. */
  private lookOf(s: Species): NearLook {
    return s === 'broadleaf' && this.bare ? (this.winter ??= this.makeWinter()) : this.looks[s];
  }

  /** Trees are still to come where the ground is there (`CellSet.planting`). */
  get planting(): boolean {
    return this.cells.planting;
  }

  /** Plants the cells over `box` (all without) again (the tree edits changed); see `CellSet.replant`. */
  replant(box?: Box2, where?: (x: number, z: number) => boolean): void {
    this.cells.replant(box, where);
  }

  private buildCell(cell: TreeCell): Mesh[] {
    const out: Mesh[] = [];
    const sphere = cellSphere(cell.box, SPECIES.map((s) => cell.planted[s]), 1.4);
    for (const s of SPECIES) {
      const list = cell.planted[s];
      if (!list.length) continue;
      const look = this.lookOf(s);
      const base = look.geometry[2]!;
      const geo = new InstancedBufferGeometry();
      // the shape's attributes are shared by every cell (uploaded once)
      for (const [name, attr] of Object.entries(base.attributes)) geo.setAttribute(name, attr);
      if (base.index) geo.setIndex(base.index);
      instanceAttributes(geo, list);
      geo.boundingSphere = sphere;
      const mesh = still(new Mesh(geo, look.material));
      mesh.name = `trees/${cell.id}/${s}`;
      mesh.receiveShadow = true;
      mesh.visible = false;
      mesh.userData = { species: s, grow: 1.4 };
      this.root.add(mesh);
      out.push(mesh);
    }
    return out;
  }

  private drawCell(cell: TreeCell, near: number): void {
    // (cards may take over before the shapes of the cells would)
    const none = this.budget.solid <= LOD_DISTANCE;
    for (const mesh of cell.meshes) {
      const geo = mesh.geometry as InstancedBufferGeometry;
      geo.instanceCount = none ? 0 : visibleCount(cell.planted[mesh.userData.species as Species], near, this.budget);
      mesh.visible = geo.instanceCount > 0;
    }
  }

  /** Removes every tree (the look changed, or the layer goes). */
  clear(): void {
    this.cells.clear();
    this.near.clear();
  }

  dispose(): void {
    this.clear();
    for (const s of SPECIES) for (const g of this.looks[s].geometry) g.dispose();
    this.material.dispose();
    this.depth.dispose();
    this.leaf.value.dispose();
    this.twig.value.dispose();
    if (this.winter) {
      for (const g of this.winter.geometry) g.dispose();
      this.winter.material.dispose();
      this.winter.depth.dispose();
      this.winter.twig.dispose();
    }
    for (const l of this.leafy ? SPECIES.map((s) => this.leafy![s]) : []) {
      for (const g of l.geometry) g.dispose();
      l.material.dispose();
      l.depth.dispose();
    }
  }
}
