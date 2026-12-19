/**
 * The races list's rows as data: what the table on the map shows for a race
 * (kind, laps, length, gates, ramps, the time column, the player's own best
 * per class), built from the race, its results and its estimate without the
 * DOM, so other hosts and other lists (a shared races tab, host stats) show
 * the same columns the same way. The category marker of a class (`classMarker`)
 * is the one every screen uses for "car with trees" and the like.
 */
import { classResults, RECENT_RUNS, type RaceClass, type RaceDoc, type ResultDoc } from './race-model.ts';
import type { RaceEstimate } from './race-time.ts';
import { t, type EngineKey } from './locale.ts';

/** The four race classes in the order the list shows them: the car with trees (the default) first. */
export const RACE_CLASSES: readonly Readonly<RaceClass>[] = [
  { vehicle: 'car', trees: true },
  { vehicle: 'car', trees: false },
  { vehicle: 'bike', trees: true },
  { vehicle: 'bike', trees: false },
];

/** A class's marker: a short sign to show (`text`) and what it means in words, in the game's language (`label`, for the tooltip and `aria-label`). */
export interface ClassMarker {
  text: string;
  label: string;
}

/**
 * The marker of a race class: the vehicle's emoji, with a tree when the trees
 * stand (🚗🌲 car with trees, 🚗 car without, 🏍️🌲 / 🏍️ the motorbike), and
 * its label ("Car · with trees"). Emoji look a little different on each
 * platform; a later version may draw them from the engine's icons.
 */
export function classMarker(c: RaceClass): ClassMarker {
  const bike = c.vehicle === 'bike';
  const label: EngineKey = bike ? (c.trees ? 'races.marker.bikeTrees' : 'races.marker.bikeNoTrees') : c.trees ? 'races.marker.carTrees' : 'races.marker.carNoTrees';
  return { text: `${bike ? '🏍️' : '🚗'}${c.trees ? '🌲' : ''}`, label: t(label) };
}

/** The median of some times (the mean of the middle two for an even count); undefined for none. */
export function median(times: readonly number[]): number | undefined {
  if (!times.length) return undefined;
  const s = [...times].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1]! + s[mid]!) / 2;
}

/** The player's own times in one class. */
export interface ClassTimes {
  class: RaceClass;
  marker: ClassMarker;
  /** The best time, s. */
  best?: number;
  /** The typical time: the median of the last runs kept (`runs` of them, at most `RECENT_RUNS`), s. */
  typical?: number;
  runs: number;
}

/** A race's time column: the player's typical time in the class played most, or the estimate before the first run. */
export type TimeCell =
  | { kind: 'typical'; seconds: number; best: number | undefined; runs: number; class: ClassTimes }
  | { kind: 'estimate'; seconds: number; length: number };

/** One row of the races list. */
export interface RaceRow {
  id: string;
  name: string;
  kind: RaceDoc['kind'];
  laps: number;
  gates: number;
  ramps: number;
  /** The whole run's length (all laps), m, when it is known (from the estimate). */
  length?: number;
  /** The time column; undefined while there is neither a run nor an estimate (no start yet). */
  time?: TimeCell;
  /** The classes with a best time or a run, in `RACE_CLASSES` order. */
  classes: ClassTimes[];
}

/** What a row is made of: the race's facts (a `RaceDoc`'s or the list's summary), its results and its estimate. */
export interface RaceRowInput {
  race: { id: string; name: string; kind: RaceDoc['kind']; laps: number; gates: number; ramps: number };
  results?: ResultDoc;
  estimate?: Pick<RaceEstimate, 'length' | 'seconds'>;
}

/** How many runs the typical time is the median of, at most: the runs each class keeps. */
export const TYPICAL_RUNS = RECENT_RUNS;

/**
 * A race's row: the times of each class with runs, and the time column, the
 * typical time of the class with the most runs (ties: the order of
 * `RACE_CLASSES`) with its best, or the estimate while no class has a run.
 */
export function raceRow({ race, results, estimate }: RaceRowInput): RaceRow {
  const classes = RACE_CLASSES.flatMap((c): ClassTimes[] => {
    const r = classResults(results, c);
    const recent = r?.recent.map((x) => x.time) ?? [];
    if (!r?.best && !recent.length) return [];
    const typical = median(recent);
    return [{ class: { ...c }, marker: classMarker(c), ...(r?.best ? { best: r.best.time } : {}), ...(typical !== undefined ? { typical } : {}), runs: recent.length }];
  });
  const most = classes.reduce<ClassTimes | undefined>((m, c) => (c.typical !== undefined && (!m || c.runs > m.runs) ? c : m), undefined);
  const time: TimeCell | undefined = most
    ? { kind: 'typical', seconds: most.typical!, best: most.best, runs: most.runs, class: most }
    : !classes.length && estimate
      ? { kind: 'estimate', seconds: estimate.seconds, length: estimate.length }
      : undefined;
  return {
    id: race.id,
    name: race.name,
    kind: race.kind,
    laps: race.laps,
    gates: race.gates,
    ramps: race.ramps,
    ...(estimate ? { length: estimate.length } : {}),
    ...(time ? { time } : {}),
    classes,
  };
}
