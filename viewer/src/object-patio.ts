/**
 * The shapes for gardens and patios (object-patio-types.ts), made in code: usual garden furniture, not one of a real
 * product. All look towards −z, and what stands goes on below the ground, for a slope.
 */
import { CylinderGeometry, ExtrudeGeometry, Shape, SphereGeometry, type BufferGeometry } from 'three';
import type { GroundArea, Rgb } from './object-catalog.ts';
import type { Size } from './object-doc.ts';
import { flowers, shrub, type Point } from './object-garden.ts';
import { bar, block, shape, tube } from './object-shapes.ts';
import { netPiece } from './object-sports.ts';
import { coloured, STEEL } from './street-furniture.ts';

const FOOT = 0.5;
const DARK: Rgb = [0.035, 0.037, 0.04];
const GLASS: Rgb = [0.06, 0.085, 0.1];
const ROOF: Rgb = [0.075, 0.05, 0.042];
const CUSHION: Rgb = [0.5, 0.48, 0.43];
const LEAF: Rgb = [0.035, 0.085, 0.02];
const LOG: Rgb = [0.09, 0.055, 0.032];
const both = [-1, 1] as const;

const darker = ([r, g, b]: Rgb, k: number): Rgb => [r * k, g * k, b * k];
/** A shape that is made once for each colour and size. */
const made = (name: string, make: (rgb: Rgb, size: Size) => BufferGeometry[]): ((rgb: Rgb, size: Size) => BufferGeometry) => (rgb, size) => shape(`${name} ${size.join(' ')} ${rgb.join(' ')}`, () => make(rgb, size));
/** Four legs, from below the ground to `top`. */
const legs = (x: number, z: number, top: number, thick: number, rgb: Rgb, foot = 0.3): BufferGeometry[] => both.flatMap((i) => both.map((j) => block([thick, top + foot, thick], [i * x, (top - foot) / 2, j * z], rgb)));
const spread = (from: number, to: number, most: number): number[] => {
  const n = Math.max(1, Math.ceil((to - from) / most));
  return Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
};

/** A hut of boards with a door and a window in front, under a roof that slopes to both sides. */
export const shed = made('shed', (rgb, [w, l]) => {
  const [x, z, wall, ridge] = [w / 2 - 0.12, l / 2 - 0.12, 1.95, 1.95 + w * 0.2];
  const outline = new Shape();
  outline.moveTo(-x, -FOOT).lineTo(x, -FOOT).lineTo(x, wall).lineTo(0, ridge).lineTo(-x, wall).closePath();
  const seam = darker(rgb, 0.45);
  const trim = darker(rgb, 0.7);
  const top = (at: number): number => ridge - ((ridge - wall) * Math.abs(at)) / x;
  const slope = Math.atan2(ridge - wall, x);
  const half = Math.hypot(ridge - wall, x) + 0.14;
  const door = -x * 0.35;
  return [
    coloured(new ExtrudeGeometry(outline, { depth: 2 * z, bevelEnabled: false }).translate(0, 0, -z), rgb),
    // the seams between the boards
    ...spread(-x, x, 0.4).slice(1, -1).flatMap((at) => both.map((s) => block([0.015, top(at), 0.012], [at, top(at) / 2, s * z], seam))),
    ...spread(-z, z, 0.4).slice(1, -1).flatMap((at) => both.map((s) => block([0.012, wall, 0.015], [s * x, wall / 2, at], seam))),
    ...both.flatMap((i) => both.map((j) => block([0.09, wall + FOOT, 0.09], [i * x, (wall - FOOT) / 2, j * z], trim))),
    ...both.map((s) => coloured(block([half, 0.06, 2 * z + 0.3], [0, 0, 0], ROOF).translate(half / 2, 0, 0).rotateZ(-slope).rotateY(s < 0 ? Math.PI : 0).translate(0, ridge + 0.03, 0), ROOF)),
    block([0.86, 1.82, 0.03], [door, 0.93, -z - 0.012], trim),
    block([0.74, 1.72, 0.03], [door, 0.9, -z - 0.022], darker(rgb, 1.15)),
    ...[0.35, 1.45].map((y) => block([0.74, 0.08, 0.02], [door, y, -z - 0.042], trim)),
    block([0.03, 0.12, 0.03], [door + 0.3, 0.95, -z - 0.05], STEEL),
    ...(x > 0.95 ? [block([0.56, 0.5, 0.03], [x * 0.55, 1.4, -z - 0.012], trim), block([0.46, 0.4, 0.03], [x * 0.55, 1.4, -z - 0.02], GLASS), block([0.03, 0.4, 0.03], [x * 0.55, 1.4, -z - 0.026], trim)] : []),
  ];
});

/** Beams on posts, with rafters across, open to the sky. */
export const pergola = made('pergola', (rgb, [w, l]) => {
  const [x, z, high] = [w / 2 - 0.25, l / 2 - 0.25, 2.3];
  return [
    ...spread(-x, x, 3.2).flatMap((at) => both.flatMap((s) => [
      block([0.12, high + FOOT, 0.12], [at, (high - FOOT) / 2, s * z], rgb),
      // the braces under the beams, inside only
      ...both.filter((d) => Math.abs(at + d * 0.45) < x).map((d) => bar([at, high - 0.5, s * z], [at + d * 0.45, high - 0.03, s * z], 0.035, rgb, 4)),
    ])),
    ...both.map((s) => block([w, 0.16, 0.08], [0, high + 0.08, s * z], rgb)),
    ...spread(-x, x, 0.5).map((at) => block([0.05, 0.13, l], [at, high + 0.22, 0], darker(rgb, 0.9))),
  ];
});

/** An open summer house with six sides, a railing and a pointed roof; one enters it from −z. */
export const gazebo = made('gazebo', (rgb, [w]) => {
  const [r, high, sides] = [w / 2 - 0.3, 2.2, 6];
  // (an open side in front, not a corner)
  const at = (i: number, k = 1): Point => [k * r * Math.sin(((i + 0.5) * 2 * Math.PI) / sides + Math.PI), k * r * Math.cos(((i + 0.5) * 2 * Math.PI) / sides + Math.PI)];
  const roof = (y: number, tall: number, rgbOf: Rgb): BufferGeometry => coloured(new CylinderGeometry(0.02, w / 2, tall, sides, 1, true).toNonIndexed().rotateY(Math.PI / sides).translate(0, y + tall / 2, 0), rgbOf);
  const inside = new CylinderGeometry(0.02, w / 2 - 0.02, w * 0.28, sides, 1, true).toNonIndexed().rotateY(Math.PI / sides).scale(-1, 1, 1).translate(0, high + w * 0.14 - 0.03, 0);
  const parts = [roof(high, w * 0.28, ROOF), coloured(inside, darker(rgb, 0.7)), tube(0.03, 0.05, 0.3, high + w * 0.28 - 0.05, 6, rgb), coloured(new CylinderGeometry(r + 0.12, r + 0.12, 0.1 + FOOT, sides).toNonIndexed().rotateY(Math.PI / sides).translate(0, (0.1 - FOOT) / 2, 0), darker(rgb, 0.8))];
  for (let i = 0; i < sides; i++) {
    const [[ax, az], [bx, bz]] = [at(i), at(i + 1)];
    parts.push(block([0.12, high, 0.12], [ax, high / 2, az], rgb), bar([ax, high - 0.06, az], [bx, high - 0.06, bz], 0.06, rgb, 4));
    if (Math.abs(ax + bx) < 0.01 && az < 0) continue;
    for (const y of [0.3, 0.92]) parts.push(bar([ax, y, az], [bx, y, bz], 0.035, rgb, 4));
    for (const k of [0.2, 0.4, 0.6, 0.8]) parts.push(bar([ax + (bx - ax) * k, 0.3, az + (bz - az) * k], [ax + (bx - ax) * k, 0.92, az + (bz - az) * k], 0.022, rgb, 4));
  }
  return parts;
});

/** A table of slats for as many places as its size has room for. */
export const gardenTable = made('garden-table', (rgb, [w, l]) => {
  const n = Math.max(3, Math.round(l / 0.15));
  const wide = l / n;
  return [
    ...Array.from({ length: n }, (_, i) => block([w, 0.035, wide - 0.012], [0, 0.735, -l / 2 + wide * (i + 0.5)], rgb)),
    ...both.flatMap((s) => [block([w - 0.12, 0.07, 0.03], [0, 0.68, s * (l / 2 - 0.09)], darker(rgb, 0.85)), block([0.03, 0.07, l - 0.18], [s * (w / 2 - 0.09), 0.68, 0], darker(rgb, 0.85))]),
    ...legs(w / 2 - 0.09, l / 2 - 0.09, 0.71, 0.07, darker(rgb, 0.85)),
  ];
});

/** A chair with arms. */
export const gardenChair = made('garden-chair', (rgb) => [
  ...[-0.17, -0.055, 0.06, 0.175].map((z) => block([0.5, 0.03, 0.1], [0, 0.44, z], rgb)),
  ...[0.58, 0.7, 0.82].map((y) => block([0.5, 0.085, 0.025], [0, y, 0.21 + (y - 0.44) * 0.22], rgb, 0.21)),
  ...both.flatMap((s) => [
    block([0.045, 0.64 + 0.3, 0.045], [s * 0.26, 0.17, -0.22], darker(rgb, 0.85)),
    bar([s * 0.26, -0.3, 0.2], [s * 0.26, 0.44, 0.2], 0.03, darker(rgb, 0.85), 4),
    bar([s * 0.26, 0.44, 0.2], [s * 0.26, 0.88, 0.31], 0.03, darker(rgb, 0.85), 4),
    block([0.055, 0.03, 0.5], [s * 0.26, 0.65, 0.01], rgb),
  ]),
]);

/** A bed for the sun, its head up. */
export const sunLounger = made('sun-lounger', (rgb) => [
  ...both.map((s) => block([0.05, 0.05, 1.9], [s * 0.31, 0.28, 0], rgb)),
  ...legs(0.31, 0.75, 0.28, 0.05, rgb),
  ...spread(-0.92, 0.3, 0.17).map((z) => block([0.6, 0.02, 0.11], [0, 0.31, z], rgb)),
  block([0.58, 0.07, 1.27], [0, 0.355, -0.32], CUSHION),
  block([0.58, 0.07, 0.72], [0, 0.55, 0.6], CUSHION, 0.6),
  block([0.6, 0.02, 0.72], [0, 0.5, 0.625], rgb, 0.6),
]);

/** A low sofa with soft cushions, one for each 0.7 m. */
export const gardenSofa = made('garden-sofa', (rgb, [w, l]) => {
  const inner = w - 0.3;
  const seats = Math.max(1, Math.round(inner / 0.7));
  const wide = inner / seats;
  return [
    block([w, 0.24 + 0.3, l], [0, (0.3 - 0.24) / 2, 0], rgb),
    block([w, 0.4, 0.14], [0, 0.45, l / 2 - 0.07], rgb),
    ...both.map((s) => block([0.14, 0.3, l - 0.14], [s * (w / 2 - 0.07), 0.4, -0.07], rgb)),
    ...Array.from({ length: seats }, (_, i) => -inner / 2 + wide * (i + 0.5)).flatMap((x) => [block([wide - 0.02, 0.15, l - 0.18], [x, 0.345, -0.08], CUSHION), block([wide - 0.03, 0.36, 0.14], [x, 0.6, l / 2 - 0.22], darker(CUSHION, 0.93), -0.18)]),
  ];
});

/** A parasol, open, `size` wide. */
export const parasol = made('parasol', (rgb, [w]) => {
  const [r, rim, tall, sides] = [w / 2, 2.05, w * 0.13, 8];
  const cloth = (): BufferGeometry => new CylinderGeometry(0.03, r, tall, sides, 1, true).toNonIndexed().translate(0, rim + tall / 2, 0);
  const edge = (): BufferGeometry => new CylinderGeometry(r, r, 0.12, sides, 1, true).toNonIndexed().translate(0, rim - 0.06, 0);
  return [
    coloured(cloth(), rgb),
    coloured(edge(), darker(rgb, 0.85)),
    // the same from below
    ...[cloth(), edge()].map((g) => coloured(g.scale(-1, 1, 1), darker(rgb, 0.6))),
    tube(0.024, 0.024, rim + tall + 0.12, 0, 8, LOG),
    tube(0.27, 0.3, 0.08 + 0.3, -0.3, 14, DARK),
    ...Array.from({ length: sides }, (_, i) => (i * 2 * Math.PI) / sides).map((a) => bar([0, rim - 0.25, 0], [r * 0.55 * Math.sin(a), rim + tall * 0.42, r * 0.55 * Math.cos(a)], 0.01, LOG, 4)),
  ];
});

/** A round grill for charcoal on three legs, with a lid and a shelf beside it. */
export const barbecue = made('barbecue', (rgb) => [
  coloured(new SphereGeometry(0.29, 18, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).translate(0, 0.76, 0), rgb),
  coloured(new SphereGeometry(0.29, 18, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.72, 1).translate(0, 0.775, 0), rgb),
  tube(0.3, 0.3, 0.02, 0.757, 18, STEEL),
  bar([-0.09, 1.03, 0], [0.09, 1.03, 0], 0.016, LOG),
  ...both.map((s) => bar([s * 0.09, 0.95, 0], [s * 0.09, 1.03, 0], 0.01, STEEL, 4)),
  ...[0, 1, 2].map((i) => (i * 2 * Math.PI) / 3).map((a) => bar([0.15 * Math.sin(a), 0.55, 0.15 * Math.cos(a)], [0.3 * Math.sin(a), -0.2, 0.3 * Math.cos(a)], 0.014, STEEL)),
  tube(0.17, 0.17, 0.02, 0.25, 12, STEEL),
  block([0.3, 0.025, 0.36], [0.46, 0.74, 0], LOG),
  bar([0.27, 0.6, 0], [0.55, 0.73, 0], 0.012, STEEL, 4),
].map((g) => g.translate(-0.155, 0, 0)));

const TRAMPOLINE = { mat: 0.75, net: 2.45, sides: 16, pad: 0.28 } as const;
/** A round trampoline with a safety net: its frame, and the net, which has a material of its own. */
export const gardenTrampoline = made('garden-trampoline', (rgb, [w]) => {
  const { mat, net, pad, sides } = TRAMPOLINE;
  const r = w / 2 - 0.08;
  const around = (i: number, n: number, k = r): Point => [k * Math.sin((i * 2 * Math.PI) / n), k * Math.cos((i * 2 * Math.PI) / n)];
  const posts = Math.max(6, 2 * Math.round(w));
  return [
    tube(r, r, 0.05, mat - 0.05, 2 * sides, rgb),
    tube(r - pad, r - pad, 0.02, mat, 2 * sides, DARK),
    ...Array.from({ length: posts }, (_, i) => around(i, posts)).flatMap(([x, z]) => [bar([x, -FOOT, z], [x, net, z], 0.022, STEEL), tube(0.035, 0.035, 1.2, mat + 0.2, 6, rgb).translate(x, 0, z)]),
    ...Array.from({ length: sides }, (_, i) => bar([around(i, sides)[0], net, around(i, sides)[1]], [around(i + 1, sides)[0], net, around(i + 1, sides)[1]], 0.018, STEEL, 4)),
  ];
});
export const trampolineNet = ([w]: Size): BufferGeometry =>
  shape(`trampoline-net ${w}`, () => {
    const { mat, net, sides, pad } = TRAMPOLINE;
    const r = w / 2 - 0.08;
    const high = net - mat;
    return Array.from({ length: sides }, (_, i) => {
      const at = (k: number, y: number): [number, number, number] => [(y > mat ? r : r - pad * 0.3) * Math.sin((k * 2 * Math.PI) / sides), y, (y > mat ? r : r - pad * 0.3) * Math.cos((k * 2 * Math.PI) / sides)];
      const wide = (2 * Math.PI * r) / sides;
      return netPiece([at(i, mat), at(i, net), at(i + 1, net), at(i + 1, mat)], [[i * wide, 0], [i * wide, high], [(i + 1) * wide, high], [(i + 1) * wide, 0]]);
    });
  });

/** A box of earth to plant in. */
export const planter = made('planter', (rgb, [w, l]) => {
  const high = w === l ? w * 0.95 : 0.42;
  return [block([w, high + 0.2, l], [0, (high - 0.2) / 2, 0], rgb), ...both.flatMap((s) => [block([w + 0.03, 0.045, 0.05], [0, high, s * (l / 2 - 0.01)], darker(rgb, 0.85)), block([0.05, 0.045, l + 0.03], [s * (w / 2 - 0.01), high, 0], darker(rgb, 0.85))]), block([w - 0.08, 0.02, l - 0.08], [0, high - 0.03, 0], [0.05, 0.04, 0.026])];
});
/** What grows in it: flowers in a long one, a round bush in the others. */
export const planted = ([w, l]: Size, bloom: Rgb): BufferGeometry =>
  shape(`planted ${w} ${l} ${bloom.join(' ')}`, () =>
    w === l ? [shrub(w * 1.05, LEAF).clone().translate(0, w * 0.9, 0)] : spread(-w / 2 + 0.17, w / 2 - 0.17, 0.3).map((x, i) => flowers(bloom).clone().scale(0.75, 1, 0.75).rotateY(i * 2).translate(x, 0.38, 0)),
  );

/** A bowl of steel on a ring, with wood in it. */
export const fireBowl = made('fire-bowl', (rgb, [w]) => {
  const r = w / 2;
  const bowl = (k: number): BufferGeometry => new CylinderGeometry(r * k, r * 0.5 * k, 0.24, 16, 1, true).translate(0, 0.38, 0);
  return [
    coloured(bowl(1), rgb),
    coloured(bowl(0.97).scale(-1, 1, 1), DARK),
    tube(r * 0.5, r * 0.5, 0.02, 0.25, 16, DARK),
    ...[0, 1, 2].map((i) => (i * 2 * Math.PI) / 3).map((a) => bar([r * 0.45 * Math.sin(a), 0.28, r * 0.45 * Math.cos(a)], [r * 0.8 * Math.sin(a), -0.2, r * 0.8 * Math.cos(a)], 0.018, rgb)),
    ...[0, 1, 2, 3].map((i) => (i * 2 * Math.PI) / 4 + 0.3).map((a) => bar([0.6 * r * Math.sin(a), 0.36, 0.6 * r * Math.cos(a)], [0, 0.62, 0], 0.045, LOG)),
  ];
});

export type Surface = 'slabs' | 'boards' | 'gravel';
/** A flat place on the ground: slabs or boards with their joints, or gravel. */
export function terrace([w, l]: Size, surface: Surface, rgb: Rgb): GroundArea[] {
  const [x, z] = [w / 2, l / 2];
  const area = (x0: number, z0: number, x1: number, z1: number, colour: Rgb, line?: true): GroundArea => ({ ring: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], colour, under: true, ...(line ? { line } : {}) });
  const joint = darker(rgb, 0.55);
  const half = 0.012;
  // (on a large one they are wider apart: at most 40 each way)
  const joints = (from: number, to: number, each: number): number[] => spread(from, to, Math.max(each, (to - from) / 40)).slice(1, -1);
  return [
    area(-x, -z, x, z, rgb),
    ...(surface === 'slabs' ? joints(-x, x, 0.6).map((at) => area(at - half, -z, at + half, z, joint, true)) : []),
    ...(surface === 'gravel' ? [] : joints(-z, z, surface === 'slabs' ? 0.6 : 0.18).map((at) => area(-x, at - half, x, at + half, joint, true))),
  ];
}

