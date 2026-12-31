/**
 * Collision for a large scene: one part per chunk or tile (and one for the
 * house), each with its own bounding box. A part's BVH is built the first
 * time a query reaches its box, so flying over the map costs nothing and
 * walking builds only the parts one walks on. Parts come and go as tiles are
 * loaded and unloaded (`remove`); a `subset` always sees the current parts.
 */
import { Vector3 } from 'three';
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
  private readonly parts: Slot[];
  private readonly keep: ((name: string) => boolean) | undefined;
  private readonly partNormal = new Vector3();

  constructor(parts?: Slot[], keep?: (name: string) => boolean) {
    this.parts = parts ?? [];
    this.keep = keep;
  }

  add(part: WorldPart): void {
    this.parts.push({ ...part });
  }

  /** Removes the parts named `name` (a tile being unloaded); returns how many. */
  remove(name: string): number {
    let n = 0;
    for (let i = this.parts.length - 1; i >= 0; i--)
      if (this.parts[i]!.name === name) {
        this.parts.splice(i, 1);
        n++;
      }
    return n;
  }

  /** Names of the parts whose collision geometry has been built. */
  get built(): string[] {
    return this.list().filter((p) => p.world).map((p) => p.name);
  }

  /** Number of parts. */
  get size(): number {
    return this.list().length;
  }

  /** A live view of the parts whose name passes `keep` (e.g. only the buildings), sharing their parts and built geometry with this world. */
  subset(keep: (name: string) => boolean): CompositeWorld {
    const outer = this.keep;
    return new CompositeWorld(this.parts, outer ? (n) => outer(n) && keep(n) : keep);
  }

  private list(): Slot[] {
    return this.keep ? this.parts.filter((p) => this.keep!(p.name)) : this.parts;
  }

  private worldOf(p: Slot): CollisionWorld {
    p.world ??= p.make();
    return p.world;
  }

  groundAt(x: number, z: number, fromY: number, depth: number, normal?: Vector3): number | undefined {
    let best: number | undefined;
    for (const p of this.parts) {
      const b = p.box;
      if (x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z || fromY < b.min.y || fromY - depth > b.max.y) continue;
      if (this.keep && !this.keep(p.name)) continue;
      const g = this.worldOf(p).groundAt(x, z, fromY, depth, normal && this.partNormal.set(0, 1, 0));
      if (g === undefined || (best !== undefined && g <= best)) continue;
      best = g;
      normal?.copy(this.partNormal);
    }
    return best;
  }

  blocks(from: Vector3, to: Vector3): boolean {
    for (const p of this.parts) {
      const { min, max } = p.box;
      if (Math.max(from.x, to.x) < min.x || Math.min(from.x, to.x) > max.x || Math.max(from.z, to.z) < min.z || Math.min(from.z, to.z) > max.z || Math.max(from.y, to.y) < min.y || Math.min(from.y, to.y) > max.y) continue;
      if (this.keep && !this.keep(p.name)) continue;
      if (this.worldOf(p).blocks?.(from, to)) return true;
    }
    return false;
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
      if (this.keep && !this.keep(p.name)) continue;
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
