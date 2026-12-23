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
 * there. Both are judged at each place by what lies within WINDOW of it, so
 * that every block that has the place says the same. A taper has no heights of
 * its own: it has a deck where the road it lies on has one.
 *
 * Only motorways, expressways, their ramps, access roads and service areas
 * (`RoadLine.motorway`): the class where the survey is good and a dip hurts.
 * Not those of an OpenStreetMap import, whose heights are estimates.
 */
import { BETWEEN, OWN_REACH, stationOn, type RawLine, type Span } from './road-decks.ts';
import { SHARP_TURN, type P2 } from './road-network.ts';
import type { RoadLine } from './roads.ts';

/** A road leaves the terrain where the two differ by more than this, m. */
export const OFF_GROUND = 1;
/** Shorter stretches do not count, m: the profile's smoothing takes most of them away. */
const MIN_STRETCH = 6;
/** Spacing of the heights compared, m. */
const STEP = 2;
/** How even a height is: how far it lies off the middle of the heights this far before and after it, m. */
const EVEN_REACH = [10, 20] as const;
/** That is measured on the stretch and this far around it, m, */
const AROUND = 30;
/** but no further than this from the place that is judged. A surveyed point says something about the road up to this far from it, too. */
const WINDOW = 150;
/** How far away the heights are that decide about a place, m: a network must reach this much further. */
export const OFF_TERRAIN_REACH = WINDOW + EVEN_REACH[1];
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

/** The place on a line nearest to p, m along it, and how far that is. */
function nearestOn(l: RawLine, cum: readonly number[], p: P2): [at: number, distance: number] {
  let best: [number, number] = [0, Infinity];
  for (let i = 0; i + 1 < l.pts.length; i++) {
    const [a, b] = [l.pts[i]!, l.pts[i + 1]!];
    const [e, n, length] = [b[0] - a[0], b[1] - a[1], cum[i + 1]! - cum[i]!];
    const t = length > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * e + (p[1] - a[1]) * n) / length ** 2)) : 0;
    const d = Math.hypot(p[0] - a[0] - e * t, p[1] - a[1] - n * t);
    if (d < best[1]) best = [cum[i]! + length * t, d];
  }
  return best;
}

/**
 * The stretches of the motorway lines that leave the terrain, per line.
 * `cums`: arc lengths at the lines' points. `held`: where a line has its own
 * heights already (a crossing or its deck). `nodeKey`: the network's key of a
 * line end. `tapers`: the lines beside each piece of a taper. `heightAt` must be NaN where no detailed heights are known.
 */
export function offTerrain(lines: readonly RawLine[], cums: readonly number[][], held: (line: number) => { decks: readonly Span[]; under: readonly Span[] }, heightAt: (e: number, n: number) => number, nodeKey: (p: RawLine['pts'][number]) => string, tapers: ReadonlyMap<RoadLine, readonly RoadLine[]> = new Map()): Map<number, OffTerrain[]> {
  const out = new Map<number, OffTerrain[]>();
  const motorways = lines.flatMap((l, i) => (l.src.motorway && !tapers.has(l.src) && !l.src.carried && !l.src.tunnel && l.zs.every(Number.isFinite) ? [i] : []));
  if (!motorways.length) return out;
  const endKeys = (l: RawLine): [string, string] => [nodeKey(l.pts[0]!), nodeKey(l.pts[l.pts.length - 1]!)];
  const nodes = new Map(motorways.flatMap((i) => endKeys(lines[i]!)).map((k) => [k, { ends: [] as P2[], structure: false, off: 0 }]));
  lines.forEach((l, i) =>
    endKeys(l).forEach((k, e) => {
      const node = nodes.get(k);
      if (!node) return;
      // the direction it leaves in, as the network takes it
      const length = cums[i]!.at(-1)!;
      const [p, q] = [l.pts[e ? l.pts.length - 1 : 0]!, stationOn(l, cums[i]!, e ? length - Math.min(3, length / 2) : Math.min(3, length / 2)).p];
      node.ends.push([q[0] - p[0], q[1] - p[1]]);
      if (l.src.tunnel || l.src.carried) node.structure = true;
    }),
  );
  /** Whether the network makes a node a junction, with a patch: also a sharp bend. */
  const isJunction = ({ ends: [a, b, ...more] }: { ends: P2[] }): boolean => {
    if (more.length || !a || !b) return more.length > 0;
    return Math.acos(Math.max(-1, Math.min(1, -(a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b))))) > SHARP_TURN;
  };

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
    const has: Span[] = start.structure && end.structure && length <= BETWEEN ? [[0, length]] : [...held(i).decks, ...held(i).under].map(([a, b]) => [a - OWN_REACH, b + OWN_REACH]);
    if (start.structure) has.push([-Infinity, OWN_REACH]);
    if (end.structure) has.push([length - OWN_REACH, Infinity]);
    // from point to point, so the same places are compared wherever the network cuts the line
    const stations = cum.flatMap((s, k) => {
      const from = cum[k - 1];
      if (from === undefined) return [s];
      // those of the whole segment where the network's edge cuts it
      const [a, b] = [from - (k === 1 ? (l.beyond?.[0] ?? 0) : 0), s + (k === cum.length - 1 ? (l.beyond?.[1] ?? 0) : 0)];
      const n = Math.max(1, Math.ceil((b - a) / STEP));
      return [...Array.from({ length: n }, (_, j) => a + ((b - a) * (j + 1)) / n).filter((x) => x > from + 1e-6 && x < s - 1e-6), s];
    });
    /** The surveyed points off the ground; not those where the network's edge cuts the line. */
    const surveyed = cum.filter((s, k) => !(k === 0 ? l.cut[0] : k === cum.length - 1 && l.cut[1]) && Math.abs(gap(s)) > OFF_GROUND);
    const unevenness = new Map<number, [own: number, terrain: number]>();
    const unevenOf = (k: number): [number, number] => {
      const known = unevenness.get(k);
      if (known) return known;
      const v: [number, number] = [unevenAt(own, stations[k]!, length), unevenAt(terrain, stations[k]!, length)];
      unevenness.set(k, v);
      return v;
    };
    /** Whether the road is where the survey says, at station m, in the stretch `span`. */
    const holds = (m: number, span: Span): boolean => {
      const s = stations[m]!;
      const near = [m];
      for (let k = m - 1; k >= 0 && stations[k]! >= Math.max(span[0] - AROUND, s - WINDOW); k--) near.push(k);
      for (let k = m + 1; k < stations.length && stations[k]! <= Math.min(span[1] + AROUND, s + WINDOW); k++) near.push(k);
      const uneven = median(near.map((k) => unevenOf(k)[1]));
      if (median(near.map((k) => unevenOf(k)[0])) > Math.max(EVEN, uneven)) return false;
      return uneven > UNEVEN || surveyed.some((v) => v >= span[0] && v <= span[1] && Math.abs(v - s) <= WINDOW);
    };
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
      const add = (part: Span): void => void found.push({ line: i, span: part, above: sign > 0, touches: keys.filter((_, e) => !l.cut[e]! && (e ? part[1] >= length : part[0] <= 0)) });
      let from: number | undefined;
      for (let m = first; m <= k; m++) {
        const held = holds(m, span);
        if (held && from === undefined) from = m === first ? span[0] : stations[m]!;
        if (!held && from !== undefined) {
          add([from, stations[m - 1]!]);
          from = undefined;
        }
      }
      if (from !== undefined) add([from, span[1]]);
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
      const [a, b] = endKeys(lines[line]!).map((k) => (isJunction(nodes.get(k)!) ? JUNCTION_GROUND : 0)) as [number, number];
      const deck: Span = [Math.max(span[0], a), Math.min(span[1], length - b)];
      if (deck[1] > deck[0]) stretch.deck = deck;
    }
    const list = out.get(line);
    if (list) list.push(stretch);
    else out.set(line, [stretch]);
  }

  // a taper lies on its host's surface: on a deck where that one is off the ground and the taper would be too
  const bySource = new Map<RoadLine, number[]>();
  lines.forEach((l, i) => bySource.set(l.src, [...(bySource.get(l.src) ?? []), i]));
  lines.forEach((l, i) => {
    const hosts = tapers.get(l.src)?.flatMap((h) => bySource.get(h) ?? []).filter((h) => lines[h]!.zs.every(Number.isFinite)) ?? [];
    if (!hosts.length || !l.src.motorway || l.src.carried || l.src.tunnel) return;
    const length = cums[i]!.at(-1)!;
    const isUp = (s: number): boolean => {
      const { p } = stationOn(l, cums[i]!, s);
      const [host, at] = hosts.map((h): [number, number, number] => [h, ...nearestOn(lines[h]!, cums[h]!, p)]).reduce((a, b) => (b[2] < a[2] ? b : a));
      const up = lines[host]!.src.carried || [...held(host).decks, ...(out.get(host)?.flatMap((o) => (o.deck ? [o.deck] : [])) ?? [])].some(([a, b]) => at >= a && at <= b);
      return up && stationOn(lines[host]!, cums[host]!, at).z - heightAt(...p) > OFF_GROUND;
    };
    const n = Math.max(1, Math.ceil(length / STEP));
    const decks: Span[] = [];
    for (let k = 0; k < n; k++) {
      const [a, b] = [(length * k) / n, (length * (k + 1)) / n];
      if (!isUp((a + b) / 2)) continue;
      const last = decks.at(-1);
      if (last && a - last[1] < 1e-6) last[1] = b;
      else decks.push([a, b]);
    }
    if (decks.length) out.set(i, decks.map((deck) => ({ span: deck, deck })));
  });
  return out;
}
