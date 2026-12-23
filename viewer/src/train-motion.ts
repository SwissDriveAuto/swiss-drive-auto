/**
 * How a train moves: its place along its way as a function of time. A run is a list of legs from stop to stop, each with
 * a smooth start, an even speed and a smooth stop, and a wait between them. Pure arithmetic, so a train that nobody sees
 * costs nothing, and a timetable can ask for any moment.
 */

/** From one standstill to the next (`speedUp` 0: from the speed `v` at once, a run that brakes). */
export interface Leg {
  /** When it leaves, s from the start of the run, and from where to where, m along the way. */
  t: number;
  from: number;
  to: number;
  /** The even speed, m/s, and the times of the three parts, s. */
  v: number;
  speedUp: number;
  even: number;
  brake: number;
}

export interface Run {
  legs: Leg[];
}

export interface Motion {
  /** The place along the way, m. */
  s: number;
  /** m/s, negative against the direction of the way. */
  v: number;
  /** The leg it is on, or that it waits after. */
  leg: number;
  standing: boolean;
  /** At the last stop. */
  done: boolean;
}

export interface MotionRules {
  /** The mean speeding up and braking, m/s². */
  speedUp: number;
  brake: number;
  /** The wait at a stop, s. */
  wait: number;
  /** The even speed between two places, m/s. */
  limit: (from: number, to: number) => number;
}

/** The share of a speeding up or braking in which the push grows, and in which it goes again: nobody falls over. */
const SOFT = 0.15;
const PUSH = 1 / (1 - SOFT);
/** The speed at the share `u` of a part that goes from standstill to 1 m/s in 1 s, and the way done till then. */
const easedSpeed = (u: number): number => (u < SOFT ? (PUSH * u * u) / (2 * SOFT) : u > 1 - SOFT ? 1 - (PUSH * (1 - u) ** 2) / (2 * SOFT) : PUSH * (u - SOFT / 2));
const eased = (u: number): number =>
  u < SOFT ? (PUSH * u ** 3) / (6 * SOFT) : u > 1 - SOFT ? u - 0.5 + (PUSH * (1 - u) ** 3) / (6 * SOFT) : PUSH * ((u * u - SOFT * u) / 2 + SOFT ** 2 / 6);

/** The run from a standstill at `from` over the stops `to`, in this order. */
export function runOver(from: number, to: readonly number[], r: MotionRules): Run {
  const legs: Leg[] = [];
  let t = 0;
  let at = from;
  for (const next of to) {
    const d = Math.abs(next - at);
    if (d < 0.5) continue;
    // a short leg never gets to the even speed
    const v = Math.min(r.limit(at, next), Math.sqrt((2 * d) / (1 / r.speedUp + 1 / r.brake)));
    const [speedUp, brake] = [v / r.speedUp, v / r.brake];
    const even = Math.max(0, d / v - (speedUp + brake) / 2);
    legs.push({ t, from: at, to: next, v, speedUp, even, brake });
    t += speedUp + even + brake + r.wait;
    at = next;
  }
  return { legs };
}

const lengthOf = (l: Leg): number => l.speedUp + l.even + l.brake;

/** Where the train of a run is `t` s after its start. */
export function motionAt(run: Run, t: number): Motion {
  const { legs } = run;
  if (!legs.length) return { s: 0, v: 0, leg: 0, standing: true, done: true };
  let k = legs.length - 1;
  while (k > 0 && legs[k]!.t > t) k--;
  const l = legs[k]!;
  const u = t - l.t;
  const dir = Math.sign(l.to - l.from);
  if (u >= lengthOf(l)) return { s: l.to, v: 0, leg: k, standing: true, done: k === legs.length - 1 };
  if (u <= 0) return { s: l.from, v: l.speedUp ? 0 : l.v * dir, leg: k, standing: l.speedUp > 0, done: false };
  let d: number;
  let v: number;
  if (u < l.speedUp) {
    d = l.v * l.speedUp * eased(u / l.speedUp);
    v = l.v * easedSpeed(u / l.speedUp);
  } else if (u < l.speedUp + l.even) {
    d = l.v * (l.speedUp / 2 + u - l.speedUp);
    v = l.v;
  } else {
    const left = (lengthOf(l) - u) / l.brake;
    d = Math.abs(l.to - l.from) - l.v * l.brake * eased(left);
    v = l.v * easedSpeed(left);
  }
  return { s: l.from + dir * d, v: v * dir, leg: k, standing: false, done: false };
}

/** The run of a train that brakes at `t` s of its run, now: to a standstill as soon as `brake` m/s² allows, at the latest at its next stop. */
export function brakeAt(run: Run, t: number, brake: number): Run {
  const m = motionAt(run, t);
  const v = Math.abs(m.v);
  if (v < 0.01) return { legs: [] };
  const dir = Math.sign(m.v);
  const left = Math.abs(run.legs[m.leg]!.to - m.s);
  const d = Math.min(left, (v * v) / (2 * brake));
  return { legs: [{ t: 0, from: m.s, to: m.s + dir * d, v, speedUp: 0, even: 0, brake: (2 * d) / v }] };
}
