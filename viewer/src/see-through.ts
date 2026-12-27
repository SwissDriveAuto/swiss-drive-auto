/** The vehicle of another person that is in the same place: they pass through each other, and the other one is drawn half see-through. */
import type { Color, Material, Mesh, Object3D } from 'three';

/** Length and width of what counts as the same place, m. */
const LENGTH = 4.4;
const WIDTH = 1.9;
const HEIGHT = 1.6;
const OPACITY = 0.4;

interface Placed {
  position: { x: number; y: number; z: number };
  yaw: number;
}

/** Whether two vehicles are in the same place, at least in part. */
export function overlap(a: Placed, b: Placed): boolean {
  if (Math.abs(a.position.y - b.position.y) > HEIGHT) return false;
  const [dx, dz] = [b.position.x - a.position.x, b.position.z - a.position.z];
  // two boxes on the ground: apart when they are so along a side of one of them
  for (const { yaw } of [a, b])
    for (const [ux, uz] of [[-Math.sin(yaw), -Math.cos(yaw)], [Math.cos(yaw), -Math.sin(yaw)]] as const) {
      const reach = (v: Placed) => (Math.abs(Math.sin(v.yaw) * ux + Math.cos(v.yaw) * uz) * LENGTH + Math.abs(Math.cos(v.yaw) * ux - Math.sin(v.yaw) * uz) * WIDTH) / 2;
      if (Math.abs(dx * ux + dz * uz) >= reach(a) + reach(b)) return false;
    }
  return true;
}

type Lit = Material & { color?: Color; emissive?: Color; emissiveIntensity?: number };

/** Draws the models of one person half see-through, for one picture at a time. */
export class SeeThrough {
  /** The see-through copy of each material. */
  private readonly copies = new Map<Material, Material>();
  private readonly changed: { mesh: Mesh; own: Material | Material[] }[] = [];

  show(root: Object3D): void {
    root.traverseVisible((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      this.changed.push({ mesh, own: mesh.material });
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => this.copy(m)) : this.copy(mesh.material);
    });
  }

  /** The models are as before. */
  restore(): void {
    for (const { mesh, own } of this.changed) mesh.material = own;
    this.changed.length = 0;
  }

  private copy(of: Lit): Material {
    let c = this.copies.get(of) as Lit | undefined;
    if (!c) {
      c = of.clone();
      // (`clone` leaves out what the light adds: lighting.ts)
      c.onBeforeCompile = of.onBeforeCompile;
      c.customProgramCacheKey = of.customProgramCacheKey;
      c.transparent = true;
      c.opacity = of.opacity * OPACITY;
      this.copies.set(of, c);
    }
    // the lamps change while driving
    if (of.color) c.color?.copy(of.color);
    if (of.emissive) c.emissive?.copy(of.emissive);
    if (of.emissiveIntensity !== undefined) c.emissiveIntensity = of.emissiveIntensity;
    return c;
  }

  dispose(): void {
    this.restore();
    for (const c of this.copies.values()) c.dispose();
    this.copies.clear();
  }
}
