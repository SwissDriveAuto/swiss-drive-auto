/** The shapes of flower beds, shrubs and rocks: the beds of the map's parks (mapped-parks.ts) and the category "Trees and gardens" of the object catalogue (object-garden-types.ts). */
import { CylinderGeometry, IcosahedronGeometry, OctahedronGeometry, type BufferGeometry } from 'three';
import { pointInPolygon } from '../../tools/house/geometry.ts';
import type { Foot, ObjectParts, Rgb } from './object-catalog.ts';
import type { Size } from './object-doc.ts';
import { shape } from './object-shapes.ts';
import { hash } from './procedural.ts';
import { coloured } from './street-furniture.ts';

export type Point = [x: number, z: number];

export const EARTH: Rgb = [0.062, 0.05, 0.03];
const LEAF: Rgb = [0.035, 0.085, 0.02];
/** The colours of blossoms: red, yellow, white, purple. */
export const BLOOMS: readonly Rgb[] = [[0.5, 0.03, 0.05], [0.62, 0.36, 0.02], [0.55, 0.5, 0.52], [0.2, 0.05, 0.36]];
/** A low plant with blossoms. */
export const flowers = (rgb: Rgb): BufferGeometry =>
  shape(`flowers ${rgb.join(' ')}`, () => [
    coloured(new IcosahedronGeometry(0.27, 0).scale(1, 0.62, 1).translate(0, 0.12, 0), LEAF),
    coloured(new CylinderGeometry(0.13, 0.22, 0.2, 5, 1, true).translate(0.1, 0.14, -0.06), LEAF),
    ...Array.from({ length: 7 }, (_, i) => {
      const [a, r] = [i * 2.4, i ? 0.09 + 0.024 * i : 0];
      return coloured(new OctahedronGeometry(0.052, 0).translate(Math.cos(a) * r, 0.33 - r * 0.45, Math.sin(a) * r), rgb);
    }),
  ]);
/** From one plant to the next, m, and the most in a bed: in a large one they stand wider apart. */
const PLANTS = { apart: 0.5, most: 160 } as const;

/** The plants of a bed with this outline: their feet, and a number of 0 … 1 that is the same for a patch of them. */
export function plantsIn(rings: readonly (readonly Point[])[], [w, l]: Size, seed: number): { patch: number; foot: Foot }[] {
  const step = Math.max(PLANTS.apart, Math.sqrt((w * l) / PLANTS.most));
  const out: { patch: number; foot: Foot }[] = [];
  const [cols, rows] = [Math.ceil(w / step), Math.ceil(l / step)];
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const at = (salt: number): number => hash(i + (seed & 0xff), j + ((seed >> 8) & 0xff), salt);
      const p: Point = [(i + 0.25 + 0.5 * at(301)) * step - w / 2, (j + 0.25 + 0.5 * at(303)) * step - l / 2];
      // patches of one colour, as they are planted
      if (rings.some((r) => pointInPolygon(p, r as Point[]))) out.push({ patch: hash(Math.floor(i / 4) + (seed & 0xff), Math.floor(j / 4), 307), foot: { x: p[0], z: p[1], turn: at(305) * 360 } });
    }
  return out;
}

/** A bed of earth with plants of one colour, with corners or as an ellipse. */
export function flowerBed([w, l]: Size, rgb: Rgb, round: boolean): ObjectParts {
  const [a, b] = [w / 2, l / 2];
  const ring: Point[] = round ? Array.from({ length: 24 }, (_, i) => [a * Math.cos((i * Math.PI) / 12), b * Math.sin((i * Math.PI) / 12)]) : [[-a, -b], [a, -b], [a, b], [-a, b]];
  return { ground: [{ ring, colour: EARTH, under: true }], standing: [{ geometry: flowers(rgb), material: 'leaves', feet: plantsIn([ring], [w, l], 0).map((p) => p.foot) }] };
}

/** An uneven ball: each corner is moved a little in or out, the same for all triangles that meet there. `round`: it is lit as a ball, without edges. */
function lump(radius: number, detail: number, uneven: number, salt: number, round = false): BufferGeometry {
  const g = new IcosahedronGeometry(radius, detail);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const at = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round((v / radius) * 50) + 60) as [number, number, number];
    const k = 1 + uneven * (2 * hash(at[0], at[1] * 128 + at[2], salt) - 1);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  if (!round) g.computeVertexNormals();
  return g;
}

/** Round bushes of leaves that grow into each other, `width` m wide. */
export const shrub = (width: number, rgb: Rgb): BufferGeometry =>
  shape(`shrub ${width} ${rgb.join(' ')}`, () =>
    ([[0, 0.42, 0, 0.36], [0.22, 0.3, 0.08, 0.27], [-0.2, 0.32, 0.12, 0.28], [-0.06, 0.28, -0.22, 0.27], [0.14, 0.52, -0.1, 0.22], [-0.12, 0.55, 0.05, 0.22]] as const).map(([x, y, z, r], i) =>
      coloured(lump(r * width, 1, 0.13, 331 + i, true).translate(x * width, y * width, z * width), rgb.map((c) => c * (0.88 + 0.05 * i)) as unknown as Rgb),
    ),
  );

/** A boulder with flat sides, `width` m wide, a third of it in the ground. */
export const rock = (width: number, rgb: Rgb): BufferGeometry => shape(`rock ${width} ${rgb.join(' ')}`, () => [coloured(lump(width / 2, 1, 0.16, 347).scale(1, 0.72, 0.8).translate(0, width * 0.12, 0), rgb)]);
