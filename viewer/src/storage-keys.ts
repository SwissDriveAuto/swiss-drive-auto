/**
 * Keys of the browser's `localStorage`. All keys start with `yourmap.`; the
 * project's earlier name left `vt.` and `village-twin.` keys behind, which are
 * moved to the new key the first time they are read (`readMigrated`).
 */

/** The part of `Storage` that migrating a key needs. */
export interface KeyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const KEY_PREFIX = 'yourmap.';

/** The settings (key bindings and options), see settings.ts. */
export const SETTINGS_KEY = `${KEY_PREFIX}settings.v1`;
export const LEGACY_SETTINGS_KEY = 'vt.settings.v1';

/** The split screen: the names with their vehicles, and who was on each side last (split-people.ts). */
export const SPLIT_PEOPLE_KEY = `${KEY_PREFIX}split-people.v1`;

/** The times of races on the split screen, by name (split-times.ts). */
export const SPLIT_TIMES_KEY = `${KEY_PREFIX}split-times.v1`;

/** What the second person on the split screen drove before there were names: only read, once (split-people.ts). */
export const SPLIT_VEHICLES_KEY = `${KEY_PREFIX}split-vehicles.v1`;

/** The language the player chose (a `Locale` of i18n.ts); none: the browser's. Read by hosts too, before the game starts. */
export const LANGUAGE_KEY = `${KEY_PREFIX}language`;

/** Set once the player was told which key shows all keys (the note at the first start, game.ts). */
export const HELP_TOLD_KEY = `${KEY_PREFIX}help-told`;

/** How many trains the player has started: the first ones say how to go the other way (game-vehicles.ts). */
export const TRAIN_STARTS_KEY = `${KEY_PREFIX}train-starts`;

/** The local app's last place (last-place.ts), saved with `?lastplace=1`. */
export const LAST_PLACE_KEY = `${KEY_PREFIX}last-place`;

/**
 * The value under `key`; when there is none and `legacyKey` has one, that
 * value is copied to `key` and `legacyKey` is removed. Where the copy fails
 * (storage full or blocked) the old value is still returned and left in place.
 */
export function readMigrated(storage: KeyStorage, key: string, legacyKey: string): string | null {
  const value = storage.getItem(key);
  if (value !== null) return value;
  const old = storage.getItem(legacyKey);
  if (old === null) return null;
  try {
    storage.setItem(key, old);
    storage.removeItem(legacyKey);
  } catch {
    // keep the old entry; the next read tries again
  }
  return old;
}
