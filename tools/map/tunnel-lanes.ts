/**
 * The lanes of the road tunnels: how wide the road in a tunnel is drawn, how
 * close its walls stand, and how the open road in front of a mouth meets it.
 *
 * - **Two lanes:** a two-way tunnel road for cars of the class `4m Strasse`
 *   (4.21 to 6.20 m wide in the real world) is drawn with two lanes and a
 *   centre line. Its class width of 5 m, or a narrow stretch that the survey
 *   measured on the open road, would be a tunnel in which two cars do not pass.
 *   Paths, tracks and the classes below keep their width: a tunnel with one
 *   lane exists. So does an underpass: it is the street that goes on below a
 *   railway, as wide as it is beside it.
 * - **Two bores:** each carriageway of a motorway or an expressway has a bore
 *   of its own. Its drawn road has a hard shoulder, which a real tunnel lacks,
 *   so the walls stand at its verge and leave rock between the two bores. A
 *   bore is nowhere narrower than what leads into it.
 * - **Taper:** the open road widens before the mouth to the width of the tunnel.
 */
import { wideningAt, type Widening } from './lane-tapers.ts';
import { classWidthOf, type RoadLine } from './roads.ts';
import { ownHeightAt } from './road-heights.ts';
import { outward, pointAt, stationAt, tubeOf, type LineEnd, type NetLine, type P2, type RoadNetwork } from './road-network.ts';

/** The class that is one or two lanes by its width. */
const TWO_LANE_CLASS = '4m Strasse';
/** Two lanes in a tunnel, m: within the class, and room for two cars to pass. */
export const TWO_LANES = 6;
/** A road that the survey measured below this has one lane, m (the lower end of the class). */
export const ONE_LANE = 4.2;
/** The walls of a separated carriageway stand this far beside the drawn verge, m: where the rails of a bridge stand too (`fitBores` moves them). */
export const BORE_WALKWAY = 0;
/** ... and so much nearer where the other bore is too close for that, m: 30 cm beside the drawn road (the carriageways lie at least 11.65 m apart). */
const CLOSE_BORES = 0.15;
/** The least rock between two bores, m. */
const ROCK = 0.04;

/** Whether a tunnel line is the road of a tunnel with two lanes that its class draws too narrow. An import's classes come from its own lane tags. */
function hasTwoLanes(l: RoadLine): boolean {
  if (!l.tunnel || l.covered === 'underpass' || l.open) return false;
  if (l.kind !== TWO_LANE_CLASS || l.surface !== 'paved') return false;
  // counted in OpenStreetMap: that decides, whatever the class
  if (l.lanes) return l.lanes[0] + l.lanes[1] >= 2;
  if (l.oneWay) return false;
  return l.widthSource === undefined || l.width >= ONE_LANE;
}

/** A bore whose lanes OpenStreetMap does not count has those of the road of the same class and width that leads into it or goes on from it: the tunnel is no place where a lane begins. Along a chain of such lines too. */
function countBores(lines: readonly RoadLine[]): void {
  const key = (l: RoadLine, end: 0 | 1) => l.points.slice(end ? -3 : 0, end ? -1 : 2).map((v) => Math.round(v * 10)).join();
  const isCarriageway = (l: RoadLine) => l.axisOffset !== 0 && l.surface === 'paved' && l.markings !== 'motorway';
  const open = new Set(lines.filter((l) => l.tunnel && l.oneWay && isCarriageway(l) && !l.lanes));
  if (!open.size) return;
  const at = new Map<string, RoadLine[]>();
  for (const l of lines) if (isCarriageway(l)) for (const end of [0, 1] as const) at.set(key(l, end), [...(at.get(key(l, end)) ?? []), l]);
  for (let found = true; found; ) {
    found = false;
    for (const l of open) {
      const next = ([0, 1] as const).flatMap((end) => {
        const [o, ...more] = at.get(key(l, end))!.filter((q) => q !== l);
        // (the bore of the other direction, or the other half of a road that splits, begins or ends at the same node too)
        return o?.lanes && !more.length && key(o, end ? 0 : 1) === key(l, end) && !(o.lanes[0] && o.lanes[1]) && o.kind === l.kind && Math.abs(o.width - l.width) < 0.05 ? [o] : [];
      })[0];
      if (!next) continue;
      l.lanes = next.lanes!;
      l.markings = next.markings;
      open.delete(l);
      found = true;
    }
  }
}

/** Gives the tunnel lines (after `coverBuried`) their lanes and walls. Returns how many it widened, and how many are the bore of a carriageway. */
export function layTunnelLanes(lines: RoadLine[]): { widened: number; bores: number } {
  const out = { widened: 0, bores: 0 };
  countBores(lines);
  for (const l of lines) {
    if (l.tunnel && l.axisOffset !== 0) {
      l.walkway = BORE_WALKWAY;
      out.bores++;
    }
    if (!hasTwoLanes(l)) continue;
    // it keeps the rank of its class
    l.classWidth ??= l.width;
    if (l.width < TWO_LANES) {
      l.width = TWO_LANES;
      // no longer the survey's width
      delete l.widthSource;
      out.widened++;
    }
    if (l.markings === 'none') l.markings = l.lanes && !(l.lanes[0] && l.lanes[1]) ? 'lanes-edges' : 'centre-dashed';
  }
  return out;
}

/** The roads at a node that go on in each other turn less than this (cosine of 30°). */
const STRAIGHT = 0.866;
/** Two bores run side by side where their directions differ by less than this (cosine of 20°) and their decks by less than 2 m. */
const PARALLEL = 0.94;
const SIDE_BY_SIDE = 2;
const STEP = 2;
const CELL = 40;

/**
 * The walls of the bores (the tunnel lines with a `walkway`), one half width
 * for all lines of a bore: that of the widest road with its verge in it or
 * leading into it, so who drives in along the edge of the road or a bridge's
 * rail meets no head wall, and no step in the wall further in. Two bores that
 * would touch by a few centimetres get narrower. A tunnel for both directions
 * that splits into two bores does not make them wider. It sees only what is in the
 * network: a bore over a block edge gets one width in both blocks when what
 * decides it lies within NETWORK_MARGIN (README, "Two bores").
 */
export function fitBores(net: RoadNetwork): void {
  const bore = new Map<number, number>();
  const bores: { lines: number[]; half: number; rail: boolean; close: boolean }[] = [];
  net.lines.forEach((l, i) => {
    if (!l.tunnel || l.walkway === undefined || bore.has(i)) return;
    const b = { lines: [i], half: 0, rail: false, close: false };
    bore.set(i, bores.push(b) - 1);
    for (const k of b.lines) {
      b.half = Math.max(b.half, net.lines[k]!.ext + BORE_WALKWAY);
      for (const { line: o, splits } of straightOn(net, k)) {
        const line = net.lines[o]!;
        // (where one tunnel splits into two bores, its tube reaches on until they are beside its walls: tunnel-joints.ts)
        if (splits) continue;
        if (line.tunnel && line.walkway !== undefined) {
          if (!bore.has(o)) {
            bore.set(o, bores.length - 1);
            b.lines.push(o);
          }
        } else {
          b.half = Math.max(b.half, line.tunnel ? tubeOf(line).halfWidth : line.ext);
          b.rail ||= line.carried;
        }
      }
    }
  });
  for (const [a, b, apart] of besideEachOther(net, bore)) {
    const [p, q] = [bores[a]!, bores[b]!];
    const over = p.half + q.half + ROCK - apart;
    if (over > 0 && over <= 2 * CLOSE_BORES && !p.rail && !q.rail) p.close = q.close = true;
  }
  for (const b of bores) for (const i of b.lines) net.lines[i]!.walkway = Math.round((b.half - (b.close ? CLOSE_BORES : 0) - net.lines[i]!.ext) * 100) / 100;
}

/** The lines that a line goes on in, at both ends, and whether that is the tunnel of both directions that splits there into this bore and others. */
function straightOn(net: RoadNetwork, i: number): { line: number; splits: boolean }[] {
  const out: { line: number; splits: boolean }[] = [];
  const isBore = (e: LineEnd) => !!net.lines[e.line]!.tunnel && net.lines[e.line]!.walkway !== undefined;
  for (const atStart of [true, false]) {
    const node = net.nodes[net.lines[i]!.nodes[atStart ? 0 : 1]];
    if (!node) continue;
    const d = outward(net, { line: i, atStart });
    for (const e of node.ends) {
      if (e.line === i) continue;
      const o = outward(net, e);
      if (-(d[0] * o[0] + d[1] * o[1]) > STRAIGHT) out.push({ line: e.line, splits: !!net.lines[e.line]!.tunnel && !isBore(e) && node.ends.filter(isBore).length > 1 });
    }
  }
  return out;
}

/** The pairs of bores that run side by side, and the least distance between their centre lines, m. */
function besideEachOther(net: RoadNetwork, bore: ReadonlyMap<number, number>): [number, number, number][] {
  interface Spot { p: P2; d: P2; h: number; bore: number }
  const cells = new Map<string, Spot[]>();
  const spots: Spot[] = [];
  for (const [i, of] of bore) {
    const l = net.lines[i]!;
    for (let s = STEP / 2; s < l.length; s += STEP) {
      const p = pointAt(l, s);
      const { off } = stationAt(l, s);
      const u = Math.hypot(off[0], off[1]);
      const spot: Spot = { p, d: [off[1] / u, -off[0] / u], h: ownHeightAt(l, s), bore: of };
      const key = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`;
      const list = cells.get(key);
      if (list) list.push(spot);
      else cells.set(key, [spot]);
      spots.push(spot);
    }
  }
  const least = new Map<string, [number, number, number]>();
  for (const a of spots)
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const b of cells.get(`${Math.floor(a.p[0] / CELL) + i},${Math.floor(a.p[1] / CELL) + j}`) ?? []) {
          if (b.bore <= a.bore || Math.abs(a.h - b.h) > SIDE_BY_SIDE || Math.abs(a.d[0] * b.d[0] + a.d[1] * b.d[1]) < PARALLEL) continue;
          const [x, y] = [b.p[0] - a.p[0], b.p[1] - a.p[1]];
          if (Math.abs(x * a.d[0] + y * a.d[1]) > STEP / 2 + 0.1) continue;
          const apart = Math.abs(y * a.d[0] - x * a.d[1]);
          const key = `${a.bore},${b.bore}`;
          const known = least.get(key);
          if (!known || apart < known[2]) least.set(key, [a.bore, b.bore, apart]);
        }
  return [...least.values()];
}

/** A short open link that became part of a tunnel between two pieces of the same class gets their lanes. */
export function takeLanes(link: NetLine, a: NetLine, b: NetLine): void {
  const from = a.width <= b.width ? a : b;
  if (link.surface !== 'paved' || a.kind !== link.kind || b.kind !== link.kind || from.width <= link.width) return;
  link.classWidth ??= link.width;
  if (from.widthSource) link.widthSource = from.widthSource;
  else delete link.widthSource;
  link.width = from.width;
  link.ext += from.hw - link.hw;
  link.hw = from.hw;
  link.markings = from.markings;
}

/** The open road widens to the tunnel over this length, m. */
export const TAPER = 15;
/** No taper on less than this, m. */
const SHORTEST_TAPER = 0.5;
/** The narrowest road for cars by its class, m. A path that leads into the tunnel of a street stays a path. */
const CAR_ROAD = 3;
/** A smaller difference in width is no step, m (each side). */
const NO_STEP = 0.05;

/** At one end of a road: each side reaches out `by` more there, and less and less over `over` metres along it. */
export interface Flare {
  by: number;
  over: number;
}

/**
 * Lets the open roads widen to the tunnels that they go on in (after the trims of the junctions). A piece of
 * road that is shorter than the taper hands the rest on to the next one; where that is a deck (its parapets run
 * straight) or a junction (its patch joins the widths), the taper ends before it. Returns how many mouths have one,
 * and how many steps stay.
 */
export function taperToTunnels(net: RoadNetwork): { tapers: number; steps: number } {
  const out = { tapers: 0, steps: 0 };
  for (const node of net.nodes) {
    if (node.kind !== 'join' || node.ends.length !== 2) continue;
    for (const [k, e] of node.ends.entries()) {
      const road = net.lines[e.line]!;
      const tunnel = net.lines[node.ends[1 - k]!.line]!;
      // (what a change of its lanes has not given it already, lane-tapers.ts)
      const by = tunnel.hw - road.hw - wideningAt(road, e.atStart ? 0 : road.length);
      if (tunnel.tunnel && !road.tunnel && road.surface === 'paved' && classWidthOf(road) >= CAR_ROAD && by >= NO_STEP) out[widen(net, e, { by, over: TAPER }) ? 'tapers' : 'steps']++;
    }
  }
  return out;
}

/** The open road that a line goes on as past the end away from `e`, and as wide. */
function goesOnAs(net: RoadNetwork, e: LineEnd): LineEnd | undefined {
  const node = net.nodes[net.lines[e.line]!.nodes[e.atStart ? 1 : 0]];
  if (node?.kind !== 'join' || node.ends.length !== 2) return undefined;
  const next = node.ends.find((o) => o.line !== e.line);
  const line = next && net.lines[next.line];
  return line && !line.tunnel && !line.carried && Math.abs(line.hw - net.lines[e.line]!.hw) < NO_STEP ? next : undefined;
}

/** Whether there was room for the flare from the end `e` on. */
function widen(net: RoadNetwork, e: LineEnd, { by, over }: Flare): boolean {
  const line = net.lines[e.line]!;
  if (line.carried) return false;
  const far = e.atStart ? 1 : 0;
  const room = line.length - line.trim[far];
  let flare: Flare = { by, over };
  if (room < over && line.nodes[far] >= 0) {
    const next = goesOnAs(net, e);
    const rest = { by: by * (1 - line.length / over), over: over - line.length };
    if (!next || !widen(net, next, rest)) {
      if (room < SHORTEST_TAPER) return false;
      flare = { by, over: room };
    }
  }
  line.flare = line.flare ?? [undefined, undefined];
  line.flare[1 - far] = flare;
  return true;
}

interface Flared {
  length: number;
  widening?: Widening;
  flare?: [Flare | undefined, Flare | undefined];
}

const reachOf = (f: Flare | undefined, d: number): number => (f ? f.by * Math.max(0, 1 - d / f.over) : 0);

/** How much further each side of a road reaches at arc length s than its own half width, m: towards a tunnel, and where its lanes change (lane-tapers.ts; there it can be less far, below 0). */
export const flareAt = (l: Flared, s: number): number => (l.flare ? Math.max(reachOf(l.flare[0], s), reachOf(l.flare[1], l.length - s)) : 0) + wideningAt(l, s);

/** The arc lengths inside the line at which a flare begins or ends, or the two cross. */
export function flareStations(l: Flared): number[] {
  const steps = (l.widening ?? []).map(([s]) => s).filter((s) => s > 0 && s < l.length);
  if (!l.flare) return steps;
  const [a, b] = l.flare;
  const out = [...(a ? [a.over] : []), ...(b ? [l.length - b.over] : [])];
  // where a.by (1 − s / a.over) = b.by (1 − (length − s) / b.over)
  if (a && b) out.push((a.by - b.by * (1 - l.length / b.over)) / (a.by / a.over + b.by / b.over));
  return [...steps, ...out.filter((s) => s > 0 && s < l.length)];
}

/** The most that a road reaches out by its flares, m. */
export const mostFlare = (l: Flared): number => Math.max(0, ...(l.flare ?? []).map((f) => f?.by ?? 0)) + Math.max(0, ...(l.widening ?? []).map(([, by]) => by));
