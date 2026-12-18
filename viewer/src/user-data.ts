/**
 * The user data formats without the game: the collections, their validators and the race rules a server needs to
 * store and share races (the package's `./user-data` entry). Nothing here touches the DOM, WebGL or the world, so a
 * Node service can import it to accept exactly what the game writes; `./engine` re-exports the browser side.
 */
export { COLLECTIONS, isCollection, validateDoc, type Collection, type StoredEntry } from './user-store.ts';
export { checkRace, checkResult, playable, isSlug, runGates, LIMITS, RACE_FORMAT, RACE_RULES_VERSION, type RaceDoc, type PackageStamp } from './race-model.ts';
