/**
 * Trees of the game look: simple low-poly broadleaf and conifer shapes,
 * instanced, planted from the land cover of the world package near the
 * camera (tools/village/world/ground-format.ts).
 *
 * - **Planting** (`plantTrees`, pure): per 500 m cell, candidates on a
 *   jittered grid of about 6 m, each kept with the forest share at its spot
 *   (open forest and shrub forest get fewer), never on water, roads, paths,
 *   the ground around buildings, rock or snow, nor inside the house's cut;
 *   plus the single trees of swissTLM3D. Everything is seeded by the world
 *   position, so the same tree stands in the same place every time.
 *   Conifers become likelier with height (broadleaf in the valleys, conifers
 *   from about 1000 m).
 * - **Density by distance:** every tree has a random rank; the vertex shader
 *   keeps it only while its rank is below (full / distance)², so the forest
 *   thins out smoothly (trees shrink away instead of popping) up to the
 *   quality's radius; beyond it, the ground's darker canopy tone stands for
 *   the forest. Each cell draws only the instances that can be shown
 *   (sorted by rank), and casts shadows only within the shadow distance.
 *
 * No collision with trees yet.
 */
import {
  BufferAttribute,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshDepthMaterial,
  MeshLambertMaterial,
  Quaternion,
  RGBADepthPacking,
  Vector3,
  type BufferGeometry,
  type Material,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GroundTile } from '../../tools/village/world/ground-format.ts';
import type { Quality } from './graphics.ts';
import { hash } from './procedural.ts';

export interface TreeBudget {
  /** Trees within this distance of the camera, m. */
  radius: number;
  /** Full density within this distance, m; beyond, (full / distance)². */
  full: number;
  /** Cells closer than this cast shadows, m (0: none). */
  shadows: number;
}

export const TREE_BUDGETS: Record<Quality, TreeBudget> = {
  low: { radius: 700, full: 160, shadows: 0 },
  medium: { radius: 1100, full: 260, shadows: 220 },
  high: { radius: 1500, full: 360, shadows: 340 },
};

/** Spacing of the planting grid, m (a closed forest: about one tree per 40 m²). */
export const TREE_SPACING = 6.3;

export type Species = 'broadleaf' | 'conifer';
export const SPECIES: readonly Species[] = ['broadleaf', 'conifer'];

/** Per species, the planted trees: x, y, z, scale, turn (radians), rank, sorted by rank. */
export type Planted = Record<Species, Float32Array>;
const STRIDE = 6;

export interface PlantOptions {
  /** World-frame square of the cell (the ground tile). */
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
  ground: GroundTile;
  /** Terrain height at (x, z), or undefined where none is loaded. */
  heightAt: (x: number, z: number) => number | undefined;
  /** No tree where this is true (the house). */
  blocked?: (x: number, z: number) => boolean;
  spacing?: number;
}

/** Probability of a conifer at height h (m above sea level). */
export const coniferShare = (h: number): number => 0.08 + 0.84 * Math.min(1, Math.max(0, (h - 750) / 700));

/** Plants the trees of one cell; undefined when the terrain under it is not loaded. */
export function plantTrees(o: PlantOptions): Planted | undefined {
  const { box, ground } = o;
  const g = o.spacing ?? TREE_SPACING;
  const size = box.maxX - box.minX;
  const n = ground.size;
  const px = (x: number) => Math.min(n - 1, Math.max(0, Math.floor(((x - box.minX) / size) * n)));
  const pz = (z: number) => Math.min(n - 1, Math.max(0, Math.floor(((z - box.minZ) / (box.maxZ - box.minZ)) * n)));
  const lists: Record<Species, number[]> = { broadleaf: [], conifer: [] };
  const add = (x: number, z: number, seed: number, rankScale: number, sizeScale: number): boolean => {
    const y = o.heightAt(x, z);
    if (y === undefined) return false;
    const h = (k: number) => hash(Math.round(x * 16), Math.round(z * 16), seed + k);
    const species: Species = h(1) < coniferShare(y) ? 'conifer' : 'broadleaf';
    lists[species].push(x, y, z, (0.72 + 0.56 * h(2)) * sizeScale, h(3) * Math.PI * 2, h(4) * rankScale);
    return true;
  };
  const x0 = Math.ceil(box.minX / g);
  const z0 = Math.ceil(box.minZ / g);
  for (let gz = z0; gz * g < box.maxZ; gz++)
    for (let gx = x0; gx * g < box.maxX; gx++) {
      const x = (gx + 0.1 + 0.8 * hash(gx, gz, 101)) * g;
      const z = (gz + 0.1 + 0.8 * hash(gx, gz, 102)) * g;
      if (x >= box.maxX || z >= box.maxZ) continue;
      const k = (pz(z) * n + px(x)) * 4;
      const a = ground.a;
      const b = ground.b;
      const forest = a[k]! / 255;
      if (forest < 0.05 || hash(gx, gz, 103) >= forest) continue;
      // rock, snow, water, wetland, gravel (ground round buildings, paths), asphalt
      if (a[k + 1]! > 128 || a[k + 3]! > 76 || b[k]! > 38 || b[k + 2]! > 64 || b[k + 3]! > 38) continue;
      if (o.blocked?.(x, z)) continue;
      if (!add(x, z, 200, 1, forest > 0.8 ? 1 : 0.85)) return undefined;
    }
  // the single trees: they stand out of the fields, so they are kept further away (lower rank)
  for (let i = 0; i < ground.trees.length; i += 2) {
    const x = box.minX + (ground.trees[i]! / 65536) * size;
    const z = box.minZ + (ground.trees[i + 1]! / 65536) * (box.maxZ - box.minZ);
    if (o.blocked?.(x, z)) continue;
    if (!add(x, z, 300, 0.4, 0.9)) return undefined;
  }
  const out = {} as Planted;
  for (const s of SPECIES) {
    const list = lists[s];
    const count = list.length / STRIDE;
    const order = Array.from({ length: count }, (_, i) => i).sort((p, q) => list[p * STRIDE + 5]! - list[q * STRIDE + 5]!);
    const arr = new Float32Array(list.length);
    order.forEach((src, dst) => {
      for (let k = 0; k < STRIDE; k++) arr[dst * STRIDE + k] = list[src * STRIDE + k]!;
    });
    out[s] = arr;
  }
  return out;
}

/** Instances with a rank below the density at `distance`: the prefix of a planted (rank-sorted) list that can be shown. */
export function visibleCount(list: Float32Array, distance: number, b: TreeBudget): number {
  const density = distance >= b.radius ? 0 : Math.min(1, (b.full / Math.max(distance, 1)) ** 2);
  let lo = 0;
  let hi = list.length / STRIDE;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid * STRIDE + 5]! < density) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ------------------------------------------------------------------ shapes

const paint = (geo: BufferGeometry, colour: (x: number, y: number, z: number) => [number, number, number]): BufferGeometry => {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) col.set(colour(pos.getX(i), pos.getY(i), pos.getZ(i)), i * 3);
  g.setAttribute('color', new BufferAttribute(col, 3));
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
    v.lerp(new Vector3(nor.getX(i), nor.getY(i), nor.getZ(i)), 0.25).normalize();
    nor.setXYZ(i, v.x, v.y, v.z);
  }
}

const TRUNK: [number, number, number] = [0.07, 0.045, 0.03];

/** A broadleaf tree about 14 m high: a trunk and an irregular round crown. */
export function broadleafGeometry(): BufferGeometry {
  const trunk = paint(new CylinderGeometry(0.22, 0.38, 6.5, 6, 1, true).translate(0, 2.25, 0), () => TRUNK);
  const crown = new IcosahedronGeometry(1, 1);
  const pos = crown.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    // the same bump for the same corner (the geometry repeats corners per face)
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 0.85 + 0.3 * hash(Math.round(x * 100), Math.round(y * 100), Math.round(z * 100));
    pos.setXYZ(i, x * 4.3 * k, y * 4.0 * k + 8.6, z * 4.3 * k);
  }
  crown.computeVertexNormals();
  roundNormals(crown, 0, 8.6, 0, 4.3, 4.0, 4.3);
  const c = paint(crown, (x, y, z) => {
    const t = Math.min(1, Math.max(0, (y - 5) / 7.5));
    const v = 0.85 + 0.3 * hash(Math.round(x * 10), Math.round(y * 10), Math.round(z * 10) + 7);
    return [(0.028 + 0.034 * t) * v, (0.055 + 0.06 * t) * v, (0.016 + 0.016 * t) * v];
  });
  return mergeGeometries([trunk, c])!;
}

/** A conifer about 18 m high: a trunk and three stacked cones. */
export function coniferGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [paint(new CylinderGeometry(0.15, 0.32, 5, 5, 1, true).translate(0, 1.5, 0), () => TRUNK)];
  const tiers: [number, number, number][] = [
    [3.3, 7.5, 2.4],
    [2.6, 6.8, 6.4],
    [1.8, 6.6, 10.6],
  ];
  tiers.forEach(([r, h, y0], i) => {
    const cone = new ConeGeometry(r, h, 7, 1, false).translate(0, y0 + h / 2, 0);
    cone.rotateY(i * 0.9);
    const g = paint(cone, (x, y, z) => {
      const t = Math.min(1, Math.max(0, (y - y0) / h));
      const v = 0.85 + 0.3 * hash(Math.round(x * 10), Math.round(y * 10), Math.round(z * 10) + 11);
      return [(0.014 + 0.02 * t) * v, (0.032 + 0.034 * t) * v, (0.022 + 0.018 * t) * v];
    });
    parts.push(g);
  });
  return mergeGeometries(parts)!;
}

// ------------------------------------------------------------------ the layer

interface Uniforms {
  vtTreeEye: { value: Vector3 };
  vtTreeFull: { value: number };
  vtTreeRadius: { value: number };
}

const VERTEX_HEAD = /* glsl */ `
attribute float vtRank;
uniform vec3 vtTreeEye;
uniform float vtTreeFull;
uniform float vtTreeRadius;`;

// the instance's distance from the camera decides whether it is drawn and how big; trees grow in as they are included
const VERTEX_BODY = /* glsl */ `
  {
    vec3 vtOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    float vtD = max(distance(vtOrigin.xz, vtTreeEye.xz), 1.0);
    float vtDensity = min(1.0, pow(vtTreeFull / vtD, 2.0)) * smoothstep(vtTreeRadius, vtTreeRadius * 0.85, vtD);
    float vtGrow = clamp((vtDensity - vtRank) / max(vtDensity * 0.2, 1e-4), 0.0, 1.0);
    transformed *= vtGrow * (1.0 + 0.4 * smoothstep(vtTreeFull, vtTreeRadius, vtD));
  }`;

function patchTrees(material: Material, uniforms: Uniforms, key: string): void {
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${VERTEX_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_BODY}`);
  };
  material.customProgramCacheKey = () => key;
}

interface Cell {
  planted: Planted;
  meshes: Partial<Record<Species, InstancedMesh>>;
  /** Terrain level the heights came from (re-planted when a finer one is loaded). */
  level: number;
  box: PlantOptions['box'];
}

/** What the layer needs from the world streamer. */
export interface TreeSource {
  /** The 500 m cells (finest ground tiles) within `radius` of (x, z): their id, square and ground once loaded. */
  cellsNear(x: number, z: number, radius: number): { id: string; box: PlantOptions['box']; ground: GroundTile | undefined }[];
  heightAt(x: number, z: number): number | undefined;
  /** Level of the finest loaded terrain at (x, z). */
  levelAt(x: number, z: number): number | undefined;
  blocked?(x: number, z: number): boolean;
}

export class TreeLayer {
  readonly root = new Group();
  private readonly cells = new Map<string, Cell>();
  private readonly uniforms: Uniforms = { vtTreeEye: { value: new Vector3() }, vtTreeFull: { value: 300 }, vtTreeRadius: { value: 1200 } };
  private readonly geometry: Record<Species, BufferGeometry>;
  private readonly material: MeshLambertMaterial;
  private readonly depth: MeshDepthMaterial;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly up = new Vector3(0, 1, 0);
  private readonly v = new Vector3();
  private readonly s = new Vector3();
  private readonly c = new Color();

  /** `fade`: patches the leaf material like the rest of the world (the edge fade of lighting.ts). */
  constructor(fade?: (m: Material) => void) {
    this.root.name = 'trees';
    this.geometry = { broadleaf: broadleafGeometry(), conifer: coniferGeometry() };
    this.material = new MeshLambertMaterial({ vertexColors: true });
    this.material.name = 'trees';
    patchTrees(this.material, this.uniforms, 'vt-trees');
    fade?.(this.material);
    this.depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
    patchTrees(this.depth, this.uniforms, 'vt-trees-depth');
  }

  get count(): number {
    let n = 0;
    for (const c of this.cells.values()) for (const m of Object.values(c.meshes)) if (m.visible) n += m.count;
    return n;
  }

  /** Plants, thins and drops cells around the camera; `maxPlant` cells planted per call (the rest next time). */
  update(eye: Vector3, b: TreeBudget, src: TreeSource, maxPlant = 2): void {
    this.uniforms.vtTreeEye.value.copy(eye);
    this.uniforms.vtTreeFull.value = b.full;
    this.uniforms.vtTreeRadius.value = b.radius;
    const near = src.cellsNear(eye.x, eye.z, b.radius);
    const keep = new Set(near.map((c) => c.id));
    for (const [id, cell] of this.cells) if (!keep.has(id) && boxDist(cell.box, eye) > b.radius * 1.2) this.drop(id);
    // nearest first
    near.sort((p, q) => boxDist(p.box, eye) - boxDist(q.box, eye));
    let planted = 0;
    for (const c of near) {
      const d = boxDist(c.box, eye);
      let cell = this.cells.get(c.id);
      const level = src.levelAt((c.box.minX + c.box.maxX) / 2, (c.box.minZ + c.box.maxZ) / 2) ?? -1;
      if ((!cell || level > cell.level) && c.ground && planted < maxPlant) {
        const p = plantTrees({ box: c.box, ground: c.ground, heightAt: (x, z) => src.heightAt(x, z), ...(src.blocked ? { blocked: (x, z) => src.blocked!(x, z) } : {}) });
        if (p) {
          if (cell) this.drop(c.id);
          cell = this.build(c.id, c.box, p, level);
          planted++;
        }
      }
      if (!cell) continue;
      for (const s of SPECIES) {
        const mesh = cell.meshes[s];
        if (!mesh) continue;
        mesh.count = visibleCount(cell.planted[s], d, b);
        mesh.visible = mesh.count > 0;
        mesh.castShadow = d < b.shadows;
      }
    }
  }

  private build(id: string, box: PlantOptions['box'], planted: Planted, level: number): Cell {
    const cell: Cell = { planted, meshes: {}, level, box };
    for (const s of SPECIES) {
      const list = planted[s];
      const count = list.length / STRIDE;
      if (!count) continue;
      const mesh = new InstancedMesh(this.geometry[s], this.material, count);
      mesh.name = `trees/${id}/${s}`;
      mesh.customDepthMaterial = this.depth;
      mesh.receiveShadow = true;
      const rank = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const o = i * STRIDE;
        this.v.set(list[o]!, list[o + 1]! - 0.3, list[o + 2]!);
        this.q.setFromAxisAngle(this.up, list[o + 4]!);
        const k = list[o + 3]!;
        const r = list[o + 4]! / (Math.PI * 2);
        this.s.set(k * (0.88 + 0.24 * ((r * 13.7) % 1)), k * (0.82 + 0.36 * ((r * 7.3) % 1)), k * (0.88 + 0.24 * ((r * 5.1) % 1)));
        this.m.compose(this.v, this.q, this.s);
        mesh.setMatrixAt(i, this.m);
        rank[i] = list[o + 5]!;
        // a different green per tree: some yellower, some bluer, some darker
        const t = (r * 3.7) % 1;
        const l = 0.75 + 0.45 * ((r * 11.3) % 1);
        this.c.setRGB(l * (0.8 + 0.45 * t), l * (0.9 + 0.15 * ((t * 5.3) % 1)), l * (0.75 + 0.5 * ((t * 2.1) % 1)));
        mesh.setColorAt(i, this.c);
      }
      mesh.geometry = mesh.geometry.clone();
      mesh.geometry.setAttribute('vtRank', new InstancedBufferAttribute(rank, 1));
      mesh.computeBoundingSphere();
      mesh.frustumCulled = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.root.add(mesh);
      cell.meshes[s] = mesh;
    }
    this.cells.set(id, cell);
    return cell;
  }

  private drop(id: string): void {
    const cell = this.cells.get(id);
    if (!cell) return;
    for (const m of Object.values(cell.meshes)) {
      m.removeFromParent();
      m.geometry.dispose();
      m.dispose();
    }
    this.cells.delete(id);
  }

  /** Removes every tree (the look changed, or the layer goes). */
  clear(): void {
    for (const id of [...this.cells.keys()]) this.drop(id);
  }

  dispose(): void {
    this.clear();
    for (const s of SPECIES) this.geometry[s].dispose();
    this.material.dispose();
    this.depth.dispose();
  }
}

const boxDist = (b: PlantOptions['box'], p: { x: number; z: number }): number => Math.hypot(Math.max(b.minX - p.x, 0, p.x - b.maxX), Math.max(b.minZ - p.z, 0, p.z - b.maxZ));
