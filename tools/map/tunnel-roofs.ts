/**
 * The roofs of low tunnels: a road under an embankment or under another road,
 * in a concrete box. The arch that the viewer builds over a tunnel line is
 * higher than the ground over such an underpass, so it would stand out of the
 * grass and reach through the road above. A low tunnel gets a flat roof
 * (`NetLine.roof`) that fits under the lowest road over it and under the
 * ground, and tunnel-portals.ts then opens the ground only where it lies
 * lower than that box.
 *
 * Low is a short tunnel (all its lines together at most MAX_LOW) that is
 * nowhere well under the ground, or that has a road over it lower than its
 * arch. Tunnel lines that meet, or whose portals are one mouth, are one
 * structure with one roof. Everything else keeps the arch.
 */
import { BRIDGE_DECK, pointAt, profileAt, stationAt, type NetLine, type RoadNetwork } from './road-network.ts';
import { ROAD_COVER, roadsOver, tunnelMouths, type RoadsOver } from './tunnel-portals.ts';
import { BOX_SLAB, MAX_OPEN, mouthGroups, tubeSection } from './tunnels.ts';

/** A tunnel longer than this is never low, m (the ground is opened at most half as far from each end). */
export const MAX_LOW = 2 * MAX_OPEN;
/** The ground over a tunnel counts as deep where it is this far above the arch, over this length, m. */
const DEEP = 2;
const DEEP_RUN = 10;
/** Room under a flat roof that only the ground over it could make lower, m: there the box rather stands out of the ground a little. */
export const GOOD_ROOM = { road: 2.5, path: 2.1 } as const;
/** Least room, m, also where a road passes over lower than this and its slab: a car (1.5 m) and the walker (1.6 m) still fit. */
export const LEAST_ROOM = 1.8;
/** Paths are narrower than this, m. */
const ROAD_WIDTH = 3;
/** The slopes of the embankment at the ends of a tunnel say nothing about its cover, m. */
const SLOPE = 2.5;
const STEP = 1;

/** The tunnel lines (by index) that meet each other, and whether one of them goes on past the network's edge. */
function structures(net: RoadNetwork): { lines: number[]; cut: boolean }[] {
  const seen = new Set<number>();
  const out: { lines: number[]; cut: boolean }[] = [];
  net.lines.forEach((l, i) => {
    if (!l.tunnel || seen.has(i)) return;
    const s = { lines: [i], cut: false };
    seen.add(i);
    for (const k of s.lines)
      for (const node of net.lines[k]!.nodes) {
        if (node < 0) s.cut = true;
        else
          for (const e of net.nodes[node]!.ends)
            if (net.lines[e.line]?.tunnel && !seen.has(e.line)) {
              seen.add(e.line);
              s.lines.push(e.line);
            }
      }
    out.push(s);
  });
  return out;
}

const archOf = (l: NetLine) => tubeSection(l.width, l.ext - l.hw);

interface Cover {
  low: boolean;
  /** The surface of the lowest road over the tunnel, and the level of the ground over it, above the deck, m (Infinity without one). */
  road: number;
  ground: number;
}

/** What lies over a tunnel's lines. */
function coverOf(lines: readonly NetLine[], over: RoadsOver, heightAt: (e: number, n: number) => number): Cover {
  let road = Infinity;
  let deep = false;
  let pierced = false;
  const ground: number[] = [];
  // the roads that cross the tunnel, not a path that climbs up beside its mouth
  const crossing = new Set<NetLine>();
  for (const l of lines)
    for (let s = 0; s <= l.length; s += STEP / 2) {
      const o = over(pointAt(l, s), profileAt(l.profile, s).h);
      if (o) crossing.add(o.line);
    }
  for (const l of lines) {
    const arch = archOf(l);
    let run = 0;
    const n = Math.max(1, Math.ceil(l.length / STEP));
    for (let k = 0; k <= n; k++) {
      const s = (l.length * k) / n;
      const { c, off } = stationAt(l, s);
      const deck = profileAt(l.profile, s).h;
      for (const u of [-1, -0.5, 0, 0.5, 1]) {
        const o = over([c[0] + off[0] * u * arch.halfWidth, c[1] + off[1] * u * arch.halfWidth], deck, crossing);
        if (!o) continue;
        const room = o.h - deck - (o.line.carried ? BRIDGE_DECK - ROAD_COVER : 0);
        road = Math.min(road, room);
        if (room < arch.height + BOX_SLAB + ROAD_COVER) pierced = true;
      }
      const g = heightAt(...pointAt(l, s)) - deck;
      if (!Number.isFinite(g)) continue;
      if (s >= Math.min(SLOPE, l.length / 3) && s <= l.length - Math.min(SLOPE, l.length / 3)) ground.push(g);
      run = g > arch.height + DEEP ? run + l.length / n : 0;
      if (run >= DEEP_RUN) deep = true;
    }
  }
  ground.sort((a, b) => a - b);
  // half of the tunnel lies deeper than this: an embankment's level, whatever its slopes and dips
  return { low: !deep || pierced, road, ground: ground[ground.length >> 1] ?? Infinity };
}

export interface RoofCounts {
  /** Tunnel lines with a flat roof. */
  low: number;
  /** Those under a road that is too low for LEAST_ROOM: their roof slab reaches into it. */
  tight: number;
}

/** Gives the low tunnels of a network their flat roofs. The result does not depend on where the network ends, if that is at least MAX_LOW away. */
export function fitRoofs(net: RoadNetwork, heightAt: (e: number, n: number) => number): RoofCounts {
  const out: RoofCounts = { low: 0, tight: 0 };
  const found = structures(net);
  if (!found.length) return out;
  const over = roadsOver(net);
  const covers = found.map(({ lines, cut }) => {
    const ls = lines.map((i) => net.lines[i]!);
    if (cut || ls.reduce((s, l) => s + l.length, 0) > MAX_LOW) return undefined;
    const c = coverOf(ls, over, heightAt);
    return c.low && Math.min(c.road, c.ground) < Infinity ? c : undefined;
  });
  const ofLine = new Map(found.flatMap(({ lines }, i) => lines.map((l) => [l, i] as const)));
  // tunnels side by side that share a mouth have one roof, or arches if one of them is not low
  const mouths = tunnelMouths(net, heightAt);
  const same = found.map((_, i) => [i]);
  for (const group of mouthGroups(mouths.map((m) => m.at))) {
    const all = new Set(group.flatMap((k) => same[ofLine.get(mouths[k]!.line)!]!));
    if (all.size > 1) for (const i of all) same[i] = [...all];
  }
  found.forEach(({ lines }, i) => {
    let [road, ground] = [Infinity, Infinity];
    for (const k of same[i]!) {
      const c = covers[k];
      if (!c) return;
      road = Math.min(road, c.road - BOX_SLAB - ROAD_COVER);
      ground = Math.min(ground, c.ground - BOX_SLAB - ROAD_COVER);
    }
    for (const k of lines) {
      const l = net.lines[k]!;
      const good = l.width >= ROAD_WIDTH ? GOOD_ROOM.road : GOOD_ROOM.path;
      l.roof = Math.round(Math.min(archOf(l).height, Math.max(good, ground), Math.max(LEAST_ROOM, road)) * 100) / 100;
      out.low++;
      if (road < LEAST_ROOM) out.tight++;
    }
  });
  return out;
}
