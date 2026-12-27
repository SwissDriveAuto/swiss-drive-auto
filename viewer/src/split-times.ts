/**
 * The times of races on the split screen, by name (split-people.ts): like the results of one player's races
 * (race-model.ts `ResultDoc`), but only in this browser (`localStorage`). No page here, tested under `node:test`.
 */
import { addResult, checkResult, classResults, playerResults, type PackageStamp, type RaceClass, type ResultDoc } from './race-model.ts';
import type { NamedResults } from './race-board.ts';
import type { RunBuild } from './race-build.ts';
import type { SettingsStorage } from './settings.ts';
import type { SplitName } from './split-people.ts';
import { SPLIT_TIMES_KEY } from './storage-keys.ts';

const VERSION = 1;

export interface SplitRun {
  raceId: string;
  /** The id of the name. */
  who: string;
  time: number;
  splits: readonly number[];
  cls: RaceClass;
  stamp: PackageStamp;
  build?: RunBuild | undefined;
}

export class SplitTimes {
  private readonly storage: SettingsStorage | undefined;
  /** By the race's id, then by who: a document each, so that one that is damaged takes no other with it. */
  private readonly races = new Map<string, Map<string, ResultDoc>>();

  constructor(storage: SettingsStorage | undefined) {
    this.storage = storage;
    let all: unknown;
    try {
      const data = JSON.parse(storage?.getItem(SPLIT_TIMES_KEY) ?? 'null') as { version?: unknown; results?: unknown } | null;
      all = data?.version === VERSION ? data.results : undefined;
    } catch {
      // not readable, or the browser blocks it
    }
    for (const [who, doc] of Array.isArray(all) ? (all as unknown[]).filter(Array.isArray) : []) {
      try {
        const result = checkResult(doc);
        if (playerResults(result, who as string)) this.of(result.id).set(who as string, result);
      } catch {
        // damaged: these times are lost, the others are not
      }
    }
  }

  has(raceId: string): boolean {
    return this.races.has(raceId);
  }

  /** The best time of `who` in a race. */
  best(raceId: string, who: string, cls: RaceClass): number | undefined {
    return classResults(playerResults(this.races.get(raceId)?.get(who), who), cls)?.best?.time;
  }

  /** What each of these names has in a race; who has no time there is left out. */
  resultsOf(raceId: string, names: readonly SplitName[]): NamedResults[] {
    return names.flatMap(({ id, name }) => {
      const results = playerResults(this.races.get(raceId)?.get(id), id);
      return results ? [{ name, results }] : [];
    });
  }

  /** Adds a run; the best time before it when it is their best one now (`before` undefined: their first). */
  add({ raceId, who, time, splits, cls, stamp, build }: SplitRun): { before: number | undefined } | undefined {
    const before = this.best(raceId, who, cls);
    const { doc, record } = addResult(this.races.get(raceId)?.get(who), raceId, stamp, time, splits, new Date(), cls, who, build);
    this.of(raceId).set(who, doc);
    this.save();
    return record ? { before } : undefined;
  }

  /** The race is gone, or has another course. */
  drop(raceId: string): void {
    if (this.races.delete(raceId)) this.save();
  }

  private of(raceId: string): Map<string, ResultDoc> {
    let names = this.races.get(raceId);
    if (!names) this.races.set(raceId, (names = new Map()));
    return names;
  }

  private save(): void {
    try {
      this.storage?.setItem(SPLIT_TIMES_KEY, JSON.stringify({ version: VERSION, results: [...this.races.values()].flatMap((names) => [...names]) }));
    } catch {
      // storage full or blocked: they hold for this visit, and the race goes on
    }
  }
}
