/**
 * The walls of the survey that are lines: mostly these lines are the edges of
 * the wall, both sides and the short ends, drawn one by one. This finds the
 * narrow faces that the lines enclose, so that such a wall is built once with
 * its real thickness (`areaRings`), not once for each side. What encloses no
 * narrow face stays a line.
 */
import type { Polygon } from '../lib/geometry.ts';
import { signedArea } from '../lib/geometry.ts';
import type { P2 } from './wall-rings.ts';

/** The mean thickness of a face (twice its area over its outline) up to which it is a wall and not a yard, m. */
const THICK = 0.9;
/** The two sides of a wall that ends at a house or at another wall have no end of their own: a loose end is joined with the line this near, m. */
const CAP = 1.2;
/** A loose end this near a line stands on it, m. */
const ON = 0.03;
/** Nearer than this to the end of a line it meets that end, m. */
const CORNER = 0.15;
/** The square of the index of the edges, m. */
const CELL = 8;

interface Edge {
  a: number;
  b: number;
  /** The source line, or −1 for an end that the source lacks. */
  source: number;
  /** Where it comes in its source line, and how much of the order is its own. */
  order: number;
  length: number;
  /** Whether it bounds a wall already (its parts, when it is divided, too). */
  closed?: boolean;
}

const nodeKey = (p: P2): string => `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`;

/** A ring that ends where it begins: always at the same point, however much is read around it. */
function closedRing(ring: readonly P2[]): P2[] {
  const least = ring.reduce((k, p, i) => (p[0] < ring[k]![0] || (p[0] === ring[k]![0] && p[1] < ring[k]![1]) ? i : k), 0);
  return [...ring.slice(least), ...ring.slice(0, least), ring[least]!];
}

interface Face {
  /** Its nodes, counter-clockwise (an outline from outside: clockwise). */
  ring: P2[];
  area: number;
  /** The length of its ring, m. */
  round: number;
  edges: number[];
}

export interface WallFaces {
  areas: Polygon[];
  /** The parts of the source's lines that belong to no area. */
  lines: P2[][];
}

export function wallFaces(source: readonly (readonly P2[])[]): WallFaces {
  // ---- the lines as a graph
  const at: P2[] = [];
  const ids = new Map<string, number>();
  const node = (p: P2): number => {
    const k = nodeKey(p);
    const i = ids.get(k) ?? at.length;
    if (i === at.length) {
      ids.set(k, i);
      at.push(p);
    }
    return i;
  };
  const edges: (Edge | undefined)[] = [];
  const touching: Set<number>[] = [];
  const known = new Set<string>();
  const pair = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);
  const add = (e: Edge): void => {
    if (e.a === e.b || known.has(pair(e.a, e.b))) return;
    known.add(pair(e.a, e.b));
    for (const n of [e.a, e.b]) (touching[n] ??= new Set()).add(edges.length);
    edges.push(e);
  };
  const remove = (i: number): void => {
    const e = edges[i]!;
    for (const n of [e.a, e.b]) touching[n]!.delete(i);
    known.delete(pair(e.a, e.b));
    edges[i] = undefined;
  };
  // (a line around a whole wall says so itself, also where another one lies over it)
  const outlines: Polygon[] = [];
  source.forEach((line, s) => {
    const ring = line.slice(0, -1);
    if (ring.length > 2 && nodeKey(line[0]!) === nodeKey(line[line.length - 1]!)) {
      const area = signedArea(ring);
      const round = ring.reduce((l, p, i) => l + Math.hypot(p[0] - line[i + 1]![0], p[1] - line[i + 1]![1]), 0);
      if ((2 * Math.abs(area)) / round <= THICK) {
        outlines.push([closedRing(area < 0 ? [...ring].reverse() : ring)]);
        return;
      }
    }
    for (let i = 1; i < line.length; i++) add({ a: node(line[i - 1]!), b: node(line[i]!), source: s, order: i, length: 1 });
  });
  const far = (a: number, b: number): number => Math.hypot(at[a]![0] - at[b]![0], at[a]![1] - at[b]![1]);

  const cells = new Map<string, number[]>();
  const cellOf = (v: number): number => Math.floor(v / CELL);
  const put = (i: number): void => {
    const [p, q] = [at[edges[i]!.a]!, at[edges[i]!.b]!];
    for (let x = cellOf(Math.min(p[0], q[0]) - CAP); x <= cellOf(Math.max(p[0], q[0]) + CAP); x++)
      for (let y = cellOf(Math.min(p[1], q[1]) - CAP); y <= cellOf(Math.max(p[1], q[1]) + CAP); y++) {
        const k = `${x},${y}`;
        const c = cells.get(k);
        if (c) c.push(i);
        else cells.set(k, [i]);
      }
  };
  edges.forEach((_, i) => put(i));
  const divide = (i: number, n: number): void => {
    const e = edges[i]!;
    remove(i);
    for (const [from, end, part] of [[e.a, n, 0], [n, e.b, 0.5]] as const) {
      const before = edges.length;
      add({ ...e, a: from, b: end, order: e.order + part * e.length, length: e.length / 2 });
      if (edges.length > before) put(before);
    }
  };
  // what ends on the middle of a line divides it
  at.forEach((p, n) => {
    for (const i of [...(cells.get(`${cellOf(p[0])},${cellOf(p[1])}`) ?? [])]) {
      const e = edges[i];
      if (!e || e.a === n || e.b === n) continue;
      const [a, b] = [at[e.a]!, at[e.b]!];
      const l = far(e.a, e.b);
      const along = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l;
      if (along > 0 && along < l && Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) <= ON * l) divide(i, n);
    }
  });
  /** The end that a wall lacks: from a node to the nearest line beside it, which is divided there. Returns the new edge. */
  const close = (n: number, reach: number, fits: (e: Edge, i: number) => boolean = () => true): number | undefined => {
    const p = at[n]!;
    let best: { i: number; e: Edge; q: P2; along: number; l: number; d: number } | undefined;
    for (const i of cells.get(`${cellOf(p[0])},${cellOf(p[1])}`) ?? []) {
      const e = edges[i];
      if (!e || e.a === n || e.b === n || known.has(pair(n, e.a)) || known.has(pair(n, e.b)) || !fits(e, i)) continue;
      const [a, b] = [at[e.a]!, at[e.b]!];
      const l = far(e.a, e.b);
      const along = Math.max(0, Math.min(l, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l));
      const q: P2 = [a[0] + ((b[0] - a[0]) * along) / l, a[1] + ((b[1] - a[1]) * along) / l];
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d <= reach && (!best || d < best.d)) best = { i, e, q, along, l, d };
    }
    if (!best) return undefined;
    const { i, e, q, along, l, d } = best;
    const to = d <= ON ? n : along < CORNER ? e.a : l - along < CORNER ? e.b : node(q);
    if (to !== e.a && to !== e.b) {
      divide(i, to);
    }
    const before = edges.length;
    add({ a: n, b: to, source: -1, order: 0, length: 0 });
    return edges.length > before ? before : undefined;
  };
  for (const n of touching.flatMap((t, i) => (t.size === 1 ? [i] : []))) if (touching[n]!.size === 1) close(n, CAP);

  // ---- its faces
  const angle = (from: number, to: number): number => Math.atan2(at[to]![1] - at[from]![1], at[to]![0] - at[from]![0]);
  /** The faces of all lines, and the outlines of what stands alone. */
  const trace = (): { inner: Face[]; outer: Face[] } => {
    const rest = touching.map((t) => new Set(t));
    // what ends loosely bounds none
    const open = rest.flatMap((t, n) => (t.size === 1 ? [n] : []));
    while (open.length) {
      const n = open.pop()!;
      for (const i of rest[n]!) {
        const e = edges[i]!;
        const other = e.a === n ? e.b : e.a;
        rest[n]!.delete(i);
        rest[other]!.delete(i);
        if (rest[other]!.size === 1) open.push(other);
      }
    }
    const around = rest.map((t, n) => [...t].map((i) => ({ i, to: edges[i]!.a === n ? edges[i]!.b : edges[i]!.a })).sort((p, q) => angle(n, p.to) - angle(n, q.to)));
    const done = new Set<string>();
    const [inner, outer]: [Face[], Face[]] = [[], []];
    around.forEach((list, start) => {
      for (const first of list) {
        if (done.has(`${start}>${first.to}`)) continue;
        const face: Face = { ring: [], area: 0, round: 0, edges: [] };
        // the face to the left: at each node the next edge clockwise
        for (let [from, step] = [start, first]; !done.has(`${from}>${step.to}`); ) {
          done.add(`${from}>${step.to}`);
          face.ring.push(at[from]!);
          face.round += far(from, step.to);
          face.edges.push(step.i);
          const next = around[step.to]!;
          const back = next.findIndex((o) => o.to === from);
          [from, step] = [step.to, next[(back + next.length - 1) % next.length]!];
        }
        face.area = signedArea(face.ring);
        if (face.ring.length > 2) (face.area > 0 ? inner : outer).push(face);
      }
    });
    return { inner, outer };
  };
  const narrow = (f: Face): boolean => (2 * f.area) / f.round <= THICK;
  /** The narrow faces, and the narrow rings around a yard. */
  const walls = (): { rings: P2[][]; faces: Face[] }[] => {
    const { inner, outer } = trace();
    const boxOf = (f: Face): { minE: number; minN: number } => ({ minE: Math.min(...f.ring.map((p) => p[0])), minN: Math.min(...f.ring.map((p) => p[1])) });
    const alone = outer.map((o) => ({ o, ...boxOf(o) }));
    return inner.flatMap((f) => {
      if (narrow(f)) return [{ rings: [f.ring], faces: [f] }];
      const { minE, minN } = boxOf(f);
      // the wall's inner side begins right beside its outer one
      const within = alone.find((b) => b.minE > minE && b.minE < minE + 2 && b.minN > minN && b.minN < minN + 2 && -b.o.area < f.area && (2 * (f.area + b.o.area)) / (f.round + b.o.round) <= THICK);
      return within ? [{ rings: [f.ring, within.o.ring], faces: [f, within.o] }] : [];
    });
  };
  const edgesOf = (found: ReturnType<typeof walls>): Set<number> => new Set(found.flatMap((w) => w.faces.flatMap((f) => f.edges)));

  // ---- two sides that are open somewhere: joined at each of their points, and the joints between two parts of a wall go again
  for (const i of edgesOf(walls())) edges[i]!.closed = true;
  const rungs = new Set<number>();
  touching.forEach((t, n) => {
    const own = [...t].filter((i) => !edges[i]!.closed && edges[i]!.source >= 0);
    if (!own.length) return;
    const slant = (i: number, e: Edge): number => Math.abs(Math.sin(angle(edges[i]!.a, edges[i]!.b) - angle(e.a, e.b)));
    const rung = close(n, THICK, (e) => e.source >= 0 && own.some((k) => slant(k, e) < 0.2));
    if (rung !== undefined && edges[rung]!.source < 0) rungs.add(rung);
  });
  const parts = trace().inner.filter(narrow).map((f) => ({ area: f.area, round: f.round, edges: f.edges }));
  const sides = new Map<number, number[]>();
  parts.forEach((f, k) => {
    for (const i of f.edges) if (rungs.has(i)) sides.set(i, [...(sides.get(i) ?? []), k]);
  });
  // (a wall all around a yard keeps one)
  const whole = parts.map((_, k) => k);
  const root = (k: number): number => (whole[k] === k ? k : (whole[k] = root(whole[k]!)));
  for (const [i, [j, k]] of sides) {
    if (k === undefined || root(j!) === root(k)) continue;
    const [p, q] = [parts[root(j!)]!, parts[root(k)]!];
    const both = { area: p.area + q.area, round: p.round + q.round - 2 * far(edges[i]!.a, edges[i]!.b), edges: [] };
    if ((2 * both.area) / both.round > THICK) continue;
    whole[root(j!)] = root(k);
    parts[root(k)] = both;
    remove(i);
  }

  // ---- the walls
  const found = walls();
  const used = edgesOf(found);
  const areas = [...outlines, ...found.map(({ rings }): Polygon => rings.map(closedRing))];

  // ---- the rest, in the order of the source
  const left: Edge[] = edges.flatMap((e, i) => (e && e.source >= 0 && !used.has(i) ? [e] : [])).sort((p, q) => p.source - q.source || p.order - q.order);
  const lines: P2[][] = [];
  let last: Edge | undefined;
  for (const e of left) {
    if (last && last.source === e.source && last.b === e.a) lines[lines.length - 1]!.push(at[e.b]!);
    else lines.push([at[e.a]!, at[e.b]!]);
    last = e;
  }
  return { areas, lines };
}
