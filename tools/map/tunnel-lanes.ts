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
 *   so the walls stand close to it and leave rock between the two bores.
 * - **Taper:** the open road widens before the mouth to the width of the tunnel.
 */
import { classWidthOf, type RoadLine } from './roads.ts';
import type { LineEnd, RoadNetwork } from './road-network.ts';

/** The class that is one or two lanes by its width. */
const TWO_LANE_CLASS = '4m Strasse';
/** Two lanes in a tunnel, m: within the class, and room for two cars to pass. */
export const TWO_LANES = 6;
/** A road that the survey measured below this has one lane, m (the lower end of the class). */
export const ONE_LANE = 4.2;
/** The walls of a separated carriageway stand this far beside the drawn verge, m: in the verge, at 15 cm from the road's edge line (the carriageways lie at least 11.6 m apart). */
export const BORE_WALKWAY = -0.3;

/** Whether a tunnel line is the road of a tunnel with two lanes that its class draws too narrow. An import's classes come from its own lane tags. */
function hasTwoLanes(l: RoadLine): boolean {
  if (!l.tunnel || l.covered === 'underpass' || l.open) return false;
  if (l.kind !== TWO_LANE_CLASS || l.surface !== 'paved' || l.oneWay) return false;
  return l.widthSource === undefined || l.width >= ONE_LANE;
}

/** Gives the tunnel lines (after `coverBuried`) their lanes and walls. Returns how many it widened, and how many are the bore of a carriageway. */
export function layTunnelLanes(lines: RoadLine[]): { widened: number; bores: number } {
  const out = { widened: 0, bores: 0 };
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
    if (l.markings === 'none') l.markings = 'centre-dashed';
  }
  return out;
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
      const by = tunnel.hw - road.hw;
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
  flare?: [Flare | undefined, Flare | undefined];
}

const reachOf = (f: Flare | undefined, d: number): number => (f ? f.by * Math.max(0, 1 - d / f.over) : 0);

/** How much further each side of a road reaches at arc length s than its own half width, m. */
export const flareAt = (l: Flared, s: number): number => (l.flare ? Math.max(reachOf(l.flare[0], s), reachOf(l.flare[1], l.length - s)) : 0);

/** The arc lengths inside the line at which a flare begins or ends, or the two cross. */
export function flareStations(l: Flared): number[] {
  if (!l.flare) return [];
  const [a, b] = l.flare;
  const out = [...(a ? [a.over] : []), ...(b ? [l.length - b.over] : [])];
  // where a.by (1 − s / a.over) = b.by (1 − (length − s) / b.over)
  if (a && b) out.push((a.by - b.by * (1 - l.length / b.over)) / (a.by / a.over + b.by / b.over));
  return out.filter((s) => s > 0 && s < l.length);
}

/** The most that a road reaches out by its flares, m. */
export const mostFlare = (l: Flared): number => Math.max(0, ...(l.flare ?? []).map((f) => f?.by ?? 0));
