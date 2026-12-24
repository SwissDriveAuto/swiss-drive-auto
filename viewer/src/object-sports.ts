/**
 * The category "Sports" of the object catalogue (object-catalog.ts): football pitches. Sizes in metres; they are examples
 * and not official Swiss ones. The markings are those of a full-size pitch, made smaller with it.
 */
import { BufferAttribute, BufferGeometry, CylinderGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Foot, GroundArea, ObjectCategory, ObjectParts, PlotType, Rgb, StandingPart } from './object-catalog.ts';
import type { Size } from './object-doc.ts';
import { coloured } from './street-furniture.ts';
import { FOOTBALL_FIELD, type PitchSurface } from '../../tools/map/world/objects-format.ts';
import { lineDrawing } from './ui-buttons.ts';

/** How wide a painted line is, m. */
const LINE = 0.12;
/** The turf goes on this far beyond the lines, m. */
const BORDER = FOOTBALL_FIELD.border;
/** How long a stripe of the mower is, m, about. */
const STRIPE = 5.5;
/** What a pitch is made of. Artificial turf is darker, a little blue and has no stripes. */
const GROUND: Readonly<Record<PitchSurface, Rgb>> = {
  grass: [0.057, 0.106, 0.03],
  artificial: [0.024, 0.098, 0.036],
  asphalt: [0.115, 0.115, 0.12],
  tartan: [0.23, 0.062, 0.04],
  clay: [0.31, 0.115, 0.05],
  sand: [0.46, 0.37, 0.23],
  gravel: [0.25, 0.215, 0.165],
};
export const PAINT: Rgb = [0.62, 0.64, 0.6];

/** An upright rectangle between two corners. */
const rect = (x0: number, z0: number, x1: number, z1: number, colour: Rgb): GroundArea => ({ ring: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], colour });
/** What paints lines `wide` m wide in one colour. */
export function pen(wide: number, colour: Rgb) {
  const line = (x0: number, z0: number, x1: number, z1: number): GroundArea => ({ ...rect(x0, z0, x1, z1, colour), line: true });
  return {
    line,
    /** The four lines inside the edge of a rectangle. */
    frame: (x0: number, z0: number, x1: number, z1: number): GroundArea[] => [line(x0, z0, x1, z0 + wide), line(x0, z1 - wide, x1, z1), line(x0, z0 + wide, x0 + wide, z1 - wide), line(x1 - wide, z0 + wide, x1, z1 - wide)],
    /** A painted arc of radius `r` (its outer edge) from the angle `a` to `b`. */
    arc(cx: number, cz: number, r: number, a: number, b: number): GroundArea[] {
      const steps = Math.max(3, Math.ceil((Math.abs(b - a) * Math.sqrt(r)) / 0.42));
      const at = (i: number, radius: number): [number, number] => {
        const t = a + ((b - a) * i) / steps;
        return [cx + radius * Math.cos(t), cz + radius * Math.sin(t)];
      };
      return Array.from({ length: steps }, (_, i) => ({ ring: [at(i, r - wide), at(i, r), at(i + 1, r), at(i + 1, r - wide)], colour, line: true as const }));
    },
    /** A painted spot. */
    spot: (cx: number, cz: number): GroundArea => ({ ring: Array.from({ length: 8 }, (_, i) => [cx + wide * Math.cos((i * Math.PI) / 4), cz + wide * Math.sin((i * Math.PI) / 4)] as const), colour, line: true }),
  };
}
const { line, frame, arc, spot } = pen(LINE, PAINT);

/** The ground of a sports place in one piece; grass that is cut `along` a length has the stripes of the mower across it. */
export const sportsGround = (ring: GroundArea['ring'], surface: PitchSurface, along?: number): GroundArea => {
  // an even number, so both halves look the same
  const n = along === undefined ? 0 : 2 * Math.max(1, Math.round(along / STRIPE / 2));
  return { ring, colour: GROUND[surface], ...(surface === 'grass' && along !== undefined ? { stripes: { from: -along / 2, wide: along / n } } : {}) };
};

/** The turf of a pitch, a little larger than its lines. */
const turf = ([w, l]: Size, surface: PitchSurface): GroundArea => {
  const [x, z] = [w / 2 + BORDER, l / 2 + BORDER];
  return sportsGround([[-x, -z], [x, -z], [x, z], [-x, z]], surface, 2 * z);
};

/** The lines of a football pitch: as on one of 100 × 64 m, and all of them smaller together on a smaller one. */
function footballLines([w, l]: Size): GroundArea[] {
  const f = Math.min(1, w / 64, l / 100);
  const [x, z] = [w / 2, l / 2];
  const r = 9.15 * f;
  const out = [...frame(-x, -z, x, z), line(-x + LINE, -LINE / 2, x - LINE, LINE / 2), ...arc(0, 0, r, 0, 2 * Math.PI), spot(0, 0)];
  // where the arc leaves the penalty area
  const angle = Math.acos((16.5 - 11) / 9.15);
  for (const end of [-1, 1] as const) {
    for (const [wide, deep] of [[40.32 * f, 16.5 * f], [18.32 * f, 5.5 * f]] as const) {
      const [a, b] = [end * z, end * (z - deep)];
      out.push(...frame(-wide / 2, Math.min(a, b), wide / 2, Math.max(a, b)));
    }
    const penalty = end * (z - 11 * f);
    out.push(spot(0, penalty), ...arc(0, penalty, r, (-end * Math.PI) / 2 - angle, (-end * Math.PI) / 2 + angle));
    for (const side of [-1, 1] as const) {
      const middle = Math.atan2(-end, -side);
      out.push(...arc(side * x, end * z, f, middle - Math.PI / 4, middle + Math.PI / 4));
    }
  }
  return out;
}

/** How far the posts and the net go on below the ground, m: what stands there can be on a slope. */
export const FOOT = 1.2;
const WHITE: Rgb = [0.72, 0.73, 0.74];
/** The meshes of the net, m. */
export const NET_MESH = 0.14;

/** A flat piece of net; `uv` counts its meshes. */
export function netPiece(corners: readonly (readonly [number, number, number])[], uv: readonly (readonly [number, number])[]): BufferGeometry {
  const g = new BufferGeometry();
  const order = corners.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3];
  g.setAttribute('position', new BufferAttribute(new Float32Array(order.flatMap((i) => corners[i]!)), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(order.flatMap((i) => uv[i]!.map((v) => v / NET_MESH))), 2));
  g.computeVertexNormals();
  return g;
}

const goals = new Map<string, { frame: BufferGeometry; net: BufferGeometry }>();
/** A goal `w` m wide and `h` m high inside: the ball comes from −z. The same shapes every time. */
export function goal(w: number, h: number, deep = h * 0.75): { frame: BufferGeometry; net: BufferGeometry } {
  const key = `${w}x${h}x${deep}`;
  let g = goals.get(key);
  if (g) return g;
  const r = 0.06;
  const [x, top, back] = [w / 2 + r, deep * 0.44, deep];
  const post = (px: number, pz: number, height: number, radius: number): BufferGeometry => coloured(new CylinderGeometry(radius, radius, height + FOOT, 8).translate(px, (height - FOOT) / 2, pz), WHITE);
  const bar = (y: number, z: number, radius: number): BufferGeometry => coloured(new CylinderGeometry(radius, radius, 2 * (x + r), 8).rotateZ(Math.PI / 2).translate(0, y, z), WHITE);
  /** A thin tube from the front to the back at the side `s`. */
  const stay = (s: number, y0: number, z0: number, y1: number, z1: number): BufferGeometry => {
    const long = Math.hypot(y1 - y0, z1 - z0);
    return coloured(new CylinderGeometry(0.03, 0.03, long, 6).rotateX(Math.atan2(z1 - z0, y1 - y0)).translate(s * x, (y0 + y1) / 2, (z0 + z1) / 2), WHITE);
  };
  const y = h + r;
  const slant = Math.hypot(back - top, y);
  const low = -FOOT / 3;
  g = {
    frame: mergeGeometries([...[-1, 1].flatMap((s) => [post(s * x, 0, y, r), post(s * x, back, 0.05, 0.03), stay(s, y, 0, y, top), stay(s, y, top, 0.05, back)]), bar(y, 0, r), bar(y, top, 0.03)])!,
    net: mergeGeometries([
      netPiece([[-x, y, 0], [-x, y, top], [x, y, top], [x, y, 0]], [[0, 0], [0, top], [2 * x, top], [2 * x, 0]]),
      netPiece([[-x, y, top], [-x, 0, back], [x, 0, back], [x, y, top]], [[0, 0], [0, slant], [2 * x, slant], [2 * x, 0]]),
      netPiece([[-x, 0, back], [-x, low, back], [x, low, back], [x, 0, back]], [[0, 0], [0, -low], [2 * x, -low], [2 * x, 0]]),
      ...[-1, 1].flatMap((s) => [
        netPiece([[s * x, y, 0], [s * x, low, 0], [s * x, low, top], [s * x, y, top]], [[0, 0], [0, y - low], [top, y - low], [top, 0]]),
        netPiece([[s * x, y, top], [s * x, low, top], [s * x, low, back], [s * x, 0, back]], [[top, 0], [top, y - low], [back, y - low], [back, y]]),
      ]),
    ])!,
  };
  goals.set(key, g);
  return g;
}

/** The two goals of a pitch: full-size ones, or those for children on a pitch less than 45 m wide. */
function goalsFor([w, l]: Size): StandingPart[] {
  const { frame: posts, net } = w < 45 ? goal(5, 2) : goal(7.32, 2.44);
  const feet: Foot[] = [
    { x: 0, z: l / 2, turn: 0 },
    { x: 0, z: -l / 2, turn: 180 },
  ];
  return [
    { geometry: posts, material: 'solid', feet },
    { geometry: net, material: 'net', feet },
  ];
}

/** A football pitch, `size` between its lines; without a surface its lines lie on the ground as it is. */
export const footballPitch = (size: Size, goals: boolean, surface?: PitchSurface): ObjectParts => ({ ground: [...(surface ? [turf(size, surface)] : []), ...footballLines(size)], ...(goals ? { standing: goalsFor(size) } : {}) });

export const FOOTBALL_PITCH: PlotType = {
  id: 'football-pitch',
  name: 'edit.object.type.footballPitch',
  icon: lineDrawing('<rect x="5.5" y="2.5" width="13" height="19" rx="1"/><path d="M5.5 12h13M9 2.5V6h6V2.5M9 21.5V18h6v3.5"/><circle cx="12" cy="12" r="2.4"/>'),
  presets: [[64, 100], [37, 55], [27, 37]],
  limits: FOOTBALL_FIELD,
  options: [{ sort: 'switch', id: 'goals', name: 'edit.object.option.goals', standard: true }],
  bare: BORDER,
  builder: { sort: 'code', build: (size, options): ObjectParts => footballPitch(size, !!options.goals, 'grass') },
};

export const SPORTS: ObjectCategory = { id: 'sports', name: 'edit.object.group.sports', types: [FOOTBALL_PITCH] };
