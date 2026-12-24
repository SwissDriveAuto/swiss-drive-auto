/**
 * The player's settings without the game: how they are stored, read and checked (the package's `./settings` entry).
 * Nothing here touches the DOM, WebGL or the world, so a Node service can import it to accept exactly the settings the
 * game can read.
 */
export { DEFAULT_OPTIONS, fromStored, SETTINGS_VERSION, toStored } from './settings.ts';
export type { Options, Settings, StoredSettings } from './settings.ts';
