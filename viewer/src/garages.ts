/**
 * The underground garages of a map (garage.ts), while the game runs: the map itself is not changed.
 *
 * - **The hole:** the terrain's materials discard what lies in the openings of the garage nearest to the camera (a free
 *   outline, tested as edges). Each camera has its own, so two people on a split screen each see their hole (`aim`).
 *   The terrain does not collide there either, for all garages.
 * - **The rooms:** one mesh for each garage near a camera, built from the ground as it is there now, and again when finer
 *   terrain has come. Its floors carry and its walls stop people and vehicles.
 * - **Which ground:** a garage lies under the terrain, so a place has several floors. The highest one that the wheels or the
 *   feet can reach from where they are counts.
 *
 * - **Coming and going:** the garages of objects (`want`) open and close while the game runs. None opens under somebody who
 *   stands where its hole will be, and none closes around somebody: it waits until they are gone.
 */
import { DoubleSide, Group, Ray, Vector3, Vector4, type Material, type MeshBasicMaterial, type Mesh } from 'three';
import type { OpeningBox } from '../../tools/map/tunnels.ts';
import type { Vec2 } from '../../tools/house/types.ts';
import { Collider, type CollisionWorld } from './collider.ts';
import { nearestEye, type Eye } from './eyes.ts';
import { frameOf, hasLevelWay, insideRings, MAX_EDGES, MAX_WALLS, openingsOf, outlinesOf, ringOf, ROOF, type Garage } from './garage.ts';
import { garageGeometry, garageMaterial, garageMesh, type GarageGeometry } from './garage-mesh.ts';
import { goneWalls, type GoneWalls } from './gone-walls.ts';
import type { NightUniforms } from './headlights.ts';
import type { PhotoUniforms } from './photo-surfaces.ts';
import type { WorldPart } from './world.ts';
import { still } from './still.ts';

/** The ground is open and the rooms are drawn this near to a camera, m. */
export const GARAGE_RADIUS = 700;
/** The ground around the openings is looked at again after so many updates; a change of more than this builds the garage again, m. */
const LOOK_AGAIN = 60;
const MOVED = 0.015;
/** Wheels climb onto what is at most this much higher, m. */
const REACH = 1;
/** The middle of a vehicle's body over its wheels, m: it meets the low walls, and passes under what a car passes under. */
const BODY = 1.2;
/** So far below the ground, m, there is no garage, also where a hill stands over its way in. */
const DEEPER_THAN_GARAGES = 60;
/** So far who flies stays from the walls, m. */
const FLY_ROOM = 0.3;
/** Something this far under the ground is below it, m. */
const BELOW = 1.2;
/** In an opening, something is in the garage from this depth, m. */
const IN_HOLE = 0.3;
/** An opening comes or goes only when nobody is on it, up to this far beside it (a car is long) and over it, m. */
const NEAR_HOLE = 3;
const OVER_HOLE = 3;
/** A vehicle at the start of a race waits at most this long for one garage, ms: the ground at its openings may never load. */
const START_WAIT_MS = 10_000;
/** Halls that a shader tests, for one garage with a level way in, and how far below a floor they count, m. */
const MAX_HALLS = 4;
const UNDER_FLOOR = 0.3;
/** A height below every map. */
const NOWHERE = -1e5;
/** A camera stays this far under a ceiling, m. */
export const UNDER_CEILING = 0.35;
/** A camera that comes to the door of a level way goes down under its ceiling over this last way, m. */
const BEFORE_DOOR = 1;
/** Nothing grows this near to an opening, m. */
const ROOTS = 1.5;

interface Built {
  geometry: GarageGeometry;
  mesh: Mesh;
  floors: Collider;
  walls: Collider;
  /** The ground at the edges of the openings when it was built. */
  ground: number[];
}

/** A garage that comes with an object. */
export interface ObjectsGarage {
  /** Of the object. */
  id: string;
  /** `garageKey`: one with the same key is the same garage and stays open. */
  key: string;
  garage: Garage;
}

interface Door {
  x: number;
  z: number;
  ux: number;
  uz: number;
  /** Of the way in front of it, and half of its width, m. */
  length: number;
  half: number;
  /** The outline of its hall, and the heights of the floor and of the ceiling. */
  hall: Vec2[];
  low: number;
  ceiling: number;
}

interface Slot {
  /** Of a garage that comes with an object. */
  key?: string;
  garage: Garage;
  /** Its middle and how far it reaches, world x/z. */
  x: number;
  z: number;
  box: { minX: number; maxX: number; minZ: number; maxZ: number; minY: number };
  /** The openings in world x/z, and the box around them. */
  openings: Vec2[][];
  /** Where the ground is looked at again: when it changes there, the rooms are built again. */
  edge: Vec2[];
  hole: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Of a garage with a level way in: its halls in world x/z, with the heights of the floor and of the roof. The ground of the map can be lower than that roof. */
  halls: { ring: Vec2[]; outline: number; box: Area; low: number; roof: number }[];
  /** The doors of its level ways, at the edge of a hall, world x/z: (ux, uz) goes out to the street. */
  doors: Door[];
  material: MeshBasicMaterial;
  built?: Built;
  /** How long a vehicle at the start of a race has waited for it so far, and when it was last asked for, ms. */
  waited?: { ms: number; at: number };
  age: number;
}

/** The chase camera is at the door of a level way, or in the hall behind it, and its vehicle in that way or already out of it: how high the camera may be. */
export interface AtDoor {
  readonly door: Door;
  /** The garage of the door: another one can be close to it. */
  readonly slot: Slot;
  readonly highest: number;
}
/** Where the chase camera of a vehicle is: in a hall with it, at a door, or elsewhere. */
export type CameraPlace = 'hall' | AtDoor | undefined;

/** What a vehicle and its camera need to know of what is below the ground. */
export interface Underground {
  /** The ground for wheels near height `y`, where `top` is the ground without garages. */
  groundAt(x: number, z: number, y: number, top: number | undefined): number | undefined;
  /** The ceiling over something at height y in a garage. */
  ceilingAt(x: number, z: number, y: number): number | undefined;
  /** Whether something at height y is in a garage, below the ground. */
  holds(x: number, y: number, z: number): boolean;
  /** The push out of a wall for a body circle with its wheels at height `y`. */
  push(x: number, y: number, z: number, radius: number): { x: number; z: number } | undefined;
  /** Moves a point in a garage along the ground until it is this far from the walls; false when there is no room. `of`: in the garage of this door. */
  keepOff(p: Vector3, distance: number, of?: AtDoor): boolean;
  /** How far one sees from a point in a garage towards another, 0 … 1. `of`: in the garage of this door, where `from` can be out of it. */
  sight(from: Vector3, to: Vector3, of?: AtDoor): number;
  /**
   * Whether a camera at `eye` is in a hall or just before its door, while its vehicle at `at` is in the level way in front of that door.
   * `was`: where the camera was a frame ago. Once at a door it stays so also when the vehicle has left the way, until the camera is
   * out too, or beside the door; and it gets into the hall only through the door, not through the wall beside it.
   */
  atDoor(at: Vector3, eye: Vector3, was: CameraPlace): AtDoor | undefined;
  /** Whether a camera that the walls have moved to `eye` is beside the door: not in the hall, nor in the way, nor at the posts of the door. */
  besideDoor(at: AtDoor, eye: Vector3): boolean;
  /** Whether a place is in or over the hall behind that door. */
  overHall(at: AtDoor, p: Vector3): boolean;
}

const boundsOf = (points: readonly Vec2[]) => ({
  minX: Math.min(...points.map((p) => p[0])), maxX: Math.max(...points.map((p) => p[0])), minZ: Math.min(...points.map((p) => p[1])), maxZ: Math.max(...points.map((p) => p[1])),
});
type Area = Pick<Slot['box'], 'minX' | 'maxX' | 'minZ' | 'maxZ'>;
const meet = (a: Area, b: Area): boolean => a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ;
const within = (b: { minX: number; maxX: number; minZ: number; maxZ: number }, x: number, z: number, by = 0): boolean => x >= b.minX - by && x <= b.maxX + by && z >= b.minZ - by && z <= b.maxZ + by;

/** A place, and those beside it where the end of a vehicle can be, m. */
const AROUND = [[0, 0], [NEAR_HOLE, 0], [-NEAR_HOLE, 0], [0, NEAR_HOLE], [0, -NEAR_HOLE]] as const;
/** Whether (x, z) is in an opening or close to it. */
const atOpening = (s: Slot, x: number, z: number): boolean => within(s.hole, x, z, NEAR_HOLE) && AROUND.some(([dx, dz]) => insideRings(s.openings, x + dx, z + dz));

/** How far a place is before the plane of a door, m, and whether it is not beside the way (`more`: by at most so much). */
const outOf = (d: Door, p: Vector3): number => (p.x - d.x) * d.ux + (p.z - d.z) * d.uz;
const inWay = (d: Door, p: Vector3, more = 0): boolean => Math.abs((p.z - d.z) * d.ux - (p.x - d.x) * d.uz) <= d.half + more;

export class Garages implements Underground {
  readonly root = new Group();
  private slots: Slot[] = [];
  /** Those of the host, which are always there, and those of the objects. */
  private readonly fixed: readonly Garage[];
  private wanted: readonly ObjectsGarage[] = [];
  private allowed: 'all' | readonly string[] = 'all';
  /** Something opens or closes, or waits for somebody to leave. */
  private due = false;
  /** Those that cannot be built: told once. */
  private readonly bad = new Set<string>();
  /** What all materials of the game share: the light of the night, and the photographed surfaces. */
  private readonly shared: (NightUniforms & PhotoUniforms) | undefined;
  /** Those that wait to open. */
  private waiting: { key: string | undefined; slot: Slot }[] = [];
  /** Where people are, with their vehicles: at their feet or wheels. */
  people: (() => readonly { x: number; y: number; z: number }[]) | undefined;
  /** Garages came or went within this box: the walls and the plants of the map there change. */
  onChange: ((box: { minX: number; maxX: number; minZ: number; maxZ: number }) => void) | undefined;
  private readonly origin: { e0: number; n0: number };
  private readonly terrainAt: (x: number, z: number) => number | undefined;
  private open: (Slot | undefined)[] = [];
  readonly rooms = { vtHall: { value: Array.from({ length: MAX_HALLS }, () => new Vector4()) }, vtHallN: { value: 0 }, vtHallWall: { value: Array.from({ length: MAX_WALLS }, () => new Vector4()) } };
  readonly uniforms = { vtHole: { value: Array.from({ length: MAX_EDGES }, () => new Vector4()) }, vtHoleN: { value: 0 }, vtHoleBox: { value: new Vector4(1, 1, -1, -1) }, vtHoleRoom: { value: new Vector4(0, 0, 1, 0) }, vtHoleSize: { value: new Vector4(-1, -1, 0, NOWHERE) } };
  private readonly ray = new Ray();
  private readonly low = new Vector3();
  private readonly high = new Vector3();

  constructor(garages: readonly Garage[], origin: { e0: number; n0: number }, terrainAt: (x: number, z: number) => number | undefined, shared?: NightUniforms & PhotoUniforms) {
    this.origin = origin;
    this.terrainAt = terrainAt;
    this.root.name = 'garages';
    still(this.root);
    this.fixed = garages;
    this.shared = shared;
    this.slots = garages.map((garage) => this.slotOf(garage));
  }

  private slotOf(garage: Garage): Slot {
      const { toWorld } = frameOf(garage, this.origin);
      const world = (ring: readonly Vec2[]) => ring.map(([x, y]) => toWorld(x, y));
      const openings = openingsOf(garage).map(world);
      const edges = openings.flat().length;
      if (edges > MAX_EDGES) throw new Error(`garage ${garage.id}: its openings have ${edges} edges, at most ${MAX_EDGES} are possible`);
      const box = boundsOf([...openings.flat(), ...garage.floors.flatMap((f) => world(ringOf(f.outline)))]);
      const level = hasLevelWay(garage);
      const outlines = outlinesOf(garage);
      const halls: Slot['halls'] = level ? garage.floors.map((f, i) => {
        const outline = outlines.of[i]!;
        const ring = world(outlines.rings[outline]!);
        return { ring, outline, box: boundsOf(ring), low: garage.height - f.depth, roof: garage.height - f.depth + f.clear + ROOF };
      }) : [];
      // (the rooms follow the ground also between the corners: at least each metre, and in the middle)
      const edge = openings.flatMap((ring) => ring.flatMap(([x, z], i) => {
        const [bx, bz] = ring[(i + 1) % ring.length]!;
        const n = 2 * Math.ceil(Math.hypot(bx - x, bz - z) / 2);
        return Array.from({ length: n }, (_, k): Vec2 => [x + ((bx - x) * k) / n, z + ((bz - z) * k) / n]);
      }));
      const lamps = garage.floors.flatMap((f) => (f.lamps ?? []).map((y) => [y, garage.height - f.depth + f.clear] as const));
      return {
        halls,
        doors: garage.ramps.flatMap((way) => {
          if (way.kind !== 'level') return [];
          const [[x, z], [fx, fz]] = [toWorld(...way.to), toWorld(...way.from)];
          const length = Math.hypot(fx - x, fz - z);
          const { ring, low } = halls[way.floor]!;
          return [{ x, z, ux: (fx - x) / length, uz: (fz - z) / length, length, half: way.width / 2, hall: ring, low, ceiling: low + garage.floors[way.floor]!.clear }];
        }),
        garage, openings, edge, material: garageMaterial(lamps, this.shared), age: 0, hole: boundsOf(openings.flat()),
        x: (box.minX + box.maxX) / 2, z: (box.minZ + box.maxZ) / 2,
        box: { ...box, minY: garage.height - Math.max(...garage.floors.map((f) => f.depth)) - 1 },
      };
  }

  // ---------------------------------------------------------------- coming and going

  /** The garages of the objects that are there now. */
  want(list: readonly ObjectsGarage[]): void {
    if (list.length === this.wanted.length && list.every((g, i) => g.key === this.wanted[i]!.key && g.id === this.wanted[i]!.id)) {
      if (this.due) this.settle();
      return;
    }
    this.wanted = list;
    this.settle();
  }

  /** Which garages may be open: all, or those with these ids or keys. */
  allow(which: 'all' | readonly string[]): void {
    this.allowed = which;
    this.settle();
  }

  /** The garages that are open now. */
  get list(): { id: string; key?: string }[] {
    return this.slots.map(({ garage, key }) => ({ id: garage.id, ...(key === undefined ? {} : { key }) }));
  }

  private settle(): void {
    const { allowed } = this;
    const may = (id: string, key?: string): boolean => allowed === 'all' || allowed.includes(id) || (key !== undefined && allowed.includes(key));
    const wanted = [...this.fixed.map((garage) => ({ garage, key: undefined })), ...this.wanted].filter(({ garage, key }) => may(garage.id, key) && !this.bad.has(key ?? garage.id));
    const isIt = (s: Slot, w: { garage: Garage; key: string | undefined }): boolean => (w.key === undefined ? s.garage === w.garage : s.key === w.key);
    this.due = false;
    const boxes: ReturnType<Garages['wallsBox']>[] = [];
    for (const s of this.slots) {
      if (wanted.some((w) => isIt(s, w))) continue;
      if (this.busy(s, true)) this.due = true;
      else {
        this.slots = this.slots.filter((o) => o !== s);
        this.open = this.open.map((o) => (o === s ? undefined : o));
        this.drop(s);
        s.material.dispose();
        boxes.push(this.wallsBox(s));
      }
    }
    const waited = this.waiting;
    this.waiting = [];
    for (const w of wanted) {
      const there = this.slots.find((s) => isIt(s, w));
      if (there) {
        // (the same garage of another object now: a new version of it)
        there.garage = w.garage;
        continue;
      }
      let s: Slot;
      try {
        s = waited.find((o) => (w.key === undefined ? o.slot.garage === w.garage : o.key === w.key))?.slot ?? this.slotOf(w.garage);
      } catch (err) {
        this.bad.add(w.key ?? w.garage.id);
        console.warn(`garages: "${w.garage.id}" stays closed: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      // (two in the same place: the first one, until it has gone)
      if (this.slots.some((o) => meet(o.box, s.box)) || this.busy(s, false)) {
        this.waiting.push({ key: w.key, slot: s });
        this.due = true;
        continue;
      }
      if (w.key !== undefined) s.key = w.key;
      this.slots = [...this.slots, s];
      boxes.push(this.wallsBox(s));
    }
    for (const { slot } of waited) if (!this.slots.includes(slot) && !this.waiting.some((o) => o.slot === slot)) slot.material.dispose();
    for (const box of boxes) this.onChange?.(box);
  }

  /** The garage with all areas where it takes walls away. */
  private wallsBox({ garage, box }: Slot): { minX: number; maxX: number; minZ: number; maxZ: number } {
    const { toWorld } = frameOf(garage, this.origin);
    return boundsOf([[box.minX, box.minZ], [box.maxX, box.maxZ], ...(garage.noWalls ?? []).flat().map(([x, y]) => toWorld(x, y))]);
  }

  /** Whether somebody is where the ground opens or closes, or (`inside`) in the garage. */
  private busy(s: Slot, inside: boolean): boolean {
    return (this.people?.() ?? []).some(({ x, y, z }) => {
      if (!within(s.box, x, z, NEAR_HOLE) || y < s.box.minY - 1) return false;
      const open = atOpening(s, x, z);
      // (a level way in and its hall come where people stand on the ground, not under it, and they stand on its roof)
      if (s.halls.length && y < s.garage.height + OVER_HOLE && (open || AROUND.some(([dx, dz]) => this.roofOver(s, x + dx, z + dz) !== undefined))) return true;
      if (this.under(s, x, y, z)) return inside;
      return open && y < s.garage.height + OVER_HOLE;
    });
  }

  /**
   * Whether a vehicle at the start of a race at (x, y, z), not on a bridge over it, must wait: the opening there is not built yet, because the
   * ground around it still loads. Not for longer than START_WAIT_MS, each garage once; one that is built after that holds it for a moment, so
   * that it is placed again. `now`, ms.
   */
  awaited(x: number, y: number, z: number, now: number): boolean {
    return this.slots.some((s) => {
      if (y > s.garage.height + OVER_HOLE || !atOpening(s, x, z)) return false;
      if (this.built(s)) {
        const late = !!s.waited && s.waited.ms >= START_WAIT_MS;
        delete s.waited;
        return late;
      }
      const w = (s.waited ??= { ms: 0, at: now });
      // (after a pause it goes on where it was)
      w.ms += Math.min(now - w.at, 1000);
      w.at = now;
      return w.ms < START_WAIT_MS;
    });
  }

  // ---------------------------------------------------------------- building

  /** The rooms, as soon as the ground around the openings is known. */
  private built(s: Slot): Built | undefined {
    if (s.built) return s.built;
    const ground = this.groundOf(s);
    return ground && this.build(s, ground);
  }

  private groundOf(s: Slot): number[] | undefined {
    const out: number[] = [];
    for (const [x, z] of s.edge) {
      const h = this.terrainAt(x, z);
      if (h === undefined) return undefined;
      out.push(h);
    }
    return out;
  }

  private build(s: Slot, ground: number[]): Built {
    this.drop(s);
    const geometry = garageGeometry(s.garage, this.origin, this.terrainAt);
    const mesh = garageMesh(geometry.drawn, s.material, `garage/${s.garage.id}`);
    this.root.add(mesh);
    return (s.built = { geometry, mesh, ground, floors: new Collider([geometry.floors]), walls: new Collider([geometry.walls]) });
  }

  private drop(s: Slot): void {
    s.built?.mesh.removeFromParent();
    s.built?.geometry.drawn.dispose();
    delete s.built;
  }

  /** Per frame: builds what is near a camera, and chooses the hole of each. */
  update(eyes: readonly Eye[]): void {
    for (const s of this.slots) {
      const near = nearestEye(eyes, s.x, s.z) < GARAGE_RADIUS;
      if (s.built) s.built.mesh.visible = near;
      if (!near || s.age-- > 0) continue;
      s.age = LOOK_AGAIN;
      const ground = this.groundOf(s);
      if (ground && (!s.built || ground.some((h, i) => Math.abs(h - s.built!.ground[i]!) > MOVED))) this.build(s, ground);
    }
    this.open = eyes.map(({ x, z }) => {
      let best: { s: Slot; d: number } | undefined;
      for (const s of this.slots) {
        const d = Math.hypot(s.x - x, s.z - z);
        if (s.built && d < GARAGE_RADIUS && (!best || d < best.d)) best = { s, d };
      }
      return best?.s;
    });
  }

  /** The view of the camera at this place in the list of the last `update` is drawn next. */
  aim(view: number): void {
    const s = this.open[view];
    const u = this.uniforms;
    let n = 0;
    for (const ring of s?.openings ?? []) ring.forEach(([x, z], i) => {
      const [bx, bz] = ring[(i + 1) % ring.length]!;
      u.vtHole.value[n++]!.set(x, z, bx, bz);
    });
    u.vtHoleN.value = n;
    if (s) u.vtHoleBox.value.set(s.hole.minX, s.hole.minZ, s.hole.maxX, s.hole.maxZ);
    else u.vtHoleBox.value.set(1, 1, -1, -1);
    // the sides of the terrain's tiles hang down deep: not in the rooms
    const room = s && this.roomOf(s);
    const top = s ? this.aimHalls(s) : undefined;
    if (!room) return void u.vtHoleSize.value.set(-1, -1, 0, NOWHERE);
    u.vtHoleRoom.value.set(room[0], room[1], room[2], room[3]);
    // (beside a level way the street is as low as the floor, and the front of a building stands over the way)
    u.vtHoleSize.value.set(room[4], room[5], top ?? room[6] + room[9] + 0.2, hasLevelWay(s!.garage) ? NOWHERE : s!.garage.height - 0.05);
  }

  /** At the side of a hill, the ground beside a hall is as low as its floor: there the outline of each hall counts, not one box. Gives the highest roof. */
  private aimHalls({ halls }: Slot): number | undefined {
    const { vtHall, vtHallN, vtHallWall } = this.rooms;
    const rings = halls.filter((h, i) => halls.findIndex((o) => o.outline === h.outline) === i).map((h) => h.ring);
    // (too many corners: the box. The check of the standard refuses them)
    const fits = halls.length && rings.flat().length <= MAX_WALLS;
    vtHallN.value = fits ? halls.length : 0;
    if (!fits) return undefined;
    let n = 0;
    const starts = rings.map((ring) => {
      const first = n;
      ring.forEach(([x, z], k) => vtHallWall.value[n++]!.set(x, z, ...ring[(k + 1) % ring.length]!));
      return first;
    });
    halls.forEach(({ ring, outline, low, roof }, i) => vtHall.value[i]!.set(low - UNDER_FLOOR, roof, starts[outline]!, starts[outline]! + ring.length));
    return Math.max(...halls.map((h) => h.roof));
  }

  // ---------------------------------------------------------------- the ground of the map

  /** Makes a material of the ground discard what lies in the openings. */
  patch(material: Material): void {
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms, this.rooms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vtHoleP;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvtHoleP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${HOLE_GLSL}`).replace('void main() {', 'void main() {\n  if (vtInHole(vtHoleP)) discard;');
    };
    material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-garage-hole`;
    material.needsUpdate = true;
  }

  /** Makes a material of the world (lighting.ts `fadeAtEdge` comes first: it knows the place) discard what reaches into the rooms, and with `ramps` also below the street into the openings of its ramps and stairs. */
  keepOut(material: Material, { ramps = false } = {}): void {
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.uniforms, this.rooms);
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', `${ROOM_GLSL}${ramps ? OPENING_GLSL : ''}\nvoid main() {\n  if (vtInRoom(vtWorldPos)${ramps ? ' || (vtWorldPos.y < vtHoleSize.w && vtInOpening(vtWorldPos.xz))' : ''}) discard;`);
    };
    material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-garage-room${ramps ? '-ramps' : ''}`;
    material.needsUpdate = true;
  }

  /** Whether the terrain is open at (x, z): it is not drawn and does not carry there. */
  hidesTerrain(x: number, z: number): boolean {
    for (const s of this.slots) if (((within(s.hole, x, z) && insideRings(s.openings, x, z)) || this.roofOver(s, x, z) !== undefined) && this.built(s)) return true;
    return false;
  }

  /** The roof of a hall at a place where the ground of the map is lower than it (at the side of a hill): the ground is not there then. */
  private roofOver(s: Slot, x: number, z: number): number | undefined {
    const here = s.halls.filter((h) => within(h.box, x, z) && insideRings([h.ring], x, z));
    const ground = here.length ? this.terrainAt(x, z) : undefined;
    if (ground === undefined || !here.some((h) => ground < h.roof && ground > h.low - BELOW)) return undefined;
    return Math.max(...here.map((h) => h.roof));
  }

  /** Whether nothing may grow or stand at (x, z): in an opening or close to it. */
  blocked(x: number, z: number): boolean {
    for (const s of this.slots) {
      if (this.roofOver(s, x, z) !== undefined) return true;
      if (!within(s.hole, x, z, ROOTS)) continue;
      for (const [dx, dz] of [[0, 0], [ROOTS, 0], [-ROOTS, 0], [0, ROOTS], [0, -ROOTS]] as const) if (insideRings(s.openings, x + dx, z + dz)) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- people and vehicles

  /** The collision part of all garages. */
  part(): WorldPart {
    return {
      name: 'garages',
      box: { min: { x: -1e9, y: -1e9, z: -1e9 }, max: { x: 1e9, y: 1e9, z: 1e9 } },
      make: (): CollisionWorld => ({
        groundAt: (x, z, fromY, depth, normal) => this.at(x, z)?.built!.floors.groundAt(x, z, fromY, depth, normal),
        pushOut: (bottom, top, radius, includeVertical) => {
          const b = this.at(bottom.x, bottom.z)?.built;
          const push = b?.walls.pushOut(bottom, top, radius);
          // a head that comes up to a ceiling
          return push ?? (includeVertical && b?.floors.pushOut(bottom, top, radius, true) ? { x: 0, z: 0 } : undefined);
        },
      }),
    };
  }

  /** The same solid things, but they stop nobody who is in a garage: what stands above it reaches down into the rooms. */
  above(world: CollisionWorld): CollisionWorld {
    return {
      groundAt: (x, z, fromY, depth, normal) => world.groundAt(x, z, fromY, depth, normal),
      pushOut: (bottom, top, radius, includeVertical) => (this.holds(bottom.x, bottom.y, bottom.z) ? undefined : world.pushOut(bottom, top, radius, includeVertical)),
      ...(world.blocks ? { blocks: (from, to) => world.blocks!(from, to) } : {}),
    };
  }

  /** Where the walls of the map are gone: over the openings, and where a garage says so. */
  goneWalls(): GoneWalls[] {
    return this.slots.flatMap(({ garage, openings }) => {
      const { toWorld } = frameOf(garage, this.origin);
      return [...openings, ...(garage.noWalls ?? []).map((ring) => ring.map(([x, y]) => toWorld(x, y)))].map(goneWalls);
    });
  }

  private at(x: number, z: number): Slot | undefined {
    for (const s of this.slots) if (within(s.box, x, z, 1) && this.built(s)) return s;
    return undefined;
  }

  groundAt(x: number, z: number, y: number, top: number | undefined): number | undefined {
    const s = this.at(x, z);
    if (!s) return top;
    // (a bridge over the opening stays)
    const open = ((within(s.hole, x, z) && insideRings(s.openings, x, z)) || this.roofOver(s, x, z) !== undefined) && (top === undefined || top < (this.terrainAt(x, z) ?? top) + 1);
    const surface = open ? undefined : top;
    const floor = s.built!.floors.groundAt(x, z, y + REACH, y + REACH - s.box.minY + 1);
    if (surface !== undefined && surface <= y + REACH) return floor === undefined ? surface : Math.max(surface, floor);
    // (a wheel behind a wall, in the rock: as high as the others; also under an opening, never up to the street)
    return floor ?? (top !== undefined && y < top - BELOW ? y : top);
  }

  ceilingAt(x: number, z: number, y: number): number | undefined {
    const s = this.at(x, z);
    return s && this.ceilingIn(s, x, z, y);
  }

  private ceilingIn(s: Slot, x: number, z: number, y: number): number | undefined {
    if (y > s.garage.height) return undefined;
    this.ray.origin.set(x, y, z);
    this.ray.direction.set(0, 1, 0);
    return s.built!.floors.bvh.raycastFirst(this.ray, DoubleSide)?.point.y;
  }

  holds(x: number, y: number, z: number): boolean {
    const s = this.at(x, z);
    return !!s && this.holdsIn(s, x, y, z);
  }

  private holdsIn(s: Slot, x: number, y: number, z: number): boolean {
    if (y < s.box.minY) return false;
    return this.under(s, x, y, z) && s.built!.floors.groundAt(x, z, y + REACH, REACH + 4) !== undefined;
  }

  /** What who flies lands on near a garage: the roof of a hall that stands out of the ground, else the ground; undefined over an opening. */
  private cover(x: number, z: number): number | undefined {
    let roof: number | undefined;
    for (const s of this.slots) {
      // (not one far away: it would be built now, in the middle of a flight)
      if (!within(s.box, x, z, 1) || !this.built(s)) continue;
      if (within(s.hole, x, z) && insideRings(s.openings, x, z)) return undefined;
      roof = this.roofOver(s, x, z) ?? roof;
    }
    return roof ?? this.terrainAt(x, z);
  }

  /** One step from `from`, outside of the rooms: it goes down only by an opening, or into a road tunnel; else it ends on the ground or on the roof. */
  private landFlight(from: Readonly<Vector3>, to: Vector3, tunnel: ((p: Readonly<Vector3>) => boolean) | undefined): void {
    const start = this.cover(from.x, from.z);
    // (in the rock already: they come up)
    if (start !== undefined && from.y <= start - BELOW) return;
    const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / FLY_ROOM));
    for (let i = 0; i <= n; i++) {
      const [x, y, z] = [from.x + ((to.x - from.x) * i) / n, from.y + ((to.y - from.y) * i) / n, from.z + ((to.z - from.z) * i) / n];
      const cover = this.cover(x, z);
      if (cover === undefined ? !this.flies(x, y, z) : y >= cover) continue;
      // here it goes under the street: in by an opening, and then not on into the rock, or through the ground
      const end = this.cover(to.x, to.z);
      if (end !== undefined && to.y < end && !(cover === undefined && this.flies(to.x, to.y, to.z)) && !tunnel?.(to)) to.y = end;
      return;
    }
  }

  /** Whether who flies at height y is in a garage: also close under a ceiling that is hardly below the street, where a vehicle (`holds`) never is. */
  private flies(x: number, y: number, z: number): boolean {
    const s = this.at(x, z);
    return !!s && this.fliesIn(s, x, y, z);
  }

  private fliesIn(s: Slot, x: number, y: number, z: number): boolean {
    return this.holdsIn(s, x, y, z) || (this.ceilingIn(s, x, z, y) !== undefined && s.built!.floors.groundAt(x, z, y + 0.1, REACH + 4) !== undefined);
  }

  /** The floor under who flies in a garage at height y: also a ramp that is a little higher than they are, but not the floor above the ceiling. */
  private floorUnder(x: number, y: number, z: number): number | undefined {
    const floor = this.groundAt(x, z, y, undefined);
    const ceiling = floor !== undefined && floor > y ? this.ceilingAt(x, z, y) : undefined;
    return ceiling !== undefined && floor! > ceiling + 0.01 ? this.at(x, z)!.built!.floors.groundAt(x, z, y, REACH + 4) : floor;
  }

  /** The floor of a garage under who flies at height y, where `ground` is the ground of the map; undefined when that ground counts. */
  floorInFlight(x: number, z: number, y: number, ground: number): number | undefined {
    const floor = this.flies(x, y, z) ? this.floorUnder(x, y, z) : this.groundAt(x, z, y, ground);
    // (their own height: there is no floor near, they are in the rock. Deeper than any garage, they come up at once)
    return floor !== undefined && floor < ground && (floor !== y || y > ground - DEEPER_THAN_GARAGES) ? floor : undefined;
  }

  /** Whether this place is below the ground, or down in an opening. */
  private under(s: Slot, x: number, y: number, z: number): boolean {
    // (the ground of the map sinks into a ramp that is really there)
    if (within(s.hole, x, z) && insideRings(s.openings, x, z)) return y < s.garage.height - IN_HOLE;
    const roof = this.roofOver(s, x, z);
    return y < (roof === undefined ? (this.terrainAt(x, z) ?? -Infinity) - BELOW : roof - IN_HOLE);
  }

  push(x: number, y: number, z: number, radius: number): { x: number; z: number } | undefined {
    const s = this.at(x, z);
    if (!s || y > s.garage.height + 5) return undefined;
    this.high.set(x, y + BODY, z);
    this.low.set(x, y + BODY - 0.01, z);
    return s.built!.walls.pushOut(this.low, this.high, radius);
  }

  keepOff(p: Vector3, distance: number, of?: AtDoor): boolean {
    // (in a corner there are two walls)
    for (let i = 0; i < 4; i++) {
      const s = of?.slot ?? this.at(p.x, p.z);
      const away = (s && this.built(s))?.walls.pushOut(this.low.copy(p), this.high.copy(p), distance);
      if (!away || Math.hypot(away.x, away.z) < 0.01) return true;
      p.x += away.x;
      p.z += away.z;
    }
    return false;
  }

  /**
   * The walls and the floor stop also who flies in a garage, else they would come into the rock: `to`, the end of one step from `from`,
   * moves back into the rooms. Not who leaves by an opening, and not who is in the rock already: they come up.
   * `tunnel`: whether a place is in the tunnel of a road; asked only where the step would end on the ground.
   */
  stopFlight(from: Readonly<Vector3>, to: Vector3, tunnel?: (p: Readonly<Vector3>) => boolean): void {
    if (!this.flies(from.x, from.y, from.z)) {
      // (away from a garage a flight is left alone)
      if (this.at(from.x, from.z) || this.at(to.x, to.z)) this.landFlight(from, to, tunnel);
      return;
    }
    const [dx, dy, dz] = [to.x - from.x, to.y - from.y, to.z - from.z];
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (FLY_ROOM / 2)));
    const at = new Vector3(from.x, 0, from.z);
    let y = from.y;
    for (let i = 1; i <= n; i++) {
      const [x, z] = [at.x, at.z];
      // (who flies down is over the floor, not under the walls)
      y = Math.max(y + dy / n, (this.floorUnder(x, y, z) ?? -Infinity) + 0.05);
      // (near the ceiling the probe would be over the walls)
      at.set(x + dx / n, Math.min(y + FLY_ROOM, (this.ceilingAt(x, z, y) ?? Infinity) - FLY_ROOM), z + dz / n);
      if (!this.keepOff(at, FLY_ROOM)) at.set(x, 0, z);
      if (this.flies(at.x, y, at.z)) continue;
      // out by an opening, or up through the ceiling: the rest of the step is free, but not down into the rock
      const rest = 1 - i / n;
      to.set(at.x + dx * rest, y + Math.max(0, dy) * rest, at.z + dz * rest);
      return;
    }
    to.set(at.x, y, at.z);
  }

  /** Where a camera swings around the post of a door, but not in the hill beside it. */
  private atPost(d: Door, p: Vector3): boolean {
    return inWay(d, p, BEFORE_DOOR) && (this.terrainAt(p.x, p.z) ?? -Infinity) < d.ceiling;
  }

  besideDoor(at: AtDoor, eye: Vector3): boolean {
    const { door } = at;
    const before = outOf(door, eye);
    return before > 0 ? !inWay(door, eye) && !(before < BEFORE_DOOR && this.atPost(door, eye)) : !this.overHall(at, eye);
  }

  overHall({ door }: AtDoor, p: Vector3): boolean {
    return insideRings([door.hall], p.x, p.z);
  }

  atDoor(at: Vector3, eye: Vector3, was: CameraPlace): AtDoor | undefined {
    for (const s of this.slots) for (const d of s.doors) {
      const stays = typeof was === 'object' && was.door === d;
      // (a little of the hall too: no gap between its ceiling and the way)
      if (!stays && !(inWay(d, at) && outOf(d, at) > -0.5 && outOf(d, at) <= d.length && at.y > d.low - BELOW && at.y < d.ceiling)) continue;
      const before = outOf(d, eye);
      if (before >= BEFORE_DOOR || !(before > 0 ? inWay(d, eye) || (stays && this.atPost(d, eye)) : was && insideRings([d.hall], eye.x, eye.z))) continue;
      const room = Math.max(0, before / BEFORE_DOOR);
      return { door: d, slot: s, highest: d.ceiling - UNDER_CEILING + (UNDER_CEILING * room) / (1 - room) };
    }
    return undefined;
  }

  /** For who flies in a garage at `p`: how far their `eye` is from the nearest wall, floor or ceiling of it, when that is less than `most`. Not once the eye is out over the street. */
  roomInFlight(p: Readonly<Vector3>, eye: Vector3, most: number): number | undefined {
    // (two garages can be close together: the one that they are in)
    const s = this.slots.find((o) => within(o.box, p.x, p.z, 1) && this.built(o) && this.fliesIn(o, p.x, p.y, p.z));
    if (!s || eye.y >= (this.streetOver(s, eye.x, eye.z) ?? Infinity)) return undefined;
    const { walls, floors } = s.built!;
    const room = Math.min(...[walls, floors].map((c) => c.bvh.closestPointToPoint(eye, undefined, 0, most)?.distance ?? most));
    return room < most ? room : undefined;
  }

  /** From this height on, the view is that of the street, also in an opening of this garage. */
  private streetOver(s: Slot, x: number, z: number): number | undefined {
    const opening = within(s.hole, x, z) ? s.openings.findIndex((ring) => insideRings([ring], x, z)) : -1;
    if (opening < 0) return this.cover(x, z);
    const ground = this.terrainAt(x, z) ?? -Infinity;
    // (the ground of the map sinks into a ramp that is really there; a level way in begins as low as the ground. The openings of the ramps come first)
    return s.garage.ramps[opening]?.kind === 'level' ? ground : Math.max(ground, s.garage.height);
  }

  sight(from: Vector3, to: Vector3, of?: AtDoor): number {
    const s = of?.slot ?? this.at(from.x, from.z);
    const b = s && this.built(s);
    const length = from.distanceTo(to);
    if (!b || length < 1e-6) return 1;
    this.ray.origin.copy(from);
    this.ray.direction.subVectors(to, from).divideScalar(length);
    let first = length;
    for (const c of [b.walls, b.floors]) first = Math.min(first, c.bvh.raycastFirst(this.ray, DoubleSide, 0, first)?.distance ?? first);
    return first / length;
  }

  /** The rooms within r of (x, z) as boxes: no snow falls there. */
  insides(x: number, z: number, r: number): OpeningBox[] {
    return this.slots.filter((s) => s.built && within(s.box, x, z, r)).map((s) => this.roomOf(s));
  }

  /** One box around all floors, up to the highest ceiling. */
  private roomOf({ garage: g }: Slot): OpeningBox {
      const { toWorld } = frameOf(g, this.origin);
      const [first, last] = [g.floors[0]!, g.floors.at(-1)!];
      const b = boundsOf(g.floors.flatMap((f) => ringOf(f.outline)));
      const [cx, cz] = toWorld((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2);
      const [ux, uz] = toWorld((b.minX + b.maxX) / 2 + 1, (b.minZ + b.maxZ) / 2);
      return [cx, cz, ux - cx, uz - cz, (b.maxX - b.minX) / 2, (b.maxZ - b.minZ) / 2, g.height - last.depth, 0, 0.5, last.depth - first.depth + first.clear];
  }

  dispose(): void {
    for (const { slot } of this.waiting) slot.material.dispose();
    for (const s of this.slots) {
      this.drop(s);
      s.material.dispose();
    }
    this.root.removeFromParent();
  }
}

/** `vtInRoom(p)`: whether a world point lies in the box around the rooms. */
const ROOM_GLSL = /* glsl */ `
uniform vec4 vtHoleRoom;
uniform vec4 vtHoleSize;
uniform vec4 vtHall[${MAX_HALLS}];
uniform int vtHallN;
uniform vec4 vtHallWall[${MAX_WALLS}];
// (at the side of a hill the ground beside a hall is as low as its floor)
bool vtInHalls(vec3 at) {
  for (int k = 0; k < ${MAX_HALLS}; k++) {
    if (k >= vtHallN) break;
    vec4 hall = vtHall[k];
    if (at.y < hall.x || at.y > hall.y) continue;
    bool inside = false;
    for (int i = 0; i < ${MAX_WALLS}; i++) {
      if (i < int(hall.z)) continue;
      if (i >= int(hall.w)) break;
      vec4 e = vtHallWall[i];
      if ((e.y > at.z) != (e.w > at.z) && at.x < (e.z - e.x) * (at.z - e.y) / (e.w - e.y) + e.x) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}
bool vtInRoom(vec3 at) {
  if (at.y > vtHoleSize.z) return false;
  vec2 q = at.xz - vtHoleRoom.xy;
  return abs(dot(q, vtHoleRoom.zw)) < vtHoleSize.x && abs(q.y * vtHoleRoom.z - q.x * vtHoleRoom.w) < vtHoleSize.y && (vtHallN == 0 || vtInHalls(at));
}`;

/** `vtInOpening(p)`: whether a place of the map lies in an opening of the ground. */
const OPENING_GLSL = /* glsl */ `
uniform vec4 vtHole[${MAX_EDGES}];
uniform int vtHoleN;
uniform vec4 vtHoleBox;
bool vtInOpening(vec2 p) {
  if (p.x < vtHoleBox.x || p.y < vtHoleBox.y || p.x > vtHoleBox.z || p.y > vtHoleBox.w) return false;
  bool inside = false;
  for (int i = 0; i < ${MAX_EDGES}; i++) {
    if (i >= vtHoleN) break;
    vec4 e = vtHole[i];
    if ((e.y > p.y) != (e.w > p.y) && p.x < (e.z - e.x) * (p.y - e.y) / (e.w - e.y) + e.x) inside = !inside;
  }
  return inside;
}`;

const HOLE_GLSL = /* glsl */ `
${ROOM_GLSL}
${OPENING_GLSL}
varying vec3 vtHoleP;
bool vtInHole(vec3 at) {
  return vtInRoom(at) || vtInOpening(at.xz);
}`;
