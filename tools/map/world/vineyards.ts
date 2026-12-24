/**
 * The vineyards of the ground layer (tools/map/README.md, "Vineyards"): which ground they cover, how a large one is
 * divided into plots, and the direction of the rows in each plot.
 *
 * No source says how the rows run, so the direction is a guess (`rowDirection`). Everything here is worked out for a whole
 * vineyard from the data alone, on a grid of 1 m that is the same everywhere: two tiles, two levels and two blocks that
 * share a vineyard find the same plots.
 */
import { createHash } from 'node:crypto';
import { chances } from '../../lib/chances.ts';
import { boundingRect, pad, signedArea, type Polygon, type Rect } from '../../lib/geometry.ts';
import { featuresInRect, parseGpkg, type Polyline3 } from '../geopackage.ts';
import { classifyRoad, ROAD_COLUMNS, type RoadAttributes } from '../roads.ts';
import { DIRECTIONS } from './ground-format.ts';

/** One vineyard: its area, and what it was read from. */
export interface Vineyard {
  /** A checksum of its place and shape. */
  id: string;
  source: 'tlm' | 'survey';
  polygon: Polygon;
  box: Rect;
  /** Its rings with heights (flat E, N, H), where the source has them. */
  outlines: Polyline3[];
}

/** A line that divides a vineyard: a road, a path, a wall. Nothing is planted within `half` of it, m. */
export interface Divider {
  points: Polyline3;
  half: number;
}

/** The plots of a vineyard on a grid of 1 m, row 0 at the north. */
export interface PlotMap {
  minE: number;
  maxN: number;
  cols: number;
  rows: number;
  /** Per cell the number of its plot, 0 for none. */
  plot: Uint16Array;
  /** By the number of a plot: the direction of its rows, in 180° / `DIRECTIONS` from the east against the clock. */
  direction: number[];
}

/** A row keeps this far from the edge of a road or a path, m, */
const FROM_ROAD = 1.5;
/** from the middle of a wall, m, */
export const FROM_WALL = 1;
/** and from the edge of the vineyard, m. */
const FROM_EDGE = 1;
/** A smaller piece is left without vines, m². */
const SMALLEST = 60;
/** A longer or wider plot is divided, m, */
const LONGEST = 130;
/** by a way without vines, half as wide as this, m. */
const HALF_WAY = 1.5;
/** From this slope on (m per m) the rows run along the hillside instead of down it. */
export const STEEP = 0.33;
/** Flatter ground has no slope to speak of: the rows follow the longest edges. */
const FLAT = 0.04;
/** The rows follow an edge that is this near to the wanted direction, degrees. */
const TO_EDGE = 32;
/** Edges shorter than this together say nothing, m. */
const EDGES = 40;
/** A part of a divided plot keeps the direction of the whole when its own differs by no more, degrees. */
const SAME = 12;

/** South of the Alps the rows run along the hillside on every slope: the valleys there lie in this corner of the country. */
export const southOfTheAlps = (e: number, n: number): boolean => e > 2_670_000 && n < 1_155_000;

const turn = (a: number, b: number): number => Math.abs(((((a - b) % 180) + 270) % 180) - 90);

/** The vineyards that meet a rectangle: the areas of swissTLM3D, then those of the cadastral survey. */
export function readVineyards(gpkg: string, survey: string | undefined, rect: Rect): Vineyard[] {
  const of = (source: Vineyard['source'], file: string, table: string, column: string, value: string): Vineyard[] =>
    featuresInRect(file, table, [column], rect, 'geom', { optional: true }).flatMap((row) => {
      if (row[column] !== value || !(row.geom instanceof Uint8Array)) return [];
      const outlines: Polyline3[] = [];
      return parseGpkg(row.geom, outlines).polygons.map((polygon): Vineyard => ({ id: createHash('sha256').update(JSON.stringify(polygon)).digest('hex').slice(0, 16), source, polygon, box: boundingRect([polygon]), outlines: outlines.splice(0, polygon.length) }));
    });
  const order = (a: Vineyard, b: Vineyard): number => (a.id < b.id ? -1 : 1);
  return [...of('tlm', gpkg, 'tlm_areale_nutzungsareal', 'objektart', 'Reben').sort(order), ...(survey ? of('survey', survey, 'cover', 'kind', 'vineyard').sort(order) : [])];
}

/** The roads, paths and walls of swissTLM3D in a rectangle, as dividers. */
export function readDividers(gpkg: string, rect: Rect): Divider[] {
  const lines = (table: string, columns: readonly string[], half: (row: Record<string, unknown>) => number | undefined): Divider[] =>
    featuresInRect(gpkg, table, columns, rect, 'geom', { optional: true }).flatMap((row) => {
      const h = row.geom instanceof Uint8Array ? half(row) : undefined;
      return h === undefined ? [] : parseGpkg(row.geom as Uint8Array).lines.map((points) => ({ points, half: h }));
    });
  return [
    ...lines('tlm_strassen_strasse', ROAD_COLUMNS, (row) => {
      const c = classifyRoad(row as unknown as RoadAttributes);
      return typeof c === 'string' ? undefined : c.width / 2 + FROM_ROAD;
    }),
    ...lines('tlm_bauten_mauer', [], () => FROM_WALL),
  ];
}

/** The walls of the cadastral survey in a rectangle, as flat lines (e, n, …): single lines and the edges of areas. They do not divide a plot: a cut of the survey ends beside its block, and the plots must be the same in the next one. */
export const readSurveyWalls = (survey: string, rect: Rect): number[][] =>
  ['wall_line', 'wall_area'].flatMap((table) =>
    featuresInRect(survey, table, [], rect, 'geom', { optional: true }).flatMap((row) => {
      if (!(row.geom instanceof Uint8Array)) return [];
      const { lines, polygons } = parseGpkg(row.geom);
      return [...lines.map((l) => Array.from({ length: (l.length / 3) * 2 }, (_, i) => l[Math.floor(i / 2) * 3 + (i % 2)]!)), ...polygons.flatMap((p) => p.map((ring) => ring.flat()))];
    }),
  );

/** A plane through heights by least squares: its rise to the east and to the north, m per m; undefined where they do not tell. */
function slopeOf(points: readonly (readonly [number, number, number])[]): { e: number; n: number } | undefined {
  if (points.length < 4) return undefined;
  const mean = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k]!, 0) / points.length);
  let [ee, en, nn, eh, nh] = [0, 0, 0, 0, 0];
  for (const p of points) {
    const [e, n, h] = [p[0] - mean[0]!, p[1] - mean[1]!, p[2] - mean[2]!];
    ee += e * e;
    en += e * n;
    nn += n * n;
    eh += e * h;
    nh += n * h;
  }
  const det = ee * nn - en * en;
  // (points on one line: the slope across it is unknown)
  if (det < 1e-3 * (ee + nn) ** 2) return undefined;
  return { e: (eh * nn - nh * en) / det, n: (nh * ee - eh * en) / det };
}

/** A guess of how the rows of a plot run, degrees from the east against the clock (0 … 180). See the README for how often it is right. */
export function rowDirection(slope: { e: number; n: number } | undefined, edges: readonly { angle: number; length: number }[], south: boolean): number {
  // the direction in which most of the edges run
  let edge: number | undefined;
  if (edges.reduce((s, x) => s + x.length, 0) >= EDGES) {
    let most = 0;
    for (let a = 0; a < 180; a += 2) {
      const sum = edges.reduce((s, x) => s + x.length * Math.exp(-((turn(x.angle, a) / 8) ** 2)), 0);
      if (sum > most) [most, edge] = [sum, a];
    }
  }
  const steep = slope ? Math.hypot(slope.e, slope.n) : 0;
  if (!slope || steep < FLAT) return edge ?? 0;
  const down = (Math.atan2(slope.n, slope.e) * 180) / Math.PI;
  const wanted = (((south || steep >= STEEP ? down + 90 : down) % 180) + 180) % 180;
  if (edge === undefined) return wanted;
  const near = [edge, (edge + 90) % 180].sort((a, b) => turn(a, wanted) - turn(b, wanted))[0]!;
  return turn(near, wanted) <= TO_EDGE ? near : wanted;
}

const toIndex = (angle: number): number => Math.round((angle / 180) * DIRECTIONS) % DIRECTIONS;

/** Divides a vineyard into plots. `taken`: areas that belong to another vineyard. */
export function plotsOf(v: Vineyard, dividers: readonly Divider[], taken: readonly Polygon[] = []): PlotMap {
  const minE = Math.floor(v.box.minE);
  const maxN = Math.ceil(v.box.maxN);
  const cols = Math.ceil(v.box.maxE) - minE;
  const rows = maxN - Math.floor(v.box.minN);
  /** 0 not of the vineyard, 1 free, 2 on or beside a divider */
  const cells = new Uint8Array(cols * rows);
  const fill = (rings: readonly (readonly (readonly number[])[])[], paint: (from: number, to: number) => void): void => {
    const crossings = new Map<number, number[]>();
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [x0, y0, x1, y1] = [ring[j]![0]! - minE - 0.5, maxN - ring[j]![1]! - 0.5, ring[i]![0]! - minE - 0.5, maxN - ring[i]![1]! - 0.5];
        for (let r = Math.max(0, Math.ceil(Math.min(y0, y1))); r < Math.min(rows, Math.ceil(Math.max(y0, y1))); r++) {
          const x = x0 + ((r - y0) * (x1 - x0)) / (y1 - y0);
          const list = crossings.get(r);
          if (list) list.push(x);
          else crossings.set(r, [x]);
        }
      }
    for (const [r, xs] of crossings) {
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const [from, to] = [Math.max(0, Math.ceil(xs[i]!)), Math.min(cols, Math.ceil(xs[i + 1]!))];
        if (to > from) paint(r * cols + from, r * cols + to);
      }
    }
  };
  fill(v.polygon, (from, to) => cells.fill(1, from, to));
  for (const p of taken) fill(p, (from, to) => cells.fill(0, from, to));
  const edges: Divider[] = [...(v.outlines.length ? v.outlines : v.polygon.map((r) => r.flatMap(([e, n]) => [e, n, Number.NaN]))).map((points) => ({ points, half: FROM_EDGE })), ...dividers];
  for (const { points: p, half } of edges)
    for (let i = 0; i + 5 < p.length; i += 3) {
      const [ae, an, be, bn] = [p[i]!, p[i + 1]!, p[i + 3]!, p[i + 4]!];
      const l = Math.hypot(be - ae, bn - an);
      if (l < 1e-6 || Math.max(ae, be) + half < v.box.minE || Math.min(ae, be) - half > v.box.maxE || Math.max(an, bn) + half < v.box.minN || Math.min(an, bn) - half > v.box.maxN) continue;
      const [ue, un] = [((be - ae) / l) * half, ((bn - an) / l) * half];
      fill([[[ae - ue - un, an - un + ue], [be + ue - un, bn + un + ue], [be + ue + un, bn + un - ue], [ae - ue + un, an - un - ue]]], (from, to) => {
        for (let k = from; k < to; k++) if (cells[k]) cells[k] = 2;
      });
    }

  // the pieces between the dividers
  const plot = new Uint16Array(cols * rows);
  const pieces: Int32Array[] = [];
  const stack = new Int32Array(cols * rows);
  const seen = new Uint8Array(cols * rows);
  for (let start = 0; start < cells.length; start++) {
    if (cells[start] !== 1 || seen[start]) continue;
    let [read, end] = [0, 1];
    stack[0] = start;
    seen[start] = 1;
    while (read < end) {
      const k = stack[read++]!;
      const c = k % cols;
      for (const [q, ok] of [[k - 1, c > 0], [k + 1, c < cols - 1], [k - cols, k >= cols], [k + cols, k < cells.length - cols]] as const)
        if (ok && cells[q] === 1 && !seen[q]) {
          seen[q] = 1;
          stack[end++] = q;
        }
    }
    if (end >= SMALLEST) pieces.push(stack.slice(0, end));
  }

  // what the edges and dividers say: a point every few metres, with the direction of the line there
  const marks: { e: number; n: number; angle: number; length: number; half: number }[] = [];
  const heights: [number, number, number][] = [];
  for (const { points: p, half } of edges)
    for (let i = 0; i + 5 < p.length; i += 3) {
      const [de, dn] = [p[i + 3]! - p[i]!, p[i + 4]! - p[i + 1]!];
      const l = Math.hypot(de, dn);
      const parts = Math.max(1, Math.round(l / 5));
      const angle = ((Math.atan2(dn, de) * 180) / Math.PI + 180) % 180;
      for (let k = 0; k < parts; k++) {
        const t = (k + 0.5) / parts;
        const [e, n, h] = [p[i]! + de * t, p[i + 1]! + dn * t, p[i + 2]! + (p[i + 5]! - p[i + 2]!) * t];
        marks.push({ e, n, angle, length: l / parts, half });
        if (Number.isFinite(h)) heights.push([e, n, h]);
      }
    }
  const direction = [0];
  const divide = (piece: Int32Array, whole: number | undefined): void => {
    if (piece.length < SMALLEST || direction.length >= 65_535) return;
    const id = direction.length;
    for (const k of piece) plot[k] = id;
    let [e0, n0, e1, n1, me, mn] = [Infinity, Infinity, -Infinity, -Infinity, 0, 0];
    for (const k of piece) {
      const [e, n] = [minE + (k % cols) + 0.5, maxN - Math.floor(k / cols) - 0.5];
      [e0, n0, e1, n1] = [Math.min(e0, e), Math.min(n0, n), Math.max(e1, e), Math.max(n1, n)];
      me += e / piece.length;
      mn += n / piece.length;
    }
    const at = (e: number, n: number): boolean => {
      const [c, r] = [Math.floor(e) - minE, maxN - Math.ceil(n)];
      return c >= 0 && r >= 0 && c < cols && r < rows && plot[r * cols + c] === id;
    };
    const near = marks.filter((m) => {
      if (m.e < e0 - 8 || m.e > e1 + 8 || m.n < n0 - 8 || m.n > n1 + 8) return false;
      const a = (m.angle * Math.PI) / 180;
      const d = m.half + 1.5;
      return at(m.e - Math.sin(a) * d, m.n + Math.cos(a) * d) || at(m.e + Math.sin(a) * d, m.n - Math.cos(a) * d);
    });
    let slope: { e: number; n: number } | undefined;
    for (const margin of [15, 60, 200]) {
      slope = slopeOf(heights.filter(([e, n]) => e > e0 - margin && e < e1 + margin && n > n0 - margin && n < n1 + margin));
      if (slope) break;
    }
    let angle = rowDirection(slope, near, southOfTheAlps(me, mn));
    if (whole !== undefined && turn(angle, whole) <= SAME) angle = whole;
    // along the rows and across them
    const a = (angle * Math.PI) / 180;
    const [ce, cn] = [Math.cos(a), Math.sin(a)];
    let [s0, s1, t0, t1] = [Infinity, -Infinity, Infinity, -Infinity];
    const along = (k: number): number => ((k % cols) + 0.5) * ce - (Math.floor(k / cols) + 0.5) * cn;
    const across = (k: number): number => -((k % cols) + 0.5) * cn - (Math.floor(k / cols) + 0.5) * ce;
    for (const k of piece) {
      const [s, t] = [along(k), across(k)];
      [s0, s1, t0, t1] = [Math.min(s0, s), Math.max(s1, s), Math.min(t0, t), Math.max(t1, t)];
    }
    if (Math.max(s1 - s0, t1 - t0) > LONGEST) {
      const [f, from, to] = s1 - s0 >= t1 - t0 ? [along, s0, s1] : [across, t0, t1];
      const shift = chances(Math.round(me) * 7919 + Math.round(mn)).next().value;
      const cut = from + (to - from) * (0.42 + 0.16 * shift);
      for (const k of piece) plot[k] = 0;
      divide(piece.filter((k) => f(k) < cut - HALF_WAY), angle);
      divide(piece.filter((k) => f(k) > cut + HALF_WAY), angle);
      return;
    }
    direction.push(toIndex(angle));
  };
  for (const p of pieces) divide(p, undefined);
  return { minE, maxN, cols, rows, plot, direction };
}

/** The direction of the rows at a place, or undefined where no vine stands. */
export function rowsAt(m: PlotMap, e: number, n: number): number | undefined {
  const c = Math.floor(e) - m.minE;
  const r = m.maxN - Math.ceil(n);
  if (c < 0 || r < 0 || c >= m.cols || r >= m.rows) return undefined;
  const id = m.plot[r * m.cols + c]!;
  return id ? m.direction[id] : undefined;
}

const area = (p: Polygon): number => p.reduce((s, r, i) => s + (i ? -1 : 1) * Math.abs(signedArea(r)), 0);

/** The plots of the vineyards of one build, each worked out once per worker. */
export class Vineyards {
  private readonly known = new Map<string, PlotMap>();
  private readonly gpkg: string;
  private readonly survey: string | undefined;

  constructor(gpkg: string, survey?: string) {
    this.gpkg = gpkg;
    this.survey = survey;
  }

  /** The plots that meet a rectangle. Where swissTLM3D and the survey have the same ground, it is planted once. */
  in(rect: Rect): PlotMap[] {
    return readVineyards(this.gpkg, this.survey, rect).map((v) => {
      let m = this.known.get(v.id);
      if (!m) {
        const taken = v.source === 'survey' ? readVineyards(this.gpkg, undefined, v.box).map((t) => t.polygon) : [];
        m = plotsOf(v, readDividers(this.gpkg, pad(v.box, 60)), taken);
        // (the large ones take most of the memory: only as many as fit)
        if (this.known.size > 400) this.known.clear();
        if (area(v.polygon) > 0) this.known.set(v.id, m);
      }
      return m;
    });
  }
}
