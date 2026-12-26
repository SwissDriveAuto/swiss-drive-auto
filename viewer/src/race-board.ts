/**
 * Race stats and leaderboards as data (no DOM): what a host gives for the races list (`RaceStats`: plays, the typical
 * time of all players and the last play, loaded once per drawn page by `PageStats`) and what the "All times" dialog
 * shows (`LeaderboardSource`: the categories with their plays, and pages of one row per player). Without a host, the
 * dialog's source is the results of the players of this computer, those of the split screen too (`localLeaderboard`); `memoryLeaderboard` ranks any list of rows the same
 * way, for a host that has its rows at hand.
 */
import { classKey, classResults, formatRaceTime, playerResults, sameClass, type PlayerResults, type RaceClass, type ResultDoc, type VehicleResults } from './race-model.ts';
import { isVehicleKind } from './car-specs.ts';
import type { RunBuild } from './race-build.ts';
import { nameKey, type Player } from './players.ts';
import { RACE_CLASSES, classMarker, type RaceRow } from './race-rows.ts';
import { activeLocale, t } from './locale.ts';

/** A host's numbers of one race for the races list (`races.stats`). */
export interface RaceStats {
  /** The runs of all players. */
  plays: number;
  /** The typical time of all players (s) and its category. */
  typical?: { time: number; class: RaceClass };
  /** When the race was last played (ISO time). */
  last?: string;
}

/** A `races.stats` loader: the stats of the races of one drawn page, by race id (a race left out has none). */
export type RaceStatsLoader = (ids: readonly string[]) => Promise<Readonly<Record<string, RaceStats>>>;

const isClass = (c: unknown): c is RaceClass => !!c && typeof c === 'object' && isVehicleKind((c as RaceClass).vehicle) && typeof (c as RaceClass).trees === 'boolean' && ['boolean', 'undefined'].includes(typeof (c as RaceClass).realistic);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** A host's stats as the list uses them: plays a whole number from 0, a typical time with its category, a last play that is a date; undefined when it is not stats at all. */
export function cleanStats(v: unknown): RaceStats | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const s = v as Partial<RaceStats>;
  if (typeof s.plays !== 'number' || !Number.isFinite(s.plays) || s.plays < 0) return undefined;
  const typical = s.typical && isTime(s.typical.time) && isClass(s.typical.class) ? { time: s.typical.time, class: { vehicle: s.typical.class.vehicle, trees: s.typical.class.trees, ...(s.typical.class.realistic ? { realistic: true } : {}) } } : undefined;
  const last = typeof s.last === 'string' && !Number.isNaN(Date.parse(s.last)) ? s.last : undefined;
  return { plays: Math.floor(s.plays), ...(typical ? { typical } : {}), ...(last ? { last } : {}) };
}

/**
 * The stats of the races list: `want(ids)` with the races of the page drawn asks the loader for them in one call, and
 * only when the page changed (another page, search, filter or tab), never once per row or per redraw. `changed` runs
 * when stats arrived. A loader that fails (or throws) leaves the page without stats: the list shows the player's own
 * numbers. `reset()` forgets them all (the list was opened again).
 */
export class PageStats {
  private key: string | undefined;
  /** Counts the loads: an answer of a load before the last `reset` is dropped. */
  private generation = 0;
  private readonly stats = new Map<string, RaceStats>();
  private readonly load: RaceStatsLoader;
  private readonly changed: () => void;

  constructor(load: RaceStatsLoader, changed: () => void) {
    this.load = load;
    this.changed = changed;
  }

  want(ids: readonly string[]): void {
    const key = JSON.stringify(ids);
    if (!ids.length || key === this.key) return;
    this.key = key;
    const generation = this.generation;
    let pending: Promise<Readonly<Record<string, RaceStats>>>;
    try {
      pending = Promise.resolve(this.load([...ids]));
    } catch (err) {
      pending = Promise.reject(err);
    }
    pending.then(
      (got) => {
        if (generation !== this.generation || !got || typeof got !== 'object') return;
        let any = false;
        for (const id of ids) {
          const s = Object.hasOwn(got, id) ? cleanStats(got[id]) : undefined;
          if (s) {
            this.stats.set(id, s);
            any = true;
          }
        }
        if (any) this.changed();
      },
      (err) => console.warn('[races] the race stats could not be loaded; the list shows your own times', err),
    );
  }

  get(id: string): RaceStats | undefined {
    return this.stats.get(id);
  }

  reset(): void {
    this.generation++;
    this.key = undefined;
    this.stats.clear();
  }
}

// ---------------------------------------------------------------- texts of the stats

/** A date (ISO) in the game's language, the day only. */
export const formatDay = (iso: string): string => new Intl.DateTimeFormat(activeLocale(), { dateStyle: 'medium' }).format(new Date(iso));

/** The tooltip line of the host's typical time ("Typical time of all players (Car · with trees): 1:23.4"); '' without one. */
export function hostTypicalLine(stats: RaceStats | undefined): string {
  const typical = stats?.typical;
  return typical ? t('races.stats.hostTypical', { category: classMarker(typical.class).label, time: formatRaceTime(typical.time) }) : '';
}

/** The tooltip line of the player's own typical time; '' when the player has not driven the race. */
export function ownTypicalLine(row: RaceRow): string {
  const time = row.time;
  return time?.kind === 'typical' ? t('races.stats.ownTypical', { category: time.class.marker.label, time: formatRaceTime(time.seconds) }) : '';
}

/** The tooltip of the Plays cell: the plays and the last play. */
export function playsTip(stats: RaceStats): string {
  return [t('races.stats.playsTip', { count: stats.plays }), ...(stats.last ? [t('races.stats.lastPlay', { date: formatDay(stats.last) })] : [])].join('\n');
}

// ---------------------------------------------------------------- the leaderboard

/** A category of a race's leaderboard: its plays and the last one. */
export interface BoardCategory {
  class: RaceClass;
  plays: number;
  /** The last play (ISO time). */
  last?: string;
}

/** One row of a leaderboard: a player's best time in a category. */
export interface BoardEntry {
  /** The player's name (shown as text). */
  player: string;
  class: RaceClass;
  /** The best time, s. */
  time: number;
  /** The player's runs in the category. */
  runs: number;
  /** The rank within the category (ties share it), from 1. */
  rank: number;
  /** The player's own row. */
  me?: boolean;
  /** The build of the map the time was driven on (`raceFinished` gives it): the dialog marks a time of another build than the map's now. It does not change the rank. */
  build?: RunBuild;
  /** The time was driven on the split screen: the dialog marks it. The engine sets it on its own leaderboard. */
  splitScreen?: boolean;
}

/** What the dialog asks a source for: one page of a category, or of all of them (`class` undefined). */
export interface BoardQuery {
  class?: RaceClass;
  /** The page, from 0. */
  page: number;
  size: number;
  /** Aborted when the dialog asks for another page or closes. */
  signal: AbortSignal;
}

/** A page of a leaderboard. */
export interface BoardPage {
  entries: readonly BoardEntry[];
  /** The rows of the whole category (or of all categories). */
  total: number;
  /** Where the player's own (first) row is in the whole list, from 0 ("Jump to me"); undefined: no row. */
  mine?: number;
}

/**
 * The data of a race's "All times" dialog. "All categories" lists every category's rows sorted by time, each with its
 * rank within its category.
 */
export interface LeaderboardSource {
  /** The categories with their plays (the dialog's filter). */
  categories(signal: AbortSignal): Promise<readonly BoardCategory[]>;
  page(query: BoardQuery): Promise<BoardPage>;
}

/** The rows of one page of the dialog. */
export const BOARD_PAGE_SIZE = 20;
/** From this many plays on, the dialog opens on the category played most, else on "All categories". */
export const BOARD_MANY_PLAYS = 10;

const classOrder = (c: RaceClass): number => RACE_CLASSES.findIndex((x) => sameClass(x, c));

/** The category the dialog opens on: undefined ("All categories") below `BOARD_MANY_PLAYS` plays, else the one played most (ties: `RACE_CLASSES` order). */
export function openingClass(categories: readonly BoardCategory[]): RaceClass | undefined {
  const total = categories.reduce((n, c) => n + c.plays, 0);
  if (total < BOARD_MANY_PLAYS) return undefined;
  const most = [...categories].sort((a, b) => b.plays - a.plays || classOrder(a.class) - classOrder(b.class))[0];
  return most && most.plays > 0 ? { ...most.class } : undefined;
}

/**
 * Ranks rows (one per player and category): the rank within the category (ties share it), then only the category asked
 * for (all of them without one), sorted by time (ties: the category's order, then the name).
 */
export function rankBoard(rows: readonly Omit<BoardEntry, 'rank'>[], only?: RaceClass): BoardEntry[] {
  const byClass = new Map<string, Omit<BoardEntry, 'rank'>[]>();
  for (const r of rows) {
    const k = classKey(r.class);
    const list = byClass.get(k);
    if (list) list.push(r);
    else byClass.set(k, [r]);
  }
  const ranked: BoardEntry[] = [];
  for (const [k, list] of byClass) {
    if (only && k !== classKey(only)) continue;
    const sorted = [...list].sort((a, b) => a.time - b.time);
    sorted.forEach((r, i) => ranked.push({ ...r, rank: i && sorted[i - 1]!.time === r.time ? ranked[ranked.length - 1]!.rank : i + 1 }));
  }
  return ranked.sort((a, b) => a.time - b.time || classOrder(a.class) - classOrder(b.class) || a.player.localeCompare(b.player));
}

/** A source over rows at hand: ranked and paged by `rankBoard`. */
export function memoryLeaderboard(rows: readonly Omit<BoardEntry, 'rank'>[], categories: readonly BoardCategory[]): LeaderboardSource {
  return {
    categories: async () => categories,
    async page({ class: only, page, size }) {
      const all = rankBoard(rows, only);
      const mine = all.findIndex((r) => r.me);
      return { entries: all.slice(page * size, (page + 1) * size), total: all.length, ...(mine >= 0 ? { mine } : {}) };
    },
  };
}

/** The results that somebody has in a race. */
export interface NamedResults {
  name: string;
  results: PlayerResults;
}

/**
 * The leaderboard of the players of this computer (no host): one row per player and category driven, named after the
 * player, its runs the ones kept; `me` (the current driver) is the player's own row. Results of a player no longer in
 * `players` are left out. `split`: the times of the split screen (split-times.ts); who has the name of a player there
 * is that player, with the better time of both.
 */
export function localLeaderboard(results: Readonly<ResultDoc> | undefined, players: readonly Player[], me: string, split: readonly NamedResults[] = []): LeaderboardSource {
  interface Person {
    name: string;
    me?: boolean;
    own?: PlayerResults | undefined;
    split?: PlayerResults | undefined;
  }
  const people: Person[] = players.map((p) => ({ name: p.name, me: p.id === me, own: playerResults(results, p.id) }));
  for (const s of split) {
    const known = people.find((p) => nameKey(p.name) === nameKey(s.name));
    if (known) known.split = s.results;
    else people.push({ name: s.name, split: s.results });
  }
  const categories: BoardCategory[] = [];
  const rows: Omit<BoardEntry, 'rank'>[] = [];
  for (const c of RACE_CLASSES) {
    let plays = 0;
    let last: string | undefined;
    for (const person of people) {
      let runs = 0;
      let best: { run: NonNullable<VehicleResults['best']>; split: boolean } | undefined;
      for (const [all, split] of [[person.own, false], [person.split, true]] as const) {
        const r = classResults(all, c);
        if (!r) continue;
        runs += Math.max(r.recent.length, r.best ? 1 : 0);
        const at = r.recent[0]?.at ?? r.best?.at;
        if (at && (!last || Date.parse(at) > Date.parse(last))) last = at;
        if (r.best && !(best && best.run.time <= r.best.time)) best = { run: r.best, split };
      }
      plays += runs;
      if (best) rows.push({ player: person.name, class: { ...c }, time: best.run.time, runs, ...(best.run.build ? { build: best.run.build } : {}), ...(person.me ? { me: true } : {}), ...(best.split ? { splitScreen: true } : {}) });
    }
    categories.push({ class: { ...c }, plays, ...(last ? { last } : {}) });
  }
  return memoryLeaderboard(rows, categories);
}
