/**
 * The field `garage` of `object.json` (docs/make-an-object.md, "An underground garage"): an underground garage as numbers,
 * the limits of its check (garage.ts) and its key. `viewer/src/object-garage.ts` makes the garage of the engine from it.
 * Browser-safe.
 *
 * All points are [x, z] in metres in the frame of the object, seen from above, as in `collision`; with `at` and `turn`,
 * in a frame of its own in it. Angles are degrees against the clock: 0 points to +x, 90 to -z (the back). So the point of a
 * circle at the angle a is [x + r * cos(a), z - r * sin(a)].
 *
 * People keep these files for ever, so this grows only in one way: a new shape in `ways`, or a new optional field. The
 * check refuses a shape or a field that it does not know: an older game then never opens a garage that it understands only
 * in part, and the key of a garage without the new field stays as it was.
 */
import { sha256Plain } from '../../viewer/src/sha256.ts';
import type { ObjectPlace } from './standard.ts';

type Point = readonly [x: number, z: number];
type Angles = readonly [from: number, to: number];

/** A corner, or an arc around a point. */
export type GarageCorner = Point | { around: Point; radius: number; from: number; to: number };

/** Parking places side by side: their open ends lie on the line, and they reach `length` to the left of it, seen from above on the way from `from` to `to`. */
export interface GarageRow {
  from: Point;
  to: Point;
  count: number;
  length: number;
  /** A solid pillar at the open end after each so many places (none without). */
  pillarEvery?: number;
}

export interface ObjectGarageFloor {
  /** How far the floor lies below the height 0 of the object, m; negative when it is above it. */
  depth: number;
  /** Free height, m. */
  clear: number;
  /** Corners and arcs around the hall, in either direction. */
  outline: readonly GarageCorner[];
  rows?: readonly GarageRow[];
  /** Rows of long lamps that go along x: the z of each. */
  lamps?: readonly number[];
}

/** One lane or more in a line, from the ground down to the edge of a floor. */
export interface StraightWay {
  shape: 'straight';
  from: Point;
  to: Point;
  width: number;
  /** Its number in `floors`; the first is 0. */
  floor: number;
}

/** A road as high as the floor of a hall, from the open ground at the side of a hill (or in front of a building) to the edge of the floor. It is open to the sky. */
export interface LevelWay {
  shape: 'level';
  from: Point;
  to: Point;
  width: number;
  /** Its number in `floors`; the first is 0. */
  floor: number;
}

/** Two lanes on one spiral in a disc beside the halls, down against the clock, from the ground to each floor in turn. */
export interface RoundWay {
  shape: 'round';
  around: Point;
  /** Radii: the wall in the middle, the line between the lanes, the outer wall. */
  core: number;
  divider: number;
  outside: number;
  /** The flat part at the ground, where one drives in. */
  top: Angles;
  /** The flat part at every floor, where one drives into the hall. */
  landing?: Angles;
  /** Instead of `landing`, when the halls lie on different sides of the ramp: one for each floor. */
  landings?: readonly Angles[];
  /** The ground stays closed over the part of the disc to the left of this line, seen from above. */
  street?: { from: Point; to: Point };
  /** Width of a flat rim around the hole, m. */
  rim?: number;
}

/** A way in for vehicles. New shapes come here. */
export type GarageWay = StraightWay | LevelWay | RoundWay;
export const WAY_SHAPES = ['straight', 'level', 'round'] as const satisfies readonly GarageWay['shape'][];

/** A straight ramp inside the halls, from the floor above `floor` down to it: it lies in both halls, and the game makes the hole and the low walls around it. */
export interface FloorRamp {
  /** On the floor above, and on `floor`. */
  from: Point;
  to: Point;
  width: number;
  /** Its number in `floors`, from 1: the floor where it ends. */
  floor: number;
}

/** Stairs from the ground to every floor, a box with one flight for each beside the other. */
export interface GarageStair {
  /** The middle of the box, and its size along x and z. */
  at: Point;
  width: number;
  length: number;
  /** The side of the box where one comes out at the ground. */
  up: (typeof STAIR_SIDES)[number];
}
export const STAIR_SIDES = ['+z', '-z'] as const;

export interface ObjectGarage {
  /** Its own frame in that of the object: the middle, and how far it is turned against the clock, degrees. Default: [0, 0] and 0. */
  at?: Point;
  turn?: number;
  /** The height of the ground over the garage above the height 0 of the object, m. Default: 0. */
  ground?: number;
  /** From the highest to the deepest. */
  floors: readonly ObjectGarageFloor[];
  ways: readonly GarageWay[];
  ramps?: readonly FloorRamp[];
  stairs?: readonly GarageStair[];
  /** The height of the low walls around the openings, m; 0: the object has its own. */
  parapet: number;
  /** Areas where walls of the map are gone. */
  noWalls?: readonly (readonly Point[])[];
}

type Range = readonly [min: number, max: number];
export const GARAGE_LIMITS = {
  /** The steepest ramp, height by length, in the middle of its steepest lane: real garages have up to 15 to 20 %. */
  slope: 0.2,
  /** A lane, m: a car of the game is up to 2.1 m wide. */
  lane: 2.5,
  /** A lane in a curve: a long car needs about 2.9 m there. */
  roundLane: 3,
  /** The middle of the inner lane of a round ramp from the middle of the ramp, m: a car of the game turns on 4 m with its wheels at the end. */
  innerRadius: 5,
  /** The shortest level way in, m: it goes from the height of the real ground to that of the hall. */
  level: 3,
  /** The free height, m: the body of a car reaches up to 2.1 m in the game, and stops under a lower door. Above 6 m it is a mistake. */
  clear: [2.1, 6],
  /** The free height at the foot of a straight ramp, m, and how much more for its slope: the car still points down there, and hits the edge of the street in front of it (measured with a car in the game). */
  footClear: 2.2,
  footSlope: 1.3,
  /** The free height of a round ramp under the edge of the street, or under its own beginning, m, for the same reason. */
  edgeClear: 2.2,
  /** Solid parts of the object leave so much free over the ramps, m: a car and what its camera needs. */
  over: 2.3,
  /** And so much in front of a way in and of a stair, m: a car must reach the ramp straight. */
  before: 5,
  beforeStair: 1.5,
  /** Room behind the foot of a ramp, m: a car is up to 4.7 m long. */
  foot: 5,
  /** Real ones have rarely more. Each floor costs triangles. */
  floors: 4,
  /** The deepest floor under the ground, m: four floors with high halls. */
  depth: 20,
  /** The longest side of all, m: the game opens the ground from 700 m on, and everything in it is one mesh. */
  side: 200,
  /** From the object to the nearest part, m: the garage comes and goes with its object. */
  away: 100,
  /** The smallest hall, m²: a few cars that can turn. */
  area: 50,
  ways: 4,
  /** From floor to floor: one down and one up between each two. */
  ramps: 6,
  stairs: 4,
  /** On one floor. */
  rows: 40,
  places: 100,
  /** Of an outline, and as points when the arcs are drawn: the check compares each with each. */
  corners: 64,
  points: 400,
  /** A parking place, m: from a motorbike to a van. */
  placeWidth: [0.8, 6],
  placeLength: [1.8, 8],
  /** Steps of 17 cm need 23 cm each: height by length. A flight is as wide as a person needs, a room as wide as its door and walls. */
  stairSlope: 0.75,
  flight: 1,
  stairWidth: 1.5,
  /** More than this hides the car from the camera. */
  parapet: [0, 1.5],
  rim: [0, 5],
  /** Areas without walls of the map, and how far they reach over the garage, m: they are for the walls of the garage itself. */
  noWalls: 8,
  noWallsOver: 5,
} as const satisfies Record<string, number | Range>;

/** Every so many parts of a metre or a degree count for the key: numbers that differ by less are the same garage. */
const PARTS = 1000;
/** What a field that is left out means. */
const DEFAULTS: Readonly<Record<string, string>> = { at: '[0,0]', turn: '0', ground: '0', rows: '[]', lamps: '[]', ramps: '[]', stairs: '[]', noWalls: '[]', rim: '0' };
const TURNS = new Set(['turn', 'heading']);

/** Always the same text for the same garage. Only sums and roundings: a sine can differ in its last digit between browsers. */
function plain(value: unknown, field = ''): string {
  if (typeof value === 'number') {
    const n = Math.round(value * PARTS);
    // (+ 0: never "-0")
    return String((TURNS.has(field) ? ((n % (360 * PARTS)) + 360 * PARTS) % (360 * PARTS) : n) + 0);
  }
  if (Array.isArray(value)) return `[${value.map((v) => plain(v)).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  const fields = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .map(([name, v]) => [name, plain(v, name)] as const)
    .filter(([name, text]) => DEFAULTS[name] !== text)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${fields.map(([name, text]) => `${JSON.stringify(name)}:${text}`).join(',')}}`;
}

/**
 * The key of a garage that passed the check: the same for the same numbers at the same place and height, in every browser and on
 * a server. The name, the model, the colours and `collision` of the object do not count. Undefined: the object has no garage.
 */
export function garageKey({ garage, place }: { garage?: ObjectGarage; place?: ObjectPlace }): string | undefined {
  if (!garage || !place) return undefined;
  const { map, at, heading, height } = place;
  const text = plain({ garage, place: { map, east: at[0], north: at[1], heading, height } });
  return Array.from(sha256Plain(new TextEncoder().encode(text)), (b) => b.toString(16).padStart(2, '0')).join('');
}
