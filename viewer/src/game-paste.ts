/**
 * A paste into the game (Ctrl+V, Cmd+V) while the 3D view has the keys: coordinates, a link or the exact name of a place
 * teleport there at once; a part of a name opens the map with it in the search. It uses only the `paste` event, so no
 * browser asks for a permission, and it never shows the text in a note: the clipboard may hold something private.
 */
import type { LocalFrame } from '../../tools/lib/tmerc.ts';
import { seatPosition, type Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import { t } from './locale.ts';
import { findPosition, type FoundPosition, type PositionFrame } from './location.ts';
import { placeName, type PlaceIndex } from './places.ts';
import type { Arrival } from './teleport.ts';

/** A longer text is nothing for the game, characters. */
const MOST_TEXT = 1000;
/** No place has a longer name, characters. */
const MOST_NAME = 100;

export interface GamePasteHost {
  /** Gets the `paste` events, and says what has the focus. */
  page: Pick<Document, 'addEventListener' | 'activeElement' | 'body'>;
  container: Pick<Node, 'contains'>;
  game: Pick<GameState, 'disposed' | 'scenery' | 'worldPkg' | 'nav' | 'races' | 'ride' | 'seats'>;
  /** The world's own frame; undefined: LV95. */
  projection(): LocalFrame | undefined;
  mapAt: NonNullable<PositionFrame['mapAt']>;
  /** All places that the map's search can find. */
  allPlaces(): Promise<PlaceIndex | undefined>;
  /** The player plays, and nothing covers the game. */
  free(): boolean;
  /** `seat` has something open over their part of a split screen (also a question), or is on the way of a teleport. */
  busy(seat: Seat): boolean;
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

export function makeGamePaste(host: GamePasteHost): void {
  const { game } = host;
  /** The number of the last paste: a newer one wins. */
  let last = 0;

  /** Who pastes: on the split screen the first one with keys, if somebody has them. */
  const who = (): Seat | undefined => (game.seats.length > 1 ? game.seats.find((s) => s.desktop.hasKeys) : game.seats[0]);

  /** Nothing outside the game has the focus. (A field in a closed part of the page does not show itself: only what it is in has the focus.) */
  const hasFocus = (): boolean => {
    const el = host.page.activeElement;
    return !el || el === host.page.body || host.container.contains(el);
  };

  async function toPlace(seat: Seat, name: string): Promise<void> {
    const mine = last;
    const attempt = game.races?.run;
    const ride = game.ride;
    const loading = t('map.nav.loading');
    if (!game.nav?.placeIndex) host.say(seat, loading);
    const places = await host.allPlaces();
    if (mine !== last || game.disposed) return;
    host.unsay(loading);
    // (meanwhile the player opened something, left, got on or off a train, plays on a split screen without the keys, or is in another attempt of a race, which this must not end)
    if (!host.free() || !hasFocus() || who() !== seat || host.busy(seat) || game.races?.run !== attempt || game.ride !== ride) return;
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
    if (!text || text.length > MOST_TEXT) return;
    const seat = who();
    if (!seat || host.busy(seat)) return;
    e.preventDefault();
    last++;
    const at = pastedPosition(text, { origin: game.scenery.origin, projection: host.projection(), mapAt: host.mapAt });
    if (at) {
      if (at.map === 'none') host.say(seat, t('map.noMapThere'));
      else host.teleport(seat, at.x, at.z, '', at.arrival);
      return;
    }
    const name = pastedName(text);
    if (name) void toPlace(seat, name);
    else host.say(seat, t('map.paste.nothing'));
  }

  host.page.addEventListener('paste', paste, { signal: host.signal });
}
