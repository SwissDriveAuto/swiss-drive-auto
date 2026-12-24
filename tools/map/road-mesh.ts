/**
 * The road meshes of a chunk and the centreline file, from the road network
 * (road-network.ts).
 *
 * One mesh per chunk (one draw call): ribbons along the lines, round caps at
 * dead ends, one patch per junction, bridge deck sides. Every vertex carries
 * texture coordinates that run along the road (u across in metres from the
 * centreline, v along in metres from the line's start, continuous across
 * chunk edges), the road's half width and a style code (surface and
 * markings, see `ROAD_STYLE_CODES`), and a plain colour by surface for
 * clients without the road shader. Heights come from the driving profile, so
 * the drawn road and the car's road are the same surface (plus the lift).
 *
 * The triangles are ordered for drawing without depth writes (the viewer's
 * soft edges blend): tracks and paths first, then paved roads from narrow to
 * wide, then the junction patches, then bridges.
 */
import type { Rect } from '../lib/geometry.ts';
import { srgbToLinear } from '../house/gltf.ts';
import { Mesh } from '../house/mesh.ts';
import { wideningAt } from './lane-tapers.ts';
import { BRIDGE_DECK, pointAt, profileAt, projectOnLine, stationAt, surfaceAt, type NetLine, type NetNode, type P2, type RoadNetwork } from './road-network.ts';
import { lanesCode } from './road-lanes.ts';
import { SURFACE_COLOURS } from './roads.ts';
import { toWorld, type Origin } from './terrain.ts';
import { flareAt, flareStations, mostFlare } from './tunnel-lanes.ts';
import { ROAD_LANES_CODE, ROAD_LINES_FORMAT, ROAD_STYLE_CODES, ROAD_SURFACE_CODES, ROAD_TUNNEL_CODE, type RoadCentreline, type RoadJunction, type RoadLinesFile, type RoadSurface } from './types.ts';

export interface RoadMeshOptions {
  /** Height of the drawn road above the driving surface, m. */
  lift?: number;
  /** Segments of a round cap (half circle). */
  capSegments?: number;
}

export interface RoadMeshResult {
  mesh: Mesh;
  /** Length of centreline in the chunk per road class, m (2D). */
  length: Map<string, number>;
}


/** The place of gores, and of the ramps beside them, among the roads: after the widest one. */
const GORE_ON_TOP = 95;
const RAMP_ON_TOP = 96;

/** Two bridge decks within this height of each other where they overlap are side by side on one structure, m. */
const SIDE_BY_SIDE = 1.5;

const hexColour = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
};

const styleCode = (style: keyof typeof ROAD_STYLE_CODES, surface: RoadSurface): number => ROAD_STYLE_CODES[style] * 4 + ROAD_SURFACE_CODES[surface];

/** The stretches [s0, s1] of the line's centreline inside `rect` (Liang–Barsky per segment, consecutive pieces merged). */
export function insideIntervals(line: NetLine, rect: Rect): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < line.pts.length; i++) {
    const [x0, y0] = line.pts[i]!;
    const dx = line.pts[i + 1]![0] - x0;
    const dy = line.pts[i + 1]![1] - y0;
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
    if (!inside || t0 >= t1) continue;
    const l = line.cum[i + 1]! - line.cum[i]!;
    const s0 = t0 === 0 ? line.cum[i]! : line.cum[i]! + t0 * l;
    const s1 = t1 === 1 ? line.cum[i + 1]! : line.cum[i]! + t1 * l;
    const last = out[out.length - 1];
    if (last && last[1] === s0) last[1] = s1;
    else out.push([s0, s1]);
  }
  return out;
}

/** Height error allowed where a quad between two stations twists with a changing cross-fall, m. */
const TWIST_TOLERANCE = 0.01;

/**
 * Stations of a ribbon from s0 to s1: both ends, the line's vertices and the
 * profile's knots in between, and more where the cross-fall changes so much
 * that the two triangles of a quad would leave the road's surface by more
 * than TWIST_TOLERANCE.
 */
function stations(line: NetLine, s0: number, s1: number): number[] {
  const out = [s0];
  const inner = [...line.cum, ...line.profile.s, ...flareStations(line)].filter((s) => s > s0 + 1e-6 && s < s1 - 1e-6).sort((a, b) => a - b);
  for (const s of inner) if (s - out[out.length - 1]! > 1e-3) out.push(s);
  if (s1 - out[out.length - 1]! > 1e-6) out.push(s1);
  else out[out.length - 1] = s1;
  const fine = [out[0]!];
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1]!;
    const b = out[i]!;
    const twist = (Math.abs(profileAt(line.profile, b).b - profileAt(line.profile, a).b) * line.ext) / 2;
    const k = Math.min(64, Math.ceil(twist / TWIST_TOLERANCE));
    for (let j = 1; j < k; j++) fine.push(a + ((b - a) * j) / k);
    fine.push(b);
  }
  return fine;
}

/** Length of the pieces in which a deck side is left out along another road, m. */
const SIDE_STEP = 0.5;

/** The stretches [t0, t1] (shares of the way from p0 to p1) where `open` holds, looked at every SIDE_STEP. */
function openRuns(p0: P2, p1: P2, open: (t: number, p: P2) => boolean): [number, number][] {
  const n = Math.max(1, Math.ceil(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / SIDE_STEP));
  const out: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    const t = (k + 0.5) / n;
    if (!open(t, [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t])) continue;
    const last = out[out.length - 1];
    if (last && last[1] === k / n) last[1] = (k + 1) / n;
    else out.push([k / n, (k + 1) / n]);
  }
  return out;
}

/** A corner of a drawn triangle in plan, with the road's height there. */
type Corner = readonly [e: number, n: number, h: number];

/** A piece of road as drawn (a line's ribbon with its caps, or a junction patch), to tell whether a deck side stands on it. */
interface DrawnSurface {
  box: Rect;
  /** On a bridge. */
  carried: boolean;
  triangles: (readonly [Corner, Corner, Corner])[];
  /** The outer edges of a patch (not where its arms go on): it counts only from EDGE_INSET inside them. A ribbon's triangles are that much narrower instead. */
  edges: [P2, P2][];
}

/** A surface counts only from this far inside its edge, so a deck side along the edge of another road stays, m. */
const EDGE_INSET = 0.05;

/** The height of a drawn triangle at p, or undefined when p is outside it (its edges belong to it) or it has no area. */
function heightIn(p: P2, [a, b, c]: readonly [Corner, Corner, Corner]): number | undefined {
  const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(d) < 1e-9) return undefined;
  const wa = ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / d;
  const wb = ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / d;
  const wc = 1 - wa - wb;
  return Math.min(wa, wb, wc) >= -1e-9 ? wa * a[2] + wb * b[2] + wc * c[2] : undefined;
}

const distanceToSegment = (p: P2, [a, b]: readonly [P2, P2]): number => {
  const [x, y] = [b[0] - a[0], b[1] - a[1]];
  const l2 = x * x + y * y;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y);
};

const boxOf = (points: readonly (readonly [number, number, ...number[]])[], pad = 0): Rect => {
  const r = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
  for (const [e, n] of points) {
    r.minE = Math.min(r.minE, e - pad);
    r.maxE = Math.max(r.maxE, e + pad);
    r.minN = Math.min(r.minN, n - pad);
    r.maxN = Math.max(r.maxN, n + pad);
  }
  return r;
};
const overlap = (a: Rect, b: Rect): boolean => a.minE <= b.maxE && a.maxE >= b.minE && a.minN <= b.maxN && a.maxN >= b.minN;

/** The rim of a line's round cap at an end, from its left edge round to its right one (seen going out): plan offsets from the end and the lateral coordinate on the line. */
function capRim(line: NetLine, atStart: boolean, radius: number, segments: number): { o: P2; u: number }[] {
  const n = stationAt(line, atStart ? 0 : line.length).off;
  const nu = Math.hypot(n[0], n[1]);
  const left: P2 = [n[0] / nu, n[1] / nu];
  const from = atStart ? Math.atan2(left[1], left[0]) : Math.atan2(-left[1], -left[0]);
  return Array.from({ length: segments + 1 }, (_, j) => {
    const ang = from + (Math.PI * j) / segments;
    const o: P2 = [Math.cos(ang) * radius, Math.sin(ang) * radius];
    return { o, u: o[0] * left[0] + o[1] * left[1] };
  });
}

/** The ribbon of a line between its trims, mitred as it is drawn, and its caps. */
function ribbonSurface(net: RoadNetwork, line: NetLine, capSegments: number): DrawnSurface {
  const half = line.ext - EDGE_INSET;
  const triangles: DrawnSurface['triangles'] = [];
  let prev: [Corner, Corner] | undefined;
  const [from, to] = [line.trim[0], line.length - line.trim[1]];
  for (const s of to - from < 0.01 ? [] : stations(line, from, to)) {
    const { c, off } = stationAt(line, s);
    const wide = half + flareAt(line, s);
    const corner = (u: number): Corner => [c[0] + off[0] * u, c[1] + off[1] * u, surfaceAt(line, s, u)];
    const next: [Corner, Corner] = [corner(wide), corner(-wide)];
    if (prev) triangles.push([prev[0], prev[1], next[1]], [prev[0], next[1], next[0]]);
    prev = next;
  }
  for (const atStart of [true, false]) {
    if (net.nodes[line.nodes[atStart ? 0 : 1]]?.kind !== 'end') continue;
    const s = atStart ? 0 : line.length;
    const c = pointAt(line, s);
    const rim = capRim(line, atStart, half, capSegments).map(({ o, u }): Corner => [c[0] + o[0], c[1] + o[1], surfaceAt(line, s, u)]);
    for (let j = 0; j < capSegments; j++) triangles.push([[c[0], c[1], surfaceAt(line, s, 0)], rim[j]!, rim[j + 1]!]);
  }
  return { box: boxOf(triangles.flat()), carried: line.carried, triangles, edges: [] };
}

/** A junction inside a tunnel: all its lines in the shard are tunnel lines. */
const tunnelJunction = (net: RoadNetwork, node: NetNode): boolean => {
  const known = node.ends.filter((e) => e.line >= 0);
  return known.length > 0 && known.every((e) => net.lines[e.line]?.tunnel);
};

function patchSurface(net: RoadNetwork, node: NetNode, ring: NonNullable<NetNode['patch']>): DrawnSurface {
  const next = (k: number) => ring[(k + 1) % ring.length]!;
  const triangles = ring.map((q, k): [Corner, Corner, Corner] => [[...node.p, node.h], [...q.p, q.h], [...next(k).p, next(k).h]]);
  // an arm goes on across the two edges at its centre point (u = 0)
  const edges = ring.flatMap((q, k): [P2, P2][] => (q.u === 0 || next(k).u === 0 ? [] : [[q.p, next(k).p]]));
  return { box: boxOf(triangles.flat()), carried: node.kind === 'gore' ? !!node.bridge : node.ends.some((e) => net.lines[e.line]?.carried), triangles, edges };
}

/** Per bridge line (by its index), the drawn surfaces of the other roads around it, tunnels apart. */
function drawnSurfaces(net: RoadNetwork, capSegments: number): (self: number) => DrawnSurface[] {
  const boxes = net.lines.map((l) => boxOf(l.pts, 2 * (l.ext + mostFlare(l))));
  const ribbons = new Map<number, DrawnSurface>();
  let patches: DrawnSurface[] | undefined;
  return (self) => {
    patches ??= net.nodes.flatMap((node) => (node.patch && !tunnelJunction(net, node) ? [patchSurface(net, node, node.patch)] : []));
    const near = patches.filter((o) => overlap(o.box, boxes[self]!));
    net.lines.forEach((line, i) => {
      if (i === self || line.tunnel || !overlap(boxes[i]!, boxes[self]!)) return;
      let o = ribbons.get(i);
      if (!o) ribbons.set(i, (o = ribbonSurface(net, line, capSegments)));
      near.push(o);
    });
    return near;
  };
}

/** Whether a deck side at p, with its top at height h, would stand inside another deck at about that height or on a road on the ground: it would close that road off. */
function standsOn(o: DrawnSurface, p: P2, h: number): boolean {
  if (p[0] < o.box.minE || p[0] > o.box.maxE || p[1] < o.box.minN || p[1] > o.box.maxN) return false;
  if (o.edges.some((e) => distanceToSegment(p, e) < EDGE_INSET)) return false;
  return o.triangles.some((t) => {
    const at = heightIn(p, t);
    return at !== undefined && at - h < SIDE_BY_SIDE && at - h > -(o.carried ? SIDE_BY_SIDE : BRIDGE_DECK);
  });
}

/** Half-open, so a cap or patch on a chunk edge belongs to one chunk only. */
const inRect = (p: P2, r: Rect): boolean => p[0] >= r.minE && p[0] < r.maxE && p[1] > r.minN && p[1] <= r.maxN;

/** The road mesh of the chunk `rect`, world frame. */
export function roadMesh(net: RoadNetwork, rect: Rect, origin: Origin, opts: RoadMeshOptions = {}): RoadMeshResult {
  const lift = opts.lift ?? 0.03;
  const capSegments = opts.capSegments ?? 6;
  const mesh = new Mesh();
  const length = new Map<string, number>();
  const layers = new Map<number, number[]>();
  let layer: number[] = [];
  const useLayer = (category: number, width: number): void => {
    const key = category * 1000 + Math.round(width * 10);
    layer = layers.get(key) ?? [];
    layers.set(key, layer);
  };
  const vertex = (p: P2, h: number, u: number, v: number, hw: number, code: number, colour: readonly number[]): number => {
    mesh.positions.push(...toWorld(origin, p[0], p[1], h + lift));
    mesh.uvs.push(u, v);
    mesh.uvs2.push(hw, code);
    mesh.colors.push(colour[0]!, colour[1]!, colour[2]!);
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
    if (ny > 0) layer.push(a, b, c);
    else layer.push(a, c, b);
  };

  const surfaces = drawnSurfaces(net, capSegments);

  for (const [index, line] of net.lines.entries()) {
    const beside = line.carried ? surfaces(index) : [];
    const colour = hexColour(SURFACE_COLOURS[line.surface]);
    // inside a tunnel the viewer lights the road like the tube
    const inTunnel = line.tunnel ? ROAD_TUNNEL_CODE : 0;
    const code = styleCode(line.markings, line.surface) + inTunnel + ROAD_LANES_CODE * lanesCode(line.markings, line.lanes, line.slip);
    const capCode = styleCode('junction', line.surface) + inTunnel;
    const openCode = styleCode(line.markings === 'motorway' ? 'opening-motorway' : 'opening', line.surface) + inTunnel;
    const sideCode = styleCode('deck-side', line.surface);
    const sideColour = colour.map((c) => c * 0.6);
    // a ramp beside its gore lies on its carriageway, and one of its edge lines is the border of the gore: drawn after both
    useLayer(line.carried ? 3 : line.surface === 'paved' ? 1 : 0, line.gore ? RAMP_ON_TOP : line.width);
    const from = line.trim[0];
    const to = line.length - line.trim[1];
    for (const [a, b] of insideIntervals(line, rect)) {
      length.set(line.kind, (length.get(line.kind) ?? 0) + (b - a));
      const s0 = Math.max(a, from);
      const s1 = Math.min(b, to);
      if (s1 - s0 < 0.01) continue;
      let prev: [number, number] | undefined;
      let prevTop: [P2, P2, number, number, number] | undefined;
      for (const s of stations(line, s0, s1)) {
        const st = stationAt(line, s);
        const { h, b: bank } = profileAt(line.profile, s);
        // wider towards a tunnel
        const flare = flareAt(line, s);
        const hw = line.hw + flare;
        const ext = line.ext + flare;
        // (a ramp beside its gore has no verge there)
        const [left, right] = [line.gore === 1 ? hw : ext, line.gore === -1 ? hw : ext];
        const l = [st.c[0] + st.off[0] * left, st.c[1] + st.off[1] * left] as P2;
        const r = [st.c[0] - st.off[0] * right, st.c[1] - st.off[1] * right] as P2;
        const hl = h + bank * left;
        const hr = h - bank * right;
        const next: [number, number] = [vertex(l, hl, left, s, hw, code, colour), vertex(r, hr, -right, s, hw, code, colour)];
        if (prev) {
          tri(prev[0], prev[1], next[1]);
          tri(prev[0], next[1], next[0]);
        }
        if (line.carried && prevTop) {
          // vertical deck sides below both edges, with their own vertices
          const [pl, pr, phl, phr, ps] = prevTop;
          for (const [p0, h0, p1, h1, u] of [
            [pl, phl, l, hl, line.ext],
            [pr, phr, r, hr, -line.ext],
          ] as const) {
            const side = (t: number, down: number): number => vertex([p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t], h0 + (h1 - h0) * t - down, u, ps + (s - ps) * t, line.hw, sideCode, sideColour);
            for (const [t0, t1] of openRuns(p0, p1, (t, p) => !beside.some((o) => standsOn(o, p, h0 + (h1 - h0) * t)))) {
              const [a0, a1, b0, b1] = [side(t0, 0), side(t1, 0), side(t0, BRIDGE_DECK), side(t1, BRIDGE_DECK)];
              layer.push(a0, a1, b1, a0, b1, b0);
            }
          }
        }
        prev = next;
        prevTop = [l, r, hl, hr, s];
      }
      // plain asphalt over the edge lines and the verge where the road runs into another (drawn after the ribbon, on its surface)
      for (const o of line.openings ?? []) {
        const [o0, o1] = [Math.max(s0, o.s0), Math.min(s1, o.s1)];
        if (o1 - o0 < 0.01) continue;
        let before: [number, number] | undefined;
        for (const s of stations(line, o0, o1)) {
          const st = stationAt(line, s);
          const { h, b: bank } = profileAt(line.profile, s);
          // as wide as the verge reaches, so none is drawn
          const by = wideningAt(line, s);
          const at = (v: number, u = v + by * o.side): number => vertex([st.c[0] + st.off[0] * u, st.c[1] + st.off[1] * u], h + bank * u, u, s, line.ext + by + 1, openCode, colour);
          const pair: [number, number] = [at(o.u1), at(o.u0)];
          if (before) {
            tri(before[0], before[1], pair[1]);
            tri(before[0], pair[1], pair[0]);
          }
          before = pair;
        }
      }
    }
    // round caps at dead ends
    for (const [k, atStart] of [
      [0, true],
      [1, false],
    ] as const) {
      const node = net.nodes[line.nodes[k]];
      if (!node || node.kind !== 'end') continue;
      const s = atStart ? 0 : line.length;
      const c = atStart ? line.pts[0]! : line.pts[line.pts.length - 1]!;
      if (!inRect(c, rect)) continue;
      const centre = vertex(c, surfaceAt(line, s, 0), 0, s, line.hw, capCode, colour);
      const rim = capRim(line, atStart, line.ext, capSegments).map(({ o, u }) => vertex([c[0] + o[0], c[1] + o[1]], surfaceAt(line, s, u), line.ext, s, line.hw, capCode, colour));
      for (let j = 0; j < capSegments; j++) tri(centre, rim[j]!, rim[j + 1]!);
    }
  }

  // junction patches
  for (const node of net.nodes) {
    if (!node.patch || !inRect(node.p, rect)) continue;
    const surface = node.surface ?? 'paved';
    const colour = hexColour(SURFACE_COLOURS[surface]);
    // a junction inside a tunnel is lit like the tunnel
    const inTunnel = tunnelJunction(net, node);
    const code = styleCode('junction', surface) + (inTunnel ? ROAD_TUNNEL_CODE : 0);
    const widest = Math.max(...node.patch.map((p) => p.hw));
    if (node.kind === 'gore') {
      const gore = styleCode('gore', surface);
      useLayer(node.bridge ? 3 : 1, GORE_ON_TOP);
      // (its edges are under the lines of the roads beside it: no soft edge)
      const at = (p: P2, h: number, u: number, v: number): number => vertex(p, h, u, v, widest + 2, gore, colour);
      const mid = at(node.p, node.h, 0, node.patch.reduce((sum, q) => sum + (q.v ?? 0), 0) / node.patch.length);
      const corners = node.patch.map((q) => at(q.p, q.h, q.u, q.v ?? 0));
      corners.forEach((c, k) => tri(mid, c, corners[(k + 1) % corners.length]!));
      continue;
    }
    useLayer(2, widest * 2);
    const centre = vertex(node.p, node.h, 0, 0, widest, code, colour);
    const ring = node.patch.map((q) => vertex(q.p, q.h, q.u, 0, q.hw, code, colour));
    for (let k = 0; k < ring.length; k++) tri(centre, ring[k]!, ring[(k + 1) % ring.length]!);
  }

  for (const key of [...layers.keys()].sort((a, b) => a - b)) mesh.indices.push(...layers.get(key)!);
  return { mesh, length };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;
/** The `taper` of the piece of a line from a to b (types.ts), if its width changes there; a knot between two of its own value says nothing. */
function taperOf(line: NetLine, a: number, b: number, inner: (s: number) => boolean): number[] | undefined {
  const knots = [a, ...flareStations(line).filter(inner).sort((p, q) => p - q), b].map((s) => [r2(s - a), r2(flareAt(line, s))] as const);
  if (knots.every(([, by]) => by === 0)) return undefined;
  return knots.filter(([, by], i) => by !== knots[i - 1]?.[1] || by !== knots[i + 1]?.[1]).flat();
}

/** A piece shorter than this, m, whose ends fall together is a point, not a loop. */
const SHORT_PIECE = 2;

/**
 * The centrelines of the network inside `square`, in the world frame, for
 * the viewer (driving surface, surface checks, minimap): untrimmed, with the
 * driving profile and the taper of each piece. Coordinates are rounded to centimetres; a
 * piece whose ends then fall together is left out, any longer one is not: a
 * wheel would fall through the road there. Returns the file and the total length, m.
 */
export function roadCentrelines(net: RoadNetwork, square: Rect, origin: Origin): { file: RoadLinesFile; length: number } {
  const out: RoadCentreline[] = [];
  let total = 0;
  for (const line of net.lines) {
    for (const [a, b] of insideIntervals(line, square)) {
      // inner vertices and knots within 1 cm of the piece's ends are left out: rounded to centimetres they would repeat a station (a zero-length segment)
      const inner = (s: number) => s > a + 0.01 && s < b - 0.01;
      const ss = [a, ...line.cum.filter(inner), b];
      const points: number[] = [];
      for (const s of ss) {
        const p = pointAt(line, s);
        const [x, y, z] = toWorld(origin, p[0], p[1], profileAt(line.profile, s).h);
        points.push(r2(x), r2(y), r2(z));
      }
      if (points[0] === points[points.length - 3] && points[2] === points[points.length - 1] && b - a < SHORT_PIECE) continue;
      total += b - a;
      const profile: number[] = [];
      for (const s of [a, ...line.profile.s.filter(inner), b]) {
        const k = profileAt(line.profile, s);
        profile.push(r2(s - a), r2(k.h), r4(k.b));
      }
      const taper = taperOf(line, a, b, inner);
      // the line's own ends (not where the square cuts it): a dead end is capped, a join has its mitred offset
      const own = [a < 1e-6, b > line.length - 1e-6] as const;
      const capped = (n: NetNode | undefined): boolean => n?.ends.length === 1 && n.kind !== 'join';
      const caps = [0, 1].map((k) => own[k]! && capped(net.nodes[line.nodes[k]!])) as [boolean, boolean];
      const endOffsets = [0, 1].map((k) => {
        // (the square's edge cuts it across the line, the same way on both sides: from points in centimetres each side gets another direction, and a wheel falls between them)
        const o = own[k] ? line.joinOffset[k] : stationAt(line, k ? b : a).off;
        return o ? [r4(o[0]), r4(-o[1])] : null;
      }) as [[number, number] | null, [number, number] | null];
      out.push({ kind: line.kind, surface: line.surface, width: line.width, ...(line.classWidth !== undefined ? { classWidth: line.classWidth } : {}), ...(line.widthSource ? { widthSource: line.widthSource } : {}), ...(line.lanes ? { lanes: line.lanes } : {}), ...(line.osm ? { source: 'osm' as const } : {}), carried: line.carried, ...(line.tunnel ? { tunnel: { ...(line.name ? { name: line.name } : {}), ...(line.roof !== undefined ? { roof: line.roof } : {}), ...(line.walkway !== undefined ? { walkway: line.walkway } : {}) } } : {}), points, profile, shoulder: r2(line.ext - line.hw), ...(taper ? { taper } : {}), caps, endOffsets });
    }
  }
  const junctions: RoadJunction[] = [];
  for (const node of net.nodes) {
    if (!node.patch || !inRect(node.p, square)) continue;
    const points: number[] = [];
    for (const q of [{ p: node.p, h: node.h }, ...node.patch]) points.push(...toWorld(origin, q.p[0], q.p[1], q.h).map(r2));
    junctions.push({ points });
  }
  return { file: { format: ROAD_LINES_FORMAT, version: 1, source: 'swisstopo', lines: out, junctions }, length: total };
}
