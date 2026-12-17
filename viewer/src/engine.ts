/**
 * The engine's public API: what a host app imports (`your-map-your-rules/engine`, see package.json `exports` and
 * viewer/ENGINE.md). Only what is exported here is meant to be used from outside; the other modules may change
 * without notice. Breaking changes to this surface bump `ENGINE_API_VERSION` (and the package version) and are listed
 * in CHANGELOG.md.
 */

/** The version of this API; equal to the package's `version` (a test keeps them in step). */
export const ENGINE_API_VERSION = '0.1.0';

export { startGame, DEFAULT_FEATURES } from './game.ts';
export type { GameOptions, GameHandle, GameFeatures, HouseOptions, StartPoint, VisitOptions, LoadingScreen } from './game.ts';

export { SLOT_NAMES } from './plugins.ts';
export type {
  GamePlugin,
  PluginContext,
  PluginSettings,
  GameEvents,
  GameEventName,
  Listener,
  WorldReadyEvent,
  RaceStartedEvent,
  RaceFinishedEvent,
  RaceStartKind,
  PhysicsOptions,
  TeleportedEvent,
  SettingsChangedEvent,
  SlotSpecs,
  SlotName,
  PluginPage,
  PluginButton,
  RaceRef,
} from './plugins.ts';

export { PackageSource } from './world-package.ts';
export type { TileSource, FetchOptions } from './world-package.ts';

export { HttpUserStore, MemoryUserStore, COLLECTIONS } from './user-store.ts';
export type { UserStore, Collection, StoredEntry } from './user-store.ts';

export { DEFAULT_OPTIONS, urlOptions } from './settings.ts';
export type { Options, Settings } from './settings.ts';

export type { RaceDoc, PackageStamp } from './race-model.ts';
export type { VehicleKind } from './vehicle.ts';
