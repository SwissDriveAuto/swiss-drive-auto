/**
 * Saved races, results and ghosts with only the fields that their formats have (pure, no DOM). The checks of
 * user-store.ts look at the known fields and keep the others, so that an older game on the same computer does not delete
 * what a newer one saved. A server that stores or shows documents of strangers must not keep them: they could hold any data.
 */
import type { GhostDoc } from './ghost.ts';
import type { PackageStamp, Pose, RaceDoc, ResultDoc, VehicleResults } from './race-model.ts';
import type { RunBuild } from './race-build.ts';
import type { Boost, Ramp } from './ramp.ts';
import type { Collection } from './user-store.ts';

type Keep<T> = (value: T) => T;
/** For each field of `T` what it keeps of it: a new field without a line here does not compile. */
type Fields<T> = { readonly [K in keyof T]-?: Keep<NonNullable<T[K]>> };

/** A text, a number or a yes and no, which the check has read. */
const plain = <T extends string | number | boolean>(value: T): T => value;
/** A date, written again: the check takes all that `Date.parse` reads, also a sentence with a number in it. */
const date: Keep<string> = (text) => new Date(text).toISOString();
/** A run's build: the check reads all of it and drops one with anything else in it. */
const build: Keep<RunBuild> = (value) => value;
const list = <T>(keep: Keep<T>): Keep<T[]> => (values) => values.map(keep);
const each = <T>(keep: Keep<T>): Keep<Record<string, T>> => (values) => Object.fromEntries(Object.entries(values).map(([key, v]) => [key, keep(v)]));

function only<T extends object>(fields: Fields<T>): Keep<T> {
  const known = Object.entries(fields) as [string, Keep<unknown>][];
  return (value) => {
    const has = value as Record<string, unknown>;
    return Object.fromEntries(known.filter(([key]) => Object.hasOwn(has, key) && has[key] !== undefined).map(([key, keep]) => [key, keep(has[key])])) as T;
  };
}

/** The longest list of datasets in a stamp; a longer one ends after a whole dataset. The maps of today have at most a third of this. */
export const STAMP_DATA_MAX = 1000;
/** The longest format id in a stamp. */
export const STAMP_FORMAT_MAX = 40;

const datasets: Keep<string> = (text) => {
  if (text.length <= STAMP_DATA_MAX) return text;
  const end = text.lastIndexOf(', ', STAMP_DATA_MAX);
  return end < 0 ? '' : text.slice(0, end);
};

const stamp = only<PackageStamp>({ format: (text) => text.slice(0, STAMP_FORMAT_MAX), version: plain, origin: only({ e0: plain, n0: plain }), data: datasets });
const pose = { x: plain, z: plain, yaw: plain } satisfies Fields<Pose>;
const gate = only<RaceDoc['checkpoints'][number]>({ ...pose, width: plain, tone: plain });
const ramp = only<Ramp>({ ...pose, length: plain, width: plain, angle: plain, boost: only<Boost>({ mode: plain, value: plain }) });
const head = { format: plain, version: plain, id: plain, created: date, updated: date, package: stamp } as const;

const race = only<RaceDoc>({ ...head, name: plain, kind: plain, laps: plain, gateWidth: plain, start: only<Pose>(pose), finish: gate, checkpoints: list(gate), ramps: list(ramp), showRamps: plain });

const run = { time: plain, at: date, build } as const;
const vehicle = {
  best: only<NonNullable<VehicleResults['best']>>({ ...run, splits: list<number>(plain) }),
  buildBest: only<NonNullable<VehicleResults['buildBest']>>(run),
  recent: list(only<VehicleResults['recent'][number]>(run)),
} satisfies Fields<VehicleResults>;
const vehicleResults = only<VehicleResults>(vehicle);
const result = only<ResultDoc>({ ...head, players: each(only<ResultDoc['players'][string]>({ ...vehicle, bike: vehicleResults, classes: each(vehicleResults) })) });

const ghost = only<GhostDoc>({ ...head, vehicle: plain, trees: plain, realistic: plain, time: plain, rate: plain, count: plain, data: plain });

const KNOWN = { races: race, drafts: race, results: result, ghosts: ghost } satisfies Partial<Record<Collection, (value: never) => unknown>>;

/** The collections that `knownFields` knows: those of the races. */
export type RaceCollection = keyof typeof KNOWN;

/** A document as its check returned it (`checkRace`, `checkResult`, `checkGhost`), without the fields that its format does not have. Dates are written as `toISOString` does, and the texts of the map stamp are cut to a sensible length. */
export const knownFields = <T extends RaceDoc | ResultDoc | GhostDoc>(collection: RaceCollection, checked: T): T => (KNOWN[collection] as unknown as Keep<T>)(checked);
