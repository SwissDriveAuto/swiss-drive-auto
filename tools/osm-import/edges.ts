/**
 * The heights of the roads where they cross the edge of a block.
 *
 * Neighbouring blocks can be imported on their own, and each import knows the
 * roads only up to a margin around it. The height of a bridge near the edge
 * depends on the roads it leads to, so two imports could give one bridge two
 * heights at the edge between them. So the roads near each kilometre of an
 * edge are graded on their own first, from what both imports have: the ways
 * that come within `MARGIN` m of it, on the ground up to `GROUND` m from it. Their heights on the edge are then fixed for the whole import.
 */
import type { Converter } from '../lib/crs.ts';
import { BLOCK_SIZE, CELL_SIZE } from '../lib/blocks.ts';
import type { Rect } from '../lib/geometry.ts';
import { lineMeetsRect } from '../survey/cut.ts';
import { landTables, LocalMap, type Row } from './features.ts';
import { limitGrades } from './grades.ts';
import { keyOf } from './joins.ts';
import type { OsmExtract, OsmWay } from './pbf.ts';
import { roadTables } from './roads.ts';

type P = [number, number];
type Ground = (e: number, n: number) => number;

/** Ways that come this near the area are read, m. */
export const MARGIN = 300;
/** Both imports have the ground this far on each side of an edge, m (one cell, less two pixels). */
const GROUND = CELL_SIZE - 20;
/** The two crossings of one way with an edge are the same place when they lie this near, m. */
const SAME = 6;

/** One kilometre of an edge: E = `at` or N = `at`, from `from` to `from` + 1 km along the other axis. */
interface Edge {
  axis: 0 | 1;
  at: number;
  from: number;
}

/** A road on an edge, with its height there. */
export interface EdgeHeight {
  way: string;
  edge: Edge;
  p: P;
  h: number;
}

/** The edges of the cells that another import may share: those of the blocks, and those with no cell beyond. */
export function sharedEdges(cells: readonly Rect[]): Edge[] {
  const has = new Set(cells.map((c) => `${c.minE},${c.minN}`));
  const out = new Map<string, Edge>();
  for (const c of cells)
    for (const [axis, at, from, beyond] of [
      [0, c.minE, c.minN, `${c.minE - CELL_SIZE},${c.minN}`],
      [0, c.maxE, c.minN, `${c.maxE},${c.minN}`],
      [1, c.minN, c.minE, `${c.minE},${c.minN - CELL_SIZE}`],
      [1, c.maxN, c.minE, `${c.minE},${c.maxN}`],
    ] as const)
      if (at % BLOCK_SIZE === 0 || !has.has(beyond)) out.set(`${axis},${at},${from}`, { axis, at, from });
  return [...out.values()];
}

/** Whether a road crosses an edge that another import may share: that one may not know where the road leads, so both leave it as it is. */
export function crossesEdge(cells: readonly Rect[]): (row: Row) => boolean {
  const edges = sharedEdges(cells);
  return ({ line }) => !!line && edges.some((e) => crossings(line, e).length > 0);
}

const boxOf = ({ axis, at, from }: Edge, by: number): Rect =>
  axis === 0 ? { minE: at - by, minN: from - by, maxE: at + by, maxN: from + CELL_SIZE + by } : { minE: from - by, minN: at - by, maxE: from + CELL_SIZE + by, maxN: at + by };

/** Where a line crosses an edge: after which of its points, and the place with its height. */
function crossings(line: readonly number[], { axis, at, from }: Edge): { i: number; p: P; h: number }[] {
  const out: { i: number; p: P; h: number }[] = [];
  for (let i = 0; i + 3 < line.length; i += 3) {
    const [a, b] = [line[i + axis]!, line[i + 3 + axis]!];
    if (a < at === b < at) continue;
    const t = (at - a) / (b - a);
    const [e, n, h] = [0, 1, 2].map((k) => line[i + k]! + (line[i + 3 + k]! - line[i + k]!) * t) as [number, number, number];
    const along = axis === 0 ? n : e;
    if (along >= from && along < from + CELL_SIZE) out.push({ i, p: axis === 0 ? [at, n] : [e, at], h });
  }
  return out;
}

const wayOf = (r: Row): string => (r.values.uuid ?? '').split('-')[0]!;
const isStructure = (w: OsmWay): boolean => [w.tags.bridge, w.tags.tunnel].some((v) => !!v && v !== 'no');

/** The heights on the edges that lie near a bridge or a tunnel; elsewhere the roads follow the terrain, which both sides have. */
export function edgeHeights(osm: OsmExtract, crs: Converter, cells: readonly Rect[], ground: Ground): EdgeHeight[] {
  const map = new LocalMap(osm, crs);
  const ways = [...osm.ways.values()].filter((w) => w.tags.highway || w.tags.railway).map((w) => ({ w, line: map.points(w.refs).flatMap(([e, n]) => [e, n, 0]) }));
  /** The ways by the kilometre cells that the box of one of their segments touches. */
  const at = new Map<string, Set<number>>();
  const cell = (v: number): number => Math.floor(v / CELL_SIZE);
  ways.forEach(({ line }, i) => {
    for (let k = 0; k + 5 < line.length; k += 3) {
      const [e0, n0, e1, n1] = [cell(line[k]!), cell(line[k + 1]!), cell(line[k + 3]!), cell(line[k + 4]!)];
      for (let e = Math.min(e0, e1); e <= Math.max(e0, e1); e++)
        for (let n = Math.min(n0, n1); n <= Math.max(n0, n1); n++) {
          const list = at.get(`${e},${n}`);
          if (list) list.add(i);
          else at.set(`${e},${n}`, new Set([i]));
        }
    }
  });
  const out: EdgeHeight[] = [];
  for (const edge of sharedEdges(cells)) {
    const box = boxOf(edge, MARGIN);
    const near = new Set<number>();
    for (let e = cell(box.minE); e <= cell(box.maxE); e++) for (let n = cell(box.minN); n <= cell(box.maxN); n++) for (const i of at.get(`${e},${n}`) ?? []) near.add(i);
    const list = [...near].sort((a, b) => a - b).map((i) => ways[i]!).filter(({ line }) => lineMeetsRect(line, box));
    if (!list.some(({ w }) => isStructure(w))) continue;
    const local = new LocalMap({ positions: osm.positions, nodes: [], ways: new Map(list.map(({ w }) => [w.id, w])), relations: [] }, crs);
    const held = boxOf(edge, GROUND);
    const known: Ground = (e, n) => ground(Math.max(held.minE, Math.min(held.maxE, e)), Math.max(held.minN, Math.min(held.maxN, n)));
    const roads = limitGrades(roadTables(local, known, () => undefined).tables.tlm_strassen_strasse!, landTables(local).tlm_oev_eisenbahn!, known);
    for (const r of roads) if (r.line) for (const { p, h } of crossings(r.line, edge)) out.push({ way: wayOf(r), edge, p, h });
  }
  return out;
}

/**
 * The roads with a point at these heights where they cross the edges, and what
 * keeps its height (for `limitGrades`): a node with all roads that meet there,
 * or a point inside one road, which a road over or under it does not share.
 */
export function holdEdges(rows: readonly Row[], heights: readonly EdgeHeight[]): { rows: Row[]; fixed: (key: string, inside?: Row) => boolean } {
  const byWay = new Map<string, EdgeHeight[]>();
  for (const h of heights) byWay.set(h.way, [...(byWay.get(h.way) ?? []), h]);
  const nodes = new Map<string, number>();
  const inside = new Map<Row, Set<string>>();
  const drawn = (row: Row): row is Row & { line: number[] } => !!row.line;
  const endsOf = (line: readonly number[]): [string, string] => [keyOf(line[0]!, line[1]!), keyOf(line.at(-3)!, line.at(-2)!)];
  const out = rows.map((row): Row => {
    const list = byWay.get(wayOf(row));
    if (!list || !drawn(row)) return row;
    const points: { i: number; p: P; h: number }[] = [];
    for (const edge of new Set(list.map((x) => x.edge)))
      for (const c of crossings(row.line, edge)) {
        const away = (x: EdgeHeight): number => Math.hypot(x.p[0] - c.p[0], x.p[1] - c.p[1]);
        const same = list.filter((x) => x.edge === edge && away(x) <= SAME);
        if (same.length) points.push({ ...c, h: same.reduce((a, b) => (away(b) < away(a) ? b : a)).h });
      }
    if (!points.length) return row;
    const ends = endsOf(row.line);
    const own = new Map<string, number>();
    const line: number[] = [];
    for (let i = 0; i < row.line.length; i += 3) {
      const [e, n, h] = row.line.slice(i, i + 3) as [number, number, number];
      line.push(e, n, h);
      const [de, dn] = [(row.line[i + 3] ?? e) - e, (row.line[i + 4] ?? n) - n];
      for (const c of points.filter((x) => x.i === i).sort((a, b) => (a.p[0] - b.p[0]) * de + (a.p[1] - b.p[1]) * dn)) {
        const key = keyOf(...c.p);
        (ends.includes(key) ? nodes : own).set(key, c.h);
        // (it may be a point of the line already)
        if (key !== keyOf(line.at(-3)!, line.at(-2)!) && key !== keyOf(row.line[i + 3]!, row.line[i + 4]!)) line.push(...c.p, c.h);
      }
    }
    const held = { ...row, line: line.map((v, i) => (i % 3 === 2 ? (own.get(keyOf(line[i - 2]!, line[i - 1]!)) ?? v) : v)) };
    inside.set(held, new Set(own.keys()));
    return held;
  });
  // every road that ends at such a node has its height there
  for (const [i, row] of out.entries()) {
    if (!drawn(row)) continue;
    const [a, b] = endsOf(row.line).map((k) => nodes.get(k));
    if (a === undefined && b === undefined) continue;
    const line = [...row.line];
    if (a !== undefined) line[2] = a;
    if (b !== undefined) line[line.length - 1] = b;
    const held = { ...row, line };
    if (inside.has(row)) inside.set(held, inside.get(row)!);
    out[i] = held;
  }
  return { rows: out, fixed: (key, row) => (row ? !!inside.get(row)?.has(key) : nodes.has(key)) };
}
