/**
 * Road tunnels through buildings: swissBUILDINGS3D has buildings that stand
 * over a tunnel's first metres (a portal building, a ventilation station over
 * the mouth), with walls down to their foot below the tunnel's roof. Inside
 * the tunnel such a wall stands across the road. The build cuts out of the
 * building meshes what lies inside each tunnel line's tube (a box per line
 * segment, from under the deck to over the crown), which leaves a
 * tunnel-shaped opening in the facade, as at a real portal under a building.
 */
import type { Mesh } from '../house/mesh.ts';
import type { RoadNetwork } from './road-network.ts';
import { profileAt } from './road-network.ts';
import { tubeSection } from './tunnels.ts';

/** How far the cut reaches beyond the tube: sideways and past a segment's ends, over the crown and under the deck, m. */
const SIDE = 0.3;
const ENDS = 1;
const OVER = 0.5;
const UNDER = 1.5;

/** A plane as (nx, ny, nz, c): a point p is inside where n·p + c ≤ 0. */
type Plane = [number, number, number, number];
type V3 = [number, number, number];

/** The tube of one tunnel segment in the world frame: its planes and its bounding box. */
export interface TubeBox {
  planes: Plane[];
  min: V3;
  max: V3;
}

/** The tube boxes of the network's tunnel lines, in the world frame of `origin` (x = E − e0, z = −(N − n0)). */
export function tubeBoxes(net: RoadNetwork, origin: { e0: number; n0: number }): TubeBox[] {
  const out: TubeBox[] = [];
  for (const line of net.lines) {
    if (!line.tunnel) continue;
    const sec = tubeSection(line.width, line.ext - line.hw, line.roof);
    const hw = sec.halfWidth + SIDE;
    for (let i = 0; i + 1 < line.pts.length; i++) {
      const [ea, na] = line.pts[i]!;
      const [eb, nb] = line.pts[i + 1]!;
      const ax = ea - origin.e0;
      const az = origin.n0 - na;
      const dx0 = eb - origin.e0 - ax;
      const dz0 = origin.n0 - nb - az;
      const l = Math.hypot(dx0, dz0);
      if (l === 0) continue;
      const dx = dx0 / l;
      const dz = dz0 / l;
      const ha = profileAt(line.profile, line.cum[i]!).h;
      const hb = profileAt(line.profile, line.cum[i + 1]!).h;
      const g = (hb - ha) / l;
      // s = (p − a)·d; the deck at s is ha + g·s
      const s0 = -(ax * dx + az * dz);
      const u0 = -(ax * -dz + az * dx);
      const planes: Plane[] = [
        [-dx, 0, -dz, -s0 - ENDS], // s ≥ −ENDS
        [dx, 0, dz, s0 - l - ENDS], // s ≤ l + ENDS
        [-dz, 0, dx, u0 - hw], // u ≤ hw (u = (p − a)·(−dz, dx))
        [dz, 0, -dx, -u0 - hw], // u ≥ −hw
        [-g * dx, 1, -g * dz, -g * s0 - ha - sec.height - OVER], // y ≤ deck + height + OVER
        [g * dx, -1, g * dz, g * s0 + ha - UNDER], // y ≥ deck − UNDER
      ];
      const r = hw + ENDS;
      const top = Math.max(ha, hb) + sec.height + OVER;
      const bottom = Math.min(ha, hb) - UNDER;
      out.push({
        planes,
        min: [Math.min(ax, ax + dx0) - r, bottom, Math.min(az, az + dz0) - r],
        max: [Math.max(ax, ax + dx0) + r, top, Math.max(az, az + dz0) + r],
      });
    }
  }
  return out;
}

const side = (p: V3, pl: Plane) => pl[0] * p[0] + pl[1] * p[1] + pl[2] * p[2] + pl[3];

/** Splits a convex polygon by a plane into the part outside (n·p + c > 0) and the part inside. */
function split(poly: V3[], pl: Plane): [V3[], V3[]] {
  const outside: V3[] = [];
  const inside: V3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const fa = side(a, pl);
    const fb = side(b, pl);
    if (fa > 0) outside.push(a);
    else inside.push(a);
    if ((fa > 0) !== (fb > 0)) {
      const t = fa / (fa - fb);
      const p: V3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      outside.push(p);
      inside.push([...p]);
    }
  }
  return [outside, inside];
}

/** The pieces of a convex polygon outside a convex region (the region's part is dropped). */
function subtract(poly: V3[], planes: readonly Plane[]): V3[][] {
  const out: V3[][] = [];
  let rest = poly;
  for (const pl of planes) {
    const [o, i] = split(rest, pl);
    if (o.length >= 3) out.push(o);
    if (i.length < 3) return out;
    rest = i;
  }
  return out;
}

/**
 * Cuts out of `mesh` (flat triangles: three vertices of their own each, positions and normals only, as
 * buildings.ts makes them) what lies inside the tubes. Returns the number of triangles that were cut.
 */
export function cutTubes(mesh: Mesh, tubes: readonly TubeBox[]): number {
  if (!tubes.length || mesh.isEmpty) return 0;
  const pos = mesh.positions;
  const nor = mesh.normals;
  const idx = mesh.indices;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let cut = 0;
  const vertex = (p: V3, n: V3) => {
    positions.push(p[0], p[1], p[2]);
    normals.push(n[0], n[1], n[2]);
    return positions.length / 3 - 1;
  };
  for (let t = 0; t < idx.length; t += 3) {
    const tri = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
    const ps = tri.map((v) => [pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!] as V3);
    const n: V3 = [nor[tri[0]! * 3]!, nor[tri[0]! * 3 + 1]!, nor[tri[0]! * 3 + 2]!];
    let pieces: V3[][] = [ps];
    let touched = false;
    for (const box of tubes) {
      if (ps.every((p) => p[0] < box.min[0]) || ps.every((p) => p[0] > box.max[0]) || ps.every((p) => p[1] < box.min[1]) || ps.every((p) => p[1] > box.max[1]) || ps.every((p) => p[2] < box.min[2]) || ps.every((p) => p[2] > box.max[2])) continue;
      const next: V3[][] = [];
      for (const piece of pieces) {
        const rest = subtract(piece, box.planes);
        // unchanged when the piece is wholly outside one plane
        if (rest.length === 1 && rest[0]!.length === piece.length && rest[0]!.every((p, k) => p === piece[k])) next.push(piece);
        else {
          touched = true;
          next.push(...rest);
        }
      }
      pieces = next;
      if (!pieces.length) break;
    }
    if (touched) cut++;
    for (const piece of pieces) {
      const base = vertex(piece[0]!, n);
      for (let k = 1; k < piece.length; k++) vertex(piece[k]!, n);
      for (let k = 1; k + 1 < piece.length; k++) indices.push(base, base + k, base + k + 1);
    }
  }
  mesh.positions = positions;
  mesh.normals = normals;
  mesh.indices = indices;
  return cut;
}
