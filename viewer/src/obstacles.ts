/**
 * The kinds of objects that can stand in a vehicle's way, and which of them are drawn and stop it (pure, no DOM): in a
 * free drive as the settings say, in a race as the run's class says, whatever the settings. `OBSTACLES` is the one list: a new
 * kind joins with one line there, and the layer that draws it asks `obstacleRules`.
 *
 * Trees are not in this list: they have their own setting and their own part of the race class (race-model.ts `RaceClass`).
 * Those on a roundabout also need `roundabouts`.
 */
import { PARKED_CARS_CHOICES } from './graphics.ts';
import type { Options } from './settings.ts';

/** What the vehicle drives in: a free drive, an arcade race (a clear road) or a realistic one (the objects stand). */
export type ObstacleMode = 'free' | 'arcade' | 'realistic';

/** How the objects of a kind are now. */
export interface ObstacleRule {
  /** The share of them drawn, 0 … 1 (0: none). The same ones stay every time. */
  readonly share: number;
  /** Those drawn stop the vehicle. */
  readonly solid: boolean;
  /** Those on a zebra crossing of the player are left out: in a free drive only, as racers have different crossings and must meet the same obstacles. */
  readonly offCrossings?: true;
}

const STANDS: ObstacleRule = { share: 1, solid: true };
/** Drawn, and driven through. */
const SHOWN: ObstacleRule = { share: 1, solid: false };
/** What does not stop the vehicle in an arcade race is not drawn either. */
const GONE: ObstacleRule = { share: 0, solid: false };

/** The share of the parking places in use that each of the `parkedCars` choices keeps. */
export const PARKED_CARS_SHARE: Readonly<Record<(typeof PARKED_CARS_CHOICES)[number], number>> = { many: 1, few: 0.3, none: 0 };

/** The settings of the free drive that the kinds follow, and whether it is night, which counts in every mode but never for what is solid. */
export type ObstacleOptions = Pick<Options, 'parkedCars' | 'guardrails' | 'roadHumps' | 'night'>;

interface ObstacleKindSpec {
  /** In a free drive (default: it stands). */
  free?: (o: ObstacleOptions) => ObstacleRule;
  /** In an arcade race (default: it is gone). */
  arcade?: ObstacleRule | ((o: Pick<ObstacleOptions, 'night'>) => ObstacleRule);
  /** In a realistic race (default: it stands). */
  realistic?: ObstacleRule;
}

const SPECS = {
  parkedCars: { free: (o) => ({ share: PARKED_CARS_SHARE[PARKED_CARS_CHOICES[o.parkedCars] ?? 'many'], solid: true, offCrossings: true }) },
  // (by night they light an arcade race too, and the vehicle drives through them)
  streetLamps: { arcade: (o) => (o.night ? SHOWN : GONE) },
  /** The mapped traffic lights, benches, fountains and bus stops (street-furniture.ts). */
  streetFurniture: {},
  /** What stands in the middle of a roundabout: the trees and the mound (roundabouts.ts). */
  roundabouts: { free: (o) => (o.roadHumps ? STANDS : GONE) },
  /** Speed tables, humps, bumps and cushions on the road (speed-tables.ts): `solid` ones lift the vehicle. */
  speedTables: { free: (o) => (o.roadHumps ? STANDS : GONE) },
  /** They keep the vehicle on the bridge in every race. */
  bridgeRails: { free: (o) => ({ share: 1, solid: o.guardrails }), arcade: STANDS },
  /** The railings of the bridges of paths that are short and low (path-rails.ts): in every race one can leave such a bridge at its side. */
  lowPathRails: { free: (o) => ({ share: 1, solid: o.guardrails }), arcade: SHOWN, realistic: SHOWN },
  /** The walls beside the roads keep the vehicle on the road too (walls.ts), and so does the fence of an airport (airport-fences.ts). The default for races: with `arcade: GONE` an arcade race has none. */
  walls: { free: (o) => ({ share: 1, solid: o.guardrails }), arcade: STANDS },
  /** The guardrails, concrete and noise barriers, and the fences of a motorway (tools/map/road-barriers.ts), as the walls. */
  barriers: { free: (o) => ({ share: 1, solid: o.guardrails }), arcade: STANDS },
  /** Walls and barriers on a traffic island or in a roundabout: a part of the island, which is gone in an arcade race and where the vehicle drives straight over it. */
  islandWalls: { free: (o) => (o.roadHumps ? { share: 1, solid: o.guardrails } : GONE) },
} satisfies Record<string, ObstacleKindSpec>;

export type ObstacleKind = keyof typeof SPECS;
export const OBSTACLES: Readonly<Record<ObstacleKind, ObstacleKindSpec>> = SPECS;

export type ObstacleRules = Readonly<Record<ObstacleKind, ObstacleRule>>;

/** Every kind's rule in `mode`; the settings `o` count in a free drive only, but for the night. */
export function obstacleRules(mode: ObstacleMode, o: ObstacleOptions): ObstacleRules {
  const arcade = (r: NonNullable<ObstacleKindSpec['arcade']>): ObstacleRule => (typeof r === 'function' ? r(o) : r);
  const rule = (s: ObstacleKindSpec): ObstacleRule => (mode === 'realistic' ? (s.realistic ?? STANDS) : mode === 'arcade' ? arcade(s.arcade ?? GONE) : (s.free?.(o) ?? STANDS));
  return Object.fromEntries(Object.entries(OBSTACLES).map(([kind, spec]) => [kind, rule(spec)])) as Record<ObstacleKind, ObstacleRule>;
}
