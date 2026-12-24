/** The shapes of what stands on the map and is made in code: each is made once, so that equal ones are drawn as instances. */
import { CylinderGeometry, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Rgb } from './object-catalog.ts';
import { coloured } from './street-furniture.ts';

/** Each shape is made once. */
const shapes = new Map<string, BufferGeometry>();
export function shape(key: string, make: () => BufferGeometry[]): BufferGeometry {
  let g = shapes.get(key);
  if (!g) shapes.set(key, (g = mergeGeometries(make())!));
  return g;
}
/** An upright tube that begins `from` m above the ground. */
export const tube = (top: number, foot: number, height: number, from: number, sides: number, rgb: Rgb): BufferGeometry => coloured(new CylinderGeometry(top, foot, height, sides).translate(0, from + height / 2, 0), rgb);
