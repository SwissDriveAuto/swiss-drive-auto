/**
 * The layer `objects` of a world package: single objects beside and on the
 * road, one file per road tile (tools/map/README.md, "Street objects").
 * Browser-safe.
 */
import { formatId } from '../../lib/format-id.ts';

export const OBJECTS_FORMAT = formatId('objects');
export const OBJECTS_VERSION = 1;
export const OBJECTS_FILES = 'objects/{x}_{y}.json';

/** The kinds this build writes, in the order of a file. The ids are those of the object catalogue; a reader skips a kind that it does not know. */
export const OBJECT_KINDS = ['crossing', 'street-lamp', 'traffic-light', 'bench', 'fountain', 'bus-stop', 'speed-table', 'speed-hump', 'speed-bump', 'speed-cushion'] as const;
export type PointKind = (typeof OBJECT_KINDS)[number];

/**
 * What lifts a vehicle to slow it down, and its size where OpenStreetMap has none, m (the sources are in
 * tools/map/README.md, "Speed tables and humps"). `length`: along the road, with the ramps; `ramp`: from the road up to
 * the full height. A hump and a bump are round: all ramp. `width`: across the road, absent for the whole road.
 */
export const CALMING = {
  'speed-table': { height: 0.08, length: 8, ramp: 1.5 },
  'speed-hump': { height: 0.08, length: 4, ramp: 2 },
  'speed-bump': { height: 0.04, length: 1.5, ramp: 0.75 },
  'speed-cushion': { height: 0.07, length: 4.5, ramp: 1.2, width: 1.8 },
} as const satisfies Partial<Record<PointKind, { height: number; length: number; ramp: number; width?: number }>>;
export type CalmingKind = keyof typeof CALMING;
export const isCalming = (kind: string): kind is CalmingKind => Object.hasOwn(CALMING, kind);
/**
 * The mapped parking beside the streets (parking.ts), after the other objects: a `parking-space` is the place of one
 * car, a `parking-street` a piece of a street whose parking is mapped, so none is guessed there.
 */
export const PARKING_KINDS = ['parking-space', 'parking-street'] as const;
/** A place in a car park (car-parks.ts) that says no size of its own, m. */
export const PLACE = { length: 5, width: 2.5 } as const;
/** A mapped sports pitch of any sports (pitches.ts), after the others. */
export const PITCH_KIND = 'pitch';
/** A fence of wire at sports courts: only a picture. */
export const PITCH_FENCE_KIND = 'pitch-fence';
/** A running track (tracks.ts): only a picture. */
export const TRACK_KIND = 'running-track';
/**
 * What the parks and playgrounds have (park-objects.ts), after the running tracks: only a picture. `park-ground`: the soft
 * ground of the playgrounds and the paths of the parks in a square of the map, each piece once. `flower-bed`: a mapped one.
 * `play-item`: a piece of playground equipment.
 */
export const PARK_KINDS = ['park-ground', 'flower-bed', 'play-item'] as const;
export type ParkKind = (typeof PARK_KINDS)[number];
export const isPark = (kind: string): kind is ParkKind => (PARK_KINDS as readonly string[]).includes(kind);
/** The playground equipment that is drawn. The ids are those of the object catalogue. */
export const PLAY_ITEMS = ['swing', 'basket-swing', 'slide', 'play-tower', 'climbing-pyramid', 'sandpit', 'seesaw', 'spring-rider', 'roundabout', 'playhouse', 'balance-beam', 'trampoline'] as const;
export type PlayItem = (typeof PLAY_ITEMS)[number];
/** The usual size of each, m: across it and along it (the way that it swings, slides or is walked on). */
export const PLAY_SIZES: Readonly<Record<PlayItem, readonly [width: number, length: number]>> = {
  swing: [3.4, 1.8], 'basket-swing': [2.8, 1.8], slide: [0.7, 3.8], 'play-tower': [1.9, 2.6], 'climbing-pyramid': [4, 4], sandpit: [3, 3], seesaw: [0.6, 3.2], 'spring-rider': [0.5, 0.9], roundabout: [1.8, 1.8], playhouse: [1.6, 1.6], 'balance-beam': [0.3, 3], trampoline: [1.6, 1.6],
};
/** How wide a swing with so many seats is, m. */
export const swingWidth = (seats: number): number => 1 + 1.2 * seats;
/** What the ground of a playground or a path is made of. `chips`: bark and chips of wood; `rubber`: any soft plastic floor; `slabs`: stones and slabs. */
export const PARK_SURFACES = ['chips', 'rubber', 'sand', 'gravel', 'asphalt', 'slabs'] as const;
export type ParkSurface = (typeof PARK_SURFACES)[number];
/** What an airport has (airports.ts), after the others: only a picture, but for the `paving`, where a car drives as on a road, and the `airport-fence`, which stops it. */
export const AIRPORT_KINDS = ['runway', 'taxi-lines', 'paving', 'holding-line', 'aircraft', 'boarding-bridge', 'airport-lights', 'windsock', 'airport-fence'] as const;
export type AirportKind = (typeof AIRPORT_KINDS)[number];
export const isAirport = (kind: string): kind is AirportKind => (AIRPORT_KINDS as readonly string[]).includes(kind);
export type ObjectKind = PointKind | (typeof PARKING_KINDS)[number] | typeof PITCH_KIND | typeof PITCH_FENCE_KIND | typeof TRACK_KIND | ParkKind | AirportKind;

/** The lights of an airport. */
export const LIGHT_COLOURS = ['white', 'green', 'red', 'blue', 'yellow'] as const;
export type LightColour = (typeof LIGHT_COLOURS)[number];
/** The parked aircraft, m: a light one with a propeller, an airliner with one aisle and one with two. */
export const AIRCRAFT = {
  small: { length: 8.3, span: 11 },
  medium: { length: 37.6, span: 35.8 },
  large: { length: 63.7, span: 60.3 },
} as const;
export type AircraftSize = keyof typeof AIRCRAFT;
/** The front left door of an airliner, m: behind the nose, beside the middle, and its sill above the ground. */
export const DOOR = { medium: { behind: 5, beside: 1.9, sill: 3.4 }, large: { behind: 8, beside: 2.8, sill: 4.7 } } as const satisfies Partial<Record<AircraftSize, object>>;

/** What a pitch is made of. `tartan`: any soft or painted court floor. */
export const PITCH_SURFACES = ['grass', 'artificial', 'asphalt', 'concrete', 'tartan', 'clay', 'sand', 'gravel', 'ice'] as const;
export type PitchSurface = (typeof PITCH_SURFACES)[number];
/** The tag `sport` of a football pitch. */
export const FOOTBALL = 'soccer';
/** A football pitch, m: the sizes between its lines, and how far its turf goes on beyond them. */
export const FOOTBALL_FIELD = { width: [12, 90], length: [18, 120], border: 1.5 } as const;

export interface MapObject {
  kind: string;
  /**
   * The mapped object in OpenStreetMap: `n`, `w` or `r` and its number. Absent: a guessed object. Not unique: a traffic
   * light in the middle of a junction gives one at each arm, a bus stop on the road one on each side with a platform.
   */
  osm?: string;
  /** World frame, m. No height: it is that of the road or of the ground there. */
  x: number;
  z: number;
  /**
   * Radians clockwise from north, seen from above: the direction is (sin, −cos) in (x, z). A crossing: along the
   * road, 0 to π, as a road has two directions. A street lamp: where its light hangs, to the street; absent when no
   * street is near. A traffic light: where its lights point, against the traffic it is for. A bus stop: to its street.
   * A bench: where the people on it look, to the nearest road or path. A fountain has none. A parking space: where the
   * nose of its car points. A piece of a street with mapped parking, a speed table and the like: along it, 0 to π.
   * Playground equipment: along its length, a slide the way down.
   * A pitch and a running track: along its longer side, 0 to π. A runway: from its first end to the second. A holding line: towards the
   * runway. An aircraft: where its nose points. A boarding bridge, whose place is at the door of the aircraft: from there to the terminal. Lights of an airport: where their beam goes; absent when they shine all round.
   */
  heading?: number;
  /** A crossing: false when it has no paint. */
  marked?: false;
  /** A bus stop: it has a shelter, a bench. */
  shelter?: true;
  bench?: true;
  /** A piece of a street with mapped parking, a speed table and the like: how long it is, m; its place is the middle. A pitch: between its lines. A boarding bridge: from the door to the terminal. */
  length?: number;
  /** A speed table and the like: how wide it is across the road, and how high, m. A pitch: its width between its lines. */
  width?: number;
  height?: number;
  /** A parking space in a car park: which of its two long sides have a white line, seen along its `heading`; the place beside it has the other one. Absent: none. Its `length` and `width`, where they are not those of `PLACE`. */
  lines?: 'left' | 'right' | 'both';
  /** A pitch: its sports as OpenStreetMap names them (`soccer`, `basketball`); absent when it does not. */
  sports?: string[];
  /** A pitch: absent when nobody knows it, or when it lies on another one; then the ground stays as it is. */
  surface?: PitchSurface;
  /** A court (courts.ts): how far its floor goes on beyond `length` and `width`, m. */
  border?: number;
  /** A pitch: how many baskets it has, when that is mapped. */
  hoops?: number;
  /** A pitch without a place for its lines, instead of `length` and `width`: its edge, m from its place, not closed. */
  outline?: [x: number, z: number][];
  /** A running track: how many lanes are painted on it; absent when nobody knows where they are. */
  lanes?: number;
  /** A running track with two straights and two half circles, whose `length` and `width` are those of the outer edge of its lanes; absent: a straight one, or one whose lanes nobody knows. */
  round?: true;
  /** A runway: its names at the first and the second end (`14`, `32`, `08L`). Its `length` is that of the paving between its ends. */
  names?: [string, string];
  /** A runway, at its two ends: from the end to the threshold, and the paving for emergencies beyond the end, m. */
  displaced?: [number, number];
  stopway?: [number, number];
  /** A runway: where a longer one crosses it, from and to, m from its middle. */
  gaps?: [number, number][];
  /** Yellow lines: each `[x, z, x, z, …]`, m from its place along the axes of the world. Paving: its rings in the same way, not closed; a hole is a ring too (even–odd). Lights: one list with a point for each. A fence of an airport or of courts: its lines, and its `height`. A running track, when its ground is not what the other values say: the outline and then its holes, not closed, in its own frame (x to the right of its `heading`, z against it). */
  paths?: number[][];
  /** A holding line: what it is before. */
  holding?: 'runway' | 'ils' | 'intermediate';
  /** Lights of an airport: `raised` ones are small lamps above the ground, the others lie in it. */
  colour?: LightColour;
  raised?: true;
  /** An aircraft, or the one at a boarding bridge. */
  size?: AircraftSize;
  /** Flat ground in convex pieces, each `[x, z, x, z, …]`, m from its place along the axes of the world: a flower bed. */
  pieces?: number[][];
  /** The ground of parks: the pieces of each surface. None lies on another. `guessed`: nobody has mapped that surface. */
  grounds?: { surface: ParkSurface; pieces: number[][]; guessed?: true }[];
  /** A piece of playground equipment: what it is, and the seats of a swing. Its `length` and `width` are there when its size is mapped. One without `osm` was made up by the build. */
  item?: PlayItem;
  seats?: number;
  /** The parts of a mapped object that the data do not have and the build made up. `place`: a parking space that a rule laid into its car park (`osm`, when that is mapped there); it must never go to OpenStreetMap. */
  guessed?: ('length' | 'width' | 'height' | 'surface' | 'place')[];
}

export interface ObjectsFile {
  format: typeof OBJECTS_FORMAT;
  version: typeof OBJECTS_VERSION;
  objects: MapObject[];
}
