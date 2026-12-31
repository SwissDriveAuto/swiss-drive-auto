/**
 * Parked cars and street lamps of the game look, along the paved streets of
 * a town, near the camera: at every quality, nearer on low and lowest, so a
 * race meets the same obstacles whatever the graphics.
 *
 * - **Where** (`furnish`, pure): the streets are walked in slots from their
 *   own start, and everything is seeded by its position in the map (not in
 *   the scene, whose origin is that of the block a player starts in), so the
 *   same car stands in the same place every time and for every player. A thing stands only where the land
 *   cover beside the street is paved (a pavement: so in towns, not along
 *   country roads) and where the clearance plane (ground-format.ts) leaves
 *   room: no building, no other road. Nothing on bridges, in tunnels, at
 *   junctions and on motorways.
 * - **Cars** stand half on the pavement, on one side of a narrow street, in
 *   runs: a street's stretch is more or less full. Lamps stand at the outer
 *   edge of the pavement, on one side, their arm over the street. By night
 *   they shine (street-lights.ts).
 * - **Mapped or guessed:** the slots above are guesses. Where the package has
 *   mapped street objects (street-objects.ts) their lamps and crossings stand
 *   instead: those that are guessed keep away from them, and no parked car
 *   stands where a mapped lamp or a painted mapped crossing is. A package
 *   without them looks and drives as if there were none anywhere.
 * - **The player's crossings** (road-crossings.ts) win: no guessed or mapped one
 *   is painted beside them, nor where the player hid it. In a free
 *   drive no parked car stands on them; in a race the cars stand as if there
 *   were none, so every racer meets the same ones.
 * - **Mapped parking:** where a package has the places of single cars
 *   (`parking-space`), cars stand in most of them, in their direction. Beside
 *   the streets whose parking is mapped (`parking-street`) none is guessed.
 * - **Car parks** are such places too, with the white lines between them
 *   (`bays`): the build lays them where they are not mapped (tools/map/world/car-parks.ts).
 * - **Mapped only:** traffic lights, benches, fountains and bus stops
 *   (street-furniture.ts). No car is parked and no lamp is guessed on them.
 * - **Kerbs** with raised pavements run along the paved edge of the streets
 *   (sidewalks.ts); **zebra crossings** lie before some of the junctions of
 *   streets wide enough for two cars. Both are only drawn (a vehicle rolls
 *   over them).
 * - **Drawing:** a handful of instanced meshes around the camera, filled
 *   again when it has moved `REFRESH` m or the roads or the land cover loaded
 *   changed. The search for what stands there then takes `SLICE` ms of each
 *   frame until it is done (`furnishing`), so no frame waits for all of it.
 * - **Several cameras** (two people at one screen): one circle around each, with
 *   shapes and materials in common. Where circles meet, the one whose camera
 *   was nearer draws a thing, so nothing is there twice.
 * - **Collision:** `trunksNear`, as the trees' trunks (trees.ts): upright
 *   cylinders, two per car, one per lamp post, a few per bench or shelter.
 * - **Rules** (`setRules`, obstacles.ts): how many of the cars and lamps are
 *   drawn and whether they collide; a change shows and counts at once.
 */
import { BoxGeometry, BufferAttribute, Color, CylinderGeometry, Group, InstancedBufferAttribute, InstancedMesh, Mesh, MeshLambertMaterial, MeshPhongMaterial, Matrix4, PlaneGeometry, Sphere, Vector3, type BufferGeometry, type Material, type Texture } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { curve, loft } from './car.ts';
import { PLACE, type MapObject, type ObjectKind } from '../../tools/map/world/objects-format.ts';
import { snowOn } from './snow-cover.ts';
import { mirrorSky } from './sky-mirror.ts';
import type { Point3Like } from './tiles.ts';
import type { Quality } from './graphics.ts';
import type { ObstacleRules } from './obstacles.ts';
import { hash } from './procedural.ts';
import { CROSSING_MIN_WIDTH, type PlacedCrossing } from './road-crossings.ts';
import { wearPaint } from './road-material.ts';
import { RoadNetwork, type Segment } from './roadnet.ts';
import { kerbMaterial, kerbsAlong, kerbsAround, kerbShape, PAVED, type Kerb, type KerbSource, type StreetGround } from './sidewalks.ts';
import { facing, type StreetObjects } from './street-objects.ts';
import { benchGeometry, coloured, CYCLE, fountainGeometry, furnitureNear, groundHeight, lampGeometry, lightSignals, noFurniture, PHASE, postsOf, shelterGeometry, shineAtNight, signalGeometry, standing, stopGeometry, type Standing, type StreetFurniture } from './street-furniture.ts';
import type { TrunkSource } from './trees.ts';
import { still } from './still.ts';

/** How far the cars and the lamps are drawn, m (0: none). Never 0: they collide, in realistic races too. */
export const STREET_REACH: Record<Quality, number> = { lowest: 80, low: 120, medium: 180, high: 280 };
const REFRESH = 25;
/** How long the search may take in a frame, ms. */
const SLICE = 2;
/** A parking slot, and the distance between two lamps, m. */
export const CAR_SLOT = 6;
export const LAMP_SPACING = 32;
/** What kind of street a segment is, by the half width of its class: a measured width changes a little along a street, and what stands beside it must not come and go with that. */
const kindOf = (s: Segment): number => s.classHalf ?? s.half;
/** Streets between these half widths have parked cars: wider ones are main roads, narrower ones drives. */
const PARKING = { min: 2.2, max: 3.6 };
/** A parked car's middle from the street's edge, outwards, m. */
export const CAR_OFFSET = 0.45;
/** A lamp post's, m. */
export const LAMP_OFFSET = 1.5;
/** How far the kerbs and crossings are drawn, as a share of the reach. */
const KERB_SHARE = 0.55;
/** The bars of a crossing: length along the street, width, and the distance from one to the next, m. */
export const ZEBRA = { length: 3, width: 0.5, pitch: 1 };
/** A mapped crossing that lies on a junction moves at most this far along its road, to before the junction, m. */
export const CROSSING_SHIFT = 10;
/** No crossing of the game this near to one of the player along its road, m: less than from one side of a junction to the other. */
const PLAYER_CLEAR = 8;
/** … and to a place where the player hid one: a rebuild with another width of the road moves a guessed one a little. */
const HIDDEN_REACH = 4;

export type { StreetGround };

export interface Parked {
  x: number;
  y: number;
  z: number;
  /** Unit vector along the car (its nose). */
  dx: number;
  dy: number;
  dz: number;
  /** 0 … 1: its colour. */
  paint: number;
  body: CarBody;
  /** It would stand on a crossing of the player: it is there only in a race (`ObstacleRule.offCrossings`). */
  onCrossing?: true;
}

/** A street lamp; it looks to the street. */
export type Lamp = Standing;

export interface Furniture extends StreetFurniture {
  cars: Parked[];
  lamps: Lamp[];
  kerbs: Kerb[];
  bars: Strip[];
  /** The white lines between the places of a car park. */
  bays: Strip[];
}

/** A straight piece lying on the street: its middle, and the vector from its middle to its end. */
export interface Strip {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  /** How much it rises per metre to its left (looking along it). Absent: level. */
  tilt?: number;
  /** A bar of a yellow crossing (Switzerland, Liechtenstein); absent: white. */
  yellow?: boolean;
}

/** Where the scene's (0, 0) lies in the map (the manifest's `origin`), m. */
export interface MapOrigin {
  e0: number;
  n0: number;
}
const NO_ORIGIN: MapOrigin = { e0: 0, n0: 0 };

/** Whole centimetres; what lies on a centimetre or half way to the next is far from the edge, so it is the same number whatever the origin. */
const cm = (v: number): number => Math.floor(v * 100 + 0.75);
/** A number of 0 … 1 for a square of `size` cm of the map, whichever origin the scene has. */
const seed = (o: MapOrigin, x: number, z: number, size: number, salt: number): number => hash(Math.floor(cm(x + o.e0) / size) & 0xfffff, Math.floor(cm(z - o.n0) / size) & 0xfffff, salt);
/** By the place, to the decimetre. */
const placeSeed = (o: MapOrigin, x: number, z: number, salt: number): number => seed(o, x, z, 10, salt);
/** By the stretch of street, 45 m: how full it is. */
const stretchSeed = (o: MapOrigin, x: number, z: number): number => seed(o, x, z, 4500, 961);

/** The middle of the street at each step of `step` m along a segment, for what stands beside it: the same places whatever part of the street is asked for. */
function eachSlot(roads: Pick<RoadNetwork, 'junctionAt'>, s: Segment, step: number, within: (x: number, z: number) => boolean, fn: (d: number) => void): void {
  for (let k = Math.ceil((s.s0 - step / 2) / step); (k + 0.5) * step < s.s0 + s.length; k++) {
    const d = (k + 0.5) * step - s.s0;
    if (d < 0) continue;
    const px = s.ax + ((s.bx - s.ax) / s.length) * d;
    const pz = s.az + ((s.bz - s.az) / s.length) * d;
    if (within(px, pz) && roads.junctionAt(px, pz) === undefined) fn(d);
  }
}

/** A street that has cars and lamps beside it. */
const furnished = (s: Segment): boolean => s.surface === 'paved' && !s.carried && !s.tunnel && kindOf(s) >= PARKING.min && kindOf(s) <= 5 && s.length >= 0.5;

type LampRoads = Pick<RoadNetwork, 'forEachNear' | 'junctionAt' | 'heightOn' | 'drawnHalf'>;

/**
 * Every lamp, guessed ones along the streets whose middle is `within` a part
 * of the square of half side `reach` around (x, z), and the mapped ones that
 * are. This is the one place that knows where a lamp stands: what draws the
 * posts, what they stop and what they light (street-lights.ts) all ask here.
 */
export function lampsNear(src: { roads: LampRoads } & Pick<StreetSource, 'ground' | 'terrain' | 'mapped'>, x: number, z: number, reach: number, within: (x: number, z: number) => boolean): Lamp[] {
  const out: Lamp[] = [];
  for (const o of src.mapped?.near('street-lamp', x, z, reach) ?? []) {
    // (without a street near it, it hangs over whatever is there: to the east)
    const lamp = within(o.x, o.z) ? standing(src, o, [1, 0], 'to') : undefined;
    if (lamp) out.push(lamp);
  }
  src.roads.forEachNear(x, z, reach, (s) => {
    if (!furnished(s)) return;
    const ux = (s.bx - s.ax) / s.length;
    const uz = (s.bz - s.az) / s.length;
    const side = ux + 0.3 * uz >= 0 ? -1 : 1;
    eachSlot(src.roads, s, LAMP_SPACING, within, (d) => {
      const u = side * (s.half + LAMP_OFFSET);
      const px = s.ax + ux * d + uz * u;
      const pz = s.az + uz * d - ux * u;
      const g = src.ground(px, pz);
      if (!g || g.paved < PAVED || g.clear < 0.5) return;
      if (src.mapped && (!src.mapped.guessesLamp(s.ax + ux * d, s.az + uz * d, ux, uz, s.half) || src.mapped.occupied(px, pz))) return;
      out.push({ x: px, y: src.terrain(px, pz) ?? src.roads.heightOn(s, d / s.length), z: pz, dx: -side * uz, dz: side * ux });
    });
  });
  return out;
}

/** Whether a thing stays when only a `share` of its kind is drawn: by its place, so the same ones stay every time. */
export const keeps = (item: { x: number; z: number }, share: number, origin: MapOrigin = NO_ORIGIN): boolean => share >= 1 || placeSeed(origin, item.x, item.z, 983) < share;

/** A piece of a road's middle line: where it is `d` m along the line, and the unit vector along it. */
interface Along {
  s: Segment;
  d: number;
  x: number;
  z: number;
  ux: number;
  uz: number;
}

/** Where on its road a mapped crossing is painted; `moved`: beside the place where it is mapped. */
type OnRoad = Along & { moved: boolean };

type CrossingRoads = Pick<RoadNetwork, 'forEachNear' | 'heightOn' | 'junctionAt' | 'groundAt'>;

/** A road goes on in another line within this cosine of straight on. */
const ON = 0.9;

/** The place `u` m to the left of a crossing's middle and `e` m along the road. */
const onCrossing = (c: Along, e: number, u: number): [number, number] => [c.x + c.ux * e + c.uz * u, c.z + c.uz * e - c.ux * u];

/**
 * The places along a road from a point of it, `forward` along its segment or
 * back: by their distance, m. It follows the road from one line to the next,
 * as a road is cut into lines at the edges of tiles (and where its data
 * changes): the one of the `near` segments that starts where this one ends and
 * goes on most nearly straight.
 */
function roadFrom(near: readonly Segment[], from: { s: Segment; t: number }, forward: boolean): (distance: number) => Along | undefined {
  const pieces: { s: Segment; forward: boolean; start: number; d0: number }[] = [];
  let piece = { s: from.s, forward, start: 0, d0: from.t * from.s.length };
  for (;;) {
    pieces.push(piece);
    const { s, forward: f } = piece;
    const start = piece.start + (f ? s.length - piece.d0 : piece.d0);
    if (start > CROSSING_SHIFT) break;
    const [x, z] = f ? [s.bx, s.bz] : [s.ax, s.az];
    const sign = (f ? 1 : -1) / s.length;
    let next: { s: Segment; forward: boolean; straight: number } | undefined;
    for (const n of near) {
      if (pieces.some((p) => p.s === n)) continue;
      for (const nf of [true, false]) {
        if (Math.hypot((nf ? n.ax : n.bx) - x, (nf ? n.az : n.bz) - z) > 0.05) continue;
        // its own line goes on, however sharply it bends
        const straight = n.line === s.line ? 2 : ((n.bx - n.ax) * (s.bx - s.ax) + (n.bz - n.az) * (s.bz - s.az)) * sign * ((nf ? 1 : -1) / n.length);
        if (straight > ON && (!next || straight > next.straight + 1e-6 || (straight > next.straight - 1e-6 && n.half > next.s.half))) next = { s: n, forward: nf, straight };
      }
    }
    if (!next) break;
    piece = { s: next.s, forward: next.forward, start, d0: next.forward ? 0 : next.s.length };
  }
  return (distance) => {
    const p = pieces.findLast((q) => q.start <= distance)!;
    const { s } = p;
    const d = p.d0 + (p.forward ? 1 : -1) * (distance - p.start);
    if (d < -1e-6 || d > s.length + 1e-6) return undefined;
    const [ux, uz] = [(s.bx - s.ax) / s.length, (s.bz - s.az) / s.length];
    return { s, d: s.s0 + d, x: s.ax + ux * d, z: s.az + uz * d, ux, uz };
  };
}

/** The paved roads around a point that a crossing can lie on, and the one under it that `fits`: the nearest to its middle within what `fits` gives. */
function roadUnder(roads: CrossingRoads, x: number, z: number, fits: (s: Segment, t: number) => number): { near: Segment[]; own: { s: Segment; t: number; distance: number } } | undefined {
  const near: Segment[] = [];
  roads.forEachNear(x, z, CROSSING_SHIFT + 1, (s) => {
    if (s.surface === 'paved' && !s.tunnel) near.push(s);
  });
  let own: { s: Segment; t: number; distance: number } | undefined;
  for (const s of near) {
    const hit = RoadNetwork.project(s, x, z);
    // where the width changes the wider one, whichever was loaded first
    if (hit.distance < fits(s, hit.t) && (!own || hit.distance < own.distance - 1e-6 || (hit.distance < own.distance + 1e-6 && s.half > own.s.half))) own = { s, t: hit.t, distance: hit.distance };
  }
  return own && { near, own };
}

/** The nearest place along the road where all of a crossing is before the junction and not on it, as a junction's patch is wider than the road; (hx, hz): the way that is tried first. */
function freePlace(roads: CrossingRoads, { near, own }: NonNullable<ReturnType<typeof roadUnder>>, hx: number, hz: number): OnRoad | undefined {
  const free = (c: Along): boolean => [-ZEBRA.length / 2, 0, ZEBRA.length / 2].every((e) => [-c.s.half, 0, c.s.half].every((u) => roads.junctionAt(...onCrossing(c, e, u)) === undefined));
  const ahead = (own.s.bx - own.s.ax) * hx + (own.s.bz - own.s.az) * hz > 0;
  const ways = [ahead, !ahead].map((forward) => roadFrom(near, own, forward));
  for (let shift = 0; shift <= CROSSING_SHIFT; shift += 0.5)
    for (const way of shift ? ways : ways.slice(0, 1)) {
      const c = way(shift);
      if (c && free(c)) return { ...c, moved: shift > 0 };
    }
  return undefined;
}

/**
 * The place on the drawn road for a mapped crossing: where it is mapped, or
 * before the junction there. Undefined without such a place, or without its
 * road (not loaded; the build puts a crossing on the middle of one).
 */
function crossingPlace(roads: CrossingRoads, mapped: StreetObjects, o: MapObject): OnRoad | undefined {
  // (on a speed table it lies in the middle of that, which the build has put before the junction)
  const table = mapped.near('speed-table', o.x, o.z, CROSSING_SHIFT).filter((t) => t.osm === o.osm);
  if (table.length === 1) o = { ...o, x: table[0]!.x, z: table[0]!.z };
  // (its heading: of two places as near, one that does not depend on how the road is cut or loaded)
  const [hx, hz] = facing(o.heading ?? 0);
  const road = roadUnder(roads, o.x, o.z, (s) => (Math.abs((s.bx - s.ax) * hx + (s.bz - s.az) * hz) < 0.95 * s.length ? 0 : 0.5));
  return road && freePlace(roads, road, hx, hz);
}

/**
 * The place on the drawn road for a place on a line of the road graph, which
 * is simplified, and runs at the edge of a separated carriageway. `free`:
 * before the junction there, where that has room.
 */
function placeOnRoad(roads: CrossingRoads, p: PlacedCrossing, free: boolean): OnRoad | undefined {
  const road = roadUnder(roads, p.x, p.z, (s, t) => {
    const cos = ((s.bx - s.ax) * p.dx + (s.bz - s.az) * p.dz) / s.length;
    return (p.oneway ? cos : Math.abs(cos)) < 0.8 || Math.abs(roads.heightOn(s, t) - p.y) > 4 ? 0 : s.half + 1.5;
  });
  return road && ((free ? freePlace(roads, road, p.dx, p.dz) : undefined) ?? { ...roadFrom(road.near, road.own, true)(0)!, moved: false });
}

/** Whether a crossing lies on the same road as a place, within `reach` m along it. */
const sameRoad = (p: Along, c: Pick<Along, 'x' | 'z' | 'ux' | 'uz'>, reach: number): boolean =>
  Math.abs(p.ux * c.ux + p.uz * c.uz) > 0.8 && Math.abs((c.x - p.x) * p.ux + (c.z - p.z) * p.uz) < reach && Math.abs((c.x - p.x) * p.uz - (c.z - p.z) * p.ux) < p.s.half;

/** Where a mapped crossing is painted, if it is: one that had to move gives way to another that is already where it would go; of two that moved the one mapped farther west (then north) stays. */
function paintedPlace(roads: CrossingRoads, mapped: StreetObjects, o: MapObject): OnRoad | undefined {
  if (o.marked === false) return undefined;
  const c = crossingPlace(roads, mapped, o);
  if (!c?.moved) return c;
  for (const other of mapped.near('crossing', o.x, o.z, 2 * CROSSING_SHIFT + ZEBRA.length)) {
    if (other === o || other.marked === false) continue;
    const there = crossingPlace(roads, mapped, other);
    if (there && Math.hypot(there.x - c.x, there.z - c.z) < ZEBRA.length + 1 && (!there.moved || (other.x - o.x || other.z - o.z) < 0)) return undefined;
  }
  return c;
}

/** How many of the mapped places have a car: this share, up to this much more on a full stretch. */
const FULL = { least: 0.5, more: 0.4 };
/** A car in a mapped place stands with its tail to the front as often as this. */
const BACKED = 0.2;
/** Half a parked car's length and width with a little room, m. */
const CAR_HALF = [2.15, 0.95] as const;
/** What stands this near to a car in a mapped place is in it, beside its half length and width, m. */
const POST_ROOM: readonly (readonly [ObjectKind, number])[] = [['street-lamp', 0.2], ['traffic-light', 0.2], ['bench', 0.9], ['fountain', 1.2], ['bus-stop', 1]];

/** How far along a parked car and beside it, m from its middle, no object of a kind may be: a bus needs more room than a post. */
const KEEPS_CARS: readonly (readonly [ObjectKind, number, number])[] = [
  ['street-lamp', 2.4, 1.2],
  ['traffic-light', 2.4, 1.2],
  ['bench', 3.2, 2],
  ['fountain', 3.2, 2],
  ['bus-stop', 12, 3.5],
  // (nobody parks on them: half their length and the car's, and as wide as a street)
  ['speed-table', 6.5, 5],
  ['speed-hump', 4.5, 5],
  ['speed-bump', 3.2, 5],
  ['speed-cushion', 4.8, 3],
];

/** The pieces of a bar along the road, so it lies on a road that bends, rises or leans. */
const BAR_PIECES = 3;
/** The asphalt is drawn up to this far above the surface the wheels roll on, m. */
const ASPHALT = 0.035;

/** Whether a car with these corners is on a crossing or right beside it: it has all of itself before or behind it, or beside the road. */
function onZebra(c: Along, corners: readonly (readonly [number, number])[]): boolean {
  const along = corners.map(([x, z]) => (x - c.x) * c.ux + (z - c.z) * c.uz);
  const aside = corners.map(([x, z]) => (x - c.x) * c.uz - (z - c.z) * c.ux);
  const meets = (v: readonly number[], half: number): boolean => Math.min(...v) < half && Math.max(...v) > -half;
  return meets(along, ZEBRA.length / 2 + 0.5) && meets(aside, c.s.half + 1.5);
}

/** The height of the road in the middle of a crossing. */
const levelOf = (roads: CrossingRoads, c: Along): number => roads.heightOn(c.s, (c.d - c.s.s0) / c.s.length);

/**
 * Those painted before each crossing that its bars may meet: the drawn roads
 * of two carriageways, or of two streets at a corner, overlap. The wider one
 * is painted first, else the one farther west (then north).
 */
function under(roads: CrossingRoads, all: readonly OnRoad[], c: OnRoad): OnRoad[] {
  const y = levelOf(roads, c);
  return all.filter((o) => {
    if (o === c || Math.hypot(o.x - c.x, o.z - c.z) > o.s.half + c.s.half + ZEBRA.length || Math.abs(levelOf(roads, o) - y) > 1.5) return false;
    return Math.abs(o.s.half - c.s.half) > 0.01 ? o.s.half > c.s.half : (o.x - c.x || o.z - c.z) < 0;
  });
}

/** The bars of a crossing across the whole width of the drawn road, without those that would lie on a crossing of `below`. */
function zebra(roads: CrossingRoads, c: OnRoad, below: readonly OnRoad[]): Strip[] {
  // a path too narrow for a crossing
  if (c.s.half < CROSSING_MIN_WIDTH / 2) return [];
  // from edge to edge, one bar on the middle line, which would show between two
  const wide = 2 * c.s.half - ZEBRA.width - 0.2;
  const count = 2 * Math.round(wide / ZEBRA.pitch / 2) + 1;
  const pitch = wide / (count - 1);
  const near = levelOf(roads, c);
  const painted = (x: number, z: number): boolean =>
    below.some((o) => Math.abs((x - o.x) * o.ux + (z - o.z) * o.uz) < ZEBRA.length / 2 + 0.2 && Math.abs((x - o.x) * o.uz - (z - o.z) * o.ux) < o.s.half + ZEBRA.width / 2);
  const height = ([x, z]: [number, number]): number => (roads.groundAt(x, z, near, near) ?? near) + ASPHALT;
  const half = ZEBRA.length / BAR_PIECES / 2;
  const out: Strip[] = [];
  for (let k = 0; k < count; k++) {
    const u = (k - (count - 1) / 2) * pitch;
    if ([-1, 0, 1].some((e) => painted(...onCrossing(c, (e * ZEBRA.length) / 2, u)))) continue;
    for (let i = 0; i < BAR_PIECES; i++) {
      const e = (2 * i + 1 - BAR_PIECES) * half;
      const [x, z] = onCrossing(c, e, u);
      const [ya, yb] = [height(onCrossing(c, e - half, u)), height(onCrossing(c, e + half, u))];
      const tilt = (height(onCrossing(c, e, u + ZEBRA.width / 2)) - height(onCrossing(c, e, u - ZEBRA.width / 2))) / ZEBRA.width;
      out.push({ x, y: (ya + yb) / 2, z, dx: c.ux * half, dy: (yb - ya) / 2, dz: c.uz * half, tilt });
    }
  }
  return out;
}

/** A crossing on the drawn road. */
export interface Crossing {
  /** Its middle, and the unit vector along the road. */
  x: number;
  z: number;
  ux: number;
  uz: number;
  /** Half the width of the road, m. */
  half: number;
  source: 'guessed' | 'mapped' | 'player';
  /** The id of the player's change. */
  id?: string;
  bars: Strip[];
}

type CrossingSource = { roads: LampRoads & CrossingRoads } & Pick<StreetSource, 'ground' | 'mapped' | 'crossings' | 'origin'>;

/** Free and paved around a spot beside a street. */
const isFree = (ground: StreetSource['ground'], x: number, z: number, room: number): boolean => {
  const g = ground(x, z);
  return !!g && g.paved >= PAVED && g.clear >= room;
};

/** A point of the segment at `t`, `u` m to the left, along the drawn (mitred) edge. */
const onSegment = (s: Segment, t: number, u: number): [number, number] => [s.ax + (s.bx - s.ax) * t + (s.ma[0] + (s.mb[0] - s.ma[0]) * t) * u, s.az + (s.bz - s.az) * t + (s.ma[1] + (s.mb[1] - s.ma[1]) * t) * u];

/** The crossings that the game guesses before the junctions of a segment. */
function guessedCrossings({ roads, ground, mapped, origin = NO_ORIGIN }: CrossingSource, s: Segment, near: (x: number, z: number) => boolean): Crossing[] {
  const out: Crossing[] = [];
  if (kindOf(s) < 2.6 || s.length < 4) return out;
  const on = (t: number, u: number): [number, number] => onSegment(s, t, u);
  const step = 1 / s.length;
  for (const dir of [1, -1]) {
    // the last metre before the junction, seen along `dir`
    for (let d = 0; d < s.length; d++) {
      const t = dir > 0 ? d * step : 1 - d * step;
      const ahead = t + dir * step;
      if (roads.junctionAt(...on(t, 0)) !== undefined || roads.junctionAt(...on(Math.min(1, Math.max(0, ahead)), 0)) === undefined) continue;
      const mid = t - dir * (ZEBRA.length / 2 + 0.4) * step;
      const [mx, mz] = on(mid, 0);
      if (mid < 0 || mid > 1 || !near(mx, mz) || placeSeed(origin, mx, mz, 977) > 0.6) break;
      if (mapped && !mapped.guessesCrossing(mx, mz)) break;
      if ([1, -1].some((side) => !isFree(ground, ...on(mid, side * (s.half + 0.9)), 0.25))) break;
      const count = Math.floor((2 * s.half - 0.3) / ZEBRA.pitch);
      const h = (ZEBRA.length / 2) * step;
      const bars: Strip[] = [];
      for (let k = 0; k < count; k++) {
        const u = (k - (count - 1) / 2) * ZEBRA.pitch;
        const a = on(mid - h, u);
        const b = on(mid + h, u);
        const ya = roads.groundAt(...a, roads.heightOn(s, t), roads.heightOn(s, t)) ?? roads.heightOn(s, t);
        const yb = roads.groundAt(...b, roads.heightOn(s, t), roads.heightOn(s, t)) ?? roads.heightOn(s, t);
        bars.push({ x: (a[0] + b[0]) / 2, y: (ya + yb) / 2, z: (a[1] + b[1]) / 2, dx: (b[0] - a[0]) / 2, dy: (yb - ya) / 2, dz: (b[1] - a[1]) / 2 });
      }
      out.push({ x: mx, z: mz, ux: (s.bx - s.ax) * step, uz: (s.bz - s.az) * step, half: s.half, source: 'guessed', bars });
      break;
    }
  }
  return out;
}

/** The painted places of the mapped crossings within `reach` of (x, z), and a little farther. */
const mappedCrossings = ({ roads, mapped }: Pick<CrossingSource, 'roads' | 'mapped'>, x: number, z: number, reach: number): OnRoad[] =>
  (mapped?.near('crossing', x, z, reach + CROSSING_SHIFT + 5) ?? []).flatMap((o) => paintedPlace(roads, mapped!, o) ?? []);

/** The player's changes that can matter within `reach` of a point (one on its edge moves, and hides others). */
const changesNear = ({ crossings }: Pick<CrossingSource, 'crossings'>, x: number, z: number, reach: number): PlacedCrossing[] => (crossings ?? []).filter((p) => Math.hypot(p.x - x, p.z - z) <= reach + 3 * CROSSING_SHIFT);

/** The player's crossings on the drawn roads within `reach` of (x, z), and a little farther. */
const playerPlaces = (src: Pick<CrossingSource, 'roads' | 'crossings'>, x: number, z: number, reach: number): (OnRoad & { id: string })[] =>
  changesNear(src, x, z, reach).flatMap((p) => {
    const c = p.hidden ? undefined : placeOnRoad(src.roads, p, true);
    return c ? [{ ...c, id: p.id }] : [];
  });

/** Every crossing that is painted within `reach` of (x, z): the player's, and the mapped and guessed ones that these do not replace or hide. */
export function crossingsNear(src: CrossingSource, x: number, z: number, reach: number, mapped: readonly OnRoad[] = mappedCrossings(src, x, z, reach)): Crossing[] {
  const { roads } = src;
  const near = (px: number, pz: number): boolean => Math.hypot(px - x, pz - z) <= reach;
  const hidden = changesNear(src, x, z, reach).flatMap((p) => (p.hidden ? (placeOnRoad(roads, p, false) ?? []) : []));
  const own = playerPlaces(src, x, z, reach);
  const stays = (c: Pick<Along, 'x' | 'z' | 'ux' | 'uz'>): boolean => !own.some((p) => sameRoad(p, c, PLAYER_CLEAR)) && !hidden.some((p) => sameRoad(p, c, HIDDEN_REACH));
  const laid: (OnRoad & { id?: string })[] = [...own, ...mapped.filter(stays)];
  const out = laid.flatMap((c): Crossing[] => {
    const bars = near(c.x, c.z) ? zebra(roads, c, under(roads, laid, c)) : [];
    return bars.length ? [{ x: c.x, z: c.z, ux: c.ux, uz: c.uz, half: c.s.half, ...(c.id === undefined ? { source: 'mapped' } : { source: 'player', id: c.id }), bars }] : [];
  });
  roads.forEachNear(x, z, reach, (s) => {
    if (furnished(s)) out.push(...guessedCrossings(src, s, near).filter(stays));
  });
  return out;
}

/** What stands and lies along the streets within `reach` of (x, z). `yellowAt`: where crossings are yellow, asked once for each one. `pavements`: also the kerbs. It comes in small steps, so the search can go on in the next frame. */
export function* furnishing(roads: LampRoads & CrossingRoads & KerbSource['roads'], x: number, z: number, reach: number, ground: (x: number, z: number) => StreetGround | undefined, terrain: (x: number, z: number) => number | undefined, mapped?: StreetObjects, yellowAt: (x: number, z: number) => boolean = () => false, origin: MapOrigin = NO_ORIGIN, playerCrossings: readonly PlacedCrossing[] = [], pavements = true): Generator<undefined, Furniture, undefined> {
  const at = (px: number, pz: number, salt: number): number => placeSeed(origin, px, pz, salt);
  const near = (px: number, pz: number): boolean => Math.hypot(px - x, pz - z) <= reach;
  const src = { roads, ground, terrain, mapped };
  const lamps = lampsNear(src, x, z, reach, near);
  yield;
  const out: Furniture = { cars: [], lamps, kerbs: [], bars: [], bays: [], ...furnitureNear(src, x, z, reach, near) };
  /** Free and paved around a spot `off` m beyond the street's edge. */
  const free = (px: number, pz: number, room: number): boolean => isFree(ground, px, pz, room);
  /** Kerbs are small: they are drawn less far. */
  const nearby = (px: number, pz: number): boolean => Math.hypot(px - x, pz - z) <= reach * KERB_SHARE;
  const patches: Float64Array[] = [];
  if (pavements) roads.forEachJunction(x, z, reach * KERB_SHARE, (patch) => void (nearby(patch[0]!, patch[2]!) && patches.push(patch)));
  for (const patch of patches) {
    yield;
    out.kerbs.push(...kerbsAround(src, patch));
  }
  // (the cars leave out every mapped crossing, also one that the player replaced or hid)
  yield;
  const crossings = mappedCrossings(src, x, z, reach);
  for (const c of crossingsNear({ ...src, origin, crossings: playerCrossings }, x, z, reach * KERB_SHARE, crossings)) {
    const yellow = yellowAt(c.x, c.z);
    for (const b of c.bars) out.bars.push(yellow ? { ...b, yellow } : b);
  }
  yield;
  const own = playerPlaces({ roads, crossings: playerCrossings }, x, z, reach);
  /** Whether something at `o` is within `along` and `across` of the middle (px, pz) of a car along the unit vector (ux, uz). */
  const over = (o: { x: number; z: number }, px: number, pz: number, ux: number, uz: number, along: number, across: number): boolean => Math.abs((o.x - px) * ux + (o.z - pz) * uz) < along && Math.abs((o.x - px) * uz - (o.z - pz) * ux) < across;
  /** A car beside the street there would stand on one of these crossings. */
  const onOne = (list: readonly OnRoad[], px: number, pz: number, ux: number, uz: number): boolean => list.some((c) => over(c, px, pz, ux, uz, ZEBRA.length / 2 + 2.6, c.s.half + 1.5));
  /** A car in the middle of (px, pz), along the unit vector (ux, uz), would stand on a mapped object, a painted crossing or a bus stop. */
  const taken = (px: number, pz: number, ux: number, uz: number): boolean => {
    // (nor where one may still turn out to be: a crossing moves, and is as wide as its road)
    return mapped!.awaits(px, pz, CROSSING_SHIFT + 10) || onOne(crossings, px, pz, ux, uz) || KEEPS_CARS.some(([kind, along, across]) => mapped!.near(kind, px, pz, along + across).some((o) => over(o, px, pz, ux, uz, along, across)));
  };
  /** The height of what a wheel stands on; undefined while the terrain there is not loaded. */
  const floor = (px: number, pz: number): number | undefined => {
    const y = terrain(px, pz);
    return y === undefined ? undefined : Math.max(y, roads.groundAt(px, pz, y, y) ?? -Infinity);
  };
  /** The heights at the nose and the tail of a car. It stands there also while a tile under it is not loaded, for a moment on the slope or the height of the rest. */
  const wheels = (nose: [number, number], middle: [number, number], tail: [number, number]): [number, number] | undefined => {
    const [a, b] = [floor(...nose), floor(...tail)];
    if (a !== undefined && b !== undefined) return [a, b];
    const m = floor(...middle);
    if (a !== undefined) return [a, m === undefined ? a : 2 * m - a];
    if (b !== undefined) return [m === undefined ? b : 2 * m - b, b];
    const y = m ?? groundHeight(src, ...middle);
    return y === undefined ? undefined : [y, y];
  };
  for (const o of mapped?.near('parking-space', x, z, reach) ?? []) {
    if (!near(o.x, o.z)) continue;
    yield;
    const full = FULL.least + FULL.more * stretchSeed(origin, o.x, o.z);
    const empty = at(o.x, o.z, 963) > full;
    if ((empty && !o.lines) || mapped!.awaits(o.x, o.z, CROSSING_SHIFT + 10)) continue;
    const [hx, hz] = facing(o.heading ?? 0);
    /** The place `along` and `aside` of the middle, in half cars. */
    const of = (along: number, aside: number): [number, number] => [o.x + hx * along * CAR_HALF[0] - hz * aside * CAR_HALF[1], o.z + hz * along * CAR_HALF[0] + hx * aside * CAR_HALF[1]];
    const corners = [[-1, -1], [-1, 1], [1, -1], [1, 1], [0, 0]].map(([a, b]) => of(a!, b!));
    if (corners.some(([cx, cz]) => roads.junctionAt(cx, cz) !== undefined)) continue;
    if (o.lines) out.bays.push(...bayLines(o, hx, hz, terrain));
    if (empty) continue;
    if (POST_ROOM.some(([kind, room]) => mapped!.near(kind, o.x, o.z, CAR_HALF[0] + room).some((q) => Math.abs((q.x - o.x) * hx + (q.z - o.z) * hz) < CAR_HALF[0] + room && Math.abs((q.x - o.x) * hz - (q.z - o.z) * hx) < CAR_HALF[1] + room))) continue;
    if (crossings.some((c) => onZebra(c, corners))) continue;
    const heights = wheels(of(1, 0), [o.x, o.z], of(-1, 0));
    if (!heights) continue;
    const [a, b] = heights;
    const nose = at(o.x, o.z, 967) < BACKED ? -1 : 1;
    const l = Math.hypot(1, (a - b) / (2 * CAR_HALF[0])) * nose;
    out.cars.push({ x: o.x, y: (a + b) / 2, z: o.z, dx: hx / l, dy: (a - b) / (2 * CAR_HALF[0]) / l, dz: hz / l, paint: at(o.x, o.z, 971), body: bodyOf(at(o.x, o.z, 973)), ...(own.some((c) => onZebra(c, corners)) ? { onCrossing: true } : {}) });
  }
  const streets: Segment[] = [];
  roads.forEachNear(x, z, reach, (s) => void streets.push(s));
  for (const s of streets) {
    yield;
    // (a wide main street has kerbs, but no parked cars and no guessed lamps)
    if (pavements && s.surface === 'paved' && !s.carried && !s.tunnel && s.length > 0.01 && RoadNetwork.project(s, x, z).distance < reach * KERB_SHARE + 10) out.kerbs.push(...kerbsAlong(src, s, nearby));
    if (!furnished(s)) continue;
    const ux = (s.bx - s.ax) / s.length;
    const uz = (s.bz - s.az) / s.length;
    const uy = (roads.heightOn(s, 1) - roads.heightOn(s, 0)) / s.length;
    /** The point a distance along the segment and `u` m to the left of its middle. */
    const place = (d: number, u: number): [number, number] => [s.ax + ux * d + uz * u, s.az + uz * d - ux * u];
    if (kindOf(s) <= PARKING.max)
      eachSlot(roads, s, CAR_SLOT, near, (d) => {
        const [mx, mz] = place(d, 0);
        // how full this stretch is, the same for its neighbours
        const full = 0.1 + 0.65 * stretchSeed(origin, mx, mz);
        const narrow = kindOf(s) < 3;
        for (const side of [1, -1]) {
          // a narrow street is parked on one side: the same compass side along all of it
          if (narrow && side !== (ux + 0.3 * uz >= 0 ? 1 : -1)) continue;
          const [px, pz] = place(d, side * (s.half + CAR_OFFSET));
          if (at(px, pz, 963) > full) continue;
          // beyond the car there is still pavement, and no wall, at both its ends
          const beyond = s.half + 2;
          if ([-2.2, 2.2].some((e) => !free(...place(d + e, side * beyond), 0.9))) continue;
          if (mapped && (!mapped.guessesCar(px, pz, mx, mz, ux, uz) || taken(px, pz, ux, uz))) continue;
          const street = roads.heightOn(s, d / s.length);
          const y = terrain(px, pz) ?? street;
          const nose = at(px, pz, 967) < 0.85 ? -side : side;
          const l = Math.hypot(1, uy) * nose;
          out.cars.push({ x: px, y: Math.max(y, street - 0.1), z: pz, dx: ux / l, dy: uy / l, dz: uz / l, paint: at(px, pz, 971), body: bodyOf(at(px, pz, 973)), ...(onOne(own, px, pz, ux, uz) ? { onCrossing: true } : {}) });
        }
      });
  }
  return out;
}

/** All of `furnishing` at once. */
export function furnish(...of: Parameters<typeof furnishing>): Furniture {
  const work = furnishing(...of);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

// ------------------------------------------------------------------ shapes

/** The kinds of parked cars, and how common they are: all as long and as wide, so that each fits every place and stops a vehicle in the same way. */
const CAR_BODIES = [['hatchback', 0.45], ['estate', 0.25], ['tall', 0.3]] as const;
export type CarBody = (typeof CAR_BODIES)[number][0];
/** The kind for a number of 0 … 1. */
function bodyOf(v: number): CarBody {
  let left = v;
  for (const [body, share] of CAR_BODIES) if ((left -= share) < 0) return body;
  return 'hatchback';
}

type Outline = readonly [number, number][];
/** How much higher the body is than that of a hatchback, m, and the outline of the windows and of the roof along the car. */
const BODIES: Readonly<Record<CarBody, { lift: number; cabin: Outline; roof: Outline }>> = {
  hatchback: { lift: 0, cabin: [[-1.05, 0.95], [-0.25, 1.42], [1.25, 1.45], [1.95, 1.02]], roof: [[-0.35, 1.43], [0.1, 1.51], [0.9, 1.53], [1.4, 1.49]] },
  estate: { lift: 0, cabin: [[-1.05, 0.95], [-0.2, 1.4], [1.7, 1.42], [1.98, 1.1]], roof: [[-0.3, 1.41], [0.15, 1.49], [1.4, 1.5], [1.85, 1.46]] },
  tall: { lift: 0.12, cabin: [[-1.15, 0.98], [-0.4, 1.6], [1.6, 1.64], [1.98, 1.2]], roof: [[-0.5, 1.6], [0, 1.7], [1.2, 1.72], [1.75, 1.66]] },
};
const ends = (o: Outline): { from: number; to: number } => ({ from: o[0]![0], to: o[o.length - 1]![0] });

/** From this far on a parked car is drawn with a quarter of its triangles, m. */
const FAR_CAR = 70;

/** The painted shells of a car and its glass, with so many sides. */
function carShells(kind: CarBody, ring: number, along: number): { body: BufferGeometry; roof: BufferGeometry; cabin: BufferGeometry } {
  const { lift, cabin: glass, roof: over } = BODIES[kind];
  const top: Outline = [[-2.05, 0.66], [-1.85, 0.8], [-0.95, 0.96], [1.75, 1.0], [2.05, 0.9]];
  const body = loft(
    {
      from: -2.05,
      to: 2.05,
      half: curve([[-2.05, 0.66], [-1.8, 0.82], [-1.2, 0.87], [1.3, 0.87], [1.85, 0.83], [2.05, 0.74]]),
      bottom: curve([[-2.05, 0.36], [-1.75, 0.22], [1.7, 0.22], [2.05, 0.4]]),
      top: curve(top.map(([z, y]) => [z, y + lift])),
      round: 0.32,
    },
    Math.round(14 * along),
    ring,
  );
  const { from, to } = ends(glass);
  const cabin = loft({ from, to, half: curve([[from, 0.74], [-0.2, 0.68], [1.3, 0.67], [to, 0.72]]), bottom: () => 0.82, top: curve([...glass]), round: 0.36 }, Math.round(10 * along), ring);
  const roof = loft({ ...ends(over), half: () => 0.63, bottom: () => over[0]![1] - 0.13, top: curve([...over]), round: 0.4 }, Math.round(6 * along), ring);
  return { body, roof, cabin };
}

/** A car for the distance, in one piece: glass and wheels are so dark that the colour of the car does not show on them. */
export function farCarGeometry(kind: CarBody): BufferGeometry {
  const { body, roof, cabin } = carShells(kind, 8, 0.4);
  const wheels = [-1.3, 1.28].map((z) => coloured(new CylinderGeometry(0.31, 0.31, 1.8, 6).rotateZ(Math.PI / 2).translate(0, 0.31, z), [0.012, 0.012, 0.013]));
  return mergeGeometries([coloured(body, [1, 1, 1]), coloured(roof, [1, 1, 1]), coloured(cabin, [0.018, 0.022, 0.027]), ...wheels])!;
}

/** A plain car, its nose towards −z, its wheels on y = 0: what is painted, and the rest (glass, wheels, lamps). */
export function parkedCarGeometry(kind: CarBody = 'hatchback'): { paint: BufferGeometry; trim: BufferGeometry } {
  const { body, roof, cabin } = carShells(kind, 12, 1);
  const trim: BufferGeometry[] = [coloured(cabin, [0.018, 0.022, 0.027])];
  for (const [x, z] of [[-0.8, -1.3], [0.8, -1.3], [-0.8, 1.28], [0.8, 1.28]] as const) {
    trim.push(coloured(new CylinderGeometry(0.31, 0.31, 0.2, 12).rotateZ(Math.PI / 2).translate(x, 0.31, z), [0.012, 0.012, 0.013]));
    trim.push(coloured(new CylinderGeometry(0.18, 0.18, 0.22, 8).rotateZ(Math.PI / 2).translate(x, 0.31, z), [0.3, 0.31, 0.33]));
  }
  for (const x of [-0.56, 0.56]) {
    trim.push(coloured(new BoxGeometry(0.3, 0.13, 0.16).translate(x, 0.68, -1.93), [0.75, 0.77, 0.8]));
    trim.push(coloured(new BoxGeometry(0.2, 0.24, 0.12).translate(x * 1.12, 0.78, 1.98), [0.35, 0.012, 0.01]));
    trim.push(coloured(new BoxGeometry(0.14, 0.11, 0.1).translate(x * 1.62, 0.98, -0.62), [0.02, 0.02, 0.022]));
  }
  // bumpers' dark foot, and the number plates
  trim.push(coloured(new BoxGeometry(1.2, 0.12, 0.1).translate(0, 0.36, -2.02), [0.02, 0.02, 0.022]));
  for (const z of [-2.06, 2.06]) trim.push(coloured(new BoxGeometry(0.48, 0.11, 0.03).translate(0, 0.52, z), [0.7, 0.7, 0.68]));
  return { paint: mergeGeometries([coloured(body, [1, 1, 1]), coloured(roof, [1, 1, 1])])!, trim: mergeGeometries(trim)! };
}

/** How wide the lines of a car park are, m. */
const BAY_LINE = 0.12;
/** The two sides of a place in a car park, looking along its heading. */
const SIDES = [['left', -1], ['right', 1]] as const;

/** The white lines of a place in a car park, each in two pieces, so that they lie on ground that bends. */
function bayLines(o: MapObject, hx: number, hz: number, terrain: (x: number, z: number) => number | undefined): Strip[] {
  const { length = PLACE.length, width = PLACE.width } = o;
  return SIDES.flatMap(([side, sign]) => {
    if (o.lines !== side && o.lines !== 'both') return [];
    const pts = [-0.5, 0, 0.5].map((k) => {
      const [x, z] = [o.x + hx * k * length - (hz * sign * width) / 2, o.z + hz * k * length + (hx * sign * width) / 2];
      return { x, z, y: terrain(x, z) };
    });
    return pts.slice(1).flatMap((b, i): Strip[] => {
      const a = pts[i]!;
      if (a.y === undefined || b.y === undefined) return [];
      return [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2, dx: (b.x - a.x) / 2, dy: (b.y - a.y) / 2, dz: (b.z - a.z) / 2 }];
    });
  });
}

/** The paint of a crossing, times the worn white of a bar: Swiss road yellow, a little worn. */
const WHITE = new Color(1, 1, 1);
const YELLOW = new Color(1.02, 0.63, 0.11);

/** A painted bar 2 m long along z, lying on the street. */
export function barGeometry(width: number = ZEBRA.width): BufferGeometry {
  return coloured(new PlaneGeometry(width, 2).rotateX(-Math.PI / 2).translate(0, 0.015, 0), [0.62, 0.62, 0.6]);
}

/** Car colours and how common they are: mostly white, grey and black, as on any street. */
const PAINTS: readonly (readonly [number, number])[] = [
  [0xe9e9e6, 0.22],
  [0xb4b7ba, 0.17],
  [0x6a6e73, 0.17],
  [0x17181a, 0.17],
  [0x23406b, 0.1],
  [0x9c1c1b, 0.08],
  [0x6f5f4a, 0.04],
  [0x2f4a38, 0.03],
  [0x4d8bb0, 0.02],
];
const paintOf = (v: number, out: Color): Color => {
  let left = v * PAINTS.reduce((s, p) => s + p[1], 0);
  for (const [c, share] of PAINTS) {
    left -= share;
    if (left <= 0) return out.setHex(c);
  }
  return out.setHex(PAINTS[0]![0]);
};

// ------------------------------------------------------------------ the layer

export interface StreetSource {
  roads: RoadNetwork;
  ground: (x: number, z: number) => StreetGround | undefined;
  terrain: (x: number, z: number) => number | undefined;
  /** The mapped objects loaded, with the roads of their tiles. */
  mapped?: StreetObjects | undefined;
  /** Where pedestrian crossings are yellow (in-switzerland.ts); absent: nowhere. */
  yellowAt?: (x: number, z: number) => boolean;
  /** The player's crossings, and the places where the player hid one. */
  crossings?: readonly PlacedCrossing[];
  /** The place of the scene in the map, which seeds what is guessed; absent: the scene is the map. */
  origin?: MapOrigin;
  /** Changes when roads, land cover or terrain are loaded, and when the player changes a crossing. */
  version: () => number;
  /** The ground's noise (`GroundLook.detailB`), so that the pavements have the shade of the ground around them. */
  detail?: () => Texture | undefined;
}

/** The kinds of obstacles this layer draws. */
export type StreetRules = Pick<ObstacleRules, 'parkedCars' | 'streetLamps' | 'streetFurniture'>;

const nothing = (): Furniture => ({ cars: [], lamps: [], kerbs: [], bars: [], bays: [], ...noFurniture() });

/** The instanced meshes: what each draws, how many it has room for at first, and whether it throws a shadow. */
const MESHES = [
  { name: 'car-paint', list: 'cars', body: 'hatchback', room: 128, shadow: true },
  { name: 'car-trim', list: 'cars', body: 'hatchback', room: 128, shadow: false },
  { name: 'estate-paint', list: 'cars', body: 'estate', room: 64, shadow: true },
  { name: 'estate-trim', list: 'cars', body: 'estate', room: 64, shadow: false },
  { name: 'tall-paint', list: 'cars', body: 'tall', room: 64, shadow: true },
  { name: 'tall-trim', list: 'cars', body: 'tall', room: 64, shadow: false },
  { name: 'car-far', list: 'cars', body: 'hatchback', far: true, room: 64, shadow: true },
  { name: 'estate-far', list: 'cars', body: 'estate', far: true, room: 64, shadow: true },
  { name: 'tall-far', list: 'cars', body: 'tall', far: true, room: 64, shadow: true },
  { name: 'lamps', list: 'lamps', room: 64, shadow: true },
  { name: 'crossings', list: 'bars', room: 128, shadow: false },
  { name: 'parking-lines', list: 'bays', room: 256, shadow: false },
  { name: 'traffic-lights', list: 'signals', room: 32, shadow: true },
  { name: 'benches', list: 'benches', room: 64, shadow: true },
  { name: 'fountains', list: 'fountains', room: 16, shadow: true },
  { name: 'bus-stops', list: 'stops', room: 16, shadow: true },
  { name: 'bus-shelters', list: 'shelters', room: 16, shadow: true },
] as const satisfies readonly { name: string; list: keyof Furniture; body?: CarBody; far?: true; room: number; shadow: boolean }[];
type MeshName = (typeof MESHES)[number]['name'];
const CAR_MESHES: Readonly<Record<CarBody, Record<'near' | 'far', readonly MeshName[]>>> = {
  hatchback: { near: ['car-paint', 'car-trim'], far: ['car-far'] },
  estate: { near: ['estate-paint', 'estate-trim'], far: ['estate-far'] },
  tall: { near: ['tall-paint', 'tall-trim'], far: ['tall-far'] },
};
/** The kinds of street-furniture.ts, whose shapes all look towards −z. */
const isFurniture = (kind: keyof Furniture): kind is keyof StreetFurniture => kind in noFurniture();

/** The lists of `Furniture` whose things two circles can both have. */
const KINDS_OF_THINGS = Object.keys(nothing()) as (keyof Furniture)[];
/** What stands in a circle goes at most this far beyond its reach, m. */
const BEYOND = 20;

/** What stands around one camera, and its meshes. */
class Circle {
  /** Each is made when there is something to draw, and again with more room when full. */
  readonly meshes = new Map<MeshName, InstancedMesh>();
  /** The traffic lights have a shape of their own, whose instances have the phases. */
  readonly signals = signalGeometry();
  /** The kerbs and pavements, made anew each time. */
  kerbs: Mesh | undefined;
  /** All that can stand around the camera, and what of it the rules draw. */
  all: Furniture = nothing();
  items: Furniture = this.all;
  /** The camera when they were placed. */
  readonly last = new Vector3(Infinity, 0, 0);
  /** The search that goes on, and the camera, the version and the time when it began. */
  search: { work: ReturnType<typeof furnishing>; eye: Vector3; version: number; time: number } | undefined;
  version = -1;
  reach = 0;
  time = -Infinity;
  /** They were placed again, and not drawn since. */
  fresh = false;
  /** Another circle met this one when it was last drawn. */
  shares = false;

  meets(o: Circle): boolean {
    return this !== o && !!this.reach && !!o.reach && Math.hypot(this.last.x - o.last.x, this.last.z - o.last.z) < this.reach + o.reach + 2 * BEYOND;
  }

  clear(): void {
    this.search = undefined;
    this.items = this.all = nothing();
    this.reach = 0;
    this.last.x = Infinity;
    for (const m of this.meshes.values()) m.visible = false;
    this.dropKerbs();
  }

  dropKerbs(): void {
    this.kerbs?.removeFromParent();
    this.kerbs?.geometry.dispose();
    this.kerbs = undefined;
  }

  dispose(): void {
    for (const m of this.meshes.values()) m.removeFromParent().dispose();
    this.meshes.clear();
    this.dropKerbs();
    this.signals.dispose();
  }
}

export class StreetLife implements TrunkSource {
  readonly root = new Group();
  private readonly materials: Readonly<Record<MeshName, Material>>;
  private readonly geometries: Readonly<Record<Exclude<MeshName, 'traffic-lights'>, BufferGeometry>>;
  /** The ground's noise, for the pavements. */
  private readonly detail: { value: Texture | null } = { value: null };
  private readonly kerbLook = kerbMaterial(this.detail);
  /** One for each camera, in their order. */
  private readonly circles: Circle[] = [];
  /** The clock of the traffic lights, as a part of their cycle. */
  private readonly cycle = { value: 0 };
  private rules: StreetRules = { parkedCars: { share: 1, solid: true }, streetLamps: { share: 1, solid: true }, streetFurniture: { share: 1, solid: true } };
  private origin = NO_ORIGIN;
  private raised = true;

  /** `fade`: patches the materials like the rest of the world (lighting.ts); `light`: the lamps' light, black by day. */
  constructor(fade?: (m: Material) => void, light: { value: Vector3 } = { value: new Vector3() }) {
    this.root.name = 'street-life';
    still(this.root);
    const [car, estate, tall] = [parkedCarGeometry('hatchback'), parkedCarGeometry('estate'), parkedCarGeometry('tall')];
    const paint = new MeshPhongMaterial({ vertexColors: true, specular: 0x555555, shininess: 70, name: 'car-paint' });
    const trim = new MeshPhongMaterial({ vertexColors: true, specular: 0x8a9099, shininess: 90, name: 'car-trim' });
    // paint on the road, which itself lies a little in front of the ground in depth
    const lines = new MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, name: 'crossings' });
    this.geometries = {
      'car-paint': car.paint,
      'car-trim': car.trim,
      'estate-paint': estate.paint,
      'estate-trim': estate.trim,
      'tall-paint': tall.paint,
      'tall-trim': tall.trim,
      'car-far': farCarGeometry('hatchback'),
      'estate-far': farCarGeometry('estate'),
      'tall-far': farCarGeometry('tall'),
      lamps: lampGeometry(),
      crossings: barGeometry(),
      'parking-lines': barGeometry(BAY_LINE),
      benches: benchGeometry(),
      fountains: fountainGeometry(),
      'bus-stops': stopGeometry(),
      'bus-shelters': shelterGeometry(),
    };
    const plain = new MeshLambertMaterial({ vertexColors: true, name: 'street-furniture' });
    this.materials = {
      'car-paint': paint,
      'car-trim': trim,
      'estate-paint': paint,
      'estate-trim': trim,
      'tall-paint': paint,
      'tall-trim': trim,
      'car-far': paint,
      'estate-far': paint,
      'tall-far': paint,
      lamps: new MeshLambertMaterial({ vertexColors: true, name: 'lamps' }),
      crossings: lines,
      'parking-lines': lines,
      'traffic-lights': new MeshLambertMaterial({ vertexColors: true, name: 'traffic-lights' }),
      benches: plain,
      fountains: plain,
      'bus-stops': plain,
      'bus-shelters': plain,
    };
    wearPaint(lines);
    mirrorSky(paint, 0.05, 0.75);
    mirrorSky(trim, 0.1, 0.75);
    shineAtNight(this.materials.lamps, light);
    lightSignals(this.materials['traffic-lights'], this.cycle);
    // (kerbs, crossings and the lines of car parks are part of the street, which stays clear)
    fade?.(this.kerbLook);
    for (const m of new Set(Object.values(this.materials))) {
      if (m !== lines) snowOn(m);
      fade?.(m);
    }
  }

  /** How many of each kind are drawn. */
  get count(): Record<keyof Furniture, number> {
    return Object.fromEntries(KINDS_OF_THINGS.map((kind) => [kind, this.circles.reduce((n, c) => n + c.items[kind].length, 0)])) as Record<keyof Furniture, number>;
  }

  /** Whether what stands is from all that is loaded now. */
  current(src: StreetSource): boolean {
    const version = src.version();
    return this.circles.every((c) => c.version === version || !c.reach);
  }

  /** Whether kerbs with raised pavements run along the streets, at the qualities that have them: from the next search on. */
  get pavements(): boolean {
    return this.raised;
  }
  set pavements(on: boolean) {
    if (on === this.raised) return;
    this.raised = on;
    for (const c of this.circles) Object.assign(c, { search: undefined, version: -1, time: -Infinity });
  }

  /** The time of the traffic lights, ms. */
  setTime(now: number): void {
    this.cycle.value = (now / 1000 / CYCLE.seconds) % 1;
  }

  /** Puts the cars and lamps around the cameras; cheap while each stays within `REFRESH` m and nothing new is loaded (`force`: in any case). */
  update(eyes: readonly Point3Like[], quality: Quality, src: StreetSource, now: number, force = false): void {
    let changed = false;
    while (this.circles.length > eyes.length) {
      this.circles.pop()!.dispose();
      changed = true;
    }
    for (let i = 0; i < eyes.length; i++) if (this.furnish(this.circle(i), eyes[i]!, quality, src, now, force)) changed = true;
    if (changed) this.share();
  }

  /** Puts them around `eye` now, for the camera at the place `index`; what the others have stays. */
  place(index: number, eye: Point3Like, quality: Quality, src: StreetSource, now: number): void {
    if (this.furnish(this.circle(index), eye, quality, src, now, true)) this.share();
  }

  private circle(index: number): Circle {
    while (this.circles.length <= index) this.circles.push(new Circle());
    return this.circles[index]!;
  }

  /** Looks up what stands around `eye` when it is time; whether that changed. */
  private furnish(c: Circle, eye: Point3Like, quality: Quality, src: StreetSource, now: number, force: boolean): boolean {
    const reach = STREET_REACH[quality];
    if (!reach) {
      if (!c.reach) return false;
      c.clear();
      return true;
    }
    // kerbs, crossings and lines are detail of medium and high: they do not collide
    const plain = quality === 'low' || quality === 'lowest';
    const begin = (): void => {
      this.origin = src.origin ?? NO_ORIGIN;
      this.detail.value = src.detail?.() ?? null;
      c.search = { work: furnishing(src.roads, eye.x, eye.z, reach, src.ground, src.terrain, src.mapped, src.yellowAt, this.origin, src.crossings, this.raised && !plain), eye: new Vector3().copy(eye), version: src.version(), time: now };
    };
    // the first time, and with another reach, all at once
    const whole = force || reach !== c.reach;
    if (whole) begin();
    else if (!c.search) {
      const moved = Math.hypot(eye.x - c.last.x, eye.z - c.last.z) > REFRESH;
      // while tiles stream in, not after each of them
      if (moved || (src.version() !== c.version && now - c.time >= 400)) begin();
    }
    const { search } = c;
    if (!search) return false;
    const until = whole ? Infinity : performance.now() + SLICE;
    let step = search.work.next();
    while (!step.done && performance.now() < until) step = search.work.next();
    if (!step.done) return false;
    c.search = undefined;
    c.last.copy(search.eye);
    c.version = search.version;
    c.time = search.time;
    c.reach = reach;
    c.fresh = true;
    c.all = step.value;
    if (plain) c.all = { ...c.all, bars: [], bays: [] };
    return true;
  }

  /** Draws the circles that changed, and those that met or meet another one: what both have goes from one to the other. */
  private share(): void {
    for (const c of this.circles) {
      const shares = this.circles.some((o) => c.meets(o));
      if (c.reach && (c.fresh || shares || c.shares)) this.applyRules(c, shares);
      c.fresh = false;
      c.shares = shares;
    }
  }

  /** What of the cars and lamps is drawn and stops the vehicle: at once, also while the camera stands still. */
  setRules(rules: StreetRules): void {
    const was = this.rules;
    this.rules = { parkedCars: rules.parkedCars, streetLamps: rules.streetLamps, streetFurniture: rules.streetFurniture };
    // nothing placed yet: the next `update` follows the rules
    if ((Object.keys(was) as (keyof StreetRules)[]).some((k) => was[k].share !== this.rules[k].share || was[k].offCrossings !== this.rules[k].offCrossings)) for (const c of this.circles) if (c.reach) this.applyRules(c, c.shares);
  }

  /** `shares`: without what a circle whose camera is nearer has too. */
  private applyRules(c: Circle, shares: boolean): void {
    const { parkedCars, streetLamps, streetFurniture } = this.rules;
    const all = shares ? this.ownOf(c) : c.all;
    const kept = <T extends { x: number; z: number }>(list: T[], share: number): T[] => (share >= 1 ? list : list.filter((i) => keeps(i, share, this.origin)));
    c.items = { ...all, cars: kept(parkedCars.offCrossings ? all.cars.filter((car) => !car.onCrossing) : all.cars, parkedCars.share), lamps: kept(all.lamps, streetLamps.share) };
    // (a shelter goes with its stop: all of these or none)
    if (!streetFurniture.share) Object.assign(c.items, noFurniture());
    this.fill(c);
  }

  /** What of a circle no other one with a nearer camera has too; at the same distance the first one has it. A thing has the same place in all of them. */
  private ownOf(c: Circle): Furniture {
    const index = this.circles.indexOf(c);
    const others = this.circles.flatMap((o, i) => (c.meets(o) ? [{ last: o.last, all: o.all, first: i < index }] : []));
    const own = (kind: keyof Furniture): { x: number; z: number }[] => {
      const list: readonly { x: number; z: number }[] = c.all[kind];
      const theirs = others.map(({ last, all, first }) => ({ last, first, places: new Set((all[kind] as readonly { x: number; z: number }[]).map((o) => `${o.x} ${o.z}`)) }));
      return list.filter(({ x, z }) => {
        const d = Math.hypot(x - c.last.x, z - c.last.z);
        return !theirs.some(({ last, first, places }) => {
          const away = Math.hypot(x - last.x, z - last.z);
          return (away < d || (away === d && first)) && places.has(`${x} ${z}`);
        });
      });
    };
    return Object.fromEntries(KINDS_OF_THINGS.map((kind) => [kind, own(kind)])) as unknown as Furniture;
  }

  /** The mesh of a kind with room for `count`. */
  private meshOf({ meshes, signals }: Circle, name: MeshName, count: number, room: number, shadow: boolean): InstancedMesh {
    const old = meshes.get(name);
    if (old && count <= old.instanceMatrix.count) return old;
    old?.removeFromParent().dispose();
    const size = Math.max(room, Math.ceil(count * 1.5));
    const geometry = name === 'traffic-lights' ? signals : this.geometries[name];
    if (name === 'traffic-lights') {
      // (three.js keeps the buffers of the attributes it knew: they go with the geometry's)
      geometry.dispose();
      geometry.setAttribute(PHASE, new InstancedBufferAttribute(new Float32Array(size), 1));
    }
    const m = new InstancedMesh(geometry, this.materials[name], size);
    m.name = name;
    m.matrixAutoUpdate = false;
    m.castShadow = shadow;
    m.receiveShadow = true;
    this.root.add(m);
    meshes.set(name, m);
    return m;
  }

  private fill(circle: Circle): void {
    const { items, last, meshes: drawn } = circle;
    const { cars, lamps, kerbs, bars, bays, signals } = items;
    const sphere = new Sphere(last.clone(), circle.reach * 1.5);
    const bodies: Record<CarBody, Record<'near' | 'far', Parked[]>> = { hatchback: { near: [], far: [] }, estate: { near: [], far: [] }, tall: { near: [], far: [] } };
    for (const c of cars) bodies[c.body][Math.hypot(c.x - last.x, c.z - last.z) < FAR_CAR ? 'near' : 'far'].push(c);
    for (const { name, list, room, shadow, ...of } of MESHES) {
      const { length } = 'body' in of ? bodies[of.body]['far' in of ? 'far' : 'near'] : items[list];
      if (!length && !drawn.has(name)) continue;
      const mesh = this.meshOf(circle, name, length, room, shadow);
      mesh.count = length;
      mesh.visible = length > 0;
      mesh.boundingSphere = sphere;
      mesh.instanceMatrix.needsUpdate = true;
    }
    const m = new Matrix4();
    const side = new Vector3();
    const up = new Vector3();
    const back = new Vector3();
    const colour = new Color();
    const posts = drawn.get('lamps');
    for (const { body, at } of CAR_BODIES.flatMap(([body]) => (['near', 'far'] as const).map((at) => ({ body, at })))) {
      const meshes = CAR_MESHES[body][at].map((name) => drawn.get(name)!);
      bodies[body][at].forEach((c, i) => {
        back.set(-c.dx, -c.dy, -c.dz);
        side.set(0, 1, 0).cross(back).normalize();
        up.crossVectors(back, side);
        m.makeBasis(side, up, back).setPosition(c.x, c.y, c.z);
        for (const mesh of meshes) mesh.setMatrixAt(i, m);
        // (the first one is painted)
        meshes[0]!.setColorAt(i, paintOf(c.paint, colour));
      });
    }
    lamps.forEach((l, i) => {
      m.makeBasis(side.set(l.dx, 0, l.dz), up.set(0, 1, 0), back.set(-l.dz, 0, l.dx)).setPosition(l.x, l.y, l.z);
      posts!.setMatrixAt(i, m);
    });
    const lay = (name: MeshName, list: readonly Strip[]): void =>
      list.forEach((k, i) => {
        // along z with its length, across as its tilt says
        back.set(k.dx, k.dy, k.dz);
        side.set(0, 1, 0).cross(back).normalize();
        if (k.tilt) side.setY(k.tilt).normalize();
        up.crossVectors(back, side).normalize();
        drawn.get(name)!.setMatrixAt(i, m.makeBasis(side, up, back).setPosition(k.x, k.y, k.z));
      });
    circle.dropKerbs();
    if (kerbs.length) {
      const mesh = (circle.kerbs = still(new Mesh(kerbShape(kerbs), this.kerbLook)));
      mesh.name = 'kerbs';
      mesh.geometry.boundingSphere = sphere;
      mesh.receiveShadow = true;
      this.root.add(mesh);
    }
    lay('crossings', bars);
    lay('parking-lines', bays);
    bars.forEach((b, i) => drawn.get('crossings')!.setColorAt(i, b.yellow ? YELLOW : WHITE));
    for (const { name, list } of MESHES)
      if (isFurniture(list))
        items[list].forEach((s, i) => {
          // looking along −z
          m.makeBasis(side.set(-s.dz, 0, s.dx), up.set(0, 1, 0), back.set(-s.dx, 0, -s.dz)).setPosition(s.x, s.y, s.z);
          drawn.get(name)!.setMatrixAt(i, m);
        });
    if (signals.length) {
      const phase = circle.signals.getAttribute(PHASE) as InstancedBufferAttribute;
      signals.forEach((s, i) => phase.setX(i, s.phase));
      phase.needsUpdate = true;
    }
    for (const mesh of drawn.values()) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  trunksNear(x: number, z: number, reach: number, visit: (x: number, z: number, y0: number, y1: number, r: number) => void): void {
    for (const { items } of this.circles) {
      if (this.rules.parkedCars.solid) for (const c of items.cars) {
        if (Math.abs(c.x - x) > reach + 3 || Math.abs(c.z - z) > reach + 3) continue;
        for (const e of [-1.15, 1.15]) visit(c.x + c.dx * e, c.z + c.dz * e, c.y, c.y + 1.45, 0.9);
      }
      if (this.rules.streetLamps.solid) for (const l of items.lamps) if (Math.abs(l.x - x) <= reach + 1 && Math.abs(l.z - z) <= reach + 1) visit(l.x, l.z, l.y, l.y + 7.5, 0.14);
      if (this.rules.streetFurniture.solid) postsOf(items, x, z, reach, visit);
    }
  }

  dispose(): void {
    for (const c of this.circles.splice(0)) c.dispose();
    for (const g of Object.values(this.geometries)) g.dispose();
    for (const m of new Set(Object.values(this.materials))) m.dispose();
    this.kerbLook.dispose();
  }
}
