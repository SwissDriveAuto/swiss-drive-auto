/**
 * Walls of the map that are not there in reality, cut out of the tiles of the walls (tools/map/README.md, "Walls") as
 * they load: `walls.ts` reads its obstacles from the same mesh, so what is gone for the eye stops nobody. A wall is
 * found by its place, an area seen from above, and not by a number of the build. A wall that goes on outside of the
 * area stays there.
 *
 * Only the garages use it so far; the list of approved corrections of the map can use it, too.
 */
import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from 'three';
import type { Vec2 } from '../../tools/house/types.ts';

/** An area in world metres (x, z) without walls, as convex pieces. */
export interface GoneWalls {
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
  pieces: Vec2[][];
}

export function goneWalls(ring: readonly Vec2[]): GoneWalls {
  const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
  const pieces = ShapeUtils.triangulateShape(ring.map(([x, z]) => new Vector2(x, z)), []).map((t) => {
    const p = t.map((i) => ring[i]!);
    const [a, b, c] = [p[0]!, p[1]!, p[2]!];
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0 ? p.reverse() : p;
  });
  return { box: { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }, pieces };
}

/** A corner: how much of the corners of the old mesh it is. */
type Corner = readonly (readonly [index: number, share: number])[];

const between = (a: Corner, b: Corner, t: number): Corner => {
  const sum = new Map<number, number>();
  for (const [i, w] of a) sum.set(i, w * (1 - t));
  for (const [i, w] of b) sum.set(i, (sum.get(i) ?? 0) + w * t);
  return [...sum];
};

/**
 * The mesh of a node of walls without what lies in the areas, or undefined when nothing does. `sides`: its upright sides
 * (walls-format.ts), which come first in the new mesh again.
 */
export function cutWalls(geometry: BufferGeometry, sides: number, areas: readonly GoneWalls[]): { geometry: BufferGeometry; sides: number } | undefined {
  const { index } = geometry;
  const position = geometry.getAttribute('position');
  if (!index || !areas.length) return undefined;
  const at = (c: Corner): Vec2 => c.reduce<[number, number]>((p, [i, w]) => [p[0] + position.getX(i) * w, p[1] + position.getZ(i) * w], [0, 0]);
  let cut = false;
  /** What is left of a convex face outside of all areas. (An upright side is only cut across: it stays a quad.) */
  const rest = (face: Corner[]): Corner[][] => {
    let faces = [face];
    for (const { box, pieces } of areas) {
      const plan = face.map(at);
      if (plan.every((p) => p[0] < box.minX) || plan.every((p) => p[0] > box.maxX) || plan.every((p) => p[1] < box.minZ) || plan.every((p) => p[1] > box.maxZ)) continue;
      for (const piece of pieces) faces = faces.flatMap((f) => outside(f, piece));
    }
    return faces;
  };
  const outside = (face: Corner[], piece: readonly Vec2[]): Corner[][] => {
    const out: Corner[][] = [];
    let inner = face;
    for (let k = 0; k < piece.length && inner.length > 2; k++) {
      const [p, q] = [piece[k]!, piece[(k + 1) % piece.length]!];
      const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const left = inner.map((c) => {
        const [x, z] = at(c);
        return ((q[0] - p[0]) * (z - p[1]) - (q[1] - p[1]) * (x - p[0])) / long;
      });
      const half = (sign: 1 | -1): Corner[] =>
        inner.flatMap((c, i) => {
          const j = (i + 1) % inner.length;
          const [d, e] = [left[i]! * sign, left[j]! * sign];
          return [...(d >= 0 ? [c] : []), ...((d > 1e-6 && e < -1e-6) || (d < -1e-6 && e > 1e-6) ? [between(c, inner[j]!, d / (d - e))] : [])];
        });
      if (left.every((d) => d <= 1e-6)) return [face]; // beside this piece
      if (left.some((d) => d < -1e-6)) {
        const gone = half(-1);
        if (gone.length > 2) out.push(gone);
        inner = half(1);
      }
    }
    if (inner.length < 3) return [face];
    cut = true;
    return out;
  };
  const corner = (k: number): Corner => [[index.getX(k), 1]];
  const upright: Corner[][] = [];
  const others: Corner[][] = [];
  for (let i = 0; i < sides; i++) {
    const [a, b, c, d] = [corner(i * 6), corner(i * 6 + 1), corner(i * 6 + 2), corner(i * 6 + 5)];
    for (const f of rest([a, b, c, d])) if (f.length === 4) upright.push(fromFoot(f, at, a));
  }
  for (let k = sides * 6; k + 2 < index.count; k += 3) others.push(...rest([corner(k), corner(k + 1), corner(k + 2)]));
  if (!cut) return undefined;

  const corners: Corner[] = [];
  const known = new Map<string, number>();
  const add = (c: Corner): number => {
    const key = c.map(([i, w]) => `${i}:${w}`).join();
    const have = known.get(key);
    if (have !== undefined) return have;
    known.set(key, corners.length);
    return corners.push(c) - 1;
  };
  const triangles = [...upright, ...others].flatMap((f) => {
    const n = f.map(add);
    return n.slice(2).flatMap((c, i) => [n[0]!, n[i + 1]!, c]);
  });
  const made = new BufferGeometry();
  for (const [name, old] of Object.entries(geometry.attributes)) {
    const Numbers = old.array.constructor as new (n: number) => Float32Array;
    const attribute = new BufferAttribute(new Numbers(corners.length * old.itemSize), old.itemSize, old.normalized);
    corners.forEach((c, i) => {
      for (let k = 0; k < old.itemSize; k++) attribute.setComponent(i, k, c.reduce((sum, [from, w]) => sum + old.getComponent(from, k) * w, 0));
    });
    made.setAttribute(name, attribute);
  }
  made.setIndex(triangles);
  made.computeBoundingBox();
  made.computeBoundingSphere();
  return { geometry: made, sides: upright.length };
}

/** A cut upright side begins with the foot on the left again (a b c d). */
function fromFoot(f: Corner[], at: (c: Corner) => Vec2, first: Corner): Corner[] {
  // (the corners keep their order around the face: only the first one can be another)
  const start = at(first);
  const far = f.map((c) => {
    const p = at(c);
    return Math.hypot(p[0] - start[0], p[1] - start[1]);
  });
  // the foot goes from a to b, away from the start; the top comes back
  const i = f.findIndex((_, k) => far[(k + 1) % 4]! - far[k]! > 1e-6 && Math.abs(far[(k + 3) % 4]! - far[k]!) < 1e-4);
  return i > 0 ? [...f.slice(i), ...f.slice(0, i)] : f;
}
