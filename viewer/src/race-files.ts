/**
 * The player's races as the game holds them (no DOM, no three.js): a digest of every race (race-summary.ts), and the
 * whole document with its results only of those that were needed. All in this map's frame. races.ts plays and edits them.
 */
import { checkResult, inFrame, type PackageStamp, type RaceDoc, type ResultDoc } from './race-model.ts';
import { digestInFrame, raceDigest, type RaceDigest } from './race-summary.ts';
import type { Collection, UserStore } from './user-store.ts';

/** After a failed read, the time before the list or the start panel asks for the race again, ms. */
const RETRY_MS = 10_000;

export class RaceFiles {
  /** Every race: the player's own and the shared ones. */
  readonly digests = new Map<string, RaceDigest>();
  /** The races read whole. */
  readonly docs = new Map<string, RaceDoc>();
  readonly results = new Map<string, ResultDoc>();
  /** Drafts newer than their saved race (the editor was closed without saving), by race. */
  readonly drafts = new Map<string, RaceDoc>();
  /** The ids of shared races (read-only, not in the store; their results and ghosts are). */
  readonly sharedIds = new Set<string>();
  /** The ids that have a results document in the store (listed at load, added when a result is saved), so a missing one is never asked for. */
  readonly resultIds = new Set<string>();
  /** Races with a ghost and with a draft in the store (so only those are fetched). */
  readonly ghostIds = new Set<string>();
  readonly draftIds = new Set<string>();
  private readonly store: UserStore;
  private readonly stamp: PackageStamp;
  /** The races being read: whether the race turned out to be another than its digest said. */
  private readonly reading = new Map<string, Promise<boolean>>();
  /** The last failed read of a race. */
  private readonly failed = new Map<string, { at: number; error: unknown }>();

  constructor(store: UserStore, stamp: PackageStamp) {
    this.store = store;
    this.stamp = stamp;
  }

  /** Lists the races: their digests when the store gives them, else every race and its results are read. Then the newer drafts, and the races needed whole from the start. */
  async load(): Promise<void> {
    const list = async (c: Collection) => (await this.store.list(c)).map((e) => e.id);
    // listed first, so nothing is asked for that is not there
    const [summaries, withResults, ghosts, withDraft] = await Promise.all([this.summaries(), list('results'), list('ghosts'), list('drafts')]);
    const digests = new Map<string, RaceDigest>();
    const docs = new Map<string, RaceDoc>();
    const results = new Map<string, ResultDoc>();
    if (summaries) for (const d of summaries) digests.set(d.id, digestInFrame(d, this.stamp));
    else {
      const has = new Set(withResults);
      await Promise.all(
        (await list('races')).map(async (id) => {
          try {
            const r = await this.readRace(id);
            if (!r) return;
            docs.set(id, r);
            digests.set(id, raceDigest(r));
            const res = has.has(id) ? await this.readResults(id) : undefined;
            if (res) results.set(id, res);
          } catch (err) {
            console.warn(`[races] ${id}:`, err);
          }
        }),
      );
    }
    // drafts newer than their race: the start panel offers to save them
    const drafts = new Map<string, RaceDoc>();
    await Promise.all(
      withDraft.filter((id) => digests.has(id)).map(async (id) => {
        try {
          const d = await this.store.get<RaceDoc>('drafts', id);
          if (d && Date.parse(d.updated) > Date.parse(digests.get(id)!.updated)) drafts.set(id, inFrame(d, this.stamp));
        } catch {
          // no draft
        }
      }),
    );
    // shared races are not in the store: they stay (the id of an own race that a shared one now shares is theirs: the shared one goes)
    for (const id of [...this.sharedIds]) {
      const shared = this.docs.get(id);
      if (digests.has(id) || !shared) this.sharedIds.delete(id);
      else {
        docs.set(id, shared);
        digests.set(id, this.digests.get(id)!);
        const res = this.results.get(id);
        if (res) results.set(id, res);
      }
    }
    refill(this.resultIds, withResults);
    refill(this.ghostIds, ghosts);
    refill(this.draftIds, withDraft);
    for (const [to, from] of [[this.digests, digests], [this.docs, docs], [this.results, results], [this.drafts, drafts]] as [Map<string, unknown>, Map<string, unknown>][]) {
      to.clear();
      for (const [id, v] of from) to.set(id, v);
    }
    this.failed.clear();
    await this.fetch([...this.digests.values()].filter((d) => d.showRamps || this.drafts.has(d.id)).map((d) => d.id), true);
  }

  /** The store's digests; undefined when it has none to give (races.ts then reads every race). */
  private async summaries(): Promise<RaceDigest[] | undefined> {
    try {
      return await this.store.raceSummaries?.();
    } catch (err) {
      console.warn('[races] no summaries, every race is read:', err);
      return undefined;
    }
  }

  private async readRace(id: string): Promise<RaceDoc | undefined> {
    const r = await this.store.get<RaceDoc>('races', id);
    // made in another frame (another origin): moved into this one; a file copied by hand has the id it is stored under
    return r && inFrame(r.id === id ? r : { ...r, id }, this.stamp);
  }

  /** A race's result file, checked here too: a host's store may hand back a version 1 file as it was written. */
  async readResults(id: string): Promise<ResultDoc | undefined> {
    const doc = await this.store.get<ResultDoc>('results', id);
    return doc && checkResult(doc);
  }

  /** Race `id` and its results are here. */
  private complete(id: string): boolean {
    return this.docs.has(id) && (this.results.has(id) || !this.resultIds.has(id));
  }

  /**
   * Reads what is not here yet of these races, their documents and results, each only once at a time. Undefined when
   * there is nothing to read; else resolves, never rejects, with whether a race is not what its digest said (gone or
   * changed meanwhile). `again`: also waits for those being read, and tries again those that failed a moment ago.
   */
  fetch(ids: readonly string[], again = false): Promise<boolean> | undefined {
    const due = ids.filter((id) => this.digests.has(id) && !this.complete(id) && (again || (!this.reading.has(id) && Date.now() - (this.failed.get(id)?.at ?? 0) > RETRY_MS)));
    if (!due.length) return undefined;
    return Promise.all(
      due.map((id) => {
        let p = this.reading.get(id);
        if (!p) this.reading.set(id, (p = this.read(id).finally(() => this.reading.delete(id))));
        return p;
      }),
    ).then((other) => other.includes(true));
  }

  /** Why the last read of race `id` failed, if it did. */
  failure(id: string): unknown {
    return this.failed.get(id)?.error;
  }

  private async read(id: string): Promise<boolean> {
    const fail = (error: unknown): void => {
      console.warn(`[races] ${id}:`, error);
      this.failed.set(id, { at: Date.now(), error });
    };
    this.failed.delete(id);
    const withRace = !this.docs.has(id);
    const withResults = this.resultIds.has(id) && !this.results.has(id);
    const [race, results] = await Promise.allSettled([withRace ? this.readRace(id) : undefined, withResults ? this.readResults(id) : undefined]);
    const had = this.digests.get(id);
    // deleted here meanwhile
    if (!had) return false;
    // what was saved here meanwhile is newer than what was read
    if (results.status === 'rejected') fail(results.reason);
    else if (withResults && !this.results.has(id) && this.resultIds.has(id)) {
      if (results.value) this.results.set(id, results.value);
      else this.resultIds.delete(id);
    }
    if (!withRace || this.docs.has(id)) return false;
    if (race.status === 'rejected') {
      fail(race.reason);
      return false;
    }
    // deleted in another tab
    if (!race.value) {
      this.forget(id);
      return true;
    }
    this.keep(race.value);
    return race.value.updated !== had.updated || race.value.showRamps;
  }

  /** Holds a race as it is now in the store. */
  keep(r: RaceDoc): void {
    this.docs.set(r.id, r);
    this.digests.set(r.id, raceDigest(r));
  }

  /** The race is gone (its results stay until they are removed too). */
  forget(id: string): void {
    this.docs.delete(id);
    this.digests.delete(id);
    this.drafts.delete(id);
  }
}

function refill(set: Set<string>, ids: readonly string[]): void {
  set.clear();
  for (const id of ids) set.add(id);
}
