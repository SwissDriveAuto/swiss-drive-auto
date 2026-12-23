/**
 * What the motorbikes and their riders are built from: placing helpers,
 * geometry merged per material, lofted shells and two-bone limbs. The shared
 * model is bike-model.ts, the bikes are bike-motocross.ts and bike-naked.ts.
 */
import { BoxGeometry, BufferGeometry, CatmullRomCurve3, CylinderGeometry, Euler, Float32BufferAttribute, Group, Matrix4, Mesh, Quaternion, SphereGeometry, TubeGeometry, Vector3, type Material } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BIKE } from './bike.ts';
import { curve, type Shell } from './car.ts';

const up = new Vector3(0, 1, 0);

/** A matrix from a position, Euler angles (YXZ) and a scale. */
export function at(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): Matrix4 {
  return new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'YXZ')), new Vector3(sx, sy, sz));
}

/** The matrix that puts a unit-height cylinder (along y, centred) between `a` and `b`. */
export function between(a: Vector3, b: Vector3): Matrix4 {
  const d = new Vector3().subVectors(b, a);
  const len = d.length();
  const q = new Quaternion().setFromUnitVectors(up, d.normalize());
  return new Matrix4().compose(new Vector3().addVectors(a, b).multiplyScalar(0.5), q, new Vector3(1, len, 1));
}

export const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** The steering axis (a unit vector, up the fork) and the head tube's centre of a fork `length` m long from the front axle at `axle`, raked by `rake` rad. */
export function steeringHead(rake: number, length: number, axle: Vector3 = v3(0, BIKE.wheelRadius, -BIKE.wheelbase / 2)): { axis: Vector3; head: Vector3 } {
  const axis = v3(0, Math.cos(rake), Math.sin(rake));
  return { axis, head: axle.clone().addScaledVector(axis, length) };
}

/** Geometry gathered per material and group, merged into one mesh each. */
export class Parts {
  private readonly lists = new Map<Group, Map<Material, BufferGeometry[]>>();
  private readonly owned: (BufferGeometry | Material)[];
  private base: Matrix4 | undefined;
  constructor(owned: (BufferGeometry | Material)[]) {
    this.owned = owned;
  }

  /** Everything `draw` adds is placed by `m` in its group (a part with its own frame, without draw calls of its own). */
  inside(m: Matrix4, draw: () => void): void {
    const outer = this.base;
    this.base = outer ? outer.clone().multiply(m) : m;
    draw();
    this.base = outer;
  }

  add(group: Group, geo: BufferGeometry, mat: Material, m?: Matrix4): void {
    if (m) geo.applyMatrix4(m);
    if (this.base) geo.applyMatrix4(this.base);
    geo.deleteAttribute('uv');
    let byMat = this.lists.get(group);
    if (!byMat) this.lists.set(group, (byMat = new Map()));
    const list = byMat.get(mat) ?? [];
    list.push(geo);
    byMat.set(mat, list);
  }

  tube(group: Group, a: Vector3, b: Vector3, r: number, mat: Material, sides = 10): void {
    this.add(group, new CylinderGeometry(r, r, 1, sides, 1), mat, between(a, b));
  }

  /** A polyline of tubes, with a ball at each bend. */
  pipe(group: Group, pts: Vector3[], r: number, mat: Material): void {
    for (let i = 1; i < pts.length; i++) this.tube(group, pts[i - 1]!, pts[i]!, r, mat);
    for (let i = 1; i < pts.length - 1; i++) this.add(group, new SphereGeometry(r, 10, 6), mat, at(pts[i]!.x, pts[i]!.y, pts[i]!.z));
  }

  /** A tube along a smooth curve through the points. */
  hose(group: Group, pts: Vector3[], r: number, mat: Material, segments = 16, sides = 8): void {
    this.add(group, new TubeGeometry(new CatmullRomCurve3(pts), segments, r, sides), mat);
  }

  box(group: Group, w: number, h: number, d: number, mat: Material, m: Matrix4): void {
    this.add(group, new BoxGeometry(w, h, d), mat, m);
  }

  build(): void {
    for (const [group, byMat] of this.lists) {
      for (const [mat, list] of byMat) {
        const merged = mergeGeometries(list, false);
        for (const g of list) g.dispose();
        if (!merged) continue;
        this.owned.push(merged);
        group.add(new Mesh(merged, mat));
      }
    }
    this.lists.clear();
  }
}

/** A cylinder mesh of unit height along y, placed between two points every frame. */
export class Limb {
  readonly mesh: Mesh;
  constructor(geo: BufferGeometry, mat: Material) {
    this.mesh = new Mesh(geo, mat);
  }
  set(a: Vector3, b: Vector3): void {
    const d = new Vector3().subVectors(b, a);
    const len = Math.max(1e-3, d.length());
    this.mesh.position.addVectors(a, b).multiplyScalar(0.5);
    this.mesh.quaternion.setFromUnitVectors(up, d.divideScalar(len));
    this.mesh.scale.set(1, len, 1);
  }
}

/** The middle joint of a two-bone limb from `a` to `c` (lengths `l1`, `l2`), bent towards `pole`. */
export function solveLimb(a: Vector3, c: Vector3, l1: number, l2: number, pole: Vector3, out = new Vector3()): Vector3 {
  const dir = new Vector3().subVectors(c, a);
  const d = Math.min(Math.max(dir.length(), 1e-4), (l1 + l2) * 0.999);
  dir.normalize();
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const side = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (side.lengthSq() < 1e-9) side.set(0, 0, -1);
  side.normalize();
  return out.copy(a).addScaledVector(dir, along).addScaledVector(side, h);
}

/** A lofted shell along z with a half width curve, a top curve and a thickness (bottom = top − thickness). */
export function shell(from: number, to: number, half: [number, number][], top: (z: number) => number, thickness: number): Shell {
  return { from, to, half: curve(half), bottom: (z) => top(z) - thickness, top, round: 0.55 };
}

/**
 * A closed skin through cross-sections of equally many points (all going round the same way), with flat ends.
 * `facets`: hard edges (angular bodywork) instead of smooth normals.
 */
export function skin(rings: readonly (readonly Vector3[])[], facets = false): BufferGeometry {
  const n = rings[0]!.length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (const ring of rings) for (const v of ring) pos.push(v.x, v.y, v.z);
  for (let j = 0; j + 1 < rings.length; j++)
    for (let i = 0; i < n; i++) {
      const a = j * n + i;
      const b = j * n + ((i + 1) % n);
      idx.push(a, b, a + n, b, b + n, a + n);
    }
  // the ends have their own points, so their edges stay sharp
  for (const [ring, first] of [
    [rings[0]!, true],
    [rings[rings.length - 1]!, false],
  ] as const) {
    const base = pos.length / 3;
    const c = v3(0, 0, 0);
    for (const v of ring) {
      pos.push(v.x, v.y, v.z);
      c.addScaledVector(v, 1 / n);
    }
    pos.push(c.x, c.y, c.z);
    for (let i = 0; i < n; i++) {
      const a = base + i;
      const b = base + ((i + 1) % n);
      if (first) idx.push(base + n, b, a);
      else idx.push(base + n, a, b);
    }
  }
  // faces outwards, whichever way the rings were given
  if (volume(pos, idx) < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2]!, idx[i + 1]!];
  let g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  if (facets) {
    const smooth = g;
    g = smooth.toNonIndexed();
    smooth.dispose();
    // merged with indexed geometry (`Parts`), so it needs an index too
    g.setIndex(Array.from({ length: idx.length }, (_, i) => i));
  }
  g.computeVertexNormals();
  return g;
}

/** Six times the signed volume inside triangles (positive: they face outwards). */
function volume(pos: readonly number[], idx: readonly number[]): number {
  const p = (i: number) => v3(pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!);
  let sum = 0;
  for (let i = 0; i < idx.length; i += 3) sum += p(idx[i]!).dot(p(idx[i + 1]!).cross(p(idx[i + 2]!)));
  return sum;
}
