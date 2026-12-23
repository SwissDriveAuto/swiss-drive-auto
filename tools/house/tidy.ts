/** Cleans what people write by hand: outlines that repeat a point, e.g. the first one at the end. */
import { len2, sub2 } from './geometry.ts';
import type { Plan, Vec2 } from './types.ts';

/** Points nearer to the next one than this are the same point, m. */
const SAME = 1e-4;

/** Numbers of the corners that stay: those that are not the same as the next one. */
const corners = (ring: readonly Vec2[]): number[] => ring.map((_, i) => i).filter((i) => len2(sub2(ring[i]!, ring[(i + 1) % ring.length]!)) > SAME);

const tidyRing = (ring: readonly Vec2[]): Vec2[] => corners(ring).map((i) => ring[i]!);
const tidy = <T extends { outline: Vec2[] }>(x: T): T => ({ ...x, outline: tidyRing(x.outline) });

/** The plan without repeated points in its outlines. */
export function tidyPlan(plan: Plan): Plan {
  return {
    ...plan,
    ...(plan.rooms ? { rooms: plan.rooms.map(tidy) } : {}),
    slabs: plan.slabs.map((s) => ({ ...tidy(s), ...(s.holes ? { holes: s.holes.map(tidy) } : {}) })),
    ...(plan.stairs ? { stairs: plan.stairs.map((s) => ({ ...s, parts: s.parts.map((p) => (p.type === 'landing' ? tidy(p) : p)) })) } : {}),
    ...(plan.roof
      ? {
          roof: {
            ...plan.roof,
            parts: plan.roof.parts.map((p) => {
              if (p.type !== 'sloped') return p;
              // the gable edges keep their corner; one that is not there stays wrong, for `validate`
              const kept = corners(p.outline);
              const gables = p.gables?.flatMap((g) => (g >= p.outline.length ? [g] : kept.includes(g) ? [kept.indexOf(g)] : []));
              return { ...tidy(p), ...(gables ? { gables } : {}) };
            }),
          },
        }
      : {}),
  };
}
