import { Box3, MathUtils, Matrix4, Mesh, Quaternion, Vector3, type BufferGeometry, type Material, type Object3D } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Collider, flipFaces } from './collider.ts';
import { DEFAULT_WALKER } from './walker.ts';

interface Hinge {
  node: Object3D;
  closed: Quaternion;
  axis: Vector3;
  center: Vector3;
  angle: number;
  radius: number;
  progress: number;
}

/** The doors under `root` (nodes with `door` extras), closed now: `update` opens those near a point in root's frame. */
export function prepareHinges(root: Object3D) {
  const hinges: Hinge[] = [];
  root.traverse((node) => {
    const d = node.userData.door;
    if (d && Array.isArray(d.center) && d.center.length === 3 && d.center.every(Number.isFinite) &&
        Number.isFinite(d.angle) && Number.isFinite(d.radius) && d.radius > 0) {
      hinges.push({
        node, closed: node.quaternion.clone(), axis: d.axis === 'z' ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0),
        center: new Vector3().fromArray(d.center), angle: d.angle, radius: d.radius, progress: 0,
      });
    }
  });
  // (all else of a house stands still, still.ts: a door that did too would leave its shadow behind)
  for (const { node } of hinges) node.matrixAutoUpdate = true;
  const nodes = new Set(hinges.map((h) => h.node));
  const feet = new Vector3();
  const rotation = new Quaternion();
  return {
    has: (node: Object3D): boolean => nodes.has(node),
    update(position: Vector3, dt: number): void {
      if (!hinges.length) return;
      root.worldToLocal(feet.copy(position));
      for (const h of hinges) {
        const near = Math.abs(feet.y - h.center.y) < 0.75 &&
          Math.hypot(feet.x - h.center.x, feet.z - h.center.z) < h.radius;
        const target = near ? 1 : 0;
        if (h.progress === target) continue;
        h.progress = MathUtils.damp(h.progress, target, 8, dt);
        if (Math.abs(h.progress - target) < 0.001) h.progress = target;
        h.node.quaternion.copy(h.closed).multiply(rotation.setFromAxisAngle(h.axis, h.angle * h.progress));
      }
    },
  };
}

/**
 * Draws the furniture of a drawing (`furniture.glb`: a mesh for each piece) as one mesh for each floor and material:
 * a house with 200 pieces would else need some hundred draw calls. The pieces stay in the tree, not drawn, for their collision.
 */
export function mergeFurniture(root: Object3D): void {
  root.updateWorldMatrix(true, true);
  const toRoot = new Matrix4().copy(root.matrixWorld).invert();
  const groups = new Map<string, Mesh[]>();
  root.traverse((o) => {
    if (!(o as Mesh).isMesh || o.userData.kind !== 'furniture') return;
    const key = `${String(o.userData.level)} ${((o as Mesh).material as Material).uuid}`;
    const group = groups.get(key);
    if (group) group.push(o as Mesh);
    else groups.set(key, [o as Mesh]);
  });
  for (const pieces of groups.values()) {
    if (pieces.length < 2) continue;
    const merged = mergeGeometries(pieces.map((p) => {
      const matrix = new Matrix4().multiplyMatrices(toRoot, p.matrixWorld);
      const g: BufferGeometry = p.geometry.clone().applyMatrix4(matrix);
      if (matrix.determinant() < 0) flipFaces(g);
      return g;
    })) as BufferGeometry | null;
    if (!merged) continue;
    const mesh = new Mesh(merged, pieces[0]!.material);
    mesh.name = 'furniture';
    root.add(mesh);
    for (const p of pieces) p.visible = false;
  }
}

/** An optional house-local GLB. Only fixed meshes explicitly marked solid enter the BVH. */
export function prepareInterior(root: Object3D) {
  const hinges = prepareHinges(root);
  const solids: Mesh[] = [];
  const roofDetails: Object3D[] = [];
  function visit(node: Object3D, moving: boolean): void {
    if (node.userData.roofDetail === true) roofDetails.push(node);
    if (hinges.has(node)) moving = true;
    if (!moving && node.userData.solid === true && (node as Mesh).isMesh) solids.push(node as Mesh);
    for (const child of node.children) visit(child, moving);
  }
  visit(root, false);
  let bounds: Box3;
  let collider: Collider | undefined;
  /** Where it stands now, in the world. */
  const placed = () => {
    root.updateWorldMatrix(true, true);
    bounds = new Box3().setFromObject(root);
    collider = solids.length ? Collider.fromObjects(solids) : undefined;
  };
  placed();
  const bottom = new Vector3(), top = new Vector3();
  return {
    get bounds() {
      return bounds;
    },
    get collider() {
      return collider;
    },
    /** The house was moved: the bounds and the collision follow. */
    placed,
    spawnClear(p: Vector3): boolean {
      if (!collider) return true;
      const { radius, height } = DEFAULT_WALKER;
      bottom.copy(p).y += radius + 0.04;
      top.copy(p).y += height - radius;
      return !collider.pushOut(bottom, top, radius, true);
    },
    update(position: Vector3, dt: number, roofVisible: boolean): void {
      root.visible = bounds.distanceToPoint(position) < 100;
      if (!root.visible) return;
      for (const part of roofDetails) part.visible = roofVisible;
      hinges.update(position, dt);
    },
  };
}
