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

/** Best times of the checkpoint run; the run's id (and the vehicle) follow the prefix, see drive.ts. */
export const BEST_TIME_PREFIX = `${KEY_PREFIX}drive.best.`;
export const LEGACY_BEST_TIME_PREFIX = 'village-twin.drive.best.';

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
