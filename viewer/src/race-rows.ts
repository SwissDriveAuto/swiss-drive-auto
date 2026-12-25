/**
 * The races list's rows as data: what the table on the map shows for a race
 * (kind, laps, length, gates, ramps, the time column, the player's own best
 * per class), built from the race, its results and its estimate without the
 * DOM, so other hosts and other lists (a shared races tab, host stats) show
 * the same columns the same way. The category marker of a class (`classMarker`)
 * is the one every screen uses for "car with trees" and the like.
 */
import { compareBuilds, type RunBuild } from './race-build.ts';
import { classResults, RECENT_RUNS, sameClass, type PlayerResults, type RaceClass, type RaceDoc } from './race-model.ts';
import type { RaceEstimate } from './race-time.ts';
import { t, type EngineKey } from './locale.ts';

/** The race classes in the order the list shows them: the car with trees (the default) first, the realistic ones after the arcade ones. */
export const RACE_CLASSES: readonly Readonly<RaceClass>[] = [
  { vehicle: 'car', trees: true },
  { vehicle: 'car', trees: false },
  { vehicle: 'bike', trees: true },
  { vehicle: 'bike', trees: false },
  { vehicle: 'kart', trees: true },
  { vehicle: 'kart', trees: false },
  { vehicle: 'car', trees: true, realistic: true },
  { vehicle: 'car', trees: false, realistic: true },
  { vehicle: 'bike', trees: true, realistic: true },
  { vehicle: 'bike', trees: false, realistic: true },
  { vehicle: 'kart', trees: true, realistic: true },
  { vehicle: 'kart', trees: false, realistic: true },
];

const EMOJI: Readonly<Record<RaceClass['vehicle'], string>> = { car: '🚗', bike: '🏍️', kart: '🏎️' };

/** A class's marker: a short sign to show (`text`) and what it means in words, in the game's language (`label`, for the tooltip and `aria-label`). */
export interface ClassMarker {
  text: string;
  label: string;
}

/**
 * The marker of a race class: the vehicle's emoji, with a tree when the trees
 * stand (🚗🌲 car with trees, 🚗 car without, 🏍️🌲 / 🏍️ the motorbike,
 * 🏎️🌲 / 🏎️ the go-kart) and a
 * barrier in realistic races (🚗🌲🚧), and its label ("Car · with trees",
 * "Car · with trees · realistic"). Emoji look a little different on each
 * platform; a later version may draw them from the engine's icons.
 */
export function classMarker(c: RaceClass): ClassMarker {
  const label: EngineKey = `races.marker.${c.vehicle}${c.trees ? 'Trees' : 'NoTrees'}${c.realistic ? 'Realistic' : ''}`;
  return { text: `${EMOJI[c.vehicle]}${c.trees ? '🌲' : ''}${c.realistic ? '🚧' : ''}`, label: t(label) };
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
  /** The best time was driven on another build of the map (`RaceRowInput.build`): it keeps its place, with a mark. */
  otherBuild?: boolean;
  /** Then the best time on this build among the runs kept, s, when there is one. */
  buildBest?: number;
  /** The typical time: the median of the last runs kept (`runs` of them, at most `RECENT_RUNS`), s. */
  typical?: number;
  runs: number;
}

/** A race's time column: the player's typical time in the class played most, or the estimate before the first run. */
export type TimeCell =
  | { kind: 'typical'; seconds: number; best: number | undefined; runs: number; class: ClassTimes }
  | { kind: 'median'; seconds: number; players: number; marker: ClassMarker }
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
  /** The driver's results of the race (race-model.ts `playerResults`). */
  results?: PlayerResults;
  /** The build of the map now (race-build.ts `mapBuild`), to mark best times of another one; without it none is marked. */
  build?: RunBuild;
  estimate?: Pick<RaceEstimate, 'length' | 'seconds'>;
}

/** How many runs the typical time is the median of, at most: the runs each class keeps. */
export const TYPICAL_RUNS = RECENT_RUNS;

/**
 * A race's row: the times of each class with runs, and the time column, the
 * typical time of the class with the most runs (ties: the order of
 * `RACE_CLASSES`) with its best, or the estimate while no class has a run.
 */
export function raceRow({ race, results, estimate, build }: RaceRowInput): RaceRow {
  const classes = RACE_CLASSES.flatMap((c): ClassTimes[] => {
    const r = classResults(results, c);
    const recent = r?.recent.map((x) => x.time) ?? [];
    if (!r?.best && !recent.length) return [];
    const typical = median(recent);
    const other = !!r?.best && compareBuilds(r.best.build, build, c) === 'other';
    // of all runs that are known: two runs on this map can have been in different blocks
    const now = other ? [r.buildBest, ...r.recent].filter((x) => compareBuilds(x?.build, build, c) === 'same').map((x) => x!.time).sort((a, b) => a - b)[0] : undefined;
    return [{ class: { ...c }, marker: classMarker(c), ...(r?.best ? { best: r.best.time } : {}), ...(other ? { otherBuild: true } : {}), ...(now !== undefined ? { buildBest: now } : {}), ...(typical !== undefined ? { typical } : {}), runs: recent.length }];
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

/** A race's leaderboard in one class (plugins.ts `BoardClass`): all players' best and median, and the player's own, s. */
export interface BoardClass {
  class: RaceClass;
  players: number;
  best?: number;
  holder?: string;
  median?: number;
  mine?: number;
}

const classIndex = (c: RaceClass): number => RACE_CLASSES.findIndex((x) => sameClass(x, c));
/** The board's classes in `RACE_CLASSES` order. */
const ordered = <T extends { class: RaceClass }>(list: readonly T[]): T[] => [...list].filter((c) => classIndex(c.class) >= 0).sort((a, b) => classIndex(a.class) - classIndex(b.class));

/**
 * A row of a race everybody drives (a plugin's tab of the list): the time column is the median of all players' best
 * times in the class most players drove (ties: `RACE_CLASSES` order), else the estimate; the player's own best per
 * class (`classes`) comes from the board, else from the player's own results.
 */
export function boardRow(input: RaceRowInput, board: readonly BoardClass[] | undefined): RaceRow {
  const row = raceRow(input);
  if (!board) return row;
  const classes = ordered(board).flatMap((b): ClassTimes[] => (b.mine !== undefined ? [{ class: { ...b.class }, marker: classMarker(b.class), best: b.mine, runs: 0 }] : []));
  const most = ordered(board).reduce<BoardClass | undefined>((m, b) => (b.median !== undefined && b.players > 0 && (!m || b.players > m.players) ? b : m), undefined);
  const time: TimeCell | undefined = most
    ? { kind: 'median', seconds: most.median!, players: most.players, marker: classMarker(most.class) }
    : input.estimate
      ? { kind: 'estimate', seconds: input.estimate.seconds, length: input.estimate.length }
      : undefined;
  const { time: _old, ...rest } = row;
  return { ...rest, ...(time ? { time } : {}), classes: classes.length || !row.classes.length ? classes : row.classes };
}

/** The board's best per class, in `RACE_CLASSES` order (the classes with a time). */
export const boardBests = (board: readonly BoardClass[] | undefined): (BoardClass & { best: number; marker: ClassMarker })[] =>
  ordered(board ?? []).flatMap((b) => (b.best !== undefined ? [{ ...b, best: b.best, marker: classMarker(b.class) }] : []));

/** The list's time filter: no filter, or a band of the time column's minutes. */
export const TIME_BANDS = ['', 'lt2', '2-4', '4-6', '6-8', '8-10', 'gt10'] as const;
export type TimeBand = (typeof TIME_BANDS)[number];

/** Whether a time (s; undefined: none, never in a band) is in a band: under 2 minutes, from 2 to under 4, …, 10 or more. */
export function inTimeBand(seconds: number | undefined, band: TimeBand): boolean {
  if (!band) return true;
  if (seconds === undefined || !Number.isFinite(seconds)) return false;
  const min = seconds / 60;
  if (band === 'lt2') return min < 2;
  if (band === 'gt10') return min >= 10;
  const [from, to] = band.split('-').map(Number) as [number, number];
  return min >= from && min < to;
}

/** The list's kind filter: no filter, a sprint or a one-lap circuit, a circuit of 2 or 3 laps, or more than 3. */
export const LAP_BANDS = ['', 'one', '2', '3', 'gt3'] as const;
export type LapBand = (typeof LAP_BANDS)[number];

export function inLapBand(race: { kind: RaceDoc['kind']; laps: number }, band: LapBand): boolean {
  const laps = race.kind === 'circuit' ? race.laps : 1;
  if (!band) return true;
  if (band === 'one') return laps <= 1;
  if (band === 'gt3') return laps > 3;
  return laps === Number(band);
}
