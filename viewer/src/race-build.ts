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

/** The race build of a run: per block (`RaceBuild.id`) the id of each group; `UNKNOWN_BLOCK` when it also went where the map named none. */
export type RunBuild = Record<string, Record<string, string>>;

/** Stands in a `RunBuild` (with no groups) for the places without a race build. */
export const UNKNOWN_BLOCK = '?';

/**
 * In which races a group counts. The `ground` layer says where squares and car parks are, as fast as roads in every race,
 * and where the trees stand, and the parked cars and lamps of realistic races. The street `objects` are the mapped lamps, traffic lights, benches, fountains, bus stops and speed tables, and move the parked cars.
 */
export const RACE_GROUPS: Readonly<Record<RaceGroup, (c: RaceClass) => boolean>> = {
  roads: () => true,
  tunnels: () => true,
  terrain: () => true,
  buildings: () => true,
  walls: () => true,
  ground: () => true,
  objects: (c) => !!c.realistic,
  rails: (c) => !!c.realistic,
};

/** At most this many blocks in one run (blocks are 16 km wide). */
const RUN_BLOCKS_MAX = 64;
const GROUPS_MAX = 16;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isBlockId = (v: unknown): v is string => typeof v === 'string' && /^-?\d{1,5}--?\d{1,5}$/.test(v);
const isGroups = (v: unknown): v is Record<string, string> => isRecord(v) && Object.keys(v).length <= GROUPS_MAX && Object.entries(v).every(([g, h]) => /^[a-zA-Z]{1,24}$/.test(g) && typeof h === 'string' && /^[0-9a-f]{4,64}$/.test(h));

/** The usable entries of a manifest's `raceBuild`: what is broken counts as not there. */
export function readRaceBuilds(v: unknown): RaceBuild[] {
  if (!Array.isArray(v)) return [];
  return v.filter((b): b is RaceBuild => isRecord(b) && isBlockId(b.id) && isGroups(b.groups) && isRecord(b.area) && [b.area.minE, b.area.minN, b.area.maxE, b.area.maxN].every(Number.isFinite));
}

/** Collects the build of a run from where the vehicle is. What it has seen stays when the map changes. */
export class RunBuildRecorder {
  private readonly blocks: RunBuild = {};
  private last: RaceBuild | undefined;

  /**
   * The vehicle is at `x`, `z` (scene coordinates) in a map with the race builds `map`. `objectsKnown`: the street
   * objects there are the map's (WorldStreamer.objectsKnownAt); a run that once drove without them has no id for them
   * in that block, so in a realistic race it counts as one on another build. `railsKnown`: the ballast that keeps
   * obstacles away is loaded there. If it was ever missing, the rail id is omitted as well.
   */
  add(x: number, z: number, origin: { e0: number; n0: number } | undefined, map: readonly RaceBuild[], objectsKnown = true, railsKnown = true): void {
    if (!origin) return;
    const e = origin.e0 + x;
    const n = origin.n0 - z;
    const holds = ({ area: a }: RaceBuild): boolean => e >= a.minE && e < a.maxE && n >= a.minN && n < a.maxN;
    if (!this.last || !holds(this.last)) this.enter(map.find(holds));
    if (!this.last || !Object.hasOwn(this.blocks, this.last.id)) return;
    const groups = this.blocks[this.last.id]!;
    if (!objectsKnown) delete groups.objects;
    if (!railsKnown) delete groups.rails;
  }

  private enter(block: RaceBuild | undefined): void {
    this.last = block;
    // the last place is for the unknown ones
    if (this.last && (Object.hasOwn(this.blocks, this.last.id) || Object.keys(this.blocks).length < RUN_BLOCKS_MAX - 1)) this.blocks[this.last.id] ??= { ...this.last.groups };
    else this.blocks[UNKNOWN_BLOCK] = {};
  }

  /** Undefined when no block it went through has a race build. */
  get build(): RunBuild | undefined {
    return Object.keys(this.blocks).some((id) => id !== UNKNOWN_BLOCK) ? structuredClone(this.blocks) : undefined;
  }
}

/** The race builds of a map (its manifest's `raceBuild`) as a `RunBuild` of all its blocks, to compare runs with. */
export const mapBuild = (map: readonly RaceBuild[] | undefined): RunBuild => Object.fromEntries(readRaceBuilds(map).map((b) => [b.id, b.groups]));

/** Whether a build names every place its run went through. */
export const isWholeBuild = (b: RunBuild): boolean => !Object.hasOwn(b, UNKNOWN_BLOCK);

/**
 * Whether a run on build `run` raced like one on `now` (another run's build, or the map's: `mapBuild`) in class `c`:
 * `other` when a group that counts differs in a block of both (one that only one of them has differs too: the map got
 * or lost that layer), `same` when `now` has every block of the run and none differs, else `unknown` (a run from before
 * the ids, a map without them, a block without them or not loaded).
 */
export function compareBuilds(run: RunBuild | undefined, now: RunBuild | undefined, c: RaceClass): 'same' | 'other' | 'unknown' {
  if (!run || !now) return 'unknown';
  let known = isWholeBuild(run);
  for (const [block, was] of Object.entries(run)) {
    if (block === UNKNOWN_BLOCK) continue;
    const is = Object.hasOwn(now, block) ? now[block]! : undefined;
    if (!is) known = false;
    else for (const [group, counts] of Object.entries(RACE_GROUPS)) if (counts(c) && was[group] !== is[group]) return 'other';
  }
  return known ? 'same' : 'unknown';
}

/** Whether a stored value is a `RunBuild` (groups of later versions included). */
export function isRunBuild(v: unknown): v is RunBuild {
  if (!isRecord(v)) return false;
  const blocks = Object.entries(v);
  return blocks.length > 0 && blocks.length <= RUN_BLOCKS_MAX && blocks.every(([id, groups]) => (isBlockId(id) && isGroups(groups)) || (id === UNKNOWN_BLOCK && isRecord(groups) && !Object.keys(groups).length));
}
