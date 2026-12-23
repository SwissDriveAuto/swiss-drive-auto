/**
 * The mapped street objects of a world package (the layer `objects`,
 * tools/map/README.md "Street objects") that are loaded, by kind and place
 * (pure, no DOM). It says what is mapped where, and with it where nothing may
 * be guessed; how a kind is drawn, stops a vehicle or shines is street-life.ts.
 *
 * All kinds are kept, also those that nothing draws yet: a new kind (traffic
 * lights) is drawn by who asks `near` for it.
 *
 * **Mapped or guessed.** Both rules look at the place only, not at tiles that
 * happen to be loaded or at how a road is cut into lines, so there are no gaps
 * and no doubles at the edges of tiles and blocks:
 *
 * - **Crossings** (`guessesCrossing`): none is guessed in a road tile with a
 *   mapped one, painted or not, nor within `CROSSING_CLEAR` m of one.
 * - **Lamps** (`guessesLamp`): none is guessed within `LAMP_CLEAR` m of a mapped
 *   one, whatever that one lights, nor within `LAMP_STRETCH` m along the street
 *   of one that lights this street. So a gap in a row of mapped lamps stays a
 *   gap, a street that crosses it or runs beside it keeps its own guessed ones,
 *   and where the mapped row ends the guessed one goes on after a while.
 */
import { isFormat } from '../../tools/lib/format-id.ts';
import { OBJECTS_FORMAT, OBJECTS_VERSION, type MapObject, type ObjectKind, type ObjectsFile } from '../../tools/map/world/objects-format.ts';
import type { Extent } from './roadnet.ts';

/** No crossing is guessed this near a mapped one, m, in the tile beside it too. */
export const CROSSING_CLEAR = 30;
/** No lamp is guessed this near a mapped one, m: less than the distance between two lamps. */
export const LAMP_CLEAR = 25;
/** Nor this far along a street from a lamp that lights it, m: two mapped lamps of one row are seldom farther apart than twice this. (Less than what is loaded around a vehicle, `DRIVE_LINES_REACH`.) */
export const LAMP_STRETCH = 50;
/** A lamp stands at most this far beyond the edge of the street it lights, m; farther along the street more, as streets bend. */
const LAMP_ASIDE = 8;
const BEND = 0.15;
/** The light of a lamp hangs across the street it lights, up to this cosine. */
const ACROSS = Math.sin((40 * Math.PI) / 180);
const CELL = 64;

/** The objects of a file; one that cannot be used counts as empty, so the roads of its tile load all the same. */
export function readStreetObjects(bytes: ArrayBuffer): MapObject[] {
  let f: Partial<ObjectsFile> | null = null;
  try {
    f = JSON.parse(new TextDecoder().decode(bytes)) as Partial<ObjectsFile> | null;
  } catch {
    // broken: said below
  }
  if (!f || !isFormat(f.format, OBJECTS_FORMAT) || f.version !== OBJECTS_VERSION || !Array.isArray(f.objects)) {
    console.warn('[world] street objects: not a file this version can read');
    return [];
  }
  return f.objects.filter((o) => typeof o?.kind === 'string' && Number.isFinite(o.x) && Number.isFinite(o.z) && (o.heading === undefined || Number.isFinite(o.heading)));
}

/** The unit vector (x, z) of an object's heading. */
export const facing = (heading: number): [number, number] => [Math.sin(heading), -Math.cos(heading)];

export class StreetObjects {
  private readonly tiles = new Map<string, { box: Extent; objects: readonly MapObject[]; crossings: boolean }>();
  /** By kind and cell. */
  private readonly grid = new Map<string, MapObject[]>();

  addTile(id: string, box: Extent, objects: readonly MapObject[]): void {
    this.removeTile(id);
    this.tiles.set(id, { box, objects, crossings: objects.some((o) => o.kind === ('crossing' satisfies ObjectKind)) });
    for (const o of objects) {
      const key = this.key(o.kind, Math.floor(o.x / CELL), Math.floor(o.z / CELL));
      const list = this.grid.get(key);
      if (list) list.push(o);
      else this.grid.set(key, [o]);
    }
  }

  removeTile(id: string): void {
    const tile = this.tiles.get(id);
    if (!tile) return;
    this.tiles.delete(id);
    for (const o of tile.objects) {
      const key = this.key(o.kind, Math.floor(o.x / CELL), Math.floor(o.z / CELL));
      const list = this.grid.get(key)!;
      list.splice(list.indexOf(o), 1);
      if (!list.length) this.grid.delete(key);
    }
  }

  private key(kind: string, cx: number, cz: number): string {
    return `${kind} ${cx},${cz}`;
  }

  /** The objects of a kind in the square of half side `r` around (x, z). */
  near(kind: ObjectKind, x: number, z: number, r: number): MapObject[] {
    const out: MapObject[] = [];
    if (!this.grid.size) return out;
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++)
      for (let cz = Math.floor((z - r) / CELL); cz <= Math.floor((z + r) / CELL); cz++)
        for (const o of this.grid.get(this.key(kind, cx, cz)) ?? []) if (Math.abs(o.x - x) <= r && Math.abs(o.z - z) <= r) out.push(o);
    return out;
  }

  /** Whether a crossing may be guessed at (x, z). */
  guessesCrossing(x: number, z: number): boolean {
    for (const { box: b, crossings } of this.tiles.values()) if (crossings && x >= b.minX && x < b.maxX && z >= b.minZ && z < b.maxZ) return false;
    return !this.near('crossing', x, z, CROSSING_CLEAR).some((o) => Math.hypot(o.x - x, o.z - z) < CROSSING_CLEAR);
  }

  /** Whether a lamp may be guessed beside the street whose middle is at (x, z), which runs along the unit vector (ux, uz) and is `half` m wide on each side. */
  guessesLamp(x: number, z: number, ux: number, uz: number, half: number): boolean {
    return !this.near('street-lamp', x, z, LAMP_STRETCH).some((o) => {
      const [dx, dz] = [o.x - x, o.z - z];
      const d = Math.hypot(dx, dz);
      if (d < LAMP_CLEAR) return true;
      if (d > LAMP_STRETCH || o.heading === undefined) return false;
      const [hx, hz] = facing(o.heading);
      if (Math.abs(hx * ux + hz * uz) > ACROSS) return false;
      // beside the street, and turned to it unless it may have bent to the lamp's other side
      const aside = dx * uz - dz * ux;
      const bend = half + BEND * Math.abs(dx * ux + dz * uz);
      return Math.abs(aside) <= bend || (Math.abs(aside) <= bend + LAMP_ASIDE && aside * (hx * uz - hz * ux) < 0);
    });
  }
}
