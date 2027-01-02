/**
 * User-made races in the viewer: the list of races from the user store,
 * playing one (start markers, the prompt at a start, the run with its gates,
 * best times and the ghost car), the ramps (ground and boost for the car),
 * and the editing session that the map's designer (race-map.ts) and the 3D
 * designer (race-design.ts) share. The 3D objects are in race-scene.ts, the
 * rules in race-model.ts.
 *
 * Playing: every race start has an icon on the road with the name over it
 * (race-scene.ts). Within `PROMPT_REACH` of a start, in a vehicle, on foot or
 * flying, the start panel (race-prompt.ts) names the race and offers its
 * action: start (Enter, or the pad's Y there, or a click) puts the vehicle on
 * the start line, stopped, facing the way to go (getting in first when on
 * foot); the clock starts when it first moves. When the race cannot start as
 * it is, the panel says why and offers the remedy (close the editor, save
 * the draft, edit it). Leaving the vehicle or the abort action ends the run;
 * restarting puts it back on the start line.
 */
import type { Object3D } from 'three';
import type { Driving } from './drive.ts';
import type { GuideTarget } from './drive-hud.ts';
import { RaceChoice } from './race-choice.ts';
import { approachPose, rampApproach, rampLeg, type ApproachDeps } from './race-approach.ts';
import { courseLength, drawnLength, timesRestart } from './race-course.ts';
import { looseShare, MUCH_LOOSE } from './race-ground.ts';
import { estimateRace, isDetour, type EstimateVehicle, type LegLine, type RaceEstimate } from './race-time.ts';
import type { RaceAbortReason } from './plugins.ts';
import { PROMPT_HEIGHT, PROMPT_REACH, RacePromptPanel, startPrompt, type Prompt, type PromptActionId } from './race-prompt.ts';
import { GhostPlayer, makeGhost, decodeGhost, checkGhost, ghostId, ghostVehicle, type GhostDoc } from './ghost.ts';
import { autoRaceName, isPlaceholderName, uniqueName } from './race-naming.ts';
import { problemText, problemWords, RaceEditor, sameSelection, type Selection } from './race-editor.ts';

export { problemText };
import { addResult, checkRace, formatRaceTime, frameShift, gateWidth, inFrame, isSlug, newRace, RaceRun, runGateLook, runGates, stampDiffers, classResults, fastestBest, FIRST_PLAYER, mergePlayerResults, playerResults, type BestRun, type PackageStamp, type Pose, type RaceClass, type RaceDoc, type PlayerResults, type ResultDoc } from './race-model.ts';
import { RaceFiles } from './race-files.ts';
import type { PlacedCourse } from './race-places-at.ts';
import { digestCourse, digestProblem, raceFacts, type RaceDigest } from './race-summary.ts';
import type { Leg, RoadLevel } from './gate-level.ts';
import { RaceScene, type GateState, type SceneGate } from './race-scene.ts';
import { boostLabel } from './race-map.ts';
import { compareBuilds, mapBuild, readRaceBuilds, type RaceBuild, type RunBuild } from './race-build.ts';
import type { ObstacleMode } from './obstacles.ts';
import { classLabel, RaceAttempt, runStart, type AttemptHost, type RunNotice, type RunStart, type StartOptions } from './race-attempt.ts';
import { RACE_CLASSES } from './race-rows.ts';
import { RampRide } from './ramp-ride.ts';
import type { SplitTimes } from './split-times.ts';
import type { UserStore } from './user-store.ts';
import { RACE_LIMITS, type VehicleKind } from './car-specs.ts';
import type { RoadLinesFile, RoadSurface } from '../../tools/map/types.ts';
import type { CompositeWorld } from './world.ts';
import { activeLocale, t, type EngineKey } from './locale.ts';

export interface RacesHost {
  store: UserStore;
  /** The element the race start panel is added to (the game's container). */
  parent: HTMLElement;
  stamp: PackageStamp;
  /** The race builds of the map as it is loaded now (its manifest's `raceBuild`; blocks can join later). */
  raceBuilds?(): readonly RaceBuild[] | undefined;
  /** Whether the street objects near (x, z) are loaded as that build has them. */
  objectsKnown?(x: number, z: number): boolean;
  /** Whether the rails that keep obstacles away near (x, z) are loaded. */
  railsKnown?(x: number, z: number): boolean;
  scene: Object3D;
  world: CompositeWorld;
  adopt(root: Object3D): void;
  keepBright(root: Object3D): void;
  /** The road surface or terrain height at (x, z), undefined where not loaded; with `level` for something that stands on that road. */
  groundAt(x: number, z: number, level?: RoadLevel): number | undefined;
  /** The road that a gate, a start or a ramp stands on (gate-level.ts). */
  levelAt?(pose: Pose & { width?: number }, leg?: Leg): RoadLevel | undefined;
  /** Gets into the car if one is not in it yet; the driving mode, or why there is none. */
  enterCar(): Promise<Driving | string>;
  /** Out of the car (aborting a run is done before). */
  leaveCar(): void;
  /** The driving mode if it has been made. */
  driving(): Driving | undefined;
  /** Whether driving is possible here at all (a world with roads). */
  canDrive(): boolean;
  /** Whether several people drive on a split screen: they start a race together (`startTogether`). */
  split?(): boolean;
  /** Where the times of races on a split screen are kept (split-times.ts): not in the store. */
  splitTimes?: Pick<SplitTimes, 'has' | 'add' | 'drop'>;
  /** Starts a race for everybody on the split screen (split-race.ts); false when it does not start. */
  startTogether?(race: RaceDoc): Promise<boolean>;
  /** Where the other people on the split screen are. */
  others?(): readonly { x: number; y: number; z: number }[];
  player(): { x: number; y: number; z: number; yaw: number; driving: boolean; flying?: boolean };
  /** The vehicle in use, or the one chosen to get into. */
  vehicle(): VehicleKind;
  note(text: string): void;
  /** The town at (x, z) (the address layer's locality), '' when none: a new race is named after it. */
  locality?(x: number, z: number): Promise<string>;
  /** How to trigger an action, for prompts ("Y / Enter"). */
  hint(id: 'race-start' | 'drive' | 'race-abort' | 'drive-run' | 'design'): string;
  /** The start panel's key cap and pad button ('' when unbound). */
  startKeys(): { key: string; pad: string; driver?: string };
  /** The start panel's "Edit on the map": opens the map designer on the race. */
  editOnMap?(id: string): void;
  /** A knock on the gamepad of who drives `d`. */
  rumble(strong: number, weak: number, ms: number, d: Driving): void;
  /** The ghost car setting. */
  ghostOn(): boolean;
  /** The current driver (players.ts): their results count; undefined: `FIRST_PLAYER`, and the start panel names no driver. */
  driver?(): { id: string; name: string; colour: string };
  /** Opens the list of players (the driver in the start panel was clicked). */
  openPlayers?(): void;
  /** Race starts show (the setting); false: only those of the race that the player chose (race-choice.ts), of `raceTo` and of the race in the editor. */
  startsShown?(): boolean;
  /** The race whose start is the destination on the map. */
  raceTo?(): string | undefined;
  /** How near a race start must be to show in the world and on the minimap, m; undefined: everywhere. */
  startsReach?(): number | undefined;
  /** The trees stand now (drawn: the game look with trees on; their trunks stop the vehicle in races). */
  trees(): boolean;
  /** The "Realistic races" setting: the class of the next run. */
  realistic(): boolean;
  /** The street's objects can stand (the game look): without them there is no realistic race. */
  obstaclesStand(): boolean;
  /** The race rules (`Races.obstacleMode`, `raceRules`) began, changed or ended: called at once, before the vehicle is placed on the line. */
  rulesChanged?(): void;
  /** Places the street's obstacles around (x, z) now: the vehicle is about to be put there, the camera follows later. */
  placeObstacles?(x: number, z: number): void;
  /** The road route from `a` to `b` (when the road graph is loaded), for the start of a test drive "from here". */
  route?: ApproachDeps['route'];
  /** The graph that `route` finds its way in now; another one when the world grows, undefined until it is loaded, which the first call starts. */
  roadGraph?(): object | undefined;
  /** The files of road lines at (x, z), also far from the player (world-package.ts `roadLinesAt`): what the course leads over; undefined outside the map. */
  roadLinesAt?(x: number, z: number): Promise<readonly RoadLinesFile[] | undefined>;
  /** What is hard at (x, z) beside the roads, a square or a car park, also far from the player (world-package.ts `hardGroundFileAt`). */
  hardGroundAt?(x: number, z: number): Promise<RoadSurface | undefined>;
  /** A run began, finished or ended without a finish (the game turns these into the plugin events). */
  onRun?(e: RunNotice): void;
  /** Extra content at the bottom of the start panel of race `id` (plugins' `race.startPanel`). */
  promptExtra?(id: string): Node[];
  /** Opens the "All times" dialog of race `id` (the start panel's icon). */
  openBoard?(id: string): void;
  /**
   * Asked before a counted run (not a test drive, not a restart) is put on the line, once the player is in the vehicle's
   * reach of the start; false: the run is not made (the host says why). Plugins' `beforeRun`.
   */
  beforeRun?(race: RaceDoc, how: RunStart, vehicle: VehicleKind, together: boolean): Promise<boolean>;
}

/** How close to a start the player must be for the start panel, m (race-prompt.ts). */
export const START_REACH = PROMPT_REACH;
/** Seconds after the last edit before a draft is saved. */
const DRAFT_DELAY = 3;

/** A race as a row of the list (`Races.list`); what a store answers is race-summary.ts `RaceDigest`. */
export interface RaceSummary {
  id: string;
  name: string;
  kind: RaceDoc['kind'];
  laps: number;
  gates: number;
  ramps: number;
  start?: { x: number; z: number; yaw: number };
  /** The start can be used now (Start in the list): the action the start panel offers in a vehicle, unless it is to edit. */
  startable: boolean;
  /** Best times with the car, with the motorbike and with the go-kart, s, in the class a run would have now (`trees`, `realistic`). */
  best?: number;
  bikeBest?: number;
  kartBest?: number;
  trees: boolean;
  realistic: boolean;
  problem: string;
  /** Has a draft newer than the saved race (closed without saving). */
  unsaved: boolean;
  /** Made on another package or other data ('' when not). */
  mismatch: string;
  /** Another player's race a plugin added (`Races.addShared`): it can be driven, never edited, renamed or deleted. */
  shared: boolean;
}

export class Races {
  readonly scene: RaceScene;
  private readonly host: RacesHost;
  /** The races, and what of them is here (race-files.ts); the maps and sets below are its own. */
  private readonly files: RaceFiles;
  private readonly digests: RaceFiles['digests'];
  private readonly docs: RaceFiles['docs'];
  private readonly results: RaceFiles['results'];
  private readonly drafts: RaceFiles['drafts'];
  private readonly sharedIds: RaceFiles['sharedIds'];
  private readonly resultIds: RaceFiles['resultIds'];
  private readonly ghostIds: RaceFiles['ghostIds'];
  private readonly draftIds: RaceFiles['draftIds'];
  /** The map's race builds as they were given (`of`), the usable ones of them, and `mapBuild`. */
  private builds: { of: unknown; list: readonly RaceBuild[]; map: RunBuild } | undefined;
  /** A run is being placed on the line (its race rules apply already). */
  private arming: 'arcade' | 'realistic' | undefined;
  /** The vehicles that are being put on the line: all of them leave where they are now. */
  private placing: readonly Driving[] = [];
  /** A run waits for the host's `beforeRun` (a second start is refused meanwhile). */
  private holding = false;
  /** `obstacleMode` as last told to the host. */
  private rulesTold: ObstacleMode = 'free';
  /** The race whose start the player is at (for the start panel and the start action), and what the panel offers. */
  private atStartId: string | undefined;
  private atPrompt: Prompt | undefined;
  /** The start that each person is at, in the order of the seats. */
  private starts: (string | undefined)[] = [];
  /** The race that the player chose, and which starts the scene has while the setting hides the others (`startsNow`). */
  private readonly choice = new RaceChoice();
  private startsTold = '';
  /** Race estimates, by race, version and top speed (`final`: every leg was routed or found a detour, else tried again later; `routed`: no leg is a straight line). */
  private estimates = new Map<string, { estimate: RaceEstimate | undefined; final: boolean; routed: boolean; at: number }>();
  /** Road routes from gate to gate (`found` false: no route yet, tried again later; a detour has no line). */
  private legs = new Map<string, { line: LegLine; found: boolean; at: number }>();
  /** The share of a race's course over gravel or grass, by race and version (race-ground.ts), 0 until it is read; for one road graph. */
  private loose = new Map<string, number>();
  private looseGraph: object | undefined;
  /** When the estimates not yet final were last tried again. */
  private estimatesRetried = 0;
  /** The runs under way: none, that of one player, or those of everybody on the split screen in the order of their seats. */
  private running: readonly RaceAttempt[] = [];
  /** What a run needs of the races. */
  private readonly attempts: AttemptHost;
  /** Each person's vehicles, and their way over the ramps. */
  private readonly rides = new Map<Driving, RampRide>();
  /** The race being edited (both designers). */
  editor: RaceEditor | undefined;
  /** The 3D designer is on. */
  design3d = false;
  private readonly listeners = new Set<() => void>();
  private sceneDirty = true;
  private lastEdit = 0;
  private draftSaved = true;
  private loaded: Promise<void> | undefined;
  private readonly panel: RacePromptPanel;
  private now = 0;
  /** The finishes being written, one after the other. */
  private writes: Promise<void> = Promise.resolve();
  /** Measured boosts (tests): speed before and the target, km/h. */
  lastBoost: { from: number; target: number; ramp: number } | undefined;

  constructor(host: RacesHost) {
    this.host = host;
    this.files = new RaceFiles(host.store, host.stamp);
    ({ digests: this.digests, docs: this.docs, results: this.results, drafts: this.drafts, sharedIds: this.sharedIds, resultIds: this.resultIds, ghostIds: this.ghostIds, draftIds: this.draftIds } = this.files);
    this.scene = new RaceScene({ groundAt: host.groundAt, ...(host.levelAt ? { levelAt: host.levelAt } : {}), world: host.world, adopt: host.adopt, keepBright: host.keepBright });
    host.scene.add(this.scene.root);
    this.attempts = {
      stamp: host.stamp,
      now: () => this.now,
      builds: () => this.raceBuilds()?.list ?? [],
      ...(host.objectsKnown ? { objectsKnown: (x, z) => host.objectsKnown!(x, z) } : {}),
      ...(host.railsKnown ? { railsKnown: (x, z) => host.railsKnown!(x, z) } : {}),
      trees: () => host.trees(),
      obstaclesStand: () => host.obstaclesStand(),
      rumble: (strong, weak, ms, d) => host.rumble(strong, weak, ms, d),
      best: (a) => this.bestOf(a),
      started: (a) => void (a.together || host.onRun?.({ type: 'go', ...a.begin() })),
      // (a host can end the run when it hears of the start or of a gate: then no gate comes after its end)
      passed: (a, gate, time) => void (a.together || !this.running.includes(a) || host.onRun?.({ type: 'gate', gate, gates: a.run.gates.length, time, ...a.begin() })),
      gates: () => {
        this.sceneDirty = false;
        this.styleGates();
      },
      finished: (a, time) => this.finish(a, time),
      rules: () => this.syncRules(),
      classChanged: (a) => {
        this.emit();
        if (host.ghostOn()) void this.loadGhost(a);
      },
    };
    this.panel = new RacePromptPanel();
    this.panel.onAction = (id) => void this.act(id);
    this.panel.onDriver = () => host.openPlayers?.();
    host.parent.appendChild(this.panel.root);
  }

  /** Calls `fn` when the list, a result or the edited race changes (the panels redraw); returns the unsubscribe. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** The current driver's id. */
  private driverId(): string {
    return this.host.driver?.().id ?? FIRST_PLAYER;
  }

  /** A player's results of race `id` (the current driver's without `player`). */
  private mine(id: string, player = this.driverId()): PlayerResults | undefined {
    return playerResults(this.results.get(id), player);
  }

  /** The driver changed (players.ts): the list, the start panel and the HUD show their times. */
  driverChanged(): void {
    this.panel.refresh();
    this.emit();
  }

  // ---------------------------------------------------------------- the list

  /** Loads the races from the store (once; again with `force`): their digests; the documents and best times follow when they are needed (`want`, `whole`). */
  load(force = false): Promise<void> {
    if (this.loaded && !force) return this.loaded;
    this.loaded = (async () => {
      await this.files.load();
      this.refreshScene();
      this.emit();
    })().catch((err: unknown) => {
      console.error('[races] could not load the races', err);
      this.host.note(t('races.note.loadFailed', { error: err instanceof Error ? err.message : String(err) }));
    });
    return this.loaded;
  }

  /** These races are on screen: what is not here yet of their documents and results is read, and the panels are told when it is. Cheap when all is here. */
  want(ids: readonly string[]): void {
    void this.arrival(this.files.fetch(ids));
  }

  /** Race `id` whole, read first when it is not here yet, its results too; undefined when there is none (any more) or it cannot be read (then a note says why). */
  async whole(id: string): Promise<RaceDoc | undefined> {
    await this.arrival(this.files.fetch([id], true));
    const r = this.docs.get(id);
    const error = this.files.failure(id);
    if (!r && error !== undefined) this.host.note(t('races.note.loadFailed', { error: error instanceof Error ? error.message : String(error) }));
    return r;
  }

  private async arrival(reading: Promise<boolean> | undefined): Promise<void> {
    if (!reading) return;
    // another race than its digest said: its start flag changes too
    if (await reading) this.refreshScene();
    this.emit();
  }

  /** The races (the one being edited as it is now), by name. */
  list(): RaceSummary[] {
    const { trees, realistic } = this.classNow('car');
    const bests = (doc: PlayerResults | undefined) => {
      const car = classResults(doc, this.classNow('car'))?.best;
      const bike = classResults(doc, this.classNow('bike'))?.best;
      const kart = classResults(doc, this.classNow('kart'))?.best;
      return { ...(car ? { best: car.time } : {}), ...(bike ? { bikeBest: bike.time } : {}), ...(kart ? { kartBest: kart.time } : {}) };
    };
    return [...this.digests.values()]
      .map((saved) => ({ saved, r: this.facts(saved.id)! }))
      .map(({ saved, r }) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        laps: r.laps,
        gates: r.gates,
        ramps: r.ramps,
        ...(r.start ? { start: r.start } : {}),
        startable: !!r.start && ['start', 'close-editor-start', 'save-start'].includes(this.promptFor(r.id, 'drive')?.action?.id ?? ''),
        ...bests(this.mine(r.id)),
        trees,
        realistic,
        problem: problemWords(digestProblem(r)),
        unsaved: this.drafts.has(r.id) && this.editor?.race.id !== r.id,
        mismatch: mismatchText(stampDiffers(saved.package, this.host.stamp)),
        shared: this.sharedIds.has(r.id),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The saved race, once its document is here (`want`, `whole`). */
  race(id: string): RaceDoc | undefined {
    return this.docs.get(id);
  }

  /** The current driver's results of a race, once they are here like its document (best and last runs per class; race-rows.ts `raceRow`), undefined before their first finish. */
  resultsOf(id: string): Readonly<PlayerResults> | undefined {
    return this.mine(id);
  }

  /** The build of the map now, which the times of runs are compared with (race-build.ts); undefined on a map without race builds. */
  get mapBuild(): RunBuild | undefined {
    return this.raceBuilds()?.map;
  }

  private raceBuilds(): Races['builds'] {
    const now = this.host.raceBuilds?.();
    if (now !== this.builds?.of) this.builds = now && { of: now, list: readRaceBuilds(now), map: mapBuild(now) };
    return this.builds;
  }

  /** The results of a race of every local player (the local "All times"). */
  allResultsOf(id: string): Readonly<ResultDoc> | undefined {
    return this.results.get(id);
  }

  /**
   * Gives player `from`'s results of every race in the store to player `into` (race-model.ts `mergePlayerResults`).
   * Throws when a result file could not be read or written; the ones done before stay merged.
   */
  async mergePlayerResults(from: string, into: string): Promise<void> {
    await this.load();
    // a finish still being written would be missed by the list
    await this.writes;
    const s = this.host.store;
    for (const { id } of await s.list('results')) {
      const doc = this.results.get(id) ?? (await this.files.readResults(id));
      if (!doc || !Object.hasOwn(doc.players, from)) continue;
      const next = mergePlayerResults(doc, from, into);
      await s.put('results', id, next);
      // also when they are not here yet: the file may be being read as it was before
      if (this.digests.has(id)) this.results.set(id, next);
    }
    for (const a of this.running) if (!a.together && a.driver === from) a.driver = into;
    this.emit();
  }

  /** The race as it is now: the edited version, else a newer unsaved draft, else the saved one (once its document is here). */
  current(id: string): RaceDoc | undefined {
    if (this.editor?.race.id === id) return this.editor.race;
    return this.drafts.get(id) ?? this.docs.get(id);
  }

  /** What is known of the race as it is now (`current`) without its document. */
  private facts(id: string): RaceDigest | undefined {
    const r = this.editor?.race.id === id ? this.editor.race : this.drafts.get(id);
    return r ? raceFacts(r) : this.digests.get(id);
  }

  /** Where the race goes as it is now (`current`), also before its document is here; undefined while that is not known. */
  course(id: string): PlacedCourse | undefined {
    const digest = this.digests.get(id);
    return this.current(id) ?? (digest && digestCourse(digest));
  }

  /** Whether `id` is another player's race added with `addShared`. */
  isShared(id: string): boolean {
    return this.sharedIds.has(id);
  }

  /**
   * Makes another player's race playable here, read-only: it has a start flag, a start panel and a Start button like the
   * player's own, but it is not in the store, is never edited, renamed or deleted, and stays out of the "My races" list
   * (`list()` marks it `shared`). Its best times and ghosts are the player's own and are kept under the race's id, so the
   * caller gives the race an id that is a valid slug and cannot be one of the player's own races'. Adding it again with
   * the same id replaces it. Returns why it could not be added, or '' when it was.
   */
  async addShared(doc: RaceDoc): Promise<string> {
    await this.load();
    let race: RaceDoc;
    try {
      race = inFrame(checkRace(structuredClone(doc)), this.host.stamp);
    } catch (err) {
      return `not a race: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (!isSlug(race.id)) return 'its id is not valid';
    if (this.digests.has(race.id) && !this.sharedIds.has(race.id)) return 'one of your own races has the same id';
    let result: ResultDoc | undefined;
    try {
      result = this.resultIds.has(race.id) ? await this.files.readResults(race.id) : undefined;
    } catch (err) {
      console.warn(`[races] results of ${race.id}:`, err);
    }
    if (this.active?.race.id === race.id) this.abort('', 'race-changed');
    this.files.keep(race);
    this.sharedIds.add(race.id);
    if (result) this.results.set(race.id, result);
    this.refreshScene();
    this.emit();
    return '';
  }

  /** Takes a shared race away (its best times and ghosts stay in the store). */
  removeShared(id: string): void {
    if (!this.sharedIds.delete(id)) return;
    if (this.active?.race.id === id) this.abort('', 'race-changed');
    this.files.forget(id);
    this.results.delete(id);
    this.refreshScene();
    this.emit();
  }

  /** Says why a shared race cannot be changed; true when `id` is one. */
  private refuseShared(id: string, why: 'races.note.sharedRename' | 'races.note.sharedDelete' | 'races.note.sharedEdit'): boolean {
    if (!this.sharedIds.has(id)) return false;
    this.host.note(t(why));
    return true;
  }

  /** A new race (saved at once) and an editing session on it. */
  /** The names of the player's own races (not shared ones), unsaved ones as edited or in a draft too, but race `except`'s. */
  private names(except?: string): string[] {
    const own = (r: { id: string }) => r.id !== except && !this.sharedIds.has(r.id);
    return [...this.digests.values(), ...this.drafts.values(), ...(this.editor ? [this.editor.race] : [])].filter(own).map((r) => r.name);
  }

  /** Makes a race and opens it in the editor; without a name it is "New race" until its start names it (race-naming.ts). */
  async create(name = ''): Promise<RaceDoc | undefined> {
    const r = newRace(uniqueName(name.trim() || t('races.list.newRace'), this.names()), this.host.stamp);
    if (!(await this.safely('races.note.makeFailed', () => this.host.store.put('races', r.id, r)))) return undefined;
    this.files.keep(r);
    const e = await this.edit(r.id);
    if (e) e.autoName = !name.trim();
    return r;
  }

  /** While the edited race has no name of the player's: the town of its start (and of a sprint's finish) once placed. */
  private autoNameKey = '';
  private autoName(e: RaceEditor): void {
    const r = e.race;
    const locality = this.host.locality;
    if (!e.autoName || !r.start || !locality) return;
    const fin = r.kind === 'sprint' ? r.finish : undefined;
    const k = `${r.id}|${r.start.x},${r.start.z}|${fin ? `${fin.x},${fin.z}` : ''}`;
    if (k === this.autoNameKey) return;
    this.autoNameKey = k;
    void Promise.all([locality(r.start.x, r.start.z), fin ? locality(fin.x, fin.z) : Promise.resolve('')])
      .then(([a, b]) => {
        if (this.editor !== e || !e.autoName || this.autoNameKey !== k) return;
        const name = autoRaceName(a, b);
        if (name) e.setAutoName(uniqueName(name, this.names(r.id)));
        // no town yet (the addresses still loading): asked again at the next change
        else this.autoNameKey = '';
      })
      .catch(() => {
        if (this.autoNameKey === k) this.autoNameKey = '';
      });
  }

  /** Runs a store call; on failure says so (`what`: the note's key) and returns false. */
  private async safely(what: EngineKey, fn: () => Promise<unknown>): Promise<boolean> {
    try {
      await fn();
      return true;
    } catch (err) {
      console.error(`[races] ${what}`, err);
      this.host.note(t('races.note.failed', { what: t(what), error: err instanceof Error ? err.message : String(err) }));
      return false;
    }
  }

  async rename(id: string, name: string): Promise<void> {
    if (this.refuseShared(id, 'races.note.sharedRename')) return;
    const r = this.docs.get(id) ?? (await this.whole(id));
    const n = uniqueName(name, this.names(id));
    if (!r || !n) return;
    if (this.editor?.race.id === id) {
      // an edit like the others (undo, the draft, Save): the race's other unsaved changes are not saved with it
      this.editor.rename(n);
      return;
    }
    const next = { ...r, name: n.slice(0, 80), updated: new Date().toISOString() };
    if (!(await this.safely('races.note.renameFailed', () => this.host.store.put('races', id, next)))) return;
    this.files.keep(next);
    this.emit();
  }

  async duplicate(id: string): Promise<RaceDoc | undefined> {
    const r = await this.whole(id);
    if (!r) return undefined;
    const copy = newRace(uniqueName(t('races.list.copyName', { name: r.name }), this.names()), this.host.stamp);
    const next: RaceDoc = { ...structuredClone(r), id: copy.id, name: copy.name, created: copy.created, updated: copy.updated };
    if (!(await this.safely('races.note.copyFailed', () => this.host.store.put('races', next.id, next)))) return undefined;
    this.files.keep(next);
    this.emit();
    return next;
  }

  /** The store has no trash: `remove` deletes a race for good. */
  get deletesForGood(): boolean {
    return !!this.host.store.deletesForGood;
  }

  /** Moves the race (with its draft, best times and ghost) into the store's trash. */
  async remove(id: string): Promise<void> {
    if (this.refuseShared(id, 'races.note.sharedDelete')) return;
    if (this.active?.race.id === id) this.abort(t('races.run.deleted'), 'race-changed');
    if (this.editor?.race.id === id) this.closeEditor(true);
    const s = this.host.store;
    if (!(await this.safely('races.note.deleteFailed', () => s.remove('races', id)))) return;
    if (this.draftIds.delete(id)) await s.remove('drafts', id).catch(() => undefined);
    await this.dropTimes(id).catch((err) => console.warn(`[races] results of ${id} not removed:`, err));
    this.files.forget(id);
    this.refreshScene();
    this.emit();
  }

  /**
   * Moves race `id`'s best times and ghosts into the store's trash. Throws when the best times could not be removed
   * (they stay, in memory too); a ghost that cannot be removed is only logged.
   */
  private async dropTimes(id: string): Promise<void> {
    const s = this.host.store;
    // a run still being saved would write its time and ghost after this
    await this.writes;
    this.host.splitTimes?.drop(id);
    if (this.results.has(id) || this.resultIds.has(id)) await s.remove('results', id);
    this.results.delete(id);
    this.resultIds.delete(id);
    for (const c of RACE_CLASSES) {
      const g = ghostId(id, c);
      if (this.ghostIds.delete(g)) await s.remove('ghosts', g).catch(() => undefined);
    }
  }

  /**
   * Called when race `after` is saved over `before`: when the course no longer races like it (race-course.ts
   * `timesRestart`: another kind or number of laps, other ramps, the start or the finish moved or turned, the road
   * length changed beyond the tolerance), the player's best times and ghosts of the race start again, as a host's
   * leaderboard does. True when they were reset.
   */
  private async resetTimesIfOtherCourse(before: RaceDoc | undefined, after: RaceDoc): Promise<boolean> {
    const id = after.id;
    // a run of the old course still being saved counts as one of its times
    await this.writes;
    if (!before || (!this.results.has(id) && !this.resultIds.has(id) && !this.host.splitTimes?.has(id))) return false;
    if (!timesRestart(before, after, (r) => this.courseLength(r))) return false;
    // a run of the old course (finished and waiting for a restart, too) would record its time on the new one
    // (a test drive records none and goes on)
    if (this.active?.counts && this.active.race.id === id) this.abort(t('races.run.courseChanged'), 'race-changed');
    await this.dropTimes(id);
    return true;
  }

  /** The note after a save: the times started again when the course changed (`resetTimesIfOtherCourse`). */
  private async noteSaved(before: RaceDoc | undefined, doc: RaceDoc): Promise<void> {
    try {
      const reset = await this.resetTimesIfOtherCourse(before, doc);
      this.host.note(t(reset ? 'races.note.savedTimesReset' : 'races.note.saved', { name: doc.name }));
    } catch (err) {
      this.host.note(t('races.note.timesNotReset', { name: doc.name, error: err instanceof Error ? err.message : String(err) }));
    }
  }

  // ---------------------------------------------------------------- which starts show

  /** The player chose race `id` on the map (or it was open in the editor): its start shows also while the setting hides the starts, until the choice ends (race-choice.ts). */
  choose(id: string | undefined): void {
    this.choice.choose(id);
  }

  /** Whether race `id` has its start in the world and on the minimap, and its start panel. */
  private startShown(id: string): boolean {
    return this.host.startsShown?.() !== false || id === this.choice.id || id === this.host.raceTo?.() || id === this.editor?.race.id;
  }

  /** Which starts show, to see when that changes. */
  private startsNow(): string {
    return this.host.startsShown?.() === false ? JSON.stringify([this.choice.id, this.host.raceTo?.()]) : '';
  }

  // ---------------------------------------------------------------- editing

  /** Opens an editing session on a race (a newer unsaved draft is taken up). */
  async edit(id: string): Promise<RaceEditor | undefined> {
    if (this.refuseShared(id, 'races.note.sharedEdit')) return undefined;
    const saved = this.docs.get(id) ?? (await this.whole(id));
    if (!saved) return undefined;
    if (this.editor?.race.id === id) return this.editor;
    if (this.editor) this.closeEditor();
    let doc = saved;
    try {
      const stored = this.drafts.has(id) || !this.draftIds.has(id) ? undefined : await this.host.store.get<RaceDoc>('drafts', id);
      const draft = this.drafts.get(id) ?? (stored && inFrame(stored, this.host.stamp));
      if (draft && Date.parse(draft.updated) > Date.parse(saved.updated)) {
        doc = draft;
        this.host.note(t('races.note.draftTaken', { name: saved.name, date: localDate(draft.updated) }));
      }
    } catch {
      // no draft
    }
    this.drafts.delete(id);
    const e = new RaceEditor(doc);
    if (doc !== saved) e.dirty = true;
    // the placeholder in the active language or English (a race started in another language keeps its name until renamed)
    e.autoName = isPlaceholderName(doc.name, t('races.list.newRace'), 'New race');
    e.onChange = () => {
      this.autoName(e);
      this.sceneDirty = true;
      this.lastEdit = this.now;
      if (e.dirty) this.draftSaved = false;
      this.emit();
    };
    this.editor = e;
    this.draftSaved = true;
    this.sceneDirty = true;
    this.emit();
    return e;
  }

  /** Ends the editing session (unsaved changes stay in the draft). */
  closeEditor(discard = false, quiet = false): void {
    const e = this.editor;
    if (!e) return;
    if (!discard && e.dirty) {
      void this.saveDraft();
      this.drafts.set(e.race.id, structuredClone(e.race));
    }
    this.editor = undefined;
    this.design3d = false;
    // (the note says how to start it at its start)
    if (!discard) this.choice.choose(e.race.id);
    // a test drive of the race ends with its editor (it is not counted, nothing to ask)
    if (this.active?.opts.test && this.active.race.id === e.race.id) this.abort('');
    this.sceneDirty = true;
    this.refreshScene();
    this.emit();
    if (!discard && !quiet) this.host.note(closedNote(e.race.name, problemText(e.race), e.dirty, this.host.hint('race-start')));
  }

  /** Saves the edited race. */
  async save(): Promise<boolean> {
    const e = this.editor;
    if (!e) return false;
    try {
      const doc = structuredClone(e.race);
      const before = this.docs.get(doc.id);
      await this.host.store.put('races', doc.id, doc);
      this.files.keep(doc);
      this.drafts.delete(doc.id);
      e.markSaved();
      this.draftSaved = true;
      await this.noteSaved(before, doc);
      this.refreshScene();
      this.emit();
      return true;
    } catch (err) {
      this.host.note(t('races.note.saveFailed', { error: err instanceof Error ? err.message : String(err) }));
      return false;
    }
  }

  /**
   * Writes the edited race's draft now if it has unsaved changes the autosave has not written yet (a game about to be
   * disposed, a page about to reload); false when that write failed.
   */
  async flushDraft(): Promise<boolean> {
    return this.editor?.dirty ? this.saveDraft() : true;
  }

  /** Writes the draft unless it is written already; false when the write failed. */
  private async saveDraft(): Promise<boolean> {
    const e = this.editor;
    if (!e || this.draftSaved) return true;
    this.draftSaved = true;
    try {
      await this.host.store.put('drafts', e.race.id, e.race);
      this.draftIds.add(e.race.id);
      return true;
    } catch (err) {
      console.warn('[races] draft not saved', err);
      this.draftSaved = false;
      return false;
    }
  }

  // ---------------------------------------------------------------- the scene

  /** The race whose ramps the car drives on: the edited one, the one being raced, and those set to show always. */
  private refreshScene(): void {
    const want = new Map<string, RaceDoc>();
    // a run that counts has only the ramps of its own race: one of another race on the same road would boost it
    if (!this.active?.counts) {
      for (const r of this.docs.values()) if (r.showRamps) want.set(r.id, r);
      if (this.editor) want.set(this.editor.race.id, this.editor.race);
    }
    // last: a test drive keeps the ramps that it started with
    if (this.active) want.set(this.active.race.id, this.active.race);
    for (const key of this.scene.rampKeys) if (!want.has(key)) this.scene.setRamps(key, undefined);
    for (const [id, r] of want) this.scene.setRamps(id, r.ramps, r.ramps.map((_, i) => rampGates(r, i)));
    for (const ride of this.rides.values()) ride.reset();
    // start markers: every race with a start (its unsaved draft's when there is one; not the one being edited: it shows its own gates)
    this.startsTold = this.startsNow();
    this.scene.setStartMarkers(
      [...this.digests.keys()]
        .filter((id) => this.editor?.race.id !== id && this.startShown(id))
        .map((id) => this.facts(id)!)
        .filter((r) => r.start)
        .map((r) => ({ id: r.id, start: r.start!, width: r.gateWidth, name: r.name, drivable: !digestProblem(r), leg: startLeg(r) })),
    );
    this.scene.hideMarker(this.active?.race.id ?? this.editor?.race.id);
    this.styleGates();
  }

  /** Gates for the edited race (all, the selection highlighted) or the run (next, after). */
  private styleGates(): void {
    const run = this.active;
    if (run) {
      const gates: SceneGate[] = run.run.gates.map((g, i) => ({ x: g.x, z: g.z, yaw: g.yaw, width: g.width, look: runGateLook(run.run.gates, i), leg: { before: i ? run.run.gates[i - 1]! : run.race.start! } }));
      if (this.scene.gateCount !== gates.length || this.sceneDirty) this.scene.setGates(gates);
      this.sceneDirty = false;
      this.showGatesOf(run);
      return;
    }
    const e = this.editor;
    if (!e) {
      this.scene.setGates([]);
      return;
    }
    const { gates, items } = designGates(e.race);
    this.scene.setGates(gates);
    this.sceneDirty = false;
    this.scene.styleGates(items.map((s) => (sameSelection(s, e.selection) ? 'selected' : 'design')));
  }

  /** The gates as the driver of `a` sees them: the next one and the one after it. */
  private showGatesOf(a: RaceAttempt): void {
    const { next, gates } = a.run;
    this.scene.styleGates(gates.map((_, i): GateState => (a.finished || a.out ? 'hidden' : i === next ? 'next' : i === next + 1 ? 'after' : 'hidden')));
  }

  // ---------------------------------------------------------------- playing

  /** Hooks the races into somebody's driving mode (its physics steps and ground) once it exists. */
  attach(d: Driving): void {
    if (this.rides.has(d)) return;
    this.rides.set(d, new RampRide());
    d.extraGround = (x, z, nearY) => this.scene.rampGroundAt(x, z, nearY);
    d.extraWalls = (x, y, z, radius) => this.scene.rampPushAt(x, y, z, radius);
    d.onStep = (dt) => this.step(d, dt);
    d.raceRules = this.racesWith(d);
  }

  /** Somebody has left the screen with their vehicles. */
  detach(d: Driving): void {
    this.rides.delete(d);
  }

  /** The run of one player, or that of the first one on the split screen: they drive the same race. */
  private get active(): RaceAttempt | undefined {
    return this.running[0];
  }

  /** Draws the start panel again on its next update (plugin content was added or removed). */
  refreshPrompt(): void {
    this.panel.refresh();
  }

  /** The race whose start the car (or the walker) is at, if any. */
  get atStart(): RaceSummary | undefined {
    return this.atStartId ? this.list().find((r) => r.id === this.atStartId) : undefined;
  }

  get racing(): boolean {
    return !!this.active;
  }

  /** The runs of everybody on the split screen who drive a race together, in the order of their seats; undefined when nobody does. */
  get together(): readonly RaceAttempt[] | undefined {
    return this.running.length > 1 ? this.running : undefined;
  }

  /** The run is a test drive of the race that is open in the editor: the race can be edited meanwhile, the run keeps its own copy. */
  get testing(): boolean {
    return !!this.active?.opts.test && this.active.race.id === this.editor?.race.id;
  }

  /**
   * The race rules are in force (fixed top speed, trunks always collide, every building stands, vehicles leave the ground as in every race before): from before the vehicle
   * is placed on the line until the finish or the end of the run (not while the finish summary shows); of several people
   * until all have landed after it (`allLanded`).
   */
  get raceRules(): boolean {
    return this.obstacleMode !== 'free';
  }

  /** Which obstacles stand (obstacles.ts): the run's while the race rules are in force, else the free drive's. */
  get obstacleMode(): ObstacleMode {
    const a = this.active;
    if (this.arming) return this.arming;
    // (of several people the last landing ends it: nothing appears where somebody comes down)
    return a && this.running.some((r) => (r.together ? !r.landed : !r.finished)) ? (a.realistic ? 'realistic' : 'arcade') : 'free';
  }

  /** The class of a run put on the line now with `vehicle`. */
  private classNow(vehicle: VehicleKind): RaceClass & { realistic: boolean } {
    return { vehicle, trees: this.host.trees(), realistic: this.host.realistic() && this.host.obstaclesStand() };
  }

  /** Whether this vehicle is being put on the line of a race now: `rulesChanged` comes before it is there. */
  isPlacing(d: Driving): boolean {
    return this.placing.includes(d);
  }

  /** Whether the race rules count for this vehicle: of several people who is at the finish, or has given up, drives freely again. */
  private racesWith(d: Driving): boolean {
    return !!this.arming || this.running.some((r) => r.driving === d && !r.finished && !r.out);
  }

  /** Tells the vehicles and the host at once when the race rules begin, change or end. */
  private syncRules(): void {
    for (const d of this.rides.keys()) d.raceRules = this.racesWith(d);
    const mode = this.obstacleMode;
    if (mode === this.rulesTold) return;
    this.rulesTold = mode;
    this.host.rulesChanged?.();
  }

  /** The trees were switched on or off, the ground changed or "Realistic races" was set (the host calls this at once): the run's class and the lists follow. */
  classChanged(): void {
    for (const a of this.running) a.followClass();
    this.emit();
  }

  /** The run now (tests and the HUD). */
  get run(): RaceAttempt | undefined {
    return this.active;
  }

  /** What the start panel at the start of race `id` says, for a player moving by `moving` (undefined: no such race). */
  promptFor(id: string, moving: 'drive' | 'walk' | 'fly'): Prompt | undefined {
    const saved = this.digests.get(id);
    if (!saved) return undefined;
    const e = this.editor?.race.id === id ? this.editor : undefined;
    const draft = e ? undefined : this.drafts.get(id);
    const vehicle = this.host.vehicle();
    const { trees, realistic } = this.classNow(vehicle);
    const c: RaceClass = { vehicle, trees, realistic };
    const best = classResults(this.mine(id), c)?.best;
    const shown = e?.race ?? draft ?? saved;
    const driver = this.host.driver?.();
    const prompt = startPrompt({
      name: shown.name,
      kind: shown.kind,
      laps: shown.laps,
      problem: problemWords(digestProblem(saved)),
      ...(e ? { editing: { dirty: e.dirty, problem: problemText(e.race) } } : {}),
      ...(draft ? { draft: { problem: problemText(draft) } } : {}),
      moving,
      canDrive: this.host.canDrive(),
      split: !!this.host.split?.(),
      vehicle,
      // only for the race whose panel shows: the list asks this for every race, and it reads the roads of the course
      ground: id === this.atStartId ? this.groundText(this.current(id), vehicle) : '',
      trees,
      realistic,
      ...(best ? { best: best.time, otherBuild: compareBuilds(best.build, this.mapBuild, c) === 'other' } : {}),
      ...(driver ? { driver: { name: driver.name, colour: driver.colour } } : {}),
      length: this.lengthOf(id),
    });
    // a shared race cannot be edited: the reason stays, the remedy goes
    if (this.sharedIds.has(id) && prompt.action?.id === 'edit') {
      const { action: _edit, ...withoutAction } = prompt;
      return withoutAction;
    }
    return prompt;
  }

  /** The prompt at the start the player is at (tests and main.ts). */
  get prompt(): Prompt | undefined {
    return this.atStartId ? this.atPrompt : undefined;
  }

  /** What a person on a split screen can start where they are. */
  promptOf(person: number): Prompt | undefined {
    const id = this.active ? undefined : this.starts[person];
    return id ? this.promptFor(id, 'drive') : undefined;
  }

  /** The length of race `id` as it is now (all laps), along the roads once its document and the road graph are loaded. */
  private lengthOf(id: string): number {
    const r = this.current(id);
    return (r ? this.estimateOf(r) : this.digests.get(id))?.length ?? 0;
  }

  /** Race `id` as it is now (the edited version included): its length and estimated time with `estimateVehicle` (race-time.ts); undefined without a start or a gate. Along straight lines while its document is not here. */
  estimate(id: string): (Pick<RaceEstimate, 'length' | 'seconds'> & { routed: boolean }) | undefined {
    const r = this.current(id);
    if (!r) {
      const { length, seconds } = this.digests.get(id) ?? {};
      if (length === undefined || seconds === undefined) return undefined;
      // a digest has the time of the car: the go-kart is at least not faster than at its top speed all the way
      const kart = this.estimateVehicle === 'kart' ? length / (RACE_LIMITS.kart.topSpeed / 3.6) : 0;
      return { length, seconds: Math.max(seconds, kart), routed: false };
    }
    const e = this.estimateOf(r);
    return e && { ...e, routed: this.estimates.get(this.estimateKey(r))?.routed ?? false };
  }

  /** The estimate of a race that is not in the store (a plugin's tab of the list), routed like the player's own. */
  /** `race` moved into this map's frame (race-model.ts `inFrame`): a race made from another block of the map, as `addShared` stores it. */
  toFrame(race: RaceDoc): RaceDoc {
    return inFrame(race, this.host.stamp);
  }

  estimateFor(r: RaceDoc): RaceEstimate | undefined {
    return this.estimateOf(r);
  }

  /** The vehicle that the times are estimated for: the go-kart for who has it, else the car (for the motorbike too). */
  get estimateVehicle(): EstimateVehicle {
    return this.host.vehicle() === 'kart' ? 'kart' : 'car';
  }

  private estimateKey(r: RaceDoc): string {
    return `${r.id}|${r.updated}|${this.estimateVehicle}`;
  }

  private estimateOf(r: RaceDoc): RaceEstimate | undefined {
    const key = this.estimateKey(r);
    const had = this.estimates.get(key);
    if (had && (had.final || this.now - had.at < 5)) return had.estimate;
    let final = true;
    let routed = true;
    const vehicle = this.estimateVehicle;
    const legs = (a: Pose, b: Pose) => {
      const leg = this.leg(a, b);
      final &&= leg.found;
      routed &&= !!leg.line;
      return leg.line;
    };
    const estimate = estimateRace(r, RACE_LIMITS[vehicle].topSpeed, legs, vehicle);
    if (this.estimates.size > 200) this.estimates.clear();
    this.estimates.set(key, { estimate, final, routed, at: this.now });
    return estimate;
  }

  /**
   * What the driver of the go-kart should know of race `r` before the start: that much of it leads over open ground;
   * '' when it does not, for the other vehicles, and until the roads of the whole course are read (the first call asks).
   */
  private groundText(r: RaceDoc | undefined, vehicle: VehicleKind): string {
    const { roadLinesAt, hardGroundAt } = this.host;
    if (!r || vehicle !== 'kart' || !roadLinesAt) return '';
    // before the road graph is loaded every leg is a straight line over the grass
    const graph = this.host.roadGraph?.();
    if (!graph) return '';
    if (graph !== this.looseGraph) {
      this.looseGraph = graph;
      this.loose.clear();
      for (const [key, leg] of this.legs) if (!leg.found) this.legs.delete(key);
    }
    const key = `${r.id}|${r.updated}`;
    if (!this.loose.has(key)) {
      if (this.loose.size > 200) this.loose.clear();
      this.loose.set(key, 0);
      looseShare(r, (a, b) => this.leg(a, b).line, roadLinesAt, hardGroundAt).then(
        (share) => {
          if (graph !== this.looseGraph) return;
          this.loose.set(key, share);
          // started at once from the list or a link: told on the line
          const a = this.active;
          if (share >= MUCH_LOOSE && a && !a.together && a.run.state === 'armed' && a.race.id === r.id) this.host.note(this.readyText(a));
        },
        (err) => console.warn('[races] the ground of the course is not known', err),
      );
    }
    const share = this.loose.get(key)!;
    return share >= MUCH_LOOSE ? t('races.run.kartLoose', { percent: Math.round(share * 20) * 5 }) : '';
  }

  /** The note on the line: how to go on, and what to know of the way. */
  /** What the driver of a run is told about its ground before the start (the go-kart is slow on open ground); empty without a reason. */
  groundNote(a: RaceAttempt): string {
    return this.groundText(a.race, a.vehicle);
  }

  private readyText(a: RaceAttempt): string {
    return [this.groundNote(a), a.ready].filter(Boolean).join(' · ');
  }

  /** Every 5 s, the estimates still waiting for road routes (the road graph loads later): the panels redraw when one changes. */
  private retryEstimates(): void {
    if (this.now - this.estimatesRetried < 5) return;
    this.estimatesRetried = this.now;
    let changed = false;
    for (const id of this.docs.keys()) {
      const r = this.current(id)!;
      const had = this.estimates.get(this.estimateKey(r));
      if (!had || had.final) continue;
      const now = this.estimateOf(r);
      changed ||= now?.length !== had.estimate?.length;
    }
    if (changed) this.emit();
  }

  /**
   * The road length of `race`'s course on this map (race-course.ts `courseLength`), the race moved into the map's frame
   * first, each leg as the designer draws it (`drawnLength`: gate, road route, gate): undefined while the road graph is
   * not loaded, or when a leg has no road route.
   */
  courseLength(race: RaceDoc): number | undefined {
    return courseLength(inFrame(race, this.host.stamp), (a, b) => {
      const route = this.host.route?.(a, b);
      return route && (route.pts ? drawnLength(a, route.pts, b) : route.length);
    });
  }

  /** The road route's line from one gate to the next (cached; a missing one is tried again after a while); no line for a detour the driver would not take. */
  private leg(a: Pose, b: Pose): { line: LegLine; found: boolean } {
    const key = `${a.x},${a.z},${a.yaw}|${b.x},${b.z}`;
    const had = this.legs.get(key);
    if (had && (had.found || this.now - had.at < 5)) return had;
    const route = this.host.route?.(a, b);
    const leg = { line: route && !isDetour(route.length, Math.hypot(b.x - a.x, b.z - a.z)) ? route.pts : undefined, found: !!route, at: this.now };
    if (this.legs.size > 1000) this.legs.clear();
    this.legs.set(key, leg);
    return leg;
  }

  /**
   * Gets race `id` ready to drive by the start panel's `action`: closes the
   * editor (saving first for `save-start`), or saves the unsaved draft.
   * Returns the race to drive, or undefined (the edit action opens the map
   * designer instead).
   */
  async prepare(id: string, action: PromptActionId): Promise<RaceDoc | undefined> {
    if (action === 'edit') {
      this.host.editOnMap?.(id);
      return undefined;
    }
    if (!(await this.whole(id))) return undefined;
    if (this.editor?.race.id === id) {
      if (action === 'save-start' && this.editor.dirty && !(await this.save())) return undefined;
      this.closeEditor(false, true);
    } else if (action === 'save-start') {
      const draft = this.drafts.get(id);
      if (draft) {
        const doc = structuredClone(draft);
        const before = this.docs.get(id);
        if (!(await this.safely('races.note.saveRaceFailed', () => this.host.store.put('races', id, doc)))) return undefined;
        this.files.keep(doc);
        this.drafts.delete(id);
        await this.noteSaved(before, doc);
        this.refreshScene();
        this.emit();
      }
    }
    const r = this.docs.get(id);
    if (!r) return undefined;
    const problem = problemText(r);
    if (problem) {
      this.host.note(t('races.note.notDrivable', { name: r.name, problem }));
      return undefined;
    }
    return r;
  }

  /** The start panel's action at the start one is at (the start key, the pad's Y there, a click). Returns false when there is none. `person`: on a split screen, at whose start. */
  async act(action = this.atPrompt?.action?.id, person?: number): Promise<boolean> {
    const id = person === undefined ? this.atStartId : this.starts[person];
    if (!id || !action || this.active) return false;
    const r = await this.prepare(id, action);
    if (!r) return false;
    return this.start(r);
  }

  /** Starts the race at whose start one stands; returns false when there is none. */
  startHere(): Promise<boolean> {
    return this.act();
  }

  /**
   * Puts the car on the start line (or, for a test drive, a little before
   * run gate `from`: checkpoint `from`, the finish after the last one; see
   * race-approach.ts), stopped, and arms the run: the clock starts when the
   * car moves.
   */
  async start(race: RaceDoc, opts: StartOptions = {}): Promise<boolean> {
    // several people at the screen: they start together
    const together = !opts.test && !!this.host.split?.();
    // the editor's race can change while the test drive runs
    if (opts.test) race = structuredClone(race);
    const problem = problemText(race);
    if (problem) {
      this.host.note(t('races.note.notDrivable', { name: race.name, problem }));
      return false;
    }
    // the host may hold a counted run back (a plugin loading the course first); a restart goes straight back to the line
    const how = runStart(opts);
    if (this.host.beforeRun && !opts.test && how !== 'restart') {
      if (this.holding) return false;
      this.holding = true;
      try {
        if (!(await this.host.beforeRun(structuredClone(race), how, this.host.vehicle(), together))) return false;
      } finally {
        this.holding = false;
      }
      // the hold can be long (a course loading, Retry): a race removed meanwhile (a shared one taken away) is not armed
      if (!this.digests.has(race.id)) return false;
      // the split screen began or ended meanwhile: another race than the one that was asked about
      if (!opts.test && !!this.host.split?.() !== together) return false;
    }
    if (together) return (await this.host.startTogether?.(race)) ?? false;
    const d = await this.host.enterCar();
    if (typeof d === 'string') {
      this.host.note(d);
      return false;
    }
    this.attach(d);
    if (this.active) this.abort(undefined, 'other-run');
    // the race rules before the vehicle is placed: the start is cleared of trunks and buildings as every run's is
    // (the choice of the setting is made here: a change during the run counts for the next one)
    const { realistic } = this.classNow(d.kind);
    this.arming = realistic ? 'realistic' : 'arcade';
    this.placing = [d];
    try {
      this.syncRules();
      return this.arm(race, opts, d, d.kind, realistic);
    } finally {
      this.arming = undefined;
      this.placing = [];
      this.syncRules();
    }
  }

  /**
   * Puts everybody on the split screen on their place (`places`) at the start of `race` and makes their runs, which wait
   * for "go" (split-race.ts). `driver`: whose best times count (split-people.ts), undefined for who has no name. A host is told nothing of the
   * runs (no `onRun`); `start` has asked its `beforeRun`.
   */
  startTogether(race: RaceDoc, racers: readonly { driving: Driving; driver: string | undefined }[], places: () => readonly RaceAttempt['pose'][]): readonly RaceAttempt[] | undefined {
    const problem = problemText(race);
    if (problem) {
      this.host.note(t('races.note.notDrivable', { name: race.name, problem }));
      return undefined;
    }
    if (this.active) this.abort('');
    this.choice.choose(undefined);
    const { trees, realistic } = this.classNow(this.host.vehicle());
    this.arming = realistic ? 'realistic' : 'arcade';
    this.placing = racers.map((r) => r.driving);
    try {
      this.syncRules();
      racers.forEach(({ driving }) => this.attach(driving));
      this.host.placeObstacles?.(race.start!.x, race.start!.z);
      const poses = places();
      this.running = racers.map(({ driving, driver }, i) => {
        const pose = poses[i]!;
        const run = new RaceRun(race);
        const a = new RaceAttempt(this.attempts, driving, { race, run, counts: true, opts: {}, fromGate: undefined, pose, driver, trees, realistic, together: true });
        a.place();
        return a;
      });
      this.sceneDirty = true;
      this.refreshScene();
      this.emit();
      return this.running;
    } finally {
      this.arming = undefined;
      this.placing = [];
      this.syncRules();
    }
  }

  /** Somebody of several ends the race for themselves; the others go on. */
  giveUp(a: RaceAttempt): void {
    if (!this.running.includes(a) || a.finished) return;
    a.out = true;
    this.syncRules();
  }

  /** Several people have finished their race, and nobody is in a jump any more: its obstacles and top speed end. */
  allLanded(): void {
    for (const a of this.running) a.landed = true;
    this.syncRules();
  }

  /** Places the vehicle on the line and makes the run (`start`, under the race rules). */
  private arm(race: RaceDoc, opts: StartOptions, d: Driving, vehicle: VehicleKind, realistic: boolean): boolean {
    // a race under way shows its own gates: the choice ends with it
    this.choice.choose(undefined);
    const trees = this.host.trees();
    const driver = this.driverId();
    const results = classResults(this.mine(race.id, driver), { vehicle, trees, realistic });
    const counts = !opts.test;
    const run = new RaceRun(race, counts ? results?.best : undefined);
    // from a gate: a little before it on its approach, with it the next gate to pass; from a ramp: behind it, the gate after it next
    const roads = d.world.roads;
    const deps: ApproachDeps = {
      ...(this.host.route ? { route: this.host.route } : {}),
      snap(x, z, yaw, reach) {
        const hit = roads.nearest(x, z, reach, yaw);
        return hit && { x: hit.x, z: hit.z, yaw: hit.yaw };
      },
    };
    // from a ramp after the finish no gate is left (`from.next` is the gate count): the run never finishes, the restart key brings the car back
    const from = opts.ramp !== undefined ? rampApproach(race, opts.ramp, deps) : opts.from !== undefined ? approachPose(race, opts.from, deps) : undefined;
    const pose = from?.pose ?? race.start!;
    if (from) run.next = from.next;
    // the obstacles there, not those around where the player was: the start is cleared of the same ones for every racer
    this.host.placeObstacles?.(pose.x, pose.z);
    d.placeClear(pose.x, pose.z, pose.yaw);
    const a = new RaceAttempt(this.attempts, d, { race, run, counts, opts, fromGate: from?.next, pose, driver, trees, realistic });
    this.running = [a];
    this.sceneDirty = true;
    this.refreshScene();
    this.emit();
    if (counts && this.host.ghostOn()) void this.loadGhost(a);
    this.host.onRun?.({ type: 'ready', ...a.begin() });
    const keys = { name: race.name, restart: this.host.hint('drive-run'), abort: this.host.hint('race-abort') };
    const ready =
      from
        ? opts.ramp !== undefined
          ? t(from.next >= run.gates.length ? 'races.run.readyTestRampAfter' : 'races.run.readyTestRamp', { ...keys, n: opts.ramp + 1 })
          : (run.gates[from.next]?.ref ?? 0) < 0
            ? t('races.run.readyTestFinish', keys)
            : t('races.run.readyTestCheckpoint', { ...keys, n: opts.from! + 1 })
        : race.kind === 'circuit'
          ? t('races.run.readyLaps', { ...keys, count: race.laps })
          : t('races.run.ready', keys);
    a.ready = ready;
    this.host.note(this.readyText(a));
    return true;
  }

  /** The player pauses the game (game-pause.ts): a run whose clock is running keeps the mark. */
  markPaused(): void {
    for (const a of this.running) if (a.run.state === 'running') a.paused = true;
  }

  /** Whether this vehicle stands at the start of a race and its clock does not run yet. */
  onLine(d: Driving): boolean {
    return this.running.some((a) => a.driving === d && a.run.state === 'armed');
  }

  /** The map data that the vehicle waited for is loaded: still on the line, it is cleared again of what stands there, as when all was loaded before. */
  dataReady(): void {
    const a = this.active;
    const d = this.host.driving();
    // (split-race.ts places several people again)
    if (!a || this.together || !d?.active || a.run.state !== 'armed') return;
    a.place();
  }

  /** The best time of a run's driver in its class. */
  private bestOf(a: RaceAttempt): BestRun | undefined {
    return a.together || a.driver === undefined ? undefined : classResults(this.mine(a.race.id, a.driver), a.cls)?.best;
  }

  /** The ghost of the best run in the class of `a` (each class races its own). */
  private async loadGhost(a: RaceAttempt): Promise<void> {
    try {
      const key = ghostId(a.race.id, a.cls);
      const g = this.ghostIds.has(key) ? await this.host.store.get<GhostDoc>('ghosts', key) : undefined;
      if (!g || this.active !== a || ghostId(a.race.id, a.cls) !== key) return;
      checkGhost(g);
      const shift = frameShift(g.package, this.host.stamp);
      const poses = decodeGhost(g.data, g.count);
      a.ghost = new GhostPlayer(shift ? poses.map((p) => ({ ...p, x: p.x + shift.dx, z: p.z + shift.dz })) : poses, g.rate);
      a.ghostVehicle = ghostVehicle(g);
    } catch (err) {
      console.warn('[races] ghost not loaded', err);
    }
  }

  /** Back to the start line of the race being run (the old run ends at once: nothing of this frame counts for it). */
  restart(): void {
    const a = this.active;
    if (!a) return;
    if (this.together) return void this.host.startTogether?.(a.race);
    this.abort('', 'restart');
    void this.start(a.race, { ...a.opts, how: a.opts.test ? 'test' : 'restart' });
  }

  /** Ends the run without a result, or takes away the summary of a finished one. */
  abort(message = t('races.run.aborted'), reason: RaceAbortReason = 'given-up'): void {
    const a = this.active;
    if (!a) return;
    const { together } = this;
    this.running = [];
    this.syncRules();
    this.scene.ghost.show(undefined);
    this.sceneDirty = true;
    this.refreshScene();
    this.emit();
    if (message) this.host.note(message);
    // (a finished run has its own notice, and a host knows of no run of several people)
    if (a.run.state !== 'finished' && !together) this.host.onRun?.({ type: 'abort', reason, ...a.begin() });
  }

  /** One physics step of the car: ramps, boosts and gates. */
  private step(d: Driving, dt: number): void {
    const v = d.vehicle;
    // boosts on any shown ramp (while a race counts only its own are shown: `refreshScene`)
    const ramps = this.scene.shownRamps;
    const a = this.running.find((r) => r.driving === d);
    this.rides.get(d)?.step(v, ramps, (ramp, target) => {
      this.lastBoost = { from: v.speed * 3.6, target: target * 3.6, ramp };
      this.host.rumble(0.3, 0.8, 250, d);
      const text = t('races.run.boost', { boost: boostLabel(ramps[ramp]!.ramp.boost), speed: Math.round(target * 3.6) });
      if (a) a.say(text);
      // (the note would not say whose boost it is)
      else if (!this.host.split?.()) this.host.note(text);
    });
    a?.step(dt);
  }

  private finish(a: RaceAttempt, time: number): void {
    // the finish ends the race rules at once (the summary stays), also while an earlier run is still being saved
    this.syncRules();
    // (the best time of several people is counted as in a race alone, from when each drove off)
    this.writes = this.writes.then(() => this.record(a, time - a.run.stood)).catch((err: unknown) => console.error('[races] finish', err));
  }

  /** Shows the finish and, for a run that counts, adds it to the race's results. */
  private async record(a: RaceAttempt, time: number): Promise<void> {
    this.host.rumble(0.6, 1, 450, a.driving);
    const finished = t('races.finish.time', { time: formatRaceTime(time) });
    const build = a.build.build;
    const splits = a.run.splits.map((s) => s - a.run.stood);
    const notice = (record: boolean) => this.host.onRun?.({ type: 'finish', race: structuredClone(a.race), vehicle: a.vehicle, trees: a.trees, realistic: a.realistic, start: runStart(a.opts), counts: a.counts, time, splits: [...splits], record, paused: a.paused, ...(build ? { build } : {}) });
    if (!a.counts) {
      a.summary = t('races.finish.test', { time: formatRaceTime(time) });
      this.emit();
      notice(false);
      return;
    }
    const { driver } = a;
    // somebody without a name on the split screen
    if (driver === undefined) return;
    if (a.together) {
      // (nothing of it goes into the store)
      const best = this.host.splitTimes?.add({ raceId: a.race.id, who: driver, time, splits, cls: a.cls, stamp: this.host.stamp, build });
      if (best) a.newBest = { time, ...best };
      return;
    }
    let prevDoc = this.results.get(a.race.id);
    // a file that could not be read before is read again: writing without it would replace every earlier time
    if (!prevDoc && this.resultIds.has(a.race.id)) {
      try {
        prevDoc = await this.files.readResults(a.race.id);
      } catch (err) {
        a.summary = finished;
        this.emit();
        notice(false);
        this.host.note(t('races.note.resultFailed', { error: err instanceof Error ? err.message : String(err) }));
        return;
      }
    }
    const c = a.cls;
    const prev = classResults(playerResults(prevDoc, driver), c);
    // the race's ghost is the fastest run of all players of this computer
    const fastest = fastestBest(prevDoc, c);
    const { doc, record } = addResult(prevDoc, a.race.id, this.host.stamp, time, splits, new Date(), c, driver, build);
    const ghostRecord = record && (!fastest || time < fastest.time);
    this.results.set(a.race.id, doc);
    const cls = classLabel(c);
    const delta = prev?.best ? formatRaceTime(time - prev.best.time, true) : '';
    const verdict =
      prev?.best && record
        ? cls ? t('races.finish.recordClass', { class: cls, delta }) : t('races.finish.record', { delta })
        : record
          ? cls ? t('races.finish.firstClass', { class: cls }) : t('races.finish.first')
          : prev?.best
            ? cls ? t('races.finish.slowerClass', { class: cls, best: formatRaceTime(prev.best.time), delta }) : t('races.finish.slower', { best: formatRaceTime(prev.best.time), delta })
            : '';
    a.summary = verdict ? `${finished} · ${verdict}` : finished;
    this.emit();
    notice(record);
    try {
      await this.host.store.put('results', a.race.id, doc);
      this.resultIds.add(a.race.id);
      if (ghostRecord && a.recorder.samples.length) {
        const ghost = makeGhost(a.race.id, time, a.recorder.samples, this.host.stamp, new Date(), c);
        await this.host.store.put('ghosts', ghost.id, ghost);
        this.ghostIds.add(ghost.id);
      }
    } catch (err) {
      this.host.note(t('races.note.resultFailed', { error: err instanceof Error ? err.message : String(err) }));
    }
  }

  /** Before the picture of `seat` from (camX, camZ) at the height `camY` is drawn: the names and the columns of the starts have the size and the strength for it, and the gates are those of its driver. */
  aim(camX: number, camZ: number, camY: number, seat = 0): void {
    const own = this.together?.[seat];
    if (own) this.showGatesOf(own);
    this.scene.aim(camX, camZ, camY, seat);
  }

  /** The start that somebody at `at` is at: the nearest one in reach. */
  private startAt(at: { x: number; y: number; z: number }): string | undefined {
    let best = START_REACH;
    let found: string | undefined;
    for (const id of this.digests.keys()) {
      if (!this.startShown(id)) continue;
      const r = this.facts(id)!;
      if (!r.start) continue;
      const { start } = r;
      const dist = Math.hypot(start.x - at.x, start.z - at.z);
      if (dist >= best) continue;
      const ground = this.host.groundAt(start.x, start.z, this.host.levelAt?.({ ...start, width: r.gateWidth }, startLeg(r)));
      if (ground !== undefined && Math.abs(at.y - ground) > PROMPT_HEIGHT) continue;
      best = dist;
      found = r.id;
    }
    return found;
  }

  /** Per frame: the start prompt, autosave of drafts, the scene, the ghost and the recording, the HUD data. `second`: where a second person at the screen is. */
  update(now: number, camX: number, camZ: number, camY?: number, second?: { x: number; z: number }): void {
    this.now = now;
    const p = this.host.player();
    const d = this.host.driving();
    const driving = !!d?.active;
    if (this.active && !driving) this.abort(t('races.run.leftCar'), 'left-vehicle');
    this.choice.follow(p, this.choice.id === undefined ? undefined : this.facts(this.choice.id)?.start);
    if (this.startsNow() !== this.startsTold && !this.active) this.refreshScene();
    // the start panel near a start (in a vehicle, on foot or flying), for every race, also one that cannot start as it is
    const people = [p, ...(this.host.others?.() ?? [])];
    this.starts = this.active ? [] : people.map((at) => this.startAt(at));
    this.atStartId = this.starts.find((id) => id);
    this.atPrompt = this.atStartId ? this.promptFor(this.atStartId, driving ? 'drive' : p.flying ? 'fly' : 'walk') : undefined;
    const keys = this.host.startKeys();
    const padActs = ['start', 'get-in-start', 'close-editor-start', 'save-start'].includes(this.atPrompt?.action?.id ?? '');
    const at = this.atStartId;
    this.want(this.starts.filter((id) => id !== undefined));
    // (on a split screen each part says it in a line of its own: split-race.ts)
    const split = this.host.split?.();
    /** Whose board and plugin content the panel shows. */
    const more = split ? undefined : at;
    const openBoard = this.host.openBoard;
    this.panel.show(
      split ? undefined : this.atPrompt,
      { key: keys.key, pad: padActs ? keys.pad : '', ...(keys.driver ? { driver: keys.driver } : {}) },
      more && this.docs.has(more) && this.host.promptExtra ? { id: more, render: () => this.host.promptExtra!(more) } : undefined,
      more && openBoard ? { id: more, open: () => openBoard(more) } : undefined,
    );
    // drafts
    this.retryEstimates();
    const e = this.editor;
    if (e && e.dirty && !this.draftSaved && now - this.lastEdit > DRAFT_DELAY) void this.saveDraft();
    if (this.sceneDirty) {
      if (e && !this.testing) this.scene.setRamps(e.race.id, e.race.ramps);
      this.styleGates();
    }
    this.scene.markersVisible = this.host.canDrive() && !this.active;
    const reach = this.host.startsReach?.();
    this.scene.markersNear = reach === undefined ? undefined : people.map(({ x, z }) => ({ x, z, reach }));
    this.scene.animate(now, camX, camZ, camY, second);
    // the run: recording and the ghost
    const a = this.active;
    if (a && d) {
      for (const r of this.running) r.update();
      // on the line the road graph can come late: this asks again
      if (a.run.state === 'armed') this.groundNote(a);
      const shown = a.shownTime;
      this.scene.ghost.show(a.ghost && this.host.ghostOn() && shown !== undefined ? a.ghost.at(shown) : undefined, a.ghostVehicle);
    } else this.scene.ghost.show(undefined);
  }

  /** What the driving HUD shows for the run: text, the next gate and the gates ahead for the minimap. */
  hud(): { text: string; target?: GuideTarget; gates: { x: number; z: number }[]; starts: { x: number; z: number }[] } {
    return this.active ? { ...this.active.hud(), starts: [] } : { text: '', gates: [], starts: this.startsNear() };
  }

  /** The starts that a map shows to the player, or to somebody else at the screen who is at `at`. */
  startsNear(at?: { x: number; z: number }): { x: number; z: number }[] {
    if (this.active) return [];
    const reach = this.host.startsReach?.();
    const p = reach === undefined ? undefined : (at ?? this.host.player());
    const near = (s: { x: number; z: number }) => !p || Math.hypot(s.x - p.x, s.z - p.z) <= reach!;
    return this.list().filter((r) => r.start && r.startable && this.startShown(r.id) && near(r.start)).map((r) => r.start!);
  }

  /** A step of the 3D designer on the edited race (see race-design.ts). */
  get selection(): Selection | undefined {
    return this.editor?.selection;
  }
}

/** The note when the editor is closed: how to start the race, or why it cannot be driven yet. */
export function closedNote(name: string, problem: string, dirty: boolean, keys: string): string {
  if (problem) return t(dirty ? 'races.closed.problemDraft' : 'races.closed.problem', { name, problem });
  const how = t('races.closed.how', { keys: keys || t('races.closed.startKey') });
  return t(dirty ? 'races.closed.draft' : 'races.closed.ready', { name, how });
}


/** What differs about the package a race was made on (`stampDiffers`), in the player's language ('' when nothing). */
const mismatchText = (d: ReturnType<typeof stampDiffers>): string => (d ? t(d === 'origin' ? 'races.mismatch.origin' : 'races.mismatch.data') : '');

/** A saved time (ISO) as a date and time in the game's language. */
function localDate(iso: string): string {
  const d = new Date(iso);
  try {
    return d.toLocaleString(activeLocale());
  } catch {
    return d.toLocaleString();
  }
}

/** The course around the start: the first gate after it. */
const startLeg = (d: RaceDigest): Leg => (d.next ? { after: d.next } : {});

/** The gate that ramp `index` comes after (or the start). */
function rampGates(r: RaceDoc, index: number): Leg | undefined {
  const next = rampLeg(r, index);
  return next === undefined ? undefined : { before: next ? runGates(r)[next - 1]! : r.start! };
}

/** The gates of a race as the designer shows them: start, checkpoints, finish, with the selection each stands for. */
export function designGates(r: RaceDoc): { gates: SceneGate[]; items: Selection[] } {
  const gates: SceneGate[] = [];
  const items: Selection[] = [];
  if (r.start) {
    gates.push({ ...r.start, width: r.gateWidth, look: 'start' });
    items.push({ kind: 'start' });
  }
  r.checkpoints.forEach((g, index) => {
    gates.push({ x: g.x, z: g.z, yaw: g.yaw, width: gateWidth(r, g), look: g.tone ?? 'checkpoint' });
    items.push({ kind: 'checkpoint', index });
  });
  if (r.finish && r.kind === 'sprint') {
    gates.push({ x: r.finish.x, z: r.finish.z, yaw: r.finish.yaw, width: gateWidth(r, r.finish), look: 'finish' });
    items.push({ kind: 'finish' });
  }
  // the course: each gate after the one before it; the start before the first
  gates.forEach((g, i) => (g.leg = i || !r.start ? (i ? { before: gates[i - 1]! } : {}) : gates[1] ? { after: gates[1] } : {}));
  return { gates, items };
}

/** What a saved object records about the package (see race-model.ts `PackageStamp`). */
export function packageStamp(m: { format?: unknown; version?: unknown; origin?: { e0?: unknown; n0?: unknown }; sources?: readonly { dataset: string; dates: readonly string[] }[] } | undefined): PackageStamp {
  const o = m?.origin;
  return {
    format: typeof m?.format === 'string' ? m.format : 'unknown',
    version: typeof m?.version === 'number' ? m.version : 0,
    ...(o && typeof o.e0 === 'number' && typeof o.n0 === 'number' ? { origin: { e0: o.e0, n0: o.n0 } } : {}),
    data: (m?.sources ?? []).map((s) => `${s.dataset} ${s.dates.join('/')}`).join(', '),
  };
}
