/**
 * Roads and paths of swissTLM3D (`tlm_strassen_strasse`) as ribbon surfaces
 * draped on the terrain: width from the road class (`objektart`), a plain
 * colour from the surface (`belagsart`), the line's own heights on bridges,
 * tunnels left out. One mesh per chunk with vertex colours, so a chunk's
 * roads are one draw call.
 *
 * Joins: the ribbon edges are mitred at the line's vertices (limited to twice
 * the half width), sharp bends get a disc, and true line ends get a round
 * cap, so lines that meet at a junction overlap instead of leaving gaps.
 * Where a line is cut by a chunk edge it ends square, and the neighbour
 * continues it seamlessly.
 */
import type { Rect } from '../lib/geometry.ts';
import { srgbToLinear } from '../house/gltf.ts';
import { add2, dot2, len2, scale2, sub2, type Vec3 } from '../house/geometry.ts';
import { Mesh } from '../house/mesh.ts';
import type { Vec2 } from '../house/types.ts';
import { featuresInRect, parseGpkgLines, type Polyline3 } from './geopackage.ts';
import { toWorld, type Origin, type TerrainPosts } from './terrain.ts';
import { ROAD_LINES_FORMAT, type RoadCentreline, type RoadLinesFile, type RoadSurface } from './types.ts';

export const ROADS_TABLE = 'tlm_strassen_strasse';

export type { RoadSurface };

/**
 * Drawn width per road class, m. swissTLM3D classes are width ranges
 * (e.g. "4m Strasse" is 4–6 m, "2m Weg" 1.8–2.8 m); this is a typical width
 * inside each range. Motorways are one line per carriageway.
 */
export const ROAD_WIDTHS: Readonly<Record<string, number>> = {
  Autobahn: 11,
  Autostrasse: 9,
  '10m Strasse': 11,
  '8m Strasse': 9,
  '6m Strasse': 7,
  '4m Strasse': 5,
  '3m Strasse': 3.4,
  '2m Weg': 2.2,
  '2m Wegfragment': 2.2,
  '1m Weg': 1.2,
  '1m Wegfragment': 1.2,
  'Markierte Spur': 0.8,
  Ausfahrt: 6,
  Einfahrt: 6,
  Verbindung: 5,
  Zufahrt: 4,
  Dienstzufahrt: 4,
  Platz: 6,
  Raststaette: 6,
};

/** Plain colours (sRGB) per surface, close to the tones of the aerial imagery. */
export const SURFACE_COLOURS: Readonly<Record<RoadSurface, string>> = {
  paved: '#77777a',
  track: '#b4a68a',
  path: '#9c8a6c',
};

/** `kunstbaute` values on which the road is carried by a structure: the line's own heights are used. */
const CARRIED = new Set(['Bruecke', 'Bruecke mit Galerie', 'Bruecke mit Treppe', 'Gedeckte Bruecke', 'Steg', 'Staudamm', 'Staumauer, Wehr']);
/** `kunstbaute` values under ground or inside a building: not drawn. */
const HIDDEN = new Set(['Tunnel', 'in/auf Gebaeude']);

export interface RoadLine {
  /** The swissTLM3D class (`objektart`). */
  kind: string;
  surface: RoadSurface;
  width: number;
  /** On a bridge, dam or footbridge: drawn at the line's own heights. */
  carried: boolean;
  points: Polyline3;
}

export interface RoadAttributes {
  objektart: string;
  belagsart: string | null;
  kunstbaute: string | null;
}

/** The surface a road is drawn with: hard surfaces are paved; natural ones are tracks, or paths when narrow. */
export function roadSurface(belagsart: string | null, width: number): RoadSurface {
  if (belagsart === 'Hart') return 'paved';
  if (belagsart === 'Natur') return width >= 2 ? 'track' : 'path';
  return width >= 3 ? 'paved' : 'path';
}

export type RoadSkip = 'tunnel' | 'other';

/** How a road is drawn, or why it is not (tunnels; ferries, car trains and via ferratas, which have no road class width). */
export function classifyRoad(a: RoadAttributes): Omit<RoadLine, 'points'> | RoadSkip {
  if (a.kunstbaute && HIDDEN.has(a.kunstbaute)) return 'tunnel';
  const width = ROAD_WIDTHS[a.objektart];
  if (width === undefined) return 'other';
  return { kind: a.objektart, surface: roadSurface(a.belagsart, width), width, carried: !!a.kunstbaute && CARRIED.has(a.kunstbaute) };
}

export interface RoadsRead {
  lines: RoadLine[];
  /** Line features met by the rectangle (all of them, drawn or not). */
  features: number;
  skipped: Record<RoadSkip, number>;
}

/** The road and path lines of a swissTLM3D GeoPackage whose bounding box meets `rect`. Names are not read. */
export function readRoads(gpkg: string, rect: Rect): RoadsRead {
  const rows = featuresInRect(gpkg, ROADS_TABLE, ['objektart', 'belagsart', 'kunstbaute'], rect);
  const out: RoadsRead = { lines: [], features: rows.length, skipped: { tunnel: 0, other: 0 } };
  for (const row of rows) {
    const c = classifyRoad(row as unknown as RoadAttributes);
    if (typeof c === 'string') {
      out.skipped[c]++;
      continue;
    }
    if (!(row.geom instanceof Uint8Array)) continue;
    for (const points of parseGpkgLines(row.geom)) out.lines.push({ ...c, points });
  }
  return out;
}

/** A polyline (flat E, N, H) cut to a rectangle; `cutStart` / `cutEnd` say whether an end lies on the rectangle's edge rather than at the line's own end. */
export interface ClippedLine {
  points: Polyline3;
  cutStart: boolean;
  cutEnd: boolean;
}

/** The parts of a polyline inside `rect` (Liang–Barsky per segment), heights interpolated. */
export function clipPolyline(points: Polyline3, rect: Rect): ClippedLine[] {
  const out: ClippedLine[] = [];
  let cur: ClippedLine | undefined;
  const n = points.length / 3;
  const at = (i: number, t: number, j: number): number[] => [0, 1, 2].map((k) => points[i * 3 + k]! + (points[j * 3 + k]! - points[i * 3 + k]!) * t);
  for (let i = 0; i + 1 < n; i++) {
    const x0 = points[i * 3]!;
    const y0 = points[i * 3 + 1]!;
    const dx = points[(i + 1) * 3]! - x0;
    const dy = points[(i + 1) * 3 + 1]! - y0;
    let t0 = 0;
    let t1 = 1;
    let inside = true;
    for (const [p, q] of [
      [-dx, x0 - rect.minE],
      [dx, rect.maxE - x0],
      [-dy, y0 - rect.minN],
      [dy, rect.maxN - y0],
    ] as const) {
      if (p === 0) {
        if (q < 0) inside = false;
      } else {
        const r = q / p;
        if (p < 0) t0 = Math.max(t0, r);
        else t1 = Math.min(t1, r);
      }
    }
    if (!inside || t0 >= t1) {
      if (cur) out.push(cur);
      cur = undefined;
      continue;
    }
    if (!cur || t0 > 0) {
      if (cur) out.push(cur);
      cur = { points: at(i, t0, i + 1), cutStart: t0 > 0 || (i > 0 && !cur), cutEnd: false };
    }
    cur.points.push(...at(i, t1, i + 1));
    if (t1 < 1) {
      cur.cutEnd = true;
      out.push(cur);
      cur = undefined;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export interface RoadMeshOptions {
  /** Lift above the terrain, m (plus a little more for wider roads, so they win where they overlap narrower ones). */
  lift?: number;
  /** Largest height error of the ribbon against the terrain between two stations before a segment is split, m. */
  tolerance?: number;
  /** Segments in a round cap (half circle). */
  capSegments?: number;
}

export interface RoadMeshResult {
  mesh: Mesh;
  /** Length drawn per road class, m (2D). */
  length: Map<string, number>;
}

const hexColour = (hex: string): Vec3 => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
};

const leftNormal = (d: Vec2): Vec2 => [-d[1], d[0]];
const unit = (v: Vec2): Vec2 => {
  const l = len2(v);
  return l > 1e-12 ? [v[0] / l, v[1] / l] : [0, 0];
};
const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const QUARTERS = [0.25, 0.5, 0.75];

/** Depth of the side faces of a bridge deck, m. */
const BRIDGE_DECK = 0.8;

/** How far a ribbon can reach beyond the rectangle it is clipped to: a mitre is at most twice the half width of the widest road. */
export const ROAD_REACH = Math.max(...Object.values(ROAD_WIDTHS));

/**
 * The ribbons of `lines` inside the chunk `rect`, draped on terrain posts
 * (heights exactly as the terrain mesh has them), in the world frame. The
 * posts should cover `rect` plus ROAD_REACH, as ribbon edges near the chunk
 * edge stick out of it; posts outside the area are clamped.
 *
 * A ribbon is a row of stations across the road (left edge to right edge,
 * split into columns about two post spacings wide), placed at the line's
 * vertices and wherever the terrain between two stations leaves the ribbon
 * by more than the tolerance. Where the terrain still bulges above the
 * ribbon between the vertices of a station or a cap, they are raised by
 * that much, so the ribbon is never buried.
 */
export function roadMesh(lines: readonly RoadLine[], rect: Rect, posts: TerrainPosts, origin: Origin, opts: RoadMeshOptions = {}): RoadMeshResult {
  const baseLift = opts.lift ?? 0.1;
  const tolerance = opts.tolerance ?? 0.08;
  const capSegments = opts.capSegments ?? 4;
  const spacing = (posts.rect.maxE - posts.rect.minE) / posts.nx;
  const maxStep = spacing * 4;
  const minStep = spacing / 8;
  const mesh = new Mesh();
  const length = new Map<string, number>();
  const ground = (p: Vec2): number => posts.heightAt(p[0], p[1]);

  for (const line of lines) {
    const colour = hexColour(SURFACE_COLOURS[line.surface]);
    const hw = line.width / 2;
    const lift = baseLift + 0.004 * line.width + (line.surface === 'paved' ? 0.01 : 0);
    const cols = line.carried ? 1 : Math.max(1, Math.ceil(line.width / (2 * spacing)));
    const vertex = (p: Vec2, lineH: number, extra: number): number => {
      const g = ground(p);
      const h = (line.carried && Number.isFinite(lineH) ? Math.max(lineH, g) : g) + lift + extra;
      mesh.positions.push(...toWorld(origin, p[0], p[1], h));
      mesh.colors.push(...colour);
      return mesh.positions.length / 3 - 1;
    };
    // triangle facing up (+y in the world frame), whatever the order given
    const tri = (a: number, b: number, c: number): void => {
      const P = mesh.positions;
      const ux = P[b * 3]! - P[a * 3]!;
      const uz = P[b * 3 + 2]! - P[a * 3 + 2]!;
      const vx = P[c * 3]! - P[a * 3]!;
      const vz = P[c * 3 + 2]! - P[a * 3 + 2]!;
      const ny = uz * vx - ux * vz;
      if (Math.abs(ny) < 1e-9) return;
      if (ny > 0) mesh.indices.push(a, b, c);
      else mesh.indices.push(a, c, b);
    };
    /** Vertical side face below the ribbon edge a→b (bridge decks), down `depth`, a little darker. */
    const side = (a: number, b: number, depth: number): void => {
      const P = mesh.positions;
      const base = P.length / 3;
      for (const i of [a, b]) {
        P.push(P[i * 3]!, P[i * 3 + 1]! - depth, P[i * 3 + 2]!);
        mesh.colors.push(...colour.map((c) => c * 0.6));
      }
      mesh.indices.push(a, b, base + 1, a, base + 1, base);
    };
    /** How far the terrain rises above the straight line a→b, at its quarter points. */
    const bulge = (a: Vec2, b: Vec2): number => {
      const ga = ground(a);
      const gb = ground(b);
      let most = 0;
      for (const u of QUARTERS) most = Math.max(most, ground(lerp2(a, b, u)) - (ga + (gb - ga) * u));
      return most;
    };
    /** A disc sector of radius hw (a round cap, or a whole disc at a sharp bend). */
    const fan = (centre: Vec2, h: number, from: number, sweep: number, segments: number): void => {
      const rim: Vec2[] = [];
      for (let s = 0; s <= segments; s++) {
        const a = from + (sweep * s) / segments;
        rim.push([centre[0] + Math.cos(a) * hw, centre[1] + Math.sin(a) * hw]);
      }
      let extra = 0;
      if (!line.carried)
        for (let s = 0; s < segments; s++) {
          const third = lerp2(lerp2(centre, rim[s]!, 0.5), rim[s + 1]!, 1 / 3);
          const plane = (ground(centre) + ground(rim[s]!) + ground(rim[s + 1]!)) / 3;
          extra = Math.max(extra, bulge(centre, rim[s]!), bulge(rim[s]!, rim[s + 1]!), ground(third) - plane);
        }
      const c = vertex(centre, h, extra);
      const ids = rim.map((p) => vertex(p, h, extra));
      for (let s = 0; s < segments; s++) tri(c, ids[s]!, ids[s + 1]!);
    };
    /** The vertices of a station across the road, left to right. */
    const station = (l: Vec2, r: Vec2, h: number): number[] => {
      const across = Array.from({ length: cols + 1 }, (_, k) => lerp2(l, r, k / cols));
      let extra = 0;
      if (!line.carried) for (let k = 0; k < cols; k++) extra = Math.max(extra, bulge(across[k]!, across[k + 1]!));
      return across.map((p) => vertex(p, h, extra));
    };

    for (const piece of clipPolyline(line.points, rect)) {
      // 2D points without repeats
      const pts: Vec2[] = [];
      const hs: number[] = [];
      for (let i = 0; i < piece.points.length; i += 3) {
        const p: Vec2 = [piece.points[i]!, piece.points[i + 1]!];
        if (pts.length && len2(sub2(p, pts[pts.length - 1]!)) < 0.01) continue;
        pts.push(p);
        hs.push(piece.points[i + 2]!);
      }
      if (pts.length < 2) continue;
      const m = pts.length - 1;
      const dirs = Array.from({ length: m }, (_, k) => unit(sub2(pts[k + 1]!, pts[k]!)));
      let drawn = 0;
      for (let k = 0; k < m; k++) drawn += len2(sub2(pts[k + 1]!, pts[k]!));
      length.set(line.kind, (length.get(line.kind) ?? 0) + drawn);

      // mitred offsets at the vertices
      const offsets: Vec2[] = pts.map((p, k) => {
        if (k === 0) return scale2(leftNormal(dirs[0]!), hw);
        if (k === m) return scale2(leftNormal(dirs[m - 1]!), hw);
        const n0 = leftNormal(dirs[k - 1]!);
        const n1 = leftNormal(dirs[k]!);
        const sum = add2(n0, n1);
        if (len2(sum) < 1e-6) {
          fan(p, hs[k]!, 0, 2 * Math.PI, capSegments * 2);
          return scale2(n1, hw);
        }
        const mitre = unit(sum);
        const cosHalf = dot2(mitre, n1);
        // a bend of more than 60°: cover the outside of the corner with a disc
        if (cosHalf < Math.cos(Math.PI / 6)) fan(p, hs[k]!, 0, 2 * Math.PI, capSegments * 2);
        return scale2(mitre, hw / Math.max(cosHalf, 0.5));
      });
      const left = pts.map((p, k) => add2(p, offsets[k]!));
      const right = pts.map((p, k) => sub2(p, offsets[k]!));

      let prev = station(left[0]!, right[0]!, hs[0]!);
      for (let k = 0; k < m; k++) {
        const L0 = left[k]!;
        const L1 = left[k + 1]!;
        const R0 = right[k]!;
        const R1 = right[k + 1]!;
        const segLength = Math.max(len2(sub2(L1, L0)), len2(sub2(R1, R0)));
        // does the terrain leave the ribbon between stations t0 and t1 by more than the tolerance?
        const bends = (t0: number, t1: number): boolean => {
          for (let u = 0; u <= 2 * cols; u++) {
            const a = lerp2(lerp2(L0, L1, t0), lerp2(R0, R1, t0), u / (2 * cols));
            const b = lerp2(lerp2(L0, L1, t1), lerp2(R0, R1, t1), u / (2 * cols));
            const ga = ground(a);
            const gb = ground(b);
            for (const s of QUARTERS) if (Math.abs(ground(lerp2(a, b, s)) - (ga + (gb - ga) * s)) > tolerance) return true;
          }
          return false;
        };
        const ts: number[] = [];
        const split = (t0: number, t1: number): void => {
          const l = segLength * (t1 - t0);
          if (!line.carried && (l > maxStep || (l > minStep && bends(t0, t1)))) {
            const tm = (t0 + t1) / 2;
            split(t0, tm);
            split(tm, t1);
          } else ts.push(t1);
        };
        split(0, 1);
        for (const t of ts) {
          const next = station(lerp2(L0, L1, t), lerp2(R0, R1, t), hs[k]! + (hs[k + 1]! - hs[k]!) * t);
          for (let c = 0; c < cols; c++) {
            tri(prev[c]!, prev[c + 1]!, next[c + 1]!);
            tri(prev[c]!, next[c + 1]!, next[c]!);
          }
          if (line.carried) {
            side(prev[0]!, next[0]!, BRIDGE_DECK);
            side(prev[cols]!, next[cols]!, BRIDGE_DECK);
          }
          prev = next;
        }
      }
      // round caps at the line's own ends (not where a chunk edge cut it)
      if (!piece.cutStart) {
        const n0 = leftNormal(dirs[0]!);
        fan(pts[0]!, hs[0]!, Math.atan2(n0[1], n0[0]), Math.PI, capSegments);
      }
      if (!piece.cutEnd) {
        const n1 = leftNormal(dirs[m - 1]!);
        fan(pts[m]!, hs[m]!, Math.atan2(-n1[1], -n1[0]), Math.PI, capSegments);
      }
    }
  }
  return { mesh, length };
}

/**
 * The centrelines of `lines` inside `square`, in the world frame, for the
 * viewer (surface checks, minimap, driving). Coordinates are rounded to
 * centimetres (2D lines get height 0 and are never carried); pieces shorter than 0.5 m are left out. Returns the file and
 * the total length, m.
 */
export function roadCentrelines(lines: readonly RoadLine[], square: Rect, origin: Origin): { file: RoadLinesFile; length: number } {
  const out: RoadCentreline[] = [];
  const r2 = (v: number) => Math.round(v * 100) / 100;
  let total = 0;
  for (const l of lines) {
    for (const piece of clipPolyline(l.points, square)) {
      const points: number[] = [];
      let length = 0;
      let heights = true;
      for (let i = 0; i < piece.points.length; i += 3) {
        const [x, y, z] = toWorld(origin, piece.points[i]!, piece.points[i + 1]!, piece.points[i + 2]!);
        if (i > 0) length += Math.hypot(piece.points[i]! - piece.points[i - 3]!, piece.points[i + 1]! - piece.points[i - 2]!);
        if (!Number.isFinite(y)) heights = false;
        points.push(r2(x), Number.isFinite(y) ? r2(y) : 0, r2(z));
      }
      if (length < 0.5) continue;
      total += length;
      // a carried line without heights cannot give its deck: it is treated as lying on the terrain
      out.push({ kind: l.kind, surface: l.surface, width: l.width, carried: l.carried && heights, points });
    }
  }
  return { file: { format: ROAD_LINES_FORMAT, version: 1, lines: out }, length: total };
}
