/**
 * The driving mode's one goal: a checkpoint run. A start gate on the road
 * nearest a fixed point (the site centre), then checkpoints on drivable
 * roads at increasing distance from it, picked by a seeded random number
 * generator so a seed always gives the same run. The timer starts at the
 * gate and stops at the last checkpoint.
 */
import type { RoadNetwork } from './roadnet.ts';

export interface Checkpoint {
  x: number;
  z: number;
  yaw: number;
}

/** Small deterministic PRNG (mulberry32), uniform in [0, 1). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RunOptions {
  /** Checkpoints after the start gate. */
  count?: number;
  /** Distance band per checkpoint, m: checkpoint k lies about k · step from the start. */
  step?: number;
  /** The village square's extent in x and z. */
  bounds: { min: number; max: number };
}

/** Start gate plus `count` checkpoints, deterministic for (`roads`, `seed`, `start`). Empty when there are no drivable roads. */
export function planRun(roads: RoadNetwork, seed: number, start: { x: number; z: number }, opts: RunOptions): Checkpoint[] {
  const count = opts.count ?? 6;
  const step = opts.step ?? 150;
  const samples = roads.samples(10, opts.bounds);
  if (!samples.length) return [];
  const rand = random(seed);
  const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
  const gate = samples.reduce((a, b) => (dist(b, start) < dist(a, start) ? b : a));
  const out: Checkpoint[] = [gate];
  for (let k = 1; k <= count; k++) {
    const prev = out[out.length - 1]!;
    const prevD = dist(prev, gate);
    let pool = samples.filter((s) => {
      const d = dist(s, gate);
      return d >= k * step && d < (k + 1) * step && dist(s, prev) >= step * 0.6;
    });
    // a small village: anything farther than the last checkpoint
    if (!pool.length) pool = samples.filter((s) => dist(s, gate) > prevD + 20 && dist(s, prev) >= step * 0.4);
    if (!pool.length) break;
    out.push(pool[Math.floor(rand() * pool.length)]!);
  }
  return out;
}

/** A short stable id of a run, for keeping its best time. */
export function runId(points: readonly Checkpoint[]): string {
  let h = 2166136261;
  for (const p of points)
    for (const v of [p.x, p.z]) {
      h ^= Math.round(v);
      h = Math.imul(h, 16777619) >>> 0;
    }
  return `${points.length}-${h.toString(36)}`;
}

export type RunEvent = 'start' | 'checkpoint' | 'finish';

export class CheckpointRun {
  readonly points: readonly Checkpoint[];
  readonly radius: number;
  /** Index of the next checkpoint to reach (0 = the start gate). */
  next = 0;
  startedAt: number | undefined;
  finishedIn: number | undefined;

  constructor(points: readonly Checkpoint[], radius = 9) {
    this.points = points;
    this.radius = radius;
  }

  get done(): boolean {
    return this.next >= this.points.length;
  }

  /** Feeds the car position at time `now` (s); returns what happened. */
  update(x: number, z: number, now: number): RunEvent | undefined {
    const target = this.points[this.next];
    if (!target || Math.hypot(x - target.x, z - target.z) > this.radius) return undefined;
    this.next++;
    if (this.next === 1) {
      this.startedAt = now;
      return 'start';
    }
    if (this.done) {
      this.finishedIn = now - this.startedAt!;
      return 'finish';
    }
    return 'checkpoint';
  }

  /** Seconds since the start gate (frozen at the finish), or undefined before it. */
  elapsed(now: number): number | undefined {
    if (this.finishedIn !== undefined) return this.finishedIn;
    return this.startedAt === undefined ? undefined : now - this.startedAt;
  }
}

/** `m:ss.t` */
export function formatTime(s: number): string {
  const tenths = Math.round(s * 10);
  const m = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${m}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`;
}
