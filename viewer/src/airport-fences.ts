/**
 * Where the fence of an airport stops somebody (tools/map/README.md "Airports"): along its line in the map, on the ground
 * as it is there. It is thin, so it pushes back to the side where the vehicle is. Like the walls beside the roads
 * (walls.ts) it follows the setting of the guardrails in a free drive and stands in every race. What one sees of it is
 * drawn by mapped-airports.ts.
 */
import type { Vector3 } from 'three';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { sweptPush, type Push } from './bridge.ts';
import type { CollisionWorld } from './collider.ts';

/** The side of a square of the index, m. */
const CELL = 16;
/** Wheels this much below its top still touch it, m, and it lets through what is this far below the ground: a tunnel. */
const STEP = 0.3;
const UNDER = 1.5;

interface Piece {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  height: number;
}

const cellKey = (i: number, j: number): string => `${i} ${j}`;
const cellOf = (v: number): number => Math.floor(v / CELL);

export class AirportFences implements CollisionWorld {
  private readonly tiles = new Map<string, ReadonlyMap<string, readonly Piece[]>>();
  private readonly ground: (x: number, z: number) => number | undefined;
  /** It stops a vehicle. */
  solid = true;

  constructor(ground: (x: number, z: number) => number | undefined) {
    this.ground = ground;
  }

  addTile(id: string, objects: readonly MapObject[]): void {
    this.tiles.delete(id);
    const cells = new Map<string, Piece[]>();
    for (const { kind, x, z, height = 0, paths = [] } of objects) {
      if (kind !== 'airport-fence') continue;
      for (const p of paths)
        for (let i = 0; i + 3 < p.length; i += 2) {
          const piece: Piece = { ax: x + p[i]!, az: z + p[i + 1]!, bx: x + p[i + 2]!, bz: z + p[i + 3]!, height };
          for (let cx = cellOf(Math.min(piece.ax, piece.bx)); cx <= cellOf(Math.max(piece.ax, piece.bx)); cx++)
            for (let cz = cellOf(Math.min(piece.az, piece.bz)); cz <= cellOf(Math.max(piece.az, piece.bz)); cz++) {
              const cell = cells.get(cellKey(cx, cz));
              if (cell) cell.push(piece);
              else cells.set(cellKey(cx, cz), [piece]);
            }
        }
    }
    if (cells.size) this.tiles.set(id, cells);
  }

  removeTile(id: string): void {
    this.tiles.delete(id);
  }

  /** The largest push on a circle whose lowest point is at `y`. */
  private pushAt(x: number, y: number, z: number, radius: number): Push | undefined {
    let best: Push | undefined;
    let most = 0;
    for (const cells of this.tiles.values())
      for (let cx = cellOf(x - radius); cx <= cellOf(x + radius); cx++)
        for (let cz = cellOf(z - radius); cz <= cellOf(z + radius); cz++)
          for (const { ax, az, bx, bz, height } of cells.get(cellKey(cx, cz)) ?? []) {
            const [dx, dz] = [bx - ax, bz - az];
            const long = dx * dx + dz * dz;
            const t = long ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / long)) : 0;
            const [fx, fz] = [ax + dx * t, az + dz * t];
            const d = Math.hypot(x - fx, z - fz);
            const by = radius - d;
            // (exactly on the line there is no side)
            if (by <= most || d < 1e-6) continue;
            const foot = this.ground(fx, fz);
            if (foot === undefined || y > foot + height - STEP || y < foot - UNDER) continue;
            most = by;
            best = { x: ((x - fx) / d) * by, z: ((z - fz) / d) * by };
          }
    return best;
  }

  /** For a vehicle that has moved by (dx, dz) to (x, z), as `WallBarriers.push`. */
  push(x: number, y: number, z: number, radius: number, dx = 0, dz = 0): Push | undefined {
    if (!this.solid || !this.tiles.size) return undefined;
    return sweptPush((px, pz) => this.pushAt(px, y, pz, radius), x, z, radius, dx, dz);
  }

  // ---- for somebody on foot it is always there

  groundAt(): undefined {
    return undefined;
  }

  pushOut(bottom: Vector3, top: Vector3, radius: number): Push | undefined {
    return this.tiles.size ? this.pushAt((bottom.x + top.x) / 2, Math.min(bottom.y, top.y) - radius, (bottom.z + top.z) / 2, radius) : undefined;
  }
}
