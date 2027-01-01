/**
 * One vehicle's run of a race, from the line to the finish: its clock, its next gate, its class, its recording and what
 * its driver is told. `races.ts` makes it, saves its time and shows its gates; the rules are in race-model.ts.
 */
import type { Driving } from './drive.ts';
import type { GuideTarget } from './drive-hud.ts';
import { GhostRecorder, type GhostPlayer } from './ghost.ts';
import { t } from './locale.ts';
import type { RaceAbortReason } from './plugins.ts';
import { RunBuildRecorder, type RaceBuild, type RunBuild } from './race-build.ts';
import { formatRaceTime, type BestRun, type PackageStamp, type RaceClass, type RaceDoc, type RaceEvent, type RaceRun } from './race-model.ts';
import type { VehicleKind } from './car-specs.ts';

/** How a run was started (plugins.ts `RaceStartKind`). */
export type RunStart = 'normal' | 'teleport' | 'restart' | 'test';

/** A run that is ready or under way. */
export interface RunBegin {
  race: RaceDoc;
  vehicle: VehicleKind;
  /** The trees stand, and it is a realistic race (the run's class, race-model.ts `RaceClass`). */
  trees: boolean;
  realistic: boolean;
  start: RunStart;
  fromGate: number | undefined;
  counts: boolean;
}

/** What `RacesHost.onRun` is told: `ready` the vehicle is on the line, `go` it drove off and the clock started, `gate` it passed a gate before the finish, then either `finish` or `abort`: it ended without one. */
export type RunNotice =
  | ({ type: 'ready' } & RunBegin)
  | ({ type: 'go' } & RunBegin)
  | ({ type: 'gate'; gate: number; gates: number; time: number } & RunBegin)
  | ({ type: 'abort'; reason: RaceAbortReason } & RunBegin)
  | { type: 'finish'; race: RaceDoc; vehicle: VehicleKind; trees: boolean; realistic: boolean; start: RunStart; counts: boolean; time: number; splits: number[]; record: boolean; paused: boolean; build?: RunBuild };

/** `Races.start`'s options: a test drive (from before run gate `from`, or from behind ramp `ramp`), and how the run began (for the plugin events). */
export interface StartOptions {
  from?: number;
  ramp?: number;
  test?: boolean;
  /** Default `normal` (`test` for a test drive). */
  how?: RunStart;
}

/** How a run with these options began. */
export const runStart = (o: StartOptions): RunStart => o.how ?? (o.test ? 'test' : 'normal');

/** What a run needs of the game and of the races around it. */
export interface AttemptHost {
  stamp: PackageStamp;
  /** The time of the pictures, s. */
  now(): number;
  /** The race builds of the map as it is loaded now. */
  builds(): readonly RaceBuild[];
  /** Whether the street objects near (x, z) are loaded as that build has them. */
  objectsKnown?(x: number, z: number): boolean;
  /** Whether the rails that keep obstacles away near (x, z) are loaded. */
  railsKnown?(x: number, z: number): boolean;
  /** The trees stand now, and the street's objects can. */
  trees(): boolean;
  obstaclesStand(): boolean;
  /** A knock on the gamepad of who drives `d`. */
  rumble(strong: number, weak: number, ms: number, d: Driving): void;
  /** The best time of the run's driver in its class now. */
  best(a: RaceAttempt): BestRun | undefined;
  /** The clock started. */
  started(a: RaceAttempt): void;
  /** Run gate `gate` was passed `time` s after the start, and it is not the finish. */
  passed(a: RaceAttempt, gate: number, time: number): void;
  /** After each event: another gate is next. */
  gates(a: RaceAttempt): void;
  finished(a: RaceAttempt, time: number): void;
  /** The race rules may be other ones; then what depends on the class (`ghost`, the lists) follows. */
  rules(): void;
  classChanged(a: RaceAttempt): void;
}

/** What is known of a run when its vehicle is put on the line. */
export interface AttemptBegin {
  race: RaceDoc;
  run: RaceRun;
  counts: boolean;
  opts: StartOptions;
  fromGate: number | undefined;
  pose: { x: number; z: number; yaw: number };
  /** Undefined: somebody without a name on the split screen, whose times are not saved. */
  driver: string | undefined;
  trees: boolean;
  realistic: boolean;
  /** Several people drive the race at once (race-together.ts). */
  together?: boolean;
}

export class RaceAttempt {
  readonly race: RaceDoc;
  readonly run: RaceRun;
  /** The run counts for best times (not a test drive from the designer). */
  readonly counts: boolean;
  /** How it was started (for a restart). */
  readonly opts: StartOptions;
  /** The run gate a test drive starts before (from a gate or behind a ramp). */
  readonly fromGate: number | undefined;
  /** Where the vehicle was put for the start. */
  readonly pose: { x: number; z: number; yaw: number };
  readonly recorder = new GhostRecorder();
  /** The build of the map where the vehicle has been since the clock started. */
  readonly build = new RunBuildRecorder();
  /** The vehicle the run is driven with (its best time and ghost count). */
  readonly vehicle: VehicleKind;
  /** The note on the line: how to go on. */
  ready = '';
  /** The player whose run it is (the driver when it was put on the line); on the split screen the id of their name (split-people.ts), undefined without one: then no time is saved. */
  driver: string | undefined;
  /** One of several people who drive the race at once: the clock starts at "go" (race-together.ts), and no host is told. */
  readonly together: boolean;
  /** One of several people who has ended the race for themselves. */
  out = false;
  /** Of several people: everybody is at the finish or has given up, and on the ground again (split-landing.ts). */
  landed = false;
  /** The run is its driver's best one, saved with this time (of several people: from when the vehicle drove off); and the best time before. */
  newBest?: { time: number; before: number | undefined };
  /** The trees stood all through the run so far (before the clock starts: they stand now); with `vehicle` and `realistic` the run's class. */
  trees: boolean;
  /** Chosen when the vehicle was put on the line; lost for good when the ground changes to one without obstacles. */
  realistic: boolean;
  /** The player paused the game while the clock of the run was running. */
  paused = false;
  ghost: GhostPlayer | undefined;
  /** The vehicle the ghost shows. */
  ghostVehicle: VehicleKind;
  clock = 0;
  last: { x: number; z: number; t: number };
  /** The finish summary, once finished. */
  summary?: string;
  message?: { text: string; until: number };
  readonly driving: Driving;
  private readonly host: AttemptHost;

  /** `d`: the vehicle, already on the line. */
  constructor(host: AttemptHost, d: Driving, begin: AttemptBegin) {
    this.host = host;
    this.driving = d;
    this.race = begin.race;
    this.run = begin.run;
    this.counts = begin.counts;
    this.opts = begin.opts;
    this.fromGate = begin.fromGate;
    this.pose = begin.pose;
    this.driver = begin.driver;
    this.together = !!begin.together;
    this.trees = begin.trees;
    this.realistic = begin.realistic;
    this.vehicle = this.ghostVehicle = d.kind;
    const p = d.vehicle.position;
    this.last = { x: p.x, z: p.z, t: 0 };
  }

  get finished(): boolean {
    return this.run.state === 'finished';
  }

  /** The class of the run (its best time and ghost). */
  get cls(): RaceClass {
    return { vehicle: this.vehicle, trees: this.trees, realistic: this.realistic };
  }

  /** Seconds since the clock started, undefined before. */
  get elapsed(): number | undefined {
    return this.run.elapsed(this.clock);
  }

  /** What the host is told of the run as it is now. */
  begin(): RunBegin {
    return { race: structuredClone(this.race), vehicle: this.vehicle, trees: this.trees, realistic: this.realistic, start: runStart(this.opts), fromGate: this.fromGate, counts: this.counts };
  }

  /** Puts the vehicle on its place at the start again: what stands there is loaded now. */
  place(): void {
    const d = this.driving;
    d.placeClear(this.pose.x, this.pose.z, this.pose.yaw);
    const p = d.vehicle.position;
    this.last = { x: p.x, z: p.z, t: this.clock };
  }

  /** One physics step of the vehicle: its gates. */
  step(dt: number): void {
    if (this.out) return;
    const { run, host } = this;
    const v = this.driving.vehicle;
    // the class before this step's gates: a step driven without trees never counts with them
    this.followClass();
    const p = v.position;
    const t0 = this.clock;
    this.clock += dt;
    const events = run.update(this.last.x, this.last.z, t0, p.x, p.z, this.clock, v.yaw, v.speed);
    this.last = { x: p.x, z: p.z, t: this.clock };
    // not after the finish: the step that ends the run can end in the next block
    if (run.state === 'running') this.build.add(p.x, p.z, host.stamp.origin, host.builds(), host.objectsKnown?.(p.x, p.z), host.railsKnown?.(p.x, p.z));
    for (const e of events) this.onEvent(e);
  }

  /** Shows `text` on the line of the run for a moment. */
  say(text: string, seconds = 2.5): void {
    this.message = { text, until: this.host.now() + seconds };
  }

  private onEvent(e: RaceEvent): void {
    const { run, host } = this;
    const total = run.gates.length;
    if (e.type === 'start') {
      this.say(t('races.run.go'), 1.5);
      host.started(this);
    } else if (e.type === 'gate') {
      const at = { n: e.index + 1, total, time: formatRaceTime(e.split) };
      // (of several people each sees the gap to the other)
      if (!this.together) this.say(e.delta !== undefined ? t('races.run.checkpointDelta', { ...at, delta: formatRaceTime(e.delta, true) }) : t('races.run.checkpoint', at));
      host.rumble(0.15, 0.6, 140, this.driving);
    } else if (e.type === 'lap') {
      this.say(t('races.run.lap', { lap: e.lap + 1, laps: run.laps, time: formatRaceTime(e.split) }));
      host.rumble(0.25, 0.7, 200, this.driving);
    } else if (e.type === 'missed') this.say(t('races.run.missed', { n: e.index + 1 }), 3);
    else if (e.type === 'wrong-way') this.say(t('races.run.wrongWay'), 3);
    else if (e.type === 'finish') host.finished(this, e.time);
    // (the end of a lap is a gate too; the run has moved on to the next one)
    if (e.type === 'gate' || e.type === 'lap') host.passed(this, run.next - 1, e.split);
    host.gates(this);
  }

  /** Per frame: the class and the recording. */
  update(): void {
    this.followClass();
    const t = this.elapsed;
    // (the ghost drives off at 0, also when its driver stood on the line after "go")
    if (t !== undefined && this.run.state === 'running' && this.run.moved && !this.out) this.recorder.push(t - this.run.stood, this.driving.vehicle.pose());
  }

  /** The time of the picture on the run's clock: as far behind the clock's steps as the vehicle is drawn (after the finish both stand). */
  get shownTime(): number | undefined {
    const t = this.elapsed;
    return t === undefined || this.finished ? t : t - this.driving.vehicle.drawnLag;
  }

  /**
   * The run's class follows the trees: on the line it is whatever they are now; once the clock runs, switching them off
   * (or the aerial imagery's ground) makes the run one without trees for good. A realistic run on a ground without
   * obstacles (the aerial imagery's) goes on as an arcade run for good. A change shows that class's ghost.
   */
  followClass(): void {
    const { host, run } = this;
    if (run.state === 'finished') return;
    const running = run.state === 'running';
    const trees = host.trees() && (this.trees || !running);
    const realistic = this.realistic && host.obstaclesStand();
    if (trees === this.trees && realistic === this.realistic) return;
    const arcadeNow = this.realistic && !realistic;
    this.trees = trees;
    this.realistic = realistic;
    host.rules();
    this.ghost = undefined;
    this.ghostVehicle = this.vehicle;
    if (!this.counts) return;
    run.useBest(host.best(this));
    if (running) this.say(t(arcadeNow ? 'races.run.obstaclesOff' : 'races.run.treesOff'), 4);
    host.classChanged(this);
  }

  /** What the driving HUD shows for the run: text and the next gate. */
  hud(): { text: string; target?: GuideTarget; gates: { x: number; z: number }[] } {
    const r = this.run;
    const elapsed = this.elapsed;
    const best = this.host.best(this);
    const label = classLabel(this.cls);
    const head = [this.race.name, ...(r.laps > 1 ? [t('races.hud.lap', { lap: Math.min(r.lap + 1, r.laps), laps: r.laps })] : []), t('races.hud.gate', { gate: Math.min(r.next + 1, r.gates.length), gates: r.gates.length })].join(' · ');
    const clock = elapsed === undefined ? t('races.hud.driveOff') : formatRaceTime(elapsed);
    const standing = (): string => {
      if (!this.counts) return t('races.hud.test');
      if (best) return label ? t('races.hud.bestClass', { class: label, time: formatRaceTime(best.time) }) : t('races.hud.best', { time: formatRaceTime(best.time) });
      return label ? t('races.hud.noBestClass', { class: label }) : t('races.hud.noBest');
    };
    const msg = this.summary ?? this.told ?? standing();
    const next = r.gates[r.next];
    const target: GuideTarget | undefined = next && r.state !== 'finished' ? { x: next.x, z: next.z, width: next.width, look: next.ref === -2 || r.next === r.gates.length - 1 ? 'finish' : next.ref === -1 ? 'start' : (next.tone ?? 'checkpoint') } : undefined;
    return { text: `${head}\n${clock}\n${msg}`, ...(target ? { target } : {}), gates: r.gates.slice(r.next, r.next + 3) };
  }

  /** The message that still shows (`say`). */
  get told(): string | undefined {
    return this.message && this.message.until > this.host.now() ? this.message.text : undefined;
  }
}

/** How a class is named after a time ("on the motorbike, without trees", "realistic"; nothing for the default class). */
export function classLabel(c: RaceClass): string {
  if (c.vehicle !== 'car') return t(`races.class.${c.vehicle}${c.trees ? '' : 'NoTrees'}${c.realistic ? 'Realistic' : ''}`);
  if (c.realistic) return t(c.trees ? 'races.class.realistic' : 'races.class.noTreesRealistic');
  return c.trees ? '' : t('races.class.noTrees');
}
