/**
 * Which room of the house the player is in, from the rooms of plan.json
 * (docs/house-schema.md), for the location line. Positions are house-local
 * (placement.ts `toLocal`). The names are the owner's own words: shown as
 * they are, never translated.
 */
import { distToSegment, pointInPolygon, signedArea } from '../../tools/house/geometry.ts';
import type { Plan, Room, Vec2 } from '../../tools/house/types.ts';

/** The feet may be this far under a level's floor and still count for it (the floor's build-up, the top of a stair), m. */
const UNDER_FLOOR = 0.3;
/** The room one was in is kept this far outside its outline, m: a doorway is in the wall, between two outlines. */
export const ROOM_KEEP = 0.4;

/** The level the feet at height `y` stand on, or undefined under the house or above its top level. */
function levelAt(plan: Plan, y: number): string | undefined {
  let found: Plan['levels'][number] | undefined;
  for (const l of plan.levels) if (y >= l.elevation - UNDER_FLOOR && (!found || l.elevation > found.elevation)) found = l;
  return found && y < found.elevation + found.ceilingHeight + found.slabThickness ? found.id : undefined;
}

const nearRing = (p: Vec2, ring: readonly Vec2[], d: number): boolean => ring.some((a, i) => distToSegment(p, a, ring[(i + 1) % ring.length]!).dist <= d);

export class RoomTracker {
  private readonly plan: Plan;
  private room: Room | undefined;

  constructor(plan: Plan) {
    this.plan = plan;
  }

  /**
   * The name of the room at a house-local position (feet), '' outside every
   * named room. Of rooms that lie in each other the smallest counts.
   */
  nameAt(x: number, y: number, z: number): string {
    const level = levelAt(this.plan, y);
    const p: Vec2 = [x, z];
    let found: Room | undefined;
    let area = Infinity;
    for (const r of this.plan.rooms ?? []) {
      if (r.level !== level || !r.name?.trim() || !pointInPolygon(p, r.outline)) continue;
      const a = Math.abs(signedArea(r.outline));
      if (a < area) [found, area] = [r, a];
    }
    const last = this.room;
    if (!found && last && last.level === level && nearRing(p, last.outline, ROOM_KEEP)) found = last;
    this.room = found;
    return found?.name?.trim() ?? '';
  }
}
