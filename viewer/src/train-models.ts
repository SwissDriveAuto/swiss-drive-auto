/**
 * The trains a person sees on the lines of Ticino, built in code: the
 * low-floor regional train with the rounded nose (four or six cars) and the
 * low-floor long-distance train of the north-south line (eleven cars, 202 m).
 *
 * `trainModel` gives the cars of a train from front to back and the shapes they
 * share. A shape has its origin at the middle of the car on top of the rail,
 * x forward along the track, y up, in metres. The trains are articulated:
 * two cars meet over a shared bogie, and each brings its half of it and of
 * the bellows. Sizes, doors and windows follow the public data sheets of the
 * maker. No operator's name or logo is on the trains.
 */
import { MeshStandardMaterial, type BufferGeometry } from 'three';
import { TrainMesh, type Point } from './train-mesh.ts';

export type TrainKind = 'regional' | 'long-distance';

/** The colour sets: today's and the earlier look of the regional train; the long-distance train has one so far. */
export const TRAIN_COLORS = { regional: ['standard', 'classic'], 'long-distance': ['standard'] } as const satisfies Record<TrainKind, readonly string[]>;
export type TrainColors = (typeof TRAIN_COLORS)[TrainKind][number];

export interface TrainCar {
  /** From joint to joint; for an end car from the coupler to the joint, in metres. */
  length: number;
  /** Index into `TrainModel.shapes`. */
  shape: number;
  /** The shape is turned round: its front (+x) points to the back of the train. */
  reversed: boolean;
}

/** Shared by every train that uses it: read it, never move, scale, change or dispose it. A caller that needs a changed one clones it. */
export type SharedGeometry = Readonly<BufferGeometry>;

export interface TrainShape {
  readonly near: SharedGeometry;
  /** Under 100 triangles, of the same size. */
  readonly far: SharedGeometry;
}

export interface TrainModel {
  /** From front to back. */
  cars: TrainCar[];
  /** The end car, the middle car and the car with the raised pantograph. Shared by all trains of a kind and colour set, see `SharedGeometry`; `disposeTrainModels` releases them. */
  shapes: readonly TrainShape[];
  /** The whole train, in metres. */
  length: number;
}

export interface TrainOptions {
  /** The regional train has 4 (the default) or 6; the long-distance train always 11. */
  cars?: 4 | 6;
  /** A set of the other kind counts as 'standard'. */
  colors?: TrainColors;
}

/**
 * The largest angle between two cars that the bellows close, in radians. Cars
 * that end on a curve of radius R meet at about their mean length / R: 5.7
 * degrees for the longest pair (22.25 m and 17.5 m) at R = 200 m, the
 * tightest on a main line. With reserve.
 */
export const TIGHTEST_JOINT = (8 * Math.PI) / 180;
/** Each car's bellows go this far over the joint: half the angle at half the width, and a little more. */
const LAP = 1.45 * Math.tan(TIGHTEST_JOINT / 2) + 0.02;

const END = 0;
const MIDDLE = 1;
const PANTOGRAPH = 2;

/** The one material of all trains. */
export const trainMaterial = (): MeshStandardMaterial => new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.05 });

export function trainModel(kind: TrainKind, { cars = 4, colors = 'standard' }: TrainOptions = {}): TrainModel {
  const design = DESIGNS[kind];
  const count = kind === 'regional' ? cars : 11;
  const list = Array.from({ length: count }, (_, i): TrainCar => {
    const end = i === 0 || i === count - 1;
    return { length: end ? design.endLength : design.middleLength, shape: end ? END : i === design.pantographCar ? PANTOGRAPH : MIDDLE, reversed: i > 0 && i >= count / 2 };
  });
  return { cars: list, get shapes() { return shapesOf(kind, colors); }, length: list.reduce((s, c) => s + c.length, 0) };
}

/** The shapes of a kind and colour set: `todo` builds the next geometry, `shapes` holds them all once none is left. */
interface Shapes {
  todo: (() => BufferGeometry)[];
  done: BufferGeometry[];
  shapes?: readonly TrainShape[];
}
const built = new Map<string, Shapes>();

function shapesFor(kind: TrainKind, colors: TrainColors): Shapes {
  const set = (TRAIN_COLORS[kind] as readonly string[]).includes(colors) ? colors : 'standard';
  const key = `${kind},${set}`;
  let s = built.get(key);
  if (!s) {
    const design = DESIGNS[kind];
    const paint = PAINTS[set === 'standard' ? kind : (set as 'classic')];
    // near and far of the end car, the middle car and the one with the pantograph
    const todo = [
      () => endCar(design, paint),
      () => farCar(design, paint, true, false),
      () => middleCar(design, paint, false),
      () => farCar(design, paint, false, false),
      () => middleCar(design, paint, true),
      () => farCar(design, paint, false, true),
    ];
    built.set(key, (s = { todo, done: [] }));
  }
  return s;
}

/** Builds one geometry of a kind, if any is left, and says whether all are there: one a frame, as all of them take some tenths of a second. */
export function buildTrainModel(kind: TrainKind, { colors = 'standard' }: TrainOptions = {}): boolean {
  const s = shapesFor(kind, colors);
  const next = s.todo.shift();
  if (next) {
    const g = next();
    // three.js writes to the geometries themselves (bounds, listeners), so only what they hold is frozen
    Object.freeze(g.attributes);
    s.done.push(g);
  }
  if (!s.todo.length) s.shapes ??= Object.freeze([0, 2, 4].map((i): TrainShape => Object.freeze({ near: s.done[i]!, far: s.done[i + 1]! })));
  return !!s.shapes;
}

function shapesOf(kind: TrainKind, colors: TrainColors): readonly TrainShape[] {
  while (!buildTrainModel(kind, { colors }));
  return shapesFor(kind, colors).shapes!;
}

/** Releases the shapes of all trains, when the game ends. A later `trainModel` builds new ones. */
export function disposeTrainModels(): void {
  for (const { done } of built.values()) for (const g of done) g.dispose();
  built.clear();
}

// Colours

const BLACK = 0x15181b;
const RUBBER = 0x1f2225;
const GLASS = 0x2f3a42;
const STEEL = 0x55595c;
const WHEEL = 0x3a3634;
const LAMP = 0xfff6dc;
const YELLOW = 0xf0c419;

interface Paint {
  body: number;
  /** The grey below the doors. */
  skirt: number;
  roof: number;
  gear: number;
  door: number;
  /** The line along the edge of the roof. */
  edge: number;
  /** The face around the windscreen. */
  face: number;
  /** Behind the face: arcs over the cab, from front to back. */
  arcs?: { near: number; far: number };
}

const PAINTS: Record<TrainKind | 'classic', Paint> = {
  regional: { body: 0xeceded, skirt: 0x43484d, roof: 0x4d5359, gear: 0x6a7076, door: 0xc3161c, edge: 0xeceded, face: 0xdc1f26, arcs: { near: 0x1b5ea9, far: 0x43a832 } },
  classic: { body: 0xf3f3f0, skirt: 0x43484d, roof: 0x4d5359, gear: 0x6a7076, door: 0xc3161c, edge: 0xdc1f26, face: 0xdc1f26 },
  'long-distance': { body: 0xf3f3f0, skirt: 0x2b2f34, roof: 0x353c47, gear: 0x656c74, door: 0xc8161d, edge: 0xdc1f26, face: 0xe0231f },
};

// The two designs. Places along a car are metres back from its front end (`d`).

/** A window or door: from, to, its lower edge. */
type Opening = readonly [from: number, to: number, low?: number];

interface Design {
  endLength: number;
  middleLength: number;
  /** Which car of the train has the raised pantograph. */
  pantographCar: number;
  /** Half the cross-section above the skirt, from the bottom to the crown: height, half width. */
  section: readonly Point[];
  /** The end car can have a higher roof from the cab back to `end`; the sections are the same up to the edge of the roof. */
  hood?: { section: readonly Point[]; end: number };
  nose: {
    /** The cab ends here. */
    seam: number;
    /** Its outline from the side: height, how far the tip is back from the front end. */
    front: readonly Point[];
    /** How square its outline from above is, by height: 2 is an ellipse, more is squarer. */
    round: (y: number) => number;
    /** Where it ends below the floor, in front of the wheel: height, place. */
    back: readonly Point[];
    /** Its section below the floor. */
    below: readonly Point[];
    /** Heights with a row of corners, beside those of the section. */
    rows: readonly number[];
  };
  /** Half the width of the bellows zone. */
  joint: number;
  skirtBottom: number;
  /** The paint changes from the body colour to the skirt colour here. */
  skirtTop: number;
  /** The coloured line at the edge of the roof. */
  edge: Point;
  band: { low: number; high: number; end: Point; middle: readonly Point[] };
  windowTop: number;
  windows: { end: readonly Opening[]; middle: readonly Opening[]; pantograph: readonly Opening[] };
  doors: { end: readonly Opening[]; middle: readonly Opening[]; pantograph: readonly Opening[]; top: number; leaves: 1 | 2 };
  /** The yellow line of first class above the band of the end car. */
  firstClass: Point;
  /** Bogies: the wheels under the cab, and the axle beside each joint. */
  cabBogie: { axles: Point; radius: number; well: Point };
  jointBogie: { axle: number; radius: number; well: number };
  gear: { end: readonly Gear[]; middle: readonly Gear[]; pantograph: readonly Gear[] };
  face: (m: TrainMesh, p: Paint) => void;
}
/** A box on the roof: from, to, bottom, top, half width. */
type Gear = readonly [from: number, to: number, y0: number, y1: number, z: number];

/** The floor over the bogies; the shell starts here. */
const FLOOR = 0.95;

const at = (table: readonly Point[], x: number): number => {
  if (x <= table[0]![0]) return table[0]![1];
  for (let i = 1; i < table.length; i++) {
    const a = table[i - 1]!;
    const b = table[i]!;
    if (x <= b[0]) return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
  }
  return table[table.length - 1]![1];
};

const REGIONAL: Design = {
  // RABe 524: 74.07 m with four cars and 106.27 m with six, so 16.1 m for each middle car
  endLength: 20.935,
  middleLength: 16.1,
  pantographCar: 1,
  section: [[FLOOR, 1.42], [1.25, 1.44], [3.08, 1.44], [3.2, 1.42], [3.43, 1.31], [3.6, 1.16], [3.73, 0.9], [3.81, 0.5], [3.84, 0]],
  hood: { section: [[FLOOR, 1.42], [1.25, 1.44], [3.08, 1.44], [3.2, 1.42], [3.43, 1.31], [3.72, 1.14], [3.92, 0.9], [4.02, 0.55], [4.06, 0]], end: 11.5 },
  nose: {
    seam: 3.05,
    front: [[0.65, 0.62], [0.8, 0.36], [0.95, 0.27], [1.25, 0.2], [1.5, 0.2], [1.75, 0.25], [2, 0.34], [2.5, 0.6], [3, 0.95], [3.4, 1.3], [3.6, 1.5], [3.8, 1.78], [3.92, 2.05], [4.02, 2.5], [4.06, 3.05]],
    round: (y) => (y < 2 ? 2.9 : Math.max(2.5, 2.9 - (y - 2) * 0.25)),
    back: [[0.95, 3.05]],
    below: [[0.65, 1.3]],
    rows: [1.5, 1.8, 2.1, 2.45, 2.78],
  },
  joint: 0.25,
  skirtBottom: 0.36,
  skirtTop: 0.74,
  edge: [3.2, 3.43],
  band: { low: 1.72, high: 2.76, end: [6.35, 20.35], middle: [[0.7, 15.4]] },
  windowTop: 2.7,
  windows: {
    end: [[6.45, 7.95, 1.36], [10.85, 12.3, 1.36], [12.75, 14.2, 1.36], [14.65, 16.1, 1.36], [16.55, 18, 1.36], [18.75, 20.2]],
    middle: [[0.82, 2.27], [2.63, 4.08, 1.36], [8.22, 9.67, 1.36], [11.98, 13.43, 1.36], [13.78, 15.23]],
    pantograph: [[0.82, 2.27], [2.63, 4.08, 1.36], [8.22, 9.67, 1.36], [11.98, 13.43, 1.36], [13.78, 15.23]],
  },
  doors: { end: [[8.8, 10.4, 0.5]], middle: [[4.5, 6.08, 0.5], [10.05, 11.63, 0.5]], pantograph: [[4.5, 6.08, 0.5], [10.05, 11.63, 0.5]], top: 2.93, leaves: 2 },
  firstClass: [6.35, 14.3],
  cabBogie: { axles: [3.82, 6.32], radius: 0.46, well: [3.05, 7.35] },
  jointBogie: { axle: 1.35, radius: 0.38, well: 1.95 },
  gear: {
    end: [[4.35, 6.4, 4, 4.11, 0.8], [7.2, 8.6, 4, 4.18, 0.75], [9, 11.2, 4, 4.1, 0.7], [12.3, 17, 3.75, 3.97, 0.75], [17.4, 18.9, 3.75, 4.15, 0.7], [19.5, 20.2, 3.75, 3.95, 0.3]],
    middle: [[1, 3.6, 3.75, 3.93, 0.7], [7.6, 12, 3.75, 4, 0.75], [12.7, 14.1, 3.75, 3.9, 0.55]],
    pantograph: [[7.6, 12, 3.75, 4, 0.75], [12.7, 14.1, 3.75, 3.9, 0.55]],
  },
  face: regionalFace,
};

const LONG_DISTANCE: Design = {
  // RABe 501: 2 x 22.25 m + 9 x 17.5 m = 202 m
  endLength: 22.25,
  middleLength: 17.5,
  pantographCar: 2,
  section: [[FLOOR, 1.42], [1.25, 1.45], [2.7, 1.45], [3.42, 1.35], [3.66, 1.27], [3.86, 1.08], [4, 0.78], [4.08, 0.42], [4.1, 0]],
  nose: {
    seam: 4.7,
    front: [[0.47, 0.9], [0.6, 0.3], [0.75, 0.06], [0.95, 0.02], [1.2, 0], [1.4, 0.07], [1.6, 0.27], [1.8, 0.5], [2.25, 1.12], [2.5, 1.5], [3, 2.25], [3.5, 3.05], [3.8, 3.62], [4, 4.1], [4.08, 4.45], [4.1, 4.7]],
    round: (y) => (y < 1.4 ? 2.7 : Math.max(2.15, 2.7 - (y - 1.4) * 0.5)),
    back: [[0.47, 3.25], [0.75, 3.55], [0.95, 4.7]],
    below: [[0.47, 1.22], [0.6, 1.3], [0.75, 1.36]],
    rows: [1.1, 1.4, 1.6, 1.8, 2, 2.25, 2.5, 3, 3.2],
  },
  joint: 0.25,
  skirtBottom: 0.22,
  skirtTop: 0.75,
  edge: [3.42, 3.66],
  band: { low: 1.52, high: 2.76, end: [6.4, 22], middle: [[0.25, 17.25]] },
  windowTop: 2.6,
  windows: {
    end: [[6.8, 8.3, 1.92], [8.85, 10.35, 1.92], [10.9, 12.4, 1.92], [12.65, 13.35, 1.92], [17, 17.7], [18.1, 19.6], [20.15, 21.45, 1.92]],
    middle: [[3.65, 4.35], [4.75, 6.25], [6.8, 8.3], [8.85, 10.35], [12.35, 13.85], [14.25, 14.95], [15.4, 16.7, 1.92]],
    pantograph: [[0.85, 2.15, 1.92], [2.7, 4.2], [4.75, 6.25], [6.8, 8.3], [8.7, 9.4], [12.35, 13.85], [14.25, 14.95], [15.4, 16.7, 1.92]],
  },
  doors: { end: [[14.45, 15.6, 0.5]], middle: [[10.82, 11.95, 0.5]], pantograph: [[10.82, 11.95, 0.5]], top: 3.08, leaves: 1 },
  firstClass: [6.4, 6.4],
  cabBogie: { axles: [4.15, 6.85], radius: 0.46, well: [3.5, 7.45] },
  jointBogie: { axle: 1.375, radius: 0.46, well: 2.05 },
  gear: {
    end: [[6.7, 13.2, 3.95, 4.23, 0.85], [15.4, 18, 3.95, 4.15, 0.75], [18.6, 21.4, 3.95, 4.17, 0.8]],
    middle: [[0.9, 3.2, 3.95, 4.15, 0.8], [5.5, 8.5, 3.95, 4.14, 0.6], [12.4, 16.8, 3.95, 4.17, 0.8]],
    pantograph: [[4, 6.4, 3.95, 4.23, 0.85], [8.2, 11, 3.95, 4.14, 0.6], [12.4, 16.8, 3.95, 4.17, 0.8]],
  },
  face: longDistanceFace,
};

const DESIGNS: Record<TrainKind, Design> = { regional: REGIONAL, 'long-distance': LONG_DISTANCE };

// The shell

/** Lofts a cross-section from `d0` to `d1`, smooth where it bends gently. */
function hull(m: TrainMesh, section: readonly Point[], d0: number, d1: number, p: Paint, edge: Point, low = 0): void {
  const flat = section.slice(1).map((b, i) => {
    const a = section[i]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [0, (a[1] - b[1]) / l, (b[0] - a[0]) / l] as const;
  });
  const blend = (i: number, k: number) => {
    const o = flat[k];
    const n = flat[i]!;
    return o && o[1] * n[1] + o[2] * n[2] > 0.8 ? ([0, (o[1] + n[1]) / 2, (o[2] + n[2]) / 2] as const) : n;
  };
  for (let i = low; i < flat.length; i++) {
    const [y0, z0] = section[i]!;
    const [y1, z1] = section[i + 1]!;
    const [n0, n1] = [blend(i, i - 1), i === flat.length - 1 ? ([0, 1, 0] as const) : blend(i, i + 1)];
    m.add([[d0, y0, z0], [d1, y0, z0], [d1, y1, z1], [d0, y1, z1]], y0 >= edge[1] ? p.roof : p.body, [n0, n0, n1, n1], true);
  }
}

/** Closes a cross-section at `d`. */
function wall(m: TrainMesh, section: readonly Point[], d: number, out: 1 | -1, color: number): void {
  m.add([[d, section[0]![0], 0], ...section.map(([y, z]) => [d, y, z] as const)], color, [out, 0, 0]);
}

/** The skirt between the bogies: a closed box below the floor. */
function skirt(m: TrainMesh, g: Design, d0: number, d1: number, p: Paint): void {
  const z = g.section[0]![1];
  const low = z - 0.06;
  const y = g.skirtBottom;
  // the ends lean, so the wells are wider at the bottom
  const [b0, b1] = [d0 + 0.18, d1 - 0.18];
  m.add([[b0, y, low], [b1, y, low], [d1, FLOOR, z], [d0, FLOOR, z]], p.body, [0, 0, 1], true);
  m.paint('side', [[d0 - 0.1, y - 0.1], [d1 + 0.1, y - 0.1], [d1 + 0.1, g.skirtTop], [d0 - 0.1, g.skirtTop]], p.skirt, (d, yy) => yy < FLOOR && d > d0 && d < d1);
  m.add([[b0, y, 0], [b1, y, 0], [b1, y, low], [b0, y, low]], RUBBER, [0, -1, 0]);
  m.add([[b0, y, 0], [b0, y, low], [d0, FLOOR, z], [d0, FLOOR, 0]], RUBBER, [-1, 0, 0]);
  m.add([[b1, y, 0], [b1, y, low], [d1, FLOOR, z], [d1, FLOOR, 0]], RUBBER, [1, 0, 0]);
}

/** Half of the bellows and of the shared bogie at the end `d` of a car; `into` points into the car. */
function joint(m: TrainMesh, g: Design, d: number, into: 1 | -1): void {
  const inner = d + into * g.joint;
  const outer = d - into * LAP;
  const small = g.section.map(([y, z]): Point => [y === FLOOR ? 0.8 : y - 0.07, z * 0.94]);
  const [a, b] = into > 0 ? [outer, inner] : [inner, outer];
  small.slice(1).forEach((q, i) => {
    const o = small[i]!;
    m.add([[a, o[0], o[1]], [b, o[0], o[1]], [b, q[0], q[1]], [a, q[0], q[1]]], RUBBER, [0, o[1] - q[1], q[0] - o[0]]);
  });
  wall(m, g.section, inner, into > 0 ? -1 : 1, RUBBER);
  const { axle, radius } = g.jointBogie;
  bogieSide(m, d + into * axle, radius);
  const [w0, w1] = into > 0 ? [d, d + g.jointBogie.well + 0.15] : [d - g.jointBogie.well - 0.15, d];
  m.box(w0, w1, 0.22, FLOOR, 0, 0.62, RUBBER, false);
  const [f0, f1] = into > 0 ? [d, d + axle] : [d - axle, d];
  m.box(f0, f1, radius - 0.12, radius + 0.14, 0.86, 1.02, STEEL);
  m.box(into > 0 ? d : d - 0.45, into > 0 ? d + 0.45 : d, radius + 0.14, 0.95, 0.5, 1.12, RUBBER, false);
}

/** One wheel of an axle with its bearing (the other side is the mirror image). */
function bogieSide(m: TrainMesh, d: number, radius: number): void {
  m.wheel(d, radius, 0.8, 0.13, WHEEL, STEEL);
  m.box(d - 0.17, d + 0.17, radius - 0.17, radius + 0.17, 0.8, 1.08, RUBBER);
}

function openings(m: TrainMesh, g: Design, which: 'end' | 'middle' | 'pantograph', p: Paint): void {
  const { band, doors } = g;
  for (const [d0, d1] of which === 'end' ? [band.end] : band.middle) m.panel(d0, d1, band.low, band.high, 0, BLACK);
  for (const [d0, d1, low = band.low] of g.windows[which]) {
    if (low < band.low) m.panel(d0 - 0.06, d1 + 0.06, low - 0.06, band.low, 0, BLACK);
    m.panel(d0, d1, low + 0.05, g.windowTop, 0.09, GLASS);
  }
  if (which === 'end' && g.firstClass[1] > g.firstClass[0]) m.panel(...g.firstClass, band.high, band.high + 0.09, 0, YELLOW);
  for (const [d0, d1, low = 0.5] of doors[which]) {
    m.panel(d0 - 0.03, d1 + 0.03, low - 0.03, doors.top + 0.03, 0, BLACK);
    const mid = (d0 + d1) / 2;
    if (doors.leaves === 2) {
      for (const [a, b] of [[d0, mid - 0.015], [mid + 0.015, d1]] as const) {
        m.panel(a, b, low, doors.top, 0, p.door);
        m.panel(a + 0.2, b - 0.18, 1.35, 2.7, 0.08, GLASS);
      }
    } else {
      m.panel(d0, d1, low, doors.top, 0, p.door);
      m.panel(d0 + 0.2, d1 - 0.22, 1.7, 2.6, 0.08, GLASS);
    }
  }
}

const boxes = (m: TrainMesh, list: readonly Gear[], color: number) => {
  for (const [d0, d1, y0, y1, z] of list) m.box(d0, d1, y0, y1, 0, z, color, false);
};

function middleCar(g: Design, p: Paint, pantograph: boolean): BufferGeometry {
  const L = g.middleLength;
  const m = new TrainMesh();
  const which = pantograph ? 'pantograph' : 'middle';
  hull(m, g.section, g.joint, L - g.joint, p, g.edge);
  m.panel(0, L, ...g.edge, 0, p.edge);
  skirt(m, g, g.jointBogie.well, L - g.jointBogie.well, p);
  floor(m, g, 0, L);
  openings(m, g, which, p);
  boxes(m, g.gear[which], p.gear);
  joint(m, g, 0, 1);
  joint(m, g, L, -1);
  if (pantograph) raised(m, g.section[g.section.length - 1]![0]);
  return m.geometry(L);
}

const floor = (m: TrainMesh, g: Design, d0: number, d1: number) => {
  const z = g.section[0]![1];
  m.add([[d0, FLOOR, 0], [d1, FLOOR, 0], [d1, FLOOR, z], [d0, FLOOR, z]], RUBBER, [0, -1, 0]);
};

/** The raised pantograph on the front end of its car: the knee points back, the strips are on the wire at about 5.5 m. */
const WIRE = 5.5;
function raised(m: TrainMesh, roof: number): void {
  m.box(0.7, 2.7, roof - 0.12, roof + 0.1, 0, 0.55, RUBBER, false);
  for (const d of [0.8, 2.5]) m.box(d, d + 0.14, roof + 0.1, roof + 0.3, 0.42, 0.56, 0x7a3b2c, false);
  m.bar([0.75, roof + 0.32, 0.5], [2.65, roof + 0.32, 0.5], 0.035, STEEL);
  const knee = roof + 0.75;
  m.bar([1.1, roof + 0.3, 0], [2.75, knee, 0], 0.06, STEEL, true);
  m.bar([2.75, knee, 0.03], [1.35, WIRE - 0.12, 0.34], 0.028, STEEL);
  for (const d of [1.2, 1.5]) {
    m.bar([d, WIRE - 0.03, -0.55], [d, WIRE - 0.03, 0.55], 0.03, RUBBER, true);
    m.bar([d, WIRE - 0.03, 0.53], [d, WIRE - 0.22, 0.8], 0.022, RUBBER);
  }
  m.bar([1.2, WIRE - 0.1, 0.34], [1.5, WIRE - 0.1, 0.34], 0.025, STEEL);
}

function endCar(g: Design, p: Paint): BufferGeometry {
  const L = g.endLength;
  const { seam } = g.nose;
  const m = new TrainMesh();
  nose(m, g, p);
  if (g.hood) {
    hull(m, g.hood.section, seam, g.hood.end, p, g.edge);
    wall(m, g.hood.section.filter(([y]) => y >= g.edge[1]), g.hood.end, 1, p.roof);
  }
  hull(m, g.section, g.hood?.end ?? seam, L - g.joint, p, g.edge);
  m.panel(seam, L, ...g.edge, 0, p.edge);
  const { well, axles, radius } = g.cabBogie;
  skirt(m, g, well[1], L - g.jointBogie.well, p);
  floor(m, g, seam, L);
  openings(m, g, 'end', p);
  g.face(m, p);
  boxes(m, g.gear.end, p.gear);
  m.box(at(g.nose.back, 0), well[1] + 0.15, 0.22, FLOOR, 0, 0.62, RUBBER, false);
  for (const d of axles) bogieSide(m, d, radius);
  m.box(axles[0] - 0.55, axles[1] + 0.55, radius + 0.05, radius + 0.22, 0.86, 1.04, STEEL);
  m.box((axles[0] + axles[1]) / 2 - 0.65, (axles[0] + axles[1]) / 2 + 0.65, 0.25, radius + 0.05, 0.4, 1.02, RUBBER);
  joint(m, g, L, -1);
  return m.geometry(L);
}

/** The cab: at each height a rounded outline from the side of the car to the tip. */
function nose(m: TrainMesh, g: Design, p: Paint): void {
  const { front, round, back, below } = g.nose;
  const width = [...below, ...(g.hood?.section ?? g.section)];
  // with every corner of the section, so the cab meets the body without a gap
  const rows = [...width.map(([y]) => y), ...g.nose.rows].sort((a, b) => a - b);
  const steps = 10;
  const point = (y: number, t: number): readonly [number, number, number] => {
    const q = 2 / round(y);
    const seam = at(back, y);
    return [seam - (seam - at(front, y)) * Math.sin(t) ** q, y, at(width, y) * Math.cos(t) ** q];
  };
  const last = rows[rows.length - 1]!;
  const angle = (i: number) => (i / steps) * (Math.PI / 2);
  // cos(PI / 2) is not quite 0
  const grid = rows.map((y) => Array.from({ length: steps + 1 }, (_, i) => (i === steps ? ([at(front, y), y, 0] as const) : point(y, angle(i)))));
  const normal = (j: number, i: number): readonly [number, number, number] => {
    if (j === rows.length - 1) return [0, 1, 0];
    // the outline of a row, and the slope between rows
    const y = rows[j]!;
    const t = Math.min(Math.max(angle(i), 0.01), Math.PI / 2 - 0.01);
    const [a, b] = [point(y, t - 0.008), point(y, t + 0.008)];
    const h = 0.04;
    const [c, e] = [point(Math.max(rows[0]!, y - h), t), point(Math.min(last, y + h), t)];
    const u = [b[0] - a[0], 0, b[2] - a[2]] as const;
    const v = [e[0] - c[0], e[1] - c[1], e[2] - c[2]] as const;
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const s = n[2] > 0 || (Math.abs(n[2]) < 1e-9 && n[0] < 0) ? 1 : -1;
    const l = Math.hypot(...n) * s;
    // the middle of the face looks straight ahead, the seam straight to the side
    return [i === 0 ? 0 : n[0] / l, n[1] / l, i === steps ? 0 : n[2] / l];
  };
  for (let j = 1; j < rows.length; j++) {
    for (let i = 1; i <= steps; i++) {
      const c = [[j - 1, i - 1], [j - 1, i], [j, i], [j, i - 1]] as const;
      const pts = c.map(([a, b]) => grid[a]![b]!);
      const ns = c.map(([a, b]) => normal(a, b));
      for (const t of [[0, 1, 2], [0, 2, 3]] as const) m.add(t.map((k) => pts[k]!), p.body, t.map((k) => ns[k]!), true);
    }
  }
  // the underside of the cab and its back above the bogie
  const under = grid[0]!;
  m.add([[under[0]![0], rows[0]!, 0], ...under], RUBBER, [0, -1, 0]);
  grid.slice(1, rows.indexOf(FLOOR) + 1).forEach((row, j) => {
    const [a, b] = [grid[j]![0]!, row[0]!];
    m.add([[a[0], a[1], 0], a, b, [b[0], b[1], 0]], RUBBER, [1, -0.1, 0]);
  });
}

/** Paints the cab in front of and above a line seen from the side (from the seam to the tip), between two heights. */
function above(m: TrainMesh, line: readonly Point[], color: number, y0: number, y1 = 9): void {
  const seam = line[0]![0];
  // straight up from the seam, then ever more forward: the areas fill everything over the line
  const top = line.map(([d, y], i): Point => (i === 0 ? [seam, y + 5] : [d - 6, y + 5]));
  for (let i = 1; i < line.length; i++) {
    const area = between([line[i - 1]!, line[i]!, top[i]!, top[i - 1]!], y0, y1);
    if (area.length > 2) m.paint('side', area, color, (d) => d < seam);
  }
}

/** The part of a convex outline between two heights. */
function between(outline: readonly Point[], y0: number, y1: number): Point[] {
  let out = [...outline];
  for (const side of [(p: Point) => p[1] - y0, (p: Point) => y1 - p[1]]) {
    out = out.flatMap((a, i) => {
      const b = out[(i + 1) % out.length]!;
      const [sa, sb] = [side(a), side(b)];
      const cut: Point = [a[0] + ((b[0] - a[0]) * sa) / (sa - sb), a[1] + ((b[1] - a[1]) * sa) / (sa - sb)];
      return [...(sa >= 0 ? [a] : []), ...(sa * sb < 0 ? [cut] : [])];
    });
  }
  return out;
}

const lamp = (m: TrainMesh, z: number, y: number, r: number, only: (d: number) => boolean) =>
  m.paint('front', Array.from({ length: 8 }, (_, k): Point => [z + r * Math.cos((k + 0.5) * (Math.PI / 4)), y + r * Math.sin((k + 0.5) * (Math.PI / 4))]), LAMP, only);

function regionalFace(m: TrainMesh, p: Paint): void {
  const cab = (d: number) => d < 3.05;
  // from the edge of the roof down to the lamps: the outer line of the face, and the line of the windscreen
  const outer: Point[] = [[3.05, 3.2], [2.5, 3.16], [2, 3.02], [1.55, 2.78], [1.15, 2.42], [0.85, 2.05], [0.62, 1.6], [0.5, 1.5]];
  const inner: Point[] = [[3.05, 3.43], [2.5, 3.4], [2, 3.29], [1.6, 3.1], [1.2, 2.77], [0.88, 2.4], [0.62, 1.95], [0.5, 1.6]];
  if (p.arcs) {
    // green from the roof down behind the side window of the cab and round under it, a white line, blue around the window
    m.band('side', [[7.7, 3.43], [6, 3.2], [4.9, 2.85], [4.1, 2.4], [3.5, 1.95], [2.8, 1.62], [1.1, 1.52]], [[6.2, 3.43], [5, 3.2], [4.15, 2.85], [3.55, 2.45], [3.02, 2.05], [2.4, 1.77], [1.1, 1.54]], p.arcs.far);
    m.panel(7.7, 11.5, 3.32, 3.43, 0, p.arcs.far);
    m.band('side', [[3.05, 2.35], [3.6, 2.85], [4.3, 3.2], [5.2, 3.43]], [[3.05, 3.43], [3.6, 3.43], [4.3, 3.43], [5.2, 3.43]], p.arcs.near);
    m.paint('side', [[3.05, 3.2], [3.9, 3.43], [3.05, 3.43]], p.face);
    above(m, [[3.05, 2.35], [2.5, 1.95], [1.8, 1.72], [1.15, 1.6], [0.6, 1.52], [0.1, 1.5]], p.arcs.near, 1.5);
    m.paint('front', [[0, 1.4], [1.05, 1.4], [1.05, 2], [0, 2]], p.body, cab);
  }
  above(m, outer, p.face, 1.52);
  above(m, inner, p.roof, 1.98);
  // the windscreen with the display above it; below it the face is red
  above(m, [[2.4, 3.43], [2, 3.4], [1.5, 3.12], [1.1, 2.8], [0.78, 2.42], [0.56, 2.04], [0.4, 1.6]], GLASS, 2.05, 3.2);
  m.paint('front', [[0, 3.3], [0.62, 3.3], [0.56, 3.58], [0, 3.58]], BLACK, cab);
  // the lamps
  m.paint('front', [[0.66, 1.62], [0.98, 1.58], [1.24, 1.7], [1.3, 1.86], [1.08, 1.87], [0.76, 1.83]], BLACK, cab);
  lamp(m, 0.93, 1.725, 0.085, cab);
  // the side window of the cab
  m.band('side', [[1, 1.94], [1.25, 2.22], [1.6, 2.5], [2.05, 2.7], [2.3, 2.76], [2.98, 2.78]], [[1, 1.9], [1.25, 1.83], [1.6, 1.78], [2.05, 1.77], [2.3, 1.77], [2.98, 1.77]], BLACK);
  m.panel(2.34, 2.9, 1.85, 2.7, 0.06, GLASS);
  // the grey below the bumper, open in the middle for the coupler
  m.panel(0, 3.05, 0.5, 0.86, 0, p.skirt);
  m.paint('front', [[0, 0.5], [1.02, 0.5], [1.08, 1.24], [0, 1.24]], RUBBER, (d) => d < 1.2);
  m.box(0.02, 0.6, 0.86, 1.14, 0, 0.2, STEEL);
  m.box(0, 0.12, 0.8, 1.2, 0, 0.28, RUBBER);
  // buffers
  m.box(0.1, 0.7, 0.93, 1.17, 0.8, 1.02, p.skirt);
  m.box(0.02, 0.1, 0.84, 1.24, 0.68, 1.16, p.skirt);
  // slanted vents in the edge of the roof
  for (const d of [4.75, 5.3, 5.85, 6.4]) m.paint('side', [[d + 0.18, 3.22], [d + 0.5, 3.22], [d + 0.32, 3.6], [d, 3.6]], BLACK);
  // the snow plough
  m.box(1.4, 2.2, 0.25, 0.66, 0, 0.9, RUBBER);
}

function longDistanceFace(m: TrainMesh, p: Paint): void {
  const cab = (d: number) => d < 4.7;
  // the outer line of the red face, and the line of the dark roof that runs into the windscreen
  const outer: Point[] = [[4.7, 3.42], [4, 3.34], [3.3, 3.12], [2.6, 2.76], [2, 2.34], [1.5, 1.92], [1, 1.5], [0.55, 1.2], [0, 1.12]];
  const inner: Point[] = [[4.7, 3.66], [4, 3.55], [3.3, 3.32], [2.75, 3.02], [2.3, 2.68], [1.9, 2.4], [1.5, 2.26], [1.12, 2.2], [0.8, 2.18]];
  above(m, outer, p.face, 1.14);
  above(m, inner, p.roof, 2.18);
  m.paint('front', [[0, 2.4], [0.78, 2.46], [1.02, 2.78], [0.9, 3.2], [0.62, 3.42], [0, 3.48]], GLASS, cab);
  // the edge of the hood that hides the coupler, and the lamps beside it
  m.paint('front', [[0, 1.6], [1.0, 1.52], [1.0, 1.545], [0, 1.625]], RUBBER, cab);
  m.paint('front', [[0.82, 1.68], [1.06, 1.66], [1.2, 1.98], [1.12, 2.1], [0.94, 2]], BLACK, cab);
  lamp(m, 1.0, 1.82, 0.075, cab);
  // the small side window and the door of the driver
  m.paint('side', [[3.35, 2.52], [3.85, 2.52], [4.0, 3.0], [3.3, 2.95]], BLACK);
  m.panel(4.78, 5.42, 1.3, 2.98, 0, 0xc9cccc);
  m.panel(4.81, 5.39, 1.33, 2.95, 0, p.body);
  m.panel(4.93, 5.27, 2.5, 2.88, 0.07, GLASS);
  // dark below the nose, back to the bogie
  m.paint('side', [[0.9, 0.4], [4.8, 0.4], [4.8, 0.95], [3.2, 0.95]], p.skirt);
  m.box(1.9, 3.2, 0.22, 0.5, 0, 1, RUBBER);
}

// The far level

/** The whole car in a few flat bands of colour, of the same size as the near one. */
function farCar(g: Design, p: Paint, end: boolean, pantograph: boolean): BufferGeometry {
  const L = end ? g.endLength : g.middleLength;
  const m = new TrainMesh();
  const [low, high] = [g.band.low - 0.1, g.band.high];
  // one height for all cars, between the lowest and the highest roof: a step would show the open end of a car
  const tops = Object.values(g.gear).map((list) => Math.max(...list.map((b) => b[3])));
  const gear = (Math.min(...tops) + Math.max(...tops)) / 2;
  const wide = Math.max(...g.section.map((s) => s[1]));
  // height, half width, colour of the band above it
  const rows: FarRow[] = [
    [0.25, 1.3, p.skirt],
    [0.8, 1.42, p.body],
    [low, wide, BLACK],
    [high, wide, p.body],
    [g.edge[0], at(g.section, g.edge[0]), p.edge],
    [g.edge[1], at(g.section, g.edge[1]), p.roof],
    [gear, 0.6, p.roof],
  ];
  const { seam } = g.nose;
  const back = end ? seam : 0;
  rows.slice(1).forEach(([y1, z1], i) => {
    const [y0, z0, color] = rows[i]!;
    m.add([[back, y0, z0], [L, y0, z0], [L, y1, z1], [back, y1, z1]], color, [0, z0 - z1, y1 - y0], !end);
  });
  if (end) farCab(m, g, p, rows);
  // the doors, where there are triangles left for them
  if (!end) for (const [d0, d1] of g.doors.middle) m.panel(d0, d1, 0.8, high, 0, p.door);
  const [top, half] = rows[rows.length - 1]!;
  m.add([[back, top, -half], [L, top, -half], [L, top, half], [back, top, half]], p.roof, [0, 1, 0], false, true);
  for (const d of end ? [L] : [0, L]) farJoint(m, g, d);
  if (pantograph) {
    // the strip is one leaning piece with two sides, the arm a triangle
    for (const out of [-1, 1]) m.add([[1.2, WIRE - 0.1, -0.8], [1.4, WIRE, -0.8], [1.4, WIRE, 0.8], [1.2, WIRE - 0.1, 0.8]], RUBBER, [-out, out, 0], false, true);
    m.add([[2.65, gear, 0], [2.9, gear, 0], [1.35, WIRE - 0.05, 0]], STEEL, [0, 0, 1]);
  }
  return m.geometry(L);
}

/** A height of the far level: height, half width, colour of the band above it. */
type FarRow = readonly [y: number, z: number, color: number];

/** The cab in the far level. Each height has one outline (seam, corner, front, middle) that the band below and the band above share. */
function farCab(m: TrainMesh, g: Design, p: Paint, rows: readonly FarRow[]): void {
  const { seam, front } = g.nose;
  const lines = rows.map(([y, z]) => {
    const tip = at(front, Math.max(y, 1.2));
    return { side: [seam, y, z], corner: [tip + (seam - tip) * 0.22, y, z * 0.9], tip: [tip, y, z * 0.62], middle: [tip, y, 0] } as const;
  });
  type Line = (typeof lines)[number];
  // the bands under the roof: skirt, face, windscreen, and the two of the dark top as one
  const [skirt, face, screen, dark, edge, eaves] = lines as [Line, Line, Line, Line, Line, Line];
  const sides = [p.skirt, p.body, p.arcs?.near ?? p.body, p.body, p.edge];
  [skirt, face, screen, dark, edge].forEach((a, i) => {
    const b = lines[i + 1]!;
    m.add([a.side, a.corner, b.corner], sides[i]!, [-0.1, 0.1, 1]);
    m.add([a.side, b.corner, b.side], sides[i]!, [-0.1, 0.1, 1]);
  });
  for (const [a, b, color] of [[skirt, face, p.skirt], [face, screen, p.face], [screen, dark, BLACK]] as const) {
    m.add([a.corner, a.tip, b.tip], color, [-1, 0.1, 0.6]);
    m.add([a.corner, b.tip, b.corner], color, [-1, 0.1, 0.6]);
    m.add([a.middle, a.tip, b.tip, b.middle], color, [-1, 0.2, 0]);
  }
  for (const t of [[dark.corner, dark.tip, edge.corner], [edge.corner, dark.tip, eaves.tip], [edge.corner, eaves.tip, eaves.corner]] as const) m.add(t, p.roof, [-1, 0.1, 0.6]);
  m.add([dark.middle, dark.tip, eaves.tip, eaves.middle], p.roof, [-1, 0.2, 0]);
  // the roof rises from the eaves to the roof of the body at the seam
  const [y, z] = rows[rows.length - 1]!;
  const [ridge, end] = [[seam, y, 0], [seam, y, z]] as const;
  for (const t of [[eaves.side, eaves.corner, end], [eaves.corner, eaves.tip, end], [eaves.tip, eaves.middle, ridge], [eaves.tip, ridge, end]] as const) m.add(t, p.roof, [-0.3, 1, 0.3]);
}

/** The bellows in the far level: inside the next car on a straight line, seen only where a curve opens the joint. */
function farJoint(m: TrainMesh, g: Design, d: number): void {
  const into = d === 0 ? 1 : -1;
  const [a, b] = [d - into * LAP, d + into * 0.02];
  const side = at(g.section, g.edge[1]) * 0.94;
  const wide = Math.max(...g.section.map((s) => s[1])) * 0.94;
  const eaves = g.edge[1] - 0.07;
  m.add([[a, 0.5, wide], [b, 0.5, wide], [b, eaves, side], [a, eaves, side]], RUBBER, [0, 0, 1]);
  m.add([[a, eaves, side], [b, eaves, side], [b, g.section[g.section.length - 1]![0] - 0.07, 0], [a, g.section[g.section.length - 1]![0] - 0.07, 0]], RUBBER, [0, 1, 0.3]);
}
