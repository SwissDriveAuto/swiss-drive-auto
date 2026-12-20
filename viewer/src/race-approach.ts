/**
 * Where a test drive "from here" puts the car (pure, no DOM, no three.js):
 * a little before the chosen gate, on the approach from the gate before it
 * (or the start), standing on the road and facing the gate, so the gate is
 * ahead in the chase camera and is the next one to pass; or a little behind
 * a ramp, facing up it.
 *
 * The approach is, in order of preference: the road route from the gate
 * before (when the road graph is loaded), the straight line from the gate
 * before snapped to the nearest road, or straight back along the gate's own
 * heading (snapped when a road is near). When the gate before is nearer than
 * the usual distance, the car starts just after it instead.
 *
 * Every pose must face the way the race goes at the gate (`facesGate`): within
 * 45° of the gate's own heading, behind its line and with the gate ahead. The
 * route or the line from the gate before can arrive from the wrong side (the
 * gate before lies beyond the gate, the gate was turned against the road, the
 * route comes round a loop), so a pose that fails the rule gives way to the
 * next one, and the last one is straight back along the gate's heading.
 */
import { runGates, type Pose, type RaceDoc } from './race-model.ts';
import { yawOf } from './roadnet.ts';

/** How far before the gate (or behind a ramp's foot) the car starts, m. */
export const APPROACH_BACK = 32;
/** With less than the distance plus this much room after the gate before, the car starts just after that gate, m. */
const APPROACH_ROOM = 8;
/** How far after the gate before the car starts when there is little room, m. */
const AFTER_PREV = 6;
/** A snapped point is used only when the road is this near, m. */
const SNAP_REACH = 15;
/** The road's heading is kept while it points within this angle of the gate, rad (else the car faces the gate). */
const FACE_LIMIT = Math.PI / 3;
/** The car's heading may differ from the gate's (or the ramp's) own heading by at most this much, rad. */
export const FACE_GATE = Math.PI / 4;

export interface ApproachDeps {
  /** The road route from `a` to `b`: its length (m), the point at a distance along it and its line (x, z, y per point); undefined without a route. */
  route?(a: Pose, b: Pose): { length: number; at(s: number): [number, number]; pts?: ArrayLike<number> } | undefined;
  /** The road nearest (x, z) within `reach` m, facing along it the way closest to `yaw`; undefined off the roads. */
  snap?(x: number, z: number, yaw: number, reach: number): Pose | undefined;
}

/** What `rampLeg` needs: the road route's line between two gates (x, z, y per point), when the road graph is loaded. */
export interface LegDeps {
  route?(a: Pose, b: Pose): { pts?: ArrayLike<number> } | undefined;
}

/** Where a test drive starts and the run gate it continues with (the gates before it count as passed). */
export interface Approach {
  pose: Pose;
  next: number;
}

const angleDiff = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/**
 * The pose faces the way the race goes at `gate`: its heading within 45° of
 * the gate's, the car behind the gate's line, and the gate in front of it.
 */
export function facesGate(p: Pose, gate: Pose, limit = FACE_GATE): boolean {
  if (angleDiff(p.yaw, gate.yaw) > limit) return false;
  const dx = gate.x - p.x;
  const dz = gate.z - p.z;
  const alongGate = dx * -Math.sin(gate.yaw) + dz * -Math.cos(gate.yaw);
  const alongCar = dx * -Math.sin(p.yaw) + dz * -Math.cos(p.yaw);
  return alongGate > 0 && alongCar > 0;
}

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

/** `back` m behind `p` along its heading, on the road when one is near and runs within 45° of that heading; the heading is kept otherwise. */
function behind(p: Pose, back: number, deps: ApproachDeps, reach = SNAP_REACH): Pose {
  const x = p.x + Math.sin(p.yaw) * back;
  const z = p.z + Math.cos(p.yaw) * back;
  const s = deps.snap?.(x, z, p.yaw, reach);
  if (s && Math.hypot(s.x - x, s.z - z) <= reach && angleDiff(s.yaw, p.yaw) <= FACE_GATE) return { x: s.x, z: s.z, yaw: s.yaw };
  return { x, z, yaw: p.yaw };
}

/** Fractions of the usual distance tried along a road route, so the car can stand after a bend just before the gate. */
const ROUTE_BACKS = [1, 0.75, 0.5, 0.3];

/** The approach poses to try, best first, each with the angle it may be off the gate's heading (lazily: the route is asked for only when needed). */
function* candidates(race: RaceDoc, from: number, gate: Pose, deps: ApproachDeps, back: number): Generator<{ pose: Pose; limit: number }> {
  const prev: Pose = from === 0 ? race.start! : runGates(race)[from - 1]!;
  const dx = gate.x - prev.x;
  const dz = gate.z - prev.z;
  const gap = Math.hypot(dx, dz);
  if (gap < back + APPROACH_ROOM) {
    // little room: on the start line itself, or just after the gate before (a bend between them is fine, the wrong way is not)
    if (from === 0) yield { pose: { ...race.start! }, limit: Math.PI / 2 };
    else {
      const s = Math.min(AFTER_PREV, gap * 0.3);
      const ux = gap > 1e-6 ? dx / gap : -Math.sin(gate.yaw);
      const uz = gap > 1e-6 ? dz / gap : -Math.cos(gate.yaw);
      const p = onRoad(prev.x + ux * s, prev.z + uz * s, yawOf(ux, uz), gate, deps);
      yield { pose: { x: p.x, z: p.z, yaw: p.yaw }, limit: Math.PI / 2 };
    }
    return;
  }
  // along the road route from the gate before (unless it is a long detour)
  const route = deps.route?.(prev, gate);
  if (route && route.length > back && route.length < gap * 3) {
    for (const f of ROUTE_BACKS) {
      const [x, z] = route.at(route.length - back * f);
      const [x2, z2] = route.at(route.length - back * f + 5);
      const along = Math.hypot(x2 - x, z2 - z) > 0.5 ? yawOf(x2 - x, z2 - z) : yawOf(gate.x - x, gate.z - z);
      yield { pose: facing({ x, z, yaw: along }, gate), limit: FACE_GATE };
    }
  }
  // straight back towards the gate before, on the road
  const ux = dx / gap;
  const uz = dz / gap;
  const line = onRoad(gate.x - ux * back, gate.z - uz * back, yawOf(ux, uz), gate, deps);
  if (line.snapped || !deps.snap) yield { pose: { x: line.x, z: line.z, yaw: line.yaw }, limit: FACE_GATE };
}

/**
 * The pose for a test drive from run gate `from` (checkpoint `from` on the
 * first lap; the finish is the gate after the last checkpoint) and the gate
 * the run continues with (`from` itself: the gates before count as passed).
 * Undefined when there is no such gate or the race has no start.
 */
export function approachPose(race: RaceDoc, from: number, deps: ApproachDeps = {}, back = APPROACH_BACK): Approach | undefined {
  const gate = runGates(race)[from];
  if (!gate || !race.start || from < 0) return undefined;
  for (const c of candidates(race, from, gate, deps, back)) if (facesGate(c.pose, gate, c.limit)) return { pose: c.pose, next: from };
  // straight back along the gate's own heading: always faces the way the race goes
  return { pose: behind(gate, back, deps), next: from };
}

/** The distance from (x, z) to the line through `pts` (x, z, y per point). */
function distToLine(x: number, z: number, pts: ArrayLike<number>): number {
  let best = Infinity;
  const n = Math.floor(pts.length / 3);
  for (let i = 0; i < n; i++) {
    const j = Math.min(i + 1, n - 1);
    const ax = pts[i * 3]!;
    const az = pts[i * 3 + 1]!;
    const lx = pts[j * 3]! - ax;
    const lz = pts[j * 3 + 1]! - az;
    const l2 = lx * lx + lz * lz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * lx + (z - az) * lz) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + lx * t - x, az + lz * t - z));
  }
  return best;
}

/**
 * The run gate a ramp comes before: the end of the leg (start or gate i−1 to
 * gate i) whose road route, or straight line without one, passes nearest the
 * ramp's middle; the earliest such leg on a tie (a circuit's later laps run
 * the same legs again). For a ramp past the last gate of a sprint (a jump
 * after the finish) it is the gate count: no gate is left to pass. Undefined
 * without a start or gates.
 */
export function rampLeg(race: RaceDoc, index: number, deps: LegDeps = {}): number | undefined {
  const ramp = race.ramps[index];
  const gates = runGates(race);
  if (!ramp || !race.start || !gates.length) return undefined;
  const mx = ramp.x - (Math.sin(ramp.yaw) * ramp.length) / 2;
  const mz = ramp.z - (Math.cos(ramp.yaw) * ramp.length) / 2;
  // one lap's legs are enough: later laps repeat them
  const n = race.kind === 'circuit' ? Math.ceil(gates.length / Math.max(1, race.laps)) : gates.length;
  let next = 0;
  let bestD = Infinity;
  let last: ArrayLike<number> = [];
  for (let i = 0; i < n; i++) {
    const a: Pose = i === 0 ? race.start : gates[i - 1]!;
    const b = gates[i]!;
    const route = deps.route?.(a, b);
    const pts = route?.pts && route.pts.length >= 6 ? route.pts : [a.x, a.z, 0, b.x, b.z, 0];
    const d = distToLine(mx, mz, pts);
    if (d < bestD - 1e-6) {
      bestD = d;
      next = i;
      last = pts;
    }
  }
  if (race.kind === 'sprint' && next === n - 1) {
    // past the end of the last leg (beyond its gate, the way the leg arrives): no gate follows the ramp, the run has none left
    const k = Math.floor(last.length / 3) - 1;
    const ex = last[k * 3]!;
    const ez = last[k * 3 + 1]!;
    const ux = ex - last[(k - 1) * 3]!;
    const uz = ez - last[(k - 1) * 3 + 1]!;
    if ((mx - ex) * ux + (mz - ez) * uz > 0) return gates.length;
  }
  return next;
}

/**
 * The pose for a test drive from ramp `index`: `back` m behind the ramp's foot
 * on its axis, facing up it (on the road when one is within half the ramp's
 * width and runs the same way), and the run gate after the ramp (`rampLeg`;
 * the gate count after the finish: the test drive has no gate left to pass).
 */
export function rampApproach(race: RaceDoc, index: number, deps: ApproachDeps = {}, back = APPROACH_BACK): Approach | undefined {
  const ramp = race.ramps[index];
  const next = rampLeg(race, index, deps);
  if (!ramp || next === undefined) return undefined;
  return { pose: behind(ramp, back, deps, ramp.width / 2), next };
}
