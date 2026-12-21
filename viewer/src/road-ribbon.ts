import { BufferGeometry, Float32BufferAttribute, type Mesh } from 'three';
import { ROAD_SHOULDERS, ROAD_STYLE_CODES, ROAD_TUNNEL_CODE } from '../../tools/map/types.ts';
import { NAV_CLASSES, NAV_FLAG } from '../../tools/map/world/nav-format.ts';
import type { NavGraph } from './route.ts';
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

/** Graph lines have been simplified by 1 m and rounded to decimetres. Never use
 * a nearest vertex or a triangle centroid (both can be on another carriageway).
 * Require both stations and the direction of their chord to agree uniquely. */
const tolerance = 1.12;
function match(g: NavGraph, a: Point, b: Point, tunnel: boolean, motorwayDirection: number) {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (!len) return;
  const ends = g.projections(b.x, b.z, tolerance);
  const candidates = [];
  for (const p of g.projections(a.x, a.z, tolerance)) {
    const q = ends.find((s) => s.edge === p.edge);
    if (!q || Boolean(g.flags[p.edge]! & NAV_FLAG.tunnel) !== tunnel) continue;
    const delta = q.along - p.along;
    const motorway = NAV_CLASSES[g.cls[p.edge]!] === 'motorway' && !!(g.flags[p.edge]! & NAV_FLAG.oneway);
    if (motorwayDirection ? !motorway || delta * motorwayDirection <= 0 : motorway) continue;
    if (Math.abs(delta) < 0.8 * len || Math.abs(delta) > 1.2 * len) continue;
    const [x, z] = g.pointAt(p.edge, (p.along + q.along) / 2);
    if (Math.hypot(x - (a.x + b.x) / 2, z - (a.z + b.z) / 2) > tolerance) continue;
    candidates.push({ edge: p.edge, a: p.along, b: q.along });
  }
  return candidates.length === 1 ? candidates[0] : undefined;
}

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
    const index = source.index,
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
    const near = ({ x, z }: Point) => local.some((g) => x >= g.minX && x <= g.maxX && z >= g.minZ && z <= g.maxZ);
    // road-mesh.ts emits left then right at each station, including chunk cuts.
    const centres = new Map<number, Point>();
    for (let i = 0; i + 1 < pos.count; i++) {
      const code = style.getY(i);
      const [u, u1] = [uv.getX(i), uv.getX(i + 1)];
      const opening = isOpening(styleOf(code));
      if (code !== style.getY(i + 1) || uv.getY(i) !== uv.getY(i + 1) || centres.has(i)) continue;
      if (opening ? u <= u1 : u <= 0 || u !== -u1 || styleOf(code) >= ROAD_STYLE_CODES.junction) continue;
      // Divided motorway graph lines run near the inner edge. Reverse the package
      // builder's shift to the right using the mitred left vector of this station.
      const half = opening ? style.getX(i) - 1 - ROAD_SHOULDERS.paved : style.getX(i);
      const line = isMotorway(styleOf(code)) ? half - 0.5 : 0;
      // the point of the station at that lateral offset, from its two vertices
      const t = (line - u1) / (u - u1);
      const centre = { x: pos.getX(i + 1) + t * (pos.getX(i) - pos.getX(i + 1)), z: pos.getZ(i + 1) + t * (pos.getZ(i) - pos.getZ(i + 1)) };
      centres.set(i, centre);
      centres.set(i + 1, centre);
    }
    const changed = new Map<number, { poly: Vertex[]; spans: Span[] }>();
    for (let j = 0; j < index.count; j += 3) {
      const ids = [index.getX(j), index.getX(j + 1), index.getX(j + 2)];
      const a = centres.get(ids[0]!);
      if (!a || !near(a)) continue;
      const other = ids.find((i) => centres.get(i) !== a) ?? -1;
      const b = centres.get(other);
      if (!b || !near(b) || ids.some((i) => centres.get(i) !== a && centres.get(i) !== b)) continue;
      const code = style.getY(ids[0]!);
      const motorway = isMotorway(styleOf(code));
      const hit = match(this.graph, a, b, code >= ROAD_TUNNEL_CODE, motorway ? Math.sign(uv.getY(other) - uv.getY(ids[0]!)) : 0);
      if (!hit) {
        // A bounding box may contain unrelated roads or a sub-millimetre
        // terminal sliver. Only report uncertainty near an actual edit.
        const nearby = this.graph.projections((a.x + b.x) / 2, (a.z + b.z) / 2, tolerance);
        if (nearby.some((p) => this.groups.get(p.edge)?.spans.some((s) => s.lo <= p.along && p.along <= s.hi))) this.skipped = true;
        continue;
      }
      const spans = this.groups.get(hit.edge)?.spans.filter((s) => s.hi > Math.min(hit.a, hit.b) && s.lo < Math.max(hit.a, hit.b));
      if (!spans?.length) continue;
      const hw = style.getX(ids[0]!);
      const opening = isOpening(styleOf(code));
      if (!opening && spans.some((s) => s.paint && hw * 2 < (s.paint === 6 ? 9 : s.paint === 5 ? 6 : s.paint === 4 ? 3 : 5))) this.narrow = true;
      const poly = ids.map((i) => ({
        d: centres.get(i) === a ? hit.a : hit.b,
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
