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
import type { RoadLine } from './roads.ts';
import type { RoadNetwork } from './road-network.ts';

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
/** A road shorter than this has no room for it, m. */
const SHORTEST_TAPER = 4;
/** A smaller difference in width is no step, m (each side). */
const NO_STEP = 0.05;

/** Lets the open roads widen to the tunnels that they go on in. A deck keeps its width (its parapets run straight), and at a junction the patch joins the widths. Returns how many roads widen, and how many steps stay. */
export function taperToTunnels(net: RoadNetwork): { tapers: number; steps: number } {
  const out = { tapers: 0, steps: 0 };
  for (const node of net.nodes) {
    if (node.kind !== 'join' || node.ends.length !== 2) continue;
    for (const [k, e] of node.ends.entries()) {
      const road = net.lines[e.line]!;
      const tunnel = net.lines[node.ends[1 - k]!.line]!;
      const wider = tunnel.hw - road.hw;
      if (!tunnel.tunnel || road.tunnel || wider < NO_STEP) continue;
      if (road.carried || road.length < SHORTEST_TAPER) {
        out.steps++;
        continue;
      }
      road.flare = road.flare ?? [0, 0];
      road.flare[e.atStart ? 0 : 1] = wider;
      out.tapers++;
    }
  }
  return out;
}

interface Flared {
  length: number;
  flare?: [number, number];
}

/** How much further each side of a road reaches at arc length s than its own half width, m. */
export function flareAt(l: Flared, s: number): number {
  if (!l.flare) return 0;
  const over = Math.min(TAPER, l.length);
  const share = (d: number) => Math.max(0, 1 - d / over);
  return Math.max(l.flare[0] * share(s), l.flare[1] * share(l.length - s));
}

/** The arc lengths at which a flare begins or ends inside the line, or the two cross. */
export function flareStations(l: Flared): number[] {
  if (!l.flare || l.length <= TAPER) return l.flare ? [crossing(l)].filter((s) => s > 0 && s < l.length) : [];
  return [...(l.flare[0] ? [TAPER] : []), ...(l.flare[1] ? [l.length - TAPER] : []), ...(l.length < 2 * TAPER ? [crossing(l)] : [])].filter((s) => s > 0 && s < l.length);
}

/** Where the flares of both ends are equally wide (outside the line where there is one). */
function crossing(l: Flared): number {
  const [a, b] = l.flare!;
  if (!a || !b) return -1;
  const over = Math.min(TAPER, l.length);
  // a (1 − s/over) = b (1 − (length − s)/over)
  return (a * over - b * (over - l.length)) / (a + b);
}

/** The most that a road reaches out by its flares, m. */
export const mostFlare = (l: Flared): number => Math.max(0, ...(l.flare ?? []));
