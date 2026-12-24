/** What the fences of airports and of sports courts share (`barrier=fence`): which ones are of wire, how high they are, and those that are mapped twice. */
import { distance, footOf, type P } from '../lib/polyline.ts';
import type { Tags } from '../osm-import/pbf.ts';

const OTHER_TYPES = new Set(['wood', 'post_and_rail', 'split_rail', 'railing', 'hedge', 'electric', 'pole']);
/** A fence of wire on the ground, as far as the tags say. */
export const isWireFence = (t: Tags): boolean => t.barrier === 'fence' && !t.power && !Number(t.layer) && !Number(t.level) && !OTHER_TYPES.has(t.fence_type ?? '');

/** A number with or without its unit, m; undefined when it is none, or out of the range. */
export const metresOf = (v: string | undefined, least: number, most: number): number | undefined => {
  const n = Number(/^(\d+(?:[.,]\d+)?)\s*m?$/.exec(v?.trim() ?? '')?.[1]?.replace(',', '.'));
  return n >= least && n <= most ? n : undefined;
};

export const lengthOf = (pts: readonly P[]): number => pts.reduce((s, p, i) => (i ? s + distance(pts[i - 1]!, p) : 0), 0);

/** Two lines this near to each other are one fence, m. */
const SAME = 1.5;
/** Each fence once: some are mapped twice, one over the other. The longer one stays. */
export function onceEach<T extends { osm: string; line: readonly P[] }>(found: readonly T[]): T[] {
  const kept: T[] = [];
  for (const f of [...found].sort((a, b) => lengthOf(b.line) - lengthOf(a.line) || Number(a.osm.slice(1)) - Number(b.osm.slice(1))))
    if (!kept.some((k) => f.line.filter((p) => footOf(k.line, p).d < SAME).length > 0.8 * f.line.length)) kept.push(f);
  return kept;
}
