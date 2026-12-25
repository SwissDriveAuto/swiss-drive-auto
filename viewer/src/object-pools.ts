/**
 * Swimming pools and the table for table tennis, for the object designer (pure). A pool in the ground is flat on it like
 * a sports place: the water, its edge and the lanes follow the slope, and the terrain stays as it is. A pool that stands
 * on the ground has level water between its walls. Sizes are those of the water, m.
 */
import { CylinderGeometry, type BufferGeometry } from 'three';
import type { Foot, GroundArea, ObjectParts, Rgb } from './object-catalog.ts';
import type { Size } from './object-doc.ts';
import { bar, block, shape } from './object-shapes.ts';
import { pen } from './object-sports.ts';
import { coloured } from './street-furniture.ts';

const STEEL: Rgb = [0.4, 0.41, 0.42];
const DARK: Rgb = [0.03, 0.032, 0.035];
const PALE: Rgb = [0.62, 0.62, 0.6];
/** The slabs around the water. */
const SLABS: Rgb = [0.4, 0.385, 0.35];
/** Tiles in the light under the water: the shallow edge is paler. */
const WATER: Rgb = [0.045, 0.27, 0.38];
const SHALLOW: Rgb = [0.12, 0.4, 0.48];
const LANE_LINE: Rgb = [0.015, 0.05, 0.16];
/** How far what stands there goes on below the ground, for a slope, m. */
const FOOT = 0.5;
const both = [-1, 1] as const;

/** A band `wide` m wide along the inside of a rectangle, in four pieces that do not cover each other. */
function band(x: number, z: number, wide: number, look: Omit<GroundArea, 'ring'>): GroundArea[] {
  const piece = (x0: number, z0: number, x1: number, z1: number): GroundArea => ({ ...look, ring: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] });
  return [piece(-x, -z, x, -z + wide), piece(-x, z - wide, x, z), piece(-x, -z + wide, -x + wide, z - wide), piece(x - wide, -z + wide, x, z - wide)];
}

/** The two bent handrails and the steps at the edge of a pool: the water is at −z. */
const poolLadder = (): BufferGeometry =>
  shape('pool-ladder', () => [
    ...both.flatMap((s) => [bar([s * 0.25, -0.1, -0.18], [s * 0.25, 0.72, -0.12], 0.022, STEEL), bar([s * 0.25, 0.72, -0.12], [s * 0.25, 0.72, 0.22], 0.022, STEEL), bar([s * 0.25, 0.72, 0.22], [s * 0.25, -FOOT, 0.42], 0.022, STEEL)]),
    block([0.5, 0.03, 0.08], [0, 0.08, -0.17], STEEL),
  ]);
/** A block to start from; the water is at −z. */
const startBlock = (): BufferGeometry => shape('start-block', () => [block([0.35, 0.55 + FOOT, 0.4], [0, (0.55 - FOOT) / 2, 0.45], PALE), block([0.5, 0.05, 0.6], [0, 0.6, 0.35], DARK, 0.12)]);

/** The edge beside the water, m. */
export const PUBLIC_EDGE = 2;
export const PRIVATE_EDGE = 0.5;
const LANE = 2.5;

/** The water with its edge, `edge` m wide. */
function basin([w, l]: Size, edge: number): GroundArea[] {
  const [x, z, shallow] = [w / 2, l / 2, Math.min(0.35, w / 8)];
  const [ix, iz] = [x - shallow, z - shallow];
  return [
    ...band(x + edge, z + edge, edge, { colour: SLABS }),
    ...band(x, z, shallow, { colour: SHALLOW, water: true }),
    { ring: [[-ix, -iz], [ix, -iz], [ix, iz], [-ix, iz]], colour: WATER, water: true },
  ];
}

/** A pool for swimming: the lanes have a dark line on their floor, and a long one has a block to start from for each lane. */
export function publicPool(size: Size, ladders: boolean): ObjectParts {
  const [w, l] = size;
  const lanes = Math.max(1, Math.floor(w / LANE + 0.01));
  const at = (i: number): number => (i - (lanes - 1) / 2) * (w / lanes);
  const { line } = pen(0.25, LANE_LINE);
  const lines = Array.from({ length: lanes }, (_, i) => at(i)).flatMap((x) => [line(x - 0.125, -l / 2 + 2, x + 0.125, l / 2 - 2), ...both.map((s) => line(x - 0.5, s * (l / 2 - 2) - 0.125, x + 0.5, s * (l / 2 - 2) + 0.125))]);
  const steps: Foot[] = both.flatMap((s) => both.map((end) => ({ x: s * (w / 2), z: end * (l / 2 - 1.5), turn: s > 0 ? 270 : 90 })));
  const blocks: Foot[] = l >= 25 ? Array.from({ length: lanes }, (_, i) => ({ x: at(i), z: l / 2, turn: 0 })) : [];
  return {
    ground: [...basin(size, PUBLIC_EDGE), ...lines],
    standing: [...(ladders ? [{ geometry: poolLadder(), material: 'solid' as const, feet: steps }] : []), ...(blocks.length ? [{ geometry: startBlock(), material: 'solid' as const, feet: blocks }] : [])],
  };
}

/** A pool in a garden. */
export const privatePool = (size: Size, ladders: boolean): ObjectParts => ({
  ground: basin(size, PRIVATE_EDGE),
  ...(ladders ? { standing: [{ geometry: poolLadder(), material: 'solid', feet: [{ x: size[0] / 2, z: size[1] / 2 - Math.min(1, size[1] / 4), turn: 270 }] }] } : {}),
});

/** A pool that stands on the ground, `size` over its walls: round when it is as long as wide. */
export function framePool([w, l]: Size, rgb: Rgb, ladder: boolean): ObjectParts {
  const high = Math.max(w, l) > 3 ? 1.1 : 0.7;
  const make = (): BufferGeometry[] => {
    const tall = high + FOOT;
    const middle = (high - FOOT) / 2;
    if (w === l) {
      const r = w / 2 - 0.04;
      const posts = Math.max(8, Math.round((Math.PI * w) / 1.1));
      return [
        coloured(new CylinderGeometry(r, r, tall, 32, 1, true).translate(0, middle, 0), rgb),
        // the inner side of the wall above the water, seen from above
        coloured(new CylinderGeometry(r - 0.05, r - 0.05, 0.2, 32, 1, true).scale(-1, 1, 1).translate(0, high - 0.1, 0), SHALLOW),
        coloured(new CylinderGeometry(r, r, 0.02, 32).translate(0, high - 0.16, 0), WATER),
        ...Array.from({ length: posts }, (_, i) => (i * 2 * Math.PI) / posts).flatMap((a) => {
          const b = a + (2 * Math.PI) / posts;
          return [bar([r * Math.cos(a), -FOOT, r * Math.sin(a)], [r * Math.cos(a), high, r * Math.sin(a)], 0.03, PALE), bar([r * Math.cos(a), high, r * Math.sin(a)], [r * Math.cos(b), high, r * Math.sin(b)], 0.04, PALE)];
        }),
      ];
    }
    const [x, z] = [w / 2 - 0.04, l / 2 - 0.04];
    const posts = Math.max(2, Math.round(l / 1.2));
    return [
      ...both.flatMap((s) => [block([0.05, tall, 2 * z], [s * x, middle, 0], rgb), block([2 * x, tall, 0.05], [0, middle, s * z], rgb), bar([s * x, high, -z], [s * x, high, z], 0.04, PALE), bar([-x, high, s * z], [x, high, s * z], 0.04, PALE)]),
      block([2 * x, 0.02, 2 * z], [0, high - 0.16, 0], WATER),
      ...both.flatMap((s) => Array.from({ length: posts + 1 }, (_, i) => bar([s * (x + 0.03), -FOOT, -z + (2 * z * i) / posts], [s * (x + 0.03), high, -z + (2 * z * i) / posts], 0.03, PALE))),
    ];
  };
  const climb = (): BufferGeometry[] => [
    ...both.flatMap((s) => [bar([s * 0.22, -FOOT, 0.55], [s * 0.22, high + 0.5, 0.06], 0.02, STEEL), bar([s * 0.22, high - 0.35, -0.4], [s * 0.22, high + 0.5, -0.06], 0.02, STEEL), bar([s * 0.22, high + 0.5, 0.06], [s * 0.22, high + 0.5, -0.06], 0.02, STEEL)]),
    ...Array.from({ length: Math.floor(high / 0.27) }, (_, i) => (i + 1) * 0.27).map((y) => block([0.44, 0.03, 0.09], [0, y, 0.55 - (0.49 * (y + FOOT)) / (high + 0.5 + FOOT)], PALE)),
  ];
  return {
    standing: [
      { geometry: shape(`frame-pool ${w} ${l} ${rgb.join()}`, make), material: 'solid', feet: [{ x: 0, z: 0, turn: 0 }] },
      ...(ladder ? [{ geometry: shape(`frame-pool-ladder ${high}`, climb), material: 'solid' as const, feet: [{ x: 0, z: l / 2, turn: 0 }] }] : []),
    ],
  };
}

/** A table that stays outside: a slab of concrete on two feet, with a net of steel. */
export function tennisTable(rgb: Rgb): ObjectParts {
  const [w, l, high] = [1.525, 2.74, 0.76];
  const edge = 0.02;
  const paint = (size: readonly [number, number], x: number, z: number): BufferGeometry => block([size[0], 0.004, size[1]], [x, high + 0.002, z], PALE);
  const make = (): BufferGeometry[] => [
    block([w, 0.07, l], [0, high - 0.035, 0], rgb),
    ...both.flatMap((s) => [block([w * 0.6, high - 0.07 + FOOT, 0.16], [0, (high - 0.07 - FOOT) / 2, s * l * 0.28], PALE), paint([edge, l], s * (w / 2 - edge / 2), 0), paint([w, edge], 0, s * (l / 2 - edge / 2))]),
    paint([0.006, l], 0, 0),
    block([w + 0.1, 0.15, 0.012], [0, high + 0.075, 0], STEEL),
  ];
  return { standing: [{ geometry: shape(`tennis-table ${rgb.join()}`, make), material: 'solid', feet: [{ x: 0, z: 0, turn: 0 }] }] };
}
