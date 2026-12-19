/**
 * A race's course and its presentation (pure, server-safe): what changes a
 * time and what does not, so a host that keeps leaderboards can tell a
 * rename from a new layout.
 *
 * - **Course**: the kind, the laps (circuit), the start pose, the finish gate,
 *   the checkpoints in order with their widths, the ramps with their geometry
 *   and boost.
 * - **Presentation**: the name, the checkpoints' and the finish's tones
 *   (colours), whether the ramps always show.
 *
 * `sameLayout` says whether a changed course still races like the one before
 * ("a few metres"): a host keeps one leaderboard for courses that pass it.
 */
import { gateWidth, runGates, type Gate, type Pose, type RaceDoc, type RaceKind } from './race-model.ts';
import type { Boost } from './ramp.ts';

/** How far the start and the finish may move and the board stays, m. */
export const LAYOUT_MOVE_TOLERANCE = 10;
/** How much the course's road length (all laps) may change and the board stays, m. */
export const LAYOUT_LENGTH_TOLERANCE = 10;
/** How far the start may turn and the board stays, radians (45°): a start turned round is another race. */
export const LAYOUT_TURN_TOLERANCE = Math.PI / 4;

/** A position in LV95 (m) with a heading (radians), as the course keeps it. */
export interface CoursePose {
  e: number;
  n: number;
  yaw: number;
}

export interface CourseGate extends CoursePose {
  width: number;
}

export interface CourseRamp extends CoursePose {
  length: number;
  width: number;
  angle: number;
  boost: Boost;
}

/** The course of a race: everything that changes a time, in a canonical form (`courseOf`). */
export interface Course {
  kind: RaceKind;
  laps: number;
  /** A circuit's start is also its lap line, judged at the race's default width. */
  start: CoursePose | (CoursePose & { width: number }) | null;
  finish: CourseGate | null;
  checkpoints: CourseGate[];
  ramps: CourseRamp[];
}

const cm = (v: number): number => Math.round(v * 100) / 100 + 0;
/** The heading in [−π, π), to 0.001 rad. */
const angle = (yaw: number): number => {
  const a = yaw - 2 * Math.PI * Math.floor((yaw + Math.PI) / (2 * Math.PI));
  return Math.round(a * 1000) / 1000 + 0;
};

/**
 * The race's course in a canonical form: positions in LV95 (the package origin
 * added, so a race moved into another frame by `inFrame` keeps its course),
 * rounded to 1 cm, headings to 0.001 rad in [−π, π), widths resolved, the ramps
 * sorted (their order does not change a drive), the laps 1 for a sprint.
 */
export function courseOf(race: RaceDoc): Course {
  const e0 = race.package.origin?.e0 ?? 0;
  const n0 = race.package.origin?.n0 ?? 0;
  const pose = (p: Pose): CoursePose => ({ e: cm(p.x + e0), n: cm(n0 - p.z), yaw: angle(p.yaw) });
  const gate = (g: Gate): CourseGate => ({ ...pose(g), width: cm(gateWidth(race, g)) });
  const ramps = race.ramps
    .map((r): CourseRamp => ({ ...pose(r), length: cm(r.length), width: cm(r.width), angle: cm(r.angle), boost: { mode: r.boost.mode, value: cm(r.boost.value) } }))
    .sort((a, b) => a.e - b.e || a.n - b.n || a.yaw - b.yaw || a.length - b.length);
  return {
    kind: race.kind,
    laps: race.kind === 'circuit' ? race.laps : 1,
    start: race.start ? { ...pose(race.start), ...(race.kind === 'circuit' ? { width: cm(race.gateWidth) } : {}) } : null,
    finish: race.kind === 'sprint' && race.finish ? gate(race.finish) : null,
    checkpoints: race.checkpoints.map(gate),
    ramps,
  };
}

/** The course as a stable string: two races with the same key race the same (a host may hash it). */
export const courseKey = (race: RaceDoc): string => JSON.stringify(courseOf(race));

/**
 * `published` with the presentation of `saved` (the name, the tones, whether
 * the ramps always show), when both have the same course; undefined when the
 * courses differ (the tones belong to the checkpoints).
 */
export function withPresentation(published: RaceDoc, saved: RaceDoc): RaceDoc | undefined {
  if (courseKey(published) !== courseKey(saved)) return undefined;
  const tone = <G extends Gate>(g: G, from: Gate | undefined): G => {
    const { tone: _old, ...rest } = g;
    return (from?.tone ? { ...rest, tone: from.tone } : rest) as G;
  };
  return {
    ...published,
    name: saved.name,
    showRamps: saved.showRamps,
    checkpoints: published.checkpoints.map((g, i) => tone(g, saved.checkpoints[i])),
    ...(published.finish ? { finish: tone(published.finish, saved.finish) } : {}),
  };
}

/** A road route's length from one gate to the next, m; undefined when the road graph has none. */
export type LegLength = (a: Pose, b: Pose) => number | undefined;

/**
 * The length of a leg as the designer draws it, m: from gate `a` along the road route's line (`pts`: x, z, y per
 * point) to gate `b`. A route runs between the road points nearest the gates, so this adds the way from a gate off the
 * road to its route and back, and is never shorter than the straight line from `a` to `b`.
 */
export function drawnLength(a: Pose, pts: ArrayLike<number>, b: Pose): number {
  let total = 0;
  let x = a.x;
  let z = a.z;
  for (let i = 0; i + 2 < pts.length; i += 3) {
    total += Math.hypot(pts[i]! - x, pts[i + 1]! - z);
    x = pts[i]!;
    z = pts[i + 1]!;
  }
  return total + Math.hypot(b.x - x, b.z - z);
}

/**
 * The course's road length, m: the road routes from the start through every
 * gate to the finish, all laps (the legs the designer draws and the estimate
 * drives, `drawnLength`), at their full length, a detour included. Undefined without a start
 * or a gate, or when a leg has no road route. Each leg is routed once (a circuit's laps repeat
 * the same legs). Two lengths can only be compared when they were measured on the same road
 * graph: measure both courses in one go, never against a length stored earlier.
 */
export function courseLength(race: RaceDoc, leg: LegLength): number | undefined {
  if (!race.start) return undefined;
  const gates = runGates(race);
  if (!gates.length) return undefined;
  const legs = new Map<string, number | undefined>();
  const once = (a: Pose, b: Pose): number | undefined => {
    const key = `${a.x},${a.z},${a.yaw}|${b.x},${b.z},${b.yaw}`;
    if (!legs.has(key)) legs.set(key, leg(a, b));
    return legs.get(key);
  };
  let prev: Pose = race.start;
  let total = 0;
  for (const g of gates) {
    const l = once(prev, g);
    if (l === undefined || !Number.isFinite(l)) return undefined;
    total += l;
    prev = g;
  }
  return total;
}

/** Why a changed course is a new layout. */
export type LayoutChange = 'kind' | 'laps' | 'ramps' | 'start' | 'finish' | 'length' | 'no-length';

export type LayoutVerdict = { same: true } | { same: false; reason: LayoutChange };

const dist = (a: CoursePose, b: CoursePose): number => Math.hypot(a.e - b.e, a.n - b.n);
const turn = (a: number, b: number): number => Math.abs(angle(a - b));

/** Where a sprint ends: its finish gate, else its last checkpoint. */
const sprintEnd = (c: Course): CoursePose | undefined => c.finish ?? c.checkpoints.at(-1);

/**
 * Whether `after` still races like `before`, so their times belong on one
 * leaderboard (decision d): an equal course always does; else the same kind,
 * laps and ramps, the start moved at most `LAYOUT_MOVE_TOLERANCE` and turned at
 * most `LAYOUT_TURN_TOLERANCE`, a sprint's end moved at most
 * `LAYOUT_MOVE_TOLERANCE`, and the road lengths (`courseLength`, both measured
 * on the same map) within `LAYOUT_LENGTH_TOLERANCE`. Checkpoints may be moved,
 * inserted, removed and widened: the length decides. An unknown length is a new
 * layout.
 */
export function sameLayout(before: RaceDoc, after: RaceDoc, lengths: { before?: number; after?: number }): LayoutVerdict {
  const a = courseOf(before);
  const b = courseOf(after);
  if (JSON.stringify(a) === JSON.stringify(b)) return { same: true };
  if (a.kind !== b.kind) return { same: false, reason: 'kind' };
  if (a.laps !== b.laps) return { same: false, reason: 'laps' };
  if (JSON.stringify(a.ramps) !== JSON.stringify(b.ramps)) return { same: false, reason: 'ramps' };
  if (!a.start || !b.start || dist(a.start, b.start) > LAYOUT_MOVE_TOLERANCE || turn(a.start.yaw, b.start.yaw) > LAYOUT_TURN_TOLERANCE) return { same: false, reason: 'start' };
  if (a.kind === 'sprint') {
    const ea = sprintEnd(a);
    const eb = sprintEnd(b);
    if (!ea || !eb || dist(ea, eb) > LAYOUT_MOVE_TOLERANCE) return { same: false, reason: 'finish' };
  }
  const { before: la, after: lb } = lengths;
  if (la === undefined || lb === undefined || !Number.isFinite(la) || !Number.isFinite(lb)) return { same: false, reason: 'no-length' };
  if (Math.abs(la - lb) > LAYOUT_LENGTH_TOLERANCE) return { same: false, reason: 'length' };
  return { same: true };
}

/**
 * Whether the player's own best times of a race start again when `after` is saved over `before` (owner, 2026-12-19:
 * a race edited into another course, one more lap for example, is a new race): `sameLayout` with both lengths measured
 * now by `measure`, except a change whose length cannot be measured (`no-length`, the road graph not loaded), which
 * keeps the times.
 */
export function timesRestart(before: RaceDoc, after: RaceDoc, measure: (race: RaceDoc) => number | undefined): boolean {
  if (courseKey(before) === courseKey(after)) return false;
  const v = sameLayout(before, after, { before: measure(before), after: measure(after) });
  return !v.same && v.reason !== 'no-length';
}
