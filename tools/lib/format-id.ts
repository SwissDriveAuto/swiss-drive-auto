/**
 * Format ids: the `format` string at the head of every JSON file the project
 * writes ("yourmap-world", "yourmap-race", ...).
 *
 * The project used to be called "Village Twin" and wrote "village-twin-*" ids.
 * Writers write the current id only; readers must test with `isFormat`, which
 * also accepts the old id of the same format, so packages built and races
 * saved before the rename still load. The old id is derived from the current
 * one (same name, old prefix), so no pairs of strings are kept anywhere.
 */

/** The prefix of every current format id. */
export const FORMAT_PREFIX = 'yourmap-';
/** The prefix the same formats had before the rename. */
export const LEGACY_FORMAT_PREFIX = 'village-twin-';

/** The current id of the format called `name` ("world" -> "yourmap-world"). */
export const formatId = <N extends string>(name: N): `${typeof FORMAT_PREFIX}${N}` => `${FORMAT_PREFIX}${name}`;

/** The id `id` had before the rename ("yourmap-world" -> "village-twin-world"). */
export const legacyFormatId = (id: string): string => (id.startsWith(FORMAT_PREFIX) ? LEGACY_FORMAT_PREFIX + id.slice(FORMAT_PREFIX.length) : id);

/** Whether `value` is the format `id`, written under its current or its old id. */
export const isFormat = (value: unknown, id: string): boolean => value === id || value === legacyFormatId(id);
