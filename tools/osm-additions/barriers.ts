/**
 * The barriers beside the roads of an extract (tools/map/README.md, "Guardrails, fences and noise barriers"): guardrails,
 * concrete barriers and noise barriers near any drawn road, and the fences that run along a motorway. A fence beside
 * another road is mostly the edge of a private plot, so it is not here. Nor are walls: they come from the survey.
 */
import { boundingRect, pad, rectsOverlap, type Rect } from '../lib/geometry.ts';
import { distance, type P } from '../lib/polyline.ts';
import { BARRIER_KINDS, type BarrierKind } from '../map/world/walls-format.ts';
import type { LocalMap } from '../osm-import/features.ts';
import type { Tags } from '../osm-import/pbf.ts';
import { isInside } from './areas.ts';
import { isWireFence, lengthOf, metresOf, onceEach } from './fences.ts';
import { ADDITIONS_MARGIN, type MappedBarrier } from './format.ts';
import { SegmentIndex, type TlmLine } from './match.ts';

/** A barrier belongs to a road up to this far from its edge, m; the build looks closer (tools/map/road-barriers.ts). */
const REACH = 15;
/** The fence of a motorway: at least so long, m, and along it for this share of its length. */
const FENCE = { shortest: 100, share: 0.6, reach: 25 } as const;
/** The widest carriageway beside the line of a road, m. */
const WIDEST = 25;
const STEP = 5;

const MOTORWAYS: ReadonlySet<string> = new Set(['Autobahn', 'Autostrasse']);

/** What stands there, or undefined. On a bridge the game draws rails of its own. */
export function barrierKind(t: Tags): BarrierKind | undefined {
  if (isInside(t) || Number(t.layer) || Number(t.level) || t.tunnel || (t.bridge && t.bridge !== 'no')) return undefined;
  if (t.wall === 'noise_barrier' || t.barrier === 'noise_barrier') return 'noise';
  if (t.barrier === 'guard_rail') return 'guardrail';
  if (t.barrier === 'jersey_barrier') return 'concrete';
  return isWireFence(t) ? 'fence' : undefined;
}

/** The places every STEP metres along a line. */
const placesOn = (pts: readonly P[]): P[] =>
  pts.slice(1).flatMap((b, i): P[] => {
    const a = pts[i]!;
    const n = Math.max(1, Math.ceil(distance(a, b) / STEP));
    return Array.from({ length: n }, (_, k): P => [a[0] + ((b[0] - a[0]) * (k + 0.5)) / n, a[1] + ((b[1] - a[1]) * (k + 0.5)) / n]);
  });

/** The barriers that reach into `rect` or its margin, in a fixed order. `roads`: the drawn roads around it. `taken`: the ways that are something else already (the fence of an airport or of a sports court). */
export function barriersOf(map: LocalMap, roads: readonly TlmLine[], rect: Rect, taken: ReadonlySet<string>): MappedBarrier[] {
  const wide = pad(rect, ADDITIONS_MARGIN);
  const open = new SegmentIndex(roads.filter((r) => r.level !== 'tunnel'));
  const beside = (p: P, reach: number, motorway: boolean): boolean => {
    for (const { item, d } of open.near(p, reach + WIDEST)) if (d - Math.max(item.width / 2, item.offset + item.width / 2) <= reach && (!motorway || MOTORWAYS.has(item.kind))) return true;
    return false;
  };
  const found = [...map.osm.ways.values()]
    .flatMap((w): MappedBarrier[] => {
      const kind = barrierKind(w.tags);
      const osm = `w${w.id}`;
      if (!kind || taken.has(osm)) return [];
      const line = map.points(w.refs);
      if (line.length < 2 || !rectsOverlap(boundingRect([[line.map(([e, n]): [number, number] => [e, n])]]), wide)) return [];
      if (kind === 'fence') {
        if (lengthOf(line) < FENCE.shortest) return [];
        const places = placesOn(line);
        if (places.filter((p) => beside(p, FENCE.reach, true)).length < FENCE.share * places.length) return [];
      } else if (!placesOn(line).some((p) => beside(p, REACH, false))) return [];
      const height = metresOf(w.tags.height, 0.3, 8);
      return [{ kind, osm, line, ...(height ? { height } : {}) }];
    });
  // (one mapped twice, stands once)
  return BARRIER_KINDS.flatMap((k) => onceEach(found.filter((b) => b.kind === k)))
    .sort((a, b) => Number(a.osm.slice(1)) - Number(b.osm.slice(1)));
}
