/**
 * Where a test drive "from here" puts the car (pure, no DOM, no three.js):
 * a little before the chosen gate, on the approach from the gate before it
 * (or the start), standing on the road and facing the gate, so the gate is
 * ahead in the chase camera and is the next one to pass.
 *
 * The approach is, in order of preference: the road route from the gate
 * before (when the road graph is loaded), the straight line from the gate
 * before snapped to the nearest road, or straight back along the gate's own
 * heading (snapped when a road is near). When the gate before is nearer than
 * the usual distance, the car starts just after it instead.
 */
import { runGates, type Pose, type RaceDoc } from './race-model.ts';
import { yawOf } from './roadnet.ts';

/** How far before the gate the car starts, m. */
export const APPROACH_BACK = 32;
/** With less than the distance plus this much room after the gate before, the car starts just after that gate, m. */
const APPROACH_ROOM = 8;
/** How far after the gate before the car starts when there is little room, m. */
const AFTER_PREV = 6;
/** A snapped point is used only when the road is this near, m. */
const SNAP_REACH = 15;
/** The road's heading is kept while it points within this angle of the gate, rad (else the car faces the gate). */
const FACE_LIMIT = Math.PI / 3;

export interface ApproachDeps {
  /** The road route from `a` to `b`: its length (m), the point at a distance along it and its line (x, z, y per point); undefined without a route. */
  route?(a: Pose, b: Pose): { length: number; at(s: number): [number, number]; pts?: ArrayLike<number> } | undefined;
  /** The road nearest (x, z) within `reach` m, facing along it the way closest to `yaw`; undefined off the roads. */
  snap?(x: number, z: number, yaw: number, reach: number): Pose | undefined;
}

const angleDiff = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** A road point facing along the road while that roughly points at the gate, else straight at it. */
function facing(p: Pose, gate: { x: number; z: number }): Pose {
  const direct = yawOf(gate.x - p.x, gate.z - p.z);
  return { x: p.x, z: p.z, yaw: angleDiff(p.yaw, direct) <= FACE_LIMIT ? p.yaw : direct };
}

/** (x, z) on the nearest road (facing the gate), or the point itself facing `yaw` when no road is near. */
function onRoad(x: number, z: number, yaw: number, gate: { x: number; z: number }, deps: ApproachDeps): Pose & { snapped: boolean } {
  const s = deps.snap?.(x, z, yaw, SNAP_REACH);
  return s && Math.hypot(s.x - x, s.z - z) <= SNAP_REACH ? { ...facing(s, gate), snapped: true } : { x, z, yaw, snapped: false };
}

/**
 * The pose for a test drive from run gate `from` (checkpoint `from` on the
 * first lap; the finish is the gate after the last checkpoint) and the gate
 * the run continues with (`from` itself: the gates before count as passed).
 * Undefined when there is no such gate or the race has no start.
 */
export function approachPose(race: RaceDoc, from: number, deps: ApproachDeps = {}, back = APPROACH_BACK): { pose: Pose; next: number } | undefined {
  const gates = runGates(race);
  const gate = gates[from];
  if (!gate || !race.start || from < 0) return undefined;
  const prev: Pose = from === 0 ? race.start : gates[from - 1]!;
  const dx = gate.x - prev.x;
  const dz = gate.z - prev.z;
  const gap = Math.hypot(dx, dz);
  const done = (pose: Pose) => ({ pose, next: from });
  if (gap < back + APPROACH_ROOM) {
    // little room: on the start line itself, or just after the gate before
    if (from === 0) return done({ ...race.start });
    const s = Math.min(AFTER_PREV, gap * 0.3);
    const ux = gap > 1e-6 ? dx / gap : -Math.sin(gate.yaw);
    const uz = gap > 1e-6 ? dz / gap : -Math.cos(gate.yaw);
    const p = onRoad(prev.x + ux * s, prev.z + uz * s, yawOf(ux, uz), gate, deps);
    return done({ x: p.x, z: p.z, yaw: p.yaw });
  }
  // along the road route from the gate before (unless it is a long detour)
  const route = deps.route?.(prev, gate);
  if (route && route.length > back && route.length < gap * 3) {
    const [x, z] = route.at(route.length - back);
    const [x2, z2] = route.at(route.length - back + 5);
    const along = Math.hypot(x2 - x, z2 - z) > 0.5 ? yawOf(x2 - x, z2 - z) : yawOf(gate.x - x, gate.z - z);
    return done(facing({ x, z, yaw: along }, gate));
  }
  // straight back towards the gate before, on the road
  const ux = dx / gap;
  const uz = dz / gap;
  const line = onRoad(gate.x - ux * back, gate.z - uz * back, yawOf(ux, uz), gate, deps);
  if (line.snapped || !deps.snap) return done({ x: line.x, z: line.z, yaw: line.yaw });
  // straight back along the gate's own heading
  const fx = -Math.sin(gate.yaw);
  const fz = -Math.cos(gate.yaw);
  const own = onRoad(gate.x - fx * back, gate.z - fz * back, gate.yaw, gate, deps);
  return done({ x: own.x, z: own.z, yaw: own.yaw });
}
