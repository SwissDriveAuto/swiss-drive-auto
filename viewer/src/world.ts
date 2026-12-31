/**
 * Collision for a large scene: one part per chunk or tile (and one for the
 * house), each with its own bounding box. A part's BVH is built the first
 * time a query reaches its box, so flying over the map costs nothing and
 * walking builds only the parts one walks on. Parts come and go as tiles are
 * loaded and unloaded (`remove`); a `subset` always sees the current parts.
 *
 * A vehicle asks dozens of times in each frame, always around the same place:
 * the parts near the last few places are kept until parts come or go.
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

/** The parts that a world and its subsets share. `changes` counts what came and went. */
interface Shared {
  parts: Slot[];
  changes: number;
}

/** The parts that meet the square of `NEAR` m to each side of a place. */
interface Around {
  x: number;
  z: number;
  changes: number;
  parts: readonly Slot[];
}

const NEAR = 32;
/** So many places are kept: two players, their cameras, and somebody else. */
const PLACES = 5;

export class CompositeWorld implements CollisionWorld {
  private readonly shared: Shared;
  private readonly keep: ((name: string) => boolean) | undefined;
  private readonly places: Around[] = [];
  private oldest = 0;
  private readonly partNormal = new Vector3();

  constructor(parts: Slot[] | Shared = [], keep?: (name: string) => boolean) {
    this.shared = 'changes' in parts ? parts : { parts, changes: 0 };
    this.keep = keep;
  }

  private get parts(): Slot[] {
    return this.shared.parts;
  }

  add(part: WorldPart): void {
    this.shared.changes++;
    this.parts.push({ ...part });
  }

  /** The parts that a query between these corners (in plan) can meet, of those in this view: at least they, and few others. */
  private around(x0: number, x1: number, z0: number, z1: number): readonly Slot[] {
    const { changes, parts } = this.shared;
    for (let i = 0; i < this.places.length; i++) {
      const a = this.places[i]!;
      if (a.changes === changes && x0 >= a.x - NEAR && x1 <= a.x + NEAR && z0 >= a.z - NEAR && z1 <= a.z + NEAR) return a.parts;
    }
    const [x, z] = [(x0 + x1) / 2, (z0 + z1) / 2];
    // (a long line is asked for once)
    const half = Math.max(NEAR, x1 - x, z1 - z);
    const near = parts.filter((p) => p.box.min.x <= x + half && p.box.max.x >= x - half && p.box.min.z <= z + half && p.box.max.z >= z - half && (!this.keep || this.keep(p.name)));
    if (half === NEAR) {
      this.places[this.oldest] = { x, z, changes, parts: near };
      this.oldest = (this.oldest + 1) % PLACES;
    }
    return near;
  }

  /** Removes the parts named `name` (a tile being unloaded); returns how many. */
  remove(name: string): number {
    let n = 0;
    for (let i = this.parts.length - 1; i >= 0; i--)
      if (this.parts[i]!.name === name) {
        this.parts.splice(i, 1);
        n++;
      }
    if (n) this.shared.changes++;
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
    return new CompositeWorld(this.shared, outer ? (n) => outer(n) && keep(n) : keep);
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
    for (const p of this.around(x, x, z, z)) {
      const b = p.box;
      if (x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z || fromY < b.min.y || fromY - depth > b.max.y) continue;
      const g = this.worldOf(p).groundAt(x, z, fromY, depth, normal && this.partNormal.set(0, 1, 0));
      if (g === undefined || (best !== undefined && g <= best)) continue;
      best = g;
      normal?.copy(this.partNormal);
    }
    return best;
  }

  blocks(from: Vector3, to: Vector3): boolean {
    for (const p of this.around(Math.min(from.x, to.x), Math.max(from.x, to.x), Math.min(from.z, to.z), Math.max(from.z, to.z))) {
      const { min, max } = p.box;
      if (Math.max(from.x, to.x) < min.x || Math.min(from.x, to.x) > max.x || Math.max(from.z, to.z) < min.z || Math.min(from.z, to.z) > max.z || Math.max(from.y, to.y) < min.y || Math.min(from.y, to.y) > max.y) continue;
      if (this.worldOf(p).blocks?.(from, to)) return true;
    }
    return false;
  }

  pushOut(bottom: Vector3, top: Vector3, radius: number, includeVertical = false): { x: number; z: number } | undefined {
    let px = 0;
    let pz = 0;
    let touched = false;
    const [x0, x1] = [Math.min(bottom.x, top.x) - radius, Math.max(bottom.x, top.x) + radius];
    const [y0, y1] = [Math.min(bottom.y, top.y) - radius, Math.max(bottom.y, top.y) + radius];
    const [z0, z1] = [Math.min(bottom.z, top.z) - radius, Math.max(bottom.z, top.z) + radius];
    const near = this.around(x0, x1, z0, z1);
    for (let i = 0; i < near.length; i++) {
      const p = near[i]!;
      const b = p.box;
      if (x1 < b.min.x || x0 > b.max.x || z1 < b.min.z || z0 > b.max.z || y1 < b.min.y || y0 > b.max.y) continue;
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
