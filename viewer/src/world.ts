/**
 * Collision for a large scene: one part per chunk (and one for the house),
 * each with its own bounding box. A part's BVH is built the first time a
 * query reaches its box, so flying over the village costs nothing and
 * walking builds only the chunks one walks on.
 */
import type { Vector3 } from 'three';
import type { CollisionWorld } from './collider.ts';

export interface Box {
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
}

export interface WorldPart {
  name: string;
  box: Box;
  /** Builds the part's collision geometry on first use. */
  make: () => CollisionWorld;
}

interface Slot extends WorldPart {
  world?: CollisionWorld;
}

export class CompositeWorld implements CollisionWorld {
  private readonly parts: Slot[] = [];

  add(part: WorldPart): void {
    this.parts.push({ ...part });
  }

  /** Names of the parts whose collision geometry has been built. */
  get built(): string[] {
    return this.parts.filter((p) => p.world).map((p) => p.name);
  }

  /** A view of the parts whose name passes `keep` (e.g. only the buildings), sharing their built geometry with this world. */
  subset(keep: (name: string) => boolean): CollisionWorld {
    const view = new CompositeWorld();
    for (const p of this.parts) if (keep(p.name)) view.parts.push({ name: p.name, box: p.box, make: () => this.worldOf(p) });
    return view;
  }

  private worldOf(p: Slot): CollisionWorld {
    p.world ??= p.make();
    return p.world;
  }

  groundAt(x: number, z: number, fromY: number, depth: number): number | undefined {
    let best: number | undefined;
    for (const p of this.parts) {
      const b = p.box;
      if (x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z || fromY < b.min.y || fromY - depth > b.max.y) continue;
      const g = this.worldOf(p).groundAt(x, z, fromY, depth);
      if (g !== undefined && (best === undefined || g > best)) best = g;
    }
    return best;
  }

  pushOut(bottom: Vector3, top: Vector3, radius: number, includeVertical = false): { x: number; z: number } | undefined {
    let px = 0;
    let pz = 0;
    let touched = false;
    for (const p of this.parts) {
      const b = p.box;
      if (
        Math.max(bottom.x, top.x) + radius < b.min.x ||
        Math.min(bottom.x, top.x) - radius > b.max.x ||
        Math.max(bottom.z, top.z) + radius < b.min.z ||
        Math.min(bottom.z, top.z) - radius > b.max.z ||
        Math.max(bottom.y, top.y) + radius < b.min.y ||
        Math.min(bottom.y, top.y) - radius > b.max.y
      )
        continue;
      const push = this.worldOf(p).pushOut(bottom, top, radius, includeVertical);
      if (!push) continue;
      // same rule as within one collider: the largest push per direction wins
      if (Math.abs(push.x) > Math.abs(px)) px = push.x;
      if (Math.abs(push.z) > Math.abs(pz)) pz = push.z;
      touched = true;
    }
    return touched ? { x: px, z: pz } : undefined;
  }
}
