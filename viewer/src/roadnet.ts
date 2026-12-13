/**
 * The road centrelines of the village package (`roads/lines.json`) with a
 * uniform grid over their segments, for the driving mode: which surface is
 * under a point, bridge decks, the nearest road and its direction, and the
 * checkpoints of a run.
 */
import type { RoadCentreline, RoadLinesFile, RoadSurface } from '../../tools/village/types.ts';
import { ROAD_LINES_FORMAT } from '../../tools/village/types.ts';
import type { Surface } from './vehicle.ts';

export interface Segment {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  /** Half the drawn width, m. */
  half: number;
  surface: RoadSurface;
  carried: boolean;
  line: number;
}

export interface RoadHit {
  segment: Segment;
  /** Closest point on the centreline. */
  x: number;
  z: number;
  /** Position along the segment, 0…1. */
  t: number;
  distance: number;
  /** Heading (the viewer's yaw convention) along the segment from a to b. */
  yaw: number;
}

/** Surfaces in order of preference where ribbons overlap. */
const RANK: Record<RoadSurface, number> = { paved: 3, track: 2, path: 1 };
/** Roads a car is placed on and checkpoints sit on: paved, or tracks at least this wide (m). */
export const DRIVABLE_WIDTH = 3;
const isDrivable = (s: Segment) => s.surface === 'paved' || (s.surface === 'track' && s.half * 2 >= DRIVABLE_WIDTH);

/** Yaw of the direction (dx, dz): forward is (−sin yaw, −cos yaw). */
export const yawOf = (dx: number, dz: number) => Math.atan2(-dx, -dz);

/** Checks a parsed `roads/lines.json`. */
export function checkRoadLines(json: unknown): RoadLinesFile {
  const f = json as Partial<RoadLinesFile> | null;
  if (!f || f.format !== ROAD_LINES_FORMAT || f.version !== 1 || !Array.isArray(f.lines)) throw new Error('roads: not a road lines file');
  return f as RoadLinesFile;
}

export class RoadNetwork {
  readonly segments: Segment[] = [];
  readonly cell: number;
  private readonly grid = new Map<string, number[]>();
  /** Bounds of all segments, world x/z. */
  readonly min = { x: Infinity, z: Infinity };
  readonly max = { x: -Infinity, z: -Infinity };

  constructor(lines: readonly RoadCentreline[], cell = 32) {
    this.cell = cell;
    lines.forEach((l, line) => {
      const p = l.points;
      for (let i = 3; i + 2 < p.length; i += 3) {
        const s: Segment = { ax: p[i - 3]!, ay: p[i - 2]!, az: p[i - 1]!, bx: p[i]!, by: p[i + 1]!, bz: p[i + 2]!, half: l.width / 2, surface: l.surface, carried: l.carried, line };
        if (s.ax === s.bx && s.az === s.bz) continue;
        this.add(s);
      }
    });
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  private add(s: Segment): void {
    const i = this.segments.push(s) - 1;
    const pad = s.half;
    const c = this.cell;
    for (let cx = Math.floor((Math.min(s.ax, s.bx) - pad) / c); cx <= Math.floor((Math.max(s.ax, s.bx) + pad) / c); cx++)
      for (let cz = Math.floor((Math.min(s.az, s.bz) - pad) / c); cz <= Math.floor((Math.max(s.az, s.bz) + pad) / c); cz++) {
        const k = this.key(cx, cz);
        const list = this.grid.get(k);
        if (list) list.push(i);
        else this.grid.set(k, [i]);
      }
    this.min.x = Math.min(this.min.x, s.ax, s.bx);
    this.min.z = Math.min(this.min.z, s.az, s.bz);
    this.max.x = Math.max(this.max.x, s.ax, s.bx);
    this.max.z = Math.max(this.max.z, s.az, s.bz);
  }

  /** Calls `fn` once for each segment whose cells meet the square of half side `r` around (x, z). */
  forEachNear(x: number, z: number, r: number, fn: (s: Segment) => void): void {
    const c = this.cell;
    const seen = new Set<number>();
    for (let cx = Math.floor((x - r) / c); cx <= Math.floor((x + r) / c); cx++)
      for (let cz = Math.floor((z - r) / c); cz <= Math.floor((z + r) / c); cz++)
        for (const i of this.grid.get(this.key(cx, cz)) ?? []) {
          if (seen.has(i)) continue;
          seen.add(i);
          fn(this.segments[i]!);
        }
  }

  /** Closest point of segment `s` to (x, z). */
  static project(s: Segment, x: number, z: number): RoadHit {
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz)));
    const px = s.ax + dx * t;
    const pz = s.az + dz * t;
    return { segment: s, x: px, z: pz, t, distance: Math.hypot(x - px, z - pz), yaw: yawOf(dx, dz) };
  }

  /** The surface at (x, z): the best road ribbon covering it, else open ground. */
  surfaceAt(x: number, z: number): Surface {
    let best: RoadSurface | undefined;
    this.forEachNear(x, z, 0, (s) => {
      if (best && RANK[s.surface] <= RANK[best]) return;
      if (RoadNetwork.project(s, x, z).distance <= s.half) best = s.surface;
    });
    return best ?? 'off';
  }

  /** Height of the highest bridge deck over (x, z) that is not more than `reach` above `nearY`, or undefined. */
  deckAt(x: number, z: number, nearY: number, reach = 1.5): number | undefined {
    let best: number | undefined;
    this.forEachNear(x, z, 0, (s) => {
      if (!s.carried) return;
      const h = RoadNetwork.project(s, x, z);
      if (h.distance > s.half) return;
      const y = s.ay + (s.by - s.ay) * h.t;
      if (y <= nearY + reach && (best === undefined || y > best)) best = y;
    });
    return best;
  }

  /**
   * The nearest drivable road to (x, z) within `maxDistance`, or undefined.
   * Its `yaw` is turned to the side of the road closest to `preferYaw`.
   */
  nearest(x: number, z: number, maxDistance = 500, preferYaw?: number): RoadHit | undefined {
    let best: RoadHit | undefined;
    for (let r = Math.min(this.cell, maxDistance); ; r = Math.min(r * 2, maxDistance)) {
      this.forEachNear(x, z, r, (s) => {
        if (!isDrivable(s)) return;
        const h = RoadNetwork.project(s, x, z);
        if (h.distance <= maxDistance && (!best || h.distance < best.distance)) best = h;
      });
      // a hit within r is the nearest overall: everything closer lies in the cells searched
      if ((best && best.distance <= r) || r >= maxDistance) break;
    }
    if (best && preferYaw !== undefined) {
      const diff = Math.atan2(Math.sin(best.yaw - preferYaw), Math.cos(best.yaw - preferYaw));
      if (Math.abs(diff) > Math.PI / 2) best.yaw = Math.atan2(Math.sin(best.yaw + Math.PI), Math.cos(best.yaw + Math.PI));
    }
    return best;
  }

  /** Points every `spacing` m along the drivable roads, not on bridges, at least `margin` inside the bounds. */
  samples(spacing: number, bounds: { min: number; max: number }, margin = 50): { x: number; z: number; yaw: number }[] {
    const out: { x: number; z: number; yaw: number }[] = [];
    for (const s of this.segments) {
      if (!isDrivable(s) || s.carried) continue;
      const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
      for (let d = spacing / 2; d < len; d += spacing) {
        const t = d / len;
        const x = s.ax + (s.bx - s.ax) * t;
        const z = s.az + (s.bz - s.az) * t;
        if (x < bounds.min + margin || x > bounds.max - margin || z < bounds.min + margin || z > bounds.max - margin) continue;
        out.push({ x, z, yaw: yawOf(s.bx - s.ax, s.bz - s.az) });
      }
    }
    return out;
  }
}
