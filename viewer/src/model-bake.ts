/** Geometry of a model file made ready to be merged (vehicle-file.ts, landmark-file.ts). */
import { BufferAttribute, BufferGeometry, type Matrix4 } from 'three';

/** The geometry moved by `matrix`, with the numbers that its material needs and no others, so that it can be merged. */
export function bake(from: BufferGeometry, matrix: Matrix4, uv: boolean, colours: boolean): BufferGeometry {
  const g = new BufferGeometry();
  const take = (name: string, size: number, fill: number): BufferAttribute => {
    const a = from.getAttribute(name);
    const count = from.getAttribute('position').count;
    const out = new Float32Array(count * size).fill(fill);
    if (a) for (let i = 0; i < count; i++) for (let k = 0; k < Math.min(size, a.itemSize); k++) out[i * size + k] = a.getComponent(i, k);
    return new BufferAttribute(out, size);
  };
  g.setAttribute('position', take('position', 3, 0));
  const index = from.index ? Array.from({ length: from.index.count }, (_, i) => from.index!.getX(i)) : Array.from({ length: from.getAttribute('position').count }, (_, i) => i);
  // a mirrored part would show its inside
  if (matrix.determinant() < 0) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2]!, index[i + 1]!];
  g.setIndex(index);
  if (from.getAttribute('normal')) g.setAttribute('normal', take('normal', 3, 0));
  if (uv) g.setAttribute('uv', take('uv', 2, 0));
  // (the fourth number is how much of a see-through surface is seen, or on a vehicle how much light reaches it: vehicle-look.ts)
  if (colours) g.setAttribute('color', take('color', 4, 1));
  g.applyMatrix4(matrix);
  if (!from.getAttribute('normal')) g.computeVertexNormals();
  return g;
}
