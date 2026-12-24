/** Ground in convex pieces (pure): polygons cut into them, and what stays of them where something else lies. */
import earcut, { flatten } from 'earcut';
import { clipHalfPlane } from '../house/geometry.ts';
import { signedArea, type Polygon, type Rect } from './geometry.ts';
import type { P } from './polyline.ts';

/** A convex ring, not closed. */
export type Piece = [number, number][];

export const pieceArea = (p: Piece): number => Math.abs(signedArea([...p, ...p.slice(0, 1)]));
export const middleOfPiece = (p: Piece): P => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];

/** The triangles of a polygon with closed rings. */
export function trianglesOf(polygon: Polygon): Piece[] {
  // (near its first corner, so that large coordinates lose nothing)
  const [e, n] = polygon[0]![0]!;
  const { vertices, holes, dimensions } = flatten(polygon.map((r) => r.slice(0, -1).map(([x, y]) => [x - e, y - n])));
  const at = (i: number): [number, number] => [vertices[i * 2]! + e, vertices[i * 2 + 1]! + n];
  const ids = earcut(vertices, holes, dimensions);
  return Array.from({ length: ids.length / 3 }, (_, k): Piece => [at(ids[k * 3]!), at(ids[k * 3 + 1]!), at(ids[k * 3 + 2]!)]);
}

/** A strip `half` m to each side of a segment, which goes on `beyond` m at both ends. */
export function stripOf(a: P, b: P, half: number, beyond = 0): Piece {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [ue, un] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  return [[a, -beyond, -half], [b, beyond, -half], [b, beyond, half], [a, -beyond, half]].map((c) => {
    const [p, s, t] = c as [P, number, number];
    return [p[0] + ue * s - un * t, p[1] + un * s + ue * t];
  });
}

/** For each side of a piece, how far a place is inside it, m. */
function sidesOf(p: Piece): ((q: readonly [number, number]) => number)[] {
  const turn = signedArea([...p, ...p.slice(0, 1)]) < 0 ? -1 : 1;
  return p.flatMap((a, i) => {
    const b = p[(i + 1) % p.length]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return l < 1e-6 ? [] : [(q: readonly [number, number]): number => (turn * ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]))) / l];
  });
}

/** Whether two pieces share ground: no side of one has all of the other beyond it. */
export function piecesMeet(a: Piece, b: Piece): boolean {
  return ![[a, b], [b, a]].some(([p, q]) => sidesOf(p!).some((side) => q!.every((c) => side(c) <= 1e-6)));
}

/** What is smaller than this is dropped, m². */
const CRUMB = 0.02;

/** What of a piece does not lie on a second one. */
export function without(piece: Piece, other: Piece): Piece[] {
  if (!piecesMeet(piece, other)) return [piece];
  const out: Piece[] = [];
  let rest = piece;
  for (const side of sidesOf(other)) {
    const beyond = clipHalfPlane(rest, (q) => -side(q)) as Piece;
    if (beyond.length > 2 && pieceArea(beyond) > CRUMB) out.push(beyond);
    rest = clipHalfPlane(rest, side) as Piece;
    if (rest.length < 3) break;
  }
  return out;
}

/** Pieces with a quick way to those near a place. */
export class PieceIndex {
  private readonly cells = new Map<string, Piece[]>();
  private readonly side: number;
  /** The cells to keep: large ones (a lake) reach far beyond the places that somebody asks for. */
  private readonly within: readonly [number, number, number, number];
  constructor(pieces: Iterable<Piece> = [], within?: Rect, side = 32) {
    this.side = side;
    this.within = within ? [Math.floor(within.minE / side), Math.floor(within.minN / side), Math.floor(within.maxE / side), Math.floor(within.maxN / side)] : [-Infinity, -Infinity, Infinity, Infinity];
    for (const p of pieces) this.add(p);
  }
  private *keys(p: Piece): Generator<string> {
    const cells = (i: 0 | 1): [number, number] => {
      const v = p.map((q) => q[i]);
      return [Math.max(this.within[i], Math.floor(Math.min(...v) / this.side)), Math.min(this.within[i + 2]!, Math.floor(Math.max(...v) / this.side))];
    };
    const [[x0, x1], [y0, y1]] = [cells(0), cells(1)];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) yield `${x} ${y}`;
  }
  add(p: Piece): void {
    for (const k of this.keys(p)) {
      const cell = this.cells.get(k);
      if (cell) cell.push(p);
      else this.cells.set(k, [p]);
    }
  }
  /** Those that may share ground with a piece, in the order in which they came. */
  near(p: Piece): Piece[] {
    return [...new Set([...this.keys(p)].flatMap((k) => this.cells.get(k) ?? []))];
  }
  meets(p: Piece): boolean {
    return this.near(p).some((o) => piecesMeet(p, o));
  }
  /** What of a piece lies on none of them. */
  cut(piece: Piece): Piece[] {
    return this.near(piece).reduce((rest, o) => rest.flatMap((r) => without(r, o)), [piece]);
  }
}
