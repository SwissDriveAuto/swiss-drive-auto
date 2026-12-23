/**
 * Routes over the road graph of a world package (`nav/graph.json`, see
 * tools/map/world/nav-format.ts). Pure, no DOM: the graph with a grid
 * over its edges (the nearest road to a point), the fastest route by A*
 * (cars on drivable roads and one way where the data says so; walkers on
 * roads and paths, never on motorways), the route's line with its turns,
 * and a tracker that follows the player along it (distance left, the next
 * turn, leaving the route).
 */
import { CAR_SPEED_KMH, EDGE_FIELDS, FOOT_SPEED_KMH, NAV_CLASSES, NAV_FLAG, NAV_FORMAT, type NavGraphFile } from '../../tools/map/world/nav-format.ts';
import { isFormat } from '../../tools/lib/format-id.ts';
import { activeLocale, t, type EngineKey } from './locale.ts';

export type TravelMode = 'car' | 'foot';

/** Seconds per metre by class code, per mode. */
const CAR_COST = Float64Array.from(NAV_CLASSES, (c) => 3.6 / CAR_SPEED_KMH[c]);
const FOOT_COST = 3.6 / FOOT_SPEED_KMH;
const FASTEST_CAR = Math.min(...CAR_COST);

/** Grid cell of the edge index, m. */
const CELL = 200;

/** A point on an edge: the edge, the distance along its drawn line from its from node (m, in plan), the point and its distance from the query. */
export interface Snap {
  edge: number;
  along: number;
  x: number;
  z: number;
  distance: number;
}

/** Checks the shape of a graph file (throws with the reason). */
export function checkGraph(json: unknown): NavGraphFile {
  const g = json as Partial<NavGraphFile> | undefined;
  if (!g || !isFormat(g.format, NAV_FORMAT) || g.version !== 1) throw new Error(`not a ${NAV_FORMAT} file`);
  if (![g.nodes, g.edges, g.counts, g.geom, g.names].every(Array.isArray)) throw new Error('graph: missing arrays');
  if (g.edges!.length !== g.counts!.length * EDGE_FIELDS) throw new Error('graph: edges and counts disagree');
  return g as NavGraphFile;
}

/** The road graph in typed arrays, with its adjacency and a grid over its edges. */
export class NavGraph {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly nx: Float32Array;
  readonly nz: Float32Array;
  readonly from: Int32Array;
  readonly to: Int32Array;
  readonly cls: Uint8Array;
  readonly flags: Uint8Array;
  readonly name: Int32Array;
  /** Length on the ground, m. */
  readonly length: Float32Array;
  /** Length of the drawn line in plan, m (partial edges are measured along it). */
  readonly planLength: Float32Array;
  /** First point of each edge in px / pz / py (and the end at edgeCount). */
  readonly start: Int32Array;
  readonly px: Float32Array;
  readonly pz: Float32Array;
  readonly py: Float32Array;
  readonly names: readonly string[];
  /** Per node, its edges: adjEdge[adjStart[n] … adjStart[n + 1]], leaving forward (from → to) when adjFwd is 1. */
  readonly adjStart: Int32Array;
  readonly adjEdge: Int32Array;
  readonly adjFwd: Uint8Array;
  private readonly grid = new Map<number, number[]>();

  constructor(file: NavGraphFile) {
    this.nodeCount = file.nodes.length / 2;
    this.edgeCount = file.counts.length;
    this.nx = new Float32Array(this.nodeCount);
    this.nz = new Float32Array(this.nodeCount);
    for (let i = 0; i < this.nodeCount; i++) {
      this.nx[i] = file.nodes[i * 2]! / 10;
      this.nz[i] = file.nodes[i * 2 + 1]! / 10;
    }
    const ne = this.edgeCount;
    this.from = new Int32Array(ne);
    this.to = new Int32Array(ne);
    this.cls = new Uint8Array(ne);
    this.flags = new Uint8Array(ne);
    this.name = new Int32Array(ne);
    this.length = new Float32Array(ne);
    this.planLength = new Float32Array(ne);
    this.start = new Int32Array(ne + 1);
    for (let e = 0; e < ne; e++) {
      const o = e * EDGE_FIELDS;
      this.from[e] = file.edges[o]!;
      this.to[e] = file.edges[o + 1]!;
      this.cls[e] = file.edges[o + 2]!;
      this.flags[e] = file.edges[o + 3]!;
      this.name[e] = file.edges[o + 4]!;
      this.length[e] = file.edges[o + 5]! / 10;
      this.start[e + 1] = this.start[e]! + file.counts[e]!;
    }
    const np = this.start[ne]!;
    this.px = new Float32Array(np);
    this.pz = new Float32Array(np);
    this.py = new Float32Array(np);
    // per edge: the first point absolute, then differences (decimetres)
    let k = 0;
    for (let e = 0; e < ne; e++) {
      let x = 0;
      let z = 0;
      let y = 0;
      for (let i = this.start[e]!; i < this.start[e + 1]!; i++, k += 3) {
        x += file.geom[k]!;
        z += file.geom[k + 1]!;
        y += file.geom[k + 2]!;
        this.px[i] = x / 10;
        this.pz[i] = z / 10;
        this.py[i] = y / 10;
      }
      let len = 0;
      for (let i = this.start[e]! + 1; i < this.start[e + 1]!; i++) len += Math.hypot(this.px[i]! - this.px[i - 1]!, this.pz[i]! - this.pz[i - 1]!);
      this.planLength[e] = len;
    }
    this.names = file.names;
    // adjacency
    const deg = new Int32Array(this.nodeCount + 1);
    for (let e = 0; e < ne; e++) {
      deg[this.from[e]! + 1]!++;
      if (this.to[e] !== this.from[e]) deg[this.to[e]! + 1]!++;
    }
    for (let i = 0; i < this.nodeCount; i++) deg[i + 1]! += deg[i]!;
    this.adjStart = deg;
    this.adjEdge = new Int32Array(deg[this.nodeCount]!);
    this.adjFwd = new Uint8Array(deg[this.nodeCount]!);
    const fill = Int32Array.from(deg.subarray(0, this.nodeCount));
    for (let e = 0; e < ne; e++) {
      const a = fill[this.from[e]!]!++;
      this.adjEdge[a] = e;
      this.adjFwd[a] = 1;
      if (this.to[e] !== this.from[e]) {
        const b = fill[this.to[e]!]!++;
        this.adjEdge[b] = e;
        this.adjFwd[b] = 0;
      }
    }
    // grid over the segments
    for (let e = 0; e < ne; e++) {
      const seen = new Set<number>();
      for (let i = this.start[e]! + 1; i < this.start[e + 1]!; i++) {
        const x0 = Math.floor(Math.min(this.px[i - 1]!, this.px[i]!) / CELL);
        const x1 = Math.floor(Math.max(this.px[i - 1]!, this.px[i]!) / CELL);
        const z0 = Math.floor(Math.min(this.pz[i - 1]!, this.pz[i]!) / CELL);
        const z1 = Math.floor(Math.max(this.pz[i - 1]!, this.pz[i]!) / CELL);
        for (let cx = x0; cx <= x1; cx++)
          for (let cz = z0; cz <= z1; cz++) {
            const key = cellKey(cx, cz);
            if (seen.has(key)) continue;
            seen.add(key);
            const list = this.grid.get(key);
            if (list) list.push(e);
            else this.grid.set(key, [e]);
          }
      }
    }
  }

  /** Whether `mode` may travel edge `e` forward (from → to) or backward. */
  allowed(e: number, forward: boolean, mode: TravelMode): boolean {
    const f = this.flags[e]!;
    if (mode === 'foot') return (f & NAV_FLAG.foot) !== 0;
    return (f & NAV_FLAG.car) !== 0 && (forward || (f & NAV_FLAG.oneway) === 0);
  }

  private parts: Partial<Record<TravelMode, Uint8Array>> = {};

  /**
   * Whether edge `e` belongs to the largest connected part of the roads
   * `mode` may use (directions ignored). Routes are snapped to it, so a short
   * road the data leaves unconnected (or a part across the border without
   * data) does not leave a route with no way out.
   */
  inMainPart(e: number, mode: TravelMode): boolean {
    let part = this.parts[mode];
    if (!part) {
      const parent = Int32Array.from({ length: this.nodeCount }, (_, i) => i);
      const find = (i: number): number => {
        while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
        return i;
      };
      for (let k = 0; k < this.edgeCount; k++) if (this.usable(k, mode)) parent[find(this.from[k]!)] = find(this.to[k]!);
      const size = new Map<number, number>();
      for (let k = 0; k < this.edgeCount; k++) if (this.usable(k, mode)) size.set(find(this.from[k]!), (size.get(find(this.from[k]!)) ?? 0) + 1);
      let main = -1;
      let most = 0;
      for (const [root, n] of size)
        if (n > most) {
          most = n;
          main = root;
        }
      part = new Uint8Array(this.edgeCount);
      for (let k = 0; k < this.edgeCount; k++) part[k] = this.usable(k, mode) && find(this.from[k]!) === main ? 1 : 0;
      this.parts[mode] = part;
    }
    return part[e] === 1;
  }

  /** Whether `mode` may use edge `e` at all. */
  usable(e: number, mode: TravelMode): boolean {
    return this.allowed(e, true, mode) || this.allowed(e, false, mode);
  }

  /** Seconds per metre on the ground of edge `e` for `mode`. */
  costPerMetre(e: number, mode: TravelMode): number {
    return mode === 'foot' ? FOOT_COST : CAR_COST[this.cls[e]!]!;
  }

  /**
   * The nearest point on an edge `mode` may use, within `maxDistance` m.
   * With a heading (yaw, as the viewer's: 0 looks north, −z), one-way edges
   * running against it count 30 m farther, so a car on a dual carriageway
   * snaps to its own side. `mainPart`: only edges of the largest connected part.
   */
  nearest(x: number, z: number, mode: TravelMode, maxDistance = 3000, yaw?: number, mainPart = false): Snap | undefined {
    let best: Snap | undefined;
    let bestScore = Infinity;
    const hx = yaw === undefined ? 0 : -Math.sin(yaw);
    const hz = yaw === undefined ? 0 : -Math.cos(yaw);
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const seen = new Set<number>();
    for (let r = 0; r * CELL <= maxDistance + CELL; r++) {
      // a ring of cells; stop once nothing nearer can be found
      if (best && (r - 1) * CELL > bestScore) break;
      for (let ix = cx - r; ix <= cx + r; ix++)
        for (let iz = cz - r; iz <= cz + r; iz++) {
          if (Math.max(Math.abs(ix - cx), Math.abs(iz - cz)) !== r) continue;
          for (const e of this.grid.get(cellKey(ix, iz)) ?? []) {
            if (seen.has(e)) continue;
            seen.add(e);
            if (!this.usable(e, mode) || (mainPart && !this.inMainPart(e, mode))) continue;
            let along = 0;
            for (let i = this.start[e]! + 1; i < this.start[e + 1]!; i++) {
              const ax = this.px[i - 1]!;
              const az = this.pz[i - 1]!;
              const dx = this.px[i]! - ax;
              const dz = this.pz[i]! - az;
              const l2 = dx * dx + dz * dz;
              const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
              const qx = ax + dx * t;
              const qz = az + dz * t;
              const d = Math.hypot(x - qx, z - qz);
              let score = d;
              if (yaw !== undefined && mode === 'car' && this.flags[e]! & NAV_FLAG.oneway && dx * hx + dz * hz < 0) score += 30;
              if (score < bestScore && d <= maxDistance) {
                bestScore = score;
                best = { edge: e, along: along + Math.sqrt(l2) * t, x: qx, z: qz, distance: d };
              }
              along += Math.sqrt(l2);
            }
          }
        }
    }
    return best;
  }

  /** All nearby projections, including disconnected roads and both sides of a fork. */
  projections(x: number, z: number, radius: number): Snap[] {
    const result: Snap[] = [];
    const edges = new Set<number>();
    for (let i = Math.floor((x - radius) / CELL); i <= Math.floor((x + radius) / CELL); i++)
      for (let j = Math.floor((z - radius) / CELL); j <= Math.floor((z + radius) / CELL); j++) for (const e of this.grid.get(cellKey(i, j)) ?? []) edges.add(e);
    for (const edge of edges) {
      let along = 0;
      let best: Snap | undefined;
      for (let i = this.start[edge]! + 1; i < this.start[edge + 1]!; i++) {
        const ax = this.px[i - 1]!,
          az = this.pz[i - 1]!;
        const dx = this.px[i]! - ax,
          dz = this.pz[i]! - az;
        const len = Math.hypot(dx, dz);
        if (!len) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (len * len)));
        const qx = ax + t * dx,
          qz = az + t * dz;
        const distance = Math.hypot(x - qx, z - qz);
        if (distance <= radius && (!best || distance < best.distance)) best = { edge, x: qx, z: qz, along: along + t * len, distance };
        along += len;
      }
      if (best) result.push(best);
    }
    return result.sort((a, b) => a.distance - b.distance);
  }

  /** The point of edge `e` at plan distance `d` along its line: [x, z, y]. */
  pointAt(e: number, d: number): [number, number, number] {
    const s = this.start[e]!;
    const end = this.start[e + 1]!;
    let acc = 0;
    for (let i = s + 1; i < end; i++) {
      const l = Math.hypot(this.px[i]! - this.px[i - 1]!, this.pz[i]! - this.pz[i - 1]!);
      if (acc + l >= d || i === end - 1) {
        const t = l > 0 ? Math.max(0, Math.min(1, (d - acc) / l)) : 0;
        return [
          this.px[i - 1]! + (this.px[i]! - this.px[i - 1]!) * t,
          this.pz[i - 1]! + (this.pz[i]! - this.pz[i - 1]!) * t,
          this.py[i - 1]! + (this.py[i]! - this.py[i - 1]!) * t,
        ];
      }
      acc += l;
    }
    return [this.px[s]!, this.pz[s]!, this.py[s]!];
  }

  /** The line of edge `e` from plan distance `a` to `b` (backwards when b < a), appended to `out` as x, z, y. */
  slice(e: number, a: number, b: number, out: number[]): void {
    const s = this.start[e]!;
    const end = this.start[e + 1]!;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const pts: number[] = [...this.pointAt(e, lo)];
    let acc = 0;
    for (let i = s + 1; i < end - 1; i++) {
      acc += Math.hypot(this.px[i]! - this.px[i - 1]!, this.pz[i]! - this.pz[i - 1]!);
      if (acc > lo && acc < hi) pts.push(this.px[i]!, this.pz[i]!, this.py[i]!);
    }
    pts.push(...this.pointAt(e, hi));
    if (b < a) for (let i = pts.length - 3; i >= 0; i -= 3) out.push(pts[i]!, pts[i + 1]!, pts[i + 2]!);
    else for (const v of pts) out.push(v);
  }
}

const cellKey = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);

/** Binary min-heap of (key, value) on typed arrays. */
class Heap {
  private keys = new Float64Array(1024);
  private vals = new Int32Array(1024);
  size = 0;
  push(key: number, val: number): void {
    if (this.size === this.keys.length) {
      const k = new Float64Array(this.size * 2);
      k.set(this.keys);
      this.keys = k;
      const v = new Int32Array(this.size * 2);
      v.set(this.vals);
      this.vals = v;
    }
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= key) break;
      this.keys[i] = this.keys[p]!;
      this.vals[i] = this.vals[p]!;
      i = p;
    }
    this.keys[i] = key;
    this.vals[i] = val;
  }
  get topKey(): number {
    return this.keys[0]!;
  }
  pop(): number {
    const top = this.vals[0]!;
    const key = this.keys[--this.size]!;
    const val = this.vals[this.size]!;
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.keys[c + 1]! < this.keys[c]!) c++;
      if (this.keys[c]! >= key) break;
      this.keys[i] = this.keys[c]!;
      this.vals[i] = this.vals[c]!;
      i = c;
    }
    this.keys[i] = key;
    this.vals[i] = val;
    return top;
  }
}

/** One piece of a route: an edge travelled forward or backward from plan distance d0 to d1 along its line. */
export interface RoutePiece {
  edge: number;
  forward: boolean;
  d0: number;
  d1: number;
}

export type TurnKind = 'left' | 'right' | 'slight-left' | 'slight-right' | 'sharp-left' | 'sharp-right' | 'uturn' | 'roundabout';

/** A turn on the route: where (distance along the route), which way, the exit of a roundabout, the name of the road taken. */
export interface Maneuver {
  at: number;
  kind: TurnKind;
  exit?: number;
  name?: string;
}

export interface Route {
  mode: TravelMode;
  pieces: RoutePiece[];
  /** The route's line, x, z, y per point (y the road line's own height). */
  pts: Float32Array;
  /** Distance along the route at each point, m (in plan). */
  cum: Float32Array;
  length: number;
  /** Estimated travel time, s. */
  seconds: number;
  maneuvers: Maneuver[];
  /** The destination and how far it lies from the road the route ends on, m. */
  dest: { x: number; z: number; gap: number };
  /** Nodes settled by the search (for the record). */
  settled: number;
}

/**
 * The fastest route for `mode` from the point `start` to `end` (both snapped
 * to the graph), by A* with the straight-line distance at the fastest speed
 * as the estimate. Undefined when the two are not connected for this mode.
 */
export function findRoute(g: NavGraph, start: Snap, end: Snap, mode: TravelMode, dest: { x: number; z: number } = end): Route | undefined {
  const path = search(g, start, end, mode);
  if (!path) return undefined;
  const { pieces, best, settled } = path;
  return routeFrom(g, pieces, mode, best, { ...dest, gap: Math.hypot(dest.x - end.x, dest.z - end.z) }, settled);
}

/** Shortest connected geometry, independent of driving direction and access. */
export function designPath(g: NavGraph, start: Snap, end: Snap, previous: RoutePiece[] = []): RoutePiece[] | undefined {
  return search(g, start, end, 'car', previous)?.pieces.filter((p) => Math.abs(p.d1 - p.d0) > 0.001);
}

function search(g: NavGraph, start: Snap, end: Snap, mode: TravelMode, previous?: RoutePiece[]) {
  const design = !!previous;
  // Continue through a waypoint. A shortest path back out of the same end
  // would silently undo the branch the contributor just chose.
  const used = new Set(previous?.map((p) => p.edge));
  const last = previous?.at(-1);
  const allowed = (e: number, forward: boolean) => (design ? !used.has(e) || (e === start.edge && last?.edge === e && forward === last.forward) : g.allowed(e, forward, mode));
  const weight = (e: number) => (design ? g.planLength[e]! : g.length[e]! * g.costPerMetre(e, mode));
  const cost = new Float64Array(g.nodeCount).fill(Infinity);
  /** The edge a node was reached by (−1: none, −2: the start edge), and the node before it. */
  const via = new Int32Array(g.nodeCount).fill(-1);
  const done = new Uint8Array(g.nodeCount);
  const heap = new Heap();
  const fastest = design ? 0 : mode === 'foot' ? FOOT_COST : FASTEST_CAR;
  const h = (n: number) => Math.hypot(g.nx[n]! - end.x, g.nz[n]! - end.z) * fastest;
  const frac = (e: number, d: number) => (g.planLength[e]! > 0 ? d / g.planLength[e]! : 0);
  const se = start.edge;
  const fs = frac(se, start.along);
  const ws = weight(se);
  if (allowed(se, true)) {
    cost[g.to[se]!] = (1 - fs) * ws;
    via[g.to[se]!] = -2;
    heap.push(cost[g.to[se]!]! + h(g.to[se]!), g.to[se]!);
  }
  if (allowed(se, false) && fs * ws < cost[g.from[se]!]!) {
    cost[g.from[se]!] = fs * ws;
    via[g.from[se]!] = -2;
    heap.push(cost[g.from[se]!]! + h(g.from[se]!), g.from[se]!);
  }
  const ee = end.edge;
  const fe = frac(ee, end.along);
  const we = weight(ee);
  // the best arrival: directly along one edge, or into the end edge from one of its nodes
  let best = Infinity;
  let bestVia: 'direct' | 'from' | 'to' | undefined;
  if (se === ee) {
    if (end.along >= start.along && allowed(se, true)) {
      best = (fe - fs) * ws;
      bestVia = 'direct';
    } else if (end.along < start.along && allowed(se, false)) {
      best = (fs - fe) * ws;
      bestVia = 'direct';
    }
  }
  let settled = 0;
  while (heap.size) {
    if (heap.topKey >= best) break;
    const n = heap.pop();
    if (done[n]) continue;
    done[n] = 1;
    settled++;
    const c = cost[n]!;
    if (n === g.from[ee] && allowed(ee, true) && c + fe * we < best) {
      best = c + fe * we;
      bestVia = 'from';
    }
    if (n === g.to[ee] && allowed(ee, false) && c + (1 - fe) * we < best) {
      best = c + (1 - fe) * we;
      bestVia = 'to';
    }
    for (let a = g.adjStart[n]!; a < g.adjStart[n + 1]!; a++) {
      const e = g.adjEdge[a]!;
      const fwd = g.adjFwd[a] === 1;
      if (!allowed(e, fwd)) continue;
      const m = fwd ? g.to[e]! : g.from[e]!;
      if (done[m]) continue;
      const nc = c + weight(e);
      if (nc < cost[m]!) {
        cost[m] = nc;
        via[m] = e;
        heap.push(nc + h(m), m);
      }
    }
  }
  if (!bestVia) return undefined;
  // back from the end to the start
  const pieces: RoutePiece[] = [];
  if (bestVia === 'direct') pieces.push({ edge: se, forward: end.along >= start.along, d0: start.along, d1: end.along });
  else {
    const last = bestVia === 'from' ? g.from[ee]! : g.to[ee]!;
    pieces.push({ edge: ee, forward: bestVia === 'from', d0: bestVia === 'from' ? 0 : g.planLength[ee]!, d1: end.along });
    let n = last;
    while (via[n]! >= 0) {
      const e = via[n]!;
      const forward = g.to[e] === n;
      pieces.push({ edge: e, forward, d0: forward ? 0 : g.planLength[e]!, d1: forward ? g.planLength[e]! : 0 });
      n = forward ? g.from[e]! : g.to[e]!;
    }
    // the start edge, from the start point to the node the search left it by
    const leftForward = n === g.to[se];
    pieces.push({ edge: se, forward: leftForward, d0: start.along, d1: leftForward ? g.planLength[se]! : 0 });
    pieces.reverse();
  }
  return { pieces, best, settled };
}

/** The route's line, distances and turns from its pieces. */
function routeFrom(g: NavGraph, pieces: RoutePiece[], mode: TravelMode, seconds: number, dest: Route['dest'], settled: number): Route {
  const flat: number[] = [];
  const pieceStart: number[] = [];
  for (const p of pieces) {
    const before = flat.length;
    g.slice(p.edge, p.d0, p.d1, flat);
    // the first point repeats the last one of the piece before
    if (before > 0) flat.splice(before, 3);
    pieceStart.push(Math.max(0, before / 3 - 1));
  }
  const n = flat.length / 3;
  const pts = Float32Array.from(flat);
  const cum = new Float32Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1]! + Math.hypot(pts[i * 3]! - pts[(i - 1) * 3]!, pts[i * 3 + 1]! - pts[(i - 1) * 3 + 1]!);
  const route: Route = { mode, pieces, pts, cum, length: n ? cum[n - 1]! : 0, seconds, maneuvers: [], dest, settled };
  route.maneuvers = maneuvers(g, route, pieceStart);
  return route;
}

/** The direction (unit x, z) of the route over `span` m before (−) or after (+) distance `s`. */
function directionAt(r: Route, s: number, span: number): [number, number] {
  const a = pointAlong(r, span < 0 ? s + span : s);
  const b = pointAlong(r, span < 0 ? s : s + span);
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return l > 1e-6 ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : [0, -1];
}

/** The point of the route at distance `s`: [x, z, y]. */
export function pointAlong(r: Route, s: number): [number, number, number] {
  const n = r.cum.length;
  if (n === 0) return [r.dest.x, r.dest.z, 0];
  if (s <= 0) return [r.pts[0]!, r.pts[1]!, r.pts[2]!];
  if (s >= r.length) return [r.pts[(n - 1) * 3]!, r.pts[(n - 1) * 3 + 1]!, r.pts[(n - 1) * 3 + 2]!];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (r.cum[mid]! <= s) lo = mid;
    else hi = mid;
  }
  const t = (s - r.cum[lo]!) / Math.max(1e-9, r.cum[hi]! - r.cum[lo]!);
  return [0, 1, 2].map((k) => r.pts[lo * 3 + k]! + (r.pts[hi * 3 + k]! - r.pts[lo * 3 + k]!) * t) as [number, number, number];
}

/** Turn of angle `a` (radians, negative to the left, as seen from above with north up). */
export function turnKind(a: number): TurnKind | undefined {
  const d = Math.abs(a) * (180 / Math.PI);
  if (d < 30) return undefined;
  const side = a < 0 ? 'left' : 'right';
  if (d < 60) return `slight-${side}`;
  if (d < 130) return side;
  if (d < 165) return `sharp-${side}`;
  return 'uturn';
}

/**
 * The turns of a route: at each node between two pieces where roads meet
 * (another road `mode` may use) and the route bends by 30° or
 * more; a roundabout is one turn at its entry with the number of its exit.
 */
function maneuvers(g: NavGraph, r: Route, pieceStart: number[]): Maneuver[] {
  const out: Maneuver[] = [];
  const name = (e: number) => (g.name[e]! >= 0 ? g.names[g.name[e]!] : undefined);
  const round = (e: number) => (g.flags[e]! & NAV_FLAG.roundabout) !== 0;
  for (let i = 0; i + 1 < r.pieces.length; i++) {
    const p = r.pieces[i]!;
    const q = r.pieces[i + 1]!;
    const node = p.forward ? g.to[p.edge]! : g.from[p.edge]!;
    const at = r.cum[pieceStart[i + 1]!] ?? 0;
    if (!round(p.edge) && round(q.edge)) {
      // count the exits passed until the route leaves the roundabout
      let exit = 0;
      let j = i + 1;
      for (; j < r.pieces.length && round(r.pieces[j]!.edge); j++) {
        const pj = r.pieces[j]!;
        const nj = pj.forward ? g.to[pj.edge]! : g.from[pj.edge]!;
        for (let a = g.adjStart[nj]!; a < g.adjStart[nj + 1]!; a++) {
          const e = g.adjEdge[a]!;
          if (!round(e) && g.allowed(e, g.adjFwd[a] === 1, r.mode)) {
            exit++;
            break;
          }
        }
      }
      const outEdge = r.pieces[j]?.edge;
      const m: Maneuver = { at, kind: 'roundabout', exit: Math.max(1, exit) };
      const nm = outEdge !== undefined ? name(outEdge) : undefined;
      if (nm) m.name = nm;
      out.push(m);
      continue;
    }
    if (round(p.edge) || round(q.edge)) continue;
    // a junction: another road of this mode meets here (also one the route may not take, such as a one-way street the wrong way)
    let choices = 0;
    for (let a = g.adjStart[node]!; a < g.adjStart[node + 1]!; a++) {
      const e = g.adjEdge[a]!;
      if (e !== p.edge && g.usable(e, r.mode)) choices++;
    }
    if (choices < 2) continue;
    const din = directionAt(r, at, -20);
    const dout = directionAt(r, at, 20);
    // x east, z south: a negative cross product turns left
    const angle = Math.atan2(din[0] * dout[1] - din[1] * dout[0], din[0] * dout[0] + din[1] * dout[1]);
    const kind = turnKind(angle);
    if (!kind) continue;
    const m: Maneuver = { at, kind };
    const nm = name(q.edge);
    if (nm) m.name = nm;
    out.push(m);
  }
  return out;
}

/** A rounded distance for the hints: 10 m steps below 100 m, 50 m below 1 km, then 0.1 km (the language's decimal mark). */
export function formatDistance(m: number): string {
  if (m < 100) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  if (m < 1000) return `${Math.round(m / 50) * 50} m`;
  const digits = m < 10000 ? 1 : 0;
  return `${decimal(m / 1000, digits)} km`;
}

/** A number with a fixed count of decimals in the active language ("4.3", "4,3"); plain digits where the runtime lacks the language. */
export function decimal(v: number, digits: number): string {
  try {
    return new Intl.NumberFormat(activeLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(v);
  } catch {
    return v.toFixed(digits);
  }
}

export function formatDuration(s: number): string {
  const min = Math.max(1, Math.round(s / 60));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

const TURN_KEYS: Record<Exclude<TurnKind, 'roundabout'>, EngineKey> = {
  left: 'map.turn.left',
  right: 'map.turn.right',
  'slight-left': 'map.turn.slightLeft',
  'slight-right': 'map.turn.slightRight',
  'sharp-left': 'map.turn.sharpLeft',
  'sharp-right': 'map.turn.sharpRight',
  uturn: 'map.turn.uturn',
};
/** The roundabout's first to sixth exit, each a whole sentence (ordinals agree with "exit" differently by language). */
const ROUNDABOUT_KEYS: readonly EngineKey[] = ['map.turn.roundabout.first', 'map.turn.roundabout.second', 'map.turn.roundabout.third', 'map.turn.roundabout.fourth', 'map.turn.roundabout.fifth', 'map.turn.roundabout.sixth'];

/** What to do at a turn: "turn left onto Example Road", "at the roundabout take the second exit", in the active language. */
export function turnText(m: Maneuver): string {
  const exit = m.exit ?? 1;
  const turn = m.kind === 'roundabout' ? (ROUNDABOUT_KEYS[exit - 1] ? t(ROUNDABOUT_KEYS[exit - 1]!) : t('map.turn.roundabout.other', { exit })) : t(TURN_KEYS[m.kind]);
  return m.name ? t('map.turn.onto', { turn, street: m.name }) : turn;
}

/** Arrows for the turn hint. */
export const TURN_ARROWS: Record<TurnKind, string> = {
  left: '←',
  right: '→',
  'slight-left': '↖',
  'slight-right': '↗',
  'sharp-left': '↙',
  'sharp-right': '↘',
  uturn: '↶',
  roundabout: '↻',
};

/**
 * Follows the player along a route: where along it they are (the nearest
 * point, searched near the last one so a route that passes itself is not
 * confused), how far off it, what is left and the next turn.
 */
export class RouteTracker {
  readonly route: Route;
  /** Distance along the route, m. */
  s = 0;
  /** Distance from the route, m. */
  offset = 0;
  private seg = 0;

  constructor(route: Route) {
    this.route = route;
  }

  update(x: number, z: number): void {
    const r = this.route;
    const n = r.cum.length;
    if (n < 2) {
      this.offset = Math.hypot(x - r.dest.x, z - r.dest.z);
      return;
    }
    const search = (lo: number, hi: number) => {
      let best = { d: Infinity, seg: this.seg, s: this.s };
      for (let i = Math.max(0, lo); i < Math.min(n - 1, hi); i++) {
        const ax = r.pts[i * 3]!;
        const az = r.pts[i * 3 + 1]!;
        const dx = r.pts[(i + 1) * 3]! - ax;
        const dz = r.pts[(i + 1) * 3 + 1]! - az;
        const l2 = dx * dx + dz * dz;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
        const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
        if (d < best.d) best = { d, seg: i, s: r.cum[i]! + Math.sqrt(l2) * t };
      }
      return best;
    };
    // near the last position first (a little back, further ahead); the whole route when lost
    let b = search(this.seg - 5, this.seg + 120);
    if (b.d > 60) {
      const all = search(0, n - 1);
      if (all.d < b.d) b = all;
    }
    this.seg = b.seg;
    this.s = b.s;
    this.offset = b.d;
  }

  get remaining(): number {
    return Math.max(0, this.route.length - this.s) + this.route.dest.gap;
  }

  /** The next turn ahead and the distance to it. */
  next(): { maneuver: Maneuver; distance: number } | undefined {
    for (const m of this.route.maneuvers) if (m.at > this.s + 3) return { maneuver: m, distance: m.at - this.s };
    return undefined;
  }
}
