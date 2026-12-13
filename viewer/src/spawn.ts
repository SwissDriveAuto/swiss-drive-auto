/**
 * Where to put the visitor: spawn points per level and walking routes over
 * the stairs, computed from plan.json (house-local frame, X = plan x,
 * Z = plan y, Y up).
 */
import { distToSegment, pointInPolygon, sub2, len2 } from '../../tools/house/geometry.ts';
import { levelMap, sortedLevels } from '../../tools/house/model.ts';
import type { Plan, Stair, Vec2, Wall } from '../../tools/house/types.ts';

export interface Spawn {
  x: number;
  y: number;
  z: number;
  /** Rotation about +Y; 0 looks along -Z (three.js camera convention). */
  yaw: number;
  level: string;
}

/** Footprints (top view) of the flights and landings of a stair. */
export function stairFootprints(stair: Stair): Vec2[][] {
  return stair.parts.map((part) => {
    if (part.type === 'landing') return part.outline;
    const d = sub2(part.to, part.from);
    const len = len2(d) || 1;
    const half = (part.width ?? stair.width) / 2;
    const n: Vec2 = [(-d[1] / len) * half, (d[0] / len) * half];
    return [
      [part.from[0] + n[0], part.from[1] + n[1]],
      [part.to[0] + n[0], part.to[1] + n[1]],
      [part.to[0] - n[0], part.to[1] - n[1]],
      [part.from[0] - n[0], part.from[1] - n[1]],
    ];
  });
}

/** Distance from `p` to the nearest wall face of `walls` (negative inside a wall). */
export function wallClearance(p: Vec2, walls: readonly Wall[]): number {
  let best = Infinity;
  for (const w of walls) best = Math.min(best, distToSegment(p, w.start, w.end).dist - w.thickness / 2);
  return best;
}

/** Free distance from `p` along `dir` (unit) before hitting a wall face, capped at `max`. */
export function freeDistance(p: Vec2, dir: Vec2, walls: readonly Wall[], max = 20, step = 0.1): number {
  for (let t = step; t <= max; t += step) {
    if (wallClearance([p[0] + dir[0] * t, p[1] + dir[1] * t], walls) <= 0) return t - step;
  }
  return max;
}

/**
 * Spawn point on a level: the grid point on the level's floor (inside a room
 * when the plan has rooms) farthest from any wall and off the stairs, facing
 * the direction with the longest free view.
 */
export function computeSpawn(plan: Plan, levelId?: string, gridStep = 0.2, clear?: (x: number, y: number, z: number) => boolean): Spawn {
  const levels = sortedLevels(plan);
  const level = levelId ? levelMap(plan).get(levelId) : levels[0];
  if (!level) throw new Error(`plan has no level ${levelId ?? '(none)'}`);
  const walls = plan.walls.filter((w) => w.level === level.id);
  const slabs = plan.slabs.filter((s) => s.level === level.id);
  const rooms = (plan.rooms ?? []).filter((r) => r.level === level.id).map((r) => r.outline);
  const stairs = (plan.stairs ?? []).filter((s) => s.fromLevel === level.id).flatMap(stairFootprints);
  const holes = slabs.flatMap((s) => (s.holes ?? []).map((h) => h.outline));

  const onFloor = (p: Vec2) =>
    slabs.some((s) => pointInPolygon(p, s.outline)) && !holes.some((h) => pointInPolygon(p, h)) && !stairs.some((f) => pointInPolygon(p, f));
  const inRoom = (p: Vec2) => rooms.length === 0 || rooms.some((r) => pointInPolygon(p, r));

  let best: { p: Vec2; score: number } | undefined;
  for (const slab of slabs) {
    const xs = slab.outline.map((p) => p[0]);
    const zs = slab.outline.map((p) => p[1]);
    for (let x = Math.min(...xs) + gridStep / 2; x < Math.max(...xs); x += gridStep) {
      for (let z = Math.min(...zs) + gridStep / 2; z < Math.max(...zs); z += gridStep) {
        const p: Vec2 = [x, z];
        if (!onFloor(p)) continue;
        const score = Math.min(wallClearance(p, walls), 3) + (inRoom(p) ? 10 : 0);
        if ((!best || score > best.score) && (!clear || clear(x, level.elevation, z))) best = { p, score };
      }
    }
  }
  if (!best) {
    if (clear) return computeSpawn(plan, levelId, gridStep);
    // No usable floor: fall back to the centre of the walls' bounding box.
    const pts = walls.flatMap((w) => [w.start, w.end]);
    const c: Vec2 = pts.length ? [(Math.min(...pts.map((p) => p[0])) + Math.max(...pts.map((p) => p[0]))) / 2, (Math.min(...pts.map((p) => p[1])) + Math.max(...pts.map((p) => p[1]))) / 2] : [0, 0];
    best = { p: c, score: 0 };
  }

  let yaw = 0;
  let longest = -1;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    // yaw a looks along (-sin a, -cos a) in (x, z)
    const d = freeDistance(best.p, [-Math.sin(a), -Math.cos(a)], walls);
    if (d > longest + 1e-9) {
      longest = d;
      yaw = a;
    }
  }
  return { x: best.p[0], y: level.elevation, z: best.p[1], yaw, level: level.id };
}

/**
 * Waypoints `[x, z]` that walk a stair from bottom to top: from a point
 * `approach` metres in front of the first flight, along every flight and
 * across the landings, to `approach` metres past the last flight.
 */
export function stairPath(stair: Stair, approach = 0.6): Vec2[] {
  const pts: Vec2[] = [];
  const flights = stair.parts.filter((p) => p.type === 'flight');
  const dirOf = (from: Vec2, to: Vec2): Vec2 => {
    const d = sub2(to, from);
    const l = len2(d) || 1;
    return [d[0] / l, d[1] / l];
  };
  const first = flights[0];
  if (first) {
    const d = dirOf(first.from, first.to);
    pts.push([first.from[0] - d[0] * approach, first.from[1] - d[1] * approach]);
  }
  for (const part of stair.parts) {
    if (part.type === 'flight') {
      pts.push(part.from, part.to);
    } else {
      const n = part.outline.length;
      pts.push([part.outline.reduce((s, p) => s + p[0], 0) / n, part.outline.reduce((s, p) => s + p[1], 0) / n]);
    }
  }
  const last = flights.at(-1);
  if (last) {
    const d = dirOf(last.from, last.to);
    pts.push([last.to[0] + d[0] * approach, last.to[1] + d[1] * approach]);
  }
  return pts;
}
