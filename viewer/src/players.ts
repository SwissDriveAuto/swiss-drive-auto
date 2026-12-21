/**
 * The local players: several people play on one computer, each run belongs to one of them (race-model.ts `ResultDoc`
 * keeps the results per player). The list (`PlayersDoc`: id, name and colour of each, and the current driver) is one
 * document of the user store's `players` collection, in the user folder of this computer. Player names stay there:
 * a host turns the feature on only
 * with a store that stays there (`features.localPlayers`, off by default). Without a stored list there is one player, `FIRST_PLAYER`, who has the results of
 * the files written before the players.
 *
 * The pure functions decide (tested); `LocalPlayers` keeps the list in the store and tells its listeners.
 */
import { FIRST_PLAYER, isIso, isObj, isSlug, Problems } from './race-model.ts';
import type { UserStore } from './user-store.ts';
import { formatId, isFormat } from '../../tools/lib/format-id.ts';

export { FIRST_PLAYER };

export const PLAYERS_FORMAT = formatId('players');
/** The id of the one players document. */
export const PLAYERS_ID = 'local';

export interface Player {
  /** A slug, `player-<n>`; never reused within the list. */
  id: string;
  name: string;
  /** `#rrggbb`. */
  colour: string;
}

export interface PlayersDoc {
  format: typeof PLAYERS_FORMAT;
  version: 1;
  id: typeof PLAYERS_ID;
  created: string;
  updated: string;
  /** The current driver (one of `players`). */
  current: string;
  players: Player[];
  /** The highest number a player's id (`player-<n>`) was ever given, so an id is never given twice. */
  counter: number;
}

export const PLAYER_LIMITS = { name: 40, players: 16 } as const;

/** The colours new players get in turn. */
export const PLAYER_COLOURS: readonly string[] = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#84cc16'];

const COLOUR_RE = /^#[0-9a-f]{6}$/;

/** A players document read from storage or about to be written; throws with every problem found. */
export function checkPlayers(json: unknown): PlayersDoc {
  const p = new Problems();
  if (!isObj(json)) throw new Error('invalid players: not an object');
  if (!isFormat(json.format, PLAYERS_FORMAT)) p.add('format', `not "${PLAYERS_FORMAT}"`);
  if (json.version !== 1) p.add('version', 'not 1 (this viewer reads version 1)');
  if (json.id !== PLAYERS_ID) p.add('id', `not "${PLAYERS_ID}"`);
  if (!isIso(json.created)) p.add('created', 'not a date');
  if (!isIso(json.updated)) p.add('updated', 'not a date');
  const list = json.players;
  if (!Array.isArray(list) || !list.length || list.length > PLAYER_LIMITS.players) p.add('players', `not a list of 1–${PLAYER_LIMITS.players} players`);
  else {
    const ids = new Set<string>();
    list.forEach((v: unknown, i) => {
      const at = `players[${i}]`;
      if (!isObj(v)) return p.add(at, 'not an object');
      if (typeof v.id !== 'string' || !isSlug(v.id) || ids.has(v.id)) p.add(`${at}.id`, 'not a slug of its own');
      else ids.add(v.id);
      if (typeof v.name !== 'string' || !cleanName(v.name) || v.name.length > PLAYER_LIMITS.name) p.add(`${at}.name`, `not 1–${PLAYER_LIMITS.name} characters`);
      if (typeof v.colour !== 'string' || !COLOUR_RE.test(v.colour)) p.add(`${at}.colour`, 'not #rrggbb');
    });
    if (typeof json.current !== 'string' || !ids.has(json.current)) p.add('current', 'not one of the players');
    const highest = Math.max(0, ...[...ids].map(idNumber));
    if (!Number.isInteger(json.counter) || (json.counter as number) < highest || (json.counter as number) > 1_000_000) p.add('counter', 'not a whole number from the highest player number');
  }
  p.throwIfAny('players');
  return { ...json, format: PLAYERS_FORMAT } as unknown as PlayersDoc;
}

/** The number of a player's id (`player-<n>`), 0 for another id. */
const idNumber = (id: string): number => Number(/^player-(\d{1,7})$/.exec(id)?.[1] ?? 0);

/** A name as stored: spaces trimmed and single, at most `PLAYER_LIMITS.name` characters. */
export const cleanName = (name: string): string => name.trim().replace(/\s+/g, ' ').slice(0, PLAYER_LIMITS.name);

/** What two names are compared by: without case, accents and extra spaces ("  Zoë " and "zoe" are the same). */
export const nameKey = (name: string): string =>
  cleanName(name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('en');

/** Whether two keys differ by at most one letter (added, removed or changed). */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * The player a new name probably means: the same name without case and accents, else (names of 4 letters or more) one
 * letter apart. Undefined when there is none.
 */
export function nearPlayer(name: string, players: readonly Player[]): Player | undefined {
  const key = nameKey(name);
  if (!key) return undefined;
  return players.find((p) => nameKey(p.name) === key) ?? (key.length >= 4 ? players.find((p) => oneEditApart(nameKey(p.name), key)) : undefined);
}

/** The list before any change: player 1 alone, named `name`. */
export function defaultPlayers(name: string, now = new Date()): PlayersDoc {
  const t = now.toISOString();
  return { format: PLAYERS_FORMAT, version: 1, id: PLAYERS_ID, created: t, updated: t, current: FIRST_PLAYER, players: [{ id: FIRST_PLAYER, name: cleanName(name), colour: PLAYER_COLOURS[0]! }], counter: idNumber(FIRST_PLAYER) };
}

/** The list with a new player (the current driver from now on); undefined when the name is empty or the list is full. */
export function addPlayer(doc: PlayersDoc, name: string, now = new Date()): { doc: PlayersDoc; player: Player } | undefined {
  const n = cleanName(name);
  if (!n || doc.players.length >= PLAYER_LIMITS.players) return undefined;
  // ids are never given twice, so results a merge left behind (a file it could not write) never go to a new player
  const i = Math.max(doc.counter, ...doc.players.map((p) => idNumber(p.id))) + 1;
  const colours = new Set(doc.players.map((p) => p.colour));
  const colour = PLAYER_COLOURS.find((c) => !colours.has(c)) ?? PLAYER_COLOURS[doc.players.length % PLAYER_COLOURS.length]!;
  const player: Player = { id: `player-${i}`, name: n, colour };
  return { doc: { ...doc, updated: now.toISOString(), current: player.id, players: [...doc.players, player], counter: i }, player };
}

/** The list with player `id` renamed (unchanged when the name is empty). */
export function renamePlayer(doc: PlayersDoc, id: string, name: string, now = new Date()): PlayersDoc {
  const n = cleanName(name);
  if (!n || !doc.players.some((p) => p.id === id)) return doc;
  return { ...doc, updated: now.toISOString(), players: doc.players.map((p) => (p.id === id ? { ...p, name: n } : p)) };
}

/** The list with `id` the current driver. */
export function choosePlayer(doc: PlayersDoc, id: string, now = new Date()): PlayersDoc {
  if (doc.current === id || !doc.players.some((p) => p.id === id)) return doc;
  return { ...doc, updated: now.toISOString(), current: id };
}

/** The player after the current one in the list (round). */
export function nextPlayer(doc: PlayersDoc): string {
  const i = doc.players.findIndex((p) => p.id === doc.current);
  return doc.players[(i + 1) % doc.players.length]!.id;
}

/** The list without player `from`, merged into `into` (who is the driver when `from` was). */
export function mergePlayers(doc: PlayersDoc, from: string, into: string, now = new Date()): PlayersDoc {
  if (from === into || !doc.players.some((p) => p.id === from) || !doc.players.some((p) => p.id === into)) return doc;
  return { ...doc, updated: now.toISOString(), current: doc.current === from ? into : doc.current, players: doc.players.filter((p) => p.id !== from) };
}

/**
 * The list of players in the user store. Before `load` (and without a stored list) it is player 1 alone, named by
 * `firstName`. Every change is made
 * to the list as stored now (another tab may have changed it) and written at once; when the list cannot be read or
 * written the change throws and nothing is replaced.
 */
export class LocalPlayers {
  private doc: PlayersDoc;
  private readonly store: UserStore;
  private readonly listeners = new Set<() => void>();
  private loaded: Promise<void> | undefined;
  /** The changes one after the other. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(store: UserStore, firstName: string) {
    this.store = store;
    this.doc = defaultPlayers(firstName);
  }

  /** Reads the stored list (once). When it cannot be read this rejects, player 1 stays alone and the next call tries again. */
  load(): Promise<void> {
    this.loaded ??= this.change((doc) => doc).catch((err: unknown) => {
      this.loaded = undefined;
      console.warn('[players] the list of players could not be read', err);
      throw err;
    });
    return this.loaded;
  }

  /** The stored list, undefined before the first change; throws when it cannot be read. */
  private async stored(): Promise<PlayersDoc | undefined> {
    if (!(await this.store.list('players')).some((e) => e.id === PLAYERS_ID)) return undefined;
    const doc = await this.store.get<PlayersDoc>('players', PLAYERS_ID);
    return doc && checkPlayers(doc);
  }

  /** Applies `fn` to the list as stored now and writes the result when `fn` changed it. */
  private change(fn: (doc: PlayersDoc) => PlayersDoc): Promise<void> {
    const run = this.queue.then(async () => {
      const latest = (await this.stored()) ?? this.doc;
      const next = fn(latest);
      if (next !== latest) await this.store.put('players', PLAYERS_ID, next);
      const changed = JSON.stringify(next) !== JSON.stringify(this.doc);
      this.doc = next;
      if (changed) this.emit();
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Calls `fn` when the list or the driver changes; returns the unsubscribe. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  get list(): readonly Player[] {
    return this.doc.players;
  }

  /** The current driver. */
  get current(): Player {
    return this.doc.players.find((p) => p.id === this.doc.current) ?? this.doc.players[0]!;
  }

  get full(): boolean {
    return this.doc.players.length >= PLAYER_LIMITS.players;
  }

  choose(id: string): Promise<void> {
    return this.change((doc) => choosePlayer(doc, id));
  }

  /** The next player in the list becomes the driver; returns them. */
  async next(): Promise<Player> {
    await this.change((doc) => choosePlayer(doc, nextPlayer(doc)));
    return this.current;
  }

  /** Adds a player (the driver from now on); undefined when the name is empty or the list is full. */
  async add(name: string): Promise<Player | undefined> {
    let player: Player | undefined;
    await this.change((doc) => {
      const r = addPlayer(doc, name);
      player = r?.player;
      return r?.doc ?? doc;
    });
    return player;
  }

  rename(id: string, name: string): Promise<void> {
    return this.change((doc) => renamePlayer(doc, id, name));
  }

  /** Merges player `from` into `into`: `moveResults` gives `from`'s results to `into` first, then `from` leaves the list. */
  async merge(from: string, into: string, moveResults: (from: string, into: string) => Promise<void>): Promise<void> {
    await this.change((doc) => doc);
    if (mergePlayers(this.doc, from, into) === this.doc) return;
    await moveResults(from, into);
    await this.change((doc) => mergePlayers(doc, from, into));
  }
}
