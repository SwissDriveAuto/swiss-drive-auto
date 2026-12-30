/**
 * Where a player arrives who follows a way to ONE object (a link of the workshop, the page "Credits"): on the ground
 * beside it, with all of it in view, from as near as its size allows. An object on a roof, and one with no free place
 * around it, are seen from the air. Pure: what it asks of the world is `BesideQueries` (teleport-world.ts).
 */
import type { Placement } from './teleport.ts';

/** The object that a teleport goes to; the point of the teleport is its middle. */
export interface SeenObject {
  /** m, in its own frame. */
  width: number;
  length: number;
  height: number;
  /** Where its front looks, degrees clockwise from north. */
  heading: number;
  /** The height of its foot in the world, m; undefined: it stands on the ground. */
  foot?: number;
}

type Point = [x: number, y: number, z: number];

export interface BesideQueries {
  ground(x: number, z: number): number | undefined;
  /** Somebody can stand on the ground at (x, z): it is loaded, and there is no building, no wall, no tree, no water and no bridge over it. */
  stand(x: number, z: number): boolean;
  /** The land cover at (x, z), which says where water is, is loaded or will not come. */
  known(x: number, z: number): boolean;
  /** The highest thing at (x, z). */
  top(x: number, z: number): number | undefined;
  /** Nothing solid is between the two points. */
  sees(from: Point, to: Point): boolean;
}

/** The eyes over the feet, m (game-seat.ts `EYE_HEIGHT`). */
const EYES = 1.6;
/** An object whose foot is this far over the ground stands on something, m. */
const ON_ROOF = 3;
/** In the air one stays this far over what is below, m. */
const CLEAR = 2;
/** Of an object at least this share must be in view from the ground, else it is seen from the air. */
const ENOUGH = 0.5;
/** Hidden parts count this much against a place: a full turn to the back of the object counts 1, and so does twice the distance. */
const HIDDEN = 3;
const DIRECTIONS = 24;
const FARTHER = [1, 1.4, 2];
/** How steep the view down from the air is, degrees: the flattest that is free. */
const STEEP = [25, 45, 65, 80];
/** So many times the distance on the ground one is away in the air: the nearest that is free. */
const HIGHER = [1.3, 3, 8];

const rad = (degrees: number): number => (degrees * Math.PI) / 180;

/** So far from the middle of the object all of it is in the picture, m. */
export function viewDistance({ width, length, height }: Pick<SeenObject, 'width' | 'length' | 'height'>): number {
  return Math.hypot(width, length) / 2 + Math.max(3, 1.3 * height);
}

/** The point at `distance` from (x, z) on the side `turn` degrees clockwise from the front of the object, looking at it. */
export function facing(x: number, z: number, heading: number, distance: number, turn = 0): { x: number; z: number; yaw: number } {
  const a = rad(heading + turn);
  // (yaw 0 looks north, −z, and grows to the west)
  return { x: x + Math.sin(a) * distance, z: z - Math.cos(a) * distance, yaw: Math.atan2(Math.sin(a), -Math.cos(a)) };
}

/** The share of the object that is seen from `eye`: its corners, its middle and its top. What is solid of the object itself hides nothing, as each line ends where it reaches the object. */
function share(x: number, z: number, foot: number, o: SeenObject, eye: Point, sees: BesideQueries['sees']): number {
  const [s, c] = [Math.sin(rad(o.heading)), Math.cos(rad(o.heading))];
  const half = [o.width / 2, o.length / 2] as const;
  // in the frame of the object: across, and to its front
  const own = (dx: number, dz: number): [number, number] => [dx * c + dz * s, dx * s - dz * c];
  const from = own(eye[0] - x, eye[2] - z);
  const points = [[0, 0.5, 0], [0, 0.95, 0], ...[-0.9, 0.9].flatMap((u) => [-0.9, 0.9].map((v) => [u, 0.6, v]))] as Point[];
  const seen = points.filter(([u, h, v]) => {
    const [px, pz] = [u * half[0], v * half[1]];
    // where the line reaches the object (0 to 1), a little outside of it
    const enter = Math.max(0, ...[[from[0], px, half[0]], [from[1], pz, half[1]]].map(([a, b, side]) => {
      const edge = side! + 0.4;
      return Math.abs(a!) <= edge ? 0 : (Math.abs(a!) - edge) / Math.abs(a! - b!);
    }));
    const [tx, tz] = [x + px * c + pz * s, z + px * s - pz * c];
    const y = foot + o.height * h;
    return sees(eye, [eye[0] + (tx - eye[0]) * enter, eye[1] + (y - eye[1]) * enter, eye[2] + (tz - eye[2]) * enter]);
  });
  return seen.length / points.length;
}

/** The place to see the object with its middle at (x, z) from; undefined: none is known (the ground there is not loaded). */
export function besideObject(x: number, z: number, o: SeenObject, q: BesideQueries): Placement | undefined {
  const ground = q.ground(x, z);
  const foot = o.foot ?? ground;
  if (foot === undefined) return undefined;
  const distance = viewDistance(o);
  const turns = Array.from({ length: DIRECTIONS }, (_, i) => (i * 360) / DIRECTIONS);
  // the front first, then the sides
  const aside = (turn: number): number => Math.min(turn, 360 - turn) / 180;
  if (ground === undefined || foot < ground + ON_ROOF) {
    let best: { cost: number; place: Placement } | undefined;
    for (const far of FARTHER)
      for (const turn of turns) {
        const at = facing(x, z, o.heading, distance * far, turn);
        const cost = aside(turn) + (far - 1);
        if ((best && cost >= best.cost) || !q.stand(at.x, at.z)) continue;
        const eye = q.ground(at.x, at.z)! + EYES;
        const seen = share(x, z, foot, o, [at.x, eye, at.z], q.sees);
        const all = cost + (1 - seen) * HIDDEN;
        if (seen < ENOUGH || (best && all >= best.cost)) continue;
        const pitch = (Math.atan2(foot - eye, distance * far) + Math.atan2(foot + o.height - eye, distance * far)) / 2;
        best = { cost: all, place: { mode: 'walk', ...at, pitch, how: 'point' } };
      }
    if (best) return best.place;
  }
  const middle = foot + o.height / 2;
  // (an object that is hidden from everywhere, for example in a building: over what hides it)
  for (const enough of [ENOUGH, 0])
    for (const reach of HIGHER.map((k) => distance * k))
      for (const steep of STEEP) {
        let best: { seen: number; place: Placement } | undefined;
        for (const turn of [...turns].sort((a, b) => aside(a) - aside(b))) {
          const at = facing(x, z, o.heading, reach * Math.cos(rad(steep)), turn);
          const eye = middle + reach * Math.sin(rad(steep));
          const top = q.top(at.x, at.z);
          if (top === undefined || eye - EYES < top + CLEAR) continue;
          const seen = share(x, z, foot, o, [at.x, eye, at.z], q.sees);
          if (seen >= enough && (!best || seen > best.seen)) best = { seen, place: { mode: 'fly', ...at, y: eye - EYES, pitch: -rad(steep), how: 'over' } };
        }
        if (best) return best.place;
      }
  return undefined;
}
