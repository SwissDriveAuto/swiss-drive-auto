/**
 * Where a road on the ground keeps the heights of its own line instead of
 * the terrain's: next to a bridge or a tunnel, where another road crosses
 * over it, and where a motorway leaves the terrain (road-off-terrain.ts). The
 * terrain is not the road's surface there: it is the hillside over a tunnel
 * mouth, the slope of an abutment, or the hole that a bridge leaves in the
 * terrain model.
 *
 * Within OWN_REACH of such a structure, measured along the roads and across
 * their nodes, a road has its own heights; then it fades to the terrain, over
 * FADE_MIN or more where the two differ much. The distance goes on over a
 * node into all its arms, so the lines that meet there agree. A road between
 * two structures that is shorter than both fades keeps its own heights all
 * the way. A stretch off the terrain fades at each end by what lies there: it can
 * be so long that a block sees only one of them.
 *
 * The OpenStreetMap import gives its roads a grade up to OPEN_REACH from a
 * structure (tools/osm-import/grades.ts). So they keep their own heights as far,
 * as a fade within it would bring the steep terrain back. A road of another
 * source that goes on from them starts to fade where it joins them.
 */
import { BETWEEN, DECK_REACH, OWN_REACH, type Span } from './road-decks.ts';
import { ownHeights, pointAt, segmentAt, type NetLine, type RoadNetwork } from './road-network.ts';

export { OWN_REACH };
/** The roads of the OpenStreetMap import have their own heights this far from a structure, m. */
export const OPEN_REACH = 100;
/** Shortest and longest fade from them to the terrain, m. */
const FADE_MIN = 30;
const FADE_MAX = 120;
/** Most grade the fade may add, where it is not longer than FADE_MAX. */
const FADE_GRADE = 0.08;
/** Beside a motorway's stretch off the terrain the fade bends the road over no tighter vertical curve than about this, m (0.7 to 1.1 m/s² at 100 to 120 km/h), where it is not longer than FADE_MAX. */
const FADE_RADIUS = 1000;
/** Spacing of the heights compared with the terrain, m. */
const GAP_STEP = 5;
/** How far a structure can change a road's height, m: a network must reach this far beyond where its heights are used. */
export const STRUCTURE_REACH = OWN_REACH + FADE_MAX + BETWEEN + DECK_REACH;

/** Smoothstep from 1 at x = 0 to 0 at x = 1: a height difference fades out without a kink. */
export const fade = (x: number): number => (x >= 1 ? 0 : x <= 0 ? 1 : 1 - x * x * (3 - 2 * x));

/** The line's own height at arc length s. */
export function ownHeightAt(line: NetLine, s: number): number {
  const i = segmentAt(line, s);
  const length = line.cum[i + 1]! - line.cum[i]!;
  const t = length > 0 ? Math.max(0, Math.min(1, (s - line.cum[i]!) / length)) : 0;
  return line.zs[i]! + (line.zs[i + 1]! - line.zs[i]!) * t;
}

/** Where a structure is: a node, or a stretch of a line under another road; with `end`, only that end of the stretch (0 its start). */
type Place = { node: number } | { line: number; span: Span; end?: 0 | 1 };

/** A structure seen from a node: how far it is along the roads, and how long the fade beyond OWN_REACH is. */
interface Seen {
  source: number;
  distance: number;
  fade: number;
}

/** The same over roads of the import. */
interface SeenOpen extends Seen {
  /** How far the own heights go on whole on the roads here, m; undefined where the way was over imported roads only, as it then depends on the next road. */
  reach?: number;
}

/** How much of its own heights each line has at arc length s: 1 all, 0 none (the terrain's). `under`: where lines run under other roads. `off`: where they leave the terrain. */
export function ownHeightWeights(net: RoadNetwork, under: ReadonlyMap<number, Span[]>, off: ReadonlyMap<number, Span[]>, heightAt: (e: number, n: number) => number): (line: number, s: number) => number {
  const follows = net.lines.map((l) => !ownHeights(l) && l.zs.every(Number.isFinite));
  const seenAt = net.nodes.map((): Seen[] => []);
  const openAt = net.nodes.map((): SeenOpen[] => []);
  const fadeOf: number[] = [];
  /** The fades of the structures over imported roads. */
  const openFadeOf: number[] = [];

  /** How far the own heights go on whole on a road of another source that joins an imported one at this distance from a structure. */
  const reachAt = (distance: number): number => Math.max(OWN_REACH, Math.min(OPEN_REACH, distance));

  /** Shortest distances along the ground roads (those that `over` allows) from a place to the nodes within `reach`. */
  const spread = (place: Place, reach: number, over: (line: number) => boolean = () => true): Map<number, number> => {
    const out = new Map<number, number>();
    const open = new Map<number, number>();
    const offer = (node: number, d: number): void => {
      if (node >= 0 && d <= reach && !out.has(node) && d < (open.get(node) ?? Infinity)) open.set(node, d);
    };
    if ('node' in place) offer(place.node, 0);
    else {
      const l = net.lines[place.line]!;
      if (place.end !== 1) offer(l.nodes[0], place.span[0]);
      if (place.end !== 0) offer(l.nodes[1], l.length - place.span[1]);
    }
    while (open.size) {
      let node = -1;
      let d = Infinity;
      for (const [n, v] of open) if (v < d) [node, d] = [n, v];
      open.delete(node);
      out.set(node, d);
      for (const e of net.nodes[node]!.ends) if (follows[e.line] && over(e.line) && !('end' in place && e.line === place.line)) offer(net.lines[e.line]!.nodes[e.atStart ? 1 : 0], d + net.lines[e.line]!.length);
    }
    return out;
  };

  /** How long the fade is where the own heights are `gap` m from the terrain: smoothstep's steepest slope is 1.5 × rise / length, its tightest curve has a radius of length² / (6 × rise). */
  const fadeFor = (gap: number, gentle: boolean): number => Math.max(FADE_MIN, Math.min(FADE_MAX, Math.max((1.5 * gap) / FADE_GRADE, gentle ? Math.sqrt(6 * gap * FADE_RADIUS) : 0)));

  /**
   * The same for the imported roads at a structure, which keep their heights up
   * to OPEN_REACH, and for the roads that go on from these: they fade from the
   * join on, or from OWN_REACH where that is further. Returns the fade's length.
   */
  const addOpen = (place: Place, source: number, gentle: boolean): number => {
    const isOpen = (i: number): boolean => !!net.lines[i]!.open;
    if ('line' in place ? !isOpen(place.line) : !net.nodes[place.node]!.ends.some((e) => follows[e.line] && isOpen(e.line))) return FADE_MIN;
    const near = spread(place, OPEN_REACH + FADE_MAX, isOpen);
    /** Where the roads go on beyond one of another source, and how far the own heights go on whole there. */
    const beyond = new Map<number, { distance: number; reach: number }>();
    const todo: number[] = [];
    const offer = (node: number, distance: number, reach: number): void => {
      const now = beyond.get(node);
      if (node < 0 || distance - reach >= FADE_MAX || (now && now.distance - now.reach <= distance - reach)) return;
      beyond.set(node, { distance, reach });
      todo.push(node);
    };
    const onward = (node: number, distance: number, reach: number, over: (line: number) => boolean): void => {
      for (const e of net.nodes[node]!.ends) if (follows[e.line] && over(e.line)) offer(net.lines[e.line]!.nodes[e.atStart ? 1 : 0], distance + net.lines[e.line]!.length, reach);
    };
    for (const [node, d] of near) onward(node, d, reachAt(d), (i) => !isOpen(i));
    for (const node of todo) onward(node, beyond.get(node)!.distance, beyond.get(node)!.reach, () => true);
    /** Where a line is seen from: arc length and direction there, how far that is from the structure, and how far the own heights go on whole. */
    const from = (i: number): { s: number; dir: 1 | -1; distance: number; reach: number }[] => {
      const l = net.lines[i]!;
      const out = [[l.nodes[0], 0, 1], [l.nodes[1], l.length, -1]].flatMap(([node, s, dir]) => [
        ...(near.has(node!) ? [{ s: s!, dir: dir as 1 | -1, distance: near.get(node!)!, reach: isOpen(i) ? OPEN_REACH : reachAt(near.get(node!)!) }] : []),
        ...(beyond.has(node!) ? [{ s: s!, dir: dir as 1 | -1, ...beyond.get(node!)! }] : []),
      ]);
      if ('line' in place && place.line === i) {
        if (place.end !== 1) out.push({ s: place.span[0], dir: -1, distance: 0, reach: OPEN_REACH });
        if (place.end !== 0) out.push({ s: place.span[1], dir: 1, distance: 0, reach: OPEN_REACH });
      }
      return out;
    };
    // how far the own heights are from the terrain where the fade starts
    let gap = 0;
    for (const i of new Set([...near.keys(), ...beyond.keys()].flatMap((node) => net.nodes[node]!.ends.map((e) => e.line)).concat('line' in place ? place.line : []))) {
      if (!follows[i]) continue;
      const l = net.lines[i]!;
      const seen = from(i);
      for (const x of seen)
        for (let d = 0; d <= FADE_MIN; d += GAP_STEP) {
          const s = x.s + x.dir * (x.reach + d - x.distance);
          // (the other way round it may be nearer)
          if (s < 0 || s > l.length || seen.some((y) => (s - y.s) * y.dir >= 0 && y.distance + (s - y.s) * y.dir - y.reach < d - 1e-6)) continue;
          const v = Math.abs(ownHeightAt(l, s) - heightAt(...pointAt(l, s)));
          if (v > gap) gap = v;
        }
    }
    const length = fadeFor(gap, gentle);
    for (const [node, d] of near) if (d < OPEN_REACH + length) openAt[node]!.push({ source, distance: d, fade: length });
    for (const [node, { distance, reach }] of beyond) if (distance < reach + length) openAt[node]!.push({ source, distance, fade: length, reach });
    return length;
  };

  /** Adds a structure (`gentle`: a stretch off the terrain): finds how far the own heights are from the terrain where its fade starts, and tells the nodes in reach. */
  const add = (place: Place, gentle = false): number => {
    const source = fadeOf.length;
    const near = spread(place, OWN_REACH + FADE_MAX);
    const lines = new Set<number>('line' in place ? [place.line] : []);
    for (const [node, d] of near) if (d < OWN_REACH + FADE_MIN) for (const e of net.nodes[node]!.ends) if (follows[e.line]) lines.add(e.line);
    let gap = 0;
    for (const i of lines) {
      const l = net.lines[i]!;
      // at distances from the structure, not along the line: a line cut at the network's edge gives the same ones
      const starts: [number, 1 | -1][] = [[-(near.get(l.nodes[0]) ?? Infinity), 1], [l.length + (near.get(l.nodes[1]) ?? Infinity), -1]];
      if ('line' in place && place.line === i) starts.push([place.span[0], -1], [place.span[1], 1]);
      // what lies past the other end is that one's
      const other: 1 | -1 | undefined = 'line' in place && place.line === i && place.end !== undefined ? (place.end ? -1 : 1) : undefined;
      for (const [k, [from, dir]] of starts.entries()) {
        if (k > 1 && dir === other) continue;
        for (let d = OWN_REACH; d <= OWN_REACH + FADE_MIN; d += GAP_STEP) {
          const s = from + dir * d;
          if (!(s >= 0 && s <= l.length)) continue;
          // the other way round it may be nearer, where the road keeps its own heights whatever the terrain does
          if (starts.some(([f, way]) => (s - f) * way >= 0 && (s - f) * way < OWN_REACH)) continue;
          if ('line' in place && place.line === i && s >= place.span[0] && s <= place.span[1]) continue;
          const v = Math.abs(ownHeightAt(l, s) - heightAt(...pointAt(l, s)));
          if (v > gap) gap = v;
        }
      }
    }
    const length = fadeFor(gap, gentle);
    fadeOf.push(length);
    for (const [node, d] of near) if (d < OWN_REACH + length) seenAt[node]!.push({ source, distance: d, fade: length });
    openFadeOf.push(addOpen(place, source, gentle));
    return source;
  };

  net.nodes.forEach((n, node) => {
    const structure = n.kind === 'portal' || n.ends.some((e) => ownHeights(net.lines[e.line]!));
    if (structure && n.ends.some((e) => follows[e.line])) add({ node }, n.ends.some((e) => net.lines[e.line]!.carried && off.has(e.line)));
  });
  /** Per line, its stretches under other roads and off the terrain with the numbers of the structures at their two ends, in order. */
  const crossed = new Map<number, { span: Span; sources: [number, number] }[]>();
  const cross = (line: number, spans: readonly Span[], sourcesOf: (span: Span) => [number, number]): void => {
    if (follows[line]) crossed.set(line, [...(crossed.get(line) ?? []), ...spans.map((span) => ({ span, sources: sourcesOf(span) }))].sort((a, b) => a.span[0] - b.span[0]));
  };
  for (const [line, spans] of under)
    cross(line, spans, (span) => {
      const source = add({ line, span });
      return [source, source];
    });
  // a stretch off the terrain can be so long that a block sees only one end of it: each end fades by what lies there
  for (const [line, spans] of off) cross(line, spans, (span) => [add({ line, span, end: 0 }, true), add({ line, span, end: 1 }, true)]);

  // the roads between two structures that are too short for both fades
  const whole = new Map<number, Span[]>();
  const between = new Set<number>();
  net.lines.forEach((l, i) => {
    if (!follows[i]) return;
    const [n0, n1] = l.nodes;
    const at = (n: number): readonly Seen[] => (n >= 0 ? seenAt[n]! : []);
    const distanceAt = (n: number, source: number): number => at(n).find((x) => x.source === source)?.distance ?? Infinity;
    // seen from an end without crossing this line
    const outside = (n: number, other: number): Seen[] => at(n).filter((x) => x.distance < distanceAt(other, x.source) + l.length - 1e-6);
    const own = crossed.get(i) ?? [];
    type Reached = { source: number; distance: number }[];
    /** A place with own heights: what is seen on its near side (`seen`) and on its far side (`beyond`). */
    const stops: { from: number; to: number; seen: Reached; beyond: Reached; node: number }[] = [
      { from: 0, to: 0, seen: [], beyond: outside(n0, n1), node: n0 },
      ...own.map((c) => ({ from: c.span[0], to: c.span[1], seen: [{ source: c.sources[0], distance: 0 }], beyond: [{ source: c.sources[1], distance: 0 }], node: -1 })),
      { from: l.length, to: l.length, seen: outside(n1, n0), beyond: [], node: n1 },
    ];
    for (let k = 0; k + 1 < stops.length; k++) {
      const [a, b] = [stops[k]!, stops[k + 1]!];
      if (!a.beyond.some((x) => b.seen.some((y) => x.source !== y.source && x.distance + (b.from - a.to) + y.distance <= BETWEEN))) continue;
      const list = whole.get(i);
      if (list) list.push([a.to, b.from]);
      else whole.set(i, [[a.to, b.from]]);
      for (const n of [a.node, b.node]) if (n >= 0) between.add(n);
    }
  });
  // the other roads at their nodes start with their own heights as well
  for (const node of between) if (!seenAt[node]!.some((x) => x.distance === 0)) add({ node });

  const weightOf = (distance: number, length: number, reach = OWN_REACH): number => fade((distance - reach) / length);
  return (i, s) => {
    if (!follows[i]) return 0;
    const l = net.lines[i]!;
    if (whole.get(i)?.some(([a, b]) => s >= a && s <= b)) return 1;
    let w = 0;
    for (const [n, d] of [[l.nodes[0], s], [l.nodes[1], l.length - s]] as const) if (n >= 0) {
      for (const x of seenAt[n]!) w = Math.max(w, weightOf(x.distance + d, x.fade));
      for (const x of openAt[n]!) w = Math.max(w, weightOf(x.distance + d, x.fade, x.reach ?? (l.open ? OPEN_REACH : reachAt(x.distance))));
    }
    for (const c of crossed.get(i) ?? []) {
      const [d, source] = [Math.max(0, c.span[0] - s, s - c.span[1]), c.sources[s < c.span[0] ? 0 : 1]];
      w = Math.max(w, weightOf(d, fadeOf[source]!), l.open ? weightOf(d, openFadeOf[source]!, OPEN_REACH) : 0);
    }
    return w;
  };
}
