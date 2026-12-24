/**
 * The airports of the map tiles that are loaded (tools/map/README.md "Airports"): what is to be drawn of them
 * (mapped-airports.ts), and where a car drives on their paved ground as on a road. Like the roads it comes with the
 * files of the map, never with a graphics setting, so it is the same for everybody.
 */
import { isAirport, type MapObject } from '../../tools/map/world/objects-format.ts';

/** The side of the squares in which the paving is looked up, m. */
const CELL = 250;
const cellKey = (x: number, z: number): string => `${Math.floor(x / CELL)} ${Math.floor(z / CELL)}`;

interface Paving {
  x: number;
  z: number;
  rings: readonly (readonly number[])[];
  box: readonly [minX: number, minZ: number, maxX: number, maxZ: number];
}

function pavingOf({ x, z, paths }: MapObject): Paving | undefined {
  if (!paths?.length) return undefined;
  const [xs, zs] = [0, 1].map((k) => paths.flatMap((p) => p.filter((_, i) => i % 2 === k)));
  return { x, z, rings: paths, box: [Math.min(...xs!), Math.min(...zs!), Math.max(...xs!), Math.max(...zs!)] };
}

/** Whether a place is on the paving: in an odd number of its rings. */
function isOn({ x, z, rings, box }: Paving, wx: number, wz: number): boolean {
  const [px, pz] = [wx - x, wz - z];
  if (px < box[0] || pz < box[1] || px > box[2] || pz > box[3]) return false;
  let inside = false;
  for (const r of rings)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
      if (r[i + 1]! > pz !== r[j + 1]! > pz && px < ((r[j]! - r[i]!) * (pz - r[i + 1]!)) / (r[j + 1]! - r[i + 1]!) + r[i]!) inside = !inside;
  return inside;
}

export class AirportGround {
  /** What is to be drawn; a runway is there once for each tile that it reaches into. */
  objects: readonly MapObject[] = [];
  /** Grows when they change. */
  version = 0;
  private readonly tiles = new Map<string, { objects: readonly MapObject[]; paving: ReadonlyMap<Paving, readonly string[]> }>();
  private readonly cells = new Map<string, Set<Paving>>();

  addTile(id: string, all: readonly MapObject[]): void {
    this.removeTile(id);
    const list = all.filter((o) => isAirport(o.kind));
    if (!list.length) return;
    const paving = new Map<Paving, string[]>();
    for (const o of list) {
      const p = o.kind === 'paving' ? pavingOf(o) : undefined;
      if (!p) continue;
      const keys: string[] = [];
      for (let x = Math.floor((p.x + p.box[0]) / CELL); x <= Math.floor((p.x + p.box[2]) / CELL); x++) for (let z = Math.floor((p.z + p.box[1]) / CELL); z <= Math.floor((p.z + p.box[3]) / CELL); z++) keys.push(`${x} ${z}`);
      for (const k of keys) this.cells.set(k, (this.cells.get(k) ?? new Set()).add(p));
      paving.set(p, keys);
    }
    this.tiles.set(id, { objects: list.filter((o) => o.kind !== 'paving'), paving });
    this.changed();
  }

  removeTile(id: string): void {
    const tile = this.tiles.get(id);
    if (!tile) return;
    this.tiles.delete(id);
    for (const [p, keys] of tile.paving)
      for (const k of keys) {
        const cell = this.cells.get(k)!;
        cell.delete(p);
        if (!cell.size) this.cells.delete(k);
      }
    this.changed();
  }

  private changed(): void {
    this.objects = [...this.tiles.values()].flatMap((t) => t.objects);
    this.version++;
  }

  /** Whether (x, z) is on the paved ground of an airport. */
  pavedAt(x: number, z: number): boolean {
    for (const p of this.cells.get(cellKey(x, z)) ?? []) if (isOn(p, x, z)) return true;
    return false;
  }
}
