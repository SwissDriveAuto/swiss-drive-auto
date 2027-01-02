/**
 * The engine's public API: what a host app imports (`your-map-your-rules/engine`, see package.json `exports` and
 * viewer/ENGINE.md). Only what is exported here is meant to be used from outside; the other modules may change
 * without notice. Breaking changes to this surface bump `ENGINE_API_VERSION` (and the package version) and are listed
 * in CHANGELOG.md.
 */

/** The version of this API; equal to the package's `version` (a test keeps them in step; the value is in version.ts). */
export { ENGINE_API_VERSION } from './version.ts';

export { startGame, DEFAULT_FEATURES } from './game.ts';
export { worksCredits } from './engine-credits.ts';
export { creditLine } from './credits.ts';
export { creditsPage } from './credits-page.ts';
export type { CreditDataset, CreditLineOptions, MapCredits } from './credits.ts';
export type { CreditsPageOptions, CreditsSection } from './credits-page.ts';
export type { WorkCredit, WorkKind } from './works-credits.ts';
export type { JumpScreen } from './jump-wait.ts';
export type { GameOptions, GameHandle, GameFeatures, HouseOptions, StartPoint, VisitOptions, LoadingScreen } from './game.ts';

export { LOCALES, LOCALE_NAMES, DEFAULT_LOCALE, isLocale, matchLocale, acceptLanguages, format, formatList, translator } from './i18n.ts';
export type { Locale, Plural, Message, Catalog, Messages, Params, Translate } from './i18n.ts';
export { gameLocale, storedLanguage, saveLanguage, activeLocale, useLocale } from './locale.ts';
export { controlText, readKeyboardLayout, CONTROL_ACTIONS } from './control-text.ts';
export type { ControlTextOptions } from './control-text.ts';
export type { ActionId as ControlAction } from './bindings.ts';
export { problemText as raceProblemText } from './races.ts';
export { raceNameProblem, tidyRaceName, type NameProblem } from './race-name.ts';
export { raceNameProblemText } from './race-name-text.ts';
export { LANGUAGE_KEY } from './storage-keys.ts';

export type { PausePicture, PausePictureTools } from './game-picture.ts';
export type { OpenPictureProblem, OpenPictureResult, PictureDifference, PictureDifferenceKind } from './game-open-picture.ts';
export { checkRecipe, readRecipe, RecipeError, writeRecipe, type PictureRecipe, type RecipeProblem } from './picture-recipe.ts';
export type { PictureFormat } from './pause-picture.ts';
export { SLOT_NAMES } from './plugins.ts';
export type {
  GamePlugin,
  PluginContext,
  PluginSettings,
  PluginObjects,
  GameEvents,
  GameEventName,
  Listener,
  WorldReadyEvent,
  RaceStartedEvent,
  RaceFinishedEvent,
  RaceAbortedEvent,
  RaceGatePassedEvent,
  PlayingMode,
  RaceAbortReason,
  RaceStartKind,
  PhysicsOptions,
  TeleportedEvent,
  TeleportTarget,
  SettingsChangedEvent,
  SplitScreenChangedEvent,
  SlotSpecs,
  SlotName,
  PluginPage,
  PluginAction,
  PastedText,
  PluginButton,
  RaceRef,
  PluginRaces,
  BoardClass,
  TabRace,
  BeforeRunEvent,
  BeforeRunHook,
  BenchmarkFinishedEvent,
} from './plugins.ts';
export type { BenchmarkOptions } from './benchmark-run.ts';
export { publicReport as publicBenchmark, SWEEP_ITEMS } from './benchmark-report.ts';
export type { BenchmarkReport, BenchmarkHeader, PartReport as BenchmarkPart, SecondRow as BenchmarkRow, SweepRow, SweepItem } from './benchmark-report.ts';

export { PackageSource } from './world-package.ts';
export type { TileSource, FetchOptions, SourceCredits } from './world-package.ts';
export type { HouseSource } from './house-package.ts';
export { LoadError } from './load-failure.ts';
export { readLastPlace } from './last-place.ts';
export type { LastPlace, LastPlaceStore, PlaceMode } from './last-place.ts';
export type { LoadFailure, LoadFailureReason } from './load-failure.ts';
export type { DataMessage, DataMessageKind } from './data-wait.ts';

export { PublishedSource, PublishedError, baseUrlResolver } from './published-source.ts';
export type { PublishedSourceOptions, PublishedObject, Resolver, ResolveOptions, PublishedStats, PreloadResult } from './published-source.ts';
export { PublishedWorld } from './published-world.ts';
export type { PublishedWorldOptions, Release, WorldBlock } from './published-world.ts';
export { defaultRunner, inlineRunner, workerRunner } from './stitch-jobs.ts';
export type { StitchRunner, StitchJob } from './stitch-jobs.ts';
export { SavedMaps, SavedMapsError, indexedDbSaved, memorySaved, revisionObjects, unreferenced, formatBytes } from './saved-maps.ts';
export type { SavedMapsOptions, SavedRevision, SavedRecords, SavedBlock, SavedRevisionStatus, SaveProgress, SaveResult, StorageLike } from './saved-maps.ts';
export { blockFullName, blockName, blockPlaces } from './block-names.ts';
export { savedMapsPlugin, savedMapsNotes } from './saved-maps-page.ts';
export { tryObjectPlugin } from './try-object.ts';
export type { OwnObject, OwnObjectStore } from './try-object.ts';
export { DEFAULT_PRELOAD_KINDS } from './area-files.ts';
export { raceCorridor, CORRIDOR_MARGIN } from './race-corridor.ts';
export type { PreloadArea, PreloadKind } from './area-files.ts';
export { openContentCache, memoryContentCache, indexedDbRecords, memoryRecords, CONTENT_CACHE_NAME } from './content-cache.ts';
export type { ContentCache, IndexRecords, IndexRecord } from './content-cache.ts';

export { HttpUserStore, MemoryUserStore, COLLECTIONS } from './user-store.ts';
export type { UserStore, Collection, StoredEntry } from './user-store.ts';
export { landmarkFolder } from './landmark-layer.ts';
export type { LandmarkSource, LandmarkEntry } from './landmark-layer.ts';
export type { Garage, GarageFloor, OutlinePart, PlaceRow, RoundRamp, Stair, StraightRamp } from './garage.ts';
export type { ExtraObject, ExtraObjects, ObjectArea, PluginObject } from './extra-objects.ts';
export type { BuildingUnder } from './buildings-under.ts';
export { vehicleFolder } from './vehicle-list.ts';
export type { VehicleSource, VehicleEntry } from './vehicle-list.ts';
export type { RaceBox, RaceDigest, RaceQuery } from './race-summary.ts';
export type { EndPlace, PlaceName, RacePlaces } from './race-places.ts';
export type { PlacedObjectsStore } from './object-layer.ts';
export type { RoadStorage, RoadStore } from './road-design.ts';

export { DEFAULT_OPTIONS, RACE_TOP_SPEED_KMH, urlOptions } from './settings.ts';
export type { Options, Settings } from './settings.ts';

export { RACE_RULES_VERSION, FIRST_PLAYER, playerResults } from './race-model.ts';
export { compareBuilds, mapBuild, RACE_GROUPS } from './race-build.ts';
export type { RaceBuild, RaceGroup, RunBuild } from './race-build.ts';
export { courseKey, courseLength, courseOf, drawnLength, sameLayout, withPresentation, LAYOUT_LENGTH_TOLERANCE, LAYOUT_MOVE_TOLERANCE, LAYOUT_TURN_TOLERANCE } from './race-course.ts';
export type { Course, CourseGate, CoursePose, CourseRamp, LayoutChange, LayoutVerdict, LegLength } from './race-course.ts';
export type { RaceDoc, PackageStamp, RaceClass, ResultDoc, PlayerResults } from './race-model.ts';
export { boardBests, boardRow, classMarker, inLapBand, inTimeBand, LAP_BANDS, raceRow, RACE_CLASSES, TIME_BANDS, TYPICAL_RUNS } from './race-rows.ts';
export type { ClassMarker, ClassTimes, LapBand, RaceRow, RaceRowInput, TimeBand, TimeCell } from './race-rows.ts';
export { raceTable } from './race-map.ts';
export type { RaceTableItem, RaceTableOptions } from './race-map.ts';
export { memoryLeaderboard, rankBoard, openingClass, BOARD_PAGE_SIZE, BOARD_MANY_PLAYS } from './race-board.ts';
export type { RaceStats, RaceStatsLoader, LeaderboardSource, BoardCategory, BoardEntry, BoardQuery, BoardPage } from './race-board.ts';
export { RACE_LIMITS } from './car-specs.ts';
export type { VehicleKind } from './car-specs.ts';
