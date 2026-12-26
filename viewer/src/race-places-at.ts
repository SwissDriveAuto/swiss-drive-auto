/**
 * Computes where a race is (race-places.ts `RacePlaces`): the municipality and the canton of its start, its checkpoints
 * and its finish. Only of the gates themselves: nothing says which road is between them, and a missing town is better
 * than a wrong one. No page and no three.js: the entry `./race-places` of the package, for servers too. It brings the
 * borders (municipality-at.ts, 400 KB), so the game loads it only when it needs it (own-race-places.ts).
 */
import { PLACE_KINDS, type PlacesFile } from '../../tools/map/world/nav-format.ts';
import { countryAt, municipalityAt } from './municipality-at.ts';
import type { Pose, RaceDoc } from './race-model.ts';
import type { EndPlace, PlaceName, RacePlaces } from './race-places.ts';

export { readBorders } from './municipality-at.ts';
export type { EndPlace, PlaceName, RacePlaces };

/** To raise when the places of the same race are computed in another way: a host that stores them then makes older ones again. */
export const PLACES_VERSION = 1;

/** A settlement of a places file, LV95. */
export interface Settlement {
  name: string;
  e: number;
  n: number;
  /** The class by inhabitants, 0 to 6; 3 has 1000. */
  rank: number;
}

/** What the places are made from: a race, or its digest (race-summary.ts `digestCourse`). */
export type PlacedCourse = Pick<RaceDoc, 'package' | 'kind'> & Record<'checkpoints', readonly Point[]> & Partial<Record<'start' | 'finish', Point>>;
type Point = Pick<Pose, 'x' | 'z'>;
interface Lv95 {
  e: number;
  n: number;
}

/** A town abroad is at most this far, m, and has at least this rank. */
const TOWN = { reach: 3000, rank: 3 };
/** A settlement at an end of the race. */
const VILLAGE_REACH = 1000;

/** A places file that names its origin, for example a map's place overview. */
export type SettlementFile = Required<Pick<PlacesFile, 'origin' | 'places'>>;

/** The settlements of a places file: its towns and localities. */
export function settlementsOf({ origin, places }: SettlementFile): Settlement[] {
  const isSettlement = (kind: number): boolean => PLACE_KINDS[kind] === 'town' || PLACE_KINDS[kind] === 'locality';
  return places.filter(([, kind]) => isSettlement(kind)).map(([name, , x, z, rank]) => ({ name, e: origin.e0 + x, n: origin.n0 - z, rank }));
}

function nearest(all: readonly Settlement[], at: Lv95, reach: number, fits: (s: Settlement) => boolean): Settlement | undefined {
  let best: Settlement | undefined;
  let bestD = reach;
  for (const s of all) {
    // (quick: most are far away)
    if (Math.abs(s.n - at.n) > bestD || Math.abs(s.e - at.e) > bestD) continue;
    const d = Math.hypot(s.e - at.e, s.n - at.n);
    if (d <= bestD && fits(s)) [best, bestD] = [s, d];
  }
  return best;
}

function placeAt(at: Lv95, settlements: readonly Settlement[]): PlaceName {
  const m = municipalityAt(at);
  if (m) return { town: m.name, ...(m.canton ? { canton: m.canton } : {}), country: m.country };
  const country = countryAt(at);
  // on a lake of Switzerland: no town, never the nearest one
  const town = country === 'CH' ? undefined : nearest(settlements, at, TOWN.reach, (s) => s.rank >= TOWN.rank && !municipalityAt(s))?.name;
  return { ...(town ? { town } : {}), ...(country ? { country } : {}) };
}

function endAt(at: Lv95, settlements: readonly Settlement[]): EndPlace {
  const place = placeAt(at, settlements);
  // (of the same municipality: the next village may lie across the border)
  const home = municipalityAt(at)?.name;
  const village = nearest(settlements, at, VILLAGE_REACH, (s) => municipalityAt(s)?.name === home)?.name;
  return village && village !== place.town ? { ...place, village } : place;
}

const same = (a: PlaceName, b: PlaceName): boolean => a.town === b.town && a.canton === b.canton && a.country === b.country;

/** The places of a race; undefined without a start, or when its package names no origin. Without `settlements` there is no village and no town abroad. */
export function racePlaces(course: PlacedCourse, settlements: readonly Settlement[]): RacePlaces | undefined {
  const steps = placing(course, settlements);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** `racePlaces` in small steps, for a page that must not stop: `rest` is awaited after each gate, and ends the work when it answers false (then undefined). */
export async function racePlacesInSteps(course: PlacedCourse, settlements: readonly Settlement[], rest: () => Promise<boolean | void>): Promise<RacePlaces | undefined> {
  const steps = placing(course, settlements);
  let step = steps.next();
  for (; !step.done; step = steps.next()) if ((await rest()) === false) return undefined;
  return step.value;
}

function* placing({ package: { origin }, kind, start, checkpoints, finish }: PlacedCourse, settlements: readonly Settlement[]): Generator<undefined, RacePlaces | undefined> {
  if (!start || !origin) return undefined;
  const point = (p: Point): Lv95 => ({ e: origin.e0 + p.x, n: origin.n0 - p.z });
  const from = point(start);
  const between = checkpoints.map(point);
  const to = kind === 'sprint' && finish ? point(finish) : undefined;
  const gates: PlaceName[] = [];
  for (const at of [from, ...between, ...(to ? [to] : [])]) {
    const place = placeAt(at, settlements);
    if (Object.keys(place).length && !gates.some((g) => same(g, place))) gates.push(place);
    yield;
  }
  const out: RacePlaces = { start: endAt(from, settlements), gates };
  if (to) out.finish = endAt(to, settlements);
  else if (between.length) {
    const far = (p: Lv95): number => Math.hypot(p.e - from.e, p.n - from.n);
    const farthest = placeAt(between.reduce((a, b) => (far(b) > far(a) ? b : a)), settlements);
    if (farthest.town && !same(farthest, out.start)) out.farthest = farthest;
  }
  return out;
}
