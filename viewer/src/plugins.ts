/**
 * Plugins, slots and events: how a host app adds its own UI and logic to the game without changing engine files
 * (viewer/ENGINE.md). `startGame({ plugins })` calls each plugin's `setup` with a `PluginContext`; the plugin subscribes
 * to `GameEvents` and mounts content into the engine's named `slots`. This module holds the parts that do not touch
 * the game: the event bus, the slot registry and the plugin host with its error policy.
 *
 * Error policy (tested in plugins.test.ts): a plugin never breaks the game. A `setup` that throws or rejects is logged
 * and the plugin is dropped (whatever it registered before the error is removed); a listener, slot callback,
 * `beforeStart` or `dispose` that throws is logged and the game goes on (a failing `beforeStart` counts as done).
 */
import type { ObjectSize } from '../../tools/object/standard.ts';
import type { BenchmarkReport } from './benchmark-format.ts';
import type { BuildingUnder } from './buildings-under.ts';
import type { ExtraObject, PluginObject } from './extra-objects.ts';
import type { OpenPictureResult } from './game-open-picture.ts';
import type { PausePictureTools } from './game-picture.ts';
import type { Locale } from './i18n.ts';
import type { PictureRecipe } from './picture-recipe.ts';
import type { RunBuild } from './race-build.ts';
import type { RaceDoc, PackageStamp } from './race-model.ts';
import type { RacePlaces } from './race-places.ts';
import type { BoardClass } from './race-rows.ts';
import type { LeaderboardSource, RaceStatsLoader } from './race-board.ts';

export type { BoardClass };
import type { Options, Settings } from './settings.ts';
import type { UserStore } from './user-store.ts';
import type { VehicleKind } from './vehicle.ts';

// ---------------------------------------------------------------- events

/** How a vehicle drives. In races these are fixed (settings.ts `RACE_TOP_SPEED_KMH`, trunks always collide) but for the trees, which make a class of their own (`trees`). */
export interface PhysicsOptions {
  /** Top speeds on paved roads, km/h (settings.ts `carTopSpeed`, `bikeTopSpeed`). */
  carTopSpeed: number;
  bikeTopSpeed: number;
  /** Always the same: the go-kart has no setting (car-specs.ts `KART_TOP_SPEED_KMH`). */
  kartTopSpeed: number;
  /** Tree trunks stop the vehicle (in races: the trees stand). */
  treeCollisions: boolean;
}

/**
 * How a run began: `normal` from the start panel, the races list or a flag; `teleport` the same after a teleport to a far
 * start; `restart` back to the start line during a run; `test` a test drive from the designer (from the start or a gate).
 */
export type RaceStartKind = 'normal' | 'teleport' | 'restart' | 'test';

/** `raceReady` (the vehicle is on the line) and `raceStarted` (it drove off: the clock started) carry the same fields. */
export interface RaceStartedEvent {
  raceId: string;
  /** A copy of the race as it is driven. */
  race: RaceDoc;
  vehicle: VehicleKind;
  /** The trees stand (drawn, their trunks stop the vehicle); with `vehicle` and `realistic` the run's class: best times and ghosts are kept per class. */
  trees: boolean;
  /** A realistic race: parked cars, street lamps and the like stand and stop the vehicle (false: arcade); the third part of the class. */
  realistic: boolean;
  start: RaceStartKind;
  /** A test drive: the gate it starts before (undefined: from the start line; the number of run gates: from a ramp after the finish, no gate left). */
  fromGate?: number;
  /** The run can set a best time (not a test drive). */
  counts: boolean;
  /** The world package the race is driven on. */
  stamp: PackageStamp;
  physics: PhysicsOptions;
}

/** `raceGatePassed`: the vehicle passed the gate that was next, but not the last one (that is `raceFinished`). A gate that was missed counts only when the vehicle comes back to it. */
export interface RaceGatePassedEvent extends RaceStartedEvent {
  /** The gate, from 0: the checkpoints of every lap in the order of `splits` of `raceFinished`, and the start line at the end of each lap. */
  gate: number;
  /** How many gates the run has, all laps, with the finish. */
  gates: number;
  /** s from the start. */
  time: number;
}

/**
 * Why a run ended without a finish: `given-up` the player ended the race or the test drive; `left-vehicle` they got out;
 * `teleport`; `restart` back to the start line, also by a change of the vehicle; `other-run` another run was started;
 * `race-changed` the race was deleted, taken away, replaced, or saved with another course.
 */
export type RaceAbortReason = 'given-up' | 'left-vehicle' | 'teleport' | 'restart' | 'other-run' | 'race-changed';

/** `raceAborted`: after a `raceReady` comes either this or `raceFinished`, once. The clock may not have started yet. */
export interface RaceAbortedEvent extends RaceStartedEvent {
  /** More reasons can come: treat one that you do not know as `given-up`. */
  reason: RaceAbortReason;
}

export interface RaceFinishedEvent {
  raceId: string;
  race: RaceDoc;
  vehicle: VehicleKind;
  /** The trees stood all through the run (from the moment the clock started); false: the class without trees. */
  trees: boolean;
  /** The obstacles of a realistic race stood all through the run; false: an arcade run. */
  realistic: boolean;
  start: RaceStartKind;
  counts: boolean;
  /** s, from the moment the vehicle moved off the start line. */
  time: number;
  /** Time at each gate, s from the start (checkpoints of every lap, then the finish). */
  splits: number[];
  /** A new best time of this player in this class, `vehicle`, `trees` and `realistic` (always false for a test drive). */
  record: boolean;
  /** The player paused the game (the free camera) at least once while the clock was running. The clock stood still meanwhile, and the vehicle went on from the same state: whether the run counts is the host's choice. Optional (added in 0.3.0), so events that a host makes itself still compile; the engine always gives it. */
  paused?: boolean;
  stamp: PackageStamp;
  /** The build of the map the run was driven on, per block (race-build.ts): keep it with the time. Absent on a map without race builds. */
  build?: RunBuild;
  /** The race's physics (the trunks collided while `trees`). */
  physics: PhysicsOptions;
  /** Not the default rules: a realistic race, or without trees for at least a moment (`realistic || !trees`). */
  physicsModified: boolean;
}

/**
 * What a player does (`PluginContext.playing`): `race` from the start line to the finish or the giving up, also a test drive and a race for
 * two; `design` while a race is edited, in 3D or on the open map; `place` while objects are placed, there too; else how they move. Else the
 * map, the menu and the pause change nothing of it.
 */
export type PlayingMode = 'race' | 'design' | 'place' | 'drive' | 'train' | 'fly' | 'walk';

/** The first that holds, in this order. */
export function playingMode(is: { racing: boolean; designing: boolean; placing: boolean; driving: boolean; onTrain: boolean; flying: boolean }): PlayingMode {
  return is.racing ? 'race' : is.designing ? 'design' : is.placing ? 'place' : is.driving ? 'drive' : is.onTrain ? 'train' : is.flying ? 'fly' : 'walk';
}

export interface TeleportedEvent {
  /** Scene coordinates (x east, z south, m) and LV95 east / north. */
  x: number;
  z: number;
  e: number;
  n: number;
  label: string;
  /** How the player arrived. */
  mode: 'walk' | 'drive' | 'fly';
}

/** A benchmark run or a recording while playing has ended, and its report was saved or offered as a download. */
export interface BenchmarkFinishedEvent {
  report: BenchmarkReport;
}

export interface SettingsChangedEvent {
  /** The stored settings. */
  settings: Settings;
  /** The options in effect (the stored ones with this visit's overrides; never those of an opened picture). */
  options: Options;
}

export interface WorldReadyEvent {
  /** A world package was loaded (else only the house). */
  world: boolean;
  house: boolean;
  /** The world package's origin (LV95, m), when there is one. */
  origin?: { e0: number; n0: number };
  stamp?: PackageStamp;
}

/** The split screen for two people began or ended, or a race of the two did. */
export interface SplitScreenChangedEvent {
  /** Two people play now. */
  on: boolean;
  /** They drive a race together: from the line until everybody has finished, given up and landed, or the race ends in another way. */
  racing: boolean;
}

/** Every event and its payload. */
export interface GameEvents {
  worldReady: WorldReadyEvent;
  raceReady: RaceStartedEvent;
  raceStarted: RaceStartedEvent;
  raceGatePassed: RaceGatePassedEvent;
  raceFinished: RaceFinishedEvent;
  raceAborted: RaceAbortedEvent;
  teleported: TeleportedEvent;
  settingsChanged: SettingsChangedEvent;
  splitScreenChanged: SplitScreenChangedEvent;
  benchmarkFinished: BenchmarkFinishedEvent;
}

export type GameEventName = keyof GameEvents;
export type Listener<K extends GameEventName> = (payload: GameEvents[K]) => void;

/** Typed subscribe / unsubscribe; a throwing listener is logged and the others still run. */
export class EventBus {
  private readonly listeners = new Map<GameEventName, Set<(p: never) => void>>();
  private readonly log: (message: string, err: unknown) => void;

  constructor(log: (message: string, err: unknown) => void = defaultLog) {
    this.log = log;
  }

  /** Calls `fn` on each `name` event; returns the unsubscribe (of this subscription only, even when `fn` is subscribed twice). */
  on<K extends GameEventName>(name: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    const entry = ((p: GameEvents[K]) => fn(p)) as (p: never) => void;
    set.add(entry);
    return () => void set.delete(entry);
  }

  /** Delivers `payload` to every listener, each with its own copy: what one listener changes, the others and the engine never see. */
  emit<K extends GameEventName>(name: K, payload: GameEvents[K]): void {
    // a copy: a listener may unsubscribe (or subscribe) while the event is delivered
    for (const fn of [...(this.listeners.get(name) ?? [])]) {
      try {
        (fn as Listener<K>)(structuredClone(payload));
      } catch (err) {
        this.log(`a "${name}" listener failed`, err);
      }
    }
  }

  /** The number of listeners of `name` (tests). */
  count(name: GameEventName): number {
    return this.listeners.get(name)?.size ?? 0;
  }

  clear(): void {
    this.listeners.clear();
  }
}

// ---------------------------------------------------------------- slots

/** A race as the races list shows it, for `races.raceActions` and `race.startPanel`. */
export interface RaceRef {
  id: string;
  name: string;
  /** The saved race (undefined while it is only a draft). The engine reads a race before it asks a plugin about it. */
  race: RaceDoc | undefined;
}

/** A button the engine draws (with its own button style) for a plugin. */
export interface PluginButton {
  /** The button's text (set as text, never as HTML). */
  label: string;
  /** Its tooltip. */
  title?: string;
  /** Shown as a small icon button instead of text: a name of the engine's icons (`ICONS`: `link`, `publish`, `unpublish`, …) or an `<svg>` string of the plugin's own; `title` (else `label`) is then its tooltip and accessible name. */
  icon?: string;
  disabled?: boolean;
  /**
   * Where a button of a race shows (`races.raceActions`, `TabRace.buttons`). Always in the race's box, which opens on a
   * click on the race's name or start flag. With `first` also as the first button of the race's row, before Start, and
   * for a race of the player's own at the right of the race's name in the race editor while nothing is unsaved: there with `icon` and
   * `label`. For the one action that a player should not miss. `both` and `box` are kept for hosts written for earlier
   * versions and do the same as leaving it out.
   */
  place?: 'both' | 'box' | 'first';
  /** A button with `place: 'first'` has a yellow border that glows softly in the row and in the editor (it does not move with `prefers-reduced-motion`); not while it is disabled. */
  emphasis?: boolean;
  onClick(): void;
}

/** A race of a plugin's tab of the races list (`PluginPage.races`), shown in the same table as "My races". */
export interface TabRace {
  /** The race: its kind, laps, gates, ramps, start and estimate come from it. Its id is unique within the tab (the id the race is driven under, for example `s-<version>`). */
  doc: RaceDoc;
  /** Who made it, shown in its box. */
  owner?: string;
  /**
   * It is a published copy of this race of the player's own, by its id in their store. While they have that race, the box
   * has the buttons of "My races" too: edit, duplicate and delete, and those of `races.raceActions` in place of
   * `buttons`. They act on the player's race; Start, teleport and route stay those of `doc`.
   */
  ownRace?: string;
  /** Where it is, as far as the host knows: the search then also finds its towns, and the list gets the filter "Canton" (race-places.ts). */
  places?: RacePlaces;
  /** Its leaderboard, per class: the Best and My best columns and the time column (the median of the class most players drove). */
  board?: readonly BoardClass[];
  /** Start: the race is driven (the engine closes the map first). */
  start(): void;
  /** Teleport to start (the engine closes the map first). */
  goToStart(): void;
  /** Extra buttons in the race's box. On a tab's race without a start, what a disabled one says (`title`, else `label`) shows in the row and in the box (not for `races.raceActions` of the player's own races). */
  buttons?: readonly PluginButton[];
}

/** A page of the settings or of the menu, or a tab of the races list: a title and an element the plugin owns and updates. */
export interface PluginPage {
  /** Unique within the slot; used for the tab's id. */
  id: string;
  /** The tab's text. */
  title: string;
  /** The menu at the top right only: the icon before the text: a name of the engine's icons (`ICONS`: `person`, `shield`, `picture`, `building`, …) or an `<svg>` string of the plugin's own. */
  icon?: string;
  /** Shown while the page is open (the engine moves it in and out; it is never cleared). */
  content: HTMLElement;
  /** Called each time the page is shown (to refresh it). */
  onShow?(): void;
  /**
   * Races list only: the tab's races, shown in the same table as "My races" (search, filters, pages, a box on a click),
   * with `content` under the table (a status line). Read each time the list is drawn; the plugin calls
   * `ctx.races.refreshList()` when they changed.
   */
  races?(): readonly TabRace[];
  /** Races list only: the tab stands before "My races", and the list opens on it while the player has no race of their own. */
  first?: boolean;
}

/** An entry of the menu that runs something of the host's instead of opening a page. */
export interface PluginAction {
  /** Unique within the slot. */
  id: string;
  /** The entry's text. */
  title: string;
  /** The icon before the text: a name of the engine's icons (`ICONS`: `person`, `shield`, `picture`, `building`, …) or an `<svg>` string of the plugin's own. */
  icon?: string;
  /** The entry stays the last one of the menu, whatever is added later, and looks different: for leaving ("Sign out"). */
  last?: boolean;
  /** Called when the player chooses the entry; the menu is closed by then. */
  run(): void;
}

/** A text that the player pasted into the game or into the search of the map (the slot `paste`). */
export interface PastedText {
  /** As it was copied, without the space around it; at most 1000 characters. It may be private: never store, log or show it. */
  readonly text: string;
  /**
   * Whether the paste still counts. Ask after every wait, before you move the player: false once they pasted again, were
   * teleported, opened something, closed the map or wrote in its search, got on or off a train, or are in another
   * attempt of a race; on the split screen also once the other one opened their map, a question or the box of their vehicle, or
   * teleports.
   */
  current(): boolean;
}

/** What each slot takes. */
export interface SlotSpecs {
  /**
   * Before the game loads: the engine shows `element` (empty, full-screen above the loading screen, class
   * `yourmap-before-start`) and waits for `run` to resolve before it loads the world. For a sign-in screen.
   */
  beforeStart: { run(element: HTMLElement): Promise<void> };
  /** An extra page (tab) of the settings page. */
  'settings.sections': PluginPage;
  /**
   * A page of the host's own in the menu at the top right. With at least one entry the gear button is a menu button:
   * the pages in the order they were added, then the settings. A page opens in a panel like the settings page's, its
   * title in the title row; `PluginContext.openMenuPage` opens it from code.
   */
  'menu.pages': PluginPage;
  /**
   * An entry of the menu at the top right that runs something, below the settings, in the order they were added. One
   * entry is enough for the gear button to be a menu button, as with `menu.pages`.
   */
  'menu.actions': PluginAction;
  /** An extra tab of the map's races list, beside "My races". */
  'races.tabs': PluginPage;
  /** Extra buttons of the player's own races, in the race's box; with `place: 'first'` also in the race's row and in the editor. */
  'races.raceActions': {
    buttons(race: RaceRef): readonly PluginButton[];
    /** Whether everybody has a copy of the race that stays when the player deletes their own; undefined: not known now. "Delete" says so. `race.race` is undefined until the race is read. */
    isPublic?(race: RaceRef): boolean | undefined;
  };
  /** The leaderboard of one of the player's own races (published by the host), for the list's Best column; undefined: none. With no entry the column is not shown. */
  'races.board': { board(race: RaceRef): readonly BoardClass[] | undefined };
  /**
   * Stats of the races in the races list (plays, the typical time of all players, the last play): `load` gets the race
   * ids of one drawn page and is called once per page. The list adds a Plays column and the typical time to the time's
   * tooltip; when it fails, the list shows the player's own numbers. The first entry is used.
   */
  'races.stats': { load: RaceStatsLoader };
  /**
   * A race's "All times" dialog: `source` gives its leaderboard (the first entry with one; without any, the player's own
   * results), `tabs` more tabs of the dialog (recent plays, the boards of earlier versions of a course, …).
   */
  'races.leaderboard': { source?(race: RaceRef): LeaderboardSource | undefined; tabs?(race: RaceRef): readonly PluginPage[] };
  /** Extra content at the bottom of a race's start panel (for example a leaderboard); undefined: none for this race. */
  'race.startPanel': { render(race: RaceRef): Node | undefined };
  /** Content shown after a finish, until the next run or leaving the car. */
  'race.finished': { render(result: RaceFinishedEvent): Node | undefined };
  /**
   * Content beside "Save" in the box for pictures of the pause, for example a button that shares the picture. `render` is
   * called each time the box opens; `take` makes the picture. Undefined: none.
   */
  'pause.picture': { render(picture: PausePictureTools): Node | undefined };
  /**
   * A text that the player pasted, before the engine reads it as coordinates or a place: for links of the host's own.
   * `take` answers at once whether the text is the host's; then the engine does nothing with it, and the host goes on (and
   * says with `note` what it cannot do). Each entry is asked, in the order they were added, until one takes it.
   */
  paste: { take(paste: PastedText): boolean };
  /** A short status line in the top-left corner, under the location box (class `panel small`). */
  'hud.corner': { element: HTMLElement };
}

export type SlotName = keyof SlotSpecs;
export const SLOT_NAMES: readonly SlotName[] = ['beforeStart', 'settings.sections', 'menu.pages', 'menu.actions', 'races.tabs', 'races.raceActions', 'races.board', 'races.stats', 'races.leaderboard', 'race.startPanel', 'race.finished', 'pause.picture', 'paste', 'hud.corner'];

/** The registered contents of every slot, in registration order. */
export class SlotRegistry {
  private readonly entries = new Map<SlotName, SlotSpecs[SlotName][]>();
  private readonly watchers = new Set<(slot: SlotName) => void>();

  /** Adds `spec` to `slot`; returns its removal. */
  add<S extends SlotName>(slot: S, spec: SlotSpecs[S]): () => void {
    if (!SLOT_NAMES.includes(slot)) throw new Error(`no slot "${String(slot)}" (slots: ${SLOT_NAMES.join(', ')})`);
    let list = this.entries.get(slot);
    if (!list) this.entries.set(slot, (list = []));
    list.push(spec);
    this.changed(slot);
    return () => {
      const i = list.indexOf(spec);
      if (i < 0) return;
      list.splice(i, 1);
      this.changed(slot);
    };
  }

  get<S extends SlotName>(slot: S): readonly SlotSpecs[S][] {
    return (this.entries.get(slot) ?? []) as SlotSpecs[S][];
  }

  /** Calls `fn` with the slot's name whenever an entry is added or removed. */
  watch(fn: (slot: SlotName) => void): () => void {
    this.watchers.add(fn);
    return () => void this.watchers.delete(fn);
  }

  private changed(slot: SlotName): void {
    for (const fn of [...this.watchers]) fn(slot);
  }
}

// ---------------------------------------------------------------- plugins

/** The settings as a plugin sees them. */
export interface PluginSettings {
  /** The stored settings. */
  get(): Settings;
  /** The options in effect (with this visit's overrides; never those of an opened picture). */
  options(): Options;
  /** Applies and saves new settings (as the settings page does); false when they could not be saved. */
  apply(s: Settings): boolean;
}

/** What a `beforeRun` hook is told: a counted run is about to be put on the start line. */
export interface BeforeRunEvent {
  raceId: string;
  /** A copy of the race as it will be driven. */
  race: RaceDoc;
  /** The vehicle the player has now. Changing it during the run starts the run again without asking: `raceReady` and `raceFinished` name the vehicle too. */
  vehicle: VehicleKind;
  /** `normal` or `teleport` (a test drive and a restart do not ask). */
  start: RaceStartKind;
  /** Two people start the race together on the split screen (then `vehicle` is that of the first one). No race event comes for it. */
  together?: boolean;
}

/** A hook that may hold a counted run back: resolves `false` to cancel it (and says why itself, with `note`). */
export type BeforeRunHook = (e: BeforeRunEvent) => Promise<boolean | void> | boolean | void;

/** What a plugin can do with races (`PluginContext.races`); they exist once the game has a user store and its world is loaded. */
export interface PluginRaces {
  /**
   * Makes another player's race playable here, read-only: a start flag, a start panel and a Start button like the
   * player's own races', but never saved, edited, renamed or deleted, and not in "My races". Its best times and ghosts
   * are the player's own, kept in the user store under the race's `id`, which the plugin sets: a valid slug that cannot
   * be one of the player's own race ids (`s-<version>`, for example). Adding the same id again replaces the race.
   * Resolves with why it could not be added, or '' when it was.
   */
  addShared(race: RaceDoc): Promise<string>;
  /** Takes a shared race away again (its best times and ghosts stay in the store). */
  removeShared(id: string): void;
  /** Teleports to the start of race `id` (own or shared) and shows its start panel; a race being driven ends. False when it did not arrive. */
  goToStart(id: string): Promise<boolean>;
  /** What the Start button of the races list does: to the start in the current vehicle, then the run is armed. */
  start(id: string): Promise<void>;
  /**
   * The road length of a race's course on this map, m (`courseLength` of the `./user-data` entry: the road routes from
   * the start through every gate to the finish, all laps, detours at their full length), once the road graph is loaded;
   * undefined when a leg has no road route or the map has no roads; rejects when the map's road graph could not be
   * loaded (try again later). A host measures the courses `sameLayout` compares in one go, on the same graph.
   * The engine always sets it; it is optional so that a host's own test doubles of `PluginRaces` stay valid.
   */
  courseLength?(race: RaceDoc): Promise<number | undefined>;
  /** Draws the races list again (a plugin's tab races or boards changed). Optional for the same reason as `courseLength`. */
  refreshList?(): void;
}

/** What a plugin can do with 3D objects of its own (`PluginContext.objects`). */
export interface PluginObjects {
  /** Whether this map can show them: only one in Swiss coordinates can. Known from `worldReady` on. */
  readonly available: boolean;
  /**
   * Shows these objects, in place of those that this plugin gave before. They are always previews: they stop nobody, the
   * screen says so, and they are gone during a race. Each is checked like an extra object of the host; one that is not
   * good is left out with a note in the console. One with the same id and hash keeps its model. Works from `setup` on.
   * One with `insteadOf` stands for the extra object of the host with that id, which is gone while this one is drawn.
   */
  show(objects: readonly PluginObject[]): void;
  /**
   * The ground under a point of the window (CSS pixels), else in front of the player, for an object that reaches `reach` m
   * around its middle: never so near that the player would stand in it. Its front looks at the player. Undefined while
   * there is no ground.
   */
  ground(at?: { x: number; y: number }, reach?: number): ExtraObject['place'] | undefined;
  /**
   * The height of the ground of the map at a place (LN02, m), for the `height` of an object with a garage, which needs one.
   * Undefined where the map has no ground, or none is loaded. The engine always sets it; optional as `buildingsUnder`.
   */
  heightAt?(at: ExtraObject['place']['at']): number | undefined;
  /**
   * Lets the player move and turn an object that is shown, with the tool that places the house; what covers the view
   * closes first, and the player goes there when it is far away. `save` is called when the player saves; when it rejects
   * the tool stays open and says why. Resolves when the tool was closed; false when it did not open (a race, for example).
   */
  move(id: string, save: (place: ExtraObject['place']) => Promise<void>): Promise<boolean>;
  /**
   * The plain buildings of the map that an object stands on where it is now: those that `hidesBuildings` hides, whether it
   * has that or not. Undefined: not known now, because the object is not drawn (its model loads or cannot be shown, a
   * race) or the buildings there are not loaded or cannot be read; ask again later. The engine always sets it; it is optional so that a
   * host's own test doubles stay valid.
   */
  buildingsUnder?(id: string): BuildingUnder[] | undefined;
}

/** Where `PluginContext.teleport` goes. */
export interface TeleportTarget {
  /** LV95 metres, as in `position`. */
  e: number;
  n: number;
  /** Where the player looks, degrees clockwise from north; undefined: as before. A vehicle that is put on a road looks along it. */
  heading?: number;
  /** The name of the place, for the notes, the screen of the jump and the event `teleported`. */
  label?: string;
  /**
   * The way goes to one object: `e`, `n` and `heading` are those of its `place`. Who walks or flies arrives on the
   * ground beside it, looking at it, or in the air when there is no room. `height`: that of its `place`, if it has one.
   */
  object?: { size: ObjectSize; height?: number };
}

/** What `setup` gets. */
export interface PluginContext<Handle = unknown> {
  /** The game's handle (`ready`, `dispose`, `debug`). */
  readonly game: Handle;
  /** The game's container element. */
  readonly container: HTMLElement;
  /** Subscribes to an event; returns the unsubscribe (all are removed when the game is disposed). */
  on<K extends GameEventName>(name: K, fn: Listener<K>): () => void;
  /** Mounts content into a slot; returns its removal (all are removed when the game is disposed). */
  slot<S extends SlotName>(name: S, spec: SlotSpecs[S]): () => void;
  /** The user store the game was started with, if any. */
  readonly userStore: UserStore | undefined;
  /** Races: shared races and going to a start (answers that there are none when the game has no user store). */
  readonly races: PluginRaces;
  /**
   * Registers a hook that is asked before every counted run is put on the start line (the start panel's action, the
   * races list's Start, a flag): the run waits for it. For loading what the course needs first. Hooks run one after
   * the other; one that throws is logged and the run goes on. Returns the removal (done when the game is disposed).
   */
  beforeRun(hook: BeforeRunHook): () => void;
  readonly settings: PluginSettings;
  /** 3D objects of the plugin's own. The engine always sets it; it is optional so that a host's own test doubles of `PluginContext` stay valid. */
  readonly objects?: PluginObjects;
  /** Shows a note at the top of the screen (the engine's own notes), and for a few seconds on the large map while it is open. */
  note(text: string): void;
  /**
   * Opens the `menu.pages` entry with this `id` (for a link in a hint); the map and an open list of times close first.
   * False when there is no such page. The page opens behind a `beforeStart` screen and the loading screen: call it once
   * the game shows (on `worldReady`, for example). The engine always sets it; it is optional so that a host's own test
   * doubles of `PluginContext` stay valid.
   */
  openMenuPage?(id: string): boolean;
  /** Where the player is, LV95 metres; undefined while there is no map. Optional for the same reason as `openMenuPage`. */
  position?(): { e: number; n: number } | undefined;
  /** What the player does now; undefined before `worldReady`. Of two people at the screen: the first one. Optional for the same reason as `openMenuPage`. */
  playing?(): PlayingMode | undefined;
  /** Opens the map on an area (LV95 metres); the settings or a menu page close first. False without a map. Optional for the same reason as `openMenuPage`. */
  showOnMap?(area: { minE: number; minN: number; maxE: number; maxN: number }): boolean;
  /**
   * Takes the player to a place, as the teleport of the map does: what covers the view closes, a race ends, and the
   * screen for jumps shows while the place loads. True when the player is there and the screen is gone; false when it
   * did not happen: no map there, the world still loads (before `worldReady`), a benchmark runs, the house or an object
   * is being placed, or another teleport came in between. Optional for the same reason as `openMenuPage`.
   */
  teleport?(to: TeleportTarget): Promise<boolean>;
  /** Opens a picture that was saved in the pause, as `GameHandle.openPicture` does. Optional for the same reason as `openMenuPage`. */
  openPicture?(picture: Blob | PictureRecipe): Promise<OpenPictureResult>;
  /**
   * Holds the game's input while the plugin's own screen is over the game, as `GameHandle.holdInput` does: works from
   * `setup` on, also before `startGame` has resolved. Returns the release; a hold is also released when the game is
   * disposed or the plugin is left out. Optional for the same reason as `openMenuPage`.
   */
  holdInput?(): () => void;
  /** The language of the game's texts (fixed for the game's life: a change on the settings page reloads the page). */
  readonly locale: Locale;
  /** Aborted when the game is disposed (for the plugin's own listeners and requests). */
  readonly signal: AbortSignal;
}

export interface GamePlugin<Handle = unknown> {
  /** For log messages. */
  name: string;
  /** Called once, before the game loads; may return (or resolve to) a dispose function. */
  setup(ctx: PluginContext<Handle>): void | (() => void) | Promise<void | (() => void)>;
}

/** The base of each plugin's context (the host adds the per-plugin `on`, `slot`, `beforeRun` and `objects.show`). */
export type ContextBase<Handle> = Omit<PluginContext<Handle>, 'on' | 'slot' | 'beforeRun' | 'objects'> & {
  /** `show` is told whose objects they are. */
  readonly objects?: Omit<PluginObjects, 'show'> & { show(objects: readonly PluginObject[], owner: object): void };
};

const defaultLog = (message: string, err: unknown): void => console.error(`[plugins] ${message}`, err);

/** Runs the plugins' `setup` and `dispose` with the error policy (see the module comment). */
export class PluginHost<Handle = unknown> {
  readonly events: EventBus;
  readonly slots = new SlotRegistry();
  private readonly runHooks = new Set<BeforeRunHook>();
  private readonly log: (message: string, err: unknown) => void;
  /** The set-up plugins, in setup order, each with what it registered. */
  private readonly active: { plugin: GamePlugin<Handle>; undo: (() => void)[]; dispose: (() => void) | undefined }[] = [];
  private disposed = false;

  constructor(log: (message: string, err: unknown) => void = defaultLog) {
    this.log = log;
    this.events = new EventBus(log);
  }

  /** Sets the plugins up one after the other (in the given order), each with its own context. */
  async setup(plugins: readonly GamePlugin<Handle>[], base: ContextBase<Handle>): Promise<void> {
    for (const plugin of plugins) {
      if (this.disposed) return;
      const undo: (() => void)[] = [];
      /** False once the plugin is left out or disposed: what it registers later (a late callback) is refused. */
      let live = true;
      let shows = false;
      const refused = (what: string): (() => void) => {
        this.log(`plugin "${plugin.name}" registered ${what} after it was left out or disposed; ignored`, undefined);
        return () => undefined;
      };
      undo.push(() => (live = false));
      const hold = base.holdInput;
      const { objects, ...rest } = base;
      const ctx: PluginContext<Handle> = {
        ...rest,
        ...(objects
          ? {
              objects: {
                get available() {
                  return objects.available;
                },
                ground: (at, reach) => objects.ground(at, reach),
                heightAt: (at) => objects.heightAt?.(at),
                move: async (id, save) => live && objects.move(id, save),
                buildingsUnder: (id) => objects.buildingsUnder?.(id),
                show: (list) => {
                  if (!live) return void refused('objects');
                  if (!shows) undo.push(() => objects.show([], plugin));
                  shows = true;
                  objects.show(list, plugin);
                },
              },
            }
          : {}),
        ...(hold
          ? {
              holdInput: () => {
                if (!live) return refused('an input hold');
                const off = hold();
                undo.push(off);
                return off;
              },
            }
          : {}),
        on: (name, fn) => {
          if (!live) return refused(`a "${name}" listener`);
          const off = this.events.on(name, fn);
          undo.push(off);
          return off;
        },
        slot: (name, spec) => {
          if (!live) return refused(`a "${name}" slot entry`);
          const off = this.slots.add(name, spec);
          undo.push(off);
          return off;
        },
        beforeRun: (hook) => {
          if (!live) return refused('a beforeRun hook');
          this.runHooks.add(hook);
          const off = () => void this.runHooks.delete(hook);
          undo.push(off);
          return off;
        },
      };
      try {
        const result = await plugin.setup(ctx);
        const dispose = typeof result === 'function' ? result : undefined;
        if (this.disposed) {
          // the game was disposed while this setup ran: undo it at once
          if (dispose) this.call(`dispose of plugin "${plugin.name}"`, dispose);
          for (const off of undo.reverse()) off();
          return;
        }
        this.active.push({ plugin, undo, dispose });
      } catch (err) {
        this.log(`plugin "${plugin.name}" failed to set up and is left out`, err);
        for (const off of undo.reverse()) off();
      }
    }
  }

  /** Runs every `beforeStart` entry, all at once, and resolves when each has resolved or failed. */
  async beforeStart(mount: (entry: SlotSpecs['beforeStart']) => { element: HTMLElement; remove(): void }): Promise<void> {
    await Promise.all(
      this.slots.get('beforeStart').map(async (entry) => {
        const { element, remove } = mount(entry);
        try {
          await entry.run(element);
        } catch (err) {
          this.log('a beforeStart entry failed; the game starts anyway', err);
        } finally {
          remove();
        }
      }),
    );
  }

  /** Asks the `beforeRun` hooks one after the other; false as soon as one says no (a hook that throws is logged and counts as yes). */
  async beforeRun(e: BeforeRunEvent): Promise<boolean> {
    for (const hook of [...this.runHooks]) {
      try {
        if ((await hook(structuredClone(e))) === false) return false;
      } catch (err) {
        this.log('a beforeRun hook failed; the run goes on', err);
      }
    }
    return true;
  }

  /** Calls a plugin callback with the error policy; returns its result, or undefined when it threw. */
  call<T>(what: string, fn: () => T): T | undefined {
    try {
      return fn();
    } catch (err) {
      this.log(`${what} failed`, err);
      return undefined;
    }
  }

  /** Disposes the plugins in reverse setup order, then removes what each registered. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const p of this.active.reverse()) {
      if (p.dispose) this.call(`dispose of plugin "${p.plugin.name}"`, p.dispose);
      for (const off of p.undo.reverse()) off();
    }
    this.active.length = 0;
    this.events.clear();
  }

  /** The names of the set-up plugins (tests). */
  get names(): string[] {
    return this.active.map((p) => p.plugin.name);
  }
}
