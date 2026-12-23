/**
 * How the trains are drawn: a body shell of flat pieces that takes paint.
 * Paint cuts the shell along the outline of a coloured area (a window, a
 * stripe, a windscreen), so an outline is sharp without a texture and nothing
 * floats above the surface. The models are in train-models.ts.
 *
 * Positions are `d` (metres back from the front end of the car), `y` (up from
 * the top of the rail) and `z` (to the side). Only the side z >= 0 is built:
 * `geometry` adds its mirror image.
 */
import { BufferGeometry, Color, Float32BufferAttribute } from 'three';

/** A vertex: d, y, z and its normal. */
type Vertex = readonly [d: number, y: number, z: number, nd: number, ny: number, nz: number];
export type Point = readonly [number, number];
type Vec3 = readonly [number, number, number];

interface Piece {
  pts: Vertex[];
  color: number;
  /** Takes paint: the shell, not the parts under and on it. */
  shell: boolean;
  /** Reaches over the middle (z = 0): not mirrored. */
  whole: boolean;
  /** Pieces cut from one flat piece have its number. */
  from: number;
}

const EPS = 1e-7;
const unit = (x: number, y: number, z: number): Vec3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const mix = (a: Vertex, b: Vertex, t: number): Vertex => {
  const n = unit(a[3] + (b[3] - a[3]) * t, a[4] + (b[4] - a[4]) * t, a[5] + (b[5] - a[5]) * t);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, ...n];
};
/** Twice the area vector of a polygon. */
function areaVector(p: readonly Vertex[]): [number, number, number] {
  const s: [number, number, number] = [0, 0, 0];
  const o = p[0]!;
  for (let i = 2; i < p.length; i++) {
    const a = p[i - 1]!;
    const b = p[i]!;
    const [ax, ay, az, bx, by, bz] = [a[0] - o[0], a[1] - o[1], a[2] - o[2], b[0] - o[0], b[1] - o[1], b[2] - o[2]];
    s[0] += ay * bz - az * by;
    s[1] += az * bx - ax * bz;
    s[2] += ax * by - ay * bx;
  }
  return s;
}
const area = (p: readonly Vertex[]) => Math.hypot(...areaVector(p)) / 2;

/** Splits a convex polygon where `side` changes its sign: [the part where it is positive, the rest]. */
function split(pts: Vertex[], side: (p: Vertex) => number): [Vertex[], Vertex[]] {
  const inside: Vertex[] = [];
  const outside: Vertex[] = [];
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length]!;
    const da = side(a);
    const db = side(b);
    if (da >= -EPS) inside.push(a);
    if (da <= EPS) outside.push(a);
    if ((da > EPS && db < -EPS) || (da < -EPS && db > EPS)) {
      const m = mix(a, b, da / (da - db));
      inside.push(m);
      outside.push(m);
    }
  });
  return [inside, outside];
}

export class TrainMesh {
  private pieces: Piece[] = [];
  private added = 0;

  /** Adds a flat convex piece; without `normals` it is lit flat, towards the side `out` points to. */
  add(points: readonly Vec3[], color: number, out: Vec3 | readonly Vec3[], shell = false, whole = false): void {
    const smooth = Array.isArray(out[0]) ? (out as readonly Vec3[]) : undefined;
    let normal = out as Vec3;
    if (!smooth) {
      const a = areaVector(points.map((p): Vertex => [...p, 0, 0, 0]));
      const s = a[0] * normal[0] + a[1] * normal[1] + a[2] * normal[2] < 0 ? -1 : 1;
      normal = unit(a[0] * s, a[1] * s, a[2] * s);
    }
    const pts = points.map((p, i): Vertex => [...p, ...(smooth ? unit(...smooth[i]!) : normal)]);
    if (area(pts) > EPS) this.pieces.push({ pts, color, shell, whole, from: this.added++ });
  }

  /**
   * Paints the shell inside a convex outline, seen from the side (d, y) or
   * from the front (z, y). `only` limits the pieces, by their middle. A
   * concave outline throws: split it.
   */
  paint(view: 'side' | 'front', corners: readonly Point[], color: number, only?: (d: number, y: number, z: number) => boolean): void {
    // two corners at one place make no edge
    const outline = corners.filter((a, i) => {
      const b = corners[(i + 1) % corners.length]!;
      return Math.hypot(b[0] - a[0], b[1] - a[1]) > EPS;
    });
    const u = view === 'side' ? 0 : 2;
    const turn = Math.sign(outline.reduce((s, a, i) => {
      const b = outline[(i + 1) % outline.length]!;
      return s + a[0] * b[1] - a[1] * b[0];
    }, 0));
    outline.forEach((a, i) => {
      const [b, c] = [outline[(i + 1) % outline.length]!, outline[(i + 2) % outline.length]!];
      if (turn * ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) < -1e-6) throw new Error(`the outline to paint is not convex at ${b.join()}`);
    });
    const edges = outline.map((a, i) => {
      const b = outline[(i + 1) % outline.length]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return (p: Vertex) => (turn * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[u] - a[0]))) / l;
    });
    const next: Piece[] = [];
    for (const piece of this.pieces) {
      const mid = [0, 1, 2].map((k) => piece.pts.reduce((s, p) => s + p[k]!, 0) / piece.pts.length) as [number, number, number];
      if (!piece.shell || piece.color === color || (only && !only(...mid))) {
        next.push(piece);
        continue;
      }
      let rest = piece.pts;
      const cut: Vertex[][] = [];
      for (const edge of edges) {
        const [a, b] = split(rest, edge);
        if (b.length > 2 && area(b) > EPS) cut.push(b);
        rest = a;
        if (rest.length < 3) break;
      }
      if (rest.length < 3 || area(rest) <= EPS) next.push(piece);
      else {
        for (const pts of cut) next.push({ ...piece, pts });
        next.push({ ...piece, pts: rest, color });
      }
    }
    this.pieces = next;
  }

  /** Paints the band between two lines with as many points each. */
  band(view: 'side' | 'front', a: readonly Point[], b: readonly Point[], color: number, only?: (d: number, y: number, z: number) => boolean): void {
    for (let i = 1; i < a.length; i++) this.paint(view, [a[i - 1]!, a[i]!, b[i]!, b[i - 1]!], color, only);
  }

  /** A window or a door: an upright rectangle with its corners cut by `r`. */
  panel(d0: number, d1: number, y0: number, y1: number, r: number, color: number): void {
    const corners: Point[] = r
      ? [[d0 + r, y0], [d1 - r, y0], [d1, y0 + r], [d1, y1 - r], [d1 - r, y1], [d0 + r, y1], [d0, y1 - r], [d0, y0 + r]]
      : [[d0, y0], [d1, y0], [d1, y1], [d0, y1]];
    this.paint('side', corners, color);
  }

  /** A box beside the middle, or over it when `z0` is 0 (then half a box, closed by its mirror image). */
  box(d0: number, d1: number, y0: number, y1: number, z0: number, z1: number, color: number, bottom = true): void {
    this.add([[d0, y0, z1], [d1, y0, z1], [d1, y1, z1], [d0, y1, z1]], color, [0, 0, 1]);
    this.add([[d0, y1, z0], [d1, y1, z0], [d1, y1, z1], [d0, y1, z1]], color, [0, 1, 0]);
    this.add([[d0, y0, z0], [d0, y1, z0], [d0, y1, z1], [d0, y0, z1]], color, [-1, 0, 0]);
    this.add([[d1, y0, z0], [d1, y1, z0], [d1, y1, z1], [d1, y0, z1]], color, [1, 0, 0]);
    if (bottom) this.add([[d0, y0, z0], [d1, y0, z0], [d1, y0, z1], [d0, y0, z1]], color, [0, -1, 0]);
    if (z0 > 0) this.add([[d0, y0, z0], [d1, y0, z0], [d1, y1, z0], [d0, y1, z0]], color, [0, 0, -1]);
  }

  /** A square bar between two points in the middle plane or beside it; `w` is half its width. */
  bar(a: Vec3, b: Vec3, w: number, color: number, whole = false): void {
    const [dx, dy, dz] = unit(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const p = Math.abs(dz) > 0.9 ? unit(dz, 0, -dx) : unit(-dz, 0, dx);
    const q = unit(dy * p[2] - dz * p[1], dz * p[0] - dx * p[2], dx * p[1] - dy * p[0]);
    const at = (o: Vec3, i: number, j: number): Vec3 => [o[0] + w * (p[0] * i + q[0] * j), o[1] + w * (p[1] * i + q[1] * j), o[2] + w * (p[2] * i + q[2] * j)];
    for (const [i, j] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      const out: Vec3 = [p[0] * i + q[0] * j, p[1] * i + q[1] * j, p[2] * i + q[2] * j];
      const c = (s: number): Point => (i ? [i, s] : [s, j]);
      this.add([at(a, ...c(-1)), at(b, ...c(-1)), at(b, ...c(1)), at(a, ...c(1))], color, out, false, whole);
    }
  }

  /** An upright wheel of radius `r` that stands on the rail, its outer face at `z`; open on the inside, where the bogie hides it. */
  wheel(d: number, r: number, z: number, thick: number, tyre: number, hub: number, sides = 12): void {
    const rim = (k: number, s: number, zz: number): Vec3 => [d + Math.cos((k / sides) * 2 * Math.PI) * r * s, r + Math.sin((k / sides) * 2 * Math.PI) * r * s, zz];
    for (let k = 0; k < sides; k++) {
      const m = ((k + 0.5) / sides) * 2 * Math.PI;
      this.add([rim(k, 1, z), rim(k + 1, 1, z), rim(k + 1, 1, z - thick), rim(k, 1, z - thick)], tyre, [Math.cos(m), Math.sin(m), 0]);
      this.add([rim(k, 1, z), rim(k + 1, 1, z), rim(k + 1, 0.8, z), rim(k, 0.8, z)], tyre, [0, 0, 1]);
    }
    const ring = (s: number, zz: number) => Array.from({ length: sides }, (_, k) => rim(k, s, zz));
    this.add(ring(0.8, z), hub, [0, 0, 1]);
  }

  /** One geometry with vertex colours for a car of `length` m: x forward, the origin at its middle on the rail. */
  geometry(length: number): BufferGeometry {
    const position: number[] = [];
    const normal: number[] = [];
    const color: number[] = [];
    const index: number[] = [];
    const seen = new Map<string, number>();
    const rgb = new Color();
    const vertex = (p: Vertex, side: number, hex: number): number => {
      const v = [length / 2 - p[0], p[1], p[2] * side, -p[3], p[4], p[5] * side].map((c) => Math.round(c * 1e5) / 1e5 + 0);
      const key = `${v.join()},${hex}`;
      let i = seen.get(key);
      if (i === undefined) {
        seen.set(key, (i = position.length / 3));
        position.push(v[0]!, v[1]!, v[2]!);
        normal.push(v[3]!, v[4]!, v[5]!);
        rgb.setHex(hex);
        color.push(rgb.r, rgb.g, rgb.b);
      }
      return i;
    };
    const triangle = (t: readonly Vertex[], hex: number, side: number) => {
      const a = areaVector(t);
      const facing = t.reduce((s, p) => s + a[0] * p[3] + a[1] * p[4] + a[2] * p[5], 0);
      // x = -d turns the winding round once, the mirror image once more
      const i = t.map((p) => vertex(p, side, hex));
      if (facing * side > 0) i.reverse();
      if (i[0] !== i[1] && i[1] !== i[2] && i[2] !== i[0]) index.push(...i);
    };
    for (const { pts, color: hex, whole } of this.closed()) {
      for (const t of triangulate(pts)) {
        triangle(t, hex, 1);
        if (!whole) triangle(t, hex, -1);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(position, 3));
    geo.setAttribute('normal', new Float32BufferAttribute(normal, 3));
    geo.setAttribute('color', new Float32BufferAttribute(color, 3));
    geo.setIndex(index);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }

  /** Joins neighbours of one colour from one flat piece again where the result is convex: the later paint cut more than it had to. */
  private rejoin(): void {
    const groups = new Map<number, Piece[]>();
    for (const p of this.pieces) groups.set(p.from, [...(groups.get(p.from) ?? []), p]);
    this.pieces = [...groups.values()].flatMap((group) => {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i]!;
          const b = group[j]!;
          const pts = a.color === b.color ? union(a.pts, b.pts) : undefined;
          if (!pts) continue;
          group[i] = { ...a, pts };
          group.splice(j, 1);
          // the larger piece may now fit to one that did not fit before
          i = -1;
          break;
        }
      }
      return group;
    });
  }

  /** The pieces, each edge of the shell with the corners of its neighbours on it, so no light shows between them. */
  private closed(): Piece[] {
    this.rejoin();
    const corners = new Map<string, Vertex>();
    for (const { pts, shell } of this.pieces) if (shell) for (const p of pts) corners.set(`${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)},${Math.round(p[2] * 1e4)}`, p);
    const sorted = [...corners.values()].sort((a, b) => a[0] - b[0]);
    const first = (d: number) => {
      let lo = 0;
      let hi = sorted.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (sorted[m]![0] < d) lo = m + 1;
        else hi = m;
      }
      return lo;
    };
    const near = 2e-4;
    return this.pieces.map((piece) => {
      if (!piece.shell) return piece;
      const pts: Vertex[] = [];
      piece.pts.forEach((a, i) => {
        const b = piece.pts[(i + 1) % piece.pts.length]!;
        const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
        const l = Math.hypot(...e);
        if (l < near) return;
        pts.push(a);
        const on: number[] = [];
        const end = Math.max(a[0], b[0]) + near;
        for (let k = first(Math.min(a[0], b[0]) - near); k < sorted.length && sorted[k]![0] <= end; k++) {
          const c = sorted[k]!;
          const t = ((c[0] - a[0]) * e[0] + (c[1] - a[1]) * e[1] + (c[2] - a[2]) * e[2]) / (l * l);
          if (t * l < near || (1 - t) * l < near) continue;
          if (Math.hypot(a[0] + e[0] * t - c[0], a[1] + e[1] * t - c[1], a[2] + e[2] * t - c[2]) < near) on.push(t);
        }
        for (const t of on.sort((x, y) => x - y)) pts.push(mix(a, b, t));
      });
      return { ...piece, pts };
    }).filter((p) => p.pts.length > 2);
  }
}

const same = (a: Vertex, b: Vertex) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 1e-6;

/** Two flat convex polygons with a common edge as one, or undefined when that is not convex. */
function union(a: Vertex[], b: Vertex[]): Vertex[] | undefined {
  for (let i = 0; i < a.length; i++) {
    const j = b.findIndex((p, k) => same(p, a[(i + 1) % a.length]!) && same(b[(k + 1) % b.length]!, a[i]!));
    if (j < 0) continue;
    const loop = [...a.slice(i + 1), ...a.slice(0, i + 1), ...Array.from({ length: b.length - 2 }, (_, k) => b[(j + 2 + k) % b.length]!)];
    const n = unit(...areaVector(loop));
    const out: Vertex[] = [];
    for (let k = 0; k < loop.length; k++) {
      const [p, q, r] = [loop[(k + loop.length - 1) % loop.length]!, loop[k]!, loop[(k + 1) % loop.length]!];
      const s = areaVector([p, q, r]);
      // how far the corner stands out from the line between its neighbours
      const turn = (s[0] * n[0] + s[1] * n[1] + s[2] * n[2]) / (Math.hypot(r[0] - p[0], r[1] - p[1], r[2] - p[2]) || 1);
      if (turn < -1e-6) return undefined;
      if (turn > 1e-6) out.push(q);
    }
    return out.length > 2 ? out : undefined;
  }
  return undefined;
}

/** Triangles of a convex polygon that may have corners in the middle of its edges: a fan from a good corner, or from the middle. */
function triangulate(pts: Vertex[]): Vertex[][] {
  if (pts.length === 3) return [pts];
  const n = pts.length;
  const fan = (k: number) => Array.from({ length: n - 2 }, (_, i) => [pts[k]!, pts[(k + i + 1) % n]!, pts[(k + i + 2) % n]!]);
  const thinnest = (f: Vertex[][]) => Math.min(...f.map((t) => (2 * area(t)) / Math.max(...t.map((p, i) => Math.hypot(p[0] - t[(i + 1) % 3]![0], p[1] - t[(i + 1) % 3]![1], p[2] - t[(i + 1) % 3]![2])))));
  const best = pts.map((_, k) => fan(k)).reduce((a, b) => (thinnest(b) > thinnest(a) ? b : a));
  if (thinnest(best) > 5e-4) return best;
  const c = [0, 1, 2, 3, 4, 5].map((k) => pts.reduce((s, p) => s + p[k]!, 0) / n) as unknown as Vertex;
  const middle: Vertex = [c[0], c[1], c[2], ...unit(c[3], c[4], c[5])];
  return pts.map((p, i) => [middle, p, pts[(i + 1) % n]!]);
}
