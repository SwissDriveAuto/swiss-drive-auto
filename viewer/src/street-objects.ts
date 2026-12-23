/**
 * The mapped street objects of a world package (the layer `objects`,
 * tools/map/README.md "Street objects") that are loaded, by kind and place
 * (pure, no DOM). It says what is mapped where, and with it where nothing may
 * be guessed; how a kind is drawn, stops a vehicle or shines is street-life.ts.
 *
 * All kinds are kept, also those that nothing draws yet: a new kind is drawn
 * by who asks `near` for it (traffic lights, benches and the like:
 * street-furniture.ts).
 *
 * **Mapped or guessed.** Both rules look at the place only, not at tiles that
 * happen to be loaded or at how a road is cut into lines, so there are no gaps
 * and no doubles at the edges of tiles and blocks:
 *
 * - **Not known yet** (`expect`, `awaits`): nothing is guessed where a tile that
 *   the package names and that is not loaded yet could still say otherwise.
 * - **Crossings** (`guessesCrossing`): none is guessed in a road tile with a
 *   mapped one, painted or not, nor within `CROSSING_CLEAR` m of one.
 * - **Lamps** (`guessesLamp`): none is guessed within `LAMP_CLEAR` m of a mapped
 *   one, whatever that one lights, nor within `LAMP_STRETCH` m along the street
 *   of one that lights this street. So a gap in a row of mapped lamps stays a
 *   gap, a street that crosses it or runs beside it keeps its own guessed ones,
 *   and where the mapped row ends the guessed one goes on after a while. Nor is
 *   one guessed where something else stands (`occupied`).
 * - **Parked cars** (`guessesCar`): none is guessed beside a street whose
 *   parking is mapped, as no more is mapped there than there is, nor near a
 *   mapped place for a car.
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
/** The middle of a drawn street lies this near to its road in OpenStreetMap, m, and runs the same way up to this cosine. */
const SAME_STREET = { aside: 6, along: Math.cos((25 * Math.PI) / 180) };
/** The pieces of streets with mapped parking are at most this long, m (tools/map/world/parking.ts). */
const STREET_PIECE = 40;
/** No car is guessed this near to a mapped place for one, m. */
const SPACE_CLEAR = 7;
/** A post stands this far from the middle of a mapped place for a car at least: along the car and beside it, m. */
const SPACE_POST = [2.4, 1.2] as const;
const CELL = 64;
/** The cells that the tiles are looked up by, m. */
const TILE_CELL = 500;

/** The objects of a file; undefined when it is not a file this version can read. */
export function readStreetObjects(bytes: ArrayBuffer): MapObject[] | undefined {
  let f: Partial<ObjectsFile> | null = null;
  try {
    f = JSON.parse(new TextDecoder().decode(bytes)) as Partial<ObjectsFile> | null;
  } catch {
    return undefined;
  }
  if (!f || !isFormat(f.format, OBJECTS_FORMAT) || f.version !== OBJECTS_VERSION || !Array.isArray(f.objects)) return undefined;
  return f.objects.filter((o) => typeof o?.kind === 'string' && Number.isFinite(o.x) && Number.isFinite(o.z) && (o.heading === undefined || Number.isFinite(o.heading)));
}

/** The unit vector (x, z) of an object's heading. */
export const facing = (heading: number): [number, number] => [Math.sin(heading), -Math.cos(heading)];

/** How much room the things that a guessed lamp would stand in need around their place, m; a bus stop with a shelter or a bench more, wherever beside it they stand. */
const ROOM: readonly (readonly [ObjectKind, number])[] = [['traffic-light', 1], ['bench', 1.8], ['fountain', 1.8], ['bus-stop', 1.5]];
const SHELTER_ROOM = 4;
const STOP_BENCH_ROOM = 3;

export class StreetObjects {
  private readonly tiles = new Map<string, { box: Extent; objects: readonly MapObject[]; crossings: boolean }>();
  /** By kind and cell. */
  private readonly grid = new Map<string, MapObject[]>();
  /** The tiles that the package has, by cell. */
  private expected = new Map<string, { id: string; box: Extent }[]>();

  /** The tiles that the package has, all of them, loaded or not. */
  expect(tiles: readonly { id: string; box: Extent }[]): void {
    this.expected = new Map();
    for (const { id, box: b } of tiles)
      for (let cx = Math.floor(b.minX / TILE_CELL); cx <= Math.floor(b.maxX / TILE_CELL); cx++)
        for (let cz = Math.floor(b.minZ / TILE_CELL); cz <= Math.floor(b.maxZ / TILE_CELL); cz++) {
          const list = this.expected.get(`${cx},${cz}`);
          if (list) list.push({ id, box: b });
          else this.expected.set(`${cx},${cz}`, [{ id, box: b }]);
        }
  }

  /** Whether a tile within `r` m of (x, z) is not loaded yet. */
  awaits(x: number, z: number, r: number): boolean {
    if (!this.expected.size) return false;
    for (let cx = Math.floor((x - r) / TILE_CELL); cx <= Math.floor((x + r) / TILE_CELL); cx++)
      for (let cz = Math.floor((z - r) / TILE_CELL); cz <= Math.floor((z + r) / TILE_CELL); cz++)
        for (const { id, box: b } of this.expected.get(`${cx},${cz}`) ?? [])
          if (!this.tiles.has(id) && Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minZ - z, 0, z - b.maxZ)) < r) return true;
    return false;
  }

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
    if (this.awaits(x, z, CROSSING_CLEAR)) return false;
    for (const { box: b, crossings } of this.tiles.values()) if (crossings && x >= b.minX && x < b.maxX && z >= b.minZ && z < b.maxZ) return false;
    return !this.near('crossing', x, z, CROSSING_CLEAR).some((o) => Math.hypot(o.x - x, o.z - z) < CROSSING_CLEAR);
  }

  /** Whether a lamp may be guessed beside the street whose middle is at (x, z), which runs along the unit vector (ux, uz) and is `half` m wide on each side. */
  guessesLamp(x: number, z: number, ux: number, uz: number, half: number): boolean {
    if (this.awaits(x, z, LAMP_STRETCH)) return false;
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

  /** Whether a parked car may be guessed at (x, z), beside the street whose middle is at (mx, mz) and which runs along the unit vector (ux, uz). */
  guessesCar(x: number, z: number, mx: number, mz: number, ux: number, uz: number): boolean {
    if (this.awaits(mx, mz, STREET_PIECE / 2 + SAME_STREET.aside)) return false;
    if (this.near('parking-space', x, z, SPACE_CLEAR).some((o) => Math.hypot(o.x - x, o.z - z) < SPACE_CLEAR)) return false;
    return !this.near('parking-street', mx, mz, STREET_PIECE / 2 + SAME_STREET.aside).some((o) => {
      const [hx, hz] = facing(o.heading ?? 0);
      const [dx, dz] = [mx - o.x, mz - o.z];
      // (a little longer than it is: a bend has no gap)
      return Math.abs(hx * ux + hz * uz) >= SAME_STREET.along && Math.abs(dx * hz - dz * hx) <= SAME_STREET.aside && Math.abs(dx * hx + dz * hz) <= (o.length ?? 0) / 2 + 3;
    });
  }

  /** Whether a mapped traffic light, bench, fountain, bus stop or parking space is at (x, z), or so close that nothing guessed may stand there. */
  occupied(x: number, z: number): boolean {
    const inSpace = this.near('parking-space', x, z, SPACE_POST[0]).some((o) => {
      const [hx, hz] = facing(o.heading ?? 0);
      return Math.abs((x - o.x) * hx + (z - o.z) * hz) < SPACE_POST[0] && Math.abs((x - o.x) * hz - (z - o.z) * hx) < SPACE_POST[1];
    });
    return inSpace || ROOM.some(([kind, room]) => this.near(kind, x, z, SHELTER_ROOM).some((o) => Math.hypot(o.x - x, o.z - z) < (o.shelter ? SHELTER_ROOM : o.bench ? STOP_BENCH_ROOM : room)));
  }
}
