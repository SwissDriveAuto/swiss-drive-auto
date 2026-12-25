/**
 * The place where a player was, kept in a storage of the host (`GameOptions.lastPlace`), so that the next visit can
 * start there (`GameOptions.start`). Pure, no DOM: a host reads the place before the game runs, for example to open a
 * published world on the block that holds it.
 *
 * The text has a version number. A text that is damaged or of another version, and a storage that throws, count as no
 * place: the player never sees an error for it.
 */

/** How the player moved there: driving the car, the motorbike or the go-kart, on foot, or flying. */
export const PLACE_MODES = ['car', 'bike', 'kart', 'walk', 'fly'] as const;
export type PlaceMode = (typeof PLACE_MODES)[number];

export interface LastPlace {
  /** LV95 (or the map's own frame), m. */
  e: number;
  n: number;
  /** Height of the feet or the wheels in the map's heights, m: it tells a bridge or a tunnel from the ground. */
  y: number;
  /** Degrees from north, clockwise: of the vehicle, or of the view. */
  heading: number;
  /** The view up (positive) or down on foot and flying, degrees. */
  pitch: number;
  mode: PlaceMode;
}

/** Where the last place is kept. */
export interface LastPlaceStore {
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  /** The key in the storage. A function is asked each time: a host that learns only later who plays; undefined: nothing is saved. */
  key: string | (() => string | undefined);
}

const VERSION = 1;
const keyOf = (store: LastPlaceStore): string | undefined => (typeof store.key === 'function' ? store.key() : store.key);
const round = (v: number, digits: number): number => Number(v.toFixed(digits));

const textOf = (p: LastPlace): string =>
  JSON.stringify({ v: VERSION, e: round(p.e, 2), n: round(p.n, 2), y: round(p.y, 2), heading: round(p.heading, 1), pitch: round(p.pitch, 1), mode: p.mode });

/** The place that was saved last; undefined: none, or none that can be used. */
export function readLastPlace(store: LastPlaceStore): LastPlace | undefined {
  try {
    const key = keyOf(store);
    const text = key === undefined ? null : store.storage.getItem(key);
    if (!text) return undefined;
    const { v, e, n, y, heading, pitch, mode } = JSON.parse(text) as Record<string, unknown>;
    if (v !== VERSION || ![e, n, y, heading, pitch].every(Number.isFinite) || !PLACE_MODES.includes(mode as PlaceMode)) return undefined;
    return { e, n, y, heading, pitch, mode } as LastPlace;
  } catch {
    return undefined;
  }
}

/** Writes the place when it changed. The place where the visit began is not written: whoever does not move keeps the place of the visit before. */
export class LastPlaceSaver {
  private readonly store: LastPlaceStore;
  private last: { key: string; text: string } | undefined;

  constructor(store: LastPlaceStore) {
    this.store = store;
  }

  save(place: LastPlace): void {
    try {
      const key = keyOf(this.store);
      if (key === undefined) return;
      const text = textOf(place);
      const before = this.last;
      if (before?.key === key && before.text === text) return;
      this.last = { key, text };
      if (before) this.store.storage.setItem(key, text);
    } catch {
      // the storage is full or off: the next visit starts as if nothing was saved
    }
  }
}
