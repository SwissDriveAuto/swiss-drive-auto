/**
 * Teleporting to a point chosen on the map (`viewer/README.md` "Map and routes", Teleport). The rules
 * by the way one moves:
 *
 * - **On a building or a landmark** (`PlaceQueries.object`): in the air,
 *   `TELEPORT.overObject` above the highest point of the whole object, looking
 *   down at it. Driving and walking become flying; who flies high enough keeps
 *   the altitude. Not for a race start, nor for a name from the search
 *   (`Arrival.aim` 'ground'): there the rules below hold. A landmark that was
 *   chosen by its name ('object') is always looked at from there, also by who
 *   flies higher. Who drives to a point on a road higher than the whole object
 *   (a bridge over a building) arrives on that road instead (`PlaceQueries.deck`).
 * - **To one object** (`Arrival.object`, a link of the workshop): who walks or
 *   flies arrives on the ground beside it, looking at it (arrive-beside.ts).
 *   A vehicle goes to its point as to any other.
 * - **Driving** (car or motorbike): the vehicle comes along. It is put on the
 *   nearest drivable road within `TELEPORT.roadReach` of the point, facing
 *   along it; without one, on the ground at the point (or at the nearest free
 *   spot when the point is inside a building). Standing still and upright;
 *   the caller's clear placement (`Driving.placeClear`) still moves it back
 *   on a road should a wall be in the way.
 * - **Flying**: the altitude is kept, but at least `TELEPORT.flyMargin` above
 *   the highest thing at the point (terrain, roofs, tree tops, bridge decks).
 *   Before the tiles there are loaded, a safe bound from the tile boxes is
 *   used (the tallest building of the buildings tile, the highest terrain of
 *   the finest terrain tile); once they are loaded the altitude is corrected
 *   to the real rule, as long as the player has not moved.
 *   A teleport with a height (`above`, from a pasted link) takes that height
 *   above the ground there instead of the altitude; the same margin holds.
 * - **Walking**: on the ground at the point; inside a building's plan, just
 *   outside its nearest wall (the nearest free spot), else on the nearest road.
 *
 * Walking and driving (and a race start, which needs the roads) hold the
 * player still over the point until what the placement stands on is loaded
 * (at most `TELEPORT.holdMs`); the world streams in meanwhile, nothing blocks.
 * A point beyond the world's extent that the world can grow to (`reaches`: a
 * block of a published map not open yet) is not kept inside the extent: the
 * player, flying too, is held there up to `TELEPORT.farHoldMs` while the block
 * opens, and put back where they were if it never loads.
 * A teleport during a race ends it first (`leave`). Pure apart from the host: tested
 * under `node:test`.
 */

import { besideObject, viewDistance, type BesideQueries, type SeenObject } from './arrive-beside.ts';
import { t } from './locale.ts';

export type MoveMode = 'drive' | 'fly' | 'walk';

export const TELEPORT = {
  /** Flying: at least this far above the highest thing at the point, m. */
  flyMargin: 5,
  /** Driving: a road within this of the point is driven onto, m. */
  roadReach: 60,
  /** A free spot (out of a building) is looked for within this of the point, m. */
  outsideReach: 40,
  /** Then the nearest road within this, m. */
  roadFallback: 500,
  /** The highest thing is looked for within this of the point (the player's size and a margin), m. */
  topRadius: 4,
  /** This far over the highest point of a building or a landmark one arrives there, m. */
  overObject: 30,
  /** At most this long the player is held while the world loads, ms. */
  holdMs: 12000,
  /** A point beyond the world's extent that it can grow to (a published map's block not open yet): held this long while the block opens and loads, ms. */
  farHoldMs: 60000,
  /** A world that says what it reaches: a point this far (m) beyond its extent that it cannot reach is refused ("no map there yet"); nearer, it is kept at the edge. */
  noMapBeyond: 1000,
  /** Flying: the altitude follows the loading tiles for this long, ms. */
  watchMs: 20000,
  /** Flying: the altitude may go down only once the tiles have been ready this long (the trees are planted after them), ms. */
  settleMs: 1500,
  /** Flying: moved farther than this from the point, the altitude is the player's own again, m (the world's edge may push them up to 2 m inwards on each axis). */
  moved: 3,
  /** Kept this far inside the area, m. */
  edge: 5,
} as const;

export interface Pose2 {
  x: number;
  z: number;
  yaw: number;
}

/** Flying: the altitude `current` is kept, but at least `margin` above `top` (the highest thing at the point). */
export function flyAltitude(current: number, top: number | undefined, margin: number = TELEPORT.flyMargin): number {
  return top === undefined ? current : Math.max(current, top + margin);
}

/** The highest of heights (undefined ones left out). */
export function highest(...hs: (number | undefined)[]): number | undefined {
  let best: number | undefined;
  for (const h of hs) if (h !== undefined && Number.isFinite(h) && (best === undefined || h > best)) best = h;
  return best;
}

/** The point and points on a circle of `radius` around it (where the highest thing is looked for). */
export function samplePoints(x: number, z: number, radius: number = TELEPORT.topRadius, n = 8): [number, number][] {
  const out: [number, number][] = [[x, z]];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([x + Math.cos(a) * radius, z + Math.sin(a) * radius]);
  }
  return out;
}

/**
 * The free spot nearest (x, z): the point itself when `blocked` says it is
 * free, else on the first ring of growing radius (`step` m apart, `dirs`
 * directions each) within `reach` with a free spot: the middle of its longest
 * free arc (straight out of the nearest wall); undefined when there is none.
 */
export function nearestFree(x: number, z: number, blocked: (x: number, z: number) => boolean, reach: number = TELEPORT.outsideReach, step = 1, dirs = 24): { x: number; z: number } | undefined {
  if (!blocked(x, z)) return { x, z };
  for (let r = step; r <= reach + 1e-9; r += step) {
    const at = (i: number) => {
      const a = (i / dirs) * Math.PI * 2;
      return { x: x + Math.cos(a) * r, z: z + Math.sin(a) * r };
    };
    const free = Array.from({ length: dirs }, (_, i) => {
      const p = at(i);
      return !blocked(p.x, p.z);
    });
    if (!free.some(Boolean)) continue;
    if (free.every(Boolean)) return at(0);
    // the longest run of free directions around the ring (it may wrap), and its middle
    let best = { start: 0, length: 0 };
    const first = free.indexOf(false);
    for (let k = 0, run = 0; k < dirs; k++) {
      const i = (first + 1 + k) % dirs;
      run = free[i] ? run + 1 : 0;
      if (run > best.length) best = { start: i - run + 1, length: run };
    }
    return at((best.start + (best.length - 1) / 2 + dirs) % dirs);
  }
  return undefined;
}

/** What a placement asks of the world. */
export interface PlaceQueries {
  /** The drivable road point nearest (x, z) within `reach`, facing along it the way nearest `yaw`, or undefined; on a bridge with its height `y`. */
  road(x: number, z: number, reach: number, yaw: number): (Pose2 & { y?: number }) | undefined;
  /** Nobody can stand at (x, z): inside a building's plan, or against a wall. */
  blocked(x: number, z: number): boolean;
  /** The highest thing at (x, z) (terrain, roofs, tree tops, bridge decks), undefined where nothing is loaded. */
  top(x: number, z: number): number | undefined;
  /** The highest point of the whole building or landmark that stands at (x, z), undefined where none does. Trees and bridges are none. */
  object?(x: number, z: number): number | undefined;
  /** The highest drivable road that (x, z) itself lies on and that is higher than `above`, or than the roof of the building just there: where the vehicle stands on it and the road's height `y` there, facing along it the way nearest `yaw`, or undefined. */
  deck?(x: number, z: number, above: number, yaw: number): (Pose2 & { y: number }) | undefined;
}

/** Flying over a point: the altitude `current` when nothing is near it, else over the highest thing, and well over the whole object that stands there. */
function flyOver(x: number, z: number, current: number, q: PlaceQueries, aim: Aim | undefined): number {
  const y = flyAltitude(aim === 'object' ? -Infinity : current, q.top(x, z));
  const object = aim === 'ground' ? undefined : q.object?.(x, z);
  // (what has no known top yet: over what is there)
  if (aim === 'object') return Math.max(y, (object ?? q.top(x, z) ?? -Infinity) + TELEPORT.overObject);
  return object !== undefined && current < object + TELEPORT.flyMargin ? Math.max(y, object + TELEPORT.overObject) : y;
}

/** Who comes to fly over an object looks down at it, radians. */
const LOOK_DOWN = -Math.PI / 3;

export interface Placement extends Pose2 {
  mode: MoveMode;
  /** Flying: the altitude. Driving: the height of the road, when it is a bridge or was chosen by its height (over a building). */
  y?: number;
  /** The view up or down, when it changes, radians. */
  pitch?: number;
  /** How the spot was found: on a road, at the point, outside the building at the point, on the nearest road because nothing nearer was free, in the air over the object there (who drove or walked flies now), or back where they were, since the area never loaded. */
  how: 'road' | 'point' | 'outside' | 'road-fallback' | 'over' | 'back';
}

const yawTo = (from: { x: number; z: number }, to: { x: number; z: number }) => Math.atan2(-(to.x - from.x), -(to.z - from.z));

/** Where a teleport to `target` puts the player who moves by `mode`, now at altitude `player.y` looking along `player.yaw` (see the module comment). `aim`: see `Arrival`. */
export function placeFor(mode: MoveMode, target: { x: number; z: number }, player: { y: number; yaw: number }, q: PlaceQueries, aim?: Aim): Placement {
  const { x, z } = target;
  const yaw = player.yaw;
  const over = (y: number, how: 'point' | 'over'): Placement => ({ mode: 'fly', x, z, yaw, y, pitch: LOOK_DOWN, how });
  const object = aim === 'ground' ? undefined : q.object?.(x, z);
  if (mode === 'drive' && aim !== 'object' && object !== undefined) {
    const deck = q.deck?.(x, z, object, yaw);
    if (deck) return { mode, ...deck, how: 'road' };
  }
  // (a height that nobody knows is none: then as for any point)
  const height = aim === 'object' || object !== undefined ? flyOver(x, z, -Infinity, q, aim) : -Infinity;
  const known = height > -Infinity;
  if (mode === 'fly') return aim === 'object' && known ? over(height, 'point') : { mode, x, z, yaw, y: flyOver(x, z, player.y, q, aim === 'object' ? undefined : aim), how: 'point' };
  if (known) return over(height, 'over');
  if (mode === 'drive') {
    const road = q.road(x, z, TELEPORT.roadReach, yaw);
    if (road) return { mode, ...road, how: 'road' };
  }
  const free = nearestFree(x, z, (px, pz) => q.blocked(px, pz));
  if (free) {
    const moved = Math.hypot(free.x - x, free.z - z) > 0.01;
    // out of a building on foot: facing it
    return { mode, x: free.x, z: free.z, yaw: moved && mode === 'walk' ? yawTo(free, target) : yaw, how: moved ? 'outside' : 'point' };
  }
  const road = q.road(x, z, TELEPORT.roadFallback, yaw);
  if (road) return { mode, ...road, how: 'road-fallback' };
  return { mode, x, z, yaw, how: 'point' };
}

/** The note after a teleport: how one came (with the vehicle, flying), where to (`place`), and `details` in brackets. */
export function teleportedText(mode: MoveMode, place: string | undefined, details: readonly string[] = []): string {
  const text = place
    ? t(mode === 'drive' ? 'map.teleport.vehicleTo' : mode === 'fly' ? 'map.teleport.flyingTo' : 'map.teleport.doneTo', { place })
    : t(mode === 'drive' ? 'map.teleport.vehicle' : mode === 'fly' ? 'map.teleport.flying' : 'map.teleport.done');
  return details.length ? t('map.teleport.details', { text, details: details.join('; ') }) : text;
}

/** The note after a placement: where it put the player (on the road, outside the building), and `more` details. */
export function placementText(p: Placement, place?: string, more: readonly string[] = []): string {
  const how = p.how === 'road' ? t('map.teleport.how.road') : p.how === 'outside' ? t('map.teleport.how.outside') : p.how === 'road-fallback' ? t('map.teleport.how.roadFallback') : '';
  return teleportedText(p.mode, place, how ? [how, ...more] : more);
}

/** The world and the player as the teleport sees them (main.ts). */
export interface TeleportHost {
  mode(): MoveMode;
  player(): { x: number; y: number; z: number; yaw: number };
  /** Called when a teleport goes, before the player is moved: ends the race being driven, so that its way is never part of one. Not for a refused one. */
  leave?(): void;
  /** The area one can be in. */
  extent: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Whether the world has ground at (x, z); absent: everywhere in `extent`. */
  covers?(x: number, z: number): boolean;
  /** Whether the world can grow to (x, z) beyond `extent`, or in a gap of it (a published map's block not open yet); absent: it cannot. */
  reaches?(x: number, z: number): boolean;
  /** Whether what a placement at (x, z) stands on is loaded; `roads`: also the road centrelines around it. */
  ready(x: number, z: number, roads: boolean): boolean;
  /** The terrain height at (x, z) now, if any terrain is loaded there. */
  ground(x: number, z: number): number | undefined;
  /** A safe upper bound of everything at (x, z) before its tiles are loaded (from the tile boxes). */
  bound(x: number, z: number): number | undefined;
  queries: PlaceQueries;
  /** What a teleport to one object asks; absent: it goes to the object as to any point. */
  beside?: BesideQueries;
  /** Holds the player still at (x, y, z) looking along `yaw` while the world loads (no physics). */
  hold(x: number, y: number, z: number, yaw: number): void;
  /** Puts the player at the placement (and ends a hold). */
  place(p: Placement): void;
  /** Flying: sets the altitude. */
  setFlyY(y: number): void;
  /** The key that ends the flight for who drove or walked before ('' when there is none). */
  backKey?(mode: MoveMode): string;
  note(text: string): void;
}

/** How one wants to arrive at a point (a position with a height and a heading: a pasted link). */
export interface Arrival {
  /** Preferred heading (a race start, a link's), else the player's. */
  yaw?: number;
  /** Flying: this far above the ground, m (still clear of what stands there), else the player's altitude is kept. */
  above?: number;
  /** What a building or a landmark at the point means; undefined: one arrives above it, and who flies high enough keeps the altitude. */
  aim?: Aim;
  /** The point is the middle of this object: who walks or flies arrives beside it and sees it, on the ground when there is room. */
  object?: SeenObject;
}

/** `ground`: it changes nothing (a name from the search: who drives there wants its road). `object`: the point stands for one that the player wants to see, so always just above it. */
export type Aim = 'ground' | 'object';

export interface TeleportOptions extends Arrival {
  /** Wait for the road centrelines too (a race start needs them to put the car on the line). */
  roads?: boolean;
  /** Name of the place, for the note. */
  label?: string;
}

interface Hold {
  x: number;
  z: number;
  /** The altitude before (kept when flying) and the height held at. */
  y: number;
  hy: number;
  yaw: number;
  /** The heading was asked for (not only the player's). */
  turned: boolean;
  above: number | undefined;
  aim: Aim | undefined;
  object: (SeenObject & { x: number; z: number }) | undefined;
  /** The next look for a place beside the object, ms. */
  next?: number;
  roads: boolean;
  /** The place's name for the notes, '' when none. */
  label: string;
  since: number | undefined;
  /** Beyond the extent (or in a gap) when it started: the player goes back if the area never loads. */
  far: boolean;
  /** Where the player was before (before the first of teleports that replaced each other). */
  from: { x: number; y: number; z: number; yaw: number; mode: MoveMode; watch?: Watch | undefined };
  resolve: (ok: boolean) => void;
}

interface Watch {
  x: number;
  z: number;
  /** The altitude kept (before the teleport), or the height above the ground asked for instead, and the altitude set now. */
  kept: number;
  above: number | undefined;
  aim: Aim | undefined;
  y: number;
  since: number | undefined;
  readySince: number | undefined;
  last: number;
  /** The altitude is the rule's, over all that stands there. */
  rests?: boolean;
  /** While the altitude is only the safe bound, not yet the rule's: the one that another teleport keeps instead of it. */
  carried?: number | undefined;
}

export class Teleporter {
  private readonly host: TeleportHost;
  private pending: Hold | undefined;
  private watch: Watch | undefined;

  constructor(host: TeleportHost) {
    this.host = host;
  }

  /** Drops a teleport still waiting for the world (it resolves false) and the watch after one (the game is disposed). */
  cancel(): void {
    this.pending?.resolve(false);
    this.pending = undefined;
    this.watch = undefined;
  }

  /** Whether the player is held while the world loads (main.ts skips moving them). */
  get holding(): boolean {
    return !!this.pending;
  }

  /** The player is held over a point beyond the extent, while its block opens. */
  get far(): boolean {
    return !!this.pending?.far;
  }

  /** The altitude after a flight's teleport will still change when all is loaded (`update` with `finished` sets it). */
  get rising(): boolean {
    return !!this.watch && !this.watch.rests;
  }

  /** The altitude wanted at (x, z): `above` the ground there once it is known, else `kept`. */
  private wanted(x: number, z: number, above: number | undefined, kept: number): number {
    const g = above === undefined ? undefined : this.host.ground(x, z);
    return g === undefined ? kept : g + above!;
  }

  /** Teleports to (x, z); resolves with whether it happened (false: refused, or replaced by another). */
  go(x: number, z: number, opts: TeleportOptions = {}): Promise<boolean> {
    const h = this.host;
    const { object } = opts;
    const seen = object && h.beside && h.mode() !== 'drive' ? object : undefined;
    // (the real middle of the object: at the edge of the map only the landing is moved inwards)
    const at = { x, z };
    const e = h.extent;
    const m = TELEPORT.edge;
    const outside = x < e.minX + m || x > e.maxX - m || z < e.minZ + m || z > e.maxZ - m;
    // inside the extent, but no block there
    const gap = !outside && h.covers?.(x, z) === false;
    const far = (outside || gap) && !!h.reaches?.(x, z);
    // a world that knows what it can reach (a published map) has no map there: said, not kept at the edge far away
    const beyond = Math.max(e.minX - x, x - e.maxX, e.minZ - z, z - e.maxZ);
    if (!far && (gap || (h.reaches && beyond > TELEPORT.noMapBeyond))) {
      h.note(opts.label ? t('map.noMap', { place: opts.label }) : t('map.noMapThere'));
      return Promise.resolve(false);
    }
    if (!far) {
      x = Math.min(e.maxX - m, Math.max(e.minX + m, x));
      z = Math.min(e.maxZ - m, Math.max(e.minZ + m, z));
    }
    h.leave?.();
    const mode = h.mode();
    const p = h.player();
    const yaw = opts.yaw ?? p.yaw;
    const label = opts.label ?? '';
    // a race start, and a height that was asked for: whatever stands there
    const aim = opts.roads || (mode === 'fly' && opts.above !== undefined) ? 'ground' : opts.aim;
    // a teleport that replaces one still waiting: the player is held over its point, so the way back (and the altitude
    // kept) is from before that one
    // (the same for a flight that is still over the safe bound: else each teleport before the tiles are there takes the
    // bound of the one before it as the player's altitude, and one stays far too high)
    const watch = this.watch && this.stays(this.watch) ? this.watch : undefined;
    const altitude = this.pending?.y ?? watch?.carried ?? p.y;
    const back = this.pending?.from ?? { x: p.x, y: p.y, z: p.z, yaw: p.yaw, mode, watch };
    this.pending?.resolve(false);
    this.pending = undefined;
    this.watch = undefined;
    // the safe bound until the tiles there are loaded
    const safe = highest(h.bound(x, z), h.queries.top(x, z), h.ground(x, z));
    // (a height above the ground needs the ground: held until it is loaded)
    if (mode === 'fly' && !opts.roads && !far && opts.above === undefined && !seen) {
      const y = flyAltitude(altitude, safe);
      const ready = h.ready(x, z, false);
      const rule = flyOver(x, z, altitude, h.queries, aim);
      const settled = ready && y < rule + 0.3;
      // (how much higher is said only at the height of the rule: trees and bridges that load later can still lift it)
      const final = settled && y > rule - 0.3;
      h.place({ mode, x, z, yaw, y, how: 'point' });
      this.watch = { x, z, kept: altitude, above: undefined, aim, y, since: undefined, readySince: undefined, last: -Infinity, carried: settled ? undefined : altitude };
      h.note(teleportedText('fly', label || undefined, final && y > altitude + 0.5 ? [t('map.teleport.higher', { metres: Math.round(y - altitude) })] : []));
      return Promise.resolve(true);
    }
    // walking, driving and flying to a height above the ground: held just over the ground (the camera there makes the tiles load) until what one stands on is loaded
    const g = h.ground(x, z);
    const hy = (g ?? safe ?? p.y) + 2;
    return new Promise((resolve) => {
      this.pending = { x, z, y: altitude, hy, yaw, turned: opts.yaw !== undefined, above: opts.above, aim, object: seen && { ...seen, ...at }, roads: !!opts.roads || mode === 'drive', label, since: undefined, far, from: back, resolve };
      h.hold(x, hy, z, yaw);
      if (!this.ready(this.pending!)) h.note(label ? t('map.teleport.loadingTo', { place: label }) : t('map.teleport.loading'));
    });
  }

  /** What the placement stands on is loaded; beside an object also what is around it, where there is a map. */
  private ready({ x, z, roads, object }: Hold): boolean {
    const h = this.host;
    if (!object) return h.ready(x, z, roads);
    return h.ready(x, z, true) && samplePoints(object.x, object.z, viewDistance(object)).every(([px, pz]) => !this.inside(px, pz) || h.ready(px, pz, true));
  }

  /** Whether to wait for more of what is around the object (looked at four times a second). */
  private looks(hold: Hold, now: number): boolean {
    if (!hold.object || this.host.mode() === 'drive') return false;
    if (now < (hold.next ?? 0)) return true;
    hold.next = now + 250;
    return this.beside(hold.object).waits;
  }

  /** (x, z) is on the map, and not at its edge. */
  private inside(x: number, z: number): boolean {
    const e = this.host.extent;
    const m = TELEPORT.edge;
    return x >= e.minX + m && x <= e.maxX - m && z >= e.minZ + m && z <= e.maxZ - m && this.host.covers?.(x, z) !== false;
  }

  /** The place beside the object, only where all that the choice asks about is loaded. `waits`: another place may be free once more is. */
  private beside(object: NonNullable<Hold['object']>): { place: Placement | undefined; waits: boolean } {
    const h = this.host;
    const q = h.beside!;
    let unknown = false;
    const known = (x: number, z: number): boolean => {
      const is = h.ready(x, z, true) && q.known(x, z);
      if (!is) unknown = true;
      return is;
    };
    const place = besideObject(object.x, object.z, object, {
      ...q,
      stand: (x, z) => this.inside(x, z) && known(x, z) && q.stand(x, z),
      // (over the safe bound where not all is loaded)
      top: (x, z) => (!this.inside(x, z) ? undefined : known(x, z) ? q.top(x, z) : highest(q.top(x, z), h.bound(x, z))),
    });
    return { place, waits: unknown && place?.mode !== 'walk' };
  }

  /** Per frame (`now` in ms): ends a hold when the world is ready, corrects a flight's altitude (`finished`: all that stands there is there, the trees too: at once). Returns whether the player is held. */
  update(now: number, finished = false): boolean {
    const hold = this.pending;
    if (hold) {
      hold.since ??= now;
      const limit = hold.far ? TELEPORT.farHoldMs : TELEPORT.holdMs;
      // its block could not be opened: no use in waiting for it
      const lost = hold.far && this.host.ground(hold.x, hold.z) === undefined && !this.host.reaches!(hold.x, hold.z);
      if (!lost && now - hold.since < limit && (!this.ready(hold) || this.looks(hold, now))) {
        // the ground under a far point arrives with its block, coarse first: held just over it (the camera there makes the
        // fine tiles load; nothing known before the block joined counts)
        if (hold.far) {
          const g = this.host.ground(hold.x, hold.z) ?? this.host.bound(hold.x, hold.z);
          if (g !== undefined) hold.hy = g + 2;
        }
        this.host.hold(hold.x, hold.hy, hold.z, hold.yaw);
        return true;
      }
      this.pending = undefined;
      // a far point whose area never loaded: back where the player was
      if (hold.far && this.host.ground(hold.x, hold.z) === undefined) {
        const b = hold.from;
        this.host.place({ mode: b.mode, x: b.x, z: b.z, yaw: b.yaw, ...(b.mode === 'fly' ? { y: b.y } : {}), how: 'back' });
        // (it was still over the safe bound there: its altitude goes on settling)
        if (b.watch) this.watch = { ...b.watch, since: now, readySince: undefined, last: -Infinity };
        this.host.note(hold.label ? t('map.teleport.failedTo', { place: hold.label }) : t('map.teleport.failed'));
        hold.resolve(false);
        this.follow(now, finished);
        return false;
      }
      // the way one moves now (one may have got in or out meanwhile)
      const mode = this.host.mode();
      const beside = hold.object && mode !== 'drive' ? this.beside(hold.object).place : undefined;
      const p = beside ?? placeFor(mode, hold, { y: this.wanted(hold.x, hold.z, hold.above, hold.y), yaw: hold.yaw }, this.host.queries, hold.aim);
      if (!hold.object && p.mode === 'walk' && hold.turned) p.yaw = hold.yaw;
      // not loaded in time: over the safe bound, down to the height wanted once it is (`follow`)
      const carried = !beside && p.mode === 'fly' && !this.host.ready(hold.x, hold.z, hold.roads) ? p.y : undefined;
      if (carried !== undefined) p.y = flyAltitude(p.y!, this.host.bound(hold.x, hold.z));
      this.host.place(p);
      const note = placementText(p, hold.label || undefined, now - hold.since >= TELEPORT.holdMs ? [t('map.teleport.stillLoading')] : []);
      const back = p.how === 'over' && mode !== 'fly' && this.host.backKey?.(mode);
      this.host.note(back ? `${note} · ${t(mode === 'drive' ? 'map.teleport.backToCar' : 'map.teleport.backToWalk', { keys: back })}` : note);
      // (over an object the altitude from before does not count: from its ground up)
      // (beside an object the height is the right one)
      if (p.mode === 'fly' && !beside) this.watch = { x: p.x, z: p.z, kept: p.how === 'over' ? this.host.ground(p.x, p.z)! : hold.y, above: p.how === 'over' ? undefined : hold.above, aim: hold.aim, y: p.y!, since: now, readySince: undefined, last: -Infinity, carried };
      hold.resolve(true);
    }
    this.follow(now, finished);
    return false;
  }

  /** The player is still where the teleport put them. */
  private stays(w: Watch): boolean {
    const p = this.host.player();
    return this.host.mode() === 'fly' && Math.hypot(p.x - w.x, p.z - w.z) <= TELEPORT.moved && Math.abs(p.y - w.y) <= 0.5;
  }

  /** Flying after a teleport: the altitude follows the rule as the tiles at the point load, until the player moves. */
  private follow(now: number, finished: boolean): void {
    const w = this.watch;
    if (!w) return;
    w.since ??= now;
    if (!this.stays(w) || now - w.since > TELEPORT.watchMs) {
      this.watch = undefined;
      return;
    }
    if (now - w.last < 250 && (!finished || w.rests)) return;
    w.last = now;
    if (!this.host.ready(w.x, w.z, false)) return;
    w.readySince ??= now;
    const y = flyOver(w.x, w.z, this.wanted(w.x, w.z, w.above, w.kept), this.host.queries, w.aim);
    // up at once; down (from the safe bound to the rule) only once the trees there have had time to appear
    const settled = finished || now - w.readySince >= TELEPORT.settleMs;
    if (y > w.y + 0.3 || (y < w.y - 0.3 && settled)) {
      this.host.setFlyY(y);
      w.y = y;
    }
    if (settled) w.carried = undefined;
    w.rests = finished;
  }

  /** The flight being corrected (tests). */
  get watching(): boolean {
    return !!this.watch;
  }
}
