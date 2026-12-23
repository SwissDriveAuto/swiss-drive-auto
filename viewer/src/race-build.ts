/**
 * Which build of the map a race run was driven on (pure, no DOM): the ids of the layers that can change a race
 * (tools/map/world/race-build.ts), for each block the run went through. Two runs with other ids are not quite the same
 * race: the roads, what stands beside them or the ground under the wheels changed in between.
 *
 * A run keeps the ids of every group, also of those that do not count in its class. Which count is decided when two
 * builds are compared (`RACE_GROUPS`), so a later change of that rule, or of the race classes, also holds for old runs.
 */
import type { RaceBuild, RaceGroup } from '../../tools/map/world/types.ts';
import type { RaceClass } from './race-model.ts';

export type { RaceBuild, RaceGroup };

/** The race build of a run: per block (`RaceBuild.id`) the id of each group. */
export type RunBuild = Record<string, Record<string, string>>;

/**
 * In which races a group counts. Trees also stand where the `ground` layer says, but on no road: a new ground marks
 * only the realistic races, whose parked cars and lamps it places beside the road.
 */
export const RACE_GROUPS: Readonly<Record<RaceGroup, (c: RaceClass) => boolean>> = {
  roads: () => true,
  terrain: () => true,
  buildings: () => true,
  ground: (c) => !!c.realistic,
};

/** At most this many blocks in one run (blocks are 16 km wide). */
const RUN_BLOCKS_MAX = 64;
const GROUPS_MAX = 16;

/** The build of a run along `track` (scene coordinates, its gates and where it drove) in a map with the race builds `map`; undefined when they name nothing there. */
export function runBuild(track: Iterable<{ x: number; z: number }>, origin: { e0: number; n0: number } | undefined, map: readonly RaceBuild[]): RunBuild | undefined {
  const out: RunBuild = {};
  if (!origin || !map.length) return undefined;
  let last: RaceBuild | undefined;
  const holds = ({ area: a }: RaceBuild, e: number, n: number): boolean => e >= a.minE && e < a.maxE && n >= a.minN && n < a.maxN;
  for (const p of track) {
    const e = origin.e0 + p.x;
    const n = origin.n0 - p.z;
    if (last && holds(last, e, n)) continue;
    last = map.find((b) => holds(b, e, n));
    if (last && Object.keys(out).length < RUN_BLOCKS_MAX) out[last.id] ??= { ...last.groups };
  }
  return Object.keys(out).length ? out : undefined;
}

/** The race builds of a map as a `RunBuild` of all its blocks, to compare runs with. */
export const mapBuild = (map: readonly RaceBuild[]): RunBuild => Object.fromEntries(map.map((b) => [b.id, b.groups]));

/**
 * Whether a run on build `run` raced like one on `now` (another run's build, or the map's: `mapBuild`) in class `c`:
 * `other` when a group that counts differs in a block of both (one that only one of them has differs too: the map got
 * or lost that layer), `same` when `now` has every block of the run and none differs, else `unknown` (a run from before
 * the ids, a map without them, a block that is not loaded).
 */
export function compareBuilds(run: RunBuild | undefined, now: RunBuild | undefined, c: RaceClass): 'same' | 'other' | 'unknown' {
  if (!run || !now) return 'unknown';
  let known = true;
  for (const [block, was] of Object.entries(run)) {
    const is = Object.hasOwn(now, block) ? now[block]! : undefined;
    if (!is) known = false;
    else for (const [group, counts] of Object.entries(RACE_GROUPS)) if (counts(c) && was[group] !== is[group]) return 'other';
  }
  return known ? 'same' : 'unknown';
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whether a stored value is a `RunBuild` (groups of later versions included). */
export function isRunBuild(v: unknown): v is RunBuild {
  if (!isRecord(v)) return false;
  const blocks = Object.entries(v);
  return blocks.length > 0 && blocks.length <= RUN_BLOCKS_MAX && blocks.every(([id, groups]) => /^-?\d{1,5}--?\d{1,5}$/.test(id) && isRecord(groups) && Object.keys(groups).length <= GROUPS_MAX && Object.entries(groups).every(([g, h]) => /^[a-zA-Z]{1,24}$/.test(g) && typeof h === 'string' && /^[0-9a-f]{4,64}$/.test(h)));
}
