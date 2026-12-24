/**
 * A place for skateboards (pure): its floor, and a few ramps. **The ramps are made up:** no data say which ones stand in a
 * park. They are chosen from a number (that of the place in OpenStreetMap), so everybody sees the same ones every time,
 * and they stand only where they fit into the outline. The sizes are usual ones of ramps for sale: quarter pipes 1.2 m
 * high, banks and boxes of 0.6 m, ledges and rails of 0.4 m.
 */
import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry } from 'three';
import { boxOf } from '../../tools/lib/box.ts';
import { signedArea } from '../../tools/lib/geometry.ts';
import { pointInPolygon } from '../../tools/house/geometry.ts';
import type { Foot, Rgb, StandingPart } from './object-catalog.ts';
import { toWorld } from './object-plot.ts';
import { shape } from './object-shapes.ts';
import { coloured } from './street-furniture.ts';

type Point = readonly [x: number, z: number];
const [CONCRETE, SIDE, STEEL]: [Rgb, Rgb, Rgb] = [[0.38, 0.375, 0.36], [0.24, 0.235, 0.23], [0.3, 0.31, 0.32]];
/** How far a ramp goes on below the ground, for a slope, and how far it stays from the edge, m. */
const FOOT = 0.5;
const CLEAR = 0.6;

/** A ramp `w` m wide: its outline from the side as (z, height), from the front (−z) to the back. */
function solid(w: number, side: readonly (readonly [z: number, y: number])[]): BufferGeometry {
  const at: number[] = [];
  const rgb: number[] = [];
  const quad = (colour: Rgb, ...p: (readonly [number, number, number])[]): void => {
    for (const i of [0, 1, 2, 0, 2, 3]) at.push(...p[i]!), rgb.push(...colour);
  };
  for (let i = 0; i + 1 < side.length; i++) {
    const [[z0, y0], [z1, y1]] = [side[i]!, side[i + 1]!];
    quad(CONCRETE, [-w / 2, y0, z0], [-w / 2, y1, z1], [w / 2, y1, z1], [w / 2, y0, z0]);
    for (const s of [-1, 1]) {
      const [a, b] = s > 0 ? [[z0, y0], [z1, y1]] as const : [[z1, y1], [z0, y0]] as const;
      quad(SIDE, [(s * w) / 2, -FOOT, a[0]], [(s * w) / 2, a[1], a[0]], [(s * w) / 2, b[1], b[0]], [(s * w) / 2, -FOOT, b[0]]);
    }
  }
  const [front, back] = [side[0]!, side.at(-1)!];
  quad(SIDE, [w / 2, back[1], back[0]], [-w / 2, back[1], back[0]], [-w / 2, -FOOT, back[0]], [w / 2, -FOOT, back[0]]);
  quad(SIDE, [-w / 2, front[1], front[0]], [w / 2, front[1], front[0]], [w / 2, -FOOT, front[0]], [-w / 2, -FOOT, front[0]]);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(rgb), 3));
  g.computeVertexNormals();
  return g;
}
const rail = (w: number, y: number, z: number, along: boolean): BufferGeometry => {
  const g = new CylinderGeometry(0.035, 0.035, w, 6);
  return coloured((along ? g.rotateX(Math.PI / 2) : g.rotateZ(Math.PI / 2)).translate(0, y, z), STEEL);
};

/** One sort of ramp: `size` across and along, with its front at −z. */
interface Ramp {
  size: Point;
  make(): BufferGeometry;
}
const QUARTER: Ramp = {
  size: [3.6, 3],
  make: () => shape('quarter pipe', () => {
    // an arc of 2.2 m up to 1.2 m, then a deck
    const [r, high] = [2.2, 1.2];
    const run = Math.sqrt(r ** 2 - (r - high) ** 2);
    const arc = Array.from({ length: 7 }, (_, i): [number, number] => {
      const z = (run * i) / 6;
      return [z - 1.5, r - Math.sqrt(r ** 2 - z ** 2)];
    });
    return [solid(3.6, [...arc, [1.5, high]]), rail(3.6, high, run - 1.5, false)];
  }),
};
const MIDDLE: readonly Ramp[] = [
  { size: [2.6, 6], make: () => shape('funbox', () => [solid(2.6, [[-3, 0], [-1, 0.6], [1, 0.6], [3, 0]])]) },
  { size: [2.6, 2.4], make: () => shape('bank', () => [solid(2.6, [[-1.2, 0], [0.8, 0.7], [1.2, 0.7]])]) },
  { size: [0.6, 3], make: () => shape('ledge', () => [coloured(new BoxGeometry(0.6, 0.4 + FOOT, 3).translate(0, (0.4 - FOOT) / 2, 0), CONCRETE), ...[-0.3, 0.3].map((x) => rail(3, 0.4, 0, true).translate(x, 0, 0))]) },
  { size: [0.3, 4], make: () => shape('rail', () => [rail(4, 0.42, 0, true), ...[-1.8, 1.8].map((z) => coloured(new CylinderGeometry(0.03, 0.03, 0.42 + FOOT, 6).translate(0, (0.42 - FOOT) / 2, z), STEEL))]) },
];

/** Numbers of 0 … 1 that are the same for the same `seed` every time. */
function* chances(seed: number): Generator<number, never> {
  for (let a = seed >>> 0; ; ) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    yield ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

/** Between two rows of ramps in the middle, m. */
const ROW = 9;
/** A smaller place has no ramps, m. */
const LEAST = { width: 6, length: 12 } as const;

/** An outline that fills less than this share of its box is mostly a bowl. */
const FULL = 0.7;

/** The ramps in an outline (not closed), in its frame; none where it is a free shape, like the edge of a bowl. */
export function skateRamps(outline: readonly Point[], seed: number): StandingPart[] {
  const box = boxOf([...outline, outline[0]!]);
  if (!box) return [];
  const [l, w] = [2 * box.half[0], 2 * box.half[1]];
  const ring = outline.map(([x, z]): [number, number] => [x, z]);
  if (l < LEAST.length || w < LEAST.width || Math.abs(signedArea([...ring, ring[0]!])) < FULL * l * w) return [];
  const frame = { x: box.at[0], z: box.at[1], heading: (Math.atan2(box.dir[0], -box.dir[1]) * 180) / Math.PI };
  const chance = chances(seed);
  const feet = new Map<Ramp, Foot[]>();
  /** Stands a ramp at (x, z) of the box, if it lies in the outline. */
  const stand = (ramp: Ramp, x: number, z: number, back: boolean): boolean => {
    const [a, b] = [ramp.size[0] / 2 + CLEAR, ramp.size[1] / 2 + CLEAR];
    const inside = [-1, 0, 1].every((i) => [-1, 0, 1].every((k) => pointInPolygon(toWorld(frame, x + i * a, z + k * b), ring)));
    if (!inside) return false;
    const [px, pz] = toWorld(frame, x, z);
    feet.set(ramp, [...(feet.get(ramp) ?? []), { x: px, z: pz, turn: frame.heading + (back ? 180 : 0) }]);
    return true;
  };
  // quarter pipes at both ends, which look at each other, side by side
  const beside = Math.min(3, Math.max(1, Math.floor((w * 0.7) / QUARTER.size[0])));
  const reach = [-1, 1].map((end) => {
    for (let z = l / 2 - CLEAR - QUARTER.size[1] / 2; z > l / 4; z--) {
      const stood = Array.from({ length: beside }, (_, i) => stand(QUARTER, (i - (beside - 1) / 2) * QUARTER.size[0], end * z, end < 0));
      if (stood.some(Boolean)) return z - QUARTER.size[1] / 2 - 3;
    }
    return l / 2 - CLEAR;
  });
  // in between rows of one or two others
  const [from, to] = [-reach[0]!, reach[1]!];
  const rows = Math.max(1, Math.floor((to - from) / ROW));
  const across = w > 15 ? 2 : 1;
  for (let row = 0; row < rows; row++)
    for (let i = 0; i < across; i++) {
      const ramp = MIDDLE[Math.floor(chance.next().value * MIDDLE.length)]!;
      const x = across === 2 ? (i - 0.5) * w * 0.45 : (chance.next().value - 0.5) * w * 0.3;
      stand(ramp, x, from + ((row + 0.5) * (to - from)) / rows, chance.next().value < 0.5);
    }
  return [...feet].map(([ramp, at]) => ({ geometry: ramp.make(), material: 'solid' as const, feet: at }));
}
