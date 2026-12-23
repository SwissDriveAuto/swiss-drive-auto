/**
 * Minimal triangle mesh builder. Every face gets its own vertices (flat
 * shading); the winding of each triangle is made counter-clockwise as seen
 * from the side its normal points to, which is what glTF expects.
 */
import earcut from 'earcut';
import { cross3, dot3, normalize3, orient, sub3, type Vec3 } from './geometry.ts';
import type { Vec2 } from './types.ts';

/**
 * A custom vertex attribute (glTF application-specific semantic, its name
 * starting with `_`): `int16` values are written as plain shorts (the shader
 * reads the integers), `uint8n` as normalised bytes (0…1 in the shader).
 */
export interface CustomAttribute {
  size: 1 | 2 | 3 | 4;
  type: 'int16' | 'uint8n';
  /** `size` numbers per vertex. */
  values: number[];
}

export class Mesh {
  positions: number[] = [];
  normals: number[] = [];
  /** Optional texture coordinates, one pair per vertex (filled by callers that build their own vertices). */
  uvs: number[] = [];
  /** Optional second set of texture coordinates (glTF `TEXCOORD_1`), one pair per vertex. */
  uvs2: number[] = [];
  /** Optional vertex colours, linear RGB 0…1, one triple per vertex (written as glTF `COLOR_0`). */
  colors: number[] = [];
  /** Optional custom attributes by glTF name (e.g. `_FACADE`), one entry of `size` numbers per vertex. */
  attributes: Record<string, CustomAttribute> = {};
  indices: number[] = [];

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  get isEmpty(): boolean {
    return this.indices.length === 0;
  }

  /** Adds triangle a, b, c; `hint` says which side is the front. Degenerate triangles are skipped. */
  triangle(a: Vec3, b: Vec3, c: Vec3, hint: Vec3): void {
    let n = cross3(sub3(b, a), sub3(c, a));
    if (Math.hypot(n[0], n[1], n[2]) < 1e-10) return;
    n = normalize3(n);
    if (dot3(n, hint) < 0) {
      [b, c] = [c, b];
      n = [-n[0], -n[1], -n[2]];
    }
    const base = this.positions.length / 3;
    for (const p of [a, b, c]) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(n[0], n[1], n[2]);
    }
    this.indices.push(base, base + 1, base + 2);
  }

  /** Adds the triangles of another mesh that has only positions and normals. */
  append(other: Mesh): void {
    const base = this.positions.length / 3;
    for (const v of other.positions) this.positions.push(v);
    for (const v of other.normals) this.normals.push(v);
    for (const i of other.indices) this.indices.push(base + i);
  }

  /** Adds a (nearly) planar quad given in order around its edge. */
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, hint: Vec3): void {
    this.triangle(a, b, c, hint);
    this.triangle(a, c, d, hint);
  }

  /** Adds a horizontal polygon with holes at height y, facing up or down. */
  horizontalPolygon(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[], y: number, up: boolean): void {
    const rings = [orient(outline, 1), ...holes.map((h) => orient(h, -1))];
    const flat: number[] = [];
    const holeIdx: number[] = [];
    for (const [i, ring] of rings.entries()) {
      if (i > 0) holeIdx.push(flat.length / 2);
      for (const p of ring) flat.push(p[0], p[1]);
    }
    const tri = earcut(flat, holeIdx, 2);
    const v = (i: number): Vec3 => [flat[2 * i]!, y, flat[2 * i + 1]!];
    const hint: Vec3 = [0, up ? 1 : -1, 0];
    for (let i = 0; i < tri.length; i += 3) this.triangle(v(tri[i]!), v(tri[i + 1]!), v(tri[i + 2]!), hint);
  }

  /** Adds the upper side of a (nearly) flat polygon whose corners have their own heights. */
  cap(ring: readonly Vec3[]): void {
    const tri = earcut(ring.flatMap((p) => [p[0], p[2]]), [], 2);
    for (let i = 0; i < tri.length; i += 3) this.triangle(ring[tri[i]!]!, ring[tri[i + 1]!]!, ring[tri[i + 2]!]!, [0, 1, 0]);
  }

  /** Vertical side faces of the rings of a horizontal polygon between y0 and y1, facing away from the solid. */
  polygonSides(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[], y0: number, y1: number): void {
    for (const ring of [orient(outline, 1), ...holes.map((h) => orient(h, -1))]) {
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i]!;
        const q = ring[(i + 1) % ring.length]!;
        // positive-area ring: outward normal of edge p→q is (dz, −dx)
        const hint: Vec3 = [q[1] - p[1], 0, -(q[0] - p[0])];
        this.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], hint);
      }
    }
  }

  /**
   * Extrudes a 2D profile drawn in a vertical plane. Profile point (u, v) maps to
   * origin + uDir·u + up·v (uDir horizontal); the profile is extruded from −w/2 to +w/2 along `across`.
   */
  profileExtrusion(profile: readonly Vec2[], origin: Vec3, uDir: Vec3, across: Vec3, w: number): void {
    const ring = orient(profile, 1);
    const at = (p: Vec2, s: number): Vec3 => [
      origin[0] + uDir[0] * p[0] + across[0] * s,
      origin[1] + p[1] + across[1] * s,
      origin[2] + uDir[2] * p[0] + across[2] * s,
    ];
    const flat = ring.flatMap((p) => [p[0], p[1]]);
    const tri = earcut(flat, [], 2);
    for (const s of [-w / 2, w / 2]) {
      const hint: Vec3 = [across[0] * s, across[1] * s, across[2] * s];
      for (let i = 0; i < tri.length; i += 3) this.triangle(at(ring[tri[i]!]!, s), at(ring[tri[i + 1]!]!, s), at(ring[tri[i + 2]!]!, s), hint);
    }
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!;
      const q = ring[(i + 1) % ring.length]!;
      const nu = q[1] - p[1];
      const nv = -(q[0] - p[0]);
      const hint: Vec3 = [uDir[0] * nu, nv, uDir[2] * nu];
      this.quad(at(p, -w / 2), at(q, -w / 2), at(q, w / 2), at(p, w / 2), hint);
    }
  }

  bounds(): { min: Vec3; max: Vec3 } {
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = this.positions[i + k]!;
        if (v < min[k]!) min[k] = v;
        if (v > max[k]!) max[k] = v;
      }
    }
    return { min, max };
  }
}

