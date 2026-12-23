/**
 * Hard shoulders of motorways: how much paved ground the cadastral survey has
 * beside the lanes of a carriageway (tools/survey/widths.ts, `paved`), as
 * stretches of one width each.
 */

/** A stretch of a carriageway and the width of its hard shoulder, from the middle of the edge line to the edge of the road, m. */
export interface Shoulder {
  from: number;
  to: number;
  width: number;
}

/** A shoulder keeps its width over about this length at least, m: the two changes at its ends take 60 m each. */
const PART = 150;
/** Two parts whose widths differ by less are one, m. */
const ALIKE = 0.5;
/** The survey says something about a stretch when it knows this share of its places. */
const KNOWN = 0.4;
/** Else it is like the road up to this far from it, m. */
const AROUND = 200;
/** Widths are in steps of this, so that one road does not change by a few centimetres from line to line, m. */
const GRAIN = 0.5;

const mid = (v: readonly number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1]!;

/**
 * The shoulders along a stretch without a change of the lanes. `places`: how
 * wide the paved ground beside the edge line is at places along it, null
 * where it is not known (a bridge, mostly). `least` and `most`: the limits of
 * a width. Undefined where the survey says too little.
 */
export function shouldersOf(from: number, to: number, places: readonly (readonly [s: number, width: number | null])[], least: number, most: number): Shoulder[] | undefined {
  const median = (v: readonly number[]): number => Math.max(least, Math.min(most, Math.round(mid(v) / GRAIN) * GRAIN));
  const knownIn = (a: number, b: number): { s: number; w: number }[] => places.flatMap(([s, w]) => (w === null || s < a || s > b ? [] : [{ s, w }]));
  const known = knownIn(from, to);
  if (!known.length || known.length < KNOWN * places.filter(([s]) => s >= from && s <= to).length) {
    const near = knownIn(from - AROUND, to + AROUND);
    return near.length ? [{ from, to, width: median(near.map(({ w }) => w)) }] : undefined;
  }
  const n = Math.max(1, Math.round((to - from) / PART));
  let parts = Array.from({ length: n }, (_, i) => {
    const [a, b] = [from + ((to - from) * i) / n, from + ((to - from) * (i + 1)) / n];
    return { from: a, to: b, widths: known.filter(({ s }) => s >= a && s < b).map(({ w }) => w) };
  });
  // a part that nothing is known of goes to the one before it, or after it
  parts = parts.reduce<typeof parts>((out, p) => {
    const last = out[out.length - 1];
    if (last && (!p.widths.length || !last.widths.length)) out[out.length - 1] = { from: last.from, to: p.to, widths: [...last.widths, ...p.widths] };
    else out.push(p);
    return out;
  }, []);
  // the two most alike first
  while (parts.length > 1) {
    const steps = parts.slice(1).map((p, i) => Math.abs(median(p.widths) - median(parts[i]!.widths)));
    const i = steps.indexOf(Math.min(...steps));
    if (steps[i]! >= ALIKE) break;
    const [a, b] = [parts[i]!, parts[i + 1]!];
    parts.splice(i, 2, { from: a.from, to: b.to, widths: [...a.widths, ...b.widths] });
  }
  return parts.map((p) => ({ from: p.from, to: p.to, width: median(p.widths) }));
}
