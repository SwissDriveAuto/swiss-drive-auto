/**
 * Where a line stands that is mapped beside the roads (a fence, a guardrail): the drawn road can be wider than the real
 * one or lie elsewhere. Along a road the line moves aside; where a road goes through, it is open. The rule looks at
 * places, not at a tile, so two tiles agree on it.
 */
import { boundingRect, pad, rectsOverlap, type Rect } from '../lib/geometry.ts';
import { distance, type P } from '../lib/polyline.ts';
import { projectOnLine, type NetLine } from './road-network.ts';

/** The line runs along the road: the cosine of the largest angle between them. */
const ALONG = Math.cos((35 * Math.PI) / 180);

export interface BesideRules {
  /** So far from the middle of a road stands what runs along it, at least, m. */
  edge: (road: NetLine, s: number) => number;
  /** So far from the middle of a road across it the line is open, m. */
  gate: (road: NetLine, s: number) => number;
  /** The farthest that the line moves, m. */
  mostShift: number;
}

const boxOf = (pts: readonly P[]): Rect => boundingRect([[pts.map(([e, n]): [number, number] => [e, n])]]);
const side = (a: P, b: P, p: P): number => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const meet = (a: P, b: P, c: P, d: P): boolean => side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0;
export const within = (r: Rect, [e, n]: P): boolean => e >= r.minE && e <= r.maxE && n >= r.minN && n <= r.maxN;

/** The roads on the ground in and around a rectangle. */
export class OpenRoads {
  private readonly close: { r: NetLine; box: Rect }[];
  private readonly rules: BesideRules;

  constructor(roads: readonly NetLine[], near: Rect, rules: BesideRules) {
    this.close = roads.filter((r) => !r.tunnel && !r.carried && r.pts.length > 1).map((r) => ({ r, box: pad(boxOf(r.pts), r.ext + 20) })).filter(({ box }) => rectsOverlap(box, near));
    this.rules = rules;
  }

  /** Where the line stands that is mapped at `p` and goes along `dir`: `crossing` where a road goes through, `on-road` where it would have to move too far. */
  place(p: P, dir: P): P | 'crossing' | 'on-road' {
    let at = p;
    // (a second time: beside one road it can be on the next)
    for (let round = 0; round < 3; round++) {
      let worst: { by: number; away: P } | undefined;
      for (const { r, box } of this.close) {
        if (!within(box, at)) continue;
        const { s, d } = projectOnLine(r, [at[0], at[1]]);
        const i = Math.max(0, Math.min(r.pts.length - 2, r.cum.findIndex((c) => c > s) - 1));
        const [a, b] = [r.pts[i]!, r.pts[i + 1]!];
        const long = distance(a, b) || 1;
        const [ue, un] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
        if (Math.abs(ue * dir[0] + un * dir[1]) < ALONG) {
          if (d < this.rules.gate(r, s)) return 'crossing';
          continue;
        }
        const by = this.rules.edge(r, s) - d;
        // (beside the end of a road nothing moves)
        if (by <= 0 || s <= 0 || s >= r.cum.at(-1)!) continue;
        const left = side(a, b, at) >= 0 ? 1 : -1;
        if (!worst || by > worst.by) worst = { by, away: [-un * left, ue * left] };
      }
      if (!worst) return at;
      at = [at[0] + worst.away[0] * (worst.by + 0.01), at[1] + worst.away[1] * (worst.by + 0.01)];
      if (distance(at, p) > this.rules.mostShift) return 'on-road';
    }
    return 'on-road';
  }

  /** Whether the way from `a` to `b` goes over a road. */
  crosses(a: P, b: P): boolean {
    const box = boxOf([a, b]);
    return this.close.some(({ r, box: rb }) => rectsOverlap(rb, box) && r.pts.some((q, i) => i > 0 && meet(a, b, r.pts[i - 1]!, q)));
  }
}
