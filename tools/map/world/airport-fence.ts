/**
 * Where the fence of an airport stands beside the drawn roads (tools/map/README.md, "Airports"): it is often mapped right
 * at the edge of the road along it, which the map draws a little wider or elsewhere. There the fence moves aside; where a
 * road goes through, it is open. Every rule looks at places, not at the tile, so two tiles agree on it.
 */
import { boundingRect, pad, rectsOverlap, type Rect } from '../../lib/geometry.ts';
import { distance, type P } from '../../lib/polyline.ts';
import { projectOnLine, type NetLine } from '../road-network.ts';
import { flareAt } from '../tunnel-lanes.ts';
import { simplify } from './navmap.ts';

/** From the edge of the road to a fence along it, m, and the farthest that the fence moves for it. */
const BESIDE = 0.4;
const MOST_SHIFT = 4;
/** An opening is this much wider than the road with its shoulders, on each side, m. */
const GATE = 1;
/** The fence runs along the road: the cosine of the largest angle between them. */
const ALONG = Math.cos((35 * Math.PI) / 180);
const STEP = 2;
/** What is left between two roads is no fence when it is shorter than this, m. */
const SHORTEST = 2;
const TOLERANCE = 0.1;

const boxOf = (pts: readonly P[]): Rect => boundingRect([[pts.map(([e, n]): [number, number] => [e, n])]]);
const side = (a: P, b: P, p: P): number => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const meet = (a: P, b: P, c: P, d: P): boolean => side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0;

/** The pieces of a fence that stand in `near`. */
export function fencePieces(line: readonly P[], roads: readonly NetLine[], near: Rect): P[][] {
  const around = pad(near, 40);
  const close = roads.filter((r) => !r.tunnel && !r.carried && r.pts.length > 1).map((r) => ({ r, box: pad(boxOf(r.pts), r.ext + 20) })).filter(({ box }) => rectsOverlap(box, near));
  const within = (r: Rect, [e, n]: P): boolean => e >= r.minE && e <= r.maxE && n >= r.minN && n <= r.maxN;

  /** Where the fence stands that is mapped at `p` and goes along `dir`; undefined where it is open. */
  const place = (p: P, dir: P): P | undefined => {
    let at = p;
    // (a second time: beside one road it can be on the next)
    for (let round = 0; round < 3; round++) {
      let worst: { by: number; away: P } | undefined;
      for (const { r, box } of close) {
        if (!within(box, at)) continue;
        const { s, d } = projectOnLine(r, [at[0], at[1]]);
        const i = Math.max(0, Math.min(r.pts.length - 2, r.cum.findIndex((c) => c > s) - 1));
        const [a, b] = [r.pts[i]!, r.pts[i + 1]!];
        const long = distance(a, b) || 1;
        const [ue, un] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
        if (Math.abs(ue * dir[0] + un * dir[1]) < ALONG) {
          if (d < r.ext + GATE) return undefined;
          continue;
        }
        const by = r.hw + flareAt(r, s) + BESIDE - d;
        // (beside the end of a road nothing moves)
        if (by <= 0 || s <= 0 || s >= r.cum.at(-1)!) continue;
        const left = side(a, b, at) >= 0 ? 1 : -1;
        if (!worst || by > worst.by) worst = { by, away: [-un * left, ue * left] };
      }
      if (!worst) return at;
      at = [at[0] + worst.away[0] * (worst.by + 0.01), at[1] + worst.away[1] * (worst.by + 0.01)];
      if (distance(at, p) > MOST_SHIFT) return undefined;
    }
    return undefined;
  };
  const overRoad = (a: P, b: P): boolean => {
    const box = boxOf([a, b]);
    return close.some(({ r, box: rb }) => rectsOverlap(rb, box) && r.pts.some((q, i) => i > 0 && meet(a, b, r.pts[i - 1]!, q)));
  };

  const out: P[][] = [];
  let part: P[] | undefined;
  const add = (at: P | undefined): void => {
    if (!at || (part && overRoad(part.at(-1)!, at))) part = undefined;
    if (!at) return;
    if (part) part.push(at);
    else out.push((part = [at]));
  };
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const long = distance(a, b);
    if (long < 0.01) continue;
    const dir: P = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
    const n = Math.ceil(long / STEP);
    for (let k = 0; k <= n; k++) {
      const p: P = [a[0] + (dir[0] * long * k) / n, a[1] + (dir[1] * long * k) / n];
      add(within(around, p) ? place(p, dir) : undefined);
    }
  }
  return out.flatMap((pts): P[][] => {
    const flat = simplify(pts.flatMap(([e, n]) => [e, n]), 2, TOLERANCE);
    const kept = Array.from({ length: flat.length / 2 }, (_, i): P => [flat[2 * i]!, flat[2 * i + 1]!]);
    return kept.length > 1 && kept.reduce((s, p, i) => (i ? s + distance(kept[i - 1]!, p) : 0), 0) >= SHORTEST ? [kept] : [];
  });
}
