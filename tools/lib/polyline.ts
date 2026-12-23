/** Places on lines in plan: the foot of a point, and a place by its distance along the line. */

/** East and north, m. */
export type P = readonly [number, number];

export const distance = (a: P, b: P): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The place on a line closest to a point: how far along, from it, and there. */
export interface Foot {
  s: number;
  d: number;
  at: P;
}

/** The nearest place on segment a–b. */
export function footOn(p: P, a: P, b: P): { t: number; at: P; d: number } {
  const [de, dn] = [b[0] - a[0], b[1] - a[1]];
  const l2 = de * de + dn * dn;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * de + (p[1] - a[1]) * dn) / l2)) : 0;
  const at: P = [a[0] + t * de, a[1] + t * dn];
  return { t, at, d: distance(p, at) };
}

export function footOf(pts: readonly P[], p: P): Foot {
  let best: Foot = { s: 0, d: Infinity, at: pts[0]! };
  let s = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const f = footOn(p, pts[i]!, pts[i + 1]!);
    const l = distance(pts[i]!, pts[i + 1]!);
    if (f.d < best.d) best = { s: s + f.t * l, d: f.d, at: f.at };
    s += l;
  }
  return best;
}

/** The place `s` metres along a line, moved `offset` metres to its right, and the direction there. */
export function placeOn(pts: readonly P[], s: number, offset = 0): { at: P; dir: P } {
  let from = 0;
  for (let i = 0; ; i++) {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    const l = distance(a, b);
    if (s > from + l && i + 2 < pts.length) {
      from += l;
      continue;
    }
    const t = l ? Math.max(0, Math.min(1, (s - from) / l)) : 0;
    const dir: P = l ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : [1, 0];
    return { at: [a[0] + t * (b[0] - a[0]) + dir[1] * offset, a[1] + t * (b[1] - a[1]) - dir[0] * offset], dir };
  }
}
