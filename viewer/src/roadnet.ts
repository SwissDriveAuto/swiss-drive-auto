/**
 * The road centrelines of a world package (`roads/lines/*.json`) with a
 * uniform grid over their segments, for the driving mode: which surface is
 * under a point, the ground the car drives on (the roads' driving profile,
 * blended into the terrain beside them; bridge decks; tunnel decks and the
 * tunnels' walls and roofs), the nearest road and its direction, and the
 * checkpoints of a run.
 */
import type { RoadCentreline, RoadJunction, RoadLinesFile, RoadSurface } from '../../tools/map/types.ts';
import { ROAD_LINES_FORMAT, twistPieces } from '../../tools/map/types.ts';
import { BOX_SLAB, BOX_WALL, halfWidthAt, roofAt, tubeSection, type TubeSection } from '../../tools/map/tunnels.ts';
import { joinTubes } from './tunnel-joints.ts';
import { exposed, railPush, sweptPush, uncovered, between, unfold, type Bridge, type Deck, type EdgePoint, type PathDeck, type Rail } from './bridge.ts';
import { HOLDS_FROM, holdOnPath, isHarmless, pathDeckAt, railedLine, wheelOnPath, type PathBody, type PathHold, type RailedSpan } from './path-rails.ts';
import type { Surface } from './vehicle.ts';
import { isFormat } from '../../tools/lib/format-id.ts';

/** A rectangle of the world frame (x east, z south), m. */
export interface Extent {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Segment {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  /** Half the drawn width, m. */
  half: number;
  /** Half the width of its class, m, where the drawn width was measured: what kind of street it is. */
  classHalf?: number;
  /** The class of its line (`RoadCentreline.kind`). */
  kind?: string;
  surface: RoadSurface;
  carried: boolean;
  line: number;
  /** Distance along the line at a, and the segment's length, m. */
  s0: number;
  length: number;
  /**
   * Lateral offsets (x, z) of the drawn road's stations at a and b, towards
   * the line's left, mitred at bends and joins as the package builds them:
   * the road surface is parameterised like the drawn quads, so its height has
   * no step where the nearest segment changes in a bend.
   */
  ma: [number, number];
  mb: [number, number];
  /** First and last segment of its line. */
  first: boolean;
  last: boolean;
  /** Whether the line stops dead at a / b (no other line there): the drawn round cap, which the ground reaches past the end. */
  capA?: boolean;
  capB?: boolean;
  /** In a tunnel: the tube around the road, and the tunnel's name. */
  tunnel?: { section: TubeSection; name?: string };
}

/** Where a road crosses over a tunnel: in the tunnel, or on the open ground (road, bridge, hill) over it. */
export type Level = 'tunnel' | 'open';

/** Where a point is inside a tunnel's tube: the deck under it, its lateral offset and the roof over it. */
export interface TubeHit {
  segment: Segment;
  deck: number;
  u: number;
  roof: number;
}

/** A point counts as in a tube from this far below its deck, m (a wheel dipping in). */
const TUBE_BELOW = 0.6;
/** Wheels this little above a tunnel's deck stand on it, whatever is above, m. */
const ON_TUBE_DECK = 0.5;
/** In the air a road or bridge at most this far above the wheels can still be landed on, m (one step of a fast fall). */
const LAND_REACH = 0.5;
/** Open ground covers a tunnel where it is at least this far above the deck, m, or a road: less is the hillside at a mouth, which the tunnel cuts open. */
const MIN_COVER = 2;
/** Roads that overlap at least this far apart cross over each other, m; less is a seam between them. */
const CROSS_GAP = 1;
/** Who is this near to the height of a road is on it, not on one over or under it, m. */
export const SAME_LEVEL = 1.5;
/** The walls stop what is within this far outside them (beyond, it is in the rock: the terrain's business), m. */
const WALL_BAND = 1.5;

const leftOf = (dx: number, dz: number): [number, number] => {
  const l = Math.hypot(dx, dz);
  return l > 0 ? [dz / l, -dx / l] : [0, 0];
};
/** Mitred offset between two unit normals (as tools/map/road-network.ts: at most twice the width). */
function mitre(n0: [number, number], n1: [number, number]): [number, number] {
  const mx = n0[0] + n1[0];
  const mz = n0[1] + n1[1];
  const l = Math.hypot(mx, mz);
  if (l < 1e-9) return n1;
  const k = 1 / Math.max((mx * n1[0] + mz * n1[1]) / l, 0.5);
  return [(mx / l) * k, (mz / l) * k];
}
/** Lines continuing each other within this turn are joined with a mitre (as in the package). */
const JOIN_TURN = Math.PI / 3;

/** A line's driving surface (absent in older packages): drawn half width with the shoulder, the profile knots, and where it is wider or narrower than that. */
interface LineSurface {
  ext: number;
  taper?: Taper;
  s: Float64Array;
  h: Float64Array;
  b: Float64Array;
}

/** By how much further each side of a line reaches than its half width, `by` at the distances `s` along it (types.ts, `taper`), and the most of it. */
interface Taper {
  s: Float64Array;
  by: Float64Array;
  most: number;
}

const taperOf = (l: RoadCentreline): Taper | undefined => {
  const t = l.taper;
  if (!Array.isArray(t) || t.length < 4) return undefined;
  const by = Float64Array.from({ length: t.length >> 1 }, (_, i) => t[i * 2 + 1]!);
  return { s: Float64Array.from(by, (_, i) => t[i * 2]!), by, most: Math.max(0, ...by) };
};

/** How much further each side of the road reaches at distance s along a line, m (linear between knots, held beyond the ends). */
function taperAt(p: LineSurface | undefined, s: number): number {
  const t = p?.taper;
  if (!t) return 0;
  let i = 1;
  while (i < t.s.length - 1 && t.s[i]! < s) i++;
  const d = t.s[i]! - t.s[i - 1]!;
  const k = d > 0 ? Math.max(0, Math.min(1, (s - t.s[i - 1]!) / d)) : 1;
  return t.by[i - 1]! + (t.by[i]! - t.by[i - 1]!) * k;
}

/** Beyond the drawn road the ground blends from the road's surface into the terrain over this distance, m. */
export const ROAD_BLEND = 2;

/** Road height and cross-fall at distance s along a line (linear between knots, held beyond the ends). */
function profileAt(p: LineSurface, s: number): { h: number; b: number } {
  const n = p.s.length;
  if (s <= p.s[0]!) return { h: p.h[0]!, b: p.b[0]! };
  if (s >= p.s[n - 1]!) return { h: p.h[n - 1]!, b: p.b[n - 1]! };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p.s[mid]! <= s) lo = mid;
    else hi = mid;
  }
  // older packages may repeat a station (a zero-length segment): take its first knot rather than divide by zero
  const d = p.s[hi]! - p.s[lo]!;
  const t = d > 0 ? (s - p.s[lo]!) / d : 0;
  return { h: p.h[lo]! + (p.h[hi]! - p.h[lo]!) * t, b: p.b[lo]! + (p.b[hi]! - p.b[lo]!) * t };
}

export interface RoadHit {
  segment: Segment;
  /** Closest point on the centreline. */
  x: number;
  z: number;
  /** Position along the segment, 0…1. */
  t: number;
  distance: number;
  /** Heading (the viewer's yaw convention) along the segment from a to b. */
  yaw: number;
}

/** Surfaces in order of preference where ribbons overlap. */
const RANK: Record<RoadSurface, number> = { paved: 3, track: 2, path: 1 };
/** In a race a track or a path counts this far beside its edges, m: many are narrower than a vehicle. */
const RACE_MARGIN = 1.25;
/** Roads a car is placed on and checkpoints sit on: paved, or tracks at least this wide (m). */
export const DRIVABLE_WIDTH = 3;
/** A track or a path, paved ones too: every road is at least `DRIVABLE_WIDTH` wide. */
const hasRaceMargin = (s: Segment) => s.surface !== 'paved' || s.half * 2 < DRIVABLE_WIDTH;
export const isDrivable = (s: Segment) => s.surface === 'paved' || (s.surface === 'track' && s.half * 2 >= DRIVABLE_WIDTH);

/** A road or path this much lower than the bridge of a path, or more, passes under it and does not meet it, m. */
const JOINS_BELOW = 0.5;
/** The bridge of a path is asked for its railings when a vehicle is this near to its middle, m: half the widest one and half a car that stands across. */
const PATH_NEAR = 6;
/** Yaw of the direction (dx, dz): forward is (−sin yaw, −cos yaw). */
export const yawOf = (dx: number, dz: number) => Math.atan2(-dx, -dz);

/** Checks a parsed road lines file. */
export function checkRoadLines(json: unknown): RoadLinesFile {
  const f = json as Partial<RoadLinesFile> | null;
  if (!f || !isFormat(f.format, ROAD_LINES_FORMAT) || f.version !== 1 || !Array.isArray(f.lines)) throw new Error('roads: not a road lines file');
  return f as RoadLinesFile;
}

/** Heights of the ground at some points, m; undefined: they cannot be known; `later`: nor all the roads there, until the next tile comes. */
export type GroundHeights = readonly number[] | 'later' | undefined;

/** What one loaded road file (one tile of a world package) put into the network. */
interface TileParts {
  bridges: Segment[];
  /** Bridges of paths: too narrow for a road, or not for cars. */
  footbridges: Segment[];
  bounds: Extent;
  bridge?: Bridge;
  paths?: PathDeck[];
  segments: number[];
  lines: number[];
  junctions: number[];
  /** Where its tubes reach past their nodes, and the grid cells of each. */
  passages: { segment: Segment; cells: string[] }[];
}

/**
 * The road network the car drives on. It is made of road files that can be
 * added and removed while driving (`addTile`, `removeTile`): a world package
 * loads its road tiles around the player. The files of neighbouring tiles
 * cut their lines at the shared edge with the same points and say which ends
 * are real (`caps`, `endOffsets`), so the surface is continuous across them.
 */
export class RoadNetwork {
  /** Segments by index; removed ones are undefined (their index is reused). */
  readonly segments: (Segment | undefined)[] = [];
  readonly cell: number;
  /** Per line its driving surface, or undefined (older packages, or a line without a profile). */
  private readonly surfaces: (LineSurface | undefined)[] = [];
  /** Junction patches (flat x, y, z: centre, then the ring) and the grid cells they cover. */
  private readonly junctions: (Float64Array | undefined)[] = [];
  private readonly junctionGrid = new Map<string, number[]>();
  /** Per patch how far its ring is from its middle at most, m, squared. */
  private readonly junctionReach: number[] = [];
  private readonly grid = new Map<string, number[]>();
  /** How many segments in tunnels a cell has: most cells have none, and are asked about each tree and each parked car. */
  private readonly tubeCells = new Map<string, number>();
  /** Per cell the ends of tubes past a node where they meet others at an angle: tube, but no road. */
  private readonly passages = new Map<string, Segment[]>();
  private readonly tiles = new Map<string, TileParts>();
  private readonly free = { segments: [] as number[], lines: [] as number[], junctions: [] as number[] };
  private readonly bridgeOwners = new WeakMap<Segment, TileParts>();
  private readonly pathOwners = new WeakMap<Segment, TileParts>();
  /** Counts the files added and removed: who keeps what the network said looks again when it changed. */
  changes = 0;
  /** What lies on the roads and lifts who is on them (speed-tables.ts): how much at (x, z), where the ground without it is at `y`, m. */
  lift: ((x: number, z: number, y: number) => number) | undefined;
  /** Whether a place is paved without being a road: a runway or an apron (airport-ground.ts). */
  paved: ((x: number, z: number) => boolean) | undefined;
  /** The hard ground beside the roads, for races: squares, car parks, yards (world-package.ts `hardGroundAt`). */
  hardGround: ((x: number, z: number) => RoadSurface | undefined) | undefined;
  private profiled = 0;
  /** Segments of low tunnels with a flat roof. */
  private boxes = 0;
  /** Bounds of all segments ever added, world x/z. */
  readonly min = { x: Infinity, z: Infinity };
  readonly max = { x: -Infinity, z: -Infinity };

  /** The network of a parsed road lines file. */
  static fromFile(file: RoadLinesFile): RoadNetwork {
    return new RoadNetwork(file.lines, 32, file.junctions);
  }

  constructor(lines: readonly RoadCentreline[] = [], cell = 32, junctions: readonly RoadJunction[] = []) {
    this.cell = cell;
    if (lines.length || junctions.length) this.addTile('', { lines, junctions });
  }

  /** Whether the lines carry driving profiles; without them the car drives on the terrain and the bridge decks. */
  get hasProfiles(): boolean {
    return this.profiled > 0;
  }

  /** Ids of the road files in the network. */
  get tileIds(): string[] {
    return [...this.tiles.keys()];
  }

  hasTile(id: string): boolean {
    return this.tiles.has(id);
  }

  /** Number of segments in the network. */
  get segmentCount(): number {
    return this.segments.length - this.free.segments.length;
  }

  /** Adds the lines and junction patches of one road file under `id` (replacing what was there under that id). */
  addTile(id: string, file: { lines: readonly RoadCentreline[]; junctions?: readonly RoadJunction[] }): void {
    if (this.tiles.has(id)) this.removeTile(id);
    this.changes++;
    const bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    const parts: TileParts = { bounds, bridges: [], footbridges: [], segments: [], lines: [], junctions: [], passages: [] };
    this.tiles.set(id, parts);
    const cell = this.cell;
    for (const j of file.junctions ?? []) {
      if (!Array.isArray(j.points) || j.points.length < 12) continue;
      const i = this.slot(this.junctions, this.free.junctions, Float64Array.from(j.points));
      parts.junctions.push(i);
      let x0 = Infinity;
      let x1 = -Infinity;
      let z0 = Infinity;
      let z1 = -Infinity;
      let reach = 0;
      for (let k = 0; k < j.points.length; k += 3) {
        reach = Math.max(reach, (j.points[k]! - j.points[0]!) ** 2 + (j.points[k + 2]! - j.points[2]!) ** 2);
        x0 = Math.min(x0, j.points[k]!);
        x1 = Math.max(x1, j.points[k]!);
        z0 = Math.min(z0, j.points[k + 2]!);
        z1 = Math.max(z1, j.points[k + 2]!);
      }
      this.junctionReach[i] = reach * 1.001 + 1e-6;
      bounds.minX = Math.min(bounds.minX, x0);
      bounds.minZ = Math.min(bounds.minZ, z0);
      bounds.maxX = Math.max(bounds.maxX, x1);
      bounds.maxZ = Math.max(bounds.maxZ, z1);
      for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++)
        for (let cz = Math.floor(z0 / cell); cz <= Math.floor(z1 / cell); cz++) {
          const k = this.key(cx, cz);
          const list = this.junctionGrid.get(k);
          if (list) list.push(i);
          else this.junctionGrid.set(k, [i]);
        }
    }
    const lines = file.lines;
    const ends: { line: number; offs: [number, number][]; normals: [number, number][] }[] = [];
    const added: Segment[] = [];
    lines.forEach((l, k) => {
      const p = l.points;
      const prof = Array.isArray(l.profile) && l.profile.length >= 6 ? l.profile : undefined;
      const ext = l.width / 2 + (l.shoulder ?? 0);
      const taper = taperOf(l);
      const tunnel = l.tunnel ? { section: tubeSection(l.width, l.shoulder ?? 0, l.tunnel.roof, l.tunnel.walkway), ...(l.tunnel.name ? { name: l.tunnel.name } : {}) } : undefined;
      const line = this.slot(
        this.surfaces,
        this.free.lines,
        prof && {
          ext,
          ...(taper ? { taper } : {}),
          s: Float64Array.from({ length: prof.length / 3 }, (_, i) => prof[i * 3]!),
          h: Float64Array.from({ length: prof.length / 3 }, (_, i) => prof[i * 3 + 1]!),
          b: Float64Array.from({ length: prof.length / 3 }, (_, i) => prof[i * 3 + 2]!),
        },
      );
      parts.lines.push(line);
      if (prof) this.profiled++;
      // station offsets: left normals, mitred at inner vertices; the ends get theirs below (joins)
      const n = p.length / 3;
      const normals = Array.from({ length: n - 1 }, (_, i) => leftOf(p[i * 3 + 3]! - p[i * 3]!, p[i * 3 + 5]! - p[i * 3 + 2]!));
      const offs = Array.from({ length: n }, (_, i) => (i === 0 ? normals[0]! : i === n - 1 ? normals[n - 2]! : mitre(normals[i - 1]!, normals[i]!)));
      // the file may give the end offsets (joins) itself
      const given = l.endOffsets;
      if (given?.[0]) offs[0] = [given[0][0], given[0][1]];
      if (given?.[1] && n > 1) offs[n - 1] = [given[1][0], given[1][1]];
      ends.push({ line: k, offs, normals });
      let s0 = 0;
      for (let i = 3; i + 2 < p.length; i += 3) {
        const q = i / 3 - 1;
        const length = Math.hypot(p[i]! - p[i - 3]!, p[i + 2]! - p[i - 1]!);
        const s: Segment = {
          ax: p[i - 3]!,
          ay: p[i - 2]!,
          az: p[i - 1]!,
          bx: p[i]!,
          by: p[i + 1]!,
          bz: p[i + 2]!,
          half: l.width / 2,
          ...(l.classWidth !== undefined ? { classHalf: l.classWidth / 2 } : {}),
          kind: l.kind,
          surface: l.surface,
          carried: l.carried,
          line,
          s0,
          length,
          ma: offs[q]!,
          mb: offs[q + 1]!,
          first: q === 0,
          last: q === n - 2,
        };
        s0 += length;
        if (length === 0) continue;
        if (tunnel) {
          s.tunnel = tunnel;
          if (tunnel.section.rise === 0) this.boxes++;
        }
        if (q === 0 && l.caps) s.capA = l.caps[0];
        if (q === n - 2 && l.caps) s.capB = l.caps[1];
        const pad = this.padOf(s);
        bounds.minX = Math.min(bounds.minX, s.ax - pad, s.bx - pad);
        bounds.maxX = Math.max(bounds.maxX, s.ax + pad, s.bx + pad);
        bounds.minZ = Math.min(bounds.minZ, s.az - pad, s.bz - pad);
        bounds.maxZ = Math.max(bounds.maxZ, s.az + pad, s.bz + pad);
        parts.segments.push(this.add(s, pad));
        if (s.carried && !s.tunnel && isDrivable(s) && s.half * 2 >= DRIVABLE_WIDTH) {
          parts.bridges.push(s);
          this.bridgeOwners.set(s, parts);
        } else if (s.carried && !s.tunnel) {
          parts.footbridges.push(s);
          this.pathOwners.set(s, parts);
        }
        added.push(s);
      }
    });
    this.invalidateBridges(bounds);
    // files without end information (older packages): joins and dead ends from the lines of this file
    const local = (k: number) => parts.lines[k]!;
    this.joinEnds(
      lines,
      ends.filter((e) => !lines[e.line]!.endOffsets),
      added,
      local,
    );
    const endKey = (x: number, z: number) => `${Math.round(x * 50)},${Math.round(z * 50)}`;
    const meeting = new Map<string, number>();
    for (const l of lines) {
      const p = l.points;
      if (p.length < 6) continue;
      for (const k of [0, p.length - 3]) meeting.set(endKey(p[k]!, p[k + 2]!), (meeting.get(endKey(p[k]!, p[k + 2]!)) ?? 0) + 1);
    }
    for (const s of added) {
      // dead ends: only there does a line's ground reach past its end (elsewhere the next line or the junction patch takes over)
      if (s.first && s.capA === undefined) s.capA = meeting.get(endKey(s.ax, s.az)) === 1;
      if (s.last && s.capB === undefined) s.capB = meeting.get(endKey(s.bx, s.bz)) === 1;
    }
    for (const t of joinTubes(lines))
      for (const k of [0, 1] as const) {
        const past = t.past[k];
        if (!past) continue;
        const [a, b] = k ? t.stations.slice(-2) : t.stations;
        const l = lines[t.line]!;
        const m: [number, number] = k ? [a!.nx, a!.nz] : [b!.nx, b!.nz];
        const s: Segment = {
          ax: a!.x, ay: a!.y, az: a!.z, bx: b!.x, by: b!.y, bz: b!.z,
          half: l.width / 2, surface: l.surface, carried: l.carried, line: local(t.line), s0: a!.s, length: past, ma: m, mb: m, first: false, last: false,
          tunnel: { section: t.sec, ...(l.tunnel!.name ? { name: l.tunnel!.name } : {}) },
        };
        const cells: string[] = [];
        this.forCells(s, t.sec.halfWidth + WALL_BAND, (key) => {
          cells.push(key);
          const list = this.passages.get(key);
          if (list) list.push(s);
          else this.passages.set(key, [s]);
        });
        parts.passages.push({ segment: s, cells });
      }
  }

  /** Removes the lines and junctions of road file `id`. */
  removeTile(id: string): void {
    const parts = this.tiles.get(id);
    if (!parts) return;
    this.changes++;
    this.tiles.delete(id);
    this.invalidateBridges(parts.bounds);
    for (const { segment, cells } of parts.passages)
      for (const k of cells) {
        const list = this.passages.get(k)!.filter((s) => s !== segment);
        if (list.length) this.passages.set(k, list);
        else this.passages.delete(k);
      }
    const c = this.cell;
    for (const i of parts.segments) {
      const s = this.segments[i]!;
      const pad = this.padOf(s);
      this.forCells(s, pad, (k) => {
        const list = this.grid.get(k);
        if (!list) return;
        const at = list.indexOf(i);
        if (at >= 0) list.splice(at, 1);
        if (!list.length) this.grid.delete(k);
        if (!s.tunnel) return;
        const tubes = this.tubeCells.get(k)! - 1;
        if (tubes) this.tubeCells.set(k, tubes);
        else this.tubeCells.delete(k);
      });
      if (s.tunnel?.section.rise === 0) this.boxes--;
      this.segments[i] = undefined;
      this.free.segments.push(i);
    }
    for (const i of parts.lines) {
      if (this.surfaces[i]) this.profiled--;
      this.surfaces[i] = undefined;
      this.free.lines.push(i);
    }
    for (const i of parts.junctions) {
      const p = this.junctions[i]!;
      let x0 = Infinity;
      let x1 = -Infinity;
      let z0 = Infinity;
      let z1 = -Infinity;
      for (let k = 0; k < p.length; k += 3) {
        x0 = Math.min(x0, p[k]!);
        x1 = Math.max(x1, p[k]!);
        z0 = Math.min(z0, p[k + 2]!);
        z1 = Math.max(z1, p[k + 2]!);
      }
      for (let cx = Math.floor(x0 / c); cx <= Math.floor(x1 / c); cx++)
        for (let cz = Math.floor(z0 / c); cz <= Math.floor(z1 / c); cz++) {
          const k = this.key(cx, cz);
          const list = this.junctionGrid.get(k);
          if (!list) continue;
          const at = list.indexOf(i);
          if (at >= 0) list.splice(at, 1);
          if (!list.length) this.junctionGrid.delete(k);
        }
      this.junctions[i] = undefined;
      this.free.junctions.push(i);
    }
  }

  /** How far around a segment its grid cells reach: the blend beside the drawn road, or a tunnel's walls and their band. */
  private padOf(s: Segment): number {
    const surf = this.surfaces[s.line];
    const ext = surf && surf.ext + (surf.taper?.most ?? 0);
    const road = ext !== undefined ? ext + ROAD_BLEND : s.half;
    if (s.carried && !s.tunnel) return Math.max(road, (ext ?? s.half) * 2 + 1);
    return s.tunnel ? Math.max(road, s.tunnel.section.halfWidth + WALL_BAND) : road;
  }

  /** Puts `value` in a free slot of `list` (or at its end) and returns the index. */
  private slot<T>(list: T[], free: number[], value: T): number {
    const i = free.pop();
    if (i === undefined) return list.push(value) - 1;
    list[i] = value;
    return i;
  }

  /** Where exactly two line ends meet and continue within JOIN_TURN, both end stations get the same mitred offset. */
  private joinEnds(lines: readonly RoadCentreline[], ends: { line: number; offs: [number, number][]; normals: [number, number][] }[], added: readonly Segment[], local: (k: number) => number): void {
    const at = new Map<string, { line: number; atStart: boolean }[]>();
    const byLine = new Map(ends.map((e) => [e.line, e]));
    for (const e of ends) {
      const p = lines[e.line]!.points;
      if (p.length < 6) continue;
      for (const [atStart, k] of [
        [true, 0],
        [false, p.length - 3],
      ] as const) {
        const key = `${Math.round(p[k]! * 50)},${Math.round(p[k + 2]! * 50)}`;
        at.set(key, [...(at.get(key) ?? []), { line: e.line, atStart }]);
      }
    }
    for (const pair of at.values()) {
      if (pair.length !== 2) continue;
      const [e1, e2] = pair as [{ line: number; atStart: boolean }, { line: number; atStart: boolean }];
      // unit directions leaving the node along each line
      const out = (e: { line: number; atStart: boolean }): [number, number] => {
        const nr = byLine.get(e.line)!.normals;
        const m = e.atStart ? nr[0]! : nr[nr.length - 1]!;
        // the direction of the line is (−nz, nx) for the left normal (nx, nz) = (dz, −dx)
        const d: [number, number] = [-m[1], m[0]];
        return e.atStart ? d : [-d[0], -d[1]];
      };
      const o1 = out(e1);
      const o2 = out(e2);
      if (Math.acos(Math.max(-1, Math.min(1, -(o1[0] * o2[0] + o1[1] * o2[1])))) > JOIN_TURN) continue;
      const nIn = leftOf(-o1[0], -o1[1]);
      const nOut = leftOf(o2[0], o2[1]);
      const off = mitre(nIn, nOut);
      const neg: [number, number] = [-off[0], -off[1]];
      for (const [e, o] of [
        [e1, e1.atStart ? neg : off],
        [e2, e2.atStart ? off : neg],
      ] as const) {
        const line = local(e.line);
        for (const s of added) {
          if (s.line !== line) continue;
          if (e.atStart && s.first) s.ma = o;
          if (!e.atStart && s.last) s.mb = o;
        }
      }
    }
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  private forCells(s: Segment, pad: number, fn: (key: string) => void): void {
    const c = this.cell;
    for (let cx = Math.floor((Math.min(s.ax, s.bx) - pad) / c); cx <= Math.floor((Math.max(s.ax, s.bx) + pad) / c); cx++)
      for (let cz = Math.floor((Math.min(s.az, s.bz) - pad) / c); cz <= Math.floor((Math.max(s.az, s.bz) + pad) / c); cz++) fn(this.key(cx, cz));
  }

  private add(s: Segment, pad: number): number {
    const i = this.slot(this.segments, this.free.segments, s);
    this.forCells(s, pad, (k) => {
      const list = this.grid.get(k);
      if (list) list.push(i);
      else this.grid.set(k, [i]);
      if (s.tunnel) this.tubeCells.set(k, (this.tubeCells.get(k) ?? 0) + 1);
    });
    this.min.x = Math.min(this.min.x, s.ax, s.bx);
    this.min.z = Math.min(this.min.z, s.az, s.bz);
    this.max.x = Math.max(this.max.x, s.ax, s.bx);
    this.max.z = Math.max(this.max.z, s.az, s.bz);
    return i;
  }

  /** Calls `fn` once for each segment whose cells meet the square of half side `r` around (x, z). */
  forEachNear(x: number, z: number, r: number, fn: (s: Segment) => void): void {
    const c = this.cell;
    const seen = new Set<number>();
    for (let cx = Math.floor((x - r) / c); cx <= Math.floor((x + r) / c); cx++)
      for (let cz = Math.floor((z - r) / c); cz <= Math.floor((z + r) / c); cz++)
        for (const i of this.grid.get(this.key(cx, cz)) ?? []) {
          if (seen.has(i)) continue;
          seen.add(i);
          fn(this.segments[i]!);
        }
  }

  /** `forEachNear` for the tubes only, then their ends past the nodes where they meet (no road is there, `passage`). */
  forEachTube(x: number, z: number, r: number, fn: (s: Segment & { tunnel: NonNullable<Segment['tunnel']> }, passage: boolean) => void): void {
    if (!this.tubesNear(x, z, r)) return;
    this.forEachNear(x, z, r, (s) => void (s.tunnel && fn(s as Parameters<typeof fn>[0], false)));
    if (!this.passages.size) return;
    const c = this.cell;
    const seen = new Set<Segment>();
    for (let cx = Math.floor((x - r) / c); cx <= Math.floor((x + r) / c); cx++)
      for (let cz = Math.floor((z - r) / c); cz <= Math.floor((z + r) / c); cz++) for (const s of this.passages.get(this.key(cx, cz)) ?? []) seen.add(s);
    for (const s of seen) fn(s as Parameters<typeof fn>[0], true);
  }

  /** Whether `forEachTube` may find anything within `r` m of (x, z). */
  tubesNear(x: number, z: number, r = 0): boolean {
    if (!this.tubeCells.size && !this.passages.size) return false;
    const c = this.cell;
    for (let cx = Math.floor((x - r) / c); cx <= Math.floor((x + r) / c); cx++)
      for (let cz = Math.floor((z - r) / c); cz <= Math.floor((z + r) / c); cz++) {
        const key = this.key(cx, cz);
        if (this.tubeCells.has(key) || this.passages.has(key)) return true;
      }
    return false;
  }

  /** Closest point of segment `s` to (x, z). */
  static project(s: Segment, x: number, z: number): RoadHit {
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz)));
    const px = s.ax + dx * t;
    const pz = s.az + dz * t;
    return { segment: s, x: px, z: pz, t, distance: Math.hypot(x - px, z - pz), yaw: yawOf(dx, dz) };
  }

  /**
   * The surface at (x, z): the best road ribbon covering it, else the paved ground of an airport or open ground.
   * In a `race` also what is hard beside the roads (`hardGround`), and tracks and paths, paved ones too, reach `RACE_MARGIN` farther.
   */
  surfaceAt(x: number, z: number, race = false): Surface {
    let best: RoadSurface | undefined;
    const margin = race ? RACE_MARGIN : 0;
    this.forEachNear(x, z, margin, (s) => {
      if (best && RANK[s.surface] <= RANK[best]) return;
      const { t, distance } = RoadNetwork.project(s, x, z);
      if (distance <= s.half + this.widerAt(s, t) + (hasRaceMargin(s) ? margin : 0)) best = s.surface;
    });
    if (best === 'paved' || this.paved?.(x, z)) return 'paved';
    const hard = race ? this.hardGround?.(x, z) : undefined;
    return (hard === 'paved' ? hard : (best ?? hard)) ?? 'off';
  }

  /**
   * The ground the car drives on at (x, z), given the terrain height there
   * and the height `nearY` of the car's wheels. With driving profiles: on a
   * road (within its drawn width and shoulder) the road's surface (profile
   * plus cross-fall), blending into the terrain over ROAD_BLEND m beside it;
   * on a junction patch the patch as drawn; where roads overlap, the one
   * drawn on top (paved over unpaved, then the wider; else the nearest), of those at the wheels when others
   * cross far above or below. In a tunnel its deck; over a low tunnel the
   * `level` that a vehicle keeps, or the wheels, choose (`tunnelAt`). A bridge deck within
   * `reach` above the wheels wins over the ground below it. A junction or a
   * road that is not marked as a bridge, but stands more than `reach` above
   * the wheels and the terrain, is overhead: the car drives under it. Without
   * profiles (older packages): the terrain, or a bridge deck above it.
   */
  groundAt(x: number, z: number, nearY: number, terrain: number | undefined, reach = 1.5, level?: Level, airborne = false): number | undefined {
    // in a tunnel the deck is the ground, whatever the terrain far above
    const tube = this.tunnelAt(x, z, nearY, terrain, reach, level, airborne);
    if (tube) return tube.deck;
    const bare = this.topKnown ? this.top : this.openAt(x, z, nearY, terrain, reach);
    const ground = bare !== undefined && this.lift ? bare + this.lift(x, z, bare) : bare;
    const slab = this.slabAt(x, z, nearY + LAND_REACH);
    return slab !== undefined && (ground === undefined || ground < slab) ? slab : ground;
  }

  /** The roof slab of a low tunnel's box under (x, z), at most at height y: it carries who is on it where it stands out of the ground. With `floor` also its floor, up to the outside of its walls: the ground is opened there. */
  slabAt(x: number, z: number, y: number, floor = false): number | undefined {
    let best: number | undefined;
    if (this.boxes)
      this.forEachTube(x, z, 0, (s) => {
        if (s.tunnel.section.rise !== 0) return;
        const at = RoadNetwork.station(s, x, z);
        if (!at || at.past || Math.abs(at.u) > s.tunnel.section.halfWidth + BOX_WALL) return;
        const deck = this.heightOn(s, at.t);
        const slab = deck + s.tunnel.section.height + BOX_SLAB;
        const top = floor && slab > y ? deck : slab;
        if (top <= y && (best === undefined || top > best)) best = top;
      });
    return best;
  }

  /** The flat roof of a low tunnel over someone in it at (x, z), y: a jump ends there. (An arch turns a body to its middle, `tunnelPush`.) */
  flatRoofAt(x: number, z: number, y: number): number | undefined {
    const tube = this.boxes ? this.tubeAt(x, z, y, TUBE_BELOW, true) : undefined;
    return tube?.segment.tunnel?.section.rise === 0 ? tube.roof : undefined;
  }

  /**
   * The tube that something at height y is in, as `tubeAt`, but not when it
   * is on the ground over the tube: the roof of a low underpass reaches above
   * the road that crosses it, so the tube's outline alone would drop a car on
   * that road into it. Who knows their `level` stays on it; else the nearer
   * one counts, and in the air (`airborne`, or a point high over its own ground) the first one below y.
   */
  tunnelAt(x: number, z: number, y: number, terrain: number | undefined, below = TUBE_BELOW, level?: Level, airborne = false): TubeHit | undefined {
    this.topKnown = false;
    const tube = this.tubeAt(x, z, y, below, level === 'tunnel');
    // at the wheels: also a mouth that a road over another tunnel leads into
    if (!tube || y < tube.deck + ON_TUBE_DECK) return tube;
    if (level === 'tunnel') {
      if (airborne || y < tube.deck + MIN_COVER) return tube;
      // on the ground far over the deck: out of its own tunnel, onto a road over another one, if there is one at the wheels
      if (y > tube.roof) return undefined;
      level = undefined;
      airborne = true;
    }
    let top = this.openAt(x, z, y, terrain);
    // a bridge over the road that is over the tunnel: that road stays in the choice
    const under = this.underDeck;
    if (top !== undefined && under !== undefined && top > y + LAND_REACH && under >= tube.deck + MIN_COVER && (airborne || y - under <= top - y)) {
      top = under;
      this.openRoad = this.underRoad;
    }
    if (top === undefined) return tube;
    const cover = top - tube.deck;
    if (cover < (this.openRoad ? ON_TUBE_DECK : MIN_COVER)) return tube;
    if (level === undefined && y < (airborne ? top - LAND_REACH : tube.deck + cover / 2)) return tube;
    this.top = top;
    this.topKnown = true;
    return undefined;
  }

  /**
   * The level of something at (x, z), y that was on level `last` before:
   * undefined away from the tunnels, so it is chosen again at the next mouth
   * or crossing.
   */
  levelAt(x: number, z: number, y: number, terrain: number | undefined, last?: Level, airborne = false): Level | undefined {
    if (!this.tubeAt(x, z, y, 1.5, last === 'tunnel')) return undefined;
    return this.tunnelAt(x, z, y, terrain, 1.5, last, airborne) ? 'tunnel' : 'open';
  }

  /**
   * Whether (x, z) at height y is on or over open ground that covers a
   * tunnel whose deck is at `deck`: the tunnel's walls are then under it.
   * With `roadOnly` only where a road is that ground.
   */
  coversTunnel(x: number, z: number, y: number, terrain: number | undefined, deck: number, roadOnly = false): boolean {
    const top = this.openAt(x, z, y, terrain);
    return top !== undefined && y >= top && top >= deck + MIN_COVER && (this.openRoad || !roadOnly);
  }

  /** The road over a tunnel whose deck is at `deck`, if (x, z) is on one for someone at about height y. */
  roadOverTunnel(x: number, z: number, y: number, terrain: number | undefined, deck: number): number | undefined {
    const top = this.openAt(x, z, y, terrain);
    return top !== undefined && this.openRoad && top >= deck + MIN_COVER ? top : undefined;
  }

  /** Whether the last `openAt` found a road (its drawn width, a junction or a bridge deck), not only the terrain or the blend beside a road. */
  private openRoad = false;
  /** The ground under the bridge deck that the last `openAt` found (undefined without one), and whether a road is on it. */
  private underDeck: number | undefined;
  private underRoad = false;
  /** The open ground that the last `tunnelAt` chose, when it looked for it. */
  private top: number | undefined;
  private topKnown = false;

  /** `groundAt` without the tunnels. */
  private openAt(x: number, z: number, nearY: number, terrain: number | undefined, reach = 1.5): number | undefined {
    if (!this.hasProfiles) {
      const deck = this.deckAt(x, z, nearY, reach);
      this.openRoad = deck !== undefined && (terrain === undefined || deck > terrain);
      this.underDeck = this.openRoad ? terrain : undefined;
      this.underRoad = false;
      return deck !== undefined && (terrain === undefined || deck > terrain) ? deck : terrain;
    }
    let deck: number | undefined;
    let best: { w: number; d: number; y: number; top: number; near: boolean } | undefined;
    const overhead = (y: number): boolean => terrain !== undefined && y > nearY + reach && y > terrain + reach;
    // not a junction inside the tunnel under the wheels either
    const patch = this.junctionAt(x, z, (y) => overhead(y) || (terrain !== undefined && y < nearY - reach && y < terrain - reach && this.tubeAt(x, z, y) !== undefined));
    if (patch !== undefined) best = { w: 1, d: 0, y: patch, top: Infinity, near: patch >= nearY - reach };
    this.forEachNear(x, z, 0, (s) => {
      const surf = this.surfaces[s.line];
      if (!surf || s.tunnel) return;
      const at = RoadNetwork.station(s, x, z);
      if (!at) return;
      const { t, u, d } = at;
      // a deck ends at its abutments (the road beyond carries on at its own grade)
      if (s.carried && at.past) return;
      const ext = surf.ext + this.widerAt(s, t);
      if (d > ext + (s.carried ? 0 : ROAD_BLEND)) return;
      const k = profileAt(surf, s.s0 + t * s.length);
      const y = k.h + k.b * Math.max(-ext, Math.min(ext, u));
      if (s.carried) {
        if (y <= nearY + reach && (deck === undefined || y > deck)) deck = y;
        return;
      }
      if ((patch !== undefined && best?.near) || overhead(y)) return;
      const w = d <= ext ? 1 : 1 - (d - ext) / ROAD_BLEND;
      // where roads overlap the car is on the one drawn on top (paved over unpaved, then the wider), else the nearest
      const top = w === 1 ? (s.surface === 'paved' ? 1000 : 0) + s.half : 0;
      // where one road crosses over another, the one at the wheels goes first (next to the mouth of a low underpass)
      const level = w === 1 && Math.abs(y - nearY) <= reach;
      if (best && level !== best.near && Math.abs(y - best.y) >= CROSS_GAP ? level : !best || top > best.top || (top === best.top && (w > best.w || (w === best.w && d < best.d)))) best = { w, d, y, top, near: level };
    });
    // without terrain (too steep to stand on) only the road itself carries the car
    const ground = terrain === undefined ? (best?.w === 1 ? best.y : undefined) : best ? terrain + best.w * (best.y - terrain) : terrain;
    // a deck at the wheels wins even under higher ground (a bridge leaving a tunnel mouth in the hillside)
    const onDeck = deck !== undefined && (ground === undefined || deck > ground || deck >= nearY - reach);
    this.underRoad = best?.w === 1;
    this.underDeck = onDeck ? ground : undefined;
    this.openRoad = onDeck || this.underRoad;
    return onDeck ? deck : ground;
  }

  /**
   * Where (x, z) lies in segment s's stretch of the drawn road: t along it
   * (0…1, on the station line through the point), u its lateral coordinate
   * (left positive, the drawn edge at ± ext) and d its distance from the road
   * for the blend (|u|; beyond the line's own ends the distance to the end).
   * Undefined when the point belongs to the neighbouring segment.
   */
  static station(s: Segment, x: number, z: number): { t: number; u: number; d: number; past?: boolean } | undefined {
    const abx = s.bx - s.ax;
    const abz = s.bz - s.az;
    const qx = x - s.ax;
    const qz = z - s.az;
    const dx = s.mb[0] - s.ma[0];
    const dz = s.mb[1] - s.ma[1];
    const cross = (ax: number, az: number, bx: number, bz: number) => ax * bz - az * bx;
    // p − a − t·ab is parallel to the station offset (1 − t)·ma + t·mb
    const qa = -cross(abx, abz, dx, dz);
    const qb = cross(qx, qz, dx, dz) - cross(abx, abz, s.ma[0], s.ma[1]);
    const qc = cross(qx, qz, s.ma[0], s.ma[1]);
    const lin = (qx * abx + qz * abz) / (s.length * s.length);
    let t: number;
    if (Math.abs(qa) < 1e-9) t = Math.abs(qb) > 1e-12 ? -qc / qb : lin;
    else {
      const disc = qb * qb - 4 * qa * qc;
      if (disc < 0) t = lin;
      else {
        const r = Math.sqrt(disc);
        const t1 = (-qb + r) / (2 * qa);
        const t2 = (-qb - r) / (2 * qa);
        t = Math.abs(t1 - lin) < Math.abs(t2 - lin) ? t1 : t2;
      }
    }
    const before = t < 0;
    const after = t > 1;
    if ((before && !s.capA) || (after && !s.capB)) return undefined;
    if (before || after) {
      // beyond the line's end: level, at the end's height and cross-fall
      t = before ? 0 : 1;
      const ex = before ? s.ax : s.bx;
      const ez = before ? s.az : s.bz;
      const [nx, nz] = before ? s.ma : s.mb;
      const nl = Math.hypot(nx, nz);
      return { t, u: ((x - ex) * nx + (z - ez) * nz) / (nl * nl), d: Math.hypot(x - ex, z - ez), past: true };
    }
    const ox = s.ma[0] + (s.mb[0] - s.ma[0]) * t;
    const oz = s.ma[1] + (s.mb[1] - s.ma[1]) * t;
    const u = ((qx - abx * t) * ox + (qz - abz * t) * oz) / (ox * ox + oz * oz);
    return { t, u, d: Math.abs(u) };
  }

  /**
   * The tunnel tube that (x, z) at height y is in: within its walls and
   * between its deck (less `below`) and its roof. Where tubes meet, the one
   * whose deck is highest (and still under y + below). `anyHeight`: also over
   * the roof (a wheel beside the middle, where the arch is lower).
   */
  tubeAt(x: number, z: number, y: number, below = TUBE_BELOW, anyHeight = false): TubeHit | undefined {
    let best: TubeHit | undefined;
    this.forEachTube(x, z, 0, (s, passage) => {
      // the end of a tube past its node is the ground only where no tube is
      if (passage && best) return;
      const at = RoadNetwork.station(s, x, z);
      if (!at || at.past) return;
      const sec = s.tunnel.section;
      if (Math.abs(at.u) > sec.halfWidth) return;
      const deck = this.heightOn(s, at.t);
      const roof = deck + roofAt(sec, at.u);
      if (y < deck - below || (y > roof && !anyHeight)) return;
      if (!best || deck > best.deck) best = { segment: s, deck, u: at.u, roof };
    });
    return best;
  }

  /** The roof over (x, z) when that point at height y is inside a tunnel, else undefined (the chase camera stays under it). */
  tunnelCeilingAt(x: number, z: number, y: number): number | undefined {
    return this.tubeAt(x, z, y)?.roof;
  }

  /**
   * Horizontal push that keeps a vertical capsule (axis at x, z from `lo` to
   * `hi`, `radius`) inside the tunnel tubes: undefined where it is clear of
   * the walls in some tube (tubes that meet, at junctions or forks, form one
   * space), else the smallest push back in from a wall it is within
   * WALL_BAND of, with the height of that tube's deck and the top of its slab
   * (a low tunnel's concrete box, else undefined). Away from every tube
   * (the open road, the rock) nothing.
   */
  tunnelPush(x: number, z: number, lo: number, hi: number, radius: number): { x: number; z: number; deck: number; slab?: number } | undefined {
    let push: { x: number; z: number; d: number; deck: number; slab?: number } | undefined;
    let inside = false;
    this.forEachTube(x, z, radius, (s) => {
      if (inside) return;
      const at = RoadNetwork.station(s, x, z);
      if (!at || at.past) return;
      const sec = s.tunnel.section;
      const deck = this.heightOn(s, at.t);
      // the capsule's height range must meet the tube's
      // (a flat roof may be lower than the middle of a vehicle's collision ball)
      if (hi < deck - TUBE_BELOW || (sec.rise === 0 ? lo - radius : lo) > deck + sec.height) return;
      const h = Math.max(0, Math.min(sec.height, hi - deck));
      const room = Math.max(0, halfWidthAt(sec, h) - radius);
      const au = Math.abs(at.u);
      if (au <= room) {
        inside = true;
        return;
      }
      if (au > sec.halfWidth + WALL_BAND) return;
      // beside a box that stands out of the ground its wall keeps out
      const outside = sec.rise === 0 && au > sec.halfWidth + BOX_WALL / 2;
      const d = outside ? au - sec.halfWidth - BOX_WALL - radius : au - room;
      if (outside && d >= 0) return;
      if (push && Math.abs(push.d) <= Math.abs(d)) return;
      // back towards the centreline: along the station's left offset, against the side the point is on
      const ox = s.ma[0] + (s.mb[0] - s.ma[0]) * at.t;
      const oz = s.ma[1] + (s.mb[1] - s.ma[1]) * at.t;
      const ol = Math.hypot(ox, oz) || 1;
      const k = (-Math.sign(at.u) * d) / ol;
      push = { x: ox * k, z: oz * k, d, deck, ...(sec.rise === 0 ? { slab: deck + sec.height + BOX_SLAB } : {}) };
    });
    return inside || !push ? undefined : { x: push.x, z: push.z, deck: push.deck, ...(push.slab === undefined ? {} : { slab: push.slab }) };
  }

  /** The patch that `junctionAt` looked at last: the one it found, when it gives a height. */
  private patch = -1;

  /** Height of the junction patch over (x, z) (the fan triangle under it), or undefined; patches at a height that `skip` refuses are left out. */
  junctionAt(x: number, z: number, skip?: (y: number) => boolean): number | undefined {
    for (const i of this.junctionGrid.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell))) ?? []) {
      this.patch = i;
      const p = this.junctions[i];
      if (!p || (x - p[0]!) ** 2 + (z - p[2]!) ** 2 > this.junctionReach[i]!) continue;
      const n = p.length / 3 - 1;
      for (let k = 0; k < n; k++) {
        const a = 0;
        const b = 3 * (1 + k);
        const c = 3 * (1 + ((k + 1) % n));
        const d = (p[b + 2]! - p[c + 2]!) * (p[a]! - p[c]!) + (p[c]! - p[b]!) * (p[a + 2]! - p[c + 2]!);
        if (Math.abs(d) < 1e-9) continue;
        const w0 = ((p[b + 2]! - p[c + 2]!) * (x - p[c]!) + (p[c]! - p[b]!) * (z - p[c + 2]!)) / d;
        const w1 = ((p[c + 2]! - p[a + 2]!) * (x - p[c]!) + (p[a]! - p[c]!) * (z - p[c + 2]!)) / d;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
        const y = w0 * p[a + 1]! + w1 * p[b + 1]! + w2 * p[c + 1]!;
        if (!skip?.(y)) return y;
      }
    }
    return undefined;
  }

  /** Half the width of the road as drawn at distance `t` (0…1) along segment `s`, with its shoulder, m: a bridge's rails stand there. */
  drawnHalf(s: Segment, t: number): number {
    return (this.surfaces[s.line]?.ext ?? s.half) + this.widerAt(s, t);
  }

  /** How far the edge of the road is from its middle at distance `t` (0…1) along segment `s`, without the shoulder, m. */
  edgeOf(s: Segment, t: number): number {
    return s.half + this.widerAt(s, t);
  }

  /** The height of the road at distance `t` (0…1) along segment `s`, `u` m to the left of its middle. */
  surfaceOn(s: Segment, t: number, u: number): number {
    const surf = this.surfaces[s.line];
    if (!surf) return s.ay + (s.by - s.ay) * t;
    const { h, b } = profileAt(surf, s.s0 + t * s.length);
    return h + b * u;
  }

  /** Every junction patch (its middle, then its ring; x, y, z each) in the grid cells within `r` m of (x, z), once. */
  forEachJunction(x: number, z: number, r: number, fn: (patch: Float64Array) => void): void {
    const c = this.cell;
    const seen = new Set<number>();
    for (let cx = Math.floor((x - r) / c); cx <= Math.floor((x + r) / c); cx++)
      for (let cz = Math.floor((z - r) / c); cz <= Math.floor((z + r) / c); cz++) for (const i of this.junctionGrid.get(this.key(cx, cz)) ?? []) seen.add(i);
    for (const i of seen) fn(this.junctions[i]!);
  }

  /** How much further each side of the road reaches at distance `t` (0…1) along segment `s` than its half width, m (below 0: less far). */
  private widerAt(s: Segment, t: number): number {
    return taperAt(this.surfaces[s.line], s.s0 + t * s.length);
  }

  /** The road height at distance `t` (0…1) along segment `s`'s centreline: its profile, or the stored points. */
  heightOn(s: Segment, t: number): number {
    const surf = this.surfaces[s.line];
    return surf ? profileAt(surf, s.s0 + t * s.length).h : s.ay + (s.by - s.ay) * t;
  }

  /** Recompute openings on either side of a streamed boundary when neighbours change. */
  private invalidateBridges(changed: Extent): void {
    for (const tile of this.tiles.values()) {
      const b = tile.bounds;
      if (b.minX <= changed.maxX && b.maxX >= changed.minX && b.minZ <= changed.maxZ && b.maxZ >= changed.minZ) {
        delete tile.bridge;
        delete tile.paths;
      }
    }
  }

  private readonly rails = new WeakMap<Segment, Rail[]>();

  /** The bridges of a tile. An object of its own for each state of the roads: when it is another one, `pathDecks` changed too. */
  bridgeTile(id: string): Bridge | undefined {
    const tile = this.tiles.get(id);
    return tile && (tile.bridges.length || tile.footbridges.length) ? this.buildBridge(tile) : undefined;
  }

  private buildBridge(tile: TileParts): Bridge {
    if (tile.bridge) return tile.bridge;
    const bridge: Bridge = { slabs: [], rails: [] };
    for (const s of tile.bridges) {
      const { slabs, rails } = this.deckOf(s);
      this.rails.set(s, rails);
      bridge.slabs.push(...slabs);
      bridge.rails.push(...rails);
    }
    tile.bridge = bridge;
    return bridge;
  }

  /**
   * The bridges of the paths of a tile, worked out when asked for, which takes time: to draw them at most one tile in a
   * frame, or when a vehicle comes to one (`pathHold`).
   */
  pathDecks(id: string): readonly PathDeck[] {
    const tile = this.tiles.get(id);
    return tile ? this.buildPaths(tile) : [];
  }

  private buildPaths(tile: TileParts): readonly PathDeck[] {
    if (tile.paths) return tile.paths;
    const paths: PathDeck[] = [];
    for (let i = 0, j; i < tile.footbridges.length; i = j) {
      for (j = i + 1; tile.footbridges[j]?.line === tile.footbridges[i]!.line; ) j++;
      const line = tile.footbridges.slice(i, j);
      const parts = line.map((s) => this.deckOf(s, false).slabs);
      unfold(parts, line.map((s) => [(s.bx - s.ax) / s.length, (s.bz - s.az) / s.length]));
      const edges = line.map((s, k) => parts[k]!.map(this.pathRails(s)));
      const pieces = line.map((s, k): PathDeck => ({
        slabs: parts[k]!.flatMap((slab) => uncovered(slab, (x, y, z) => this.roadOver(s, x, y, z))),
        rails: edges[k]!.flat().filter(([p, q]) => p !== q).flatMap(([p, q]) => exposed(p, q, (at) => this.roadAcross(s, at, true))),
        width: s.half * 2, on: [], railsOn: [],
      }));
      const ends = [[line[0]!, true, pieces[0]!, parts[0]![0]!.slice(0, 2)], [line.at(-1)!, false, pieces.at(-1)!, parts.at(-1)!.at(-1)!.slice(2)]] as const;
      for (const [s, start, piece, corners] of ends) {
        const on = (start ? s.first : s.last) && this.deckGoesOn(s, start);
        if (on) piece.on.push(...corners);
        if (on !== 'straight') continue;
        const [left, right] = this.pathRails(s)(parts[start ? 0 : parts.length - 1]!.at(start ? 0 : -1)!);
        piece.railsOn.push(left![start ? 0 : 1], right![start ? 0 : 1]);
      }
      paths.push(...pieces);
      const solid = pieces.map(({ rails }, k) => {
        const points = [0, 1].flatMap((side) => {
          const all = edges[k]!.map((e) => e[side]!);
          return all.filter(([p, q]) => p === q && !this.roadAcross(line[k]!, p, true)).map(([p]) => ({ a: p, b: p, alone: all.every(([a, b]) => a === b) }));
        });
        return [...rails, ...points];
      });
      railedLine(line.map((s) => this.pathSpan(s)), solid, [this.pathGoesOn(line[0]!, true), this.pathGoesOn(line.at(-1)!, false)]).forEach((r, k) => this.railed.set(line[k]!, r));
    }
    tile.paths = paths;
    return paths;
  }

  /** Whether the bridge of another path goes on straight where segment `s` has the end of its line: not that of a road, which is wider. */
  private pathGoesOn(s: Segment, start: boolean): boolean {
    if (!(start ? s.first : s.last) || this.deckGoesOn(s, start) !== 'straight') return false;
    const [x, z] = start ? [s.ax, s.az] : [s.bx, s.bz];
    let on = false;
    this.forEachNear(x, z, 0, (o) => {
      if (o.line !== s.line && this.pathOwners.has(o) && ((o.first && Math.hypot(x - o.ax, z - o.az) < 0.03) || (o.last && Math.hypot(x - o.bx, z - o.bz) < 0.03))) on = true;
    });
    return on;
  }

  /** What holds a vehicle on the segments of the bridges of paths: of those whose tile has its `paths`. */
  private readonly railed = new WeakMap<Segment, RailedSpan>();

  private pathSpan(s: Segment): RailedSpan['span'] {
    return {
      ...s,
      at: (x, z) => {
        const at = RoadNetwork.station(s, x, z);
        return at?.past ? undefined : at;
      },
      heightAt: (t, u) => this.surfaceOn(s, t, u),
      halfAt: (t) => this.drawnHalf(s, t),
    };
  }

  /** The bridges of paths that are short and low hold nobody, as in a race (path-rails.ts); they are drawn as ever. */
  lowPathsOpen = false;
  /** The height of the finest ground of the map at each of the points, at once, or when it is read. Without it every bridge holds. */
  finestGround: ((points: readonly (readonly [x: number, z: number])[]) => GroundHeights | Promise<GroundHeights>) | undefined;
  /** Whether the bridge of a path is harmless: for good, while its ground is read, or the state of the roads (`changes`) in which a part of it was missing. */
  private readonly harmless = new WeakMap<Segment, boolean | 'reading' | number>();

  /** Whether the whole bridge of which segment `s` is a part is so short and low that it holds nobody in a race; undefined while that is not known. */
  private harmlessPath(s: Segment): boolean | undefined {
    const known = this.harmless.get(s);
    if (typeof known === 'boolean') return known;
    if (known === 'reading' || known === this.changes) return undefined;
    const { pieces, length, whole } = this.wholeBridge(s);
    const say = (answer: boolean | 'reading' | number) => void pieces.forEach((p) => this.harmless.set(p, answer));
    const isLong = length > HOLDS_FROM - 1e-6;
    if (isLong || !whole || !this.finestGround) {
      say(isLong || whole ? false : this.changes);
      return isLong || whole ? false : undefined;
    }
    const deck = pieces.flatMap((p) => this.deckPoints(p));
    const isLow = (ground: readonly number[] | undefined) => !!ground && isHarmless(deck.map(({ y }, i) => y - ground[i]!));
    const ground = this.finestGround(deck.map(({ x, z }) => [x, z] as const));
    if (ground === 'later') {
      say(this.changes);
      return undefined;
    }
    if (!(ground instanceof Promise)) {
      const low = isLow(ground);
      say(low);
      return low;
    }
    say('reading');
    // (unless nobody waited for it any longer: `holdAwaited`)
    const answer = (low: boolean) => void pieces.forEach((p) => this.harmless.get(p) === 'reading' && this.harmless.set(p, low));
    ground.then((heights) => answer(heights !== 'later' && isLow(heights)), () => answer(false));
    return undefined;
  }

  /** The pieces of bridges that join end to end with `s`, and their length together, m; those of a long one only until it is `HOLDS_FROM` long. `whole`: no end of it waits for the next tile. */
  private wholeBridge(s: Segment): { pieces: Segment[]; length: number; whole: boolean } {
    const pieces = [s];
    let length = 0;
    let whole = true;
    const ends = ({ ax, az, bx, bz }: Segment) => [`${ax},${az}`, `${bx},${bz}`].sort().join(' ');
    const counted = new Set<string>();
    for (const p of pieces) {
      // (one along the border of two tiles is in both)
      if (!counted.has(ends(p))) length += p.length;
      counted.add(ends(p));
      if (length > HOLDS_FROM) break;
      for (const [x, y, z, cap] of [[p.ax, p.ay, p.az, p.capA], [p.bx, p.by, p.bz, p.capB]] as const) {
        let met = !!cap;
        this.forEachNear(x, z, 0, (o) => {
          if (o === p) return;
          for (const [ox, oy, oz] of [[o.ax, o.ay, o.az], [o.bx, o.by, o.bz]] as const) {
            if (Math.hypot(ox - x, oz - z) >= 0.03) continue;
            if (Math.abs(oy - y) >= 0.3) continue;
            met = true;
            if (o.carried && !o.tunnel && !pieces.includes(o)) pieces.push(o);
          }
        });
        whole &&= met;
      }
    }
    return { pieces, length, whole };
  }

  /** Points of the deck of a segment at most 1 m apart along it: its middle and its two edges. */
  private deckPoints(s: Segment): { x: number; y: number; z: number }[] {
    const n = Math.ceil(s.length);
    return Array.from({ length: n + 1 }, (_, i) => i / n).flatMap((t) => {
      const half = this.drawnHalf(s, t);
      const [nx, nz] = [0, 1].map((k) => s.ma[k]! + (s.mb[k]! - s.ma[k]!) * t) as [number, number];
      return [-half, 0, half].map((u) => ({ x: s.ax + (s.bx - s.ax) * t + nx * u, y: this.surfaceOn(s, t, u), z: s.az + (s.bz - s.az) * t + nz * u }));
    });
  }

  /** Asks about the short bridges of paths within `ahead` m of (x, z) whether they are low, and says whether the ground of one within `near` m is still being read. */
  lowPathsAwaited(x: number, z: number, near: number, ahead: number): boolean {
    let awaited = false;
    this.forEachNear(x, z, ahead, (s) => {
      if (this.pathOwners.has(s) && this.harmlessPath(s) === undefined && this.harmless.get(s) === 'reading' && RoadNetwork.project(s, x, z).distance <= near) awaited = true;
    });
    return awaited;
  }

  /** The bridges of paths within `near` m of (x, z) whose ground is still being read hold, for good: nobody waits for it any longer. */
  holdAwaited(x: number, z: number, near: number): void {
    this.forEachNear(x, z, near, (s) => {
      if (this.harmless.get(s) === 'reading' && RoadNetwork.project(s, x, z).distance <= near) for (const p of this.wholeBridge(s).pieces) this.harmless.set(p, false);
    });
  }

  /** The railings of the bridges of paths near (x, z), where a vehicle may stand on them or come from beside them, also from (ox, oz). */
  private railedNear(x: number, z: number, ox = x, oz = z): RailedSpan[] {
    const near: RailedSpan[] = [];
    // (a cell lists what is up to the width of a bridge beside it)
    const cells = [this.grid.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell))) ?? []];
    const before = this.grid.get(this.key(Math.floor(ox / this.cell), Math.floor(oz / this.cell)));
    if (before && before !== cells[0]) cells.push(before.filter((i) => !cells[0]!.includes(i)));
    for (const list of cells) for (const i of list) {
      const s = this.segments[i]!;
      const tile = this.pathOwners.get(s);
      if (!tile || RoadNetwork.project(s, x, z).distance > PATH_NEAR || (this.lowPathsOpen && this.harmlessPath(s))) continue;
      this.buildPaths(tile);
      const railed = this.railed.get(s);
      if (railed) near.push(railed);
    }
    return near;
  }

  /** The railings of the bridges of paths hold a vehicle that moves from (ox, oz) to (x, z) at height y (path-rails.ts), by the same setting as the rails of roads. */
  pathHold(ox: number, oz: number, x: number, y: number, z: number, body: PathBody, dt: number): PathHold | undefined {
    if (!this.railsSolid) return undefined;
    const spans = this.railedNear(x, z, ox, oz);
    return spans.length ? holdOnPath(spans, ox, oz, x, y, z, body, dt) : undefined;
  }

  /** The height of the deck for the wheel at (wx, wz) of a vehicle with its middle at (x, z), y when that wheel is over the railing of the path's bridge that carries it; else undefined. */
  pathWheel(x: number, y: number, z: number, wx: number, wz: number): number | undefined {
    if (!this.railsSolid) return undefined;
    const spans = this.railedNear(x, z);
    return spans.length ? wheelOnPath(spans, x, y, z, wx, wz) : undefined;
  }

  /** The height of the bridge of a path that (x, z), y is on, or undefined. */
  pathDeckAt(x: number, y: number, z: number): number | undefined {
    return pathDeckAt(this.railedNear(x, z), x, y, z);
  }

  /** The lines of the railings of a slab of a path's bridge: its edges, and further in towards a narrower bridge that goes on. */
  private pathRails(s: Segment): (slab: Deck['slabs'][number]) => [EdgePoint, EdgePoint][] {
    const [start, end] = [s.first ? this.narrowing(s, true) : 0, s.last ? this.narrowing(s, false) : 0];
    if (!start && !end) return ([a, b, c, d]) => [[a, d], [b, c]];
    const taper = Math.min(5, s.length / 2);
    const inside = (p: EdgePoint, other: EdgePoint): EdgePoint => {
      const along = ((p.x - s.ax) * (s.bx - s.ax) + (p.z - s.az) * (s.bz - s.az)) / s.length;
      const inset = start * Math.min(1, Math.max(0, 1 - along / taper)) + end * Math.min(1, Math.max(0, 1 - (s.length - along) / taper));
      const width = Math.hypot(other.x - p.x, other.z - p.z);
      return inset && width ? { ...between(p, other, Math.min(0.5, inset / width)), nx: p.nx, nz: p.nz } : p;
    };
    return ([a, b, c, d]) => [[inside(a, b), inside(d, c)], [inside(b, a), inside(c, d)]];
  }

  /** Whether another bridge begins or ends where segment `s` of a bridge has the end of its line, and whether it goes on straight. */
  private deckGoesOn(s: Segment, start: boolean): 'straight' | 'turned' | undefined {
    const [x, y, z] = start ? [s.ax, s.ay, s.az] : [s.bx, s.by, s.bz];
    let on: 'straight' | 'turned' | undefined;
    this.forEachNear(x, z, 0, (other) => {
      if (s.line === other.line || !other.carried || other.tunnel || on === 'straight') return;
      const atA = other.first && Math.hypot(x - other.ax, z - other.az) < 0.03 && Math.abs(y - other.ay) < 0.3;
      const atB = other.last && Math.hypot(x - other.bx, z - other.bz) < 0.03 && Math.abs(y - other.by) < 0.3;
      if (!atA && !atB) return;
      const dot = (s.bx - s.ax) * (other.bx - other.ax) + (s.bz - s.az) * (other.bz - other.az);
      on = (start === atA ? -dot : dot) > 0.85 * s.length * other.length ? 'straight' : 'turned';
    });
    return on;
  }

  /** The pieces of the deck of one segment, and the rails along its edges where no road or path goes on, unless `railed` is false. */
  private deckOf(s: Segment, railed = true): Deck {
    const slabs: Deck['slabs'] = [];
    const rails: Rail[] = [];
    const profile = this.surfaces[s.line];
    const normal = leftOf(s.bx - s.ax, s.bz - s.az);
    const start = s.first ? this.narrowing(s, true) : 0;
    const end = s.last ? this.narrowing(s, false) : 0;
    const taper = Math.min(5, s.length / 2);
    const section = (t: number) => {
      const [nx, nz] = t === 0 ? s.ma : t === 1 ? s.mb : normal;
      const x = s.ax + t * (s.bx - s.ax);
      const z = s.az + t * (s.bz - s.az);
      const { h, b } = profile ? profileAt(profile, s.s0 + t * s.length) : { h: this.heightOn(s, t), b: 0 };
      // Ease into a narrower continuation on the wider deck, leaving the slab intact.
      const ext = this.drawnHalf(s, t);
      const inset = start * Math.max(0, 1 - t * s.length / taper) + end * Math.max(0, 1 - (1 - t) * s.length / taper);
      const point = (side: number) => ({
        x: x + side * nx * ext, y: h + side * b * ext, z: z + side * nz * ext,
        nx: side * nx, nz: side * nz, inset, bank: side * b,
      });
      return [point(1), point(-1)] as const;
    };
    function edge(p: EdgePoint & { inset: number; bank: number }): EdgePoint {
      return { x: p.x - p.nx * p.inset, z: p.z - p.nz * p.inset, y: p.y - p.bank * p.inset, nx: p.nx, nz: p.nz };
    }
    let prev = section(0);
    const append = (t: number) => {
      const next = section(t);
      slabs.push([prev[0], prev[1], next[1], next[0]]);
      if (railed) for (const side of [0, 1] as const) {
        const a = edge(prev[side]);
        const b = edge(next[side]);
        // A folded inside edge on a hairpin has no reliable outward side.
        if ((b.x - a.x) * (s.bx - s.ax) + (b.z - a.z) * (s.bz - s.az) <= 0) continue;
        rails.push(...exposed(a, b, (p) => this.roadAcross(s, p)));
      }
      prev = next;
    };
    // As in road-mesh.ts, split at the knots of the profile and the taper as well as polyline vertices.
    const cuts: number[] = [];
    if (start) cuts.push(taper);
    if (end) cuts.push(s.length - taper);
    if (profile) for (const k of [...profile.s, ...(profile.taper?.s ?? [])]) {
      const d = k - s.s0;
      if (d > 0.02 && d < s.length - 0.02) cuts.push(d);
    }
    const stations = [...new Set(cuts.sort((a, b) => a - b))].map((d) => d / s.length);
    stations.push(1);
    let from = 0;
    for (const t of stations) {
      // the planks of a path lie close over the road of the package, which has more pieces where the cross-fall changes
      const pieces = railed || !profile ? 1 : twistPieces(profileAt(profile, s.s0 + from * s.length).b, profileAt(profile, s.s0 + t * s.length).b, profile.ext);
      for (let i = 1; i < pieces; i++) append(from + ((t - from) * i) / pieces);
      append(t);
      from = t;
    }
    return { slabs, rails };
  }

  /** Only taper a simple two-way join, never across a fork or a crossing. */
  private narrowing(s: Segment, start: boolean): number {
    const x = start ? s.ax : s.bx;
    const z = start ? s.az : s.bz;
    const y = start ? s.ay : s.by;
    let count = 0;
    let inset = 0;
    this.forEachNear(x, z, 0, (other) => {
      if (s.line === other.line) return;
      const atA = other.first && Math.hypot(x - other.ax, z - other.az) < 0.03;
      const atB = other.last && Math.hypot(x - other.bx, z - other.bz) < 0.03;
      if ((!atA && !atB) || Math.abs(y - (atA ? other.ay : other.by)) > 0.3) return;
      count++;
      if (this.bridgeOwners.has(s) ? !this.bridgeOwners.has(other) : !other.carried || other.tunnel) return;
      const dot = (s.bx - s.ax) * (other.bx - other.ax) + (s.bz - s.az) * (other.bz - other.az);
      if ((start === atA ? -dot : dot) > 0.85 * s.length * other.length)
        inset = Math.max(0, this.drawnHalf(s, start ? 0 : 1) - this.drawnHalf(other, atA ? 0 : 1));
    });
    return count === 1 ? inset : 0;
  }

  /** Whether a road or a path on the ground covers the bridge of a path there: its line runs on to the middle of the road that it meets. */
  private roadOver(self: Segment, x: number, y: number, z: number): boolean {
    const patch = this.junctionAt(x, z);
    // (what is lower goes under the bridge)
    const meets = (h: number) => h > y - JOINS_BELOW && h < y + 1.5;
    const onPatch = patch !== undefined && meets(patch);
    let covered = false;
    this.forEachNear(x, z, 1.5, (s) => {
      if (covered || s.line === self.line || s.tunnel || (s.carried && !this.bridgeOwners.has(s))) return;
      const at = RoadNetwork.project(s, x, z);
      const station = RoadNetwork.station(s, x, z);
      if (at.distance > s.half + (onPatch ? 1.5 : 0) || (!onPatch && (!station || station.past))) return;
      if (meets(station && !station.past ? this.surfaceOn(s, station.t, station.u) : this.heightOn(s, at.t))) covered = true;
    });
    return covered;
  }

  /** `path`: for the railing of a path, by the heights that cut its deck (`roadOver`). The rails of roads are solid: theirs stay as they are. */
  private roadAcross(self: Segment, p: EdgePoint, path = false): boolean {
    const meets = (h: number) => h > p.y - (path ? JOINS_BELOW : 1.5) && h < p.y + 1.5;
    const patch = this.junctionAt(p.x, p.z);
    if (patch !== undefined && meets(patch)) return true;
    let blocked = false;
    this.forEachNear(p.x, p.z, 0, (s) => {
      if (blocked || s.line === self.line) return;
      const at = RoadNetwork.station(s, p.x, p.z);
      if (!at || at.past || at.d > this.drawnHalf(s, at.t) + 0.3) return;
      if (meets(path ? this.surfaceOn(s, at.t, at.u) : this.heightOn(s, at.t))) blocked = true;
    });
    return blocked;
  }

  /** The guardrails of bridges stop the vehicle, and the railings of the bridges of paths hold it (obstacles.ts `bridgeRails`); they are drawn either way. */
  railsSolid = true;

  railPush(x: number, y: number, z: number, radius: number, dx = 0, dz = 0) {
    return this.railsSolid ? sweptPush((px, pz) => this.railAt(px, y, pz, radius), x, z, radius, dx, dz) : undefined;
  }

  private railAt(x: number, y: number, z: number, radius: number) {
    const cell = this.grid.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
    if (!cell) return;
    for (const i of cell) {
      const s = this.segments[i]!;
      if (!s.carried) continue;
      const tile = this.bridgeOwners.get(s);
      if (!tile) continue;
      if (!tile.bridge) this.buildBridge(tile);
      for (const rail of this.rails.get(s) ?? []) {
        const push = railPush(rail, x, y, z, radius);
        if (push) return push;
      }
    }
    return;
  }

  /** Height of the highest bridge deck over (x, z) that is not more than `reach` above `nearY`, or undefined. */
  deckAt(x: number, z: number, nearY: number, reach = 1.5): number | undefined {
    let best: number | undefined;
    this.forEachNear(x, z, 0, (s) => {
      if (!s.carried) return;
      const h = RoadNetwork.project(s, x, z);
      if (h.distance > s.half + this.widerAt(s, h.t)) return;
      const y = this.heightOn(s, h.t);
      if (y <= nearY + reach && (best === undefined || y > best)) best = y;
    });
    return best;
  }

  /**
   * The nearest drivable road to (x, z) within `maxDistance`, or undefined.
   * Its `yaw` is turned to the side of the road closest to `preferYaw`.
   * With `nearY`, tunnels count only if their deck is about at that height
   * (someone on the hill, or on a road over an underpass, is not put into
   * the tunnel under it). `inTunnel`: nor do the roads that cross over the
   * tunnel at that height.
   */
  nearest(x: number, z: number, maxDistance = 500, preferYaw?: number, nearY?: number, inTunnel = false): RoadHit | undefined {
    let best: RoadHit | undefined;
    for (let r = Math.min(this.cell, maxDistance); ; r = Math.min(r * 2, maxDistance)) {
      this.forEachNear(x, z, r, (s) => {
        if (!isDrivable(s)) return;
        const h = RoadNetwork.project(s, x, z);
        if (s.tunnel && nearY !== undefined) {
          const deck = this.heightOn(s, h.t);
          if (nearY < deck - 3 || nearY >= deck + MIN_COVER) return;
        } else if (inTunnel && nearY !== undefined && this.heightOn(s, h.t) >= nearY + MIN_COVER && this.tubeAt(h.x, h.z, nearY, 3)) return;
        if (h.distance <= maxDistance && (!best || h.distance < best.distance)) best = h;
      });
      // a hit within r is the nearest overall: everything closer lies in the cells searched
      if ((best && best.distance <= r) || r >= maxDistance) break;
    }
    return best && RoadNetwork.turned(best, preferYaw);
  }

  /**
   * The drivable road that (x, z) lies on, as wide as it is drawn, and that is higher than `above`, or undefined: of
   * several levels the highest one, and there the nearest road; in the middle of a junction the nearest one that ends
   * there. Its `yaw` as with `nearest`.
   */
  highestAt(x: number, z: number, above: number, preferYaw?: number): RoadHit | undefined {
    const hits: { hit: RoadHit; y: number }[] = [];
    // the roads end at the edge of a junction: from its middle the one is looked for whose end touches it
    const middle = this.junctionAt(x, z, (y) => y <= above);
    const junction = middle === undefined ? undefined : this.patch;
    this.forEachNear(x, z, junction === undefined ? 0 : this.cell, (s) => {
      if (!isDrivable(s)) return;
      const hit = RoadNetwork.project(s, x, z);
      const y = this.heightOn(s, hit.t);
      // (what counts is how high one stands here: on a junction its own height, not that of the road where it ends)
      if (y <= above) return;
      if (hit.distance <= this.drawnHalf(s, hit.t)) hits.push({ hit, y });
      else if (middle !== undefined && this.touches(hit, y, x, z, junction)) hits.push({ hit, y: middle });
    });
    const top = Math.max(...hits.map((h) => h.y));
    const best = hits.filter((h) => h.y > top - CROSS_GAP).sort((a, b) => a.hit.distance - b.hit.distance)[0];
    return best && RoadNetwork.turned(best.hit, preferYaw);
  }

  /** Whether the road of `h`, at height `y` there, ends at the patch `junction`, which is over (x, z): at the height that the patch has there, also on a slope. */
  private touches(h: RoadHit, y: number, x: number, z: number, junction: number | undefined): boolean {
    return junction !== undefined && this.junctionAt(h.x + (x - h.x) * 0.05, h.z + (z - h.z) * 0.05, (j) => this.patch !== junction || Math.abs(j - y) >= CROSS_GAP) !== undefined;
  }

  /**
   * The nearest drivable road that (x, z) lies on, as wide as it is drawn, at about height `y`, or undefined; not one in a
   * tunnel. In the middle of a junction the nearest one that ends there. Its `yaw` as with `nearest`.
   */
  levelRoadAt(x: number, z: number, y: number, preferYaw?: number): RoadHit | undefined {
    let best: RoadHit | undefined;
    const junction = this.junctionAt(x, z, (j) => Math.abs(j - y) > SAME_LEVEL) === undefined ? undefined : this.patch;
    this.forEachNear(x, z, junction === undefined ? 0 : this.cell, (s) => {
      if (s.tunnel || !isDrivable(s)) return;
      const hit = RoadNetwork.project(s, x, z);
      const h = this.heightOn(s, hit.t);
      if (((hit.distance <= this.drawnHalf(s, hit.t) && Math.abs(h - y) <= SAME_LEVEL) || this.touches(hit, h, x, z, junction)) && (!best || hit.distance < best.distance)) best = hit;
    });
    return best && RoadNetwork.turned(best, preferYaw);
  }

  /** `hit` with its heading turned to the side of the road closest to `preferYaw`. */
  private static turned(hit: RoadHit, preferYaw: number | undefined): RoadHit {
    if (preferYaw !== undefined && Math.cos(hit.yaw - preferYaw) < 0) hit.yaw = Math.atan2(Math.sin(hit.yaw + Math.PI), Math.cos(hit.yaw + Math.PI));
    return hit;
  }
}
