/**
 * The guardrails, concrete barriers, noise barriers and fences beside the
 * roads of one tile (tools/map/README.md, "Guardrails, fences and noise
 * barriers"), for the layer of the walls.
 *
 * - **Mapped:** what OpenStreetMap has stands where it is mapped, moved off a
 *   road that is drawn wider, and open where a road goes through.
 * - **The rule for motorways:** OpenStreetMap has a barrier beside a few
 *   percent of them only, and nearly all of them have one. So each edge of a
 *   carriageway gets one: a guardrail, or what is mapped there. It stands at
 *   the drawn edge, where the rails of a bridge and the walls of a tunnel
 *   stand too, and is open where another road is on that level.
 *
 * As in walls.ts every rule looks at places, so two tiles agree on them; what
 * stands between two places belongs to the tile it lies in.
 */
import type { Mesh } from '../house/mesh.ts';
import type { Vec3 } from '../house/geometry.ts';
import { pad, type Polygon, type Rect } from '../lib/geometry.ts';
import { distance, footOf, type P } from '../lib/polyline.ts';
import type { MappedBarrier } from '../osm-additions/format.ts';
import { OpenRoads, within } from './beside-roads.ts';
import { directionAt, stationAt, surfaceAt, type NetLine, type P2, type RoadNetwork } from './road-network.ts';
import type { Origin, TerrainPosts } from './terrain.ts';
import { flareAt } from './tunnel-lanes.ts';
import { boxOf, clamp, hash, LEVEL, Near, polygonsNear, RoadsBeside, sidesFirst, smoothstep, touches, wallMesh, WALLS_MARGIN, type RoadBeside } from './walls.ts';
import { BARRIER_CODES, WALL_ATTRIBUTE, type BarrierKind, type BarrierPiece } from './world/walls-format.ts';

/** The shape of each kind across its line, m: its height over the ground where none is tagged, half its thickness at the foot and on the top, and how deep the foot goes. */
const SHAPES: Readonly<Record<BarrierKind, { height: number; foot: number; top: number; sunk: number }>> = {
  guardrail: { height: 0.75, foot: 0.05, top: 0.05, sunk: 0.6 },
  concrete: { height: 0.9, foot: 0.3, top: 0.1, sunk: 0.3 },
  noise: { height: 3, foot: 0.08, top: 0.08, sunk: 1 },
  fence: { height: 1.8, foot: 0.02, top: 0.02, sunk: 0.4 },
};
/** What is mapped stands at least so far from the drawn edge of a road, m: a guardrail right at it, a noise barrier and a fence behind the guardrail. */
const BESIDE: Readonly<Record<BarrierKind, number>> = { guardrail: SHAPES.guardrail.foot, concrete: SHAPES.concrete.foot, noise: 0.8, fence: 1 };
/** Farther from a road, m, it is not the road's (a fence comes from the cut with its motorway). */
const REACH: Readonly<Record<BarrierKind, number>> = { guardrail: 6, concrete: 6, noise: 10, fence: Infinity };
/** The farthest that a mapped barrier moves for a road that is drawn wider, m. */
const MOST_SHIFT = 4;
/** An opening is this much wider than the road that goes through, on each side, m. */
const GATE = 1;
/** A barrier that is mapped up to this far from the edge of a motorway, m, is the one of that edge, when it turns away by less than 25 degrees. */
const AT_EDGE = 3;
const PARALLEL = Math.cos((25 * Math.PI) / 180);
/** Between two directions of a motorway that are nearer to each other than this, m, there is one barrier in the middle, as long as the soft verges of the two only touch. */
const ONE_BETWEEN = 0.6;
const LEAST_BETWEEN = -0.8;
/** A wall this near stands for the barrier, m, when it is this high over the road. */
const WALL = { near: 0.8, noise: 1.5, high: 0.5 } as const;
/** Narrower tracks bring no barrier, m. */
const LEAST_ROAD = 2;
const STEP = 2;
/** What is left between two openings is no barrier when it is shorter than this, m. */
const SHORTEST = 12;
/** The end of a guardrail goes down into the ground over this length, by this much, m. */
const END = { length: 4, down: 0.8 } as const;
/** An end this near to another barrier, a wall, a bridge or a tunnel goes on there, m. */
const GOES_ON = 1.5;
/** How far a simplified barrier may lie from its places, m: beside a road, and on open ground. */
const TOLERANCE = { road: 0.03, ground: 0.12 } as const;

/** What the barriers of a tile are made from. */
export interface BarrierSite {
  mapped: readonly MappedBarrier[];
  net: RoadNetwork;
  /** The terrain as the roads are cut into it: posts over the tile and WALLS_MARGIN around it. */
  fitted: TerrainPosts;
  buildings: readonly Polygon[];
  /** Traffic islands, and the land inside roundabouts. */
  islands: readonly Polygon[];
  /** The top of a wall up to so far from a place (`WallsBuilt.topNear`). */
  wallNear?: (p: P2, reach: number) => number | undefined;
}

/** Why no barrier stands at a place: on a road (`onRoad`: more than it may move), at an opening, at a wall, a building, a bridge or a tunnel, or far from a road. */
export type Refused = 'crossing' | 'onRoad' | 'wall' | 'building' | 'structure' | 'away';

export interface BarrierNode {
  kind: 'barrier' | 'island-barrier';
  mesh: Mesh;
  sides: number;
  pieces: BarrierPiece[];
}

/** What a tile has, for the log of the build. */
export interface BarrierCounts {
  /** Metres in the tile: mapped by kind, and by the rule. */
  mapped: Partial<Record<BarrierKind, number>>;
  guessed: number;
  /** Places without one, STEP metres apart: those of the mapped ones, and of the rule. */
  left: Partial<Record<Refused, number>>;
  gaps: Partial<Record<Refused, number>>;
  /** The mapped ones that lie on a drawn road for most of their length: wrong data. */
  wrong: string[];
  triangles: number;
}
export interface BarriersBuilt extends Omit<BarrierCounts, 'triangles'> {
  nodes: BarrierNode[];
}

export const metresOf = (c: Pick<BarrierCounts, 'mapped' | 'guessed'>): number => Object.values(c.mapped).reduce((s, v) => s + v, c.guessed);

/** The barriers of a build in words, for the log. */
export function barriersLine(tiles: readonly BarrierCounts[]): string | undefined {
  const sum = (of: (c: BarrierCounts) => Readonly<Record<string, number>>): [string, number][] => {
    const all = new Map<string, number>();
    for (const t of tiles) for (const [k, v] of Object.entries(of(t))) all.set(k, (all.get(k) ?? 0) + v);
    return [...all];
  };
  if (!tiles.some((t) => metresOf(t) > 0)) return undefined;
  const words = (list: [string, number][], each: number): string => list.map(([k, v]) => `${k} ${Math.round(v * each)} m`).join(', ') || 'none';
  const wrong = [...new Set(tiles.flatMap((t) => t.wrong))];
  return `barriers: mapped ${words(sum((t) => t.mapped), 1)}; by the rule for motorways ${Math.round(tiles.reduce((s, t) => s + t.guessed, 0))} m; ${tiles.reduce((s, t) => s + t.triangles, 0)} triangles. Mapped, but left out: ${words(sum((t) => t.left), STEP)}. Open edges of motorways: ${words(sum((t) => t.gaps), STEP)}.${wrong.length ? ` Mapped on a road: ${wrong.join(', ')}` : ''}`;
}

/** A place along a barrier. */
interface Stop {
  at: P2;
  /** To the left across it, longer at a bend. */
  left: P2;
  /** The ground or the road there. */
  h: number;
  s: number;
  /** Why nothing stands there; `outside`: not looked at, `rule`: the edge of a motorway has it. */
  no?: Refused | 'outside' | 'rule' | undefined;
  kind: BarrierKind;
  osm?: string | undefined;
  height: number;
  island?: boolean;
  /** The one barrier between two directions. */
  between?: true;
}
interface Run {
  stops: Stop[];
  /** Whether its ends are ends: nothing goes on there. */
  free: [boolean, boolean];
}

const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const unit = ([e, n]: P2): P2 => {
  const l = Math.hypot(e, n) || 1;
  return [e / l, n / l];
};
const leftOf = ([e, n]: P2): P2 => [-n, e];
const lengthOf = (stops: readonly Stop[]): number => stops.reduce((l, s, i) => (i ? l + distance(stops[i - 1]!.at, s.at) : 0), 0);

/** One carriageway of a motorway or an expressway. */
const isMotorway = (l: NetLine): boolean => l.markings === 'motorway' || (l.kind === 'Autostrasse' && l.markings === 'lanes-edges');

/** For each line of a network the first line of its road, along the joins of two lines. */
function roadsOfNet(net: RoadNetwork): (l: NetLine) => NetLine {
  const first = new Map<NetLine, NetLine>();
  const find = (l: NetLine): NetLine => {
    let at = l;
    while (first.has(at)) at = first.get(at)!;
    return at;
  };
  for (const { kind, ends } of net.nodes) {
    if (kind !== 'join' || ends.length !== 2 || ends.some((e) => e.line < 0)) continue;
    const [a, b] = ends.map((e) => find(net.lines[e.line]!)) as [NetLine, NetLine];
    if (a !== b) first.set(a, b);
  }
  return find;
}

/** The barriers of a tile. */
export function buildBarriers(tile: Rect, origin: Origin, site: BarrierSite): BarriersBuilt {
  const read = pad(tile, WALLS_MARGIN);
  const roads = new RoadsBeside(site.net);
  const out: BarriersBuilt = { nodes: [], mapped: {}, guessed: 0, left: {}, gaps: {}, wrong: [] };
  const tracks = [...edgesOfMotorways(site, read, roads), ...mappedTracks(site, read, roads, out)];

  // ---- the stretches that stand
  const runs: Run[] = [];
  for (const { stops, crosses } of tracks) {
    let run: Stop[] | undefined;
    stops.forEach((s, i) => {
      if (s.no) run = undefined;
      else if (run && !crosses?.(stops[i - 1]!.at, s.at)) run.push(s);
      else runs.push({ stops: (run = [s]), free: [stops[i - 1]?.no !== 'outside', true] });
      const last = runs.at(-1);
      if (s.no === 'outside' && last && last.stops.at(-1) === stops[i - 1]) last.free[1] = false;
    });
  }
  const standing = new Near<{ run: Run; at: P2; h: number }>();
  for (const run of runs) for (const s of run.stops) standing.add(pad(boxOf([s.at]), GOES_ON), { run, at: s.at, h: s.h });
  for (const run of runs)
    for (const end of [0, 1] as const) {
      const { at, h } = run.stops.at(-end)!;
      run.free[end] &&=
        !standing.at(at).some((o) => o.run !== run && distance(o.at, at) < GOES_ON && Math.abs(o.h - h) < 1) &&
        !((site.wallNear?.(at, GOES_ON) ?? -Infinity) > h) &&
        !roads.at(at).some((r) => (r.line.carried || r.line.tunnel) && r.gap < 1 && Math.abs(surfaceAt(r.line, r.s, r.u) - h) < 2);
    }

  // ---- what of them lies in this tile
  const builders = new Map<BarrierNode['kind'], BarrierBuilder>();
  for (const { stops, free } of runs) {
    const long = lengthOf(stops);
    if (stops.length < 2 || (long < SHORTEST && free[0] && free[1])) continue;
    let along = 0;
    const lowered = stops.map((s, i): Stop => {
      if (i) along += distance(stops[i - 1]!.at, s.at);
      if (s.kind !== 'guardrail') return s;
      const near = Math.min(free[0] ? along : Infinity, free[1] ? long - along : Infinity);
      return near < END.length ? { ...s, h: s.h - END.down * (1 - near / END.length) } : s;
    });
    const same = (a: Stop, b: Stop): boolean => a.kind === b.kind && a.osm === b.osm && a.height === b.height && !a.island === !b.island;
    const mine = (i: number): boolean => {
      const [a, b] = [stops[i]!.at, stops[i + 1]!.at];
      const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      return m[0] >= tile.minE && m[0] < tile.maxE && m[1] >= tile.minN && m[1] < tile.maxN;
    };
    for (let i = 0; i + 1 < stops.length; ) {
      if (!mine(i)) {
        i++;
        continue;
      }
      const from = i;
      while (i + 1 < stops.length && mine(i) && same(stops[i]!, stops[from]!)) i++;
      const { kind, osm, island } = stops[from]!;
      const node = island ? 'island-barrier' : 'barrier';
      const builder = builders.get(node) ?? builders.set(node, new BarrierBuilder(origin)).get(node)!;
      const metres = builder.add(lowered.slice(from, i + 1), [from === 0 && free[0], i === stops.length - 1 && free[1]]);
      if (osm) out.mapped[kind] = (out.mapped[kind] ?? 0) + metres;
      else out.guessed += metres;
    }
  }
  out.nodes = [...builders].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([kind, b]) => (b.isEmpty ? [] : [{ kind, ...b.finish() }]));
  // (each place counts in the tile that it lies in)
  const inTile = (s: Stop): boolean => s.at[0] >= tile.minE && s.at[0] < tile.maxE && s.at[1] >= tile.minN && s.at[1] < tile.maxN;
  for (const { stops, rule } of tracks) for (const s of stops) if (s.no && s.no !== 'outside' && s.no !== 'rule' && inTile(s)) (rule ? out.gaps : out.left)[s.no] = ((rule ? out.gaps : out.left)[s.no] ?? 0) + 1;
  return out;
}

interface Track {
  stops: Stop[];
  /** Made by the rule for motorways. */
  rule?: true;
  /** Whether a road lies between two places. */
  crosses?: (a: P2, b: P2) => boolean;
}

/** The rule: a barrier along both edges of each carriageway of a motorway that lies on the ground. */
function edgesOfMotorways({ net, mapped, wallNear }: BarrierSite, read: Rect, roads: RoadsBeside): Track[] {
  const roadOf = roadsOfNet(net);
  const near = new Near<MappedBarrier>();
  for (const b of mapped) if (b.kind === 'guardrail' || b.kind === 'concrete') for (let i = 0; i + 1 < b.line.length; i++) near.add(pad(boxOf([b.line[i]!, b.line[i + 1]!].map(([e, n]): P2 => [e, n])), AT_EDGE), { ...b, line: [b.line[i]!, b.line[i + 1]!] });
  /** What is mapped at the edge `p` of a road that goes along `dir`. */
  const mappedAt = (p: P2, dir: P2): MappedBarrier | undefined => {
    let best: { b: MappedBarrier; d: number } | undefined;
    for (const b of near.at(p)) {
      const [x, y] = b.line as [P, P];
      const { d } = footOf(b.line, p);
      if (d < (best?.d ?? AT_EDGE) && Math.abs(dot(unit([y[0] - x[0], y[1] - x[1]]), dir)) > PARALLEL) best = { b, d };
    }
    return best?.b;
  };
  const sharesNode = (a: NetLine, b: NetLine): boolean => a.nodes.some((n) => n >= 0 && b.nodes.includes(n));

  return net.lines.filter((l) => isMotorway(l) && !l.carried && !l.tunnel && l.length > 0).flatMap((line) =>
    ([1, -1] as const).map((side): Track => {
      const n = Math.max(1, Math.ceil(line.length / STEP));
      const stops = Array.from({ length: n + 1 }, (_, i): Stop => {
        const s = (line.length * i) / n;
        const { c, off } = stationAt(line, s);
        const reach = line.ext + flareAt(line, s);
        const edge: P2 = [c[0] + off[0] * side * reach, c[1] + off[1] * side * reach];
        const stop: Stop = { at: edge, left: off, h: surfaceAt(line, s, side * line.ext), s, kind: 'guardrail', height: SHAPES.guardrail.height };
        if (!within(read, edge)) return { ...stop, no: 'outside' };
        const dir = directionAt(line, s);
        const beside: (RoadBeside & { opposite: boolean })[] = [];
        for (const r of roads.at(edge)) {
          if (r.line === line || Math.abs(surfaceAt(r.line, r.s, r.u) - stop.h) >= LEVEL) continue;
          // (this road goes on in that one)
          const pastEnd = r.s <= 1e-6 || r.s >= r.line.length - 1e-6;
          if (pastEnd && sharesNode(line, r.line)) continue;
          beside.push({ ...r, opposite: isMotorway(r.line) && dot(directionAt(r.line, r.s), dir) < -0.9 });
        }
        const found = mappedAt(edge, dir);
        if (found) Object.assign(stop, { kind: found.kind, osm: found.osm, height: heightOf(found) });
        let by: number = SHAPES[stop.kind].foot;
        const facing = beside.filter((r) => r.opposite).sort((a, b) => a.gap - b.gap)[0];
        if (facing && facing.gap < Math.max(ONE_BETWEEN, 2 * by)) {
          if (facing.line.carried) return { ...stop, no: 'structure' };
          if (facing.gap < LEAST_BETWEEN) return { ...stop, no: 'onRoad' };
          // one for both: that of the line that begins farther west
          const [a, b] = [line.pts[0]!, facing.line.pts[0]!];
          if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) return { ...stop, no: 'rule' };
          stop.between = true;
          by = facing.gap / 2;
          stop.h = Math.max(stop.h, surfaceAt(facing.line, facing.s, facing.u));
        }
        stop.at = [edge[0] + off[0] * side * by, edge[1] + off[1] * side * by];
        const goesOn = (r: RoadBeside): boolean => roadOf(r.line) === roadOf(line) || (isMotorway(r.line) && sharesNode(line, r.line) && dot(directionAt(r.line, r.s), dir) > 0.95);
        if (beside.some((r) => r.gap < (r.opposite ? LEAST_BETWEEN : goesOn(r) ? -0.15 : GATE)) || roads.onPatch(stop.at, 0, stop.h)) return { ...stop, no: 'crossing' };
        if ((wallNear?.(stop.at, WALL.near) ?? -Infinity) > stop.h + WALL.high) return { ...stop, no: 'wall' };
        return stop;
      });
      // where a thicker kind begins, the last place of the thinner one makes room for it
      const kinds = stops.map((s) => (s.no ? undefined : s.kind));
      stops.forEach((s, i) => {
        if (s.no || s.between) return;
        const more = Math.max(...[kinds[i - 1], kinds[i + 1]].map((k) => (k ? SHAPES[k].foot : 0))) - SHAPES[s.kind].foot;
        if (more > 0) s.at = [s.at[0] + s.left[0] * side * more, s.at[1] + s.left[1] * side * more];
      });
      return { stops, rule: true };
    }),
  );
}

const heightOf = (b: MappedBarrier): number => (b.kind === 'guardrail' ? SHAPES.guardrail.height : clamp(b.height ?? SHAPES[b.kind].height, 0.6, 6));

/** What is mapped, but not at the edge of a motorway. */
function mappedTracks({ net, mapped, fitted, buildings, islands, wallNear }: BarrierSite, read: Rect, roads: RoadsBeside, out: BarriersBuilt): Track[] {
  const houses = polygonsNear(buildings, 0);
  const inside = polygonsNear(islands, 0);
  const open = new Map<BarrierKind, OpenRoads>();
  const openFor = (kind: BarrierKind): OpenRoads => open.get(kind) ?? open.set(kind, new OpenRoads(net.lines, read, { edge: (r, s) => r.ext + flareAt(r, s) + BESIDE[kind], gate: (r, s) => r.ext + flareAt(r, s) + GATE, mostShift: MOST_SHIFT })).get(kind)!;
  return mapped.map((b): Track => {
    const places: { p: P2; s: number }[] = [];
    let s = 0;
    b.line.forEach(([e, n], i) => {
      const from = b.line[i - 1];
      const long = from ? distance(from, [e, n]) : 0;
      if (from && long < 0.01) return;
      const steps = from ? Math.ceil(long / STEP) : 1;
      for (let k = 1; k <= steps; k++) places.push({ p: from ? [from[0] + ((e - from[0]) * k) / steps, from[1] + ((n - from[1]) * k) / steps] : [e, n], s: s + (long * k) / steps });
      s += long;
    });
    const dirAt = (list: readonly P2[], i: number): P2 => {
      const [a, q, c] = [list[i - 1], list[i]!, list[i + 1]];
      const [d0, d1] = [a && unit([q[0] - a[0], q[1] - a[1]]), c && unit([c[0] - q[0], c[1] - q[1]])];
      return unit([(d0?.[0] ?? 0) + (d1?.[0] ?? 0), (d0?.[1] ?? 0) + (d1?.[1] ?? 0)]);
    };
    const as = places.map(({ p }) => p);
    let onRoad = 0;
    const stops = places.map(({ p, s: along }, i): Stop => {
      const stop: Stop = { at: p, left: [0, 0], h: 0, s: along, kind: b.kind, osm: b.osm, height: heightOf(b) };
      if (!within(read, p)) return { ...stop, no: 'outside' };
      const dir = dirAt(as, i);
      const beside = roads.at(p);
      const level = (r: RoadBeside, h: number): boolean => Math.abs(surfaceAt(r.line, r.s, r.u) - h) < LEVEL;
      const here = fitted.heightAt(...p);
      if ((b.kind === 'guardrail' || b.kind === 'concrete') && beside.some((r) => isMotorway(r.line) && !r.line.tunnel && Math.abs(r.gap) < AT_EDGE && level(r, here) && Math.abs(dot(directionAt(r.line, r.s), dir)) > PARALLEL)) return { ...stop, no: 'rule' };
      const at = openFor(b.kind).place(p, dir);
      if (at === 'on-road') onRoad++;
      if (typeof at === 'string') return { ...stop, no: at === 'crossing' ? 'crossing' : 'onRoad' };
      stop.at = [at[0], at[1]];
      const ground = fitted.heightAt(...stop.at);
      const near = roads.at(stop.at);
      if (near.some((r) => (r.line.carried || r.line.tunnel) && r.gap < 1.5 && level(r, ground))) return { ...stop, no: 'structure' };
      if (roads.onPatch(stop.at, 0, ground)) return { ...stop, no: 'crossing' };
      const road = near.filter((r) => !r.line.carried && !r.line.tunnel && r.line.width >= LEAST_ROAD && level(r, ground)).sort((a, c) => a.gap - c.gap)[0];
      if (!(road && road.gap <= REACH[b.kind]) && b.kind !== 'fence') return { ...stop, no: 'away' };
      if (houses.at(stop.at).some((h) => touches(stop.at, h, 0))) return { ...stop, no: 'building' };
      if (wallNear?.(stop.at, b.kind === 'noise' ? WALL.noise : WALL.near) !== undefined) return { ...stop, no: 'wall' };
      // right beside a road it stands on the height of the road, farther away on the ground
      const t = road ? smoothstep(0.5, 4, road.gap) : 1;
      stop.h = ground * t + (road ? surfaceAt(road.line, road.s, road.u) * (1 - t) : 0);
      stop.island = inside.at(stop.at).some((q) => touches(stop.at, q, 0));
      return stop;
    });
    if (onRoad > stops.filter((x) => x.no !== 'outside').length / 2) out.wrong.push(b.osm);
    const now = stops.map((x) => x.at);
    const smoothed = stops.map((x, i): Stop => {
      if (x.no) return x;
      const around = stops.slice(Math.max(0, i - 2), i + 3).filter((o) => !o.no);
      const left = leftOf(dirAt(now, i));
      const next = now[i + 1] ?? now[i]!;
      const before = now[i + 1] ? now[i]! : (now[i - 1] ?? now[i]!);
      const k = 1 / Math.max(Math.abs(dot(left, leftOf(unit([next[0] - before[0], next[1] - before[1]])))), 0.5);
      return { ...x, h: around.reduce((h, o) => h + o.h, 0) / around.length, left: [left[0] * k, left[1] * k] };
    });
    return { stops: smoothed, crosses: (p, q) => openFor(b.kind).crosses(p, q) };
  });
}

/** The places that a straight piece needs. */
function needed(stops: readonly Stop[]): Stop[] {
  const most = stops[0]!.kind === 'fence' || stops[0]!.kind === 'noise' ? TOLERANCE.ground : TOLERANCE.road;
  const out = [stops[0]!];
  const last = stops.length - 1;
  for (let i = 0; i < last; ) {
    const a = stops[i]!;
    const fits = (to: number): boolean => {
      const b = stops[to]!;
      for (let k = i + 1; k < to; k++) {
        const s = stops[k]!;
        const f = footOf([a.at, b.at], s.at);
        if (f.d > TOLERANCE.road || Math.abs(a.h + ((b.h - a.h) * f.s) / (distance(a.at, b.at) || 1) - s.h) > most) return false;
      }
      return true;
    };
    let j = i + 1;
    while (j < last && fits(j + 1)) j++;
    out.push(stops[j]!);
    i = j;
  }
  return out;
}

const QUAD = [0, 1, 2, 0, 2, 3] as const;

class BarrierBuilder {
  private readonly sides = wallMesh();
  private readonly rest = wallMesh();
  private readonly pieces: BarrierPiece[] = [];
  private readonly origin: Origin;

  constructor(origin: Origin) {
    this.origin = origin;
  }

  get isEmpty(): boolean {
    return this.sides.isEmpty;
  }

  /** Adds a piece of one kind; `ends`: whether its first and its last place are an end of the barrier. Returns its length. */
  add(stops: readonly Stop[], ends: readonly [boolean, boolean]): number {
    const picks = needed(stops).filter((s, i, all) => !i || distance(s.at, all[i - 1]!.at) > 1e-3);
    if (picks.length < 2) return 0;
    const { kind, osm, height } = picks[0]!;
    const shape = SHAPES[kind];
    const last = this.pieces.at(-1);
    if (!last || last.kind !== kind || last.osm !== osm) this.pieces.push({ side: this.sides.indices.length / 6, kind, ...(osm ? { osm } : {}) });
    // (the wire on the top of a fence needs its height)
    const code = [BARRIER_CODES[kind] / 255, kind === 'fence' ? height / 8 : hash(Number(osm?.slice(1) ?? 0), 0, 7)];
    const vertex = (mesh: Mesh, { at, left, h, s }: Stop, across: number, up: number, normal: Vec3): number => {
      mesh.positions.push(at[0] + left[0] * across - this.origin.e0, h + up, this.origin.n0 - at[1] - left[1] * across);
      mesh.normals.push(...normal);
      mesh.uvs.push(s, up);
      mesh.attributes[WALL_ATTRIBUTE]!.values.push(...code);
      return mesh.positions.length / 3 - 1;
    };
    const quad = (mesh: Mesh, v: readonly number[]): void => {
      for (const k of QUAD) mesh.indices.push(v[k]!);
    };
    const flat = ([e, n]: P2): Vec3 => [e, 0, -n];
    /** The upright edge on a side (1: left) of a place: foot and top. */
    const edge = (mesh: Mesh, s: Stop, side: 1 | -1, normal: Vec3): [number, number] => [vertex(mesh, s, side * shape.foot, -shape.sunk, normal), vertex(mesh, s, side * shape.top, height, normal)];
    const rows = picks.map((s) => {
      const l = unit(s.left);
      return { right: edge(this.sides, s, -1, flat([-l[0], -l[1]])), left: edge(this.sides, s, 1, flat(l)), top: kind === 'fence' ? undefined : ([vertex(this.rest, s, -shape.top, height, [0, 1, 0]), vertex(this.rest, s, shape.top, height, [0, 1, 0])] as const) };
    });
    for (let i = 0; i + 1 < rows.length; i++) {
      const [a, b] = [rows[i]!, rows[i + 1]!];
      quad(this.sides, [a.right[0], b.right[0], b.right[1], a.right[1]]);
      quad(this.sides, [b.left[0], a.left[0], a.left[1], b.left[1]]);
      if (a.top && b.top) quad(this.rest, [a.top[0], b.top[0], b.top[1], a.top[1]]);
    }
    // the end of a massive one is closed; the one of a guardrail lies in the ground
    if (kind === 'concrete' || kind === 'noise')
      for (const end of [0, 1] as const) {
        if (!ends[end]) continue;
        const s = picks.at(-end)!;
        const o = picks.at(end ? -2 : 1)!;
        const normal = flat(unit([s.at[0] - o.at[0], s.at[1] - o.at[1]]));
        const [a, b] = ([1, -1] as const).map((side) => edge(this.rest, s, end ? (-side as 1 | -1) : side, normal)) as [[number, number], [number, number]];
        quad(this.rest, [a[0], b[0], b[1], a[1]]);
      }
    return picks.reduce((l, s, i) => (i ? l + distance(picks[i - 1]!.at, s.at) : 0), 0);
  }

  finish(): { mesh: Mesh; sides: number; pieces: BarrierPiece[] } {
    return { ...sidesFirst(this.sides, this.rest), pieces: this.pieces };
  }
}
