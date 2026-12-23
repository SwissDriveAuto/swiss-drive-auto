/**
 * Where a motorway leaves the terrain model: a ramp on a structure that the
 * data does not mark, a carriageway beside a slope, a hole that an underpass
 * leaves in the terrain, or a junction that is newer than the terrain model.
 * The terrain is not the road's surface there, and the line's own surveyed
 * heights count (road-heights.ts). Where such a stretch lies above the ground
 * it becomes a deck (road-decks.ts); where it lies below, the ground is cut
 * down to the road as beside any other.
 *
 * The survey can be wrong too. A road is even, so of the two the evener one
 * is the road: a stretch counts only where the line is about as even as a
 * road, or at least as even as the terrain. And where only the straight line
 * between two of its points leaves a smooth terrain, nobody measured the road
 * there (the lines of an OpenStreetMap import have the terrain's height at
 * their points, which can lie far apart).
 *
 * Only motorways, expressways, their ramps, access roads and service areas
 * (`RoadLine.motorway`): the class where the survey is good and a dip hurts.
 */
import { BETWEEN, OWN_REACH, stationOn, type RawLine, type Span } from './road-decks.ts';

/** A road leaves the terrain where the two differ by more than this, m. */
export const OFF_GROUND = 1;
/** Shorter stretches do not count, m: the profile's smoothing takes most of them away. */
const MIN_STRETCH = 6;
/** Spacing of the heights compared, m. */
const STEP = 2;
/** How even a height is: how far it lies off the middle of the heights this far before and after it, m. */
const EVEN_REACH = [10, 20] as const;
/** That is measured on the stretch and this far around it, m. */
const AROUND = 30;
/** A line that is on average not more uneven than this is even enough for a road, m. */
const EVEN = 0.1;
/** Terrain that is on average more uneven than this is no road, m. */
const UNEVEN = 0.5;
/** A deck ends this far before a junction, m: the roads meet on the ground, which is raised to them. */
const JUNCTION_GROUND = 20;

/** A stretch of a line off the terrain. */
export interface OffTerrain {
  span: Span;
  /** The part that becomes a deck, where the road is above the ground. */
  deck?: Span;
}

const median = (values: readonly number[]): number => {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  return v.length ? v[v.length >> 1]! : 0;
};

/** How far a height lies off the middle of those before and after it, the largest over EVEN_REACH; NaN where there are none. */
function unevenAt(at: (s: number) => number, s: number, length: number): number {
  let most = Number.NaN;
  for (const d of EVEN_REACH) {
    if (s < d || s > length - d) continue;
    const v = Math.abs(at(s) - (at(s - d) + at(s + d)) / 2);
    if (!(v <= most)) most = Number.isFinite(v) ? v : most;
  }
  return most;
}

/**
 * The stretches of the motorway lines that leave the terrain, per line.
 * `cums`: arc lengths at the lines' points. `held`: where a line has its own
 * heights already (a crossing or its deck). `nodeKey`: the network's key of a
 * line end. `heightAt` must be NaN where no detailed heights are known.
 */
export function offTerrain(lines: readonly RawLine[], cums: readonly number[][], held: (line: number) => readonly Span[], heightAt: (e: number, n: number) => number, nodeKey: (p: RawLine['pts'][number]) => string): Map<number, OffTerrain[]> {
  const out = new Map<number, OffTerrain[]>();
  const motorways = lines.flatMap((l, i) => (l.src.motorway && !l.src.carried && !l.src.tunnel && l.zs.every(Number.isFinite) ? [i] : []));
  if (!motorways.length) return out;
  const endKeys = (l: RawLine): [string, string] => [nodeKey(l.pts[0]!), nodeKey(l.pts[l.pts.length - 1]!)];
  const nodes = new Map(motorways.flatMap((i) => endKeys(lines[i]!)).map((k) => [k, { ends: 0, structure: false, off: 0 }]));
  for (const l of lines)
    for (const k of endKeys(l)) {
      const node = nodes.get(k);
      if (!node) continue;
      node.ends++;
      if (l.src.tunnel || l.src.carried) node.structure = true;
    }

  /** The stretches of each line with one sign, before their length is judged. */
  const found: { line: number; span: Span; above: boolean; touches: string[] }[] = [];
  for (const i of motorways) {
    const l = lines[i]!;
    const cum = cums[i]!;
    const length = cum[cum.length - 1]!;
    const own = (s: number): number => stationOn(l, cum, s).z;
    const terrain = (s: number): number => heightAt(...stationOn(l, cum, s).p);
    const gap = (s: number): number => own(s) - terrain(s);
    const keys = endKeys(l);
    const [start, end] = [nodes.get(keys[0])!, nodes.get(keys[1])!];
    // where the line has its own heights anyway, beside marked structures and crossings
    const has: Span[] = start.structure && end.structure && length <= BETWEEN ? [[0, length]] : held(i).map(([a, b]) => [a - OWN_REACH, b + OWN_REACH]);
    if (start.structure) has.push([-Infinity, OWN_REACH]);
    if (end.structure) has.push([length - OWN_REACH, Infinity]);
    // from point to point, so the same places are compared wherever the network cuts the line
    const stations = cum.flatMap((s, k) => {
      const from = cum[k - 1];
      if (from === undefined) return [s];
      const n = Math.max(1, Math.ceil((s - from) / STEP));
      return Array.from({ length: n }, (_, j) => from + ((s - from) * (j + 1)) / n);
    });
    const gaps = stations.map(gap);
    const off = (k: number): number => (Math.abs(gaps[k]!) > OFF_GROUND ? Math.sign(gaps[k]!) : 0);
    /** Where the gap passes OFF_GROUND between two stations. */
    const edge = (k: number, next: number): number => {
      const [a, b] = [Math.abs(gaps[k]!), gaps[next]! * off(k)];
      return Number.isFinite(b) ? stations[k]! + ((stations[next]! - stations[k]!) * (a - OFF_GROUND)) / (a - b) : stations[k]!;
    };
    for (let k = 0; k < stations.length; k++) {
      const sign = off(k);
      if (!sign) continue;
      const first = k;
      // on over the bars and rims that part a hole
      for (let next = k + 1; next < stations.length && stations[next]! - stations[k]! < MIN_STRETCH && gaps[next]! * sign > 0; next++) if (off(next) === sign) k = next;
      const span: Span = [first > 0 ? edge(first, first - 1) : 0, k + 1 < stations.length ? edge(k, k + 1) : length];
      if (has.some(([a, b]) => a <= span[0] && b >= span[1])) continue;
      const near = stations.filter((s) => s >= span[0] - AROUND && s <= span[1] + AROUND);
      const uneven = median(near.map((s) => unevenAt(terrain, s, length)));
      if (median(near.map((s) => unevenAt(own, s, length))) > Math.max(EVEN, uneven)) continue;
      const measured = cum.some((s) => s >= span[0] && s <= span[1] && Math.abs(gap(s)) > OFF_GROUND);
      if (!measured && uneven <= UNEVEN) continue;
      found.push({ line: i, span, above: sign > 0, touches: keys.filter((_, e) => !l.cut[e]! && (e ? span[1] >= length : span[0] <= 0)) });
    }
  }
  // a stretch may go on over a node
  for (const f of found) for (const k of f.touches) nodes.get(k)!.off += f.span[1] - f.span[0];
  for (const { line, span, above, touches } of found) {
    const own = span[1] - span[0];
    if (own + touches.reduce((s, k) => s + nodes.get(k)!.off - own, 0) < MIN_STRETCH) continue;
    const stretch: OffTerrain = { span };
    if (above) {
      const length = cums[line]![cums[line]!.length - 1]!;
      const [a, b] = endKeys(lines[line]!).map((k) => (nodes.get(k)!.ends > 2 ? JUNCTION_GROUND : 0)) as [number, number];
      const deck: Span = [Math.max(span[0], a), Math.min(span[1], length - b)];
      if (deck[1] > deck[0]) stretch.deck = deck;
    }
    const list = out.get(line);
    if (list) list.push(stretch);
    else out.set(line, [stretch]);
  }
  return out;
}
