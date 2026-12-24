/**
 * Where roads run into each other without a junction patch (a ramp beside its
 * carriageway, two arms that leave a junction at a small angle) both ribbons
 * are drawn, each with its edge lines and gravel verge. Those must not cross
 * the lanes: this finds the stretches of each road's edges that lie on the
 * other road. The road mesh paves them over (road-mesh.ts).
 */
import { wideningAt } from './lane-tapers.ts';
import { pointAt, projectOnLine, stationAt, surfaceAt, type NetLine, type P2 } from './road-network.ts';

/** A band of a road without its markings and verge: arc length s0 to s1, lateral offset u0 to u1 (left positive), m. */
export interface Opening {
  s0: number;
  s1: number;
  u0: number;
  u1: number;
  /** The edge that it runs along: 1 the left one, −1 the right one. */
  side: 1 | -1;
}

const STEP = 0.5;
/** The edge line's distance from the road's edge, m (the viewer's road-material.ts, as the motorway's lines below). */
const EDGE_LINE = 0.25;
const MOTORWAY_LEFT_LINE = 0.6;
/** With two lanes; each other lane moves it by a lane. */
const MOTORWAY_SHOULDER_LINE = 8.1;
const MOTORWAY_LANE = 3.75;
/** Half the width paved over a line, m: the widest line and a margin. */
const HALF_BAND = 0.25;
/**
 * A line opens where it lies this far inside the other road, m. Beside the
 * other road's far edge (a ramp that starts on its carriageway's edge) the
 * other road must also cover this one's verge, so that its own edge line can
 * take over; beside its near edge (the tip where the two part) the lines
 * open until they cross.
 */
const INSIDE_FAR = 0.8;
const INSIDE_NEAR = EDGE_LINE;
/** Roads further apart in height are not one surface, m. */
const LEVEL = 0.3;
/** Shorter stretches are left as they are, and shorter gaps between two closed, m. */
const SHORTEST = 1;

/** The bands at a road's edges: where the line is, and what is paved over. */
function bands(l: NetLine): { u: number; u0: number; u1: number; side: 1 | -1 }[] {
  const left = l.hw - (l.markings === 'motorway' ? MOTORWAY_LEFT_LINE : EDGE_LINE);
  const right = -(l.hw - EDGE_LINE);
  const out = [
    { u: left, u0: left - HALF_BAND, u1: l.ext, side: 1 as const },
    { u: right, u0: -l.ext, u1: right + HALF_BAND, side: -1 as const },
  ];
  const lanes = l.lanes ? l.lanes[0] + l.lanes[1] : 2;
  const shoulder = l.hw - MOTORWAY_SHOULDER_LINE - (lanes - 2) * MOTORWAY_LANE;
  if (l.markings === 'motorway') out.push({ u: shoulder, u0: shoulder - HALF_BAND, u1: shoulder + HALF_BAND, side: 1 });
  return out;
}

/** The stretches of `line`'s edges that lie on one of `others`. */
export function openingsOf(line: NetLine, others: readonly NetLine[]): Opening[] {
  if (line.surface !== 'paved') return [];
  const near = others
    .filter((o) => o !== line && o.surface === 'paved')
    .map((o) => {
      const [es, ns] = [o.pts.map((p) => p[0]), o.pts.map((p) => p[1])];
      return { o, minE: Math.min(...es) - o.hw, maxE: Math.max(...es) + o.hw, minN: Math.min(...ns) - o.hw, maxN: Math.max(...ns) + o.hw };
    });
  const out: Opening[] = [];
  if (!near.length) return out;
  const from = line.trim[0];
  const length = line.length - line.trim[1] - from;
  if (length < SHORTEST) return out;
  const n = Math.ceil(length / STEP);
  for (const [band, { u: edge, u0, u1, side }] of bands(line).entries()) {
    // a ramp on the right begins with its left edge line on that of its carriageway, and has no verge there (road-mesh.ts)
    if (line.gore === 1 && side === 1) continue;
    const on = (s: number): boolean => {
      const { c, off } = stationAt(line, s);
      const u = edge + side * wideningAt(line, s);
      const p: P2 = [c[0] + off[0] * u, c[1] + off[1] * u];
      return near.some(({ o, minE, maxE, minN, maxN }) => {
        if (o.gore && band === 2) return false;
        if (p[0] < minE || p[0] > maxE || p[1] < minN || p[1] > maxN) return false;
        const at = projectOnLine(o, p);
        const q = pointAt(o, at.s);
        // whether p is on the other road's half towards this road's own middle
        const nearHalf = ((p[0] - q[0]) * off[0] + (p[1] - q[1]) * off[1]) * u < 0;
        // beside the other road, not past its end or on a junction patch
        return at.s >= o.trim[0] && at.s <= o.length - o.trim[1] && at.d < o.hw + wideningAt(o, at.s) - (nearHalf ? INSIDE_NEAR : INSIDE_FAR) && Math.abs(Math.abs(at.u) - at.d) < 0.05 && Math.abs(surfaceAt(o, at.s, at.u) - surfaceAt(line, s, u)) < LEVEL;
      });
    };
    let last: Opening | undefined;
    for (let k = 0; k < n; k++) {
      const [s0, s1] = [from + (length * k) / n, from + (length * (k + 1)) / n];
      if (!on((s0 + s1) / 2)) continue;
      if (last && s0 - last.s1 < SHORTEST) last.s1 = s1;
      else out.push((last = { s0, s1, u0, u1, side }));
    }
  }
  return out.filter((o) => o.s1 - o.s0 >= SHORTEST);
}
