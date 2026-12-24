/**
 * Where the walls beside the roads (tools/map/README.md, "Walls") and the
 * guardrails and other barriers in the same files stop somebody: read from the upright sides of their meshes, so what stops is
 * what one sees. A vehicle is pushed off along the ground and slides along,
 * as on the guardrails of a bridge (bridge.ts); so is somebody on foot. An
 * end or a corner of a wall is round.
 */
import type { Object3D, Mesh, Vector3 } from 'three';
import { WALL_KINDS, type WallExtras, type WallKind } from '../../tools/map/world/walls-format.ts';
import { sweptPush, type Push } from './bridge.ts';
import type { CollisionWorld } from './collider.ts';

/** The side of a square of the index, m. */
const CELL = 8;
/** What rises no more than this over the wheels or the feet, m, is driven or stepped over: the top of a retaining wall, seen from above. */
const STEP = 0.3;
/** A foot this far above the wheels lets the vehicle through under the wall, m. */
const UNDER = 1.5;
/** What is this far behind a face, m, has come from the other side: that side pushes it back. */
const BEHIND = 0.12;
/** The floats of a face: a, b (x, z), the heights of its foot at a and b, and of its top at a and b. */
const STRIDE = 8;

interface WallTile {
  kind: WallKind;
  faces: Float32Array;
  /** By square, the first floats of the faces that reach it. */
  cells: Map<number, number[]>;
}

const cellKey = (x: number, z: number): number => (x + 32768) * 65536 + (z + 32768);

/** The kind of a node of a wall file, or undefined for one that this version does not know. */
export function wallExtras(o: Object3D): WallExtras | undefined {
  const e = o.userData as Partial<WallExtras>;
  return e.kind === 'walls' && WALL_KINDS.includes(e.walls!) && Number.isInteger(e.sides) ? (e as WallExtras) : undefined;
}

/** Whether a kind is drawn as a barrier (barrier-material.ts), not as a wall. */
export const isBarrier = (kind: WallKind): boolean => kind === 'barrier' || kind === 'island-barrier';

/** The upright faces of a mesh, in the frame of its positions. */
function readFaces(position: ArrayLike<number>, index: ArrayLike<number>, sides: number): Float32Array {
  const n = Math.min(sides, Math.floor(index.length / 6));
  const out = new Float32Array(n * STRIDE);
  for (let i = 0; i < n; i++) {
    // a, b at the foot; c, d on the top over b and a
    const [a, b, c, d] = [index[i * 6]! * 3, index[i * 6 + 1]! * 3, index[i * 6 + 2]! * 3, index[i * 6 + 5]! * 3];
    out.set([position[a]!, position[a + 2]!, position[b]!, position[b + 2]!, position[a + 1]!, position[b + 1]!, position[d + 1]!, position[c + 1]!], i * STRIDE);
  }
  return out;
}

export class WallBarriers implements CollisionWorld {
  private readonly tiles = new Map<string, WallTile[]>();
  /** Whether the walls of a kind stop a vehicle, and whether they are there at all (obstacles.ts). */
  private readonly solid: Record<WallKind, boolean> = { wall: true, island: true, barrier: true, 'island-barrier': true };
  private readonly shown: Record<WallKind, boolean> = { wall: true, island: true, barrier: true, 'island-barrier': true };

  setRule(kind: WallKind, rule: { share: number; solid: boolean }): void {
    this.shown[kind] = rule.share > 0;
    this.solid[kind] = rule.solid && rule.share > 0;
  }

  isShown(kind: WallKind): boolean {
    return this.shown[kind];
  }

  /** Adds the walls of a loaded tile. */
  addTile(id: string, meshes: Iterable<{ extras: WallExtras; mesh: Mesh }>): void {
    const list: WallTile[] = [];
    for (const { extras, mesh } of meshes) {
      const { index } = mesh.geometry;
      if (!index) continue;
      const faces = readFaces(mesh.geometry.getAttribute('position').array, index.array, extras.sides);
      const cells = new Map<number, number[]>();
      for (let i = 0; i < faces.length; i += STRIDE) {
        const [ax, az, bx, bz] = [faces[i]!, faces[i + 1]!, faces[i + 2]!, faces[i + 3]!];
        for (let x = Math.floor(Math.min(ax, bx) / CELL); x <= Math.floor(Math.max(ax, bx) / CELL); x++)
          for (let z = Math.floor(Math.min(az, bz) / CELL); z <= Math.floor(Math.max(az, bz) / CELL); z++) {
            const k = cellKey(x, z);
            const c = cells.get(k);
            if (c) c.push(i);
            else cells.set(k, [i]);
          }
      }
      list.push({ kind: extras.walls, faces, cells });
    }
    this.tiles.set(id, list);
  }

  removeTile(id: string): void {
    this.tiles.delete(id);
  }

  /** The push for a circle on the ground with its lowest point at `y`: the largest of the faces it touches. */
  private pushAt(x: number, y: number, z: number, radius: number, of: Readonly<Record<WallKind, boolean>>): Push | undefined {
    let best: Push | undefined;
    let most = 0;
    const [x0, x1, z0, z1] = [Math.floor((x - radius) / CELL), Math.floor((x + radius) / CELL), Math.floor((z - radius) / CELL), Math.floor((z + radius) / CELL)];
    for (const list of this.tiles.values())
      for (const t of list) {
        if (!of[t.kind]) continue;
        const f = t.faces;
        for (let cx = x0; cx <= x1; cx++)
          for (let cz = z0; cz <= z1; cz++)
            for (const i of t.cells.get(cellKey(cx, cz)) ?? []) {
              const [dx, dz] = [f[i + 2]! - f[i]!, f[i + 3]! - f[i + 1]!];
              const l = Math.hypot(dx, dz);
              if (l < 1e-6) continue;
              const [px, pz] = [x - f[i]!, z - f[i + 1]!];
              const along = (px * dx + pz * dz) / l;
              const s = Math.max(0, Math.min(1, along / l));
              if (y > f[i + 6]! + (f[i + 7]! - f[i + 6]!) * s - STEP || y + UNDER < f[i + 4]! + (f[i + 5]! - f[i + 4]!) * s) continue;
              // out of the wall: to the right of a → b, with z to the south
              const [nx, nz] = [-dz / l, dx / l];
              const off = px * nx + pz * nz;
              if (off >= radius || off < -BEHIND) continue;
              let push: Push;
              if (along >= 0 && along <= l) push = { x: nx * (radius - off), z: nz * (radius - off) };
              else {
                // beyond an end: round
                const [ex, ez] = along < 0 ? [px, pz] : [px - dx, pz - dz];
                const d = Math.hypot(ex, ez);
                if (d >= radius || d < 1e-6) continue;
                push = { x: ex * (radius / d - 1), z: ez * (radius / d - 1) };
              }
              const by = Math.hypot(push.x, push.z);
              if (by > most) [best, most] = [push, by];
            }
      }
    return best;
  }

  /** For a vehicle that has moved by (dx, dz) to (x, z): as `RoadNetwork.railPush`. */
  push(x: number, y: number, z: number, radius: number, dx = 0, dz = 0): Push | undefined {
    if (!this.tiles.size) return undefined;
    return sweptPush((px, pz) => this.pushAt(px, y, pz, radius, this.solid), x, z, radius, dx, dz);
  }

  // ---- for somebody on foot: every wall that is there

  groundAt(): undefined {
    return undefined;
  }

  pushOut(bottom: Vector3, top: Vector3, radius: number): Push | undefined {
    return this.pushAt((bottom.x + top.x) / 2, Math.min(bottom.y, top.y) - radius, (bottom.z + top.z) / 2, radius, this.shown);
  }
}
