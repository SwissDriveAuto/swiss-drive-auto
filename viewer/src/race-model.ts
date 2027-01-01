/**
 * User-made races (pure, no DOM, no three.js): the race file format, its
 * validation, the gate rules and a run of a race.
 *
 * A race has a start (where the car is put, facing the way to go), ordered
 * checkpoints and, for a point-to-point race, a finish; a circuit ends each
 * lap at its start line. Every checkpoint is a gate: a line across the road,
 * `width` metres long, centred on its position and square to its heading.
 * A gate counts only when the car's path between two physics steps crosses
 * that line in the gate's direction and it is the next gate in order, so
 * shortcuts past a gate gain nothing: the HUD points back to the missed one.
 *
 * Widths: a race has a default gate width; a checkpoint without its own
 * `width` follows it. A new checkpoint inherits the width of the one created
 * before it (custom or not), until one is set back to the race default.
 *
 * Coordinates are the world frame of the package the race was made on (x
 * east, z south, m); heights are not stored: gates and ramps stand on the
 * road or terrain under them. `yaw` as the car's: forward is (−sin, −cos).
 */
import type { Checkpoint as Pose } from './race.ts';
import { compareBuilds, isRunBuild, isWholeBuild, type RunBuild } from './race-build.ts';
import { checkRamp, type Ramp } from './ramp.ts';
import type { VehicleKind } from './car-specs.ts';
import { formatId, isFormat } from '../../tools/lib/format-id.ts';
import { isSlug } from '../../tools/lib/slug.ts';

export type { Pose };

export const RACE_FORMAT = formatId('race');

/**
 * The version of the race rules: what makes a time comparable with another. Raising it is a decision for any change that
 * alters how fast a run can be (vehicle physics, `RACE_TOP_SPEED_KMH`, tree collision, gate crossing, the race clock):
 * a host that keeps leaderboards ranks only times made under the same version, so old times stay on their own board.
 * Version 1 is the rules of engine API 0.1.5: the car and the motorbike at 300 km/h (the go-kart, which came later, at its 130), trunks always collide, every building stands.
 * Tracks, paths, squares and car parks became as fast as roads within version 1: only times on courses over them got faster (CHANGELOG.md).
 * Arcade runs keep to it (no parked cars and lamps, as before those existed); realistic runs are a class of their own.
 * Within version 1 too, realistic races lost the parked cars and lamps on rail ballast: the build ids of a run can tell that (`rails`, race-build.ts).
 */
export const RACE_RULES_VERSION = 1;
export const RACE_VERSION = 1;

/** A checkpoint's colour, a warning to the driver: orange before a hard bend, red before a hairpin or a U-turn; none is the usual yellow. */
export type GateTone = 'warning' | 'danger';
export const GATE_TONES: readonly GateTone[] = ['warning', 'danger'];
/** The colours of the toned gates (the arch, the guide, the map). */
export const TONE_COLOURS: Readonly<Record<GateTone, number>> = { warning: 0xff8a1a, danger: 0xff2a2a };
/** A tone's colour as CSS ("#ff8a1a"). */
export const toneCss = (t: GateTone): string => `#${TONE_COLOURS[t].toString(16).padStart(6, '0')}`;

/** How a gate looks: a checkpoint (yellow, or toned), the start (green), the finish (chequered). */
export type GateLook = 'checkpoint' | GateTone | 'start' | 'finish';

/** A checkpoint gate; `width` set means a custom width, else the race's default; `tone` colours it. */
export interface Gate extends Pose {
  width?: number;
  tone?: GateTone;
}

export type RaceKind = 'sprint' | 'circuit';

/** What a saved object records about the package it was made on, so later data changes can be detected. */
export interface PackageStamp {
  format: string;
  version: number;
  /** The package's origin (LV95, m): coordinates only fit a package with the same origin. */
  origin?: { e0: number; n0: number };
  /** The source datasets and their years ("swissALTI3D 2022/2023, …"). */
  data: string;
}

export interface RaceDoc {
  format: typeof RACE_FORMAT;
  version: number;
  id: string;
  name: string;
  created: string;
  updated: string;
  package: PackageStamp;
  kind: RaceKind;
  /** Laps of a circuit (1 for a sprint). */
  laps: number;
  /** Default gate width, m. */
  gateWidth: number;
  start?: Pose;
  /** Point-to-point only: the finish gate (without one the last checkpoint is the finish). */
  finish?: Gate;
  checkpoints: Gate[];
  ramps: Ramp[];
  /** Show this race's ramps in the world even when the race is neither active nor edited. */
  showRamps: boolean;
}

export const LIMITS = {
  name: 80,
  checkpoints: 200,
  ramps: 50,
  gateWidth: { min: 2, max: 60 },
  laps: { min: 1, max: 20 },
  /** Coordinates within this many metres of the origin. */
  coordinate: 1_000_000,
} as const;

export const DEFAULT_GATE_WIDTH = 14;

// ---------------------------------------------------------------- validation

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isNum = (v: unknown, min = -Infinity, max = Infinity): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
export const isIso = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));

/** Errors are collected with their path ("checkpoints[3].width: …"). */
export class Problems {
  readonly list: string[] = [];
  add(path: string, msg: string): void {
    if (this.list.length < 20) this.list.push(`${path}: ${msg}`);
  }
  throwIfAny(what: string): void {
    if (this.list.length) throw new Error(`invalid ${what}: ${this.list.join('; ')}`);
  }
}

export function checkPose(v: unknown, path: string, p: Problems): v is Pose {
  if (!isObj(v)) return (p.add(path, 'not an object'), false);
  const c = LIMITS.coordinate;
  if (!isNum(v.x, -c, c)) p.add(`${path}.x`, 'not a coordinate');
  if (!isNum(v.z, -c, c)) p.add(`${path}.z`, 'not a coordinate');
  if (!isNum(v.yaw, -100, 100)) p.add(`${path}.yaw`, 'not an angle in radians');
  return true;
}

function checkGate(v: unknown, path: string, p: Problems): void {
  if (!checkPose(v, path, p)) return;
  const w = (v as unknown as Gate).width;
  if (w !== undefined && !isNum(w, LIMITS.gateWidth.min, LIMITS.gateWidth.max)) p.add(`${path}.width`, `not ${LIMITS.gateWidth.min}–${LIMITS.gateWidth.max} m`);
  const t = (v as unknown as Gate).tone;
  if (t !== undefined && !GATE_TONES.includes(t)) p.add(`${path}.tone`, 'not warning or danger');
}

export function checkStamp(v: unknown, path: string, p: Problems): void {
  if (!isObj(v)) return p.add(path, 'not an object');
  if (typeof v.format !== 'string' || v.format.length > 80) p.add(`${path}.format`, 'not a string');
  if (!isNum(v.version, 0, 1000)) p.add(`${path}.version`, 'not a number');
  if (typeof v.data !== 'string' || v.data.length > 2000) p.add(`${path}.data`, 'not a string');
  if (v.origin !== undefined && (!isObj(v.origin) || !isNum(v.origin.e0) || !isNum(v.origin.n0))) p.add(`${path}.origin`, 'not { e0, n0 }');
}

/** The common head of every saved object: format, version (1 up to `maxVersion`), id, times and the package. */
export function checkHead(v: Record<string, unknown>, format: string, p: Problems, maxVersion = 1): void {
  if (!isFormat(v.format, format)) p.add('format', `not "${format}"`);
  if (!Number.isInteger(v.version) || !isNum(v.version, 1, maxVersion)) p.add('version', maxVersion === 1 ? 'not 1 (this viewer reads version 1)' : `not 1–${maxVersion} (this viewer reads versions 1 to ${maxVersion})`);
  if (typeof v.id !== 'string' || !isSlug(v.id)) p.add('id', 'not a slug (a–z, 0–9 and -, at most 64)');
  if (!isIso(v.created)) p.add('created', 'not a date');
  if (!isIso(v.updated)) p.add('updated', 'not a date');
  checkStamp(v.package, 'package', p);
}

/** A race file read from storage or about to be written; throws with every problem found. */
export function checkRace(json: unknown): RaceDoc {
  const p = new Problems();
  if (!isObj(json)) throw new Error('invalid race: not an object');
  checkHead(json, RACE_FORMAT, p);
  if (typeof json.name !== 'string' || json.name.trim() === '' || json.name.length > LIMITS.name) p.add('name', `not 1–${LIMITS.name} characters`);
  if (json.kind !== 'sprint' && json.kind !== 'circuit') p.add('kind', 'not sprint or circuit');
  if (!Number.isInteger(json.laps) || !isNum(json.laps, LIMITS.laps.min, LIMITS.laps.max)) p.add('laps', `not ${LIMITS.laps.min}–${LIMITS.laps.max}`);
  if (!isNum(json.gateWidth, LIMITS.gateWidth.min, LIMITS.gateWidth.max)) p.add('gateWidth', `not ${LIMITS.gateWidth.min}–${LIMITS.gateWidth.max} m`);
  if (json.start !== undefined) checkPose(json.start, 'start', p);
  if (json.finish !== undefined) checkGate(json.finish, 'finish', p);
  if (!Array.isArray(json.checkpoints) || json.checkpoints.length > LIMITS.checkpoints) p.add('checkpoints', `not a list of at most ${LIMITS.checkpoints}`);
  else json.checkpoints.forEach((c, i) => checkGate(c, `checkpoints[${i}]`, p));
  if (!Array.isArray(json.ramps) || json.ramps.length > LIMITS.ramps) p.add('ramps', `not a list of at most ${LIMITS.ramps}`);
  else json.ramps.forEach((r, i) => checkRamp(r, `ramps[${i}]`, p));
  if (typeof json.showRamps !== 'boolean') p.add('showRamps', 'not true or false');
  p.throwIfAny('race');
  return { ...json, format: RACE_FORMAT } as unknown as RaceDoc;
}

/** Ids of saved objects (tools/lib/slug.ts). */
export { isSlug };

/** A slug from a name, with a random suffix so two races of the same name do not collide. */
export function slugFor(name: string, rand: () => number = Math.random): string {
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  const tail = Math.floor(rand() * 36 ** 5)
    .toString(36)
    .padStart(5, '0');
  return `${base || 'race'}-${tail}`;
}

/** A new, empty race. */
export function newRace(name: string, stamp: PackageStamp, now = new Date(), rand?: () => number): RaceDoc {
  const t = now.toISOString();
  return { format: RACE_FORMAT, version: RACE_VERSION, id: slugFor(name, rand), name, created: t, updated: t, package: stamp, kind: 'sprint', laps: 1, gateWidth: DEFAULT_GATE_WIDTH, checkpoints: [], ramps: [], showRamps: false };
}

/**
 * The shift (dx, dz) that moves world coordinates made in the frame of `made`
 * into the frame of `now` (x = E − e0, z = −(N − n0), so both are LV95 less an
 * origin), or undefined when the origins are the same or one is unknown.
 */
export function frameShift(made: PackageStamp, now: PackageStamp): { dx: number; dz: number } | undefined {
  if (!made.origin || !now.origin) return undefined;
  const dx = made.origin.e0 - now.origin.e0;
  const dz = now.origin.n0 - made.origin.n0;
  return Math.abs(dx) > 0.005 || Math.abs(dz) > 0.005 ? { dx, dz } : undefined;
}

/** Moves a pose made in the frame of `made` into the frame of `now` (to the centimetre); undefined when nothing moves. */
export function frameMove(made: PackageStamp, now: PackageStamp): (<T extends Pose>(p: T) => T) | undefined {
  const d = frameShift(made, now);
  return d && ((p) => ({ ...p, x: Math.round((p.x + d.dx) * 100) / 100, z: Math.round((p.z + d.dz) * 100) / 100 }));
}

/**
 * The race in the frame of `now`: made on a package with another origin
 * (the single Ticino package, a map of blocks started from another block),
 * its start, gates and ramps move by the difference of the origins and its
 * stamp takes the new origin. Its data stamp stays, so a race made on other
 * data is still told to check its gates. The same race when nothing moves.
 */
export function inFrame(race: RaceDoc, now: PackageStamp): RaceDoc {
  const move = frameMove(race.package, now);
  if (!move) return race;
  return {
    ...race,
    package: { ...race.package, origin: { ...now.origin! } },
    ...(race.start ? { start: move(race.start) } : {}),
    ...(race.finish ? { finish: move(race.finish) } : {}),
    checkpoints: race.checkpoints.map(move),
    ramps: race.ramps.map(move),
  };
}

/**
 * Whether `doc` was made on a package with the same origin and data as `stamp`: '' when it was, else what differs
 * (`origin`: positions will not fit; `data`: the package was rebuilt since, the gates need a check). The game says it
 * in the player's language (`races.mismatch.*`).
 *
 * The data stamp lists each dataset with its years ("swissALTI3D 2021/2022, swissTLM3D 2026"). A world of map blocks
 * lists the years of the blocks loaded, so it has fewer years with fewer blocks, more with more: only a year the race
 * was not made on, of a dataset it was made on, is new data. Stamps of other forms, or without any dataset in common,
 * differ when their text differs.
 */
export function stampDiffers(made: PackageStamp, now: PackageStamp): '' | 'origin' | 'data' {
  if (made.origin && now.origin && (Math.abs(made.origin.e0 - now.origin.e0) > 0.5 || Math.abs(made.origin.n0 - now.origin.n0) > 0.5)) return 'origin';
  if (made.data === now.data) return '';
  const was = dataYears(made.data);
  const is = dataYears(now.data);
  if (!was || !is) return 'data';
  const shared = [...is.keys()].filter((d) => was.has(d));
  if (!shared.length) return 'data';
  return shared.some((d) => [...is.get(d)!].some((y) => !was.get(d)!.has(y))) ? 'data' : '';
}

/** A data stamp's datasets and their years; undefined when it is not of that form. */
function dataYears(data: string): Map<string, Set<string>> | undefined {
  const out = new Map<string, Set<string>>();
  for (const part of data.split(', ')) {
    const p = part.trim();
    const m = /^(.+) (\S+)$/.exec(p);
    if (!m) {
      // a dataset without years (none of it in the loaded blocks)
      if (p && !/\s\d/.test(p)) {
        out.set(p, new Set());
        continue;
      }
      return undefined;
    }
    out.set(m[1]!, new Set(m[2]!.split('/')));
  }
  return out.size ? out : undefined;
}

// ---------------------------------------------------------------- gates

/** The width a gate is drawn and judged with. */
export const gateWidth = (race: Pick<RaceDoc, 'gateWidth'>, g: Gate): number => g.width ?? race.gateWidth;

/** One gate of a run: which checkpoint (−1 the start line, `checkpoints.length` the finish) and on which lap. */
export interface RunGate extends Pose {
  width: number;
  /** Index in `checkpoints`, −1 for the start line (a circuit's finish of a lap), −2 for the finish gate. */
  ref: number;
  lap: number;
  /** The last gate of a lap. */
  lapEnd: boolean;
  tone?: GateTone;
}

/** Why a race cannot be driven: no start, a circuit without a checkpoint, a sprint without a gate. */
export type RaceProblem = 'no-start' | 'circuit-checkpoint' | 'no-gates';

/** Whether a race can be driven (a start and at least one gate to pass): '' when it can, else why. */
export const raceProblem = (race: RaceDoc): RaceProblem | '' => courseProblem(race.kind, !!race.start, race.checkpoints.length, !!race.finish);

/** `raceProblem` from what a race has (a summary knows no more, race-summary.ts). */
export function courseProblem(kind: RaceKind, start: boolean, checkpoints: number, finish: boolean): RaceProblem | '' {
  if (!start) return 'no-start';
  if (kind === 'circuit' && checkpoints < 1) return 'circuit-checkpoint';
  if (kind === 'sprint' && checkpoints < 1 && !finish) return 'no-gates';
  return '';
}

/** `raceProblem` in English words, for servers and logs ('' when the race can be driven); the game shows `races.problem.*`. */
const PROBLEM_TEXT: Readonly<Record<RaceProblem, string>> = { 'no-start': 'it has no start', 'circuit-checkpoint': 'a circuit needs at least one checkpoint', 'no-gates': 'it has no checkpoints and no finish' };
export function playable(race: RaceDoc): string {
  const p = raceProblem(race);
  return p ? PROBLEM_TEXT[p] : '';
}

/** The gates in the order they are passed: per lap the checkpoints, then the start line (circuit) or the finish (sprint). */
export function runGates(race: RaceDoc): RunGate[] {
  const out: RunGate[] = [];
  const laps = race.kind === 'circuit' ? race.laps : 1;
  for (let lap = 0; lap < laps; lap++) {
    race.checkpoints.forEach((g, i) => out.push({ x: g.x, z: g.z, yaw: g.yaw, width: gateWidth(race, g), ref: i, lap, lapEnd: false, ...(g.tone ? { tone: g.tone } : {}) }));
    if (race.kind === 'circuit' && race.start) out.push({ ...race.start, width: race.gateWidth, ref: -1, lap, lapEnd: true });
    else if (race.kind === 'sprint' && race.finish) out.push({ x: race.finish.x, z: race.finish.z, yaw: race.finish.yaw, width: gateWidth(race, race.finish), ref: -2, lap, lapEnd: true });
  }
  if (out.length) out[out.length - 1]!.lapEnd = true;
  return out;
}

/** How the gate at `index` of a run looks: the start line, the finish (the last gate), else a checkpoint in its tone. */
export function runGateLook(gates: readonly RunGate[], index: number): GateLook {
  const g = gates[index]!;
  if (g.ref === -1) return 'start';
  if (g.ref === -2 || index === gates.length - 1) return 'finish';
  return g.tone ?? 'checkpoint';
}

/**
 * Where the car's move from (x0, z0) to (x1, z1) crosses the gate's line
 * forwards: the fraction 0…1 along the move, or undefined. The line is
 * `width` long, centred on the gate and square to its heading; a move that
 * starts exactly on the line does not cross it (the car stands on the start
 * line before a circuit).
 */
export function crossGate(g: Pose & { width: number }, x0: number, z0: number, x1: number, z1: number): number | undefined {
  const fx = -Math.sin(g.yaw);
  const fz = -Math.cos(g.yaw);
  const s0 = (x0 - g.x) * fx + (z0 - g.z) * fz;
  const s1 = (x1 - g.x) * fx + (z1 - g.z) * fz;
  if (!(s0 < 0 && s1 >= 0)) return undefined;
  const t = s0 / (s0 - s1);
  const ix = x0 + (x1 - x0) * t;
  const iz = z0 + (z1 - z0) * t;
  // the lateral offset along the right vector (cos, −sin)
  const lat = (ix - g.x) * Math.cos(g.yaw) - (iz - g.z) * Math.sin(g.yaw);
  return Math.abs(lat) <= g.width / 2 ? t : undefined;
}

// ---------------------------------------------------------------- a run

export type RaceEvent =
  | { type: 'start'; time: number }
  | { type: 'gate'; index: number; lap: number; split: number; delta: number | undefined }
  | { type: 'lap'; lap: number; split: number }
  | { type: 'finish'; time: number; record: boolean; delta: number | undefined }
  | { type: 'missed'; index: number }
  | { type: 'wrong-way' };

export interface BestRun {
  time: number;
  /** Time at each gate of the run, s from the start. */
  splits: number[];
}

/** Metres the car must move before the clock starts. */
export const START_MOVE = 0.3;
/** Seconds of driving away from the next gate before the wrong-way hint. */
const WRONG_WAY_SECONDS = 2.5;

/**
 * One attempt at a race: armed with the car on the start line, running from
 * the moment the car first moves, finished at the last gate. Fed with the
 * car's position after every physics update (`update`); pure, so tests drive
 * it with invented paths.
 */
export class RaceRun {
  readonly race: RaceDoc;
  readonly gates: RunGate[];
  /** The best run compared against (its splits only when they match these gates); see `useBest`. */
  best: BestRun | undefined;
  state: 'armed' | 'running' | 'finished' = 'armed';
  /** Index of the next gate in `gates`. */
  next = 0;
  startedAt: number | undefined;
  finishedIn: number | undefined;
  readonly splits: number[] = [];
  /** The clock started for several people at once (`go`): when this vehicle drove off. */
  private movedAt: number | undefined;
  private together = false;
  private armedAt: { x: number; z: number } | undefined;
  private awaySince: number | undefined;
  private warned = false;

  constructor(race: RaceDoc, best?: BestRun) {
    this.race = race;
    this.gates = runGates(race);
    this.useBest(best);
  }

  /** Compares against `best` from now on (the run's class changed): its splits only when they match these gates. */
  useBest(best: BestRun | undefined): void {
    this.best = best && best.splits.length === this.gates.length ? best : best ? { time: best.time, splits: [] } : undefined;
  }

  get lap(): number {
    return Math.min(this.gates[this.next]?.lap ?? this.gates[this.gates.length - 1]?.lap ?? 0, this.laps - 1);
  }

  get laps(): number {
    return this.race.kind === 'circuit' ? this.race.laps : 1;
  }

  /** Seconds since the clock started (frozen at the finish), undefined before. */
  elapsed(now: number): number | undefined {
    if (this.finishedIn !== undefined) return this.finishedIn;
    return this.startedAt === undefined ? undefined : now - this.startedAt;
  }

  /** "Go" at `t` for a race that several people drive at once: the clock starts now, not when the vehicle first moves. */
  go(t: number): void {
    this.together = true;
    this.state = 'running';
    this.startedAt = t;
  }

  /** The time that this vehicle stood on the line after "go", s: 0 in a race alone, whose clock starts when it first moves. */
  get stood(): number {
    return this.together ? (this.movedAt ?? this.startedAt!) - this.startedAt! : 0;
  }

  /** The vehicle has driven off. */
  get moved(): boolean {
    return this.together ? this.movedAt !== undefined : this.state !== 'armed';
  }

  /**
   * The car moved from (x0, z0) at `t0` to (x1, z1) at `t1` (s); `speed`
   * along its heading (m/s) and `yaw` for the wrong-way hint. Returns what happened.
   */
  update(x0: number, z0: number, t0: number, x1: number, z1: number, t1: number, yaw = 0, speed = 0): RaceEvent[] {
    const out: RaceEvent[] = [];
    if (this.state === 'finished') return out;
    if (this.state === 'armed') {
      this.armedAt ??= { x: x0, z: z0 };
      if (Math.hypot(x1 - this.armedAt.x, z1 - this.armedAt.z) < START_MOVE) return out;
      this.state = 'running';
      // the clock starts when the car first moves: at the start of this step
      this.startedAt = t0;
      out.push({ type: 'start', time: t0 });
    }
    if (this.together && this.movedAt === undefined) {
      this.armedAt ??= { x: x0, z: z0 };
      if (Math.hypot(x1 - this.armedAt.x, z1 - this.armedAt.z) >= START_MOVE) this.movedAt = t0;
    }
    const g = this.gates[this.next];
    if (!g) return out;
    const f = crossGate(g, x0, z0, x1, z1);
    if (f !== undefined) {
      const split = t0 + (t1 - t0) * f - this.startedAt!;
      this.splits.push(split);
      const best = this.best?.splits[this.next];
      const delta = best !== undefined ? split - best : undefined;
      const index = this.next++;
      this.awaySince = undefined;
      this.warned = false;
      if (this.next >= this.gates.length) {
        this.state = 'finished';
        this.finishedIn = split;
        const record = !this.best || split < this.best.time;
        out.push({ type: 'finish', time: split, record, delta: this.best ? split - this.best.time : undefined });
      } else if (g.lapEnd) out.push({ type: 'lap', lap: g.lap + 1, split });
      else out.push({ type: 'gate', index, lap: g.lap, split, delta });
      return out;
    }
    // a later gate passed while the next one was skipped: it does not count, the HUD points back
    const perLap = this.gates.length / this.laps;
    for (let i = this.next + 1; i < Math.min(this.gates.length, this.next + perLap); i++) {
      // (who starts in the second row of a circuit crosses the line at first: no gate is missed)
      if (this.together && this.next === 0 && this.gates[i]!.ref === -1) continue;
      if (crossGate(this.gates[i]!, x0, z0, x1, z1) !== undefined) {
        out.push({ type: 'missed', index: this.next });
        break;
      }
    }
    // driving away from the next gate for a while
    const toGate = Math.atan2(-(g.x - x1), -(g.z - z1));
    const off = Math.abs(Math.atan2(Math.sin(toGate - yaw), Math.cos(toGate - yaw)));
    if (speed > 5 && off > (2 * Math.PI) / 3 && Math.hypot(g.x - x1, g.z - z1) > 30) {
      this.awaySince ??= t1;
      if (!this.warned && t1 - this.awaySince > WRONG_WAY_SECONDS) {
        this.warned = true;
        out.push({ type: 'wrong-way' });
      }
    } else {
      this.awaySince = undefined;
      this.warned = false;
    }
    return out;
  }
}

/** `m:ss.cc` with hundredths, signed for split deltas when `signed`. */
export function formatRaceTime(s: number, signed = false): string {
  const sign = signed ? (s < 0 ? '−' : '+') : s < 0 ? '−' : '';
  const hs = Math.round(Math.abs(s) * 100);
  const m = Math.floor(hs / 6000);
  const rest = (hs % 6000) / 100;
  if (signed && m === 0) return `${sign}${rest.toFixed(2)}`;
  return `${sign}${m}:${rest < 10 ? '0' : ''}${rest.toFixed(2)}`;
}

// ---------------------------------------------------------------- best times

export const RESULT_FORMAT = formatId('race-result');

/** A finished run: its time, when, and the build of the map it was driven on (race-build.ts; absent in runs from before it, or on a map without). */
export interface RunTime {
  time: number;
  at: string;
  build?: RunBuild;
}

/** One vehicle's results: its best run and its last runs, newest first (at most RECENT_RUNS). */
export interface VehicleResults {
  /** The fastest run, whatever the build of the map: a new build deletes no time and starts none again. */
  best?: BestRun & RunTime;
  /** The fastest run on the build of the last run, while `best` is not known to be of that build: shown beside it, and what a list per build would rank. */
  buildBest?: RunTime;
  recent: RunTime[];
}

/**
 * A race class: best times and ghosts are kept apart per vehicle and per
 * trees. `trees`: the trees stood all through the run (drawn, so their
 * trunks stop the vehicle; races always collide with them); a run with the
 * trees switched off, or the aerial imagery's ground (no trees), at any
 * moment races without them. `realistic`: parked cars, street lamps and the
 * like stood and stopped the vehicle (obstacles.ts); absent or false is an
 * arcade run, on a clear road.
 */
export interface RaceClass {
  vehicle: VehicleKind;
  trees: boolean;
  realistic?: boolean;
}

/** The class of runs written before the classes (and the default): the car, with trees, arcade. */
export const DEFAULT_CLASS: Readonly<RaceClass> = { vehicle: 'car', trees: true };

/**
 * A class's key: the vehicle, `-notrees` without trees, `-obs` with the obstacles of a realistic race (`car`,
 * `bike-notrees`, `car-obs`, ...). Short: with a race id of the viewer it must fit a ghost's id (ghost.ts `ghostId`).
 */
export const classKey = (c: RaceClass): string => `${c.vehicle}${c.trees ? '' : '-notrees'}${c.realistic ? '-obs' : ''}`;

/** Two classes are the same (an absent `realistic` is arcade). */
export const sameClass = (a: RaceClass, b: RaceClass): boolean => classKey(a) === classKey(b);

/** The keys a class may have in a result file's `classes`. */
const CLASS_KEY = /^[a-z][a-z0-9]{0,15}(-notrees)?(-obs)?$/;
const CLASSES_MAX = 32;

/**
 * One player's results of a race, per class (`RaceClass`): the top-level `best` and `recent` are the car's with trees,
 * `bike` the motorbike's with trees, `classes` the others by `classKey` (the shape of a version 1 result file).
 */
export interface PlayerResults extends VehicleResults {
  bike?: VehicleResults;
  /** The other classes, by `classKey` (`car-notrees`, ...). */
  classes?: Record<string, VehicleResults>;
}

/** The id of the first local player: the results of files written before the players (version 1) are theirs. */
export const FIRST_PLAYER = 'player-1';
/** At most this many players in one result file. */
export const RESULT_PLAYERS_MAX = 16;
export const RESULT_VERSION = 2;

/**
 * The best runs and the last runs of a race, kept apart from the race so editing it never touches them: per local
 * player (`players`, by the player's id, players.ts), then per class. Version 1 files had one player's results at the
 * top level; `checkResult` reads them as the results of `FIRST_PLAYER`.
 */
export interface ResultDoc {
  format: typeof RESULT_FORMAT;
  version: typeof RESULT_VERSION;
  /** The race's id. */
  id: string;
  created: string;
  updated: string;
  package: PackageStamp;
  players: Record<string, PlayerResults>;
}

export const RECENT_RUNS = 20;

const isRun = (r: unknown): r is RunTime => isObj(r) && isNum(r.time, 0, 86400) && isIso(r.at);

function checkVehicleResults(v: Record<string, unknown>, path: string, p: Problems): void {
  const b = v.best;
  if (b !== undefined) {
    if (!isObj(b) || !isNum(b.time, 0, 86400) || !isIso(b.at) || !Array.isArray(b.splits) || b.splits.length > LIMITS.checkpoints * LIMITS.laps.max + LIMITS.laps.max || !b.splits.every((s) => isNum(s, 0, 86400))) p.add(`${path}best`, 'not { time, splits, at }');
  }
  if (!Array.isArray(v.recent) || v.recent.length > RECENT_RUNS || !v.recent.every(isRun)) p.add(`${path}recent`, `not a list of at most ${RECENT_RUNS} { time, at, build? }`);
}

/** The class results of a checked file without what is broken in their builds: that is unknown, and no reason to refuse the times. */
function readableBuilds(r: VehicleResults): VehicleResults {
  const run = <T extends RunTime>(x: T): T => {
    if (x.build === undefined || isRunBuild(x.build)) return x;
    const { build: _, ...rest } = x;
    return rest as T;
  };
  const { best, buildBest, recent, ...rest } = r;
  return { ...rest, ...(best ? { best: run(best) } : {}), ...(isRun(buildBest) && isRunBuild(buildBest.build) ? { buildBest } : {}), recent: recent.map(run) };
}

/** `readableBuilds` for every class of a player. */
function readablePlayer(r: PlayerResults): PlayerResults {
  return {
    ...readableBuilds(r),
    ...(r.bike ? { bike: readableBuilds(r.bike) } : {}),
    ...(r.classes ? { classes: Object.fromEntries(Object.entries(r.classes).map(([k, c]) => [k, readableBuilds(c)])) } : {}),
  };
}

function checkPlayerResults(v: Record<string, unknown>, path: string, p: Problems): void {
  checkVehicleResults(v, path, p);
  if (v.bike !== undefined) {
    if (isObj(v.bike)) checkVehicleResults(v.bike, `${path}bike.`, p);
    else p.add(`${path}bike`, 'not { best, recent }');
  }
  if (v.classes !== undefined) {
    const c = v.classes;
    if (!isObj(c) || Object.keys(c).length > CLASSES_MAX) p.add(`${path}classes`, `not an object of at most ${CLASSES_MAX} classes`);
    else
      for (const [k, r] of Object.entries(c)) {
        if (!CLASS_KEY.test(k) || k === 'car' || k === 'bike') p.add(`${path}classes.${k}`, 'not a class key');
        else if (isObj(r)) checkVehicleResults(r, `${path}classes.${k}.`, p);
        else p.add(`${path}classes.${k}`, 'not { best, recent }');
      }
  }
}

/** A player's results as stored: only the fields of `PlayerResults`. */
const playerPart = ({ best, buildBest, recent, bike, classes }: Record<string, unknown>): PlayerResults => ({ ...(best !== undefined ? { best } : {}), ...(buildBest !== undefined ? { buildBest } : {}), recent, ...(bike !== undefined ? { bike } : {}), ...(classes !== undefined ? { classes } : {}) }) as PlayerResults;

/** A result file read from storage or about to be written; a version 1 file comes back as version 2, its results `FIRST_PLAYER`'s. Throws with every problem found. */
export function checkResult(json: unknown): ResultDoc {
  const p = new Problems();
  if (!isObj(json)) throw new Error('invalid result: not an object');
  checkHead(json, RESULT_FORMAT, p, RESULT_VERSION);
  if (json.version === 1) {
    checkPlayerResults(json, '', p);
    p.throwIfAny('result');
    const { format: _f, version: _v, id, created, updated, package: stamp } = json;
    return { format: RESULT_FORMAT, version: RESULT_VERSION, id, created, updated, package: stamp, players: { [FIRST_PLAYER]: readablePlayer(playerPart(json)) } } as ResultDoc;
  }
  const players = json.players;
  if (!isObj(players) || Object.keys(players).length > RESULT_PLAYERS_MAX) p.add('players', `not an object of at most ${RESULT_PLAYERS_MAX} players`);
  else
    for (const [k, v] of Object.entries(players)) {
      if (!isSlug(k)) p.add(`players.${k.slice(0, 40)}`, 'not a player id');
      else if (isObj(v)) checkPlayerResults(v, `players.${k}.`, p);
      else p.add(`players.${k}`, 'not { best, recent }');
    }
  p.throwIfAny('result');
  return { ...json, format: RESULT_FORMAT, players: Object.fromEntries(Object.entries(players as Record<string, PlayerResults>).map(([k, r]) => [k, readablePlayer(r)])) } as unknown as ResultDoc;
}

/** A player's results in a result file, undefined when the player has none. */
export const playerResults = (doc: Readonly<ResultDoc> | undefined, player: string): PlayerResults | undefined => (doc && Object.hasOwn(doc.players, player) ? doc.players[player] : undefined);

/** A class's results of one player. */
export function classResults(r: PlayerResults | undefined, c: RaceClass): VehicleResults | undefined {
  const key = classKey(c);
  return key === 'car' ? r : key === 'bike' ? r?.bike : r?.classes?.[key];
}

/** The fastest best run of a class over all players of a result file (the race's ghost is of that run). */
export function fastestBest(doc: Readonly<ResultDoc> | undefined, c: RaceClass): VehicleResults['best'] {
  let out: VehicleResults['best'];
  for (const r of Object.values(doc?.players ?? {})) {
    const b = classResults(r, c)?.best;
    if (b && (!out || b.time < out.time)) out = b;
  }
  return out;
}

/** The class of a key (`classKey`). */
const classOfKey = (key: string): RaceClass => ({ vehicle: key.split('-')[0] as VehicleKind, trees: !key.includes('-notrees'), ...(key.endsWith('-obs') ? { realistic: true } : {}) });

/**
 * `buildBest` made again from `runs`, all that are known, also those that leave `recent`: the fastest on the build of
 * the last run whose build is known in full; none without such a run or when `best` is of that build.
 */
function setBuildBest(r: VehicleResults, runs: readonly (RunTime | undefined)[], c: RaceClass): void {
  delete r.buildBest;
  let last: RunTime | undefined;
  for (const run of runs) if (run?.build && isWholeBuild(run.build) && (!last || Date.parse(run.at) > Date.parse(last.at))) last = run;
  if (!last || compareBuilds(r.best?.build, last.build, c) === 'same') return;
  for (const run of runs) if (run && compareBuilds(run.build, last.build, c) === 'same' && (!r.buildBest || run.time < r.buildBest.time)) r.buildBest = { time: run.time, at: run.at, build: run.build! };
}

/** The results after a finished run of `player` in class `c`: a new best for them in that class when faster (or their first), whatever build of the map the old one is of (`build`: this run's). Returns the new document and whether it is their record. */
export function addResult(prev: ResultDoc | undefined, raceId: string, stamp: PackageStamp, time: number, splits: readonly number[], now = new Date(), c: RaceClass = DEFAULT_CLASS, player: string = FIRST_PLAYER, build?: RunBuild): { doc: ResultDoc; record: boolean } {
  const at = now.toISOString();
  const doc: ResultDoc = prev ? structuredClone(prev) : { format: RESULT_FORMAT, version: RESULT_VERSION, id: raceId, created: at, updated: at, package: stamp, players: {} };
  doc.updated = at;
  // milliseconds are kept (a full best run of every class fits the store's limit)
  const ms = (s: number) => Math.round(s * 1000) / 1000;
  time = ms(time);
  splits = splits.map(ms);
  const mine: PlayerResults = Object.hasOwn(doc.players, player) ? doc.players[player]! : (doc.players[player] = { recent: [] });
  const key = classKey(c);
  const r: VehicleResults = key === 'car' ? mine : key === 'bike' ? (mine.bike ??= { recent: [] }) : ((mine.classes ??= {})[key] ??= { recent: [] });
  const run: RunTime = { time, at, ...(build ? { build } : {}) };
  const candidates = [run, r.best, r.buildBest, ...r.recent];
  r.recent = [run, ...r.recent].slice(0, RECENT_RUNS);
  const record = !r.best || time < r.best.time;
  if (record) r.best = { ...run, splits: [...splits] };
  setBuildBest(r, candidates, c);
  return { doc, record };
}

/** Two results of one class as one: the faster best, the last runs of both by date (newest first, at most RECENT_RUNS), each with its build. */
function mergeVehicle(a: VehicleResults | undefined, b: VehicleResults | undefined, c: RaceClass): VehicleResults | undefined {
  if (!a || !b) return a ?? b;
  const best = !a.best ? b.best : !b.best || a.best.time <= b.best.time ? a.best : b.best;
  const recent = [...a.recent, ...b.recent].sort((x, y) => Date.parse(y.at) - Date.parse(x.at)).slice(0, RECENT_RUNS);
  const merged: VehicleResults = { ...(best ? { best } : {}), recent };
  setBuildBest(merged, [a, b].flatMap((r) => [r.best, r.buildBest, ...r.recent]), c);
  return merged;
}

/** The results with player `from`'s runs given to player `into` (the best of both and the recent runs of both per class) and `from` gone. */
export function mergePlayerResults(doc: Readonly<ResultDoc>, from: string, into: string, now = new Date()): ResultDoc {
  const out = structuredClone(doc) as ResultDoc;
  if (from === into || !Object.hasOwn(out.players, from)) return out;
  const a = Object.hasOwn(out.players, into) ? out.players[into] : undefined;
  const b = out.players[from]!;
  delete out.players[from];
  const merged: PlayerResults = { recent: [] };
  const car = mergeVehicle(a, b, classOfKey('car'));
  if (car?.best) merged.best = car.best;
  if (car?.buildBest) merged.buildBest = car.buildBest;
  merged.recent = car?.recent ?? [];
  const bike = mergeVehicle(a?.bike, b?.bike, classOfKey('bike'));
  if (bike) merged.bike = bike;
  const keys = new Set([...Object.keys(a?.classes ?? {}), ...Object.keys(b.classes ?? {})]);
  for (const k of keys) {
    const m = mergeVehicle(a?.classes?.[k], b.classes?.[k], classOfKey(k));
    if (m) (merged.classes ??= {})[k] = m;
  }
  out.players[into] = merged;
  out.updated = now.toISOString();
  return out;
}
