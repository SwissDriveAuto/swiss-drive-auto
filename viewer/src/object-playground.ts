/**
 * Playground equipment (pure): simple shapes, each once, for the object designer and for the mapped playgrounds
 * (mapped-parks.ts) alike. The sizes are usual ones of equipment for public playgrounds; the sizes of the plots are
 * those of the build (`PLAY_SIZES`). In its own frame each lies along z: a swing swings that way, a slide goes down to −z.
 */
import { BoxGeometry, CylinderGeometry, IcosahedronGeometry, Quaternion, TorusGeometry, Vector3, type BufferGeometry } from 'three';
import { swingWidth, type PlayItem } from '../../tools/map/world/objects-format.ts';
import type { ObjectParts, Rgb } from './object-catalog.ts';
import type { Size } from './object-doc.ts';
import { shape } from './object-shapes.ts';
import { BENCH_WOOD as WOOD, coloured } from './street-furniture.ts';

type At = readonly [x: number, y: number, z: number];
const STEEL: Rgb = [0.3, 0.31, 0.32];
const DARK: Rgb = [0.025, 0.026, 0.028];
const ROPE: Rgb = [0.09, 0.08, 0.065];
const SAND: Rgb = [0.5, 0.41, 0.27];
/** How far the feet go on below the ground, for a slope, m. */
const FOOT = 0.5;

const UP = new Vector3(0, 1, 0);
/** A round bar from one place to another. */
function bar(from: At, to: At, r: number, rgb: Rgb, sides = 6): BufferGeometry {
  const [a, b] = [new Vector3(...from), new Vector3(...to)];
  const way = b.clone().sub(a);
  const g = new CylinderGeometry(r, r, way.length(), sides, 1, sides < 6);
  return coloured(g.applyQuaternion(new Quaternion().setFromUnitVectors(UP, way.normalize())).translate(...a.add(b).multiplyScalar(0.5).toArray()), rgb);
}
/** A box with its middle at a place, tilted about x: its −z end goes down when `tilt` is positive. */
const block = (size: At, at: At, rgb: Rgb, tilt = 0): BufferGeometry => coloured(new BoxGeometry(...size).rotateX(-tilt).translate(...at), rgb);
/** A post from below the ground. */
const post = (x: number, z: number, top: number, half: number, rgb: Rgb): BufferGeometry => block([2 * half, top + FOOT, 2 * half], [x, (top - FOOT) / 2, z], rgb);
const both = [-1, 1] as const;

/** The two A-shaped legs and the beam of a swing. */
const swingFrame = (w: number, l: number, high: number, rgb: Rgb): BufferGeometry[] => [
  bar([-w / 2, high, 0], [w / 2, high, 0], 0.05, STEEL),
  ...both.flatMap((x) => both.map((z) => bar([(x * w) / 2, -FOOT, z * (l / 2) * (1 + FOOT / high)], [x * (w / 2 - 0.05), high, 0], 0.045, rgb))),
];

function swing([w, l]: Size, rgb: Rgb): BufferGeometry[] {
  const seats = Math.max(1, Math.round((w - swingWidth(0)) / (swingWidth(1) - swingWidth(0))));
  return [
    ...swingFrame(w, l, 2.3, rgb),
    ...Array.from({ length: seats }, (_, i) => (i - (seats - 1) / 2) * 1.2).flatMap((x) => [block([0.44, 0.04, 0.2], [x, 0.45, 0], DARK), ...both.map((s) => bar([x + s * 0.21, 0.45, 0], [x + s * 0.23, 2.3, 0], 0.012, STEEL, 4))]),
  ];
}
const basketSwing = ([w, l]: Size, rgb: Rgb): BufferGeometry[] => [
  ...swingFrame(w, l, 2.3, rgb),
  coloured(new TorusGeometry(0.55, 0.06, 5, 14).rotateX(Math.PI / 2).translate(0, 0.5, 0), DARK),
  coloured(new CylinderGeometry(0.53, 0.45, 0.06, 12).translate(0, 0.46, 0), ROPE),
  ...both.flatMap((x) => both.map((z) => bar([x * 0.39, 0.5, z * 0.39], [x * 0.75, 2.3, 0], 0.012, ROPE, 4))),
];

/** A chute from the deck at the back down to −z, and the ladder up to it. */
function slide([w, l]: Size, rgb: Rgb): BufferGeometry[] {
  const high = Math.max(0.9, Math.min(2.4, l * 0.42));
  const [top, foot] = [l / 2 - 0.75, -l / 2 + 0.55];
  const [run, drop] = [top - foot, high - 0.28];
  const [long, tilt] = [Math.hypot(run, drop), Math.atan2(drop, run)];
  const middle: At = [0, 0.28 + drop / 2, (top + foot) / 2];
  return [
    block([w - 0.08, 0.04, long], middle, STEEL, tilt),
    block([w - 0.08, 0.04, 0.6], [0, 0.27, foot - 0.27], STEEL),
    ...both.flatMap((x) => [block([0.05, 0.2, long], [x * (w / 2 - 0.03), middle[1] + 0.07, middle[2]], rgb, tilt), block([0.05, 0.2, 0.58], [x * (w / 2 - 0.03), 0.34, foot - 0.26], rgb), post(x * (w / 2 - 0.06), foot, 0.25, 0.03, STEEL)]),
    block([w, 0.05, 0.4], [0, high, top + 0.19], WOOD),
    ...both.flatMap((x) => [bar([x * (w / 2 - 0.04), -FOOT, l / 2 + 0.1], [x * (w / 2 - 0.04), high, top + 0.38], 0.025, STEEL), bar([x * (w / 2 - 0.04), high, top + 0.38], [x * (w / 2 - 0.04), high + 0.7, top + 0.3], 0.02, rgb), bar([x * (w / 2 - 0.04), high + 0.7, top + 0.3], [x * (w / 2 - 0.04), high + 0.1, top - 0.15], 0.02, rgb)]),
    ...Array.from({ length: Math.floor(high / 0.3) }, (_, i) => (i + 1) * 0.3).filter((y) => y < high - 0.1).map((y) => {
      const z = l / 2 - ((l / 2 - top - 0.38) * y) / high;
      return bar([-w / 2 + 0.04, y, z], [w / 2 - 0.04, y, z], 0.018, STEEL, 5);
    }),
  ];
}

/** A tower with a deck, a roof, a ladder and a wall to climb. Its slide is a thing of its own, where one is mapped. */
function playTower([w, l]: Size, rgb: Rgb): BufferGeometry[] {
  const [x, deck, top] = [w / 2 - 0.08, 1.35, 2.75];
  const [front, back] = [-l / 2 + 0.55, l / 2 - 0.45];
  const [depth, middle] = [back - front, (front + back) / 2];
  return [
    ...both.flatMap((s) => [front, back].map((z) => post(s * x, z, top, 0.055, WOOD))),
    block([w, 0.06, depth + 0.1], [0, deck, middle], WOOD),
    // the roof, two sheets that meet over the middle
    ...both.map((s) => coloured(new BoxGeometry(w * 0.62, 0.05, depth + 0.35).rotateZ(-s * 0.62).translate(s * w * 0.25, top + 0.22, middle), rgb)),
    ...both.flatMap((s) => [0.35, 0.75].map((y) => block([0.05, 0.12, depth], [s * x, deck + y, middle], y < 0.5 ? rgb : WOOD))),
    // the ladder in front, the wall behind
    ...both.map((s) => bar([s * 0.3, -FOOT, -l / 2 - 0.1], [s * 0.3, deck, front], 0.03, WOOD)),
    ...[0.3, 0.6, 0.9, 1.15].map((y) => bar([-0.3, y, -l / 2 + (0.55 * y) / deck], [0.3, y, -l / 2 + (0.55 * y) / deck], 0.022, STEEL, 5)),
    coloured(new BoxGeometry(w - 0.3, deck + 0.35, 0.05).rotateX(-0.28).translate(0, deck / 2 - 0.1, back + 0.24), WOOD),
    ...[[-0.45, 0.3], [0.2, 0.45], [-0.15, 0.75], [0.45, 0.95], [-0.35, 1.1]].map(([a, y]) => block([0.14, 0.1, 0.09], [a!, y!, back + 0.44 - y! * 0.28], rgb)),
  ];
}

/** A net of ropes round a mast. */
function climbingPyramid([w, l]: Size, rgb: Rgb): BufferGeometry[] {
  const high = 0.8 * Math.min(w, l);
  const corner = (k: number, y: number): At => {
    const s = 1 - y / high;
    return [([-1, 1, 1, -1][k % 4]! * w * s) / 2, y, ([-1, -1, 1, 1][k % 4]! * l * s) / 2];
  };
  const mix = (a: At, b: At, t: number): At => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const rounds = [0.16, 0.34, 0.52, 0.7].map((s) => s * high);
  const rope = (a: At, b: At): BufferGeometry => bar(a, b, 0.018, ROPE, 4);
  return [
    bar([0, -FOOT, 0], [0, high + 0.1, 0], 0.07, rgb, 8),
    coloured(new IcosahedronGeometry(0.13, 1).translate(0, high + 0.14, 0), rgb),
    ...[0, 1, 2, 3].flatMap((k) => [
      bar(corner(k, 0), corner(k, high * 0.97), 0.022, ROPE, 4),
      post(corner(k, 0)[0], corner(k, 0)[2], 0.12, 0.06, STEEL),
      ...rounds.map((y) => rope(corner(k, y), corner(k + 1, y))),
      ...[1 / 3, 2 / 3].map((t) => rope(mix(corner(k, rounds[0]!), corner(k + 1, rounds[0]!), t), mix(corner(k, rounds[3]!), corner(k + 1, rounds[3]!), t))),
      rope(corner(k, rounds[1]!), [0, rounds[1]!, 0]),
      rope(corner(k, rounds[3]!), [0, rounds[3]!, 0]),
    ]),
  ];
}

const sandpit = ([w, l]: Size): BufferGeometry[] => [
  block([w - 0.2, 0.12 + FOOT, l - 0.2], [0, (0.12 - FOOT) / 2, 0], SAND),
  ...both.flatMap((s) => [block([0.2, 0.28 + FOOT, l], [s * (w / 2 - 0.1), (0.28 - FOOT) / 2, 0], WOOD), block([w - 0.4, 0.28 + FOOT, 0.2], [0, (0.28 - FOOT) / 2, s * (l / 2 - 0.1)], WOOD)]),
];

/** One end is down. */
function seesaw([w, l]: Size, rgb: Rgb): BufferGeometry[] {
  const [high, tilt] = [0.55, 0.24];
  const on = (z: number, y = 0): At => [0, high + z * Math.sin(tilt) + y, z * Math.cos(tilt)];
  return [
    ...both.map((x) => bar([x * w * 0.4, -FOOT, 0], [x * 0.12, high, 0], 0.045, STEEL)),
    bar([-0.14, high, 0], [0.14, high, 0], 0.04, STEEL),
    block([0.16, 0.1, l], on(0, 0.04), WOOD, tilt),
    ...both.flatMap((s) => [block([0.32, 0.05, 0.32], on(s * (l / 2 - 0.2), 0.12), rgb, tilt), bar(on(s * (l / 2 - 0.55), 0.05), on(s * (l / 2 - 0.55), 0.36), 0.018, STEEL, 5), bar([-0.16, ...(on(s * (l / 2 - 0.55), 0.36).slice(1) as [number, number])], [0.16, ...(on(s * (l / 2 - 0.55), 0.36).slice(1) as [number, number])], 0.018, STEEL, 5), block([0.2, 0.08, 0.2], [0, 0.03, s * (l / 2 - 0.25)], DARK)]),
  ];
}

/** An animal on a spring, which looks to −z. */
const springRider = (_: Size, rgb: Rgb): BufferGeometry[] => [
  block([0.34, 0.06 + FOOT, 0.34], [0, (0.06 - FOOT) / 2, 0], STEEL),
  ...[0, 1, 2, 3, 4].map((i) => coloured(new TorusGeometry(0.1, 0.018, 4, 10).rotateX(Math.PI / 2 + (i % 2 ? 0.16 : -0.16)).translate(0, 0.1 + i * 0.065, 0), DARK)),
  block([0.2, 0.26, 0.72], [0, 0.55, 0.02], rgb),
  block([0.26, 0.05, 0.3], [0, 0.7, 0.12], DARK),
  block([0.14, 0.42, 0.2], [0, 0.78, -0.3], rgb, 0.35),
  block([0.13, 0.16, 0.32], [0, 0.97, -0.44], rgb, 0.3),
  ...both.map((x) => block([0.03, 0.1, 0.05], [x * 0.045, 1.08, -0.34], DARK)),
  bar([-0.22, 0.82, -0.22], [0.22, 0.82, -0.22], 0.018, STEEL, 5),
  bar([-0.24, 0.42, -0.1], [0.24, 0.42, -0.1], 0.02, STEEL, 5),
];

const roundabout = ([w]: Size, rgb: Rgb): BufferGeometry[] => {
  const r = w / 2;
  const at = (k: number, s: number, y: number): At => [Math.cos((k * Math.PI) / 2 + 0.4) * r * s, y, Math.sin((k * Math.PI) / 2 + 0.4) * r * s];
  return [
    coloured(new CylinderGeometry(r, r, 0.06, 20).translate(0, 0.14, 0), rgb),
    coloured(new CylinderGeometry(r * 0.35, r * 0.4, 0.12 + FOOT, 10).translate(0, (0.12 - FOOT) / 2, 0), DARK),
    bar([0, 0.1, 0], [0, 0.85, 0], 0.045, STEEL),
    ...[0, 1, 2, 3].flatMap((k) => [bar(at(k, 0.85, 0.15), at(k, 0.85, 0.8), 0.022, STEEL), bar(at(k, 0.85, 0.8), at(k, 0, 0.8), 0.022, STEEL)]),
  ];
};

/** A small house with a door to −z and a window on the other sides. */
function playhouse([w, l]: Size, rgb: Rgb): BufferGeometry[] {
  const [a, b, high] = [w / 2 - 0.12, l / 2 - 0.12, 1.25];
  const wall = (wide: number, at: At, tall: number, turned: boolean): BufferGeometry => block(turned ? [0.05, tall, wide] : [wide, tall, 0.05], at, WOOD);
  /** A wall with a window. */
  const open = (wide: number, x: number, z: number, turned: boolean): BufferGeometry[] => [
    wall(wide, [x, (0.6 - FOOT) / 2, z], 0.6 + FOOT, turned), wall(wide, [x, high - 0.09, z], 0.18, turned),
    ...both.map((s) => wall(wide * 0.28, turned ? [x, 0.83, z + s * wide * 0.36] : [x + s * wide * 0.36, 0.83, z], 0.48, turned)),
  ];
  return [
    ...open(2 * b, -a, 0, true), ...open(2 * b, a, 0, true), ...open(2 * a, 0, b, false),
    ...both.map((s) => wall(2 * a * 0.31, [s * a * 0.69, (high - FOOT) / 2, -b], high + FOOT, false)), wall(2 * a * 0.4, [0, high - 0.06, -b], 0.12, false),
    ...both.map((s) => coloured(new BoxGeometry(w * 0.66, 0.05, l + 0.12).rotateZ(-s * 0.6).translate(s * w * 0.25, high + 0.2, 0), rgb)),
    // the gables under the roof
    ...both.map((s) => coloured(new CylinderGeometry(0.01, a * 0.98, 0.5, 4, 1).rotateY(Math.PI / 4).scale(1.41, 1, 0.03).translate(0, high + 0.2, s * b), WOOD)),
  ];
}

const balanceBeam = ([, l]: Size, rgb: Rgb): BufferGeometry[] => [block([0.16, 0.14, l], [0, 0.35, 0], WOOD), ...both.map((s) => post(0, s * (l / 2 - 0.25), 0.3, 0.06, rgb))];
const trampoline = ([w, l]: Size, rgb: Rgb): BufferGeometry[] => [block([w, 0.05 + FOOT, l], [0, (0.05 - FOOT) / 2, 0], rgb), block([w - 0.45, 0.02, l - 0.45], [0, 0.06, 0], DARK)];

const SHAPES: Readonly<Record<PlayItem, (size: Size, rgb: Rgb) => BufferGeometry[]>> = {
  swing, 'basket-swing': basketSwing, slide, 'play-tower': playTower, 'climbing-pyramid': climbingPyramid, sandpit, seesaw, 'spring-rider': springRider, roundabout, playhouse, 'balance-beam': balanceBeam, trampoline,
};

/** Equal sizes are one shape: they are rounded to this, m. */
const ROUND = 0.2;
/** A piece of equipment of this size with parts in this colour. */
export function playParts(item: PlayItem, [w, l]: Size, rgb: Rgb): ObjectParts {
  const size: Size = [Math.max(0.2, Math.round(w / ROUND) * ROUND), Math.max(0.2, Math.round(l / ROUND) * ROUND)];
  return { standing: [{ geometry: shape(`${item} ${size.map((v) => v.toFixed(1)).join(' ')} ${rgb.join()}`, () => SHAPES[item](size, rgb)), material: 'solid', feet: [{ x: 0, z: 0, turn: 0 }] }] };
}
