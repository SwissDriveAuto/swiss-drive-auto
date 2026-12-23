/**
 * The roundabouts of the map and their islands (pure, no DOM): found in the road lines, which do not name them. The
 * viewer clears the islands where the obstacles are off (obstacles.ts `roundabouts`): no tree, and level ground from
 * one side of the ring to the other, where the terrain model has the mound that is built there.
 *
 * - **A ring** is a closed way of paved lines that turns to one side only, with nothing paved inside it, and is about as
 *   round as a circle (`findRings`). Checked against the route graph, which marks the roundabouts (viewer/README.md
 *   "Roundabouts").
 * - **Level ground** (`levelAt`): the heights of the road's inner edge all round, carried over the island as a skin
 *   stretched over the ring (the mean of the edge, weighted by 1 / distance²: exact for a round ring), so an island in a
 *   ring that leans, leans with it, and there is no step at the edge.
 */
import type { RoadCentreline } from '../../tools/map/types.ts';

type Line = Pick<RoadCentreline, 'surface' | 'carried' | 'tunnel' | 'width' | 'shoulder' | 'points' | 'profile'>;

/** The ring of a roundabout, world frame. */
export interface Ring {
  /** Its middle. */
  x: number;
  z: number;
  /** Around its centreline. */
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** The centreline: flat x, z, closed (the first point is not repeated). */
  line: Float64Array;
  /** Half the drawn width of the ring road with its shoulder, m. */
  half: number;
  /** Points of the road's inner edge: flat x, y, z and the length each stands for. Empty in older packages (no driving profiles). */
  edge: Float64Array;
}

/** The centreline of a ring is this long, m. */
const LENGTH = { min: 14, max: 330 } as const;
/** 4π · area / length²: 1 for a circle, 0.95 for an octagon, 0.79 for a square. The build draws nearly all rings of roundabouts round; a less round one needs `ROADS.uneven` roads. */
const ROUND = { sure: 0.94, least: 0.89 } as const;
/** A narrow ring (half width, m) that is longer than this, m, is a street round some houses. */
const NARROW = { half: 3.4, max: 110 } as const;
/** At least this many roads of at least this width, m, meet the ring: a turning place at the end of a road has one, and paths do not count. */
const ROADS = { least: 2, uneven: 3, width: 3 } as const;
/** Most lines of one ring, and the sharpest bend between two of them, radians: elsewhere the way is given up at its first corner. */
const LINES_MAX = 40;
const BEND = 1.3;
/** Distance between the points of the edge, m. */
const EDGE_STEP = 0.5;
/** The ground is put this far under the road's edge, m, as the map build does beside a road. */
const UNDER = 0.05;

/** A line of a way, walked from its start or from its end. */
interface Way {
  line: Line;
  start: boolean;
}

/** An end of a line at a node. */
interface End extends Way {
  /** Direction away from the node, radians. */
  angle: number;
}

/** A place where lines meet. */
interface Node {
  x: number;
  z: number;
  ends: End[];
}

/** Ends this near each other meet, m: a ring that runs along the edge of a tile can lose a short piece there. */
const SNAP = 0.3;

const lengthOf = (p: ArrayLike<number>): number => {
  let l = 0;
  for (let i = 3; i + 2 < p.length; i += 3) l += Math.hypot(p[i]! - p[i - 3]!, p[i + 2]! - p[i - 1]!);
  return l;
};

/** The road lines of the loaded tiles by the places where they meet. */
export class RingFinder {
  /** By squares of 1 m. */
  private readonly nodes = new Map<string, Node[]>();
  /** Where a line starts and where it ends. */
  private readonly ends = new WeakMap<Line, readonly [Node, Node]>();
  private readonly tiles = new Map<string, Line[]>();
  private readonly lengths = new WeakMap<Line, number>();

  /** Adds a tile's lines and returns the rings that they close, also with those of the tiles before. */
  addTile(id: string, lines: readonly Line[]): Ring[] {
    this.removeTile(id);
    const mine = lines.filter((l) => l.surface === 'paved' && !l.carried && !l.tunnel && l.points.length >= 6);
    for (const l of mine) this.lengths.set(l, lengthOf(l.points));
    this.tiles.set(id, mine);
    for (const line of mine) {
      const p = line.points;
      const n = p.length;
      const end = (start: boolean): Node => {
        const [a, b] = start ? [0, 3] : [n - 3, n - 6];
        const node = this.nodeAt(p[a]!, p[a + 2]!);
        node.ends.push({ line, start, angle: Math.atan2(p[b + 2]! - p[a + 2]!, p[b]! - p[a]!) });
        return node;
      };
      this.ends.set(line, [end(true), end(false)]);
    }
    const out: Ring[] = [];
    /** Lines of a ring found, walked from their start or their end. */
    const done = [new Set<Line>(), new Set<Line>()] as const;
    for (const line of mine)
      for (const start of [true, false]) {
        if (done[start ? 0 : 1].has(line)) continue;
        const way = this.faceFrom(line, start);
        const ring = way && ringOf(way, this.roadsAt(way));
        if (!ring) continue;
        out.push(ring);
        for (const w of way) done[w.start ? 0 : 1].add(w.line);
      }
    return out;
  }

  removeTile(id: string): void {
    for (const line of this.tiles.get(id) ?? [])
      for (const node of this.ends.get(line)!) {
        node.ends = node.ends.filter((e) => e.line !== line);
        if (node.ends.length) continue;
        const key = `${Math.floor(node.x)},${Math.floor(node.z)}`;
        const rest = this.nodes.get(key)?.filter((n) => n !== node);
        if (rest?.length) this.nodes.set(key, rest);
        else this.nodes.delete(key);
      }
    this.tiles.delete(id);
  }

  /** The node at (x, z): the nearest one there, else a new one. */
  private nodeAt(x: number, z: number): Node {
    let best: Node | undefined;
    let near = SNAP;
    for (let cx = Math.floor(x - SNAP); cx <= Math.floor(x + SNAP); cx++)
      for (let cz = Math.floor(z - SNAP); cz <= Math.floor(z + SNAP); cz++)
        for (const n of this.nodes.get(`${cx},${cz}`) ?? []) {
          const d = Math.hypot(n.x - x, n.z - z);
          if (d < near) [best, near] = [n, d];
        }
    if (best) return best;
    const node: Node = { x, z, ends: [] };
    const key = `${Math.floor(x)},${Math.floor(z)}`;
    const list = this.nodes.get(key);
    if (list) list.push(node);
    else this.nodes.set(key, [node]);
    return node;
  }

  /** How many roads meet a closed way from outside. */
  private roadsAt(way: readonly Way[]): number {
    let count = 0;
    for (const { line, start } of way) {
      for (const e of this.ends.get(line)![start ? 0 : 1].ends) if (e.line.width >= ROADS.width && !way.some((w) => w.line === e.line)) count++;
    }
    return count;
  }

  /** The way from an end of a line along the side that has nothing inside it, back to where it began: at each node the next line clockwise in (x, z). */
  private faceFrom(line: Line, start: boolean): Way[] | undefined {
    const way: Way[] = [{ line, start }];
    let length = 0;
    for (let at = way[0]!; ; ) {
      length += this.lengths.get(at.line)!;
      if (length > LENGTH.max) return undefined;
      const { ends } = this.ends.get(at.line)![at.start ? 1 : 0];
      const back = ends.find((e) => e.line === at.line && e.start === !at.start);
      if (!back) return undefined;
      let next: End | undefined;
      let least = Infinity;
      for (const e of ends) {
        if (e === back) continue;
        const turn = (((e.angle - back.angle) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (turn < least) {
          least = turn;
          next = e;
        }
      }
      if (!next || Math.abs(least - Math.PI) > BEND) return undefined;
      if (next.line === line && next.start === start) return way;
      if (way.length === LINES_MAX) return undefined;
      at = { line: next.line, start: next.start };
      way.push(at);
    }
  }
}

function ringOf(way: readonly Way[], roads: number): Ring | undefined {
  const pts: number[] = [];
  for (const { line, start } of way) {
    const p = line.points;
    // (the last point of a line is the first of the next)
    for (let i = 0; i + 5 < p.length; i += 3) {
      const k = start ? i : p.length - 3 - i;
      pts.push(p[k]!, p[k + 2]!);
    }
  }
  const n = pts.length / 2;
  let area = 0;
  let length = 0;
  let cx = 0;
  let cz = 0;
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  const [ox, oz] = pts as [number, number];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ax, az, bx, bz] = [pts[i * 2]! - ox, pts[i * 2 + 1]! - oz, pts[j * 2]! - ox, pts[j * 2 + 1]! - oz];
    const c = ax * bz - bx * az;
    area += c / 2;
    cx += ((ax + bx) * c) / 6;
    cz += ((az + bz) * c) / 6;
    length += Math.hypot(bx - ax, bz - az);
    box.minX = Math.min(box.minX, pts[i * 2]!);
    box.maxX = Math.max(box.maxX, pts[i * 2]!);
    box.minZ = Math.min(box.minZ, pts[i * 2 + 1]!);
    box.maxZ = Math.max(box.maxZ, pts[i * 2 + 1]!);
  }
  const half = Math.max(...way.map(({ line }) => line.width / 2 + (line.shoulder ?? 0)));
  const round = (4 * Math.PI * Math.abs(area)) / length ** 2;
  if (length < LENGTH.min || (half < NARROW.half && length > NARROW.max)) return undefined;
  if (roads < ROADS.least || round < (roads < ROADS.uneven ? ROUND.sure : ROUND.least)) return undefined;
  const edge: number[] = [];
  let profiles = true;
  for (const { line, start } of way) {
    const ext = line.width / 2 + (line.shoulder ?? 0);
    const prof = line.profile;
    if (!prof || prof.length < 6) {
      profiles = false;
      continue;
    }
    // the inner edge as an offset to the line's left (the cross-fall counts from there)
    const u = area > 0 === start ? -ext : ext;
    const p = line.points;
    let s0 = 0;
    for (let i = 3; i + 2 < p.length; i += 3) {
      const dx = p[i]! - p[i - 3]!;
      const dz = p[i + 2]! - p[i - 1]!;
      const l = Math.hypot(dx, dz);
      if (!l) continue;
      const steps = Math.max(1, Math.round(l / EDGE_STEP));
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        edge.push(p[i - 3]! + dx * t + (dz / l) * u, heightAt(prof, s0 + l * t, u), p[i - 1]! + dz * t - (dx / l) * u, l / steps);
      }
      s0 += l;
    }
  }
  const x = ox + cx / area;
  const z = oz + cz / area;
  return { x, z, box, line: Float64Array.from(pts), half, edge: Float64Array.from(profiles ? edge : []) };
}

/** The road surface at station s of a profile (s, height, cross-fall per metre to the left), u to the left. */
function heightAt(p: readonly number[], s: number, u: number): number {
  let k = 3;
  while (k + 3 < p.length && p[k]! < s) k += 3;
  const d = p[k]! - p[k - 3]!;
  const t = d > 0 ? Math.max(0, Math.min(1, (s - p[k - 3]!) / d)) : 0;
  return p[k - 2]! + (p[k + 1]! - p[k - 2]!) * t + (p[k - 1]! + (p[k + 2]! - p[k - 1]!) * t) * u;
}

/** Whether (x, z) lies inside the ring's centreline, at least `margin` from it. */
export function insideRing(r: Ring, x: number, z: number, margin = 0): boolean {
  if (x < r.box.minX || x > r.box.maxX || z < r.box.minZ || z > r.box.maxZ) return false;
  const p = r.line;
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const [ax, az, bx, bz] = [p[j]!, p[j + 1]!, p[i]!, p[i + 1]!];
    if (az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)) inside = !inside;
    if (margin > 0) {
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(ax + dx * t - x, az + dz * t - z) < margin) return false;
    }
  }
  return inside;
}

/** The level ground at (x, z) on the island; undefined beside it (the road is there) and without driving profiles. */
export function levelAt(r: Ring, x: number, z: number): number | undefined {
  if (!r.edge.length || !insideRing(r, x, z, r.half)) return undefined;
  let sum = 0;
  let weight = 0;
  for (let i = 0; i < r.edge.length; i += 4) {
    const w = r.edge[i + 3]! / Math.max(1e-4, (r.edge[i]! - x) ** 2 + (r.edge[i + 2]! - z) ** 2);
    sum += w * r.edge[i + 1]!;
    weight += w;
  }
  return sum / weight - UNDER;
}

/** A tile of ground heights: a regular grid of (n + 1)² posts, row by row (world-package.ts `HeightField`). */
export interface HeightGrid {
  readonly x0: number;
  readonly z0: number;
  readonly dx: number;
  readonly dz: number;
  readonly n: number;
  readonly heights: ArrayLike<number>;
}

/** The posts of a tile that stand on an island: their indices, their own heights and those of the level ground. */
export interface IslandPosts {
  posts: number[];
  own: number[];
  level: number[];
}

export function islandPosts(r: Ring, g: HeightGrid): IslandPosts | undefined {
  const out: IslandPosts = { posts: [], own: [], level: [] };
  const from = (v: number, d: number) => Math.max(0, Math.ceil(v / d));
  const to = (v: number, d: number) => Math.min(g.n, Math.floor(v / d));
  for (let j = from(r.box.minZ - g.z0, g.dz); j <= to(r.box.maxZ - g.z0, g.dz); j++)
    for (let i = from(r.box.minX - g.x0, g.dx); i <= to(r.box.maxX - g.x0, g.dx); i++) {
      const y = levelAt(r, g.x0 + i * g.dx, g.z0 + j * g.dz);
      if (y === undefined) continue;
      const k = j * (g.n + 1) + i;
      out.posts.push(k);
      out.own.push(g.heights[k]!);
      out.level.push(y);
    }
  return out.posts.length ? out : undefined;
}

/** Side of the squares that `Islands` looks a place up in, m. */
const CELL = 64;

/** The rings found so far. One stays known when its road tile is unloaded: it is the same when the tile comes again. */
export class Islands {
  private readonly finder = new RingFinder();
  private readonly cells = new Map<string, Ring[]>();
  readonly rings: Ring[] = [];

  /** Adds a road tile; returns the rings that are new. */
  addTile(id: string, lines: readonly Line[]): Ring[] {
    const fresh = this.finder.addTile(id, lines).filter((r) => !this.at(r.x, r.z));
    for (const r of fresh) {
      this.rings.push(r);
      for (let cx = Math.floor(r.box.minX / CELL); cx <= Math.floor(r.box.maxX / CELL); cx++)
        for (let cz = Math.floor(r.box.minZ / CELL); cz <= Math.floor(r.box.maxZ / CELL); cz++) {
          const key = `${cx},${cz}`;
          const list = this.cells.get(key);
          if (list) list.push(r);
          else this.cells.set(key, [r]);
        }
    }
    return fresh;
  }

  removeTile(id: string): void {
    this.finder.removeTile(id);
  }

  /** The ring that (x, z) lies inside. */
  at(x: number, z: number): Ring | undefined {
    return this.cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`)?.find((r) => insideRing(r, x, z));
  }
}
