/** The shapes of what stands on the map and is made in code: each is made once, so that equal ones are drawn as instances. */
import { BoxGeometry, CylinderGeometry, Quaternion, Vector3, type BufferGeometry } from 'three';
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

export type At = readonly [x: number, y: number, z: number];
const UP = new Vector3(0, 1, 0);
/** A round bar from one place to another. */
export function bar(from: At, to: At, r: number, rgb: Rgb, sides = 6): BufferGeometry {
  const [a, b] = [new Vector3(...from), new Vector3(...to)];
  const way = b.clone().sub(a);
  const g = new CylinderGeometry(r, r, way.length(), sides, 1, sides < 6);
  return coloured(g.applyQuaternion(new Quaternion().setFromUnitVectors(UP, way.normalize())).translate(...a.add(b).multiplyScalar(0.5).toArray()), rgb);
}
/** A box with its middle at a place, tilted about x: its −z end goes down when `tilt` is positive. */
export const block = (size: At, at: At, rgb: Rgb, tilt = 0): BufferGeometry => coloured(new BoxGeometry(...size).rotateX(-tilt).translate(...at), rgb);
