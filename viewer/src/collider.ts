/**
 * Static collision geometry: every triangle of the house merged into one
 * world-space geometry with a BVH (three-mesh-bvh), queried by the walker.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Line3, Ray, Vector3, type Mesh, type Object3D } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

/** What the walker needs from the world. */
export interface CollisionWorld {
  /** Highest upward-facing surface at (x, z) between `fromY` and `fromY - depth`, or undefined; `normal` takes which way it faces. */
  groundAt(x: number, z: number, fromY: number, depth: number, normal?: Vector3): number | undefined;
  /**
   * Horizontal push that moves a vertical capsule (axis from `bottom` to
   * `top`, `radius`) out of the geometry, or undefined when it touches nothing.
   * For clearance tests, includeVertical counts flat ceilings as contact with a zero horizontal push.
   */
  pushOut(bottom: Vector3, top: Vector3, radius: number, includeVertical?: boolean): { x: number; z: number } | undefined;
  /** Whether a surface stands between two places; absent: nothing here hides what is behind it. */
  blocks?(from: Vector3, to: Vector3): boolean;
}

/** Positions (and optional indices) of geometries that are already in world space. */
export function mergePositions(geometries: readonly BufferGeometry[]): BufferGeometry {
  let vertexCount = 0;
  let indexCount = 0;
  for (const g of geometries) {
    vertexCount += g.attributes.position!.count;
    indexCount += g.index ? g.index.count : g.attributes.position!.count;
  }
  const positions = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(indexCount);
  let v = 0;
  let i = 0;
  for (const g of geometries) {
    const pos = g.attributes.position!;
    for (let k = 0; k < pos.count; k++) {
      positions[(v + k) * 3] = pos.getX(k);
      positions[(v + k) * 3 + 1] = pos.getY(k);
      positions[(v + k) * 3 + 2] = pos.getZ(k);
    }
    if (g.index) for (let k = 0; k < g.index.count; k++) indices[i++] = v + g.index.getX(k);
    else for (let k = 0; k < pos.count; k++) indices[i++] = v + k;
    v += pos.count;
  }
  const merged = new BufferGeometry();
  merged.setAttribute('position', new BufferAttribute(positions, 3));
  merged.setIndex(new BufferAttribute(indices, 1));
  return merged;
}

/** Turns the triangles around: a mirrored mesh needs it to keep its outside out. */
export function flipFaces(g: BufferGeometry): void {
  g.index ??= new BufferAttribute(Uint32Array.from({ length: g.attributes.position!.count }, (_, i) => i), 1);
  const index = g.index;
  for (let i = 0; i + 2 < index.count; i += 3) {
    const b = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, b);
  }
}

/** World-space copies of the geometries of all meshes under `roots`, except those marked `solid: false` in their extras (doors). */
export function worldGeometries(roots: readonly Object3D[]): BufferGeometry[] {
  const out: BufferGeometry[] = [];
  for (const root of roots) {
    root.updateWorldMatrix(true, true);
    root.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || mesh.userData.solid === false || !mesh.geometry?.attributes.position) return;
      const g = new BufferGeometry();
      g.setAttribute('position', mesh.geometry.attributes.position.clone());
      if (mesh.geometry.index) g.setIndex(mesh.geometry.index.clone());
      g.applyMatrix4(mesh.matrixWorld);
      if (mesh.matrixWorld.determinant() < 0) flipFaces(g);
      out.push(g);
    });
  }
  return out;
}

export class Collider implements CollisionWorld {
  readonly geometry: BufferGeometry;
  readonly bvh: MeshBVH;
  private readonly ray = new Ray();
  private readonly segment = new Line3();
  private readonly onSegment = new Vector3();
  private readonly onTriangle = new Vector3();
  private readonly normal = new Vector3();

  constructor(geometries: readonly BufferGeometry[]) {
    this.geometry = mergePositions(geometries);
    this.bvh = new MeshBVH(this.geometry);
  }

  static fromObjects(roots: readonly Object3D[]): Collider {
    return new Collider(worldGeometries(roots));
  }

  get triangleCount(): number {
    return this.geometry.index!.count / 3;
  }

  groundAt(x: number, z: number, fromY: number, depth: number, normal?: Vector3): number | undefined {
    this.ray.origin.set(x, fromY, z);
    this.ray.direction.set(0, -1, 0);
    let best: number | undefined;
    for (const hit of this.bvh.raycast(this.ray, DoubleSide, 0, depth)) {
      if (!hit.face || hit.face.normal.y < 0.5) continue; // only surfaces one can stand on
      if (best !== undefined && hit.point.y <= best) continue;
      best = hit.point.y;
      normal?.copy(hit.face.normal);
    }
    return best;
  }

  blocks(from: Vector3, to: Vector3): boolean {
    this.ray.origin.copy(from);
    this.ray.direction.subVectors(to, from);
    const length = this.ray.direction.length();
    this.ray.direction.divideScalar(length || 1);
    return !!this.bvh.raycastFirst(this.ray, DoubleSide, 0, length);
  }

  pushOut(bottom: Vector3, top: Vector3, radius: number, includeVertical = false): { x: number; z: number } | undefined {
    const seg = this.segment;
    seg.start.copy(bottom);
    seg.end.copy(top);
    const minX = Math.min(bottom.x, top.x) - radius;
    const maxX = Math.max(bottom.x, top.x) + radius;
    const minY = Math.min(bottom.y, top.y) - radius;
    const maxY = Math.max(bottom.y, top.y) + radius;
    const minZ = Math.min(bottom.z, top.z) - radius;
    const maxZ = Math.max(bottom.z, top.z) + radius;
    let px = 0;
    let pz = 0;
    let touched = false;
    this.bvh.shapecast({
      intersectsBounds: (box) => box.min.x <= maxX && box.max.x >= minX && box.min.y <= maxY && box.max.y >= minY && box.min.z <= maxZ && box.max.z >= minZ,
      intersectsTriangle: (tri) => {
        const dist = tri.closestPointToSegment(seg, this.onTriangle, this.onSegment);
        if (dist >= radius) return false;
        if (includeVertical) touched = true;
        const n = this.normal;
        if (dist > 1e-6) n.subVectors(this.onSegment, this.onTriangle).divideScalar(dist);
        else tri.getNormal(n); // the axis passes through the triangle
        const depth = radius - dist;
        // Only the horizontal part pushes; floors and ceilings are the ground query's business.
        const hx = n.x * depth;
        const hz = n.z * depth;
        if (Math.abs(hx) < 1e-9 && Math.abs(hz) < 1e-9) return false;
        // Keep the largest push per direction rather than summing, so parallel triangles of one wall do not add up.
        if (Math.abs(hx) > Math.abs(px)) px = hx;
        if (Math.abs(hz) > Math.abs(pz)) pz = hz;
        touched = true;
        return false;
      },
    });
    return touched ? { x: px, z: pz } : undefined;
  }
}
