/**
 * A paste into the game (Ctrl+V, Cmd+V) while the 3D view has the keys: coordinates, a link or the exact name of a place
 * teleport there at once; a part of a name opens the map with it in the search. It uses only the `paste` event, so no
 * browser asks for a permission, and it never shows the text in a note: the clipboard may hold something private.
 * A plugin gets each text first (the slot `paste`), also one that is pasted into the search of the map.
 */
import type { LocalFrame } from '../../tools/lib/tmerc.ts';
import { seatPosition, type Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import { t } from './locale.ts';
import { findPosition, type FoundPosition, type PositionFrame } from './location.ts';
import { placeName, type PlaceIndex } from './places.ts';
import type { PluginHost } from './plugins.ts';
import type { Arrival } from './teleport.ts';

/** A longer text is nothing for the game, characters. */
const MOST_TEXT = 1000;
/** No place has a longer name, characters. */
const MOST_NAME = 100;

export interface GamePasteHost {
  /** Gets the `paste` events, and says what has the focus. */
  page: Pick<Document, 'addEventListener' | 'activeElement' | 'body'>;
  container: Pick<Node, 'contains'>;
  game: Pick<GameState, 'disposed' | 'scenery' | 'worldPkg' | 'nav' | 'races' | 'seats'>;
  /** The world's own frame; undefined: LV95. */
  projection(): LocalFrame | undefined;
  mapAt: NonNullable<PositionFrame['mapAt']>;
  /** All places that the map's search can find. */
  allPlaces(): Promise<PlaceIndex | undefined>;
  /** The player plays, and nothing covers the game. */
  free(): boolean;
  /** `seat` has something open over their part of a split screen (also a question), or is on the way of a teleport. */
  busy(seat: Seat): boolean;
  /** Something of the game is open over the map. */
  coversMap(): boolean;
  /** How many teleports took the player along so far. */
  teleports(): number;
  plugins: Pick<PluginHost, 'slots'>;
  /** The teleport of the map; on the split screen it takes only `seat`. */
  teleport(seat: Seat, x: number, z: number, label: string, arrival?: Arrival): void;
  say(seat: Seat, text: string): void;
  /** Takes a note away, if it is still there. */
  unsay(text: string): void;
  signal: AbortSignal;
}

/** Whether a paste at `target` is for a field. */
const isField = (target: EventTarget | null | undefined): boolean => {
  const el = target as Partial<HTMLElement> | null | undefined;
  return !!el?.isContentEditable || /^(input|textarea|select)$/i.test(el?.tagName ?? '');
};

const linesOf = (text: string): string[] => text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);

/** The position in a pasted text: its first line that is one, else the whole text (one number on each line). */
export function pastedPosition(text: string, frame: PositionFrame): FoundPosition | undefined {
  for (const part of [...linesOf(text), text]) {
    const p = findPosition(part, frame);
    if (p) return p;
  }
  return undefined;
}

/** What can be the name of a place: a text of one line. */
export function pastedName(text: string): string | undefined {
  const [line, ...more] = linesOf(text);
  return line && !more.length && line.length <= MOST_NAME ? line : undefined;
}

export function makeGamePaste(host: GamePasteHost) {
  const { game, plugins } = host;
  /** The number of the last paste: a newer one wins. */
  let last = 0;
  /** The last paste that the plugins were asked about, while it counts. */
  let offered: { valid(): boolean } | undefined;

  /** Who pastes: on the split screen the first one with keys, if somebody has them. */
  const who = (): Seat | undefined => (game.seats.length > 1 ? game.seats.find((s) => s.desktop.hasKeys) : game.seats[0]);

  /** Nothing outside the game has the focus. (A field in a closed part of the page does not show itself: only what it is in has the focus.) */
  const hasFocus = (): boolean => {
    const el = host.page.activeElement;
    return !el || el === host.page.body || host.container.contains(el);
  };

  /** Whether `seat`, who pasted, still does the same as now: not when they got on or off a train, or are in another attempt of a race, which a late answer must not end. */
  function asNow(seat: Seat | undefined): () => boolean {
    const attempt = game.races?.run;
    const ride = seat?.ride;
    return () => !game.disposed && game.races?.run === attempt && seat?.ride === ride;
  }

  /** Forgets the plugins' paste once it does not count: it never counts again, also when what the player opened is closed. */
  function watch(): void {
    if (offered && !offered.valid()) offered = undefined;
  }

  /**
   * Gives `text` of `seat` to the plugins, one after the other, until one takes it; `open`: the player is where they pasted
   * it. What a plugin does then can move everybody at the screen, so nobody may be busy.
   */
  function taken(seat: Seat | undefined, text: string, open: () => boolean): boolean {
    const same = asNow(seat);
    const teleports = host.teleports();
    const mine = (offered = { valid: () => same() && host.teleports() === teleports && open() && !game.seats.some((s) => host.busy(s)) });
    const current = (): boolean => {
      watch();
      return offered === mine;
    };
    return plugins.slots.get('paste').some((entry) => {
      try {
        return entry.take({ text, current }) === true;
      } catch {
        // (not the error itself: it can hold the text)
        console.error('[plugins] a paste entry failed');
        return false;
      }
    });
  }

  async function toPlace(seat: Seat, name: string, unchanged: () => boolean): Promise<void> {
    const mine = last;
    const loading = t('map.nav.loading');
    if (!game.nav?.placeIndex) host.say(seat, loading);
    const places = await host.allPlaces();
    if (mine !== last || game.disposed) return;
    host.unsay(loading);
    if (!unchanged()) return;
    if (!places) return host.say(seat, game.worldPkg?.manifest.map && game.nav ? game.nav.status() : t('game.map.none'));
    const from = seatPosition(seat);
    const place = places.named(name, from);
    if (place?.noMap) host.say(seat, t('map.noMap', { place: placeName(place) }));
    else if (place) host.teleport(seat, place.x, place.z, placeName(place), { aim: 'ground' });
    // (the maps of the split screen have no search)
    else if (game.seats.length === 1 && places.search(name, 1).length) game.nav?.searchOnMap(name);
    else host.say(seat, t('map.paste.nothing'));
  }

  function paste(e: ClipboardEvent): void {
    if (game.disposed || e.defaultPrevented || isField(e.composedPath()[0] ?? e.target) || !hasFocus() || !host.free() || !game.scenery) return;
    const text = e.clipboardData?.getData('text/plain').trim();
    if (!text) return;
    if (text.length > MOST_TEXT) {
      // (nothing for the game, but newer than what a plugin still reads)
      offered = undefined;
      return;
    }
    const seat = who();
    if (!seat || host.busy(seat)) return;
    e.preventDefault();
    last++;
    // (nothing was opened, the page does not have the focus elsewhere, and nobody else has the keys)
    const open = (): boolean => host.free() && hasFocus() && who() === seat && !host.busy(seat);
    if (taken(seat, text, open)) return;
    const same = asNow(seat);
    const at = pastedPosition(text, { origin: game.scenery.origin, projection: host.projection(), mapAt: host.mapAt });
    if (at) {
      if (at.map === 'none') host.say(seat, t('map.noMapThere'));
      else host.teleport(seat, at.x, at.z, '', at.arrival);
      return;
    }
    const name = pastedName(text);
    if (name) void toPlace(seat, name, () => same() && open());
    else host.say(seat, t('map.paste.nothing'));
  }

  host.page.addEventListener('paste', paste, { signal: host.signal });

  return {
    /** Every frame. */
    watch,
    /** A text pasted into the search of the open map: true when a plugin took it. `same`: the map is open as it was. */
    onMap(pasted: string, same: () => boolean): boolean {
      const text = pasted.trim();
      if (!text || text.length > MOST_TEXT || game.disposed || !game.scenery || host.coversMap()) return false;
      if (!taken(game.seats[0], text, () => same() && !host.coversMap())) return false;
      last++;
      return true;
    },
  };
}
