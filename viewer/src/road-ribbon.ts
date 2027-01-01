import { BufferGeometry, Float32BufferAttribute, type Mesh } from 'three';
import { ROAD_LANES_CODE, ROAD_SHOULDERS, ROAD_STYLE_CODES, ROAD_TUNNEL_CODE } from '../../tools/map/types.ts';
import { NAV_CLASSES, NAV_FLAG } from '../../tools/map/world/nav-format.ts';
import type { NavGraph } from './route.ts';
import { wholeIndex } from './road-material.ts';
import type { Span } from './road-design.ts';

interface Point {
  x: number;
  z: number;
}
interface Group {
  spans: Span[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** A station of a ribbon: the point at a lateral coordinate (left positive), and half its width. */
interface Station {
  at: (u: number) => Point;
  half: number;
}

/** Graph lines have been simplified by 1 m and rounded to decimetres. Never use
 * a nearest vertex or a triangle centroid (both can be on another carriageway).
 * Require both stations and the direction of their chord to agree uniquely. */
const tolerance = 1.12;
/** The graph line of a separated carriageway runs this far inside its left edge (tools/map/road-shift.ts), m. */
const INNER_EDGE = 0.5;
/** The drawn width of an expressway's carriageway (`ROAD_WIDTHS` in tools/map/roads.ts), m. */
const EXPRESSWAY_WIDTH = 9;
/** So many triangles more of one kind say how a tile was built. */
const ENOUGH = 60;

/** A stretch of a graph edge under a ribbon. */
interface Hit {
  edge: number;
  a: number;
  b: number;
}
/**
 * What a ribbon may lie on: `middle`, a line under its middle, or `edge`, the line of a divided street or a ramp at its
 * left edge. Only one of them, except where two such roads run side by side half a width apart: what the build did with
 * the others of the tile says which (`isMoved`).
 */
interface Match {
  middle?: Hit | undefined;
  edge?: Hit | undefined;
}

/**
 * The graph edge under a ribbon between two stations. A motorway's or an
 * expressway's carriageway lies to the right of its line, and that of a
 * divided street or a ramp too, with its left edge on the line
 * (tools/map/street-shift.ts); where it comes back to the line before another
 * road, and in packages built before they were moved, less far or not at all.
 * `along`: the ribbon's sense from a to b (1 in the line's direction).
 */
function match(g: NavGraph, a: Station, b: Station, tunnel: boolean, style: number, along: number): Match {
  const motorway = isMotorway(style);
  const carriageway = (edge: number, name: 'motorway' | 'expressway'): boolean => NAV_CLASSES[g.cls[edge]!] === name && !!(g.flags[edge]! & NAV_FLAG.oneway);
  const inner = a.half - INNER_EDGE;
  let several = false;
  const find = (u: number, radius: number, fits: (edge: number, delta: number) => boolean, beside = false): Hit | undefined => {
    const [pa, pb] = [a.at(u), b.at(u)];
    const len = Math.hypot(pb.x - pa.x, pb.z - pa.z);
    if (!len) return;
    // how far to the left of the station's middle a point of a line lies
    const left = (s: Station, p: Point): number => {
      const [o, l] = [s.at(0), s.at(1)];
      return (p.x - o.x) * (l.x - o.x) + (p.z - o.z) * (l.z - o.z);
    };
    const ends = g.projections(pb.x, pb.z, radius);
    const candidates = [];
    for (const p of g.projections(pa.x, pa.z, radius)) {
      const q = ends.find((s) => s.edge === p.edge);
      if (!q || Boolean(g.flags[p.edge]! & NAV_FLAG.tunnel) !== tunnel) continue;
      const delta = q.along - p.along;
      if (!fits(p.edge, delta) || Math.abs(delta) < 0.8 * len || Math.abs(delta) > 1.2 * len) continue;
      if (beside) {
        const [ua, ub] = [left(a, p), left(b, q)];
        if (Math.min(ua, ub) < -tolerance || Math.max(ua, ub) > radius || Math.abs(ua - ub) > tolerance) continue;
      } else {
        const [x, z] = g.pointAt(p.edge, (p.along + q.along) / 2);
        if (Math.hypot(x - (pa.x + pb.x) / 2, z - (pa.z + pb.z) / 2) > tolerance) continue;
      }
      candidates.push({ edge: p.edge, a: p.along, b: q.along });
    }
    // (several: none is taken, nor another place tried)
    if (candidates.length > 1) several = true;
    return candidates.length === 1 ? candidates[0] : undefined;
  };
  const own = (edge: number, delta: number): boolean => carriageway(edge, motorway ? 'motorway' : 'expressway') && delta * along > 0;
  const middle = (ramps: boolean) => find(0, tolerance, (edge) => !carriageway(edge, 'motorway') && (ramps || NAV_CLASSES[g.cls[edge]!] !== 'ramp'));
  if (motorway) return { middle: find(inner, tolerance, own) ?? find(0, inner + tolerance, own, true) };
  const wide = isDivided(style, a.half);
  const street = (edge: number, delta: number): boolean => isStreetCarriageway(g, edge) && delta * along > 0;
  // the line in the ribbon's middle first: a wide one-way road looks like a carriageway, and its neighbour may be one (ramps are narrower: one there only crosses)
  const under = middle(!wide);
  if (several && !wide) return {};
  if (under && !street(under.edge, under.b - under.a)) return { middle: under };
  const beside = under || !wide ? undefined : find(inner, tolerance, own);
  if (beside) return { middle: beside };
  const edge = find(a.half, tolerance, street);
  if (under || edge) return { middle: under, edge };
  return { middle: (wide ? find(0, inner + tolerance, own, true) : undefined) ?? find(0, a.half + tolerance, street, true) };
}

/** Whether an edge is one carriageway of a divided street or a ramp, whose line is its left edge: not a motorway's or an expressway's, and no roundabout. */
const isStreetCarriageway = (g: NavGraph, edge: number): boolean => {
  const cls = NAV_CLASSES[g.cls[edge]!];
  return (g.flags[edge]! & (NAV_FLAG.oneway | NAV_FLAG.roundabout)) === NAV_FLAG.oneway && cls !== 'motorway' && cls !== 'expressway';
};

// Clip at graph distances in the original triangles, interpolating position,
// normal and both road coordinates. No re-triangulation across a banked quad.
interface Vertex {
  values: number[];
  d: number;
}
function clip(poly: Vertex[], cut: number, side: number) {
  const out: Vertex[] = [];
  let a = poly.at(-1)!;
  for (const b of poly) {
    if ((a.d - cut) * (b.d - cut) < 0) {
      const t = (cut - a.d) / (b.d - a.d);
      out.push({ values: a.values.map((v, i) => v + (b.values[i]! - v) * t), d: cut });
    }
    if ((b.d - cut) * side >= 0) out.push(b);
    a = b;
  }
  return out;
}

const styleOf = (code: number): number => Math.floor((code % ROAD_TUNNEL_CODE) / 4);
/** A strip over a ribbon's edge where roads merge: it takes the road's surface, but no markings. */
const isOpening = (style: number): boolean => style === ROAD_STYLE_CODES.opening || style === ROAD_STYLE_CODES['opening-motorway'];
const isMotorway = (style: number): boolean => style === ROAD_STYLE_CODES.motorway || style === ROAD_STYLE_CODES['opening-motorway'];
/** Whether a ribbon may be a carriageway beside its line: a motorway's, or by its lines and width an expressway's (the mesh holds the width as a Float32). */
const isDivided = (style: number, half: number): boolean => isMotorway(style) || (half > EXPRESSWAY_WIDTH / 2 - 1e-3 && (style === ROAD_STYLE_CODES['lanes-edges'] || style === ROAD_STYLE_CODES.edges || style === ROAD_STYLE_CODES.opening));

export class RibbonDesign {
  readonly groups = new Map<number, Group>();
  readonly graph: NavGraph;
  narrow = false;
  skipped = false;
  constructor(graph: NavGraph, spans: Span[]) {
    this.graph = graph;
    for (const s of spans) {
      let group = this.groups.get(s.edge);
      if (!group) {
        const pts: number[] = [];
        graph.slice(s.edge, 0, graph.planLength[s.edge]!, pts);
        group = { spans: [], minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        for (let i = 0; i < pts.length; i += 3) {
          group.minX = Math.min(group.minX, pts[i]! - tolerance);
          group.maxX = Math.max(group.maxX, pts[i]! + tolerance);
          group.minZ = Math.min(group.minZ, pts[i + 1]! - tolerance);
          group.maxZ = Math.max(group.maxZ, pts[i + 1]! + tolerance);
        }
        this.groups.set(s.edge, group);
      }
      group.spans.push(s);
    }
  }

  bind(source: BufferGeometry): BufferGeometry | undefined {
    const index = wholeIndex(source),
      pos = source.getAttribute('position'),
      uv = source.getAttribute('uv'),
      style = source.getAttribute('uv1'),
      normal = source.getAttribute('normal');
    if (!index || !uv || !style || !normal) {
      this.skipped = true;
      return;
    }
    if (!source.boundingBox) source.computeBoundingBox();
    const { min, max } = source.boundingBox!;
    const local = [...this.groups.values()].filter((g) => g.maxX >= min.x && g.minX <= max.x && g.maxZ >= min.z && g.minZ <= max.z);
    if (!local.length) return;
    // the line of a carriageway lies up to half a width beside its middle
    const near = (s: Station) => {
      const { x, z } = s.at(0);
      return local.some((g) => x >= g.minX - s.half && x <= g.maxX + s.half && z >= g.minZ - s.half && z <= g.maxZ + s.half);
    };
    // road-mesh.ts emits left then right at each station, including chunk cuts.
    const stations = new Map<number, Station>();
    for (let i = 0; i + 1 < pos.count; i++) {
      const code = style.getY(i);
      const [u, u1] = [uv.getX(i), uv.getX(i + 1)];
      const opening = isOpening(styleOf(code));
      if (code !== style.getY(i + 1) || uv.getY(i) !== uv.getY(i + 1) || stations.has(i)) continue;
      if (opening ? u <= u1 : u <= 0 || u !== -u1 || styleOf(code) >= ROAD_STYLE_CODES.junction) continue;
      const half = opening ? style.getX(i) - 1 - ROAD_SHOULDERS.paved : style.getX(i);
      // the point of the station at a lateral coordinate, from its two vertices (mitred)
      const at = (v: number): Point => {
        const t = (v - u1) / (u - u1);
        return { x: pos.getX(i + 1) + t * (pos.getX(i) - pos.getX(i + 1)), z: pos.getZ(i + 1) + t * (pos.getZ(i) - pos.getZ(i + 1)) };
      };
      const station = { at, half };
      stations.set(i, station);
      stations.set(i + 1, station);
    }
    // the two stations of a triangle; `only`: when they are near an edit
    const ribbonAt = (j: number, only: boolean) => {
      const ids = [index.getX(j), index.getX(j + 1), index.getX(j + 2)];
      const a = stations.get(ids[0]!);
      if (!a || (only && !near(a))) return undefined;
      const other = ids.find((i) => stations.get(i) !== a) ?? -1;
      const b = stations.get(other);
      if (!b || (only && !near(b)) || ids.some((i) => stations.get(i) !== a && stations.get(i) !== b)) return undefined;
      const code = style.getY(ids[0]!);
      return { ids, a, b, code, found: match(this.graph, a, b, code % ROAD_LANES_CODE >= ROAD_TUNNEL_CODE, styleOf(code), Math.sign(uv.getY(other) - uv.getY(ids[0]!))) };
    };
    let moved: boolean | undefined;
    /** Whether the build of this tile drew divided streets and ramps beside their lines: what most of the ribbons say that have a line at one of the two places only. */
    const isMoved = (): boolean => {
      let more = 0;
      for (let j = 0; j < index.count && Math.abs(more) < ENOUGH; j += 3) {
        const { middle, edge } = ribbonAt(j, false)?.found ?? {};
        if (edge && !middle) more++;
        else if (middle && !edge && isStreetCarriageway(this.graph, middle.edge)) more--;
      }
      return more > 0;
    };
    const changed = new Map<number, { poly: Vertex[]; spans: Span[] }>();
    for (let j = 0; j < index.count; j += 3) {
      const piece = ribbonAt(j, true);
      if (!piece) continue;
      const { ids, a, b, code, found } = piece;
      const hit = found.middle && found.edge ? ((moved ??= isMoved()) ? found.edge : found.middle) : (found.middle ?? found.edge);
      if (!hit) {
        // A bounding box may contain unrelated roads or a sub-millimetre
        // terminal sliver. Only report uncertainty near an actual edit.
        const divided = isDivided(styleOf(code), a.half) ? [a.half - INNER_EDGE] : [];
        const near = (u: number) => {
          const [p, q] = [a.at(u), b.at(u)];
          return this.graph.projections((p.x + q.x) / 2, (p.z + q.z) / 2, tolerance);
        };
        const nearby = isMotorway(styleOf(code)) ? divided.flatMap(near) : [...[0, ...divided].flatMap(near), ...near(a.half).filter((p) => isStreetCarriageway(this.graph, p.edge))];
        if (nearby.some((p) => this.groups.get(p.edge)?.spans.some((s) => s.lo <= p.along && p.along <= s.hi))) this.skipped = true;
        continue;
      }
      const spans = this.groups.get(hit.edge)?.spans.filter((s) => s.hi > Math.min(hit.a, hit.b) && s.lo < Math.max(hit.a, hit.b));
      if (!spans?.length) continue;
      const hw = style.getX(ids[0]!);
      const opening = isOpening(styleOf(code));
      if (!opening && spans.some((s) => s.paint && hw * 2 < (s.paint === 6 ? 9 : s.paint === 5 ? 6 : s.paint === 4 ? 3 : 5))) this.narrow = true;
      const poly = ids.map((i) => ({
        d: stations.get(i) === a ? hit.a : hit.b,
        values: [pos.getX(i), pos.getY(i), pos.getZ(i), normal.getX(i), normal.getY(i), normal.getZ(i), uv.getX(i), uv.getY(i), hw, style.getY(i)],
      }));
      changed.set(j, { poly, spans: opening ? spans.map((s) => ({ ...s, paint: 0 })) : spans });
    }
    if (!changed.size) return;
    const positions: number[] = [],
      normals: number[] = [],
      coords: number[] = [],
      styles: number[] = [],
      indices: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      coords.push(uv.getX(i), uv.getY(i));
      styles.push(style.getX(i), style.getY(i), 0, 0);
    }
    for (let j = 0; j < index.count; j += 3) {
      const change = changed.get(j);
      if (!change) {
        indices.push(index.getX(j), index.getX(j + 1), index.getX(j + 2));
        continue;
      }
      const { poly, spans } = change;
      const ds = poly.map((v) => v.d);
      const lo = Math.min(...ds),
        hi = Math.max(...ds);
      const cuts = [...new Set([lo, hi, ...spans.flatMap((s) => [Math.max(lo, s.lo), Math.min(hi, s.hi)])])].sort((x, y) => x - y);
      for (let k = 1; k < cuts.length; k++) {
        const l = cuts[k - 1]!,
          r = cuts[k]!;
        const s = spans.find((p) => p.lo <= l && p.hi >= r);
        const part = clip(clip(poly, l, 1), r, -1);
        const start = positions.length / 3;
        for (const { values: v, d } of part) {
          positions.push(...v.slice(0, 3));
          normals.push(...v.slice(3, 6));
          coords.push(v[6]!, v[7]!);
          styles.push(v[8]!, v[9]!, s ? 1 + s.surface + 8 * s.paint : 0, s ? s.offset + s.sign * d : 0);
        }
        for (let i = 2; i < part.length; i++) indices.push(start, start + i - 1, start + i);
      }
    }
    const out = new BufferGeometry();
    out.setIndex(indices);
    out.setAttribute('position', new Float32BufferAttribute(positions, 3));
    out.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    out.setAttribute('vtRoadUv', new Float32BufferAttribute(coords, 2));
    out.setAttribute('vtRoadStyle', new Float32BufferAttribute(styles, 4));
    return out;
  }
}

const originals = new WeakMap<Mesh, BufferGeometry>();
export function updateRibbon(mesh: Mesh, design?: RibbonDesign) {
  const original = originals.get(mesh) ?? mesh.geometry;
  const next = design?.bind(original);
  if (mesh.geometry !== original) mesh.geometry.dispose();
  else if (next) original.dispose(); // free GPU buffers, keep CPU data for reset
  if (next) originals.set(mesh, original);
  mesh.geometry = next ?? original;
  return !!next;
}
