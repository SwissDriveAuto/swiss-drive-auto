/**
 * Single buildings inside the merged building tiles of a world package
 * (tools/map/world/jobs.ts): each building is a range of triangles in
 * the tile's `walls` and `roofs` meshes (`BuildingTileExtras`), so one can
 * be measured, picked with a ray and hidden without rebuilding the tile.
 * Far tiles are boxes of 20 vertices each, in no particular order: a box is
 * found by its top's centre. Pure (three.js maths only).
 */
import { Ray, Vector3, type BufferGeometry, type Mesh, type Object3D } from 'three';
import type { Vec2 } from '../../tools/house/types.ts';
import { FAR_BOX_TRIANGLES, type BuildingTileExtras } from '../../tools/map/world/types.ts';
import { convexHull } from './footprint.ts';

export type TileBuilding = BuildingTileExtras['buildings'][number];

/** Values per building in `buildingBoxes`: min x, y, z, max x, y, z. */
export const BOX_STRIDE = 6;

/** Calls `visit` with every vertex index of the building's triangles (walls, then roofs; repeats included). */
function eachVertex(walls: BufferGeometry | undefined, roofs: BufferGeometry | undefined, b: TileBuilding, visit: (pos: ArrayLike<number>, v: number) => void): void {
  for (const [g, [first, count]] of [
    [walls, b.walls],
    [roofs, b.roofs],
  ] as const) {
    const index = g?.index?.array;
    if (!g || !index || count <= 0) continue;
    const pos = g.getAttribute('position').array;
    for (let k = first * 3; k < (first + count) * 3; k++) visit(pos, index[k]!);
  }
}

/** The bounding box of every building of a tile (world frame), `BOX_STRIDE` values each; empty buildings get an empty box (min > max). */
export function buildingBoxes(walls: BufferGeometry | undefined, roofs: BufferGeometry | undefined, buildings: readonly TileBuilding[]): Float32Array {
  const out = new Float32Array(buildings.length * BOX_STRIDE);
  buildings.forEach((b, i) => {
    const o = i * BOX_STRIDE;
    out.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], o);
    eachVertex(walls, roofs, b, (pos, v) => {
      for (let a = 0; a < 3; a++) {
        const c = pos[v * 3 + a]!;
        if (c < out[o + a]!) out[o + a] = c;
        if (c > out[o + 3 + a]!) out[o + 3 + a] = c;
      }
    });
  });
  return out;
}

/** The centre of building `i`'s box in plan. */
export const boxCentre = (boxes: Float32Array, i: number): { x: number; z: number } => ({ x: (boxes[i * BOX_STRIDE]! + boxes[i * BOX_STRIDE + 3]!) / 2, z: (boxes[i * BOX_STRIDE + 2]! + boxes[i * BOX_STRIDE + 5]!) / 2 });

/** The building's plan as a convex ring of [x, z] (positive signed area). */
export function buildingHull(walls: BufferGeometry | undefined, roofs: BufferGeometry | undefined, b: TileBuilding): Vec2[] {
  const seen = new Set<number>();
  const pts: Vec2[] = [];
  eachVertex(walls, roofs, b, (pos, v) => {
    // vertices of walls and roofs are numbered apart: key them by geometry too
    const key = pos === walls?.getAttribute('position').array ? v : -1 - v;
    if (seen.has(key)) return;
    seen.add(key);
    pts.push([pos[v * 3]!, pos[v * 3 + 2]!]);
  });
  return convexHull(pts);
}

/** The building's triangles in plan: x, z of three corners each. Without a roof and a floor the hull around its walls stands for them, which fills a yard and the corner of an L. */
export function buildingPlan(walls: BufferGeometry | undefined, roofs: BufferGeometry | undefined, b: TileBuilding): number[] {
  const out: number[] = [];
  eachVertex(walls, roofs, b, (pos, v) => out.push(pos[v * 3]!, pos[v * 3 + 2]!));
  for (let t = 0; t < out.length; t += 6) if (Math.abs((out[t + 2]! - out[t]!) * (out[t + 5]! - out[t + 1]!) - (out[t + 3]! - out[t + 1]!) * (out[t + 4]! - out[t]!)) > 0.01) return out;
  const hull = buildingHull(walls, roofs, b);
  return hull.slice(2).flatMap((p, k) => [...hull[0]!, ...hull[k + 1]!, ...p]);
}

/** Whether (x, z) is inside a convex ring of positive signed area. */
export function insideConvex(ring: readonly Vec2[], x: number, z: number): boolean {
  if (ring.length < 3) return false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false;
  }
  return true;
}

/** Where a ray enters box `i` (distance along a unit `dir`), or Infinity when it misses it within `far`. */
export function rayBox(o: Vector3, dir: Vector3, boxes: Float32Array, i: number, far: number): number {
  let t0 = 0;
  let t1 = far;
  const k = i * BOX_STRIDE;
  for (let a = 0; a < 3; a++) {
    const oa = a === 0 ? o.x : a === 1 ? o.y : o.z;
    const da = a === 0 ? dir.x : a === 1 ? dir.y : dir.z;
    const lo = boxes[k + a]!;
    const hi = boxes[k + 3 + a]!;
    if (lo > hi) return Infinity;
    if (Math.abs(da) < 1e-12) {
      if (oa < lo || oa > hi) return Infinity;
      continue;
    }
    let ta = (lo - oa) / da;
    let tb = (hi - oa) / da;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return Infinity;
  }
  return t0;
}

const tri: [Vector3, Vector3, Vector3] = [new Vector3(), new Vector3(), new Vector3()];
const hitPoint = new Vector3();
const ray = new Ray();

/** The nearest hit of a ray on the building's triangles (both sides), or Infinity. */
export function rayBuilding(o: Vector3, dir: Vector3, walls: BufferGeometry | undefined, roofs: BufferGeometry | undefined, b: TileBuilding, far: number): number {
  ray.origin.copy(o);
  ray.direction.copy(dir);
  let best = Infinity;
  for (const [g, [first, count]] of [
    [walls, b.walls],
    [roofs, b.roofs],
  ] as const) {
    const index = g?.index?.array;
    if (!g || !index) continue;
    const pos = g.getAttribute('position').array;
    for (let t = first; t < first + count; t++) {
      readTriangle(pos, index, t);
      if (!ray.intersectTriangle(tri[0], tri[1], tri[2], false, hitPoint)) continue;
      const d = hitPoint.distanceTo(o);
      if (d < best && d <= far) best = d;
    }
  }
  return best;
}

/** The three corners of `tri`: triangle `t` of an index. */
function readTriangle(pos: ArrayLike<number>, index: ArrayLike<number>, t: number): void {
  for (let c = 0; c < 3; c++) {
    const v = index[t * 3 + c]!;
    tri[c]!.set(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!);
  }
}

const AROUND = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].map((d) => new Vector3(...d));
/** Faces this near to each other are at the same place, m. */
const SAME = 0.001;
const [edge, normal] = [new Vector3(), new Vector3()];

/**
 * Whether a point is inside: above it and on all four sides the nearest face shows its back. So not in a yard, beside a
 * roof, under eaves or in a gate, whose faces look at it; and not where the faces do not tell. A front and a back at the
 * same place do not count: two parts that touch, or a sheet with two sides. `each` puts one triangle after the other into
 * `tri`, in the world; `mirrored`: its front is the other side.
 */
function enclosed(p: Vector3, each: (visit: (mirrored?: boolean) => void) => void): boolean {
  const hits = AROUND.map((): { d: number; back: number }[] => []);
  ray.origin.copy(p);
  each((mirrored = false) => {
    normal.subVectors(tri[1], tri[0]).cross(edge.subVectors(tri[2], tri[0]));
    AROUND.forEach((dir, i) => {
      ray.direction.copy(dir);
      if (!ray.intersectTriangle(tri[0], tri[1], tri[2], false, hitPoint)) return;
      hits[i]!.push({ d: hitPoint.distanceTo(p), back: normal.dot(dir) > 0 !== mirrored ? 1 : -1 });
    });
  });
  return hits.every((list) => {
    list.sort((a, b) => a.d - b.d);
    for (let k = 0; k < list.length; ) {
      const { d } = list[k]!;
      let backs = 0;
      for (; k < list.length && list[k]!.d < d + SAME; k++) backs += list[k]!.back;
      if (backs) return backs > 0;
    }
    return false;
  });
}

/** Whether a point is inside the building. */
export function insideBuilding(p: Vector3, walls: BufferGeometry | undefined, roofs: BufferGeometry | undefined, b: TileBuilding): boolean {
  return enclosed(p, (visit) => {
    for (const [g, [first, count]] of [
      [walls, b.walls],
      [roofs, b.roofs],
    ] as const) {
      const index = g?.index?.array;
      if (!g || !index) continue;
      const pos = g.getAttribute('position').array;
      for (let t = first; t < first + count; t++) {
        readTriangle(pos, index, t);
        visit();
      }
    }
  });
}

/** Whether a point is inside a model that is drawn. It reads every triangle: not for each frame. */
export function insideModel(p: Vector3, root: Object3D): boolean {
  root.updateWorldMatrix(true, true);
  return enclosed(p, (visit) =>
    root.traverseVisible((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const { index, attributes } = mesh.geometry;
      const pos = attributes.position!;
      const mirrored = mesh.matrixWorld.determinant() < 0;
      for (let k = 0; k + 2 < (index ?? pos).count; k += 3) {
        tri.forEach((v, c) => v.fromBufferAttribute(pos, index ? index.getX(k + c) : k + c).applyMatrix4(mesh.matrixWorld));
        visit(mirrored);
      }
    }),
  );
}

/** Vertices per far box (jobs.ts `addBox`: four walls of 4 vertices, then the top's 4; `FAR_BOX_TRIANGLES` triangles). */
export const FAR_BOX_VERTICES = 20;
export { FAR_BOX_TRIANGLES };

/** The centre of each far box's top in plan: x, z per box. */
export function farBoxCentres(pos: ArrayLike<number>): Float32Array {
  const n = Math.floor(pos.length / 3 / FAR_BOX_VERTICES);
  const out = new Float32Array(n * 2);
  for (let k = 0; k < n; k++) {
    let x = 0;
    let z = 0;
    for (let v = 16; v < 20; v++) {
      x += pos[(k * FAR_BOX_VERTICES + v) * 3]! / 4;
      z += pos[(k * FAR_BOX_VERTICES + v) * 3 + 2]! / 4;
    }
    out[k * 2] = x;
    out[k * 2 + 1] = z;
  }
  return out;
}

/** The far box whose top's centre is nearest (x, z) within `reach`, or -1. */
export function nearestFarBox(centres: Float32Array, x: number, z: number, reach: number): number {
  let best = -1;
  let bestD = reach;
  for (let k = 0; k < centres.length / 2; k++) {
    const d = Math.hypot(centres[k * 2]! - x, centres[k * 2 + 1]! - z);
    if (d <= bestD) {
      bestD = d;
      best = k;
    }
  }
  return best;
}
