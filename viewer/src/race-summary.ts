/**
 * The digest of a stored race (pure, no DOM, no three.js): what the races list and the start flags need, so that many
 * races show without reading them whole (`UserStore.raceSummaries`). A server makes one from each race it stores with
 * `raceDigest` and answers which races start in a box of the map from the digests alone; an SQL store keeps the start's
 * LV95 coordinates (`digestLv95`) in indexed columns. Not to be confused with races.ts `RaceSummary`, a row of the list.
 */
import { RACE_TOP_SPEED_KMH } from './car-specs.ts';
import { estimateRace } from './race-estimate.ts';
import { checkPose, checkStamp, courseProblem, frameMove, frameShift, isIso, isNum, isObj, isSlug, LIMITS, Problems, type PackageStamp, type Pose, type RaceDoc, type RaceKind, type RaceProblem } from './race-model.ts';
import type { PlacedCourse } from './race-places-at.ts';

export interface RaceDigest {
  id: string;
  name: string;
  kind: RaceKind;
  laps: number;
  updated: string;
  /** The package the race was made on: `start` and `next` are in its frame. */
  package: PackageStamp;
  /** Room for the world of a race that is not in LV95; not used yet. */
  frame?: string;
  gateWidth: number;
  /** The numbers of checkpoints and of ramps. */
  gates: number;
  ramps: number;
  start?: Pose;
  /** The first gate after the start: it tells which road the start stands on. */
  next?: Pose;
  /** The race has a finish gate. */
  finish: boolean;
  /**
   * Where the checkpoints stand, in their order, then the finish if there is one: `[x, z]` to the metre, in the frame of
   * `package`. For the places of the race (own-race-places.ts). Digests from before this field have none.
   */
  way?: [x: number, z: number][];
  showRamps: boolean;
  /** Length (all laps), m, and estimated time, s, along straight lines from gate to gate; none without a start or a gate. */
  length?: number;
  seconds?: number;
}

/** A box of the map in LV95, m, its edges included. */
export interface RaceBox {
  minE: number;
  minN: number;
  maxE: number;
  maxN: number;
}

/** Which races `UserStore.raceSummaries` gives: all of them, or those that start inside a box. */
export interface RaceQuery {
  box?: RaceBox;
}

const poseOf = ({ x, z, yaw }: Pose): Pose => ({ x, z, yaw });

/** The first gate after the start. */
const nextGate = (r: RaceDoc): Pose | undefined => r.checkpoints[0] ?? (r.kind === 'sprint' ? r.finish : undefined);

/** A race's digest without its way, length and time (quick: the list asks for the edited race's in every frame). */
export function raceFacts(r: RaceDoc): RaceDigest {
  const next = nextGate(r);
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    laps: r.laps,
    updated: r.updated,
    package: r.package,
    gateWidth: r.gateWidth,
    gates: r.checkpoints.length,
    ramps: r.ramps.length,
    ...(r.start ? { start: poseOf(r.start) } : {}),
    ...(next ? { next: poseOf(next) } : {}),
    finish: !!r.finish,
    showRamps: r.showRamps,
  };
}

/** The digest of a race. */
export function raceDigest(r: RaceDoc): RaceDigest {
  const e = estimateRace(r, RACE_TOP_SPEED_KMH);
  const way = [...r.checkpoints, ...(r.finish ? [r.finish] : [])].map(({ x, z }): [number, number] => [Math.round(x), Math.round(z)]);
  return { ...raceFacts(r), way, ...(e ? { length: Math.round(e.length * 10) / 10, seconds: Math.round(e.seconds * 100) / 100 } : {}) };
}

/** Why the race cannot be driven (race-model.ts `raceProblem`). */
export const digestProblem = (d: RaceDigest): RaceProblem | '' => courseProblem(d.kind, !!d.start, d.gates, d.finish);

/** The digest in the frame of `now` (race-model.ts `inFrame`). */
export function digestInFrame(d: RaceDigest, now: PackageStamp): RaceDigest {
  const move = frameMove(d.package, now);
  if (!move) return d;
  const { dx, dz } = frameShift(d.package, now)!;
  return {
    ...d,
    package: { ...d.package, origin: { ...now.origin! } },
    ...(d.start ? { start: move(d.start) } : {}),
    ...(d.next ? { next: move(d.next) } : {}),
    ...(d.way ? { way: d.way.map(([x, z]): [number, number] => [Math.round(x + dx), Math.round(z + dz)]) } : {}),
  };
}

/** Where the race goes, as its document says it (race-places-at.ts `racePlaces`); undefined when the digest does not know it. */
export function digestCourse({ package: made, kind, start, gates, finish, way }: RaceDigest): PlacedCourse | undefined {
  if (!way) return undefined;
  const points = way.map(([x, z]) => ({ x, z }));
  return { package: made, kind, checkpoints: points.slice(0, gates), ...(start ? { start } : {}), ...(finish ? { finish: points[gates]! } : {}) };
}

/** Where the race starts in LV95, m; undefined without a start, or when its package names no origin. */
export function digestLv95({ start, package: { origin } }: RaceDigest): { e: number; n: number } | undefined {
  return start && origin && { e: origin.e0 + start.x, n: origin.n0 - start.z };
}

/** Whether a query gives this race. */
export function inQuery(d: RaceDigest, { box }: RaceQuery): boolean {
  if (!box) return true;
  const at = digestLv95(d);
  return !!at && at.e >= box.minE && at.e <= box.maxE && at.n >= box.minN && at.n <= box.maxN;
}

/** A box as the storage API writes it ("minE,minN,maxE,maxN") and back; undefined when it is not one. */
export const boxText = (b: RaceBox): string => [b.minE, b.minN, b.maxE, b.maxN].join(',');
export function parseBox(text: string): RaceBox | undefined {
  const n = text.split(',').map((s) => (s.trim() ? Number(s) : NaN));
  if (n.length !== 4 || !n.every(Number.isFinite)) return undefined;
  const [minE, minN, maxE, maxN] = n as [number, number, number, number];
  return { minE, minN, maxE, maxN };
}

/** A digest that comes from a server or a file; throws with every problem found. */
export function checkDigest(json: unknown): RaceDigest {
  const p = new Problems();
  if (!isObj(json)) throw new Error('invalid race summary: not an object');
  if (typeof json.id !== 'string' || !isSlug(json.id)) p.add('id', 'not a slug');
  if (typeof json.name !== 'string' || json.name.trim() === '' || json.name.length > LIMITS.name) p.add('name', `not 1–${LIMITS.name} characters`);
  if (json.kind !== 'sprint' && json.kind !== 'circuit') p.add('kind', 'not sprint or circuit');
  if (!Number.isInteger(json.laps) || !isNum(json.laps, LIMITS.laps.min, LIMITS.laps.max)) p.add('laps', 'not a number of laps');
  if (!isIso(json.updated)) p.add('updated', 'not a date');
  checkStamp(json.package, 'package', p);
  if (json.frame !== undefined && (typeof json.frame !== 'string' || json.frame.length > 80)) p.add('frame', 'not a string');
  if (!isNum(json.gateWidth, LIMITS.gateWidth.min, LIMITS.gateWidth.max)) p.add('gateWidth', 'not a gate width');
  for (const [k, max] of [['gates', LIMITS.checkpoints], ['ramps', LIMITS.ramps]] as const) if (!Number.isInteger(json[k]) || !isNum(json[k], 0, max)) p.add(k, `not 0–${max}`);
  for (const k of ['start', 'next']) if (json[k] !== undefined) checkPose(json[k], k, p);
  for (const k of ['finish', 'showRamps']) if (typeof json[k] !== 'boolean') p.add(k, 'not true or false');
  if (json.way !== undefined) {
    const at = (v: unknown): boolean => isNum(v, -LIMITS.coordinate, LIMITS.coordinate);
    const { way } = json;
    if (!Array.isArray(way) || way.length !== Number(json.gates) + Number(json.finish) || !way.every((p) => Array.isArray(p) && p.length === 2 && p.every(at))) p.add('way', 'not the places of the checkpoints and the finish');
  }
  for (const k of ['length', 'seconds']) if (json[k] !== undefined && !isNum(json[k], 0)) p.add(k, 'not a number');
  p.throwIfAny('race summary');
  return json as unknown as RaceDigest;
}
