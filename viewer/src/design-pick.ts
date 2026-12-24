/**
 * Picking the race designer's own objects (gates and ramps) along a ray: the
 * mouse ray of a click or the middle of the view (pure; no three.js). A gate
 * is hit on its arch (a half circle as wide as the gate) or on its line on the
 * ground, not through its opening, so what is seen through it can be picked;
 * a ramp is an upright box turned by its yaw, its plan up to its top edge.
 * Frame as everywhere: forward (−sin yaw, −cos yaw), right (cos yaw, −sin yaw).
 */
import type { Pose } from './race-model.ts';
import type { Ramp } from './ramp.ts';

export interface XYZ {
  x: number;
  y: number;
  z: number;
}

/** An upright box turned by `yaw`, around (x, z): across [a0, a1] along the right, [f0, f1] along forward, heights [y0, y1]. */
export interface PickBox extends Pose {
  a0: number;
  a1: number;
  f0: number;
  f1: number;
  y0: number;
  y1: number;
}

/** Hits count this close to an object, m (easier to hit), and at least this share of the distance (far objects). */
const MARGIN = 0.75;
const MARGIN_PER_M = 0.01;

/** The distance along the ray to the gate's arch or ground line (`ground` its foot), undefined when it misses. */
export function rayGate(origin: XYZ, dir: XYZ, pose: Pose, width: number, ground: number): number | undefined {
  // the gate's plane: through (x, z), normal along forward
  const fx = -Math.sin(pose.yaw);
  const fz = -Math.cos(pose.yaw);
  const along = dir.x * fx + dir.z * fz;
  if (Math.abs(along) < 1e-6) return undefined;
  const t = -((origin.x - pose.x) * fx + (origin.z - pose.z) * fz) / along;
  if (t < 0) return undefined;
  const a = (origin.x + dir.x * t - pose.x) * Math.cos(pose.yaw) - (origin.z + dir.z * t - pose.z) * Math.sin(pose.yaw);
  const y = origin.y + dir.y * t - ground;
  const r = width / 2;
  const tol = Math.max(MARGIN, t * MARGIN_PER_M);
  const onArch = y >= -tol && Math.abs(Math.hypot(a, Math.max(0, y)) - r) <= tol;
  const onLine = Math.abs(y) <= tol && Math.abs(a) <= r;
  return onArch || onLine ? t : undefined;
}

export function rampBox(r: Ramp, ground: number): PickBox {
  const rise = r.length * Math.tan((r.angle * Math.PI) / 180);
  return { x: r.x, z: r.z, yaw: r.yaw, a0: -r.width / 2 - MARGIN, a1: r.width / 2 + MARGIN, f0: -MARGIN, f1: r.length + MARGIN, y0: ground - MARGIN, y1: ground + rise + 1 + MARGIN };
}

/** The distance along the ray (`dir` a unit vector) to where it enters the box, undefined when it misses (or the box is behind). */
export function rayBox(origin: XYZ, dir: XYZ, b: PickBox): number | undefined {
  const s = Math.sin(b.yaw);
  const c = Math.cos(b.yaw);
  const ox = origin.x - b.x;
  const oz = origin.z - b.z;
  // into the box frame: across (right) and forward
  const slabs: [number, number, number, number][] = [
    [ox * c - oz * s, dir.x * c - dir.z * s, b.a0, b.a1],
    [-ox * s - oz * c, -dir.x * s - dir.z * c, b.f0, b.f1],
    [origin.y, dir.y, b.y0, b.y1],
  ];
  let near = 0;
  let far = Infinity;
  for (const [o, d, lo, hi] of slabs) {
    if (Math.abs(d) < 1e-9) {
      if (o < lo || o > hi) return undefined;
      continue;
    }
    let t0 = (lo - o) / d;
    let t1 = (hi - o) / d;
    if (t0 > t1) [t0, t1] = [t1, t0];
    near = Math.max(near, t0);
    far = Math.min(far, t1);
    if (near > far) return undefined;
  }
  return near;
}

/** The nearest of `items` the ray hits within `max` m (`hit`: the distance along it, undefined for a miss), with its distance. */
export function pickNearest<T>(origin: XYZ, dir: XYZ, items: readonly { item: T; hit: (origin: XYZ, dir: XYZ) => number | undefined }[], max: number): { item: T; distance: number } | undefined {
  let best: { item: T; distance: number } | undefined;
  for (const { item, hit } of items) {
    const d = hit(origin, dir);
    if (d !== undefined && d <= max && (!best || d < best.distance)) best = { item, distance: d };
  }
  return best;
}

/** Where the ray (`dir` a unit vector) meets the ground within `max` m: the first place found in steps that grow with the distance. */
export function rayGround(origin: XYZ, dir: XYZ, ground: (x: number, z: number) => number | undefined, max: number): XYZ | undefined {
  const at = (t: number): XYZ => ({ x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t });
  const under = (p: XYZ): boolean => {
    const g = ground(p.x, p.z);
    return g !== undefined && p.y <= g;
  };
  let before = 0;
  for (let t = 0; before < max; before = t, t = Math.min(max, t + 0.25 + t * 0.02)) {
    if (!under(at(t))) {
      if (t === max) return undefined;
      continue;
    }
    let [free, hit] = [before, t];
    for (let i = 0; i < 12; i++) {
      const middle = (free + hit) / 2;
      if (under(at(middle))) hit = middle;
      else free = middle;
    }
    return at(hit);
  }
  return undefined;
}
