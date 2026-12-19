/**
 * A race's estimated time (pure, no DOM, no three.js): a car driven along the
 * race's line (the road routes from gate to gate, else straight lines) by a
 * tidy driver: full throttle from a standing start up to the top speed,
 * braking in time for every bend, and through the bend at the speed its
 * grip allows. The car is the built-in one (vehicle.ts: engine, brakes, air
 * drag, grip on paved roads) at the chosen top speed, so the estimate is a
 * draft for designing; ramps, boosts, slopes and gravel are left out.
 */
import { runGates, type Pose, type RaceDoc } from './race-model.ts';
import { formatDistance } from './route.ts';
import { t } from './locale.ts';
import { CAR_TOP_SPEED } from './settings.ts';
import { CAR, SURFACES } from './vehicle.ts';

/** The line of one leg, x, z, y per point (as a route's `pts`); undefined for a straight line. */
export type LegLine = ArrayLike<number> | undefined;

export interface RaceEstimate {
  /** Length of the whole run (all laps), m. */
  length: number;
  /** Estimated time, s. */
  seconds: number;
  /** Highest speed reached, m/s. */
  top: number;
}

/** Samples along the line, m. */
const DS = 4;
/** Points on each side of a sample for its bend radius (12 m). */
const SPAN = 3;
/** A driver keeps this share of the tyres' grip in bends. */
const GRIP_SHARE = 0.85;
/** The slowest a bend is taken, m/s (a hairpin or a U-turn). */
const MIN_SPEED = 4;

/**
 * Whether a leg's road route is a detour, not the way a driver goes from
 * gate to gate (a one-way street driven the other way, a gate snapped to a
 * road beside the one driven): longer than twice the straight gap and 150 m.
 */
export const isDetour = (routeLength: number, straight: number): boolean => routeLength > 2 * straight + 150;

/** The car's limits at a top speed (km/h): acceleration and braking at a speed, and the sideways grip. */
export function carLimits(topKmh: number): { accel(v: number): number; brake(v: number): number; lateral: number; top: number } {
  const scale = topKmh / CAR_TOP_SPEED;
  const s = SURFACES.paved;
  const top = s.topSpeed * scale;
  const drag = CAR.drag / scale ** 2;
  return {
    accel: (v) => CAR.engine * Math.max(0, 1 - (v / top) ** 2) - s.rolling - drag * v * v,
    brake: (v) => CAR.brake * Math.min(1, s.grip + 0.25) + s.rolling + drag * v * v,
    lateral: s.grip * CAR.gravity * 0.95 * GRIP_SHARE,
    top,
  };
}

/** The line resampled every DS metres, as x and z arrays. */
function resample(xz: readonly number[]): { x: Float64Array; z: Float64Array; length: number } {
  const xs: number[] = [];
  const zs: number[] = [];
  let length = 0;
  let carry = 0;
  if (xz.length >= 2) {
    xs.push(xz[0]!);
    zs.push(xz[1]!);
  }
  for (let i = 2; i + 1 < xz.length; i += 2) {
    const x0 = xz[i - 2]!;
    const z0 = xz[i - 1]!;
    const dx = xz[i]! - x0;
    const dz = xz[i + 1]! - z0;
    const d = Math.hypot(dx, dz);
    if (d < 1e-6) continue;
    let s = DS - carry;
    while (s <= d) {
      xs.push(x0 + (dx * s) / d);
      zs.push(z0 + (dz * s) / d);
      s += DS;
    }
    carry = d - (s - DS);
    length += d;
  }
  if (carry > 0.5 && xz.length >= 4) {
    xs.push(xz[xz.length - 2]!);
    zs.push(xz[xz.length - 1]!);
  }
  return { x: Float64Array.from(xs), z: Float64Array.from(zs), length };
}

/** The bend radius at sample i (through the samples SPAN before and after), m; Infinity on a straight, ~0 on a turn back. */
function radiusAt(x: Float64Array, z: Float64Array, i: number): number {
  const a = Math.max(0, i - SPAN);
  const c = Math.min(x.length - 1, i + SPAN);
  if (a === i || c === i) return Infinity;
  const ux = x[i]! - x[a]!;
  const uz = z[i]! - z[a]!;
  const wx = x[c]! - x[i]!;
  const wz = z[c]! - z[i]!;
  const cross = ux * wz - uz * wx;
  const la = Math.hypot(ux, uz);
  const lb = Math.hypot(wx, wz);
  const lc = Math.hypot(x[c]! - x[a]!, z[c]! - z[a]!);
  if (Math.abs(cross) < 1e-9) return ux * wx + uz * wz < 0 ? 0 : Infinity;
  return (la * lb * lc) / (2 * Math.abs(cross));
}

/**
 * The time to drive the line `xz` (x, z pairs) from a standing start with a
 * car of top speed `topKmh`, finishing flat out.
 */
export function estimateLine(xz: readonly number[], topKmh: number): RaceEstimate {
  const { x, z, length } = resample(xz);
  const n = x.length;
  if (n < 2) return { length, seconds: 0, top: 0 };
  const car = carLimits(topKmh);
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.min(car.top, Math.max(MIN_SPEED, Math.sqrt(car.lateral * radiusAt(x, z, i))));
  const ds = (i: number) => Math.hypot(x[i + 1]! - x[i]!, z[i + 1]! - z[i]!);
  // flat out from the start …
  v[0] = 0;
  for (let i = 0; i + 1 < n; i++) v[i + 1] = Math.min(v[i + 1]!, Math.sqrt(v[i]! ** 2 + 2 * Math.max(0, car.accel(v[i]!)) * ds(i)));
  // … braking in time for every bend
  for (let i = n - 2; i >= 1; i--) v[i] = Math.min(v[i]!, Math.sqrt(v[i + 1]! ** 2 + 2 * car.brake(v[i + 1]!) * ds(i)));
  let seconds = 0;
  let top = 0;
  for (let i = 0; i + 1 < n; i++) {
    const avg = (v[i]! + v[i + 1]!) / 2;
    seconds += ds(i) / Math.max(avg, 0.5);
    top = Math.max(top, v[i + 1]!);
  }
  // the sampled line ends up to DS short of the true end: drive the rest at the last speed
  const rest = length - (n - 1) * DS;
  if (rest > 0) seconds += rest / Math.max(v[n - 1]!, 0.5);
  return { length, seconds, top };
}

/**
 * The race's estimate: its gates in the order they are passed (all laps),
 * each leg along `leg`'s line (a route's x, z, y points) or straight.
 * Undefined without a start or a gate.
 */
export function estimateRace(r: RaceDoc, topKmh: number, leg: (a: Pose, b: Pose) => LegLine = () => undefined): RaceEstimate | undefined {
  if (!r.start) return undefined;
  const gates = runGates(r);
  if (!gates.length) return undefined;
  const xz: number[] = [r.start.x, r.start.z];
  let prev: Pose = r.start;
  for (const g of gates) {
    const line = leg(prev, g);
    if (line) for (let i = 0; i + 2 < line.length; i += 3) xz.push(line[i]!, line[i + 1]!);
    xz.push(g.x, g.z);
    prev = g;
  }
  return estimateLine(xz, topKmh);
}

/** An estimated time to show: "about 3:05" (rounded to 5 s), "about 45 s" under a minute. */
export function formatEstimate(s: number): string {
  const r = Math.max(5, Math.round(s / 5) * 5);
  if (r < 60) return t('races.estimate.seconds', { seconds: r });
  const h = Math.floor(r / 3600);
  const m = Math.floor((r % 3600) / 60);
  const sec = String(r % 60).padStart(2, '0');
  return t('races.estimate.time', { time: h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}` });
}

/** The estimate's headline: "12.4 km · about 3:05". */
export const estimateHead = (e: RaceEstimate): string => `${formatDistance(e.length)} · ${formatEstimate(e.seconds)}`;

/** The estimate's headline and its fine print (how it was measured, the laps). */
export function estimateText(e: RaceEstimate & { routed: boolean }, laps: number, topKmh: number): { head: string; detail: string } {
  const how = t(e.routed ? 'races.estimate.roads' : 'races.estimate.straight');
  return {
    head: estimateHead(e),
    detail: laps > 1 ? t('races.estimate.detailLaps', { count: laps, length: formatDistance(e.length / laps), how, speed: topKmh }) : t('races.estimate.detail', { how, speed: topKmh }),
  };
}
