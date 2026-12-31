/**
 * What is solid of a landmark that replaces no building: the simple shapes of its line in the list, never its model.
 * So it is the same for everybody, whether the model is there, still loads or could not be loaded.
 */
import { BoxGeometry, CylinderGeometry, Vector3, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CollisionShape } from '../../tools/object/standard.ts';
import { Collider, type CollisionWorld } from './collider.ts';

/** The shapes go this far below the height 0 of the model, m: no gap on a slope. */
export const FOOT = 10;

/** The front of a model looks to +z, which is south. */
export const turnOf = (heading: number): number => Math.PI - (heading * Math.PI) / 180;

/** The shapes of a landmark at (x, z) in the frame of the world; y = 0 is the height 0 of the model. */
export function shapesGeometry(shapes: readonly CollisionShape[], x: number, z: number, heading: number): BufferGeometry {
  const parts = shapes.map((s) => {
    const g = s.shape === 'cylinder' ? new CylinderGeometry(s.radius, s.radius, s.height + FOOT, 16) : new BoxGeometry(s.width, s.height + FOOT, s.length);
    g.translate(0, (s.height - FOOT) / 2, 0);
    if (s.shape === 'ramp') slope(g, s);
    return g.translate(s.at[0], 0, s.at[1]);
  });
  return mergeGeometries(parts).rotateY(turnOf(heading)).translate(x, 0, z);
}

/** Whether the place (dx, dz) from the origin of a landmark, in the frame of the world, lies on one of its shapes. */
export function onShapes(shapes: readonly CollisionShape[], dx: number, dz: number, heading: number): boolean {
  const a = turnOf(heading);
  const [x, z] = [dx * Math.cos(a) - dz * Math.sin(a), dx * Math.sin(a) + dz * Math.cos(a)];
  return shapes.some((s) => {
    const [px, pz] = [x - s.at[0], z - s.at[1]];
    return s.shape === 'cylinder' ? Math.hypot(px, pz) <= s.radius : Math.abs(px) <= s.width / 2 && Math.abs(pz) <= s.length / 2;
  });
}

/** Lowers the top of a box at the side across from `up`. */
function slope(g: BufferGeometry, { low, up }: Extract<CollisionShape, { shape: 'ramp' }>): void {
  const p = g.getAttribute('position');
  const [axis, sign] = [up.endsWith('x') ? 0 : 2, up.startsWith('+') ? 1 : -1];
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0 && p.getComponent(i, axis) * sign < 0) p.setY(i, low);
  g.computeVertexNormals();
}

/** The shapes as a part of the collision world, at the height that `base` gives now (undefined: there is no ground yet, so nothing to stand on or to hit). */
export class LandmarkSolid implements CollisionWorld {
  private readonly collider: Collider;
  private readonly base: () => number | undefined;
  private readonly low = new Vector3();
  private readonly high = new Vector3();

  constructor(geometry: BufferGeometry, base: () => number | undefined) {
    this.collider = new Collider([geometry]);
    this.base = base;
  }

  groundAt(x: number, z: number, fromY: number, depth: number, normal?: Vector3): number | undefined {
    const y = this.base();
    const g = y === undefined ? undefined : this.collider.groundAt(x, z, fromY - y, depth, normal);
    return g === undefined ? undefined : g + y!;
  }

  blocks(from: Vector3, to: Vector3): boolean {
    const y = this.base();
    if (y === undefined) return false;
    this.low.copy(from).y -= y;
    this.high.copy(to).y -= y;
    return this.collider.blocks(this.low, this.high);
  }

  pushOut(bottom: Vector3, top: Vector3, radius: number, includeVertical = false): { x: number; z: number } | undefined {
    const y = this.base();
    if (y === undefined) return undefined;
    this.low.copy(bottom).y -= y;
    this.high.copy(top).y -= y;
    return this.collider.pushOut(this.low, this.high, radius, includeVertical);
  }
}
